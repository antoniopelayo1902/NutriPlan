'use strict';

const { initializeApp } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getMessaging } = require('firebase-admin/messaging');
const { setGlobalOptions } = require('firebase-functions/v2');
const { onDocumentCreated } = require('firebase-functions/v2/firestore');

const { createHandler } = require('./src/handler');

initializeApp();
setGlobalOptions({ maxInstances: 10 });

/** Sends the push for one outbox document written next to a client change. */
exports.sendNotification = onDocumentCreated(
  'notificationEvents/{eventId}',
  (event) =>
    createHandler({
      db: getFirestore(),
      messaging: getMessaging(),
      serverTimestamp: () => FieldValue.serverTimestamp(),
    })(event.params.eventId),
);
