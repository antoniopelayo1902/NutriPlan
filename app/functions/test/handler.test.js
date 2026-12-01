'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { recipientFor } = require('../src/events');
const { setup, event, fakeMessaging } = require('./fakes');

const PATIENT_DEVICES = ['pat-phone', 'pat-tablet'];

// The six rows of the event matrix that notify.
const MATRIX = [
  ['planPublished', 'nutri', PATIENT_DEVICES],
  ['targetsUpdated', 'nutri', PATIENT_DEVICES],
  ['measurementAdded', 'nutri', PATIENT_DEVICES],
  ['mealSwapped', 'pat', ['nutri-phone']],
  ['planImported', 'pat', ['nutri-phone']],
  ['patientLinked', 'pat', ['nutri-phone']],
];

for (const [type, actor, devices] of MATRIX) {
  test(`${type} reaches every device of its recipient only`, async () => {
    const world = setup(event(type, actor, 'pat'));
    await world.handle('e1');
    assert.equal(world.fcm.sent.length, 1);
    assert.deepEqual(world.fcm.sent[0].tokens, devices);
    assert.equal(world.result().status, 'sent');
    assert.equal(world.result().sentCount, devices.length);
    assert.equal(world.result().processedAt, 'now');
  });
}

const REJECTED = [
  ['wrong nutritionist', event('planPublished', 'other', 'pat'), 'not-linked'],
  ['unlinked patient', event('targetsUpdated', 'nutri', 'lonely'), 'not-linked'],
  ['patient acting as nutritionist', event('planPublished', 'pat', 'pat2'), 'actor-not-nutritionist'],
  ['patient for another patient', event('mealSwapped', 'pat2', 'pat'), 'actor-not-patient'],
  ['nutritionist as patient type', event('patientLinked', 'nutri', 'pat'), 'actor-not-patient'],
  ['no nutritionist', event('planImported', 'lonely', 'lonely'), 'no-nutritionist'],
  ['missing actor', event('mealSwapped', 'ghost', 'ghost'), 'actor-missing'],
  ['missing patient', event('measurementAdded', 'nutri', 'ghost'), 'patient-missing'],
  ['manual patient', event('measurementAdded', 'nutri', 'manual'), 'recipient-manual'],
  ['unknown type', event('somethingElse', 'nutri', 'pat'), 'unknown-type'],
  ['uid with a path', event('mealSwapped', 'pat', 'pat/plan/current'), 'bad-ids'],
  ['uid that is not text', event('mealSwapped', 7, 7), 'bad-ids'],
];

for (const [name, input, reason] of REJECTED) {
  test(`rejects ${name} and sends nothing`, async () => {
    const world = setup(input);
    await world.handle('e1');
    assert.equal(world.fcm.sent.length, 0);
    assert.equal(world.result().status, 'rejected');
    assert.equal(world.result().reason, reason);
  });
}

const BROKEN_RECIPIENTS = [
  ['missing', { nutritionistId: 'ghost' }, {}, 'recipient-missing'],
  ['not a nutritionist', { nutritionistId: 'pat2' }, {}, 'recipient-not-nutritionist'],
  ['manual', { nutritionistId: 'm' }, { 'users/m': { role: 'nutritionist', manual: true } }, 'recipient-manual'],
];

for (const [name, patient, extra, reason] of BROKEN_RECIPIENTS) {
  test(`rejects a recipient that is ${name}`, async () => {
    const world = setup(event('patientLinked', 'p', 'p'), {
      docs: { 'users/p': { role: 'patient', ...patient }, ...extra },
    });
    await world.handle('e1');
    assert.equal(world.fcm.sent.length, 0);
    assert.equal(world.result().reason, reason);
  });
}

// The patient of an event must be a patient, in both families.
const NOT_PATIENTS = [
  ['planPublished', 'nutri', 'x', { role: 'nutritionist', nutritionistId: 'nutri' }],
  ['targetsUpdated', 'nutri', 'x', { role: 'nutritionist', nutritionistId: 'nutri' }],
  ['measurementAdded', 'nutri', 'x', { role: 'nutritionist', nutritionistId: 'nutri' }],
  ['mealSwapped', 'x', 'x', { role: 'nutritionist', nutritionistId: 'nutri' }],
  ['planImported', 'x', 'x', { role: 'admin', nutritionistId: 'nutri' }],
  ['patientLinked', 'x', 'x', { role: 'nutritionist', nutritionistId: 'nutri' }],
];

for (const [type, actor, patientUid, doc] of NOT_PATIENTS) {
  test(`rejects ${type} when the patient role is ${doc.role}`, async () => {
    const world = setup(event(type, actor, patientUid), {
      docs: { 'users/x': doc, 'deviceTokens/x-phone': { uid: 'x' } },
    });
    await world.handle('e1');
    assert.equal(world.fcm.sent.length, 0);
    assert.equal(world.result().reason, 'patient-wrong-role');
  });
}

// Accounts created before roles existed: the app reads them as patients.
for (const [type, actor, devices] of MATRIX) {
  test(`${type} works for a patient document without a role`, async () => {
    for (const legacy of [{}, { role: null }]) {
      const world = setup(event(type, actor, 'pat'), {
        docs: { 'users/pat': { ...legacy, nutritionistId: 'nutri' } },
      });
      await world.handle('e1');
      assert.deepEqual(world.fcm.sent[0].tokens, devices);
    }
  });
}

