import 'package:cloud_firestore/cloud_firestore.dart';

import '../domain/errors.dart';
import '../domain/models/food_group.dart';
import '../domain/models/patient_summary.dart';
import '../domain/models/plan.dart';
import '../domain/models/portions.dart';
import '../domain/models/user_role.dart';
import '../domain/models/week_menu.dart';
import 'firestore/firestore_mappers.dart';
import 'firestore/firestore_paths.dart';
import 'notification_events.dart';
import 'plan_menu_service.dart';

/// Lecturas y escrituras de Firestore que hace la cuenta de nutriólogo.
abstract final class NutritionistService {
  /// Nombre del nutriólogo [uid].
  static Future<String> loadName(String uid) async {
    final DocumentSnapshot<Map<String, dynamic>> doc =
        await FirestorePaths.user(uid).get();
    if (!doc.exists) throw const NotFoundError('User not found');
    return doc.data()!['name'] as String;
  }

  /// Pacientes vinculados (users con nutritionistId igual a [uid]).
  static Future<List<PatientSummary>> patientsOf(String uid) async {
    final QuerySnapshot<Map<String, dynamic>> snap =
        await FirestorePaths.usersCollection()
            .where('nutritionistId', isEqualTo: uid)
            .get();
    final List<PatientSummary> out = <PatientSummary>[
      for (final QueryDocumentSnapshot<Map<String, dynamic>> d in snap.docs)
        PatientSummary(
          uid: d.id,
          name: d.data()['name'] as String,
          email: (d.data()['email'] as String?) ?? '',
          objective: (d.data()['objective'] as String?) ?? '',
        ),
    ];
    out.sort((PatientSummary a, PatientSummary b) => a.name.compareTo(b.name));
    return out;
  }

  /// Registro manual: un paciente sin cuenta propia que el nutriólogo
  /// captura desde la web. Empieza sin plan; el nutriólogo se lo arma.
  /// Regresa el uid del documento nuevo.
  static Future<String> createPatient({
    required String nutriUid,
    required String name,
    String email = '',
    String objective = '',
  }) async {
    if (name.trim().isEmpty) {
      throw const DomainValidationError('Name is required');
    }
    final DocumentReference<Map<String, dynamic>> ref =
        FirestorePaths.usersCollection().doc();
    await ref.set(<String, dynamic>{
      'role': UserRole.patient.name,
      'manual': true,
      'name': name.trim(),
      'email': email.trim(),
      'objective': objective.trim(),
      'nutritionistId': nutriUid,
      'createdAt': FieldValue.serverTimestamp(),
    });
    return ref.id;
  }

  /// Cambia el nombre en su usuario y en el catálogo de nutriólogos.
  static Future<void> rename(String uid, String name) async {
    if (name.trim().isEmpty) {
      throw const DomainValidationError('Name is required');
    }
    final WriteBatch batch = FirestorePaths.db.batch();
    batch.update(FirestorePaths.user(uid), <String, dynamic>{
      'name': name.trim(),
    });
    batch.set(FirestorePaths.nutritionist(uid), <String, dynamic>{
      'name': name.trim(),
    });
    await batch.commit();
  }

  /// El paciente [patientUid] queda vinculado con el nutriólogo [nutriUid].
  /// Regresa el nombre del nutriólogo para mostrarlo.
  static Future<String> link(String patientUid, String nutriUid) async {
    final DocumentSnapshot<Map<String, dynamic>> nutri =
        await FirestorePaths.user(nutriUid).get();
    if (!nutri.exists ||
        UserRole.parse(nutri.data()!['role']) != UserRole.nutritionist) {
      throw const NotFoundError('Nutritionist not found');
    }
    final WriteBatch batch = FirestorePaths.db.batch();
    batch.update(FirestorePaths.user(patientUid), <String, dynamic>{
      'nutritionistId': nutriUid,
    });
    NotificationEvents.addTo(
      batch,
      type: NotificationEventType.patientLinked,
      actorUid: patientUid,
      patientUid: patientUid,
    );
    await batch.commit();
    return nutri.data()!['name'] as String;
  }

  /// Quita al paciente de la lista: queda sin nutriólogo.
  static Future<void> unlink(String patientUid) async {
    await FirestorePaths.user(patientUid)
        .update(<String, dynamic>{'nutritionistId': null});
  }

  /// Porciones diarias del plan del paciente, o null si no tiene plan.
  static Future<Portions?> loadTargets(String patientUid) async {
    final DocumentSnapshot<Map<String, dynamic>> plan =
        await FirestorePaths.plan(patientUid).get();
    if (!plan.exists) return null;
    return FirestoreMappers.portionsFromMap(plan.data()!['dailyTargets']);
  }

  /// Mínimo por grupo: lo que piden las comidas del día más cargado, para
  /// que las porciones diarias nunca queden por debajo del plan.
  static Future<Portions> loadMinimums(String patientUid) async {
    final WeekMenu? menu = await PlanMenuService.loadMenu(patientUid);
    if (menu != null) return menu.minimumTargets;
    final QuerySnapshot<Map<String, dynamic>> days = await FirestorePaths.days(
      patientUid,
    ).get();
    final Map<FoodGroup, double> max = <FoodGroup, double>{};
    for (final QueryDocumentSnapshot<Map<String, dynamic>> d in days.docs) {
      final DayPlan day = FirestoreMappers.dayFromMap(d.data());
      Portions total = Portions.zero;
      for (final Meal m in day.meals) {
        total = total + m.portions;
      }
      for (final FoodGroup g in FoodGroup.values) {
        if (total[g] > (max[g] ?? 0)) max[g] = total[g];
      }
    }
    return Portions(max);
  }

  /// Publica las porciones nuevas en el plan del paciente.
  static Future<void> publishTargets({
    required String patientUid,
    required String nutriUid,
    required Portions targets,
  }) async {
    final WriteBatch batch = FirestorePaths.db.batch();
    batch.update(FirestorePaths.plan(patientUid), <String, dynamic>{
      'dailyTargets': FirestoreMappers.portionsToMap(targets),
      'nutritionistId': nutriUid,
      'publishedAt': Timestamp.now(),
    });
    NotificationEvents.addTo(
      batch,
      type: NotificationEventType.targetsUpdated,
      actorUid: nutriUid,
      patientUid: patientUid,
    );
    await batch.commit();
  }
}
