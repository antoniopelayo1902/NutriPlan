import 'dart:async';

import 'package:nutriplan/data/device_registration.dart';
import 'package:nutriplan/data/registration_marker.dart';

/// A phone with its FCM token, the note on disk and the server's token docs.
class FakePushDevice implements RegistrationMarker {
  bool online = true;
  bool marked = false;
  bool markerFails = false;
  String? user;
  int _token = 1;

  /// deviceTokens on the server: token to uid.
  final Map<String, String> mappings = <String, String>{};
  final List<String> invalidated = <String>[];
  int mappingDeletes = 0;

  Completer<void>? _invalidation;
  Completer<void>? _fetch;

  /// The next token invalidation or read waits for the returned completer.
  Completer<void> holdInvalidation() => _invalidation = Completer<void>();
  Completer<void> holdFetch() => _fetch = Completer<void>();

  /// A new instance over the same phone, as after restarting the app.
  DeviceRegistration open() => DeviceRegistration(
    marker: this,
    signedOut: () => user == null,
    invalidateToken: _invalidate,
    timeout: const Duration(milliseconds: 10),
  );

  Future<String?> fetchToken() async {
    final String current = 'token-$_token';
    await _fetch?.future;
    return current;
  }

  /// Like Firestore: offline, the write never answers.
  Future<void> save(String uid, String token) {
    if (!online) return Completer<void>().future;
    mappings[token] = uid;
    return Future<void>.value();
  }

  Future<void> deleteMapping() {
    mappingDeletes++;
    if (!online) return Completer<void>().future;
    mappings.remove('token-$_token');
    return Future<void>.value();
  }

  /// Like deleteToken: needs network; the next read gives a new token.
  Future<void> _invalidate() async {
    final Completer<void>? gate = _invalidation;
    _invalidation = null;
    await gate?.future;
    if (!online) throw StateError('offline');
    invalidated.add('token-$_token');
    _token++;
  }

  @override
  Future<bool> exists() async => marked;

  @override
  Future<void> set() async {
    if (markerFails) throw StateError('disk');
    marked = true;
  }

  @override
  Future<void> clear() async => marked = false;
}
