'use strict';

// Pure rules of the event matrix: no IO in this file.

const NUTRITIONIST_EVENTS = [
  'planPublished',
  'targetsUpdated',
  'measurementAdded',
];
const PATIENT_EVENTS = ['mealSwapped', 'planImported', 'patientLinked'];
const EVENT_TYPES = [...NUTRITIONIST_EVENTS, ...PATIENT_EVENTS];

const isId = (value) =>
  typeof value === 'string' && value.length > 0 && !value.includes('/');

/** Returns why the event is malformed, or null when its shape is valid. */
function validateEvent(event) {
  if (!EVENT_TYPES.includes(event.type)) return 'unknown-type';
  if (!isId(event.actorUid) || !isId(event.patientUid)) return 'bad-ids';
  return null;
}

/**
 * Decides who is notified, using only user documents read by the server.
 * `actor` and `patient` are the data of users/{actorUid} and
 * users/{patientUid}, or null when missing. For patient events the
 * recipient is the patient's nutritionist, whose document is `nutritionist`.
 * Returns { recipientUid } or { reason }.
 */
function recipientFor(event, { actor, patient, nutritionist }) {
  if (!actor) return { reason: 'actor-missing' };
  if (!patient) return { reason: 'patient-missing' };
  // Like UserRole.parse in the app: old accounts without a role are patients.
  if ((patient.role ?? 'patient') !== 'patient') {
    return { reason: 'patient-wrong-role' };
  }
  let recipientUid;
  let recipient;
  if (NUTRITIONIST_EVENTS.includes(event.type)) {
    if (actor.role !== 'nutritionist') {
      return { reason: 'actor-not-nutritionist' };
    }
    if (patient.nutritionistId !== event.actorUid) {
      return { reason: 'not-linked' };
    }
    recipientUid = event.patientUid;
    recipient = patient;
  } else {
    if (event.actorUid !== event.patientUid) {
      return { reason: 'actor-not-patient' };
    }
    if (!isId(patient.nutritionistId)) return { reason: 'no-nutritionist' };
    if (!nutritionist) return { reason: 'recipient-missing' };
    if (nutritionist.role !== 'nutritionist') {
      return { reason: 'recipient-not-nutritionist' };
    }
    recipientUid = patient.nutritionistId;
    recipient = nutritionist;
  }
  if (recipientUid === event.actorUid) return { reason: 'self' };
  if (recipient.manual === true) return { reason: 'recipient-manual' };
  return { recipientUid };
}

module.exports = {
  EVENT_TYPES,
  NUTRITIONIST_EVENTS,
  PATIENT_EVENTS,
  isId,
  validateEvent,
  recipientFor,
};
