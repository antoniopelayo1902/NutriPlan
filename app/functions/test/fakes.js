'use strict';

const { createHandler } = require('../src/handler');

/** Documents here are flat; a shallow copy keeps Timestamp-like values. */
const copy = (doc) => (doc === undefined ? doc : { ...doc });

/** Just enough of Firestore for the handler, backed by a plain object. */
function fakeDb(initial) {
  const store = new Map(Object.entries(structuredClone(initial)));
  const ref = (path) => ({
    path,
    get: async () => {
      const snapshot = copy(store.get(path));
      return { data: () => snapshot };
    },
    update: async (changes) => {
      store.set(path, { ...store.get(path), ...changes });
    },
    set: async (data) => {
      store.set(path, copy(data));
    },
    delete: async () => {
      store.delete(path);
    },
  });
  const collection = (name) => ({
    doc: (id) => ref(`${name}/${id}`),
    where: (field, _, value) => ({
      get: async () => ({
        docs: [...store]
          .filter(([p, d]) => p.startsWith(`${name}/`) && d[field] === value)
          .map(([p]) => ({ id: p.slice(name.length + 1) })),
      }),
    }),
  });
  // Transactions run one at a time, like Firestore's serializable ones.
  let queue = Promise.resolve();
  const transaction = {
    get: (r) => r.get(),
    set: (r, d) => r.set(d),
    update: (r, c) => r.update(c),
    delete: (r) => r.delete(),
  };
  const runTransaction = (work) => {
    const result = queue.then(() => work(transaction));
    queue = result.catch(() => {});
    return result;
  };
  return { store, collection, runTransaction };
}

/** Records every multicast; `failures` maps a token to an error code. */
function fakeMessaging(failures = {}) {
  const sent = [];
  return {
    sent,
    sendEachForMulticast: async (message) => {
      sent.push(message);
      const responses = message.tokens.map((token) =>
        failures[token]
          ? { success: false, error: { code: failures[token] } }
          : { success: true },
      );
      return {
        responses,
        successCount: responses.filter((r) => r.success).length,
      };
    },
  };
}

const USERS = {
  'users/nutri': { role: 'nutritionist', name: 'Nora Quintero', email: 'nora@x.mx' },
  'users/other': { role: 'nutritionist', name: 'Otro', email: 'otro@x.mx' },
  'users/pat': { role: 'patient', name: 'Pablo Ruiz', email: 'pablo@x.mx', nutritionistId: 'nutri' },
  'users/pat2': { role: 'patient', nutritionistId: 'nutri' },
  'users/lonely': { role: 'patient', nutritionistId: null },
  'users/manual': { role: 'patient', manual: true, nutritionistId: 'nutri' },
};

const DEVICES = {
  'deviceTokens/pat-phone': { uid: 'pat' },
  'deviceTokens/pat-tablet': { uid: 'pat' },
  'deviceTokens/nutri-phone': { uid: 'nutri' },
  'deviceTokens/other-phone': { uid: 'other' },
};

/** A world with one event, plus the handler wired to the fakes. */
function setup(event, { docs = {}, failures, messaging } = {}) {
  const db = fakeDb({
    ...USERS,
    ...DEVICES,
    'notificationEvents/e1': event,
    ...docs,
  });
  const fcm = messaging ?? fakeMessaging(failures);
  const handle = createHandler({ db, messaging: fcm, serverTimestamp: () => 'now' });
  return { db, fcm, handle, result: () => db.store.get('notificationEvents/e1') };
}

const event = (type, actorUid, patientUid) => ({ type, actorUid, patientUid });

/** A createdAt like Firestore's Timestamp. */
const at = (ms) => ({ toMillis: () => ms });

module.exports = { setup, event, fakeMessaging, at };
