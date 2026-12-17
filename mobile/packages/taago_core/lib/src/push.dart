import 'dart:async';
import 'dart:convert';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'api.dart';
import 'env.dart';

/// Options Firebase lues dans la chaîne JSON de compilation ; null si absente ou incomplète
FirebaseOptions? firebaseOptionsFrom(String raw) {
  if (raw.trim().isEmpty) return null;
  try {
    final j = jsonDecode(raw) as Map<String, dynamic>;
    String? v(String k) => j[k] is String && (j[k] as String).isNotEmpty ? j[k] as String : null;
    final apiKey = v('apiKey'), appId = v('appId'), sender = v('messagingSenderId'), project = v('projectId');
    if (apiKey == null || appId == null || sender == null || project == null) return null;
    return FirebaseOptions(apiKey: apiKey, appId: appId, messagingSenderId: sender, projectId: project, iosBundleId: v('iosBundleId'));
  } catch (_) {
    return null;
  }
}

/// Notifications push : offres de course app fermée, chauffeur arrivé, messages.
/// Nécessite la configuration Firebase de l'app : FIREBASE_OPTIONS à la compilation (voir Env),
/// ou les fichiers google-services.json / GoogleService-Info.plist (voir mobile/README.md).
/// Sans elle, l'app fonctionne normalement en temps réel quand elle est ouverte.
class PushService {
  static bool _ready = false;

  static Future<void> init({void Function(Map<String, dynamic> data)? onOpen}) async {
    if (_ready) return;
    try {
      final options = firebaseOptionsFrom(Env.firebaseOptions);
      await (options == null ? Firebase.initializeApp() : Firebase.initializeApp(options: options));
      final fm = FirebaseMessaging.instance;
      await fm.requestPermission(alert: true, sound: true, badge: true);
      // écouteurs branchés d'abord : un jeton pas encore prêt ne doit pas les empêcher
      fm.onTokenRefresh.listen(_sendToken);
      FirebaseMessaging.onMessageOpenedApp.listen((m) => onOpen?.call(m.data));
      final initial = await fm.getInitialMessage();
      if (initial != null) onOpen?.call(initial.data);
      _ready = true;
      unawaited(_firstToken(fm));
    } catch (e) {
      debugPrint('Push non configuré : $e');
    }
  }

  /// Sur iOS, le jeton Firebase n'existe qu'après le jeton APNs, souvent quelques secondes
  /// après le premier lancement : on l'attend avant de demander le jeton Firebase.
  static Future<void> _firstToken(FirebaseMessaging fm) async {
    try {
      if (defaultTargetPlatform == TargetPlatform.iOS) {
        for (var i = 0; i < _apnsTries && await fm.getAPNSToken() == null; i++) {
          await Future<void>.delayed(_apnsWait);
        }
      }
      final token = await fm.getToken();
      if (token != null) await _sendToken(token);
    } catch (e) {
      // jeton indisponible pour l'instant : onTokenRefresh l'enverra dès qu'il arrive
      debugPrint('Jeton de notification en attente : $e');
    }
  }

  static const _apnsTries = 10;
  static const _apnsWait = Duration(seconds: 2);

  static Future<void> _sendToken(String token) async {
    if (!Api.I.isLoggedIn) return;
    try {
      await Api.I.patch('/auth/me', {'pushToken': token});
    } catch (_) {/* réseau : nouvel essai au prochain lancement ou rafraîchissement */}
  }
}
