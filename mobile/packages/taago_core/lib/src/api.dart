import 'dart:async';
import 'dart:convert';
import 'dart:io' show Platform;
import 'package:flutter/foundation.dart' show ValueNotifier;
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import 'env.dart';
import 'models.dart';
import 'token_store.dart';

/// Réponse de l'API quand la version de l'app n'est plus acceptée
const upgradeRequired = 426;

class ApiException implements Exception {
  final int status;
  final String message;
  final Map<String, dynamic>? body;
  ApiException(this.status, this.message, [this.body]);
  @override
  String toString() => message;
}

/// Client HTTP de l'API Taago : gère l'en-tête de marque (X-Tenant), les jetons
/// et leur renouvellement automatique.
class Api {
  Api._();
  static final Api I = Api._();

  String? _access;
  String? _refresh;
  TenantConfig? config;
  void Function()? onLoggedOut;

  /// App qui utilise ce client (« passenger » ou « driver ») : fixée au démarrage de chaque app.
  static String clientApp = 'passenger';

  /// Passe à vrai quand l'API refuse cette version (426) : l'app affiche « Mettez à jour ».
  static final ValueNotifier<bool> updateRequired = ValueNotifier(false);

  /// En-têtes envoyés à chaque appel : marque et identification de l'app
  /// (« X-Client: passenger/1.2.0 (android) »), exigée par l'API pour les comptes des apps.
  static Map<String, String> get clientHeaders => {
        'X-Tenant': Env.tenantSlug,
        'X-Client': '$clientApp/${Env.appVersion} (${Platform.isIOS ? 'ios' : 'android'})',
      };

  /// Stockage des jetons (chiffré par défaut ; remplaçable dans les tests).
  static TokenStore store = const SecureTokenStore();

  bool get isLoggedIn => _access != null;
  String? get accessToken => _access;

  Future<void> init() async {
    await migrateLegacyTokens(store);
    _access = await store.read('access');
    _refresh = await store.read('refresh');
  }

  Future<TenantConfig> loadConfig() async {
    final p = await SharedPreferences.getInstance();
    try {
      final res = await http.get(Uri.parse('${Env.apiUrl}/api/v1/public/tenants/${Env.tenantSlug}/config')).timeout(const Duration(seconds: 12));
      if (res.statusCode == 200) {
        await p.setString('config', res.body);
        return config = TenantConfig.fromJson(jsonDecode(res.body));
      }
    } catch (_) {/* réseau faible : on utilise la dernière config connue */}
    final cached = p.getString('config');
    if (cached != null) return config = TenantConfig.fromJson(jsonDecode(cached));
    throw ApiException(0, 'Impossible de joindre le serveur. Vérifiez votre connexion.');
  }

  Future<void> saveTokens(Map<String, dynamic> j) async {
    _access = j['accessToken'];
    _refresh = j['refreshToken'] ?? _refresh;
    await store.write('access', _access!);
    if (_refresh != null) await store.write('refresh', _refresh!);
  }

  Future<void> logout() async {
    _access = null;
    _refresh = null;
    for (final k in tokenKeys) {
      await store.delete(k);
    }
    onLoggedOut?.call();
  }

  Future<dynamic> get(String path) => _send('GET', path);
  Future<dynamic> post(String path, [Object? body]) => _send('POST', path, body);
  Future<dynamic> patch(String path, Object body) => _send('PATCH', path, body);
  Future<dynamic> put(String path, Object body) => _send('PUT', path, body);
  Future<dynamic> delete(String path) => _send('DELETE', path);

  Future<dynamic> _send(String method, String path, [Object? body, bool retry = true]) async {
    final req = http.Request(method, Uri.parse('${Env.apiUrl}/api/v1$path'));
    req.headers.addAll({
      'Content-Type': 'application/json',
      ...clientHeaders,
      if (_access != null) 'Authorization': 'Bearer $_access',
    });
    if (body != null) req.body = jsonEncode(body);
    late http.Response res;
    // Réseau mobile instable : les lectures (GET) et l'envoi de position sont
    // réessayés automatiquement (0,6 s puis 1,5 s) ; jamais les actions qui changent
    // l'état d'une course ou d'un paiement, pour ne rien exécuter deux fois.
    final retryable = method == 'GET' || path == '/driver/location';
    for (var attempt = 0;; attempt++) {
      final r = http.Request(method, req.url)..headers.addAll(req.headers);
      if (body != null) r.body = req.body;
      try {
        res = await http.Response.fromStream(await r.send().timeout(const Duration(seconds: 20)));
        break;
      } catch (_) {
        if (!retryable || attempt >= 2) throw ApiException(0, 'Connexion impossible. Réessayez.');
        await Future.delayed(Duration(milliseconds: attempt == 0 ? 600 : 1500));
      }
    }
    if (res.statusCode == upgradeRequired) updateRequired.value = true;
    if (res.statusCode == 401 && retry && _refresh != null && await _tryRefresh()) {
      return _send(method, path, body, false);
    }
    // version refusée pendant le renouvellement : on garde la session, l'écran de mise à jour s'affiche
    if (res.statusCode == 401 && _access != null && !updateRequired.value) await logout();
    final data = res.body.isEmpty ? null : jsonDecode(utf8.decode(res.bodyBytes));
    if (res.statusCode >= 400) {
      final m = data is Map ? data['message'] : null;
      throw ApiException(res.statusCode, m is List ? m.join(', ') : (m?.toString() ?? 'Erreur ${res.statusCode}'), data is Map<String, dynamic> ? data : null);
    }
    return data;
  }

  Completer<bool>? _refreshing;

  /// Renouvellement UNIQUE : si plusieurs requêtes expirent en même temps, elles
  /// attendent toutes le même renouvellement au lieu d'en lancer plusieurs.
  Future<bool> refreshNow() => _tryRefresh();

  Future<bool> _tryRefresh() async {
    if (_refreshing != null) return _refreshing!.future;
    final c = _refreshing = Completer<bool>();
    final ok = await _doRefresh();
    c.complete(ok);
    _refreshing = null;
    return ok;
  }

  Future<bool> _doRefresh() async {
    if (_refresh == null) return false;
    try {
      final res = await http.post(Uri.parse('${Env.apiUrl}/api/v1/auth/refresh'),
          headers: {'Content-Type': 'application/json', ...clientHeaders}, body: jsonEncode({'refreshToken': _refresh}));
      if (res.statusCode == upgradeRequired) updateRequired.value = true;
      if (res.statusCode >= 300) return false;
      await saveTokens(jsonDecode(res.body));
      return true;
    } catch (_) {
      return false;
    }
  }

  // ---- raccourcis métier
  Future<void> requestOtp(String phone, String app) => post('/auth/otp/request', {'phone': phone, 'app': app});
  Future<Map<String, dynamic>> verifyOtp(String phone, String code, String app, {String? referralCode}) async {
    final j = await post('/auth/otp/verify', {'phone': phone, 'code': code, 'app': app, if (referralCode != null && referralCode.isNotEmpty) 'referralCode': referralCode});
    await saveTokens(j);
    return Map<String, dynamic>.from(j);
  }
}
