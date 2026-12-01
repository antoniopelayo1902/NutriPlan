import 'dart:async';

import 'registration_marker.dart';

/// Orders device registration and removal. Everything runs one at a time, so
/// a late cleanup never invalidates the token registered by the account that
/// signed in afterwards. Takes the Firebase calls so it can be tested.
class DeviceRegistration {
  DeviceRegistration({
    required RegistrationMarker marker,
    required bool Function() signedOut,
    required Future<void> Function() invalidateToken,
    this.timeout = const Duration(seconds: 5),
  }) : _marker = marker,
       _signedOut = signedOut,
       _invalidateToken = invalidateToken;

  final RegistrationMarker _marker;
  final bool Function() _signedOut;
  final Future<void> Function() _invalidateToken;
  final Duration timeout;

  Future<void> _queue = Future<void>.value();

  /// Changes on each removal: an earlier registration request no longer writes.
  int _generation = 0;

  /// In-memory backup of the note, in case the disk fails.
  bool _linked = false;

  int get generation => _generation;

  void cancelPending() => _generation++;

  Future<void> _inTurn(Future<void> Function() work) {
    final Future<void> result = _queue.then((_) => work());
    _queue = result.catchError((Object _) {});
    return result;
  }

  /// Links the device unless it was removed after [since]. The note is saved
  /// before writing. The server reply is awaited outside the queue: offline it
  /// never arrives and must not block a removal.
  Future<void> register({
    required int since,
    required Future<String?> Function() fetchToken,
    required Future<void> Function(String token) save,
  }) async {
    Future<void>? write;
    await _inTurn(() async {
      if (since != _generation) return;
      final String? token = await fetchToken();
      if (token == null || since != _generation) return;
      try {
        await _marker.set();
      } catch (_) {
        // It still registers without the note; only the retry is lost.
      }
      if (since != _generation) return;
      _linked = true;
      write = save(token);
    });
    await write;
  }

  /// Removal on sign-out, while the session is still open. Deletes the
  /// registration and invalidates the token; if neither works, the note stays
  /// for [retryPending]. The caller waits briefly, but the queue is not
  /// released until Firebase finishes.
  Future<void> release(Future<void> Function() deleteMapping) {
    cancelPending();
    return _inTurn(() async {
      if (!_linked && !await _marker.exists()) return;
      bool released = false;
      try {
        await deleteMapping().timeout(timeout);
        released = true;
      } catch (_) {}
      try {
        await _invalidateToken();
        released = true;
      } catch (_) {}
      if (released) {
        _linked = false;
        await _marker.clear();
      }
    }).timeout(timeout * 2, onTimeout: () {}).catchError((Object _) {});
  }

  /// No session (on app launch, or if Firebase ended it): invalidates a token
  /// left linked; the function later deletes the dead registration. Does
  /// nothing if another account signed in: its registration replaces it.
  Future<void> retryPending() => _inTurn(() async {
    if (!_signedOut() || !await _marker.exists() || !_signedOut()) return;
    await _invalidateToken();
    await _marker.clear();
  }).catchError((Object _) {});
}
