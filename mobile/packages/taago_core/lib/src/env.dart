/// Paramètres fixés à la compilation de chaque marque (white label) :
///   flutter build apk --flavor taago --dart-define=TENANT_SLUG=taago-ml --dart-define=API_URL=https://api.taago.ml
class Env {
  static const tenantSlug = String.fromEnvironment('TENANT_SLUG', defaultValue: 'taago-ml');
  static const apiUrl = String.fromEnvironment('API_URL', defaultValue: 'http://10.0.2.2:3000');
  /// Lien qui ouvre l'app chauffeur de la marque depuis l'app client : <marque>-driver://open
  /// (même construction dans scripts/prepare-native.sh, à partir de TENANT_SLUG)
  static const driverScheme = '$tenantSlug-driver';
  /// Configuration Firebase de l'app (notifications), sans fichier natif à ajouter au projet :
  ///   --dart-define=FIREBASE_OPTIONS='{"apiKey":"…","appId":"…","messagingSenderId":"…","projectId":"…"}'
  /// Ces valeurs ne sont pas secrètes (elles figurent dans toute app publiée). Vide : fichiers natifs
  /// google-services.json / GoogleService-Info.plist s'ils existent, sinon pas de notifications push.
  static const firebaseOptions = String.fromEnvironment('FIREBASE_OPTIONS');
  /// Version de l'app annoncée à l'API (en-tête X-Client) ; la CI passe celle du pubspec ou du tag :
  ///   --dart-define=APP_VERSION=1.2.0
  /// L'API répond 426 (« mettez à jour ») sous la version minimale qu'elle exige.
  static const appVersion = String.fromEnvironment('APP_VERSION', defaultValue: '1.0.0');
}
