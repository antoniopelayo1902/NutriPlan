'use strict';

// Fixed es-MX texts. They show on the lock screen, so they never include
// names, numbers, measurements, dishes or portions.

const ANDROID_CHANNEL_ID = 'cambios_plan';

const TEXTS = Object.freeze({
  planPublished: {
    title: 'Tu plan se actualizó',
    body: 'Tu nutriólogo publicó cambios en tu plan.',
  },
  targetsUpdated: {
    title: 'Tus porciones cambiaron',
    body: 'Tu nutriólogo ajustó tu plan.',
  },
  measurementAdded: {
    title: 'Hay novedades en tu progreso',
    body: 'Tienes datos nuevos en tu progreso.',
  },
  mealSwapped: {
    title: 'Cambio en un plan',
    body: 'Un paciente hizo un cambio en su plan.',
  },
  planImported: {
    title: 'Plan importado',
    body: 'Un paciente importó un plan nuevo.',
  },
  patientLinked: {
    title: 'Nuevo paciente vinculado',
    body: 'Un paciente se vinculó contigo.',
  },
});

/** The { title, body } shown for an event type. */
function messageFor(type) {
  return TEXTS[type];
}

/** The multicast message for all the devices of the recipient. */
function buildMessage({ type, patientUid }, tokens) {
  return {
    tokens,
    notification: { ...messageFor(type) },
    data: { type, patientUid },
    android: {
      priority: 'high',
      notification: { channelId: ANDROID_CHANNEL_ID },
    },
    apns: { payload: { aps: { sound: 'default' } } },
  };
}

module.exports = { ANDROID_CHANNEL_ID, messageFor, buildMessage };
