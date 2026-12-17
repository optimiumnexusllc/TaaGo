#!/usr/bin/env bash
# Prépare le projet natif Android ou iOS d'une app (idempotent), en local comme dans la CI.
#   mobile/scripts/prepare-native.sh passenger|driver [android|ios|all]   (défaut : android)
# Android :
# - génère android/ s'il manque (flutter create conserve lib/)
# - ajoute les permissions, les requêtes d'intentions (appel, navigation) et le nom affiché
# - fixe minSdk 23 (exigé par Firebase) et la signature de publication si android/key.properties existe
# iOS (voir prepare-ios.py) :
# - génère ios/ s'il manque, identifiant de l'app, iPhone seulement, iOS 15 minimum (Firebase)
# - textes d'autorisation (position, caméra, photos), GPS en arrière-plan pour le chauffeur,
#   notifications, lien d'ouverture de l'app chauffeur (dépendances par Swift Package Manager)
# Variables : APP_ORG (défaut com.taago), APP_LABEL (défaut « TaaGo » / « TaaGo Chauffeur »),
#   IOS_BUNDLE_ID (défaut <APP_ORG>.passenger / <APP_ORG>.driver),
#   ALLOW_CLEARTEXT=1 pour autoriser une API locale en http (développement seulement)
set -Eeuo pipefail
APP=${1:?usage : prepare-native.sh passenger|driver}
[[ $APP == passenger || $APP == driver ]] || { echo "App inconnue : $APP" >&2; exit 2; }
PLATFORM=${2:-android}
[[ $PLATFORM == android || $PLATFORM == ios || $PLATFORM == all ]] || { echo "Plateforme inconnue : $PLATFORM (android, ios ou all)" >&2; exit 2; }
ROOT=$(cd "$(dirname "$0")/.." && pwd)
DIR="$ROOT/apps/$APP"
NAME=$(sed -n 's/^name: *//p' "$DIR/pubspec.yaml")
ORG=${APP_ORG:-com.taago}
BRAND=${BRAND_NAME:-TaaGo}
LABEL=${APP_LABEL:-$([[ $APP == driver ]] && echo "$BRAND Chauffeur" || echo "$BRAND")}

cd "$DIR"
# lien d'ouverture de l'app chauffeur depuis l'app client (« Travaillez comme chauffeur ») : <marque>-driver://open,
# construit comme dans l'app (Env.driverScheme) à partir de TENANT_SLUG : chaque marque a le sien
DRIVER_SCHEME="$(printf '%s' "${TENANT_SLUG:-taago-ml}" | tr '[:upper:]' '[:lower:]')-driver"
[[ $DRIVER_SCHEME =~ ^[a-z][a-z0-9+.-]*$ ]] || { echo "Marque invalide pour le lien de l'app chauffeur : $DRIVER_SCHEME" >&2; exit 2; }

if [[ $PLATFORM != ios ]]; then
if [[ ! -d android ]]; then
  echo "▶ Génération du projet Android ($NAME, $ORG)"
  flutter create --org "$ORG" --project-name "$NAME" --platforms android . >/dev/null
fi
APP_DIR=android/app APP="$APP" LABEL="$LABEL" DRIVER_SCHEME="$DRIVER_SCHEME" ALLOW_CLEARTEXT="${ALLOW_CLEARTEXT:-}" python3 - <<'PY'
import os, re
app, label, d = os.environ['APP'], os.environ['LABEL'], os.environ['APP_DIR']
driver = app == 'driver'

# ---- AndroidManifest.xml
p = f'{d}/src/main/AndroidManifest.xml'
s = open(p, encoding='utf-8').read()
perms = ['INTERNET', 'ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION', 'POST_NOTIFICATIONS', 'CAMERA']
if driver:
    perms += ['WAKE_LOCK', 'FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_LOCATION', 'ACCESS_BACKGROUND_LOCATION']
