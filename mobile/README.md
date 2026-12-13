# Apps mobiles Flutter (passager et chauffeur)

```
mobile/
├── packages/taago_core/   API, temps réel, thème de marque, traductions, carte, connexion OTP
├── apps/passenger/        App passager
└── apps/driver/           App chauffeur
```

> **Important** : ce dossier contient le code Dart (`lib/`) et les `pubspec.yaml`. Les dossiers natifs `android/` et `ios/` se génèrent en une commande (étape 1). Ce code n'a pas encore été compilé : faites un premier `flutter analyze` puis un essai sur un téléphone Android avant toute publication.

## 1. Générer les projets natifs

```bash
cd mobile/apps/passenger
flutter create --org com.taago --project-name taago_passenger --platforms android,ios .
flutter pub get

cd ../driver
flutter create --org com.taago --project-name taago_driver --platforms android,ios .
flutter pub get
```
`flutter create .` conserve le dossier `lib/` existant.

## Sécurité des apps

- **Jetons de session** : stockés chiffrés (`flutter_secure_storage` : Keystore Android, Trousseau iOS). Au premier lancement d'une nouvelle version, les jetons des versions précédentes sont déplacés depuis le stockage simple puis effacés.
- **Manifeste Android** (ajouté par `scripts/prepare-native.sh`) : pas de sauvegarde Android des données de l'app (`allowBackup="false"`) et aucun trafic HTTP en clair (`usesCleartextTraffic="false"`). Pour développer contre une API locale en http (`http://10.0.2.2:3000`), préparez le projet avec `ALLOW_CLEARTEXT=1`.
- **Publication** : la construction signée refuse de partir sans clé de signature ni adresse d'API en `https://`.
- **Tests** : `flutter test` dans `packages/taago_core` (montants, statuts, configuration de marque, jetons, bouton principal), lancé par la CI à chaque modification.

## 2. Permissions

**Android** : dans `android/app/src/main/AndroidManifest.xml`, avant `<application>` :
```xml
<uses-permission android:name="android.permission.INTERNET"/>
<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION"/>
<uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION"/>
<uses-permission android:name="android.permission.CAMERA"/>          <!-- app chauffeur -->
<uses-permission android:name="android.permission.WAKE_LOCK"/>       <!-- app chauffeur -->
```
```xml
<!-- app chauffeur : GPS en arrière-plan (service de premier plan) et notifications -->
<uses-permission android:name="android.permission.FOREGROUND_SERVICE"/>
<uses-permission android:name="android.permission.FOREGROUND_SERVICE_LOCATION"/>
<uses-permission android:name="android.permission.POST_NOTIFICATIONS"/>
```
Pour le GPS en arrière-plan sur iOS, ajoutez dans `Info.plist` la clé `UIBackgroundModes` avec la valeur `location`, ainsi que `NSLocationAlwaysAndWhenInUseUsageDescription`.

En développement avec une API en `http://`, ajoutez `android:usesCleartextTraffic="true"` sur `<application>`. Retirez-le en production, où l'API est en HTTPS.

**iOS** : dans `ios/Runner/Info.plist`, ajoutez `NSLocationWhenInUseUsageDescription` et `NSCameraUsageDescription` (chauffeur), avec une phrase en français.

## 2 bis. Notifications push (Firebase)

1. Créez un projet Firebase et ajoutez-y une app Android et une app iOS par application (passager, chauffeur).
2. Placez `google-services.json` dans `android/app/` et `GoogleService-Info.plist` dans `ios/Runner/`. Suivez la procédure FlutterFire (`flutterfire configure`).
3. Côté serveur, téléchargez une clé de compte de service (Firebase → Paramètres → Comptes de service) et renseignez `FCM_SERVICE_ACCOUNT_FILE` (chemin du fichier) ou `FCM_SERVICE_ACCOUNT_JSON`.
4. Android : créez le canal de notification `rides` (importance haute) au démarrage de l'app chauffeur, pour que les offres sonnent.

Sans Firebase, les apps fonctionnent : tout passe par le temps réel tant que l'app est ouverte.

## 3. Lancer

```bash
flutter run --dart-define=TENANT_SLUG=taago-ml --dart-define=API_URL=http://10.0.2.2:3000
```
`10.0.2.2` désigne votre ordinateur depuis l'émulateur Android. Sur un vrai téléphone, utilisez l'IP locale de l'ordinateur. En développement, le code OTP est `123456`.

## 4. Une app par marque (white label)

Couleurs, nom affiché dans l'app, moyens de paiement, villes et langues sont **chargés depuis le serveur** au démarrage. Une modification dans le back-office suffit pour eux.

Quatre éléments doivent être fixés à la compilation : l'**identifiant de marque**, l'**URL de l'API**, le **nom sous l'icône** et l'**icône**.

```bash
flutter build appbundle --release \
  --dart-define=TENANT_SLUG=taago-ml \
  --dart-define=API_URL=https://api.taago.ml
```

Pour publier plusieurs marques depuis le même code, créez des *flavors* Android dans `android/app/build.gradle` :
```gradle
flavorDimensions "brand"
productFlavors {
    taago     { dimension "brand"; applicationId "com.taago.passenger";   resValue "string", "app_name", "Taago" }
    partenaire { dimension "brand"; applicationId "com.partenaire.go";     resValue "string", "app_name", "Partenaire Go" }
}
```
Ensuite :
- remplacez `android:label` par `@string/app_name` dans le manifeste ;
- placez les icônes de chaque marque dans `android/app/src/<flavor>/res/` ;
- compilez avec `flutter build appbundle --flavor taago --dart-define=TENANT_SLUG=taago-ml ...`.

## 5. Avant publication

- [ ] `flutter analyze` sans erreur, puis tests sur 2 ou 3 téléphones Android d'entrée de gamme
- [ ] Icônes et écran de démarrage de la marque (paquets `flutter_launcher_icons` et `flutter_native_splash`)
- [ ] Recherche d'adresse : aujourd'hui, on choisit le point sur la carte. Pour une saisie texte, branchez un géocodeur (Google Places, Photon ou Nominatim auto-hébergé)
- [ ] Tuiles de carte : les serveurs publics d'OpenStreetMap ne sont pas faits pour un usage commercial intensif. Passez à un fournisseur de tuiles (MapTiler, Stadia…) ou à vos propres tuiles
- [ ] Relecture des traductions en bambara (`taago_core/lib/src/i18n.dart`)