for (const [name, input] of [
  ['the actor', event('planPublished', 'x', 'pat')],
  ['the recipient', event('patientLinked', 'y', 'y')],
]) {
  test(`a missing role never makes ${name} a nutritionist`, async () => {
    const world = setup(input, {
      docs: {
        'users/x': {},
        'users/y': { role: 'patient', nutritionistId: 'x' },
        'users/pat': { role: 'patient', nutritionistId: 'x' },
      },
    });
    await world.handle('e1');
    assert.equal(world.fcm.sent.length, 0);
  });
}

// A user may write their own role, as anyone may sign up with either one.
// Neither value reaches a user who has no relationship with them.
for (const role of ['nutritionist', 'patient']) {
  test(`an own role of ${role} cannot push to an unrelated patient`, async () => {
    const mine = { role, nutritionistId: 'lonely' };
    for (const input of [
      event('planPublished', 'me', 'lonely'),
      event('patientLinked', 'me', 'me'),
    ]) {
      const world = setup(input, {
        docs: { 'users/me': mine, 'deviceTokens/l-phone': { uid: 'lonely' } },
      });
      await world.handle('e1');
      assert.equal(world.fcm.sent.length, 0);
      assert.equal(world.result().status, 'rejected');
    }
  });
}

test('the actor is never the recipient, even if the two reads differ', () => {
  const result = recipientFor(event('planPublished', 'a', 'a'), {
    actor: { role: 'nutritionist' },
    patient: { role: 'patient', nutritionistId: 'a' },
    nutritionist: null,
  });
  assert.deepEqual(result, { reason: 'self' });
});

test('a nutritionist is never notified of their own action', async () => {
  const world = setup(event('planPublished', 'nutri', 'nutri'), {
    docs: { 'users/nutri': { role: 'nutritionist', nutritionistId: 'nutri' } },
  });
  await world.handle('e1');
  assert.equal(world.fcm.sent.length, 0);
  assert.equal(world.result().status, 'rejected');
});

test('recipients ignore anything else the client put in the event', async () => {
  const world = setup({
    ...event('planPublished', 'nutri', 'pat'),
    recipientUid: 'other',
    tokens: ['other-phone'],
  });
  await world.handle('e1');
  assert.deepEqual(world.fcm.sent[0].tokens, PATIENT_DEVICES);
});

test('processing the same event twice sends once', async () => {
  const world = setup(event('planPublished', 'nutri', 'pat'));
  await world.handle('e1');
  await world.handle('e1');
  assert.equal(world.fcm.sent.length, 1);
});

test('concurrent deliveries of one event send once', async () => {
  const world = setup(event('planPublished', 'nutri', 'pat'));
  await Promise.all([world.handle('e1'), world.handle('e1')]);
  assert.equal(world.fcm.sent.length, 1);
});

for (const status of ['processing', 'sent', 'rejected', 'failed']) {
  test(`an event already ${status} is a no-op`, async () => {
    const input = { ...event('planPublished', 'nutri', 'pat'), status };
    const world = setup(input);
    await world.handle('e1');
    assert.equal(world.fcm.sent.length, 0);
    assert.deepEqual(world.result(), input);
  });
}

test('a deleted event is a no-op', async () => {
  const world = setup(event('planPublished', 'nutri', 'pat'));
  await world.handle('missing');
  assert.equal(world.fcm.sent.length, 0);
});

test('a send error marks the event failed and is not retried', async () => {
  const messaging = fakeMessaging();
  messaging.sendEachForMulticast = async () => {
    throw new Error('network');
  };
  const world = setup(event('planPublished', 'nutri', 'pat'), { messaging });
  await assert.rejects(world.handle('e1'), /network/);
  assert.equal(world.result().status, 'failed');
});

for (const code of [
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
]) {
  test(`deletes only the token that failed with ${code}`, async () => {
    const world = setup(event('planPublished', 'nutri', 'pat'), {
      failures: { 'pat-tablet': code },
    });
    await world.handle('e1');
    assert.equal(world.db.store.has('deviceTokens/pat-tablet'), false);
    assert.equal(world.db.store.has('deviceTokens/pat-phone'), true);
    assert.equal(world.db.store.has('deviceTokens/nutri-phone'), true);
    assert.equal(world.result().sentCount, 1);
    assert.equal(world.result().tokenCount, 2);
  });
}

test('keeps tokens that failed for a temporary reason', async () => {
  const world = setup(event('planPublished', 'nutri', 'pat'), {
    failures: { 'pat-tablet': 'messaging/internal-error' },
  });
  await world.handle('e1');
  assert.equal(world.db.store.has('deviceTokens/pat-tablet'), true);
});

test('sends in groups of 500 when there are many devices', async () => {
  const docs = {};
  for (let i = 0; i < 600; i++) docs[`deviceTokens/t${i}`] = { uid: 'pat' };
  const world = setup(event('planPublished', 'nutri', 'pat'), { docs });
  await world.handle('e1');
  assert.deepEqual(
    world.fcm.sent.map((m) => m.tokens.length),
    [500, 102],
  );
});

test('a recipient with no devices is sent to nobody', async () => {
  const world = setup(event('planPublished', 'nutri', 'pat2'));
  await world.handle('e1');
  assert.equal(world.fcm.sent.length, 0);
  assert.equal(world.result().tokenCount, 0);
});
