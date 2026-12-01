'use strict';

// The batches and queries the app really runs, replayed against the rules.
const { test, before, beforeEach, after } = require('node:test');
const { assertSucceeds: ok } = require('@firebase/rules-unit-testing');
const f = require('firebase/firestore');
const { startEnvironment, eventData, eventRef } = require('./harness');

let world;
before(async () => (world = await startEnvironment()));
beforeEach(() => world.reset());
after(() => world.env.cleanup());

/** One batch: the changes plus exactly one outbox event. */
async function commit(uid, type, patientUid, changes) {
  const db = world.as(uid);
  const batch = f.writeBatch(db);
  changes(batch, (path) => f.doc(db, path));
  batch.set(eventRef(db), eventData(type, uid, patientUid));
  await ok(batch.commit());
}

test('QR link', () =>
  commit('lonely', 'patientLinked', 'lonely', (batch, at) =>
    batch.update(at('users/lonely'), { nutritionistId: 'nutri' })));

test('nutritionist publishes a menu, then portions', async () => {
  await commit('nutri', 'planPublished', 'pat', (batch, at) => {
    batch.update(at('users/pat/plan/current'), { weeks: 4 });
    for (let i = 1; i <= 14; i++) {
      batch.set(at(`users/pat/days/d${i}`), { date: new Date(), meals: [] });
    }
  });
  await commit('nutri', 'targetsUpdated', 'pat', (batch, at) =>
    batch.update(at('users/pat/plan/current'), { dailyTargets: {} }));
});

test('first menu for a manual patient', () =>
  commit('nutri', 'planPublished', 'man', (batch, at) =>
    batch.set(at('users/man/plan/current'), { weeks: 4 })));

test('measurements: add with event, then edit and delete', async () => {
  await commit('nutri', 'measurementAdded', 'pat', (batch, at) =>
    batch.set(at('users/pat/measurements/m2'), { date: new Date() }));
  const at = f.doc(world.as('nutri'), 'users/pat/measurements/m2');
  await ok(f.setDoc(at, { date: new Date() }));
  await ok(f.deleteDoc(at));
});

test('patient swaps, checks off and logs activity', async () => {
  await commit('pat', 'mealSwapped', 'pat', (batch, at) =>
    batch.set(at('users/pat/days/2026-11-30'), { date: new Date(), meals: [] }));
  const db = world.as('pat');
  await ok(f.setDoc(f.doc(db, 'users/pat/days/2026-11-30'), { meals: [] }));
  await ok(f.setDoc(f.doc(db, 'users/pat/activityLogs/a2'), { date: new Date() }));
  await ok(f.deleteDoc(f.doc(db, 'users/pat/activityLogs/a2')));
});

test('a patient imports the plan of another patient', async () => {
  const db = world.as('lonely');
  await ok(f.getDoc(f.doc(db, 'users/pat/plan/current')));
  await ok(f.getDocs(f.query(f.collection(db, 'users/pat/days'),
    f.where('date', '>=', new Date('2026-11-01')))));
  await commit('lonely', 'planImported', 'lonely', (batch, at) => {
    batch.set(at('users/lonely/plan/current'), { weeks: 4 });
    batch.set(at('users/lonely/days/2026-11-30'), { meals: [] });
  });
});

test('the reads of the screens and the catalog loader', async () => {
  const db = world.as('pat');
  const list = (path, ...clauses) => ok(f.getDocs(f.query(f.collection(db, path), ...clauses)));
  await list('users/pat/days', f.where('date', '>=', new Date('2026-11-30')),
    f.where('date', '<', new Date('2026-12-07')), f.orderBy('date'));
  await list('users/pat/activityLogs', f.orderBy('date'));
  await list('users/pat/measurements', f.orderBy('date'));
  await list('options');
  await list('options', f.where('slot', '==', 'comida'));
  await ok(f.getDoc(f.doc(db, 'nutritionists/nutri')));
  await ok(f.setDoc(f.doc(db, 'options/o2'), { slot: 'cena' }));
  await ok(f.setDoc(f.doc(db, 'nutritionists/nutri'), { name: 'N' }));
});

/** UserService.deleteAccount, step by step and in the same order. */
async function deleteAccount(uid) {
  const db = world.as(uid);
  const wipe = async (query) => {
    const snapshot = await ok(f.getDocs(query));
    const batch = f.writeBatch(db);
    snapshot.docs.forEach((d) => batch.delete(d.ref));
    await ok(batch.commit());
  };
  await wipe(f.query(f.collection(db, 'deviceTokens'), f.where('uid', '==', uid)));
  for (const name of ['days', 'activityLogs', 'measurements']) {
    await wipe(f.collection(db, 'users', uid, name));
  }
  await ok(f.deleteDoc(f.doc(db, 'users', uid, 'plan', 'current')));
  const patients = await ok(f.getDocs(
    f.query(f.collection(db, 'users'), f.where('nutritionistId', '==', uid))));
  for (const p of patients.docs) {
    await ok(f.updateDoc(p.ref, { nutritionistId: null }));
  }
  await ok(f.deleteDoc(f.doc(db, 'nutritionists', uid)));
  await ok(f.deleteDoc(f.doc(db, 'users', uid)));
}

test('a patient deletes their account', () => deleteAccount('pat'));

test('a nutritionist deletes their account and releases patients', () =>
  deleteAccount('nutri'));

test('an account with no devices or history can be deleted', () =>
  deleteAccount('lonely'));
