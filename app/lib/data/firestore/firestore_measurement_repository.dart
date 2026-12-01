import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';

import '../../domain/models/measurement.dart';
import '../../domain/repositories/measurement_repository.dart';
import '../notification_events.dart';
import 'firestore_mappers.dart';
import 'firestore_paths.dart';

/// Medidas de las consultas en users/{uid}/measurements.
class FirestoreMeasurementRepository implements MeasurementRepository {
  FirestoreMeasurementRepository({required this.uid});

  final String uid;

  /// Todas las medidas, de la más antigua a la más reciente.
  @override
  Future<List<Measurement>> loadAll() async {
    final QuerySnapshot<Map<String, dynamic>> snap =
        await FirestorePaths.measurements(uid).orderBy('date').get();
    return <Measurement>[
      for (final QueryDocumentSnapshot<Map<String, dynamic>> d in snap.docs)
        FirestoreMappers.measurementFromMap(d.id, d.data()),
    ];
  }

  /// Create: the nutritionist records a new measurement (automatic id) and the
  /// patient is notified.
  Future<void> add(Measurement m) async {
    final WriteBatch batch = FirestorePaths.db.batch();
    batch.set(
      FirestorePaths.measurements(uid).doc(),
      FirestoreMappers.measurementToMap(m),
    );
    NotificationEvents.addTo(
      batch,
      type: NotificationEventType.measurementAdded,
      actorUid: FirebaseAuth.instance.currentUser!.uid,
      patientUid: uid,
    );
    await batch.commit();
  }

  /// Update: reemplaza la medida [m.id].
  Future<void> update(Measurement m) async {
    await FirestorePaths.measurements(uid)
        .doc(m.id)
        .set(FirestoreMappers.measurementToMap(m));
  }

  /// Delete: borra la medida [id].
  Future<void> remove(String id) async {
    await FirestorePaths.measurements(uid).doc(id).delete();
  }
}
