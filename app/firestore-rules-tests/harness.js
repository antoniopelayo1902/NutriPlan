'use strict';

const { readFileSync } = require('node:fs');
const path = require('node:path');
const { initializeTestEnvironment } = require('@firebase/rules-unit-testing');
const { doc, collection, serverTimestamp, setDoc } = require('firebase/firestore');

/** A demo- project id exists only in the emulator. */
const PROJECT_ID = 'demo-nutriplan';

const SEED = {
  'users/nutri': { role: 'nutritionist', name: 'N' },
  'users/other': { role: 'nutritionist', name: 'O' },
  'users/pat': { role: 'patient', name: 'P', nutritionistId: 'nutri' },
  'users/lonely': { role: 'patient', name: 'L', nutritionistId: null },
  'users/man': { role: 'patient', manual: true, name: 'M', nutritionistId: 'nutri' },
  'users/pat/plan/current': { nutritionistId: 'nutri', weeks: 4 },
  'users/pat/days/2026-11-30': { date: new Date('2026-11-30'), meals: [] },
  'users/pat/activityLogs/a1': { date: new Date('2026-11-30') },
  'users/pat/measurements/m1': { date: new Date('2026-11-30') },
  'nutritionists/nutri': { name: 'N' },
  'options/o1': { slot: 'comida', dish: 'D' },
  'deviceTokens/tok-pat': { uid: 'pat', platform: 'ios' },
  'deviceTokens/tok-nutri': { uid: 'nutri', platform: 'android' },
  'notificationEvents/old': { type: 'mealSwapped', actorUid: 'pat', patientUid: 'pat' },
};

async function startEnvironment() {
  const env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: readFileSync(path.join(__dirname, '../firestore.rules'), 'utf8'),
    },
  });
  const as = (uid) =>
    (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).firestore();
  const reset = async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      for (const [key, data] of Object.entries(SEED)) {
        await setDoc(doc(db, key), data);
      }
    });
  };
  return { env, as, reset };
}

/** The same shape as NotificationEvents.build in the app. */
const eventData = (type, actorUid, patientUid) => ({
  type,
  actorUid,
  patientUid,
  createdAt: serverTimestamp(),
});

const eventRef = (db) => doc(collection(db, 'notificationEvents'));

module.exports = { startEnvironment, eventData, eventRef };
