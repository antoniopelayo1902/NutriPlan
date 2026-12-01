'use strict';

// One-time cleanup, run by hand at deploy time. Older app builds saved the
// device token in users/{uid}, where every signed-in account could read it.
// Prints counts only: never a token.

const { initializeApp } = require('firebase-admin/app');
const { getFirestore, FieldPath, FieldValue } = require('firebase-admin/firestore');

const { parseArgs, USAGE } = require('./cleanup-args');

const FIELDS = ['token', 'tokenUpdatedAt'];
const PAGE_SIZE = 400;

/** Walks all users; deletes the legacy fields only when `apply` is true. */
async function cleanUp(db, { apply }) {
  let scanned = 0;
  let affected = 0;
  let last = null;
  for (;;) {
    let query = db.collection('users').orderBy(FieldPath.documentId());
    if (last) query = query.startAfter(last);
    const page = await query.limit(PAGE_SIZE).get();
    if (page.empty) return { scanned, affected };
    const legacy = page.docs.filter((doc) =>
      FIELDS.some((field) => doc.get(field) !== undefined),
    );
    if (apply && legacy.length > 0) {
      const batch = db.batch();
      const removal = Object.fromEntries(
        FIELDS.map((field) => [field, FieldValue.delete()]),
      );
      for (const doc of legacy) batch.update(doc.ref, removal);
      await batch.commit();
    }
    scanned += page.size;
    affected += legacy.length;
    last = page.docs[page.docs.length - 1];
  }
}

async function main(argv) {
  const options = parseArgs(argv);
  if (options.error) {
    console.error(`${options.error}\n${USAGE}`);
    process.exitCode = 2;
    return;
  }
  const emulator = process.env.FIRESTORE_EMULATOR_HOST;
  console.log(
    `Project ${options.project}` +
      (emulator ? ` (emulator at ${emulator})` : ' (LIVE database)'),
  );
  initializeApp({ projectId: options.project });
  const { scanned, affected } = await cleanUp(getFirestore(), options);
  console.log(`Users read: ${scanned}. With legacy token fields: ${affected}.`);
  console.log(
    options.apply
      ? `Removed the fields from ${affected} users.`
      : 'Dry run: nothing was changed. Add --apply to remove the fields.',
  );
}

main(process.argv.slice(2)).catch((error) => {
  console.error(`Cleanup failed (safe to run again): ${error.message}`);
  process.exitCode = 1;
});
