/// Paramètres fixés à la compilation de chaque marque (white label) :
///   flutter build apk --flavor taago --dart-define=TENANT_SLUG=taago-ml --dart-define=API_URL=https://api.taago.ml
class Env {
  static const tenantSlug = String.fromEnvironment('TENANT_SLUG', defaultValue: 'taago-ml');
  static const apiUrl = String.fromEnvironment('API_URL', defaultValue: 'http://10.0.2.2:3000');
  /// Lien qui ouvre l'app chauffeur de la marque depuis l'app client (voir scripts/prepare-native.sh)
  static const driverScheme = String.fromEnvironment('DRIVER_SCHEME', defaultValue: 'taagodriver');
}
