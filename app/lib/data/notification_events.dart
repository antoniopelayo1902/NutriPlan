import 'package:cloud_firestore/cloud_firestore.dart';

import 'firestore/firestore_paths.dart';

/// Changes that notify another person. The names are the ones accepted by the
/// Firestore rules and the Cloud Function.
enum NotificationEventType {
  planPublished,
  targetsUpdated,
  measurementAdded,
  mealSwapped,
  planImported,
  patientLinked,
}

/// Notification outbox. The event goes in the same batch as the change: both
/// are saved or neither is. The Cloud Function decides who is notified and
/// with which text.
abstract final class NotificationEvents {
  static Map<String, dynamic> build({
    required NotificationEventType type,
    required String actorUid,
    required String patientUid,
  }) => <String, dynamic>{
    'type': type.name,
    'actorUid': actorUid,
    'patientUid': patientUid,
    'createdAt': FieldValue.serverTimestamp(),
  };

  static void addTo(
    WriteBatch batch, {
    required NotificationEventType type,
    required String actorUid,
    required String patientUid,
  }) {
    batch.set(
      FirestorePaths.notificationEvents().doc(),
      build(type: type, actorUid: actorUid, patientUid: patientUid),
    );
  }
}
