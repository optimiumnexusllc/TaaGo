import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Stockage des jetons de session.
///
/// Par défaut, le stockage chiffré du système (Keystore Android, Trousseau iOS) :
/// les jetons ne sont jamais écrits dans le stockage simple de l'app, lisible sur
/// un téléphone rooté ou dans une sauvegarde.
abstract class TokenStore {
  Future<String?> read(String key);
  Future<void> write(String key, String value);
  Future<void> delete(String key);
}

class SecureTokenStore implements TokenStore {
  const SecureTokenStore();
  static const _storage = FlutterSecureStorage();

  @override
  Future<String?> read(String key) async {
    try {
      return await _storage.read(key: key);
    } catch (_) {
      // Keystore inutilisable (réinstallation, téléphone restauré) : on repart d'une
      // session vide, l'usager se reconnecte par SMS.
      await delete(key);
      return null;
    }
  }

  @override
  Future<void> write(String key, String value) => _storage.write(key: key, value: value);

  @override
  Future<void> delete(String key) async {
    try {
      await _storage.delete(key: key);
    } catch (_) {/* déjà absent */}
  }
}

/// Stockage en mémoire, pour les tests.
class MemoryTokenStore implements TokenStore {
  final Map<String, String> values = {};
  @override
  Future<String?> read(String key) async => values[key];
  @override
  Future<void> write(String key, String value) async => values[key] = value;
  @override
  Future<void> delete(String key) async => values.remove(key);
}

/// Clés des jetons de session.
const tokenKeys = ['access', 'refresh'];

/// Les versions précédentes gardaient les jetons dans SharedPreferences : ils sont
/// déplacés une fois dans le stockage chiffré, puis effacés de l'ancien emplacement.
Future<void> migrateLegacyTokens(TokenStore store) async {
  final p = await SharedPreferences.getInstance();
  for (final k in tokenKeys) {
    final v = p.getString(k);
    if (v == null) continue;
    if (await store.read(k) == null) await store.write(k, v);
    await p.remove(k);
  }
}
