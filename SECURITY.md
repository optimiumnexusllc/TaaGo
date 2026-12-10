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

Une notification transite par Google (Android) ou Apple (iOS) et s'affiche sur l'écran verrouillé. Elle ne contient donc **jamais** d'adresse, de nom, de code de démarrage ni de contenu de message. Le serveur filtre les données jointes : seuls `rideId`, `type` et `bidId` passent. À mentionner dans la déclaration APDP : transfert de données techniques (identifiants d'appareil) vers Google et Apple.

## Back-office

- Activez la **double authentification** pour chaque compte (Équipe & audit → Double authentification). Pour l'**imposer** aux administrateurs, mettez `ADMIN_2FA_REQUIRED=true`.
- Le compte est verrouillé 15 min après 5 échecs. Chaque action sensible est journalisée (audit).
- Le serveur web du back-office envoie des en-têtes de sécurité stricts (CSP, anti-clickjacking).

## Sessions

- Chaque jeton de renouvellement ne sert **qu'une fois**. S'il est rejoué plus tard (vol), **toutes** les sessions du compte sont coupées.
- Le blocage d'un compte, la déconnexion globale ou la suppression coupent l'accès **immédiatement**.

## En cas d'incident

1. **Fuite de la clé Firebase** : supprimez-la dans Google Cloud, puis faites la rotation (ci-dessus).
2. **Fuite de `JWT_SECRET`** : changez-le et redémarrez l'API. Toutes les sessions sont invalidées et les utilisateurs se reconnectent par SMS.
3. **Compte back-office compromis** : bloquez-le depuis un autre compte administrateur, puis consultez le journal d'audit.
4. **Fuite d'une sauvegarde** : les pièces d'identité y sont chiffrées. Changez néanmoins `JWT_SECRET` et les mots de passe.
