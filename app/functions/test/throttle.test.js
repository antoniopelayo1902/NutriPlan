'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { WINDOW_MS, createThrottle } = require('../src/throttle');
const { setup, event, fakeMessaging, at } = require('./fakes');

const T = 1_000_000;

/** A world where events e1, e2, ... are added and handled one by one. */
function world(options) {
  const w = setup(event('planPublished', 'nutri', 'pat'), options);
  let count = 0;
  const add = (type, actor, patient, time) => {
    const id = `n${++count}`;
    w.db.store.set(`notificationEvents/${id}`, {
      ...event(type, actor, patient),
      createdAt: at(time),
    });
    return id;
  };
  const result = (id) => w.db.store.get(`notificationEvents/${id}`);
  const send = async (...args) => {
    const id = add(...args);
    await w.handle(id);
    return result(id);
  };
  return { ...w, add, send, result };
}

const publish = ['planPublished', 'nutri', 'pat'];

test('the window is one minute', () => assert.equal(WINDOW_MS, 60_000));

test('a single action is always sent', async () => {
  const w = world();
  assert.equal((await w.send(...publish, T)).status, 'sent');
});

test('a repeat inside the window is held back and says why', async () => {
  const w = world();
  await w.send(...publish, T);
  const repeat = await w.send(...publish, T + WINDOW_MS - 1);
  assert.equal(repeat.status, 'rejected');
  assert.equal(repeat.reason, 'throttled');
  assert.equal(w.fcm.sent.length, 1);
});

test('a change one window later is sent', async () => {
  const w = world();
  await w.send(...publish, T);
  assert.equal((await w.send(...publish, T + WINDOW_MS)).status, 'sent');
});

test('held back repeats do not extend the window', async () => {
  const w = world();
  for (let i = 0; i <= 12; i++) await w.send(...publish, T + i * 10_000);
  // 0 s, 60 s and 120 s.
  assert.equal(w.fcm.sent.length, 3);
});

test('events delivered out of order are compared by their own time', async () => {
  const w = world();
  await w.send(...publish, T + 10 * WINDOW_MS);
  assert.equal((await w.send(...publish, T)).status, 'sent');
});

// Calls reserve at the very same time. Through the handler the event claims
// would line the calls up, and a check-then-act throttle would go unnoticed.
test('concurrent reservations of one slot have exactly one winner', async () => {
  const throttle = createThrottle({ db: world().db });
  const won = await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      throttle.reserve(event(...publish), 'pat', { eventId: `r${i}`, at: T }),
    ),
  );
  assert.equal(won.filter(Boolean).length, 1);
});

test('releasing never frees a slot another event holds', async () => {
  const throttle = createThrottle({ db: world().db });
  const reserve = (eventId, time) =>
    throttle.reserve(event(...publish), 'pat', { eventId, at: time });
  await reserve('first', T);
  await reserve('second', T + WINDOW_MS);
  await throttle.release(event(...publish), 'pat', { eventId: 'first' });
  assert.equal(await reserve('third', T + WINDOW_MS + 1), false);
});

test('many concurrent deliveries of one alert send exactly once', async () => {
  const w = world();
  const ids = Array.from({ length: 20 }, (_, i) => w.add(...publish, T + i));
  await Promise.all(ids.map((id) => w.handle(id)));
  assert.equal(w.fcm.sent.length, 1);
  assert.equal(ids.filter((id) => w.result(id).status === 'sent').length, 1);
  assert.equal(
    ids.filter((id) => w.result(id).reason === 'throttled').length,
    19,
  );
});

test('different types, patients and actors do not block each other', async () => {
  const w = world({
    docs: {
      'users/pat2': { role: 'patient', nutritionistId: 'nutri' },
      'deviceTokens/pat2-phone': { uid: 'pat2' },
    },
  });
  const actions = [
    publish,
    ['targetsUpdated', 'nutri', 'pat'],
    ['measurementAdded', 'nutri', 'pat'],
    ['planPublished', 'nutri', 'pat2'],
    ['mealSwapped', 'pat', 'pat'],
    ['mealSwapped', 'pat2', 'pat2'],
    ['planImported', 'pat', 'pat'],
    ['patientLinked', 'pat', 'pat'],
  ];
  await Promise.all(
    actions.map((a) => w.handle(w.add(...a, T))),
  );
  assert.equal(w.fcm.sent.length, actions.length);
});

test('linking a second nutritionist right away alerts that one too', async () => {
  const w = world();
  await w.send('patientLinked', 'pat', 'pat', T);
  w.db.store.set('users/pat', { role: 'patient', nutritionistId: 'other' });
  await w.send('patientLinked', 'pat', 'pat', T + 1000);
  assert.deepEqual(
    w.fcm.sent.map((m) => m.tokens),
    [['nutri-phone'], ['other-phone']],
  );
});

test('another actor about the same patient is not blocked', async () => {
  const w = world();
  await w.send(...publish, T);
  w.db.store.set('users/pat', { role: 'patient', nutritionistId: 'other' });
  const next = await w.send('planPublished', 'other', 'pat', T + 1000);
  assert.equal(next.status, 'sent');
});

test('a rejected event does not take the slot', async () => {
  const w = world();
  w.db.store.set('users/pat', { role: 'patient', nutritionistId: null });
  await w.send(...publish, T);
  w.db.store.set('users/pat', { role: 'patient', nutritionistId: 'nutri' });
  assert.equal((await w.send(...publish, T + 1)).status, 'sent');
});

test('a failed send frees the slot for the next change', async () => {
  const messaging = fakeMessaging();
  const real = messaging.sendEachForMulticast;
  messaging.sendEachForMulticast = async () => {
    messaging.sendEachForMulticast = real;
    throw new Error('network');
  };
  const w = world({ messaging });
  await assert.rejects(w.send(...publish, T), /network/);
  assert.equal((await w.send(...publish, T + 1)).status, 'sent');
});

test('a push that reached no device frees the slot', async () => {
  const w = world();
  w.db.store.delete('deviceTokens/pat-phone');
  w.db.store.delete('deviceTokens/pat-tablet');
  assert.equal((await w.send(...publish, T)).tokenCount, 0);
  w.db.store.set('deviceTokens/pat-new', { uid: 'pat' });
  const next = await w.send(...publish, T + 1);
  assert.equal(next.status, 'sent');
  assert.equal(next.sentCount, 1);
});

test('an event without a creation time uses the server clock', async () => {
  const w = setup(event('planPublished', 'nutri', 'pat'));
  await w.handle('e1');
  assert.equal(w.result().status, 'sent');
});
