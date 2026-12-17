# Sécurité : procédures d'exploitation

## Secrets : où ils vivent

| Secret | Emplacement | Ne JAMAIS |
|---|---|---|
| Clé de compte de service Firebase | `secrets/firebase-service-account.json` (secret Docker, monté en `/run/secrets/firebase_sa`) | la mettre dans le dépôt, dans une variable d'environnement, ou dans une app |
| Clé de chiffrement des documents | `secrets/files-encryption.key` (32 octets, `openssl rand -hex 32`) | la perdre : sans elle, les pièces d'identité sont illisibles (gardez-en une copie hors ligne) |
| `JWT_SECRET`, mot de passe Postgres, clés CinetPay / Wave / Orange | `backend/.env` (droits `600`) | les partager par messagerie |

`google-services.json` et `GoogleService-Info.plist` (placés dans les apps) **ne sont pas des secrets** : ils ne contiennent que des identifiants publics du projet.

## Clé Firebase : privilèges minimaux

1. Dans Google Cloud Console → IAM → Comptes de service, créez un compte **dédié** (ex. `taago-push`).
2. Donnez-lui **uniquement** le rôle **« Firebase Cloud Messaging API Admin »**. Surtout pas « Éditeur » ni « Propriétaire » : en cas de fuite, la clé ne pourra QUE envoyer des notifications.
3. Créez une clé JSON, déposez-la dans `secrets/firebase-service-account.json` (`chmod 600`), puis supprimez le fichier téléchargé.
4. **Rotation tous les 90 jours** : créez une nouvelle clé, remplacez le fichier, faites `docker compose up -d api`, vérifiez l'envoi des notifications, puis supprimez l'ancienne clé dans la console.
5. Activez les alertes d'utilisation de clé dans Google Cloud (signalement de clé exposée).

## Notifications : confidentialité

Une notification transite par Google (Android) ou Apple (iOS) et s'affiche sur l'écran verrouillé. Elle ne contient donc **jamais** d'adresse, de nom, de code de démarrage ni de contenu de message. Le serveur filtre les données jointes : seuls des identifiants techniques passent (`rideId`, `type`, `bidId`, `orderId`, `loadId`, `subscriptionId`, `payoutId`). Les textes restent neutres : pas de prénom d'enfant (convois scolaires), d'acheteur, de numéro ni de ville. Sans fournisseur SMS configuré, le contenu d'un SMS n'est jamais écrit dans les journaux. À mentionner dans la déclaration APDP : transfert de données techniques (identifiants d'appareil) vers Google et Apple.

## Back-office

- Activez la **double authentification** pour chaque compte (Équipe & audit → Double authentification). Avec `ADMIN_2FA_REQUIRED=true`, un administrateur qui ne l'a pas encore activée est **guidé dès la connexion** pour le faire et ne peut rien faire d'autre (ni API ni temps réel) avant.
- Après 5 échecs, la connexion depuis la même adresse IP est bloquée 15 min ; au-delà de 30 échecs toutes adresses confondues, le compte est bloqué 15 min. Un attaquant ne peut donc pas verrouiller un administrateur depuis l'extérieur avec quelques essais.
- **Journal d'audit** : toute modification faite depuis le back-office (création, modification, suppression) est enregistrée avec son auteur, sa marque et son contenu ; mots de passe, clés, codes et valeurs secrètes y sont masqués.
- Un administrateur ne voit et ne modifie que **sa** marque. Les moyens de paiement, la commission et le statut d'une marque ne se changent que par le super-administrateur ; le crédit manuel d'un portefeuille est plafonné (`ADMIN_WALLET_CREDIT_MAX`).
- Les liens de documents chauffeur, d'images et de pièces jointes ne s'ouvrent que s'ils sont en `https` : un lien piégé (`javascript:`) est refusé à l'enregistrement et neutralisé à l'affichage.
- Le serveur web du back-office envoie des en-têtes de sécurité stricts (CSP, anti-clickjacking).

## Refus au démarrage en production

L'API refuse de démarrer (`NODE_ENV=production`) si :
- `JWT_SECRET` manque, vaut la valeur d'exemple ou fait moins de 32 caractères ;
- `JWT_SECRET_PREVIOUS` est renseignée mais fait moins de 32 caractères ou vaut `JWT_SECRET` ;
- le simulateur de paiement est actif (`PAYMENTS_MOCK=true`) ;
- `CORS_ORIGINS` vaut `*`.

