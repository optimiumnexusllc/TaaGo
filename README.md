# Taago : plateforme VTC multi-marque (white label)

Plateforme complète de réservation de courses : **API**, **back-office**, **app passager**, **app chauffeur**.
Elle est pensée pour l'Afrique de l'Ouest :
- paiement en espèces et par mobile money ;
- motos-taxis et tricycles en plus des voitures ;
- fonctionnement avec un réseau mobile faible ;
- plusieurs pays et plusieurs marques sur un seul serveur.

> Le code est entièrement original. « Taago » est un nom de travail : le nom, le logo et les couleurs se changent dans le back-office (rubrique Marques).

```
taago/
├── backend/   API NestJS + PostgreSQL + Redis + temps réel Socket.IO
├── admin/     Back-office React (tableau de bord, carte en direct, chauffeurs, tarifs, marques…)
├── mobile/    Apps Flutter : packages/taago_core (partagé), apps/passenger, apps/driver
├── docker-compose.yml + Caddyfile   Déploiement serveur avec HTTPS automatique
```

## Fonctionnalités

| | |
|---|---|
| **Passager** | Connexion par SMS (OTP), choix du départ et de la destination sur la carte, devis par catégorie (moto, éco, confort, tricycle), code promo, paiement en espèces ou mobile money, suivi du chauffeur en direct, code de démarrage à 4 chiffres, partage du trajet, bouton SOS, notation, historique |
| **Chauffeur** | Inscription avec photos des documents, validation par l'équipe, passage en ligne ou hors ligne, offres de course avec compte à rebours, navigation, encaissement, portefeuille (commissions, recharge, retrait mobile money), revenus |
| **Attribution** | Offre au chauffeur libre le plus proche (index géographique Redis), expiration après 15 s puis passage au suivant, élargissement du rayon, verrou anti double attribution |
| **Tarifs** | Par ville et par catégorie (prise en charge, km, minute, minimum, frais), majorations par jour et par heure, arrondi, prix final recalculé sur le trajet réel et plafonné à +25 % du devis |
| **Argent** | Commission configurable par marque. Course en espèces : la commission est débitée du chauffeur. Course payée en ligne : la part du chauffeur lui est créditée. Part reversée aux parcs (flottes). Solde minimum avant blocage |
| **Paiements** | Espèces, Orange Money, Moov Money, Wave, MTN MoMo, carte. Fournisseurs : CinetPay (agrégateur multi-pays), Wave Checkout, Orange Money Web Pay, plus un mode test. Webhooks revérifiés côté serveur et protégés contre les doublons |
| **White label** | Chaque marque a son pays, sa devise, son indicatif, son fuseau, ses langues, ses couleurs, son logo, ses moyens de paiement, sa commission et son support. Les apps lisent leur configuration au démarrage |
| **Back-office** | Tableau de bord en temps réel, carte en direct, courses, chauffeurs (documents, validation, solde), passagers, paiements, tarifs, promos, SOS, marques avec aperçu de l'app, équipe et rôles, journal d'audit |
| **Sécurité** | JWT avec renouvellement, limite de requêtes sur les OTP, rôles (superadmin, admin, support, gestionnaire de parc), documents privés servis par liens signés et expirants, journal d'audit |

## Sécurité avancée (version 6) : troisième audit

| Domaine | Correction |
|---|---|
| Notifications | Plus aucune adresse, aucun nom, aucun code ni contenu de message dans les notifications (écran verrouillé, serveurs Google/Apple). Filtre central des données jointes |
| Clé Firebase | Secret Docker plutôt que variable d'environnement, rôle minimal, rotation tous les 90 jours (`SECURITY.md`) |
| Vol de session | Jetons de renouvellement à usage unique. Un jeton volé puis rejoué coupe toutes les sessions du compte |
| Back-office | Double authentification par application (TOTP, QR code), anti-rejeu des codes, secret chiffré en base ; activation imposable (`ADMIN_2FA_REQUIRED`) |
| Données sensibles | Pièces d'identité et permis chiffrés sur le disque (AES-256-GCM) : un vol du disque ou d'une sauvegarde ne les expose pas |
| Multi-serveurs | Limitation de débit stockée dans Redis : les limites restent globales avec plusieurs instances et survivent aux redémarrages |
| Serveur web | En-têtes de sécurité stricts sur le back-office (CSP, anti-clickjacking, permissions) |
| Mobile | Réessais automatiques des lectures sur réseau instable, jamais des actions qui changent l'état d'une course ou d'un paiement |

