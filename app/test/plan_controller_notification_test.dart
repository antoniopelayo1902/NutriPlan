import 'package:flutter_test/flutter_test.dart';
import 'package:nutriplan/application/plan_controller.dart';
import 'package:nutriplan/domain/models/equivalent_option.dart';
import 'package:nutriplan/domain/models/fit.dart';
import 'package:nutriplan/domain/models/plan.dart';

import 'fakes/in_memory_plan_repository.dart';
import 'fakes/seed.dart';

DateTime now() => DateTime(2026, 10, 8, 10);

void main() {
  final DateTime today = DateTime(2026, 10, 8);
  final String comida = SeedData.mealId(3, MealSlot.comida);
  late InMemoryPlanRepository repo;
  late PlanController plan;

  setUp(() async {
    final SeedData seed = SeedData.build(now);
    repo = InMemoryPlanRepository(
      plan: seed.plan,
      options: seed.options,
      clock: now,
    );
    plan = PlanController(repository: repo, clock: now);
    await plan.load();
  });

  EquivalentOption option(Fit fit) => plan
      .optionsFor(MealSlot.comida)
      .firstWhere(
        (EquivalentOption o) => plan.fitFor(today, comida, o)!.fit == fit,
      );

  test('a meal check-off does not request a notification', () async {
    await plan.toggleDone(today, comida);
    await plan.toggleDone(today, comida);
    expect(repo.savedSwapFlags, <bool>[false, false]);
  });

  for (final Fit fit in <Fit>[Fit.yes, Fit.adjust]) {
    test('a ${fit.name} swap requests one notification', () async {
      await plan.applySwap(today, comida, option(fit));
      expect(repo.savedSwapFlags, <bool>[true]);
    });
  }

  test('a refused swap writes nothing and requests nothing', () async {
    await plan.applySwap(today, comida, option(Fit.no));
    expect(repo.savedSwapFlags, isEmpty);
  });

  test('a check-off after a swap does not repeat the request', () async {
    await plan.applySwap(today, comida, option(Fit.yes));
    await plan.toggleDone(today, comida);
    expect(repo.savedSwapFlags, <bool>[true, false]);
  });
}
