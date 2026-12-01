'use strict';

// The server code (functions/) against the emulator: real transactions for the
// throttle, and the one-time legacy token cleanup. Needs `npm install` in
// ../functions.
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { createRequire } = require('node:module');
const path = require('node:path');
const { promisify } = require('node:util');

const FUNCTIONS = path.join(__dirname, '../functions');
const fromFunctions = createRequire(path.join(FUNCTIONS, 'package.json'));
const { createHandler } = require('../functions/src/handler');

const PROJECT = 'demo-nutriplan';
let db;
let app;

before(() => {
  // Without the emulator these would reach a real database: refuse to run.
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, 'emulator only');
  const { initializeApp } = fromFunctions('firebase-admin/app');
  app = initializeApp({ projectId: PROJECT });
  db = fromFunctions('firebase-admin/firestore').getFirestore(app);
});
beforeEach(async () => {
  for (const ref of await db.listCollections()) await db.recursiveDelete(ref);
});
after(() => fromFunctions('firebase-admin/app').deleteApp(app));

test('concurrent events push once under real transactions', async () => {
  const { Timestamp, FieldValue } = fromFunctions('firebase-admin/firestore');
  await db.doc('users/nutri').set({ role: 'nutritionist' });
  await db.doc('users/pat').set({ nutritionistId: 'nutri' });
  await db.doc('deviceTokens/tok-pat').set({ uid: 'pat' });
  const sent = [];
  const handle = createHandler({
    db,
    messaging: {
      sendEachForMulticast: async (message) => {
        sent.push(message);
        return { successCount: 1, responses: [{ success: true }] };
      },
    },
    serverTimestamp: () => FieldValue.serverTimestamp(),
  });
  const add = async (id, type) => {
    await db.doc(`notificationEvents/${id}`).set({
      type, actorUid: 'nutri', patientUid: 'pat', createdAt: Timestamp.now(),
    });
    return id;
  };
  const ids = [];
  for (let i = 0; i < 8; i++) ids.push(await add(`e${i}`, 'planPublished'));
  ids.push(await add('other-type', 'targetsUpdated'));
  // Each event twice, as a redelivery would.
  await Promise.all([...ids, ...ids].map((id) => handle(id)));
  assert.deepEqual(sent.map((m) => m.data.type).sort(), [
    'planPublished', 'targetsUpdated',
  ]);
  const docs = await Promise.all(
    ids.map((id) => db.doc(`notificationEvents/${id}`).get()),
  );
  const outcomes = docs.map((d) => d.get('reason') ?? d.get('status'));
  assert.equal(outcomes.filter((o) => o === 'sent').length, 2);
  assert.equal(outcomes.filter((o) => o === 'throttled').length, 7);
});

const SECRET = 'SECRET-TOKEN-VALUE';
const USERS = 905;

async function seedLegacy() {
  let batch = db.batch();
  for (let i = 0; i < USERS; i++) {
    // Every third user is clean; one kind only has a null token.
    const legacy = [{ token: `${SECRET}-${i}`, tokenUpdatedAt: new Date() },
      { token: null }, {}][i % 3];
    batch.set(db.doc(`users/u${String(i).padStart(4, '0')}`), {
      name: `N${i}`, role: 'patient', ...legacy,
    });
    if (i % 400 === 399) {
      await batch.commit();
      batch = db.batch();
    }
  }
  await batch.commit();
}

const run = (...args) =>
  promisify(execFile)(
    process.execPath,
    ['scripts/cleanup-legacy-tokens.js', ...args],
    { cwd: FUNCTIONS },
  );

const countLegacy = async () =>
  (await db.collection('users').get()).docs.filter(
    (d) => d.get('token') !== undefined || d.get('tokenUpdatedAt') !== undefined,
  ).length;

const WITH_FIELDS = Math.ceil(USERS / 3) + Math.ceil((USERS - 1) / 3);

test('the cleanup is a dry run by default and prints no token', async () => {
  await seedLegacy();
  const { stdout, stderr } = await run('--project', PROJECT);
  assert.match(stdout, /emulator/);
  assert.match(stdout, new RegExp(`Users read: ${USERS}\\. .*: ${WITH_FIELDS}\\.`));
  assert.match(stdout, /Dry run/);
  assert.doesNotMatch(stdout + stderr, new RegExp(SECRET));
  assert.equal(await countLegacy(), WITH_FIELDS);
});

test('the cleanup with --apply removes only the legacy fields', async () => {
  await seedLegacy();
  const first = await run('--project', PROJECT, '--apply');
  assert.match(first.stdout, new RegExp(`Removed the fields from ${WITH_FIELDS}`));
  assert.doesNotMatch(first.stdout + first.stderr, new RegExp(SECRET));
  assert.equal(await countLegacy(), 0);
  const all = await db.collection('users').get();
  assert.equal(all.size, USERS);
  assert.ok(all.docs.every((d) => d.get('name') && d.get('role') === 'patient'));
  const again = await run('--project', PROJECT, '--apply');
  assert.match(again.stdout, /legacy token fields: 0\./);
});

test('the cleanup refuses to run without an explicit project', async () => {
  await seedLegacy();
  await assert.rejects(run('--apply'), (error) => error.code === 2);
  assert.equal(await countLegacy(), WITH_FIELDS);
});
