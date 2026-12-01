import 'dart:io';

import 'package:path_provider/path_provider.dart';

/// Note saved on the phone: "this device may still be linked to an
/// account". It survives closing the app.
abstract interface class RegistrationMarker {
  Future<bool> exists();
  Future<void> set();
  Future<void> clear();
}

/// The note is an empty file: it holds no account data and no token.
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
