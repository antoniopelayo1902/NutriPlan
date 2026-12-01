'use strict';

const { test, before, beforeEach, after } = require('node:test');
const { assertSucceeds: ok, assertFails: denied } = require('@firebase/rules-unit-testing');
const f = require('firebase/firestore');
const { startEnvironment } = require('./harness');

let world;
before(async () => (world = await startEnvironment()));
beforeEach(() => world.reset());
after(() => world.env.cleanup());

const user = (db, uid) => f.doc(db, 'users', uid);
const patch = (as, uid, data) => f.updateDoc(user(world.as(as), uid), data);

test('a new patient creates their own document', async () => {
  const db = world.as('new');
  await ok(f.getDoc(user(db, 'new')));
  await ok(f.setDoc(user(db, 'new'), {
    role: 'patient', nutritionistId: null, createdAt: f.serverTimestamp(),
  }));
});

test('a new nutritionist creates user and catalog entry in one batch', async () => {
  const db = world.as('newn');
  const batch = f.writeBatch(db);
  batch.set(user(db, 'newn'), { role: 'nutritionist', name: 'N' });
  batch.set(f.doc(db, 'nutritionists/newn'), { name: 'N' });
  await ok(batch.commit());
});

test('a nutritionist creates a manual patient linked to themselves', async () => {
  await ok(f.setDoc(user(world.as('nutri'), 'm2'), {
    role: 'patient', manual: true, nutritionistId: 'nutri',
  }));
});

test('nobody creates a non-manual or foreign-linked user for another uid', async () => {
  const db = world.as('other');
  await denied(f.setDoc(user(db, 'v1'), { role: 'patient', nutritionistId: 'other' }));
  await denied(f.setDoc(user(db, 'v2'), { role: 'patient', manual: true, nutritionistId: 'nutri' }));
  await denied(f.setDoc(user(db, 'v3'), { role: 'patient', nutritionistId: null }));
});

test('the patient links, relinks and unlinks themselves', async () => {
  await ok(patch('lonely', 'lonely', { nutritionistId: 'nutri' }));
  await ok(patch('lonely', 'lonely', { nutritionistId: 'other' }));
  await ok(patch('lonely', 'lonely', { nutritionistId: null }));
});

test('a stranger cannot take over or drop a patient', async () => {
  await denied(patch('other', 'lonely', { nutritionistId: 'other' }));
  await denied(patch('other', 'pat', { nutritionistId: 'other' }));
  await denied(patch('other', 'pat', { nutritionistId: null }));
  await denied(patch('other', 'pat', { nutritionistId: f.deleteField() }));
  await denied(f.setDoc(user(world.as('other'), 'pat'), { role: 'patient', nutritionistId: 'other' }));
});

test('the current nutritionist can only release the patient', async () => {
  await denied(patch('nutri', 'pat', { nutritionistId: 'other' }));
  await denied(patch('nutri', 'pat', { nutritionistId: null, manual: true }));
  await ok(patch('nutri', 'pat', { nutritionistId: null }));
  // Already released: writing null again changes nothing.
  await ok(patch('nutri', 'pat', { nutritionistId: null }));
  await denied(patch('nutri', 'pat', { nutritionistId: 'nutri' }));
});

test('the link guard cannot be skipped by delete and recreate', async () => {
  const db = world.as('other');
  await denied(f.deleteDoc(user(db, 'pat')));
  const batch = f.writeBatch(db);
  batch.delete(user(db, 'pat'));
  batch.set(user(db, 'pat'), { role: 'patient', manual: true, nutritionistId: 'other' });
  await denied(batch.commit());
});

test('the manual flag cannot be changed by someone else', async () => {
  await denied(patch('nutri', 'man', { manual: false }));
  await denied(patch('other', 'pat', { manual: true }));
});

test("nobody changes another user's role", async () => {
  // The function trusts role, so it decides who can be pushed to.
  await denied(patch('other', 'lonely', { role: 'nutritionist' }));
  await denied(patch('other', 'nutri', { role: 'patient' }));
  await denied(patch('pat', 'nutri', { role: 'patient' }));
  await denied(patch('nutri', 'pat', { role: 'nutritionist' }));
  await denied(patch('nutri', 'man', { role: 'nutritionist' }));
  await denied(patch('other', 'lonely', { role: f.deleteField() }));
  await denied(f.setDoc(user(world.as('other'), 'lonely'), {
    role: 'nutritionist', name: 'L', nutritionistId: null,
  }));
  // Not even together with the one change a nutritionist may make.
  await denied(patch('nutri', 'pat', { nutritionistId: null, role: 'nutritionist' }));
  // Nor by deleting the document and creating it again.
  const db = world.as('other');
  const batch = f.writeBatch(db);
  batch.delete(user(db, 'lonely'));
  batch.set(user(db, 'lonely'), {
    role: 'nutritionist', manual: true, nutritionistId: 'other',
  });
  await denied(batch.commit());
});

test('nobody else adds or erases the role of an old account', async () => {
  // A missing role counts as patient, so it must stay in the owner's hands.
  await world.env.withSecurityRulesDisabled(async (context) => {
    await f.setDoc(user(context.firestore(), 'old'), {
      name: 'Old', nutritionistId: 'nutri',
    });
  });
  for (const uid of ['other', 'nutri']) {
    await denied(patch(uid, 'old', { role: 'nutritionist' }));
    await denied(patch(uid, 'old', { role: null }));
  }
  await denied(patch('other', 'nutri', { role: null }));
  await denied(patch('other', 'nutri', { role: f.deleteField() }));
  await denied(f.setDoc(user(world.as('other'), 'nutri'), { name: 'N' }));
  await ok(patch('old', 'old', { lastLoginAt: f.serverTimestamp() }));
  await ok(patch('nutri', 'old', { nutritionistId: null }));
});

test('existing profile writes and reads still work', async () => {
  await ok(patch('pat', 'pat', { lastLoginAt: f.serverTimestamp() }));
  await ok(patch('pat', 'pat', { token: f.deleteField(), tokenUpdatedAt: f.deleteField() }));
  await ok(patch('nutri', 'nutri', { name: 'New' }));
  await ok(patch('nutri', 'pat', { objective: 'x' }));
  const db = world.as('nutri');
  await ok(f.getDocs(f.query(f.collection(db, 'users'), f.where('nutritionistId', '==', 'nutri'))));
  await ok(f.getDoc(user(world.as('lonely'), 'nutri')));
});

test('signed-out clients get nothing', async () => {
  const db = world.as(null);
  await denied(f.getDoc(user(db, 'pat')));
  await denied(f.getDoc(f.doc(db, 'users/pat/plan/current')));
  await denied(f.getDoc(f.doc(db, 'options/o1')));
  await denied(f.getDoc(f.doc(db, 'nutritionists/nutri')));
  await denied(f.setDoc(user(db, 'x'), { role: 'patient' }));
});

test('unknown collections are denied', async () => {
  const db = world.as('pat');
  for (const path of ['secrets/a', 'nutritionists/nutri/x/y', 'deviceTokens/t/x/y']) {
    await denied(f.getDoc(f.doc(db, path)));
    await denied(f.setDoc(f.doc(db, path), { a: 1 }));
  }
});
