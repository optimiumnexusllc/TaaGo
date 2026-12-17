# Apps mobiles Flutter (passager et chauffeur)

```
mobile/
├── packages/taago_core/   API, temps réel, thème de marque, traductions, carte, connexion OTP
├── apps/passenger/        App passager
└── apps/driver/           App chauffeur
```

> Ce dossier contient le code Dart (`lib/`) et les `pubspec.yaml`. Les projets natifs `android/` et `ios/` ne sont pas versionnés : `scripts/prepare-native.sh` les génère et les règle en une commande (étape 1). La CI compile les deux apps à chaque modification : APK d'essai (workflow **Android**) et compilation iOS sur Mac (workflow **iOS**).

## 1. Préparer les projets natifs

```bash
bash mobile/scripts/prepare-native.sh passenger android   # ou ios, ou all
bash mobile/scripts/prepare-native.sh driver all
```

| Plateforme | Ce que fait le script |
|---|---|
| Android | projet généré s'il manque, permissions, liens d'appel et de navigation, nom affiché, `minSdk 23`, signature de publication si `android/key.properties` existe |
| iOS | projet généré s'il manque, identifiant (`com.taago.passenger` / `com.taago.driver`, ou `IOS_BUNDLE_ID`), iPhone seulement, iOS 15 minimum (exigé par Firebase), textes d'autorisation en français (position, caméra, photos), GPS en arrière-plan pour le chauffeur, notifications, lien d'ouverture de l'app chauffeur depuis l'app client, `Podfile` |

Le script est idempotent (on peut le relancer) et conserve `lib/`. Variables utiles : `TENANT_SLUG`, `BRAND_NAME`, `APP_ORG`, `IOS_BUNDLE_ID`, `ALLOW_CLEARTEXT=1` (API locale en http, développement seulement). La compilation iOS demande un Mac avec Xcode ; sans Mac, la CI s'en charge.

## Sécurité des apps

- **Jetons de session** : stockés chiffrés (`flutter_secure_storage` : Keystore Android, Trousseau iOS). Au premier lancement d'une nouvelle version, les jetons des versions précédentes sont déplacés depuis le stockage simple puis effacés.
- **Manifeste Android** (ajouté par `scripts/prepare-native.sh`) : pas de sauvegarde Android des données de l'app (`allowBackup="false"`) et aucun trafic HTTP en clair (`usesCleartextTraffic="false"`). Pour développer contre une API locale en http (`http://10.0.2.2:3000`), préparez le projet avec `ALLOW_CLEARTEXT=1`.
- **Identification auprès de l'API** : chaque appel porte `X-Client: passenger/1.2.0 (android)` (ou `driver/…`, `(ios)`). La version vient de `--dart-define=APP_VERSION`, que la CI remplit avec celle du `pubspec.yaml` ou du tag `mobile-vX.Y.Z`. Si l'API répond **426** (version sous `MIN_APP_VERSION_PASSENGER` / `MIN_APP_VERSION_DRIVER` du serveur), l'app affiche « Mettez à jour l'application » avec le lien du store de la marque (`passengerAppUrl` / `driverAppUrl` dans le back-office), sans fermer la session.
- **Retirer une version** : publiez la nouvelle sur les stores, attendez qu'elle soit disponible, puis montez la version minimale sur le serveur et redémarrez l'API. Les APK d'essai construits avant l'ajout de cet en-tête sont refusés : réinstallez-les depuis la dernière construction.
- **Publication** : la construction signée refuse de partir sans clé de signature ni adresse d'API en `https://`.
- **Tests** : `flutter test` dans `packages/taago_core` (montants, statuts, configuration de marque, jetons, bouton principal, en-tête X-Client, écran « Mettez à jour »), lancé par la CI à chaque modification.

## 2. Autorisations demandées

Réglées par `prepare-native.sh` ; rien à ajouter à la main.

| | Android | iOS |
|---|---|---|
| Position | position précise et approximative | « pendant l'utilisation » ; chauffeur : aussi en arrière-plan (`UIBackgroundModes` : `location`) |
| GPS en arrière-plan (chauffeur) | service de premier plan avec notification permanente | mode arrière-plan avec l'indicateur bleu |
| Caméra, photos | caméra (documents, selfie de vérification, photo de marchandise) | caméra et photothèque, avec leur texte d'explication |
| Notifications | `POST_NOTIFICATIONS` | droit `aps-environment`, `UIBackgroundModes` : `remote-notification` |
| Réseau | HTTPS seulement (`usesCleartextTraffic="false"`) | HTTPS seulement (règle par défaut d'iOS) |

Hors service, la position du chauffeur n'est pas envoyée au serveur (sauf suivi d'un transport de fret en cours).

## 2 bis. Notifications push (Firebase)

1. Créez un projet Firebase et ajoutez-y une app Android et une app iOS par application (client, chauffeur), avec les identifiants ci-dessus.
2. **iOS** : dans Firebase → Paramètres → Cloud Messaging, déposez une clé APNs (Apple Developer → Keys → « Apple Push Notifications service »).
3. **Configuration des apps, sans fichier à ajouter au projet** : pour chaque app et plateforme, copiez depuis Firebase les valeurs `apiKey`, `appId`, `messagingSenderId` et `projectId` dans une variable GitHub (Settings → Secrets and variables → Actions → Variables) :
   - `FIREBASE_ANDROID_PASSENGER`, `FIREBASE_ANDROID_DRIVER`, `FIREBASE_IOS_PASSENGER`, `FIREBASE_IOS_DRIVER` ;
   - valeur : `{"apiKey":"…","appId":"…","messagingSenderId":"…","projectId":"…"}` (ces valeurs ne sont pas secrètes : elles figurent dans toute app publiée).

   La CI les passe à la compilation (`--dart-define=FIREBASE_OPTIONS=…`). En local, faites de même, ou placez `google-services.json` / `GoogleService-Info.plist` avec `flutterfire configure`.
