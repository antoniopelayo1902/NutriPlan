import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:nutriplan/data/device_registration.dart';

import '../fakes/fake_push_device.dart';

Future<void> tick() => Future<void>.delayed(const Duration(milliseconds: 1));

void main() {
  late FakePushDevice device;
  late DeviceRegistration registration;

  setUp(() {
    device = FakePushDevice();
    registration = device.open();
  });

  /// What keepRegistered does for [uid].
  Future<void> signIn(String uid) {
    device.user = uid;
    return registration.register(
      since: registration.generation,
      fetchToken: device.fetchToken,
      save: (String token) => device.save(uid, token),
    );
  }

  /// What AuthService.signOut does.
  Future<void> signOut() async {
    await registration.release(device.deleteMapping);
    device.user = null;
  }

  test('an online sign-out leaves nothing pending', () async {
    await signIn('a');
    await signOut();
    expect(device.mappings, isEmpty);
    expect(device.marked, isFalse);
  });

  test('an offline sign-out stays pending until the next launch', () async {
    await signIn('a');
    device.online = false;
    await signOut();
    expect(device.marked, isTrue);
    await registration.retryPending(); // still offline
    expect(device.marked, isTrue);

    device.online = true;
    registration = device.open(); // the app is opened again
    await registration.retryPending();
    expect(device.invalidated, <String>['token-1']);
    expect(device.marked, isFalse);
  });

  test('a session that ends by itself invalidates the token', () async {
    await signIn('a');
    device.user = null; // revoked: signOut never ran
    await registration.retryPending();
    expect(device.invalidated, <String>['token-1']);
    expect(device.marked, isFalse);
  });

  test('nothing is invalidated on a device that never registered', () async {
    await registration.retryPending();
    await signOut();
    expect(device.invalidated, isEmpty);
    expect(device.mappingDeletes, 0);
  });

  test('a retry does nothing once someone is signed in', () async {
    await signIn('a');
    device.online = false;
    await signOut();
    device.online = true;
    await signIn('b');
    await registration.retryPending();
    expect(device.invalidated, isEmpty);
    expect(device.mappings, <String, String>{'token-1': 'b'});
    expect(device.marked, isTrue);
  });

  test('a sign-in during a retry registers a token that stays valid', () async {
    await signIn('a');
    device.user = null;
    final Completer<void> gate = device.holdInvalidation();
    final Future<void> retry = registration.retryPending();
    await tick();
    final Future<void> next = signIn('b');
    await tick();
    expect(device.mappings.values, <String>['a']); // b waits for its turn
    gate.complete();
    await Future.wait(<Future<void>>[retry, next]);
    expect(device.invalidated, <String>['token-1']);
    expect(device.mappings['token-2'], 'b');
    expect(device.marked, isTrue); // b's registration is still tracked
  });

  test(
    'a slow cleanup does not hold sign-out, only the next sign-up',
    () async {
      await signIn('a');
      final Completer<void> gate = device.holdInvalidation();
      await signOut(); // returns although deleteToken has not finished
      final Future<void> next = signIn('b');
      await tick();
      expect(device.mappings, isEmpty);
      gate.complete();
      await next;
      expect(device.mappings, <String, String>{'token-2': 'b'});
      expect(device.marked, isTrue);
    },
  );

  test('a sign-out cancels a registration that had not written', () async {
    final Completer<void> gate = device.holdFetch();
    final Future<void> pending = signIn('a');
    await tick();
    final Future<void> out = signOut();
    gate.complete();
    await Future.wait(<Future<void>>[pending, out]);
    expect(device.mappings, isEmpty);
  });

  test('a registration asked before a sign-out never writes', () async {
    final int stale = registration.generation;
    await signOut();
    await registration.register(
      since: stale,
      fetchToken: device.fetchToken,
      save: (String token) => device.save('a', token),
    );
    expect(device.mappings, isEmpty);
  });

  test('a server write that never answers does not block sign-out', () async {
    device.online = false;
    unawaited(signIn('a'));
    await tick();
    expect(device.marked, isTrue); // noted before the write finished
    await signOut();
    expect(device.mappingDeletes, 1);
  });

  test('a failing note still lets the device register and leave', () async {
    device.markerFails = true;
    await signIn('a');
    expect(device.mappings, <String, String>{'token-1': 'a'});
    await signOut();
    expect(device.mappings, isEmpty);
  });
}
