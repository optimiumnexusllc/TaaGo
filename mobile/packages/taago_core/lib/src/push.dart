import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'api.dart';

/// Notifications push : offres de course app fermée, chauffeur arrivé, messages.
/// Nécessite la configuration Firebase de l'app (google-services.json /
/// GoogleService-Info.plist, voir mobile/README.md). Sans elle, l'app fonctionne
/// normalement en temps réel quand elle est ouverte.
class PushService {
  static bool _ready = false;

  static Future<void> init({void Function(Map<String, dynamic> data)? onOpen}) async {
    if (_ready) return;
    try {
      await Firebase.initializeApp();
      final fm = FirebaseMessaging.instance;
      await fm.requestPermission(alert: true, sound: true, badge: true);
      final token = await fm.getToken();
      if (token != null && Api.I.isLoggedIn) await Api.I.patch('/auth/me', {'pushToken': token});
      fm.onTokenRefresh.listen((t) {
        if (Api.I.isLoggedIn) Api.I.patch('/auth/me', {'pushToken': t});
      });
      // notification touchée : ouvrir l'écran concerné
      FirebaseMessaging.onMessageOpenedApp.listen((m) => onOpen?.call(m.data));
      final initial = await fm.getInitialMessage();
      if (initial != null) onOpen?.call(initial.data);
      _ready = true;
    } catch (e) {
      debugPrint('Push non configuré : $e');
    }
  }
}