4. Côté serveur, téléchargez une clé de compte de service (Firebase → Paramètres → Comptes de service) et déposez-la en secret Docker (voir `SECURITY.md`).
5. Android : créez le canal de notification `rides` (importance haute) au démarrage de l'app chauffeur, pour que les offres sonnent.

Sans Firebase, les apps fonctionnent : tout passe par le temps réel tant que l'app est ouverte.

## 3. Lancer

```bash
flutter run --dart-define=TENANT_SLUG=taago-ml --dart-define=API_URL=http://10.0.2.2:3000 --dart-define=APP_VERSION=1.0.0
```
`10.0.2.2` désigne votre ordinateur depuis l'émulateur Android (sur le simulateur iOS : `http://localhost:3000`). Sur un vrai téléphone, utilisez l'IP locale de l'ordinateur. Préparez alors le projet avec `ALLOW_CLEARTEXT=1`. En développement, le code OTP est `123456`.

Contre le serveur de production : `--dart-define=API_URL=https://api.taago.ml`. Il faut alors un fournisseur de SMS configuré sur le serveur pour recevoir le code de connexion.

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
    taago     { dimension "brand"; applicationId "com.taago.passenger";   resValue "string", "app_name", "TaaGo" }
    partenaire { dimension "brand"; applicationId "com.partenaire.go";     resValue "string", "app_name", "Partenaire Go" }
}
```
Ensuite :
- remplacez `android:label` par `@string/app_name` dans le manifeste ;
- placez les icônes de chaque marque dans `android/app/src/<flavor>/res/` ;
- compilez avec `flutter build appbundle --flavor taago --dart-define=TENANT_SLUG=taago-ml ...`.

## 5. Essais et publication

### Android
- **Essais** : à chaque modification, GitHub → Actions → **Android** → dernière exécution → *Artifacts* : APK client et chauffeur, à installer directement (21 jours). Adresse de l'API : variable `API_URL_MOBILE` (par défaut `https://api.taago.ml`).
- **Google Play** : tag `mobile-vX.Y.Z` → workflow **Apps mobiles** → AAB signé. Secrets : `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.

### iPhone (TestFlight puis App Store)
Une fois :
1. Compte **Apple Developer** (99 $ par an) au nom de la société.
2. **App Store Connect → Apps → +** : créez les deux apps avec les identifiants `com.taago.passenger` et `com.taago.driver` (ou les vôtres, en variables `IOS_BUNDLE_PASSENGER` / `IOS_BUNDLE_DRIVER`).
3. **App Store Connect → Utilisateurs et accès → Intégrations → Clés** : créez une clé d'API avec le rôle **Admin** (la CI crée et renouvelle seule les certificats et profils).
4. **Apple Developer → Devices** : enregistrez au moins un iPhone (le vôtre) ; la signature automatique en a besoin pour préparer l'archive.
5. Secrets GitHub : `APPLE_TEAM_ID` (Apple Developer → Membership), `APP_STORE_CONNECT_KEY_ID`, `APP_STORE_CONNECT_ISSUER_ID`, `APP_STORE_CONNECT_KEY` (contenu complet du fichier `.p8`) ; variable `IOS_ENABLED` = `true`.

Ensuite, chaque tag `mobile-vX.Y.Z` construit, signe et envoie les deux apps sur **TestFlight** (l'envoi n'est accepté que depuis un tag ; les journaux Xcode sont joints à l'exécution). Ajoutez vos testeurs dans App Store Connect → TestFlight (jusqu'à 10 000, par e-mail ou lien public).

Pour l'examen d'Apple, préparez :
- l'explication du GPS en arrière-plan (chauffeur en service, suivi du trajet par le client) et une courte vidéo ;
- un compte de démonstration : sur le serveur, `STORE_REVIEW_ACCOUNTS=+223XXXXXXXX:<6 chiffres au hasard>` dans `backend.env` (connexion sans SMS avec ce code fixe, retraits refusés, chaque connexion journalisée) ; validez dans la console la fiche chauffeur de ce numéro pour que l'examinateur puisse passer en service ;
- la politique de confidentialité (`https://taago.ml/confidentialite`) et les captures d'écran iPhone 6,9 pouces.

### Avant publication

- [ ] Tests sur 2 ou 3 téléphones Android d'entrée de gamme et sur un iPhone (TestFlight)
- [ ] Icônes et écran de démarrage de la marque (paquets `flutter_launcher_icons` et `flutter_native_splash`)
- [ ] Recherche d'adresse : aujourd'hui, on choisit le point sur la carte. Pour une saisie texte, branchez un géocodeur (Google Places, Photon ou Nominatim auto-hébergé)
- [ ] Tuiles de carte : les serveurs publics d'OpenStreetMap ne sont pas faits pour un usage commercial intensif. Passez à un fournisseur de tuiles (MapTiler, Stadia…) ou à vos propres tuiles
- [ ] Relecture des traductions en bambara (`taago_core/lib/src/i18n.dart`)
