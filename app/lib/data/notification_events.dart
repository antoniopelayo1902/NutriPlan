import 'package:cloud_firestore/cloud_firestore.dart';

import 'firestore/firestore_paths.dart';

/// Cambios que avisan a otra persona. Los nombres son los que aceptan las
/// reglas de Firestore y la Cloud Function.
enum NotificationEventType {
  planPublished,
  targetsUpdated,
  measurementAdded,
  mealSwapped,
  planImported,
  patientLinked,
}

/// Bandeja de salida de notificaciones. El evento va en el mismo batch que el
/// cambio: o se guardan los dos o ninguno. La Cloud Function decide a quién
/// avisar y con qué texto.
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
