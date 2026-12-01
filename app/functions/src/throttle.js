'use strict';

// Repeats of one alert are held back. The texts are fixed, so a repeat within
// the window would look exactly like the push that just arrived.

const WINDOW_MS = 60 * 1000;

const COLLECTION = 'notificationThrottles';

/**
 * One slot per type, actor, patient and recipient: nothing else blocks each
 * other. The recipient matters: linking with a second nutritionist right after
 * the first one must alert both.
 */
const slotId = ({ type, actorUid, patientUid }, recipientUid) =>
  [type, actorUid, patientUid, recipientUid].join('|');

function createThrottle({ db }) {
  const slot = (event, recipientUid) =>
    db.collection(COLLECTION).doc(slotId(event, recipientUid));

  /**
   * Takes the slot for an event whose change was saved at `at` (ms). False
   * when another event took it less than a window apart. Reading and writing
   * in one transaction makes concurrent deliveries agree on one winner.
   */
  function reserve(event, recipientUid, { eventId, at }) {
    const ref = slot(event, recipientUid);
    return db.runTransaction(async (transaction) => {
      const held = (await transaction.get(ref)).data();
      if (held && Math.abs(at - held.at) < WINDOW_MS) return false;
      transaction.set(ref, { at, eventId });
      return true;
    });
  }

  /** Frees a slot whose push reached no device, so the next one is tried. */
  function release(event, recipientUid, { eventId }) {
    const ref = slot(event, recipientUid);
    return db.runTransaction(async (transaction) => {
      const held = (await transaction.get(ref)).data();
      if (held?.eventId === eventId) transaction.delete(ref);
    });
  }

  return { reserve, release };
}

module.exports = { WINDOW_MS, COLLECTION, createThrottle };
