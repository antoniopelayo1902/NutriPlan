import 'dart:async';

import 'registration_marker.dart';

/// Ordena el alta y la baja del dispositivo. Todo pasa de uno en uno: así una
/// limpieza atrasada nunca invalida el token que ya registró la cuenta que
/// entró después. Recibe las llamadas a Firebase para poder probarlo.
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

  /// Cambia en cada baja: un alta pedida antes ya no escribe.
  int _generation = 0;

  /// Respaldo en memoria de la nota, por si el disco falla.
  bool _linked = false;

  int get generation => _generation;

  void cancelPending() => _generation++;

  Future<void> _inTurn(Future<void> Function() work) {
    final Future<void> result = _queue.then((_) => work());
    _queue = result.catchError((Object _) {});
    return result;
  }

  /// Liga el dispositivo si no hubo una baja desde [since]. La nota se
  /// guarda antes de escribir. La respuesta del servidor se espera fuera del
  /// turno: sin internet no llega y no debe detener una baja.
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
        // Sin la nota igual se registra; solo se pierde el reintento.
      }
      if (since != _generation) return;
      _linked = true;
      write = save(token);
    });
    await write;
  }

  /// Baja al cerrar sesión, con la sesión todavía abierta. Borra el registro
  /// e invalida el token; si ninguna se logra, la nota queda para
  /// [retryPending]. Quien llama espera poco, pero el turno no se suelta
  /// hasta que Firebase termina.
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

  /// Sin sesión (al abrir la app, o si Firebase la cerró solo): invalida un
  /// token que quedó ligado; la función borra después el registro muerto. Si
  /// ya entró otra cuenta no hace nada: su alta reemplaza el registro.
  Future<void> retryPending() => _inTurn(() async {
    if (!_signedOut() || !await _marker.exists() || !_signedOut()) return;
    await _invalidateToken();
    await _marker.clear();
  }).catchError((Object _) {});
}
