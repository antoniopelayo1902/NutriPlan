'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { EVENT_TYPES } = require('../src/events');
const { messageFor, buildMessage } = require('../src/messages');

// The exact copy that may reach a lock screen. Fixed strings: no name,
// email, number, measurement, dish or portion can get in.
const EXPECTED = {
  planPublished: ['Tu plan se actualizó', 'Tu nutriólogo publicó cambios en tu plan.'],
  targetsUpdated: ['Tus porciones cambiaron', 'Tu nutriólogo ajustó tu plan.'],
  measurementAdded: ['Hay novedades en tu progreso', 'Tienes datos nuevos en tu progreso.'],
  mealSwapped: ['Cambio en un plan', 'Un paciente hizo un cambio en su plan.'],
  planImported: ['Plan importado', 'Un paciente importó un plan nuevo.'],
  patientLinked: ['Nuevo paciente vinculado', 'Un paciente se vinculó contigo.'],
};

test('there is Spanish copy for exactly the six event types', () => {
  assert.deepEqual([...EVENT_TYPES].sort(), Object.keys(EXPECTED).sort());
  for (const type of EVENT_TYPES) {
    const { title, body } = messageFor(type);
    assert.deepEqual([title, body], EXPECTED[type]);
  }
});

test('no title or body has personal or health details', () => {
  const personal = /\d|@|\{|\$|Nora|Quintero|Pablo|Ruiz|kg|avena|pollo/i;
  for (const type of EVENT_TYPES) {
    const { title, body } = messageFor(type);
    assert.doesNotMatch(`${title} ${body}`, personal, type);
  }
});

test('the message uses the cambios_plan channel and minimal data', () => {
  for (const type of EVENT_TYPES) {
    const message = buildMessage(
      { type, patientUid: 'pat', actorUid: 'nutri', name: 'Pablo Ruiz' },
      ['t1'],
    );
    assert.equal(message.android.notification.channelId, 'cambios_plan');
    assert.deepEqual(message.data, { type, patientUid: 'pat' });
    assert.deepEqual(message.notification, messageFor(type));
    assert.deepEqual(message.tokens, ['t1']);
    assert.doesNotMatch(JSON.stringify(message), /Pablo|Ruiz|nutri"/);
  }
});
