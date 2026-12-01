'use strict';

const { validateEvent, recipientFor, isId } = require('./events');
const { buildMessage } = require('./messages');
const { staleTokenErrors } = require('./tokens');
const { createThrottle } = require('./throttle');

/** Most tokens FCM accepts in one multicast send. */
const BATCH_SIZE = 500;

/**
 * Processes notificationEvents/{eventId} once: pending (no status) moves to
 * processing and then to sent, rejected or failed.
 */
function createHandler({ db, messaging, serverTimestamp, now = Date.now }) {
  const throttle = createThrottle({ db });
  const userData = async (uid) =>
    (await db.collection('users').doc(uid).get()).data() ?? null;

  /** Takes the event if nobody has. A redelivery gets null. */
  const claim = (ref) =>
    db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      const event = snapshot.data();
      if (!event || (event.status ?? 'pending') !== 'pending') return null;
      transaction.update(ref, { status: 'processing' });
      return event;
    });

  async function resolveRecipient(event) {
    const [actor, patient] = await Promise.all([
      userData(event.actorUid),
      userData(event.patientUid),
    ]);
    const linked = patient?.nutritionistId;
    const nutritionist = isId(linked) ? await userData(linked) : null;
    return recipientFor(event, { actor, patient, nutritionist });
  }

  /** Sends to every device of the recipient and forgets the dead ones. */
  async function deliver(event, recipientUid) {
    const devices = await db
      .collection('deviceTokens')
      .where('uid', '==', recipientUid)
      .get();
    const tokens = devices.docs.map((doc) => doc.id);
    let sentCount = 0;
    for (let i = 0; i < tokens.length; i += BATCH_SIZE) {
      const batch = tokens.slice(i, i + BATCH_SIZE);
      const result = await messaging.sendEachForMulticast(
        buildMessage(event, batch),
      );
      sentCount += result.successCount;
      await Promise.all(
        staleTokenErrors(batch, result.responses).map((token) =>
          db.collection('deviceTokens').doc(token).delete(),
        ),
      );
    }
    return { tokenCount: tokens.length, sentCount };
  }

  /** Delivers unless the same alert just went out. */
  async function deliverOnce(eventId, event, recipientUid) {
    // The server time of the change (the rules require request.time).
    const claimed = { eventId, at: event.createdAt?.toMillis() ?? now() };
    if (!(await throttle.reserve(event, recipientUid, claimed))) {
      return { status: 'rejected', reason: 'throttled' };
    }
    let counts;
    try {
      counts = await deliver(event, recipientUid);
    } finally {
      if (!counts?.sentCount) {
        await throttle.release(event, recipientUid, claimed);
      }
    }
    return { status: 'sent', ...counts };
  }

  async function outcome(eventId, event) {
    const invalid = validateEvent(event);
    if (invalid) return { status: 'rejected', reason: invalid };
    const { recipientUid, reason } = await resolveRecipient(event);
    if (reason) return { status: 'rejected', reason };
    return deliverOnce(eventId, event, recipientUid);
  }

  return async function handle(eventId) {
    const ref = db.collection('notificationEvents').doc(eventId);
    const event = await claim(ref);
    if (!event) return;
    let result;
    try {
      result = await outcome(eventId, event);
    } catch (error) {
      await ref.update({ status: 'failed', processedAt: serverTimestamp() });
      throw error;
    }
    await ref.update({ ...result, processedAt: serverTimestamp() });
  };
}

module.exports = { createHandler };