block = ''.join(f'    <uses-permission android:name="android.permission.{x}"/>\n' for x in perms
                if f'android.permission.{x}"' not in s)
if block:
    s = s.replace('<application', block + '    <application', 1)
# intentions ouvertes par url_launcher (appel, SMS, navigation, liens) : obligatoire depuis Android 11
if 'android.intent.action.DIAL' not in s:
    q = ('    <queries>\n'
         '        <intent><action android:name="android.intent.action.DIAL"/></intent>\n'
         '        <intent><action android:name="android.intent.action.VIEW"/><data android:scheme="https"/></intent>\n'
         '        <intent><action android:name="android.intent.action.VIEW"/><data android:scheme="geo"/></intent>\n'
         '        <intent><action android:name="android.intent.action.SENDTO"/><data android:scheme="smsto"/></intent>\n'
         '    </queries>\n')
    if '</queries>' in s:  # le modèle Flutter déclare déjà un bloc <queries> : on y ajoute nos intentions
        inner = q.split('<queries>\n', 1)[1].rsplit('    </queries>', 1)[0]
        s = s.replace('</queries>', inner + '    </queries>', 1)
    else:
        s = s.replace('</manifest>', q + '</manifest>', 1)
s = re.sub(r'android:label="[^"]*"', f'android:label="{label}"', s, count=1)
scheme = os.environ['DRIVER_SCHEME']
if driver and f'android:scheme="{scheme}"' not in s:
    # l'app chauffeur s'ouvre par <org>driver://open (bouton « Travaillez comme chauffeur » de l'app client)
    f = ('            <intent-filter>\n'
         '                <action android:name="android.intent.action.VIEW"/>\n'
         '                <category android:name="android.intent.category.DEFAULT"/>\n'
         '                <category android:name="android.intent.category.BROWSABLE"/>\n'
         f'                <data android:scheme="{scheme}" android:host="open"/>\n'
         '            </intent-filter>\n'
         # le lien ouvre seulement l'app : Flutter n'en fait pas une route (aucun écran atteint par un lien)
         '            <meta-data android:name="flutter_deeplinking_enabled" android:value="false"/>\n')
    s = s.replace('        </activity>', f + '        </activity>', 1)
if not driver and f'android:scheme="{scheme}"' not in s:
    # l'app client doit pouvoir « voir » l'app chauffeur (Android 11 et plus)
    qd = f'        <intent><action android:name="android.intent.action.VIEW"/><data android:scheme="{scheme}"/></intent>\n'
    s = s.replace('    </queries>', qd + '    </queries>', 1)
# publication : pas de sauvegarde Android des données de l'app (cache, positions en attente),
# et aucun trafic HTTP en clair (Android 6 à 8 l'autorisent par défaut).
# ALLOW_CLEARTEXT=1 seulement pour développer contre une API locale en http.
app_attrs = ['android:allowBackup="false"', 'android:fullBackupContent="false"']
if os.environ.get('ALLOW_CLEARTEXT') != '1':
    app_attrs.append('android:usesCleartextTraffic="false"')
for attr in app_attrs:
    name = attr.split('=')[0]
    if name not in s:
        s = s.replace('<application', f'<application {attr}', 1)
open(p, 'w', encoding='utf-8').write(s)

