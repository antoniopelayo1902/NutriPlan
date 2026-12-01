'use strict';

const { test, before, beforeEach, after } = require('node:test');
const { assertSucceeds: ok, assertFails: denied } = require('@firebase/rules-unit-testing');
const f = require('firebase/firestore');
const { startEnvironment, eventData, eventRef } = require('./harness');

let world;
before(async () => (world = await startEnvironment()));
beforeEach(() => world.reset());
after(() => world.env.cleanup());

const device = (db, id) => f.doc(db, 'deviceTokens', id);
const tokenData = (uid) => ({ uid, platform: 'ios', updatedAt: f.serverTimestamp() });
const tokensOf = (db, uid) =>
  f.query(f.collection(db, 'deviceTokens'), f.where('uid', '==', uid));

test('a user writes, refreshes, reads, lists and deletes their tokens', async () => {
  const db = world.as('pat');
  await ok(f.setDoc(device(db, 'new'), tokenData('pat')));
  await ok(f.setDoc(device(db, 'new'), tokenData('pat')));
  await ok(f.getDoc(device(db, 'new')));
  await ok(f.getDocs(tokensOf(db, 'pat')));
  await ok(f.deleteDoc(device(db, 'new')));
});

test('on a shared device the last account to sign in takes the token', async () => {
  await ok(f.setDoc(device(world.as('lonely'), 'tok-pat'), tokenData('lonely')));
  await denied(f.getDoc(device(world.as('pat'), 'tok-pat')));
});

test('a token is never written for another uid or with extra keys', async () => {
  const db = world.as('other');
  await denied(f.setDoc(device(db, 'x'), tokenData('pat')));
  await denied(f.setDoc(device(db, 'tok-pat'), tokenData('pat')));
  await denied(f.setDoc(device(db, 'tok-pat'), tokenData('nutri')));
  await denied(f.updateDoc(device(db, 'tok-pat'), { platform: 'android' }));
  await denied(f.setDoc(device(db, 'x'), { ...tokenData('other'), extra: 1 }));
  await denied(f.setDoc(device(world.as(null), 'x'), tokenData('pat')));
});

test("other users cannot read, list or delete someone's tokens", async () => {
  const db = world.as('other');
  await denied(f.getDoc(device(db, 'tok-pat')));
  await denied(f.getDocs(f.collection(db, 'deviceTokens')));
  await denied(f.getDocs(tokensOf(db, 'pat')));
  await denied(f.deleteDoc(device(db, 'tok-pat')));
  await denied(f.getDoc(device(world.as(null), 'tok-pat')));
});

const TYPES = [
  ['planPublished', 'nutri'], ['targetsUpdated', 'nutri'], ['measurementAdded', 'nutri'],
  ['mealSwapped', 'pat'], ['planImported', 'pat'], ['patientLinked', 'pat'],
];

test('each event type can be created with a server timestamp', async () => {
  for (const [type, actor] of TYPES) {
    const db = world.as(actor);
    await ok(f.setDoc(eventRef(db), eventData(type, actor, 'pat')));
  }
});

test('forged or malformed events are denied', async () => {
  const db = world.as('pat');
  const good = eventData('mealSwapped', 'pat', 'pat');
  const { createdAt, ...noDate } = good;
  const { patientUid, ...noPatient } = good;
  const bad = [
    { ...good, actorUid: 'nutri' },
    { ...good, type: 'anything' },
    { ...good, status: 'sent' },
    { ...good, recipientUid: 'other' },
    { ...good, patientUid: 5 },
    { ...good, createdAt: new Date() },
    noDate,
    noPatient,
  ];
  for (const data of bad) await denied(f.setDoc(eventRef(db), data));
  await denied(f.setDoc(eventRef(world.as(null)), good));
});

test('no client reads, lists, updates or deletes events', async () => {
  for (const uid of ['pat', 'nutri', 'other']) {
    const db = world.as(uid);
    const old = f.doc(db, 'notificationEvents/old');
    await denied(f.getDoc(old));
    await denied(f.getDocs(f.collection(db, 'notificationEvents')));
    await denied(f.updateDoc(old, { status: 'pending' }));
    await denied(f.setDoc(old, eventData('mealSwapped', uid, uid)));
    await denied(f.deleteDoc(old));
  }
});

test('no client touches the throttle documents', async () => {
  const id = 'notificationThrottles/planPublished|nutri|pat|pat';
  await world.env.withSecurityRulesDisabled(async (context) => {
    await f.setDoc(f.doc(context.firestore(), id), { at: 1, eventId: 'e' });
  });
  for (const uid of ['pat', 'nutri', 'other', null]) {
    const db = world.as(uid);
    const slot = f.doc(db, id);
    await denied(f.getDoc(slot));
    await denied(f.getDocs(f.collection(db, 'notificationThrottles')));
    await denied(f.setDoc(slot, { at: Date.now() * 2, eventId: 'x' }));
    await denied(f.updateDoc(slot, { at: 0 }));
    await denied(f.deleteDoc(slot));
    await denied(f.setDoc(f.doc(db, 'notificationThrottles/new'), { at: 1 }));
  }
});

test('a denied event rolls back the change in its batch', async () => {
  const db = world.as('pat');
  const batch = f.writeBatch(db);
  batch.update(f.doc(db, 'users/pat'), { nutritionistId: 'other' });
  batch.set(eventRef(db), eventData('patientLinked', 'nutri', 'pat'));
  await denied(batch.commit());
  const after = await f.getDoc(f.doc(db, 'users/pat'));
  if (after.data().nutritionistId !== 'nutri') throw new Error('not atomic');
});