`scripts/mise-en-service.sh` vérifie en plus la région des données (`DATA_REGION`), le fournisseur d'appels et chaque connexion de paiement.

## Paiements

- Un webhook n'est accepté que signé par la clé **de la marque concernée**. Un succès sans montant, ou d'un montant inférieur, n'est jamais crédité : il passe dans **Moyens de paiement → À vérifier**.
- Un envoi d'argent dont la réponse de l'opérateur est ambiguë (erreur serveur, réponse illisible) reste « en cours » et est vérifié auprès de l'opérateur : il n'est jamais renvoyé une seconde fois.
- Les adresses d'API des fournisseurs sont limitées à leurs domaines officiels.
- Les clés de l'environnement (`.env`) ne servent qu'aux marques listées dans `PAYMENTS_ENV_TENANTS`.

## Sessions

- Chaque jeton de renouvellement ne sert **qu'une fois**. S'il est rejoué plus tard (vol), **toutes** les sessions du compte sont coupées.
- Le blocage d'un compte, la déconnexion globale ou la suppression coupent l'accès **immédiatement**.
- Les jetons portent un émetteur (`iss`) et un algorithme imposé (HS256) : un jeton sans émetteur, non signé (`alg: none`) ou signé avec une autre clé est refusé.
- **Équipe et parcs (web)** : la session s'arrête `WEB_SESSION_HOURS` heures (12 par défaut) après la connexion, même si l'onglet reste ouvert et actif ; l'écran de connexion l'explique.
- **Apps mobiles** : sessions de 60 jours glissants. Chaque appel porte l'en-tête `X-Client: passenger/1.2.0 (android)` ; sans lui, sous `MIN_APP_VERSION_PASSENGER` / `MIN_APP_VERSION_DRIVER`, ou depuis la mauvaise app, l'API répond **426** et l'app affiche « Mettez à jour l'application » sans fermer la session. Cet en-tête n'est pas une preuve d'identité (il peut être imité) : il sert à retirer une version. La preuve qu'un appel vient d'une vraie app relèvera de l'attestation (Play Integrity / App Attest via Firebase App Check), prévue plus tard.
- **Temps réel** : le jeton n'est accepté que dans le message d'ouverture de la connexion, jamais dans l'adresse (qui finit dans les journaux).
- Caddy refuse les corps de requête de plus de 12 Mo avant qu'ils n'atteignent l'API.
- Un compte de l'équipe ou d'un parc (administrateur, support, gestionnaire de parc) ne s'ouvre **jamais** par code SMS, même si un numéro lui est associé : e-mail, mot de passe et double authentification seulement.
- **Au premier déploiement de ces règles**, toutes les sessions ouvertes sont fermées une fois (jetons sans émetteur ni heure de connexion) : l'équipe se reconnecte, et les APK d'essai antérieurs doivent être réinstallés (ils n'envoient pas l'en-tête des apps).

### Changer la clé des jetons

- **Changement planifié** (tous les ans, départ d'un administrateur système) : copiez la valeur actuelle de `JWT_SECRET` dans `JWT_SECRET_PREVIOUS`, mettez une nouvelle valeur (`openssl rand -hex 48`) dans `JWT_SECRET`, redémarrez l'API. Personne n'est déconnecté. 60 jours plus tard, videz `JWT_SECRET_PREVIOUS` et redémarrez.
- **Fuite** : changez `JWT_SECRET` **sans** remplir `JWT_SECRET_PREVIOUS` : toutes les sessions tombent, c'est voulu.

## En cas d'incident

1. **Fuite de la clé Firebase** : supprimez-la dans Google Cloud, puis faites la rotation (ci-dessus).
2. **Fuite de `JWT_SECRET`** : changez-le et redémarrez l'API. Toutes les sessions sont invalidées et les utilisateurs se reconnectent par SMS.
3. **Compte back-office compromis** : bloquez-le depuis un autre compte administrateur, puis consultez le journal d'audit.
4. **Fuite d'une sauvegarde** : les pièces d'identité y sont chiffrées. Changez néanmoins `JWT_SECRET` et les mots de passe.