`npm run test:e2e` lance cinq suites : 22 + 30 + 14 + 17 + 21 = **104 vérifications**.

## Anti-fraude et terrain (version 5) : second audit

| Domaine | Correction |
|---|---|
| Fraude SMS | Seuls les numéros du pays de la marque sont acceptés, avec la longueur nationale vérifiée (ex. 8 chiffres au Mali) : plus de « pompage » de SMS vers des numéros étrangers surtaxés |
| Fraude course | Terminer une course sur place juste après le départ est refusé. Une fin anticipée loin de la destination est facturée au trajet réel et signalée au support |
| Faux GPS | Points à plus de 150 km/h ignorés et comptés. Filtre auto-correcteur : un premier relevé GPS aberrant (fréquent au démarrage sur les téléphones d'entrée de gamme) ne bloque plus le suivi |
| Argent | Un chauffeur sous le solde minimum ne reçoit plus d'offres (prévenu par notification) ; un code promo n'est consommé qu'à la fin d'une course |
| Sécurité | Verrouillage du back-office après 5 échecs (15 min) ; webhook Wave refusé s'il a plus de 5 min (anti-rejeu) |
| Notifications push | Firebase Cloud Messaging (API v1, signature locale RS256) : offres app fermée, messages, solde bas. Les jetons d'apps désinstallées sont purgés |
| Temps réel mobile | Reconnexion avec jeton renouvelé (auparavant, le temps réel mourait au bout de 15 min), reconnexion au retour au premier plan, renouvellement unique |
| GPS chauffeur | Suivi en arrière-plan : service de premier plan Android, mode arrière-plan iOS |
| Recherches | Une recherche de plus de 10 min expire proprement (le passager est prévenu) au lieu d'être relancée |
| Exploitation | Revenus et tableau de bord à l'heure locale du pays ; purge horaire des codes SMS et des vieux messages ; sauvegardes quotidiennes de la base (7 jours, 4 semaines, 6 mois) |
| Support | Courses suspectes signalées en direct, filtre « À vérifier » et détail des signaux dans la fiche course |

La suite `e2e-fraud.js` démarre un faux serveur Firebase local pour prouver que les notifications partent réellement, correctement signées.

## Robustesse (version 4) : audit et corrections

Un audit complet a relevé 14 faiblesses. Chacune est corrigée et couverte par un test de non-régression (`test/e2e-hardening.js`).

| Domaine | Correction |
|---|---|
| Sécurité | Suivi GPS en direct réservé au passager, au chauffeur et au support de la marque (auparavant, tout utilisateur connecté pouvait suivre n'importe quelle course) |
| Sécurité | Sessions révocables : déconnexion de tous les appareils, coupure immédiate d'un compte bloqué (auparavant, l'accès durait jusqu'à 60 jours) |
| Sécurité | Webhook Orange Money vérifié par son jeton secret ; devise contrôlée chez CinetPay |
| Sécurité | Codes SMS limités **par numéro** (1 toutes les 45 s, 5 par heure) au lieu d'une limite par adresse IP, qui aurait bloqué les clients partageant une IP opérateur (CGNAT) |
| Conformité | Suppression de compte dans les apps (exigence Apple et Google, protection des données) : données personnelles effacées, documents supprimés, historique anonymisé |
| Fiabilité | Reprise automatique des recherches de chauffeur après un redémarrage du serveur |
| Fiabilité | Rapprochement des paiements : revérification toutes les 2 min si un webhook se perd, échec après 24 h |
| Fiabilité | Chauffeurs « fantômes » (GPS muet depuis 10 min) mis hors ligne, jamais pendant une course |
| Fiabilité | Désistement d'un chauffeur : la course repart en recherche sans lui, le désistement est compté |
| Échelle | Temps réel partagé entre plusieurs instances (adaptateur Redis de Socket.IO) |
| Performance | Carte en direct sans la commande `KEYS` ; tableau de bord calculé en SQL ; 5 index ajoutés |
| Exploitation | Sonde de disponibilité `/health/ready` (base et Redis), identifiant par requête, journal des erreurs |
| Qualité | Pipeline d'intégration continue (`.github/workflows/ci.yml`) : compilation, 66 vérifications de bout en bout, analyse Flutter |

La suite `e2e-hardening.js` redémarre l'API pour prouver la reprise.

## Version 7 : confiance, conformité, équité

Ces ajouts répondent aux points où les grandes plateformes sont le plus critiquées en Afrique. Détails et réglages : [CONFIANCE-ET-SOUVERAINETE.md](CONFIANCE-ET-SOUVERAINETE.md).

| | |
|---|---|
| **Appels masqués** | Passager et chauffeur s'appellent via la plateforme : aucun numéro n'apparaît dans l'app ni dans l'API. Le chauffeur peut aussi joindre le proche transporté et le destinataire d'un colis. Appels limités à la course et aux 2 h suivantes (objet oublié), 8 appels maximum par course. Fournisseurs : Africa's Talking ou Twilio |
| **Selfie chauffeur** | Exigé avant de passer en ligne, valable 12 h (réglable). Consigne de geste tirée au hasard et à usage unique : une ancienne photo ne passe pas. Revue humaine ou service de comparaison faciale. Un refus déconnecte le chauffeur sur-le-champ |
| **Selfie passager** | En option par marque, avant la 1re course. Le chauffeur voit le badge « identité vérifiée » |
| **Permis vérifiés** | Un chauffeur ne peut pas être validé tant que son permis n'a pas été vérifié auprès de l'autorité, avec la référence de la réponse. Permis ou assurance expirés : passage en ligne refusé, déconnexion automatique, rappels à J-30, J-7 et J-1. Export CSV pour les autorités |
| **Équité chauffeurs** | « Passager absent » clôt la course sans pénalité après 5 min d'attente et verse les frais d'attente. Contestations (commission, pénalité, frais, note…) traitées dans le back-office avec remboursement tracé. Commission affichée sur chaque course |
| **Effet de réseau** | Carte des zones où des passagers attendent ou n'ont pas trouvé de chauffeur dans l'heure, mise à jour chaque minute dans l'app chauffeur |
| **Souveraineté** | Région d'hébergement déclarée, serveur de cartes configurable (auto-hébergeable), polices embarquées dans l'app (plus aucun appel à Google Fonts), export complet de ses données par chaque utilisateur |
| **Conformité** | Raison sociale et n° d'autorisation d'exploiter affichés dans les apps |

## Identité visuelle (version 3)

- **Charte graphique** : `brand/`. Elle contient le logo (symbole, logotype clair et sombre, variante chauffeur, version monochrome), les favicons, les icônes des stores et PWA, l'icône adaptative Android, l'icône de notification, l'écran de démarrage et l'image de partage. Les fichiers sources sont en SVG ; les PNG en sont tous générés.
- **Back-office** : thème Nuit futuriste (thème Jour disponible), fond « aurore » animé, cartes en verre dépoli, indicateurs animés avec mini-courbes, graphique lissé animé, carte de nuit où les véhicules pulsent et glissent, transitions de page, chargements « shimmer », icônes maison.
- **Apps mobiles** : écran de démarrage animé (le T se trace), connexion sur fond animé, boutons en dégradé avec reflet, radar de recherche, marqueurs pulsés, cartes de nuit, panneaux qui glissent et s'enchaînent. Les icônes et l'écran de démarrage natifs se génèrent avec `dart run flutter_launcher_icons` et `dart run flutter_native_splash:create`.
- **Pages publiques** : page de suivi `/t/<code>` (carte de nuit, progression animée, chauffeur et plaque) et page de retour de paiement animée.
- **Démo** : `npm run seed:demo` charge 24 chauffeurs en ligne et 14 jours d’activité, pour les présentations. `npm run seed:demo -- --clear` retire tout. Ne jamais l’utiliser en production : les chauffeurs fictifs captent les vraies demandes.

## Version 2 : fonctionnalités ajoutées après étude du marché

Toutes ces options s'activent ou se désactivent marque par marque (Back-office → Marques → Fonctionnalités).

| Fonctionnalité | Ce qu'elle apporte | Inspirée de |
|---|---|---|
| **Proposer mon prix** | Le passager propose un prix (minimum 70 % du prix conseillé, réglable). Plusieurs chauffeurs proches reçoivent la demande en même temps et acceptent ou font une contre-offre (+200, +500). Le passager compare prix, note, véhicule et temps d'arrivée, puis choisit. Il peut augmenter son offre. | Modèle de négociation popularisé par inDrive, très adopté en Afrique |
| **Forfaits chauffeur sans commission** | Journée, semaine ou mois payés depuis le portefeuille : le chauffeur garde 100 % de ses courses. La commission reste l'option par défaut. | Plateformes africaines à abonnement (Kenya, Ghana, Afrique du Sud) |
| **Envoi de colis** | Destinataire prévenu par SMS avec lien de suivi et code de remise. Le livreur ne peut clôturer qu'avec ce code. | Livraison intégrée des super-apps (Gozem, Bolt, Yango) |
| **Réservation à l'avance** | De 20 min à 7 jours. La recherche démarre seule 15 min avant. | Uber, Bolt |
| **Arrêts intermédiaires** | Jusqu'à 2 arrêts, inclus dans le devis (3 min d'attente comptées par arrêt). | Uber |
| **Commander pour un proche** | Le proche reçoit par SMS le chauffeur, le véhicule, le code de démarrage et le suivi. | Uber, Bolt |
| **Lieux favoris** | Maison, Travail et lieux personnels en un clic. | Toutes les grandes apps |
| **Pourboire** | En espèces ou en ligne, reversé à 100 % au chauffeur. | Uber, Bolt |
| **Parrainage** | Code personnel. Le parrain passager reçoit un crédit déduit automatiquement de sa course suivante ; le parrain chauffeur reçoit une prime quand son filleul atteint N courses. | Toutes les grandes apps |
| **Messagerie intégrée** | Échanges passager ↔ chauffeur en direct, avec réponses rapides. | Uber, Bolt, inDrive |
| **Objectifs chauffeurs** | « 30 courses en 7 jours = 5 000 FCFA » : progression visible, prime versée automatiquement une seule fois. | Programmes de primes d'Uber et Bolt |
| **Filtre destination** | Le chauffeur indique où il va (2 fois par jour, pendant 4 h) et ne reçoit que les courses qui l'en rapprochent. | Mode destination d'Uber |
| **Détection d'arrêt anormal** | Véhicule immobile plus de 8 min pendant une course : « Tout va bien ? » envoyé au passager et au chauffeur, alerte au support. | RideCheck d'Uber |

Le planificateur (réservations, rediffusion des demandes, détection d'arrêt) est protégé par un verrou Redis : une seule instance de l'API l'exécute.

## Démarrage local

Prérequis : Node 22, PostgreSQL 16, Redis 7, Flutter 3.22 ou plus.

```bash
# 1. API
cd backend
cp .env.example .env       # pour le local : NODE_ENV=development, OTP_DEV_FIXED_CODE=123456, PAYMENTS_MOCK=true, SMS_PROVIDER=console, ROUTING_PROVIDER=haversine
npm install && npm run build
npm run seed               # crée le schéma, la marque Taago Mali (Bamako) et le superadmin
npm start                  # API sur :3000, documentation interactive sur /docs

# 2. Test du parcours complet (dans un autre terminal)
npm run test:e2e

# 3. Back-office
cd ../admin && npm install && npm run dev    # http://localhost:5173

# 4. Apps mobiles : voir mobile/README.md
```

Compte de développement : `admin@taago.local` / `ChangezMoi2026!` (à remplacer via `SEED_SUPERADMIN_*`).

## Ajouter une marque ou un pays (white label)

1. **Back-office → Marques → + Nouvelle marque** : identifiant (ex. `taago-sn`), pays, devise, indicatif, couleurs.
2. Ajoutez **villes et tarifs**, puis activez les **moyens de paiement** du pays (ex. Sénégal : Wave, Orange Money).
3. Compilez les apps avec `--dart-define=TENANT_SLUG=taago-sn` et le nom et l'icône de la marque (voir `mobile/README.md`).
4. Créez un compte **admin** pour l'équipe locale : elle ne verra que sa marque.

## Mise en production

```bash
cp .env.example .env && cp backend/.env.example backend/.env   # remplir les deux
docker compose up -d --build
docker compose exec api node dist/database/seed.js
```
Caddy obtient les certificats HTTPS automatiquement pour `API_DOMAIN` et `ADMIN_DOMAIN`.

Pour des itinéraires précis sans coût par requête, installez **OSRM** sur les données OpenStreetMap d'Afrique de l'Ouest (Geofabrik), puis mettez `ROUTING_PROVIDER=osrm`. Sans OSRM, l'estimation à vol d'oiseau × 1,35 fonctionne mais reste moins précise.

## Avant le lancement au Mali : ce qui dépend de vous

Le code est prêt, mais ces éléments ne peuvent pas être fournis par le logiciel :

- [ ] **Société et autorisations** : immatriculation, statut d'exploitant de plateforme de transport, conditions imposées aux chauffeurs (permis, assurance, autorisation de transport). À valider avec un avocat local.
- [ ] **Données personnelles** : déclaration auprès de l'APDP (Autorité de Protection des Données à caractère Personnel du Mali). Politique de confidentialité et CGU à publier (URL à saisir dans Marques).
- [ ] **Marque** : recherche d'antériorité et dépôt à l'OAPI, nom de domaine.
- [ ] **Paiements** : contrat marchand CinetPay (Orange Money et Moov Money au Mali) et/ou Wave. Clés à mettre dans `.env`. **Vérifiez chaque intégration en mode bac à sable** : les champs d'API suivent la documentation publique des fournisseurs et peuvent varier selon votre contrat.
- [ ] **SMS** : compte Orange SMS API (ou Africa's Talking / Twilio) avec un nom d'expéditeur validé.
- [ ] **Notifications push** : projet Firebase. Le point d'accroche se trouve dans `NotificationsService.push` ; en attendant, tout passe par le temps réel tant que l'app est ouverte.
- [ ] **Serveur** : un VPS de 4 Go de RAM suffit au départ. Prévoyez des sauvegardes quotidiennes de Postgres et du volume `uploads`.
- [ ] **Stores** : compte Google Play (Android en priorité au Mali), compte Apple Developer, captures et fiches.
- [ ] **Tarifs** : les tarifs de départ (moto à partir de 500 FCFA, éco à 1 000, confort à 2 000) sont indicatifs. Calibrez-les sur le marché de Bamako.
- [ ] **Traductions en bambara** : faites traduire `mobile/i18n/bambara-a-traduire.csv` (59 phrases) par un locuteur natif, puis relire par un second.
- [ ] **Téléphonie** : numéro voix au Mali chez Africa's Talking ou Twilio pour les appels masqués (vérifiez la couverture des opérateurs maliens et le prix par minute).
- [ ] **Vérification des permis** : procédure à convenir avec la direction des transports terrestres (courrier, registre, convention d'accès).
- [ ] **Hébergement** : choisir l'hébergeur (voir CONFIANCE-ET-SOUVERAINETE.md) et déclarer les éventuels transferts hors du Mali à l'APDP.
- [ ] **Recette terrain** : testez avec 10 à 20 chauffeurs pendant 2 semaines avant l'ouverture au public.

## Montée en charge (plus tard)

- Plusieurs instances de l'API : l'état de l'attribution est déjà dans Redis. Il reste à déplacer les minuteurs d'offres dans une file (BullMQ) et à ajouter l'adaptateur Redis de Socket.IO.
- Documents : remplacer le stockage disque par un stockage objet (S3, R2) dans `FilesService`.

## Tests réalisés

`npm run test:e2e` lance six suites (142 vérifications ; la 6e, `e2e-trust.js`, en compte 38 sur la version 7). La première, `e2e-ride-flow.js`, déroule 22 vérifications de bout en bout sur une vraie base de données :
- configuration de la marque, connexion OTP passager et chauffeur ;
- validation du chauffeur, devis ;
- offre en temps réel, acceptation, refus d'un mauvais code de démarrage ;
- suivi GPS en direct ;
- course en espèces (commission débitée) et course Orange Money (lien de paiement, confirmation, part chauffeur créditée) ;
- lien de suivi, tableau de bord.

La seconde, `e2e-features.js`, déroule 30 vérifications sur les fonctionnalités de la version 2. Pour accélérer son test d'arrêt anormal, lancez l'API avec `LONG_STOP_MINUTES=0.05` :
- négociation à deux chauffeurs (prix trop bas refusé, contre-offre abusive refusée, choix d'une offre, chauffeur perdant prévenu) ;
- messagerie ;
- forfait sans commission (achat refusé sans solde, puis aucune commission prélevée) ;
- prix négocié conservé à l'arrivée ;
- parrainage récompensé puis crédit consommé ;
- pourboire en ligne, progression d'objectif ;
- colis : SMS au destinataire, mauvais code refusé ;
- course pour un proche ;
- réservation : délai trop court refusé, démarrage automatique de la recherche ;
- filtre destination ;
- arrêt anormal et réponse « tout va bien ».

L'envoi de documents et les liens signés ont également été testés.