# ---- build.gradle(.kts) : minSdk et signature
for name in ('build.gradle.kts', 'build.gradle'):
    g = f'{d}/{name}'
    if not os.path.exists(g):
        continue
    t = open(g, encoding='utf-8').read()
    kts = name.endswith('.kts')
    t = re.sub(r'minSdk(Version)?\s*=?\s*flutter\.minSdkVersion', 'minSdk = 23' if kts else 'minSdkVersion 23', t)
    # l'analyse « lint » d'Android plante sur certaines combinaisons Kotlin/AGP (bogue de l'outil,
    # NoSuchMethodError) : elle n'est pas nécessaire pour produire un APK fonctionnel
    if 'checkReleaseBuilds' not in t:
        t = t.replace('android {', 'android {\n    lint {\n        checkReleaseBuilds = false\n        abortOnError = false\n    }' if kts
                      else 'android {\n    lintOptions {\n        checkReleaseBuilds false\n        abortOnError false\n    }', 1)
    if 'key.properties' not in t:
        if kts:
            t = ('import java.util.Properties\n\n'
                 '// signature de publication : android/key.properties (créé par la CI depuis les secrets)\n'
                 'val keystoreProperties = Properties().apply {\n'
                 '    val f = rootProject.file("key.properties")\n'
                 '    if (f.exists()) f.inputStream().use { load(it) }\n'
                 '}\n\n' + t)
            t = t.replace('android {', '''android {
    signingConfigs {
        if (keystoreProperties.containsKey("storeFile")) {
            create("release") {
                storeFile = file(keystoreProperties["storeFile"] as String)
                storePassword = keystoreProperties["storePassword"] as String
                keyAlias = keystoreProperties["keyAlias"] as String
                keyPassword = keystoreProperties["keyPassword"] as String
            }
        }
    }''', 1)
            t = t.replace('signingConfig = signingConfigs.getByName("debug")',
                          'signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")')
        else:
            t = ('def keystoreProperties = new Properties()\n'
                 'def keystorePropertiesFile = rootProject.file("key.properties")\n'
                 'if (keystorePropertiesFile.exists()) keystoreProperties.load(new FileInputStream(keystorePropertiesFile))\n\n' + t)
            t = t.replace('android {', '''android {
    signingConfigs {
        if (keystoreProperties["storeFile"]) {
            release {
                storeFile file(keystoreProperties["storeFile"])
                storePassword keystoreProperties["storePassword"]
                keyAlias keystoreProperties["keyAlias"]
                keyPassword keystoreProperties["keyPassword"]
            }
        }
    }''', 1)
            t = t.replace('signingConfig signingConfigs.debug',
                          'signingConfig keystoreProperties["storeFile"] ? signingConfigs.release : signingConfigs.debug')
    open(g, 'w', encoding='utf-8').write(t)
print(f'✓ Android prêt : {label} ({len(perms)} permissions)')
PY
fi

if [[ $PLATFORM != android ]]; then
  if [[ ! -d ios ]]; then
    echo "▶ Génération du projet iOS ($NAME, $ORG)"
    flutter create --org "$ORG" --project-name "$NAME" --platforms ios . >/dev/null
  fi
  BUNDLE_ID=${IOS_BUNDLE_ID:-$ORG.$APP}
  # identifiant Apple : lettres, chiffres, points et tirets (ex. "com.taago.driver") ; testeur : https://regex101.com
  [[ $BUNDLE_ID =~ ^[A-Za-z][A-Za-z0-9-]*(\.[A-Za-z0-9-]+)+$ ]] || { echo "Identifiant iOS invalide : $BUNDLE_ID" >&2; exit 2; }
  IOS_ARGS=(--app "$APP" --label "$LABEL" --bundle-id "$BUNDLE_ID" --driver-scheme "$DRIVER_SCHEME")
  [[ ${ALLOW_CLEARTEXT:-} == 1 ]] && IOS_ARGS+=(--allow-cleartext)
  python3 "$ROOT/scripts/prepare-ios.py" "${IOS_ARGS[@]}" ios
fi

flutter pub get >/dev/null
# icônes et écran de démarrage depuis la charte, si les outils sont déclarés dans pubspec.yaml
if grep -q flutter_launcher_icons pubspec.yaml; then dart run flutter_launcher_icons >/dev/null 2>&1 && echo "✓ icônes" || echo "ℹ icônes non générées"; fi
if grep -q flutter_native_splash pubspec.yaml; then dart run flutter_native_splash:create >/dev/null 2>&1 && echo "✓ écran de démarrage" || echo "ℹ écran de démarrage non généré"; fi
