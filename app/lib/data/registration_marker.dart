import 'dart:io';

import 'package:path_provider/path_provider.dart';

/// Nota guardada en el teléfono: "este dispositivo puede seguir ligado a una
/// cuenta". Sobrevive a cerrar la app.
abstract interface class RegistrationMarker {
  Future<bool> exists();
  Future<void> set();
  Future<void> clear();
}

/// La nota es un archivo vacío: no guarda datos de la cuenta ni el token.
class FileRegistrationMarker implements RegistrationMarker {
  Future<File> _file() async {
    final Directory dir = await getApplicationSupportDirectory();
    return File('${dir.path}/push_registration');
  }

  @override
  Future<bool> exists() async => (await _file()).exists();

  @override
  Future<void> set() async {
    await (await _file()).create(recursive: true);
  }

  @override
  Future<void> clear() async {
    final File file = await _file();
    if (await file.exists()) await file.delete();
  }
}
