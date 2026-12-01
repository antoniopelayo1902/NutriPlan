import 'dart:async';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart'
    show TargetPlatform, defaultTargetPlatform, kIsWeb;

import 'device_registration.dart';
import 'firebase_emulators.dart';
import 'firestore/firestore_paths.dart';
import 'registration_marker.dart';

/// Notifications with Firebase Cloud Messaging, as in class. Stores which
/// account this device belongs to in deviceTokens/{token}.
abstract final class DeviceTokenService {
  static FirebaseMessaging get _messaging => FirebaseMessaging.instance;

  /// Web gets no notifications; they are also skipped with emulators (tests).
  static bool get _unsupported => kIsWeb || FirebaseEmulators.enabled;

  static const Duration _timeout = Duration(seconds: 5);

  static final DeviceRegistration _registration = DeviceRegistration(
    marker: FileRegistrationMarker(),
    signedOut: () => FirebaseAuth.instance.currentUser == null,
    invalidateToken: () => _messaging.deleteToken(),
    timeout: _timeout,
  );

  static String? _registered;

  /// Pide permiso de notificaciones y regresa el token del dispositivo.
  /// En iOS sin token de APNs (simulador o sin llave en Firebase) es null.
  static Future<String?> token() async {
    if (_unsupported) return null;
    try {
      await _messaging.requestPermission();
    } catch (_) {
      return null;
    }
    return _currentToken();
  }

  static Future<String?> _currentToken() async {
    if (_unsupported) return null;
    try {
      if (defaultTargetPlatform == TargetPlatform.iOS &&
          await _messaging.getAPNSToken() == null) {
        return null;
      }
      return await _messaging.getToken();
    } catch (_) {
      return null;
    }
  }

  /// Registers the device for [uid] now and whenever the token changes.
  static StreamSubscription<String> keepRegistered(String uid) {
    final int since = _registration.generation;
    unawaited(_register(uid, since).catchError((_) {}));
    final Stream<String> refreshes = _unsupported
        ? const Stream<String>.empty()
        : _messaging.onTokenRefresh;
    return refreshes.listen(
      (String t) =>
          unawaited(_save(uid, since, () async => t).catchError((_) {})),
      onError: (Object _) {},
    );
  }

  static Future<void> _register(String uid, int since) async {
    // The token used to live in users/{uid}, visible to other accounts.
    unawaited(
      FirestorePaths.user(uid)
          .update(<String, dynamic>{
            'token': FieldValue.delete(),
            'tokenUpdatedAt': FieldValue.delete(),
          })
          .catchError((_) {}),
    );
    // Permission is asked for outside the queue: it waits for the user's reply.
    if (await token() == null) return;
    // The token is read again in its turn, in case a cleanup changed it.
    await _save(
      uid,
      since,
      () => _currentToken().timeout(_timeout, onTimeout: () => null),
    );
  }

  static Future<void> _save(
    String uid,
    int since,
    Future<String?> Function() fetchToken,
  ) => _registration.register(
    since: since,
    fetchToken: fetchToken,
    save: (String token) {
      _registered = token;
      return FirestorePaths.deviceTokens().doc(token).set(<String, dynamic>{
        'uid': uid,
        'platform': defaultTargetPlatform.name.toLowerCase(),
        'updatedAt': FieldValue.serverTimestamp(),
      });
    },
  );

  /// On sign-out this device stops belonging to the account. Does what it can
  /// without blocking sign-out; [retryCleanup] finishes the rest.
  static Future<void> unregister() async {
    if (_unsupported) return;
    await _registration.release(() async {
      final String? token =
          _registered ??
          await _currentToken().timeout(_timeout, onTimeout: () => null);
      _registered = null;
      // With no token there is no registration to delete: only invalidate it.
      if (token == null) throw StateError('no device token');
      await FirestorePaths.deviceTokens().doc(token).delete();
    });
  }

  /// Whenever there is no session: finishes a pending removal.
  static Future<void> retryCleanup() async {
    if (_unsupported) return;
    _registered = null;
    await _registration.retryPending();
  }

  /// Deleting the account removes all of its devices.
  static Future<void> removeAllFor(String uid) async {
    _registration.cancelPending();
    final QuerySnapshot<Map<String, dynamic>> snap =
        await FirestorePaths.deviceTokens().where('uid', isEqualTo: uid).get();
    final WriteBatch batch = FirestorePaths.db.batch();
    for (final QueryDocumentSnapshot<Map<String, dynamic>> d in snap.docs) {
      batch.delete(d.reference);
    }
    await batch.commit();
  }

  /// Whether this device is registered for [uid].
  static Future<bool> isRegistered(String uid) async {
    final String? token = await _currentToken();
    if (token == null) return false;
    try {
      final DocumentSnapshot<Map<String, dynamic>> doc =
          await FirestorePaths.deviceTokens().doc(token).get();
      return doc.data()?['uid'] == uid;
    } catch (_) {
      // The rules deny reading a token that belongs to another account.
      return false;
    }
  }

  /// Título de cada notificación que llega con la app abierta.
  static Stream<String> foregroundTitles() => FirebaseMessaging.onMessage
      .map((RemoteMessage m) => m.notification?.title ?? '')
      .where((String title) => title.isNotEmpty);

  /// One event per notification the user taps, including the one that
  /// opened the app.
  static Stream<void> opened() async* {
    if (_unsupported) return;
    RemoteMessage? initial;
    try {
      initial = await _messaging.getInitialMessage();
    } catch (_) {}
    if (initial != null) yield null;
    yield* FirebaseMessaging.onMessageOpenedApp.map((RemoteMessage _) {});
  }
}
