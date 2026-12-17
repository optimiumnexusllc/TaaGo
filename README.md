<p align="center">
  <img src="docs/images/banniere.png" alt="TaaGo : plateforme VTC" width="100%"/>
</p>

<h1 align="center">TaaGo</h1>

<p align="center"><b>La mobilité malienne de confiance.</b><br/>
Plateforme de mobilité et de livraison pour Bamako et l'Afrique de l'Ouest : courses, colis, cars, fret, commerce WhatsApp et commande sans Internet. API, back-office, app passager, app chauffeur.</p>

<p align="center">
  <img alt="NestJS" src="https://img.shields.io/badge/API-NestJS%2010-E0234E?logo=nestjs&logoColor=white"/>
  <img alt="React" src="https://img.shields.io/badge/Back--office-React%2018-61DAFB?logo=react&logoColor=black"/>
  <img alt="Flutter" src="https://img.shields.io/badge/Apps-Flutter-02569B?logo=flutter&logoColor=white"/>
  <img alt="PostgreSQL" src="https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white"/>
  <img alt="Redis" src="https://img.shields.io/badge/Redis-temps%20r%C3%A9el-DC382D?logo=redis&logoColor=white"/>
  <a href="https://github.com/optimiumnexusllc/TaaGo/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/optimiumnexusllc/TaaGo/actions/workflows/ci.yml/badge.svg?event=pull_request"/></a>
  <a href="https://github.com/optimiumnexusllc/TaaGo/actions/workflows/deploy.yml"><img alt="Déploiement" src="https://github.com/optimiumnexusllc/TaaGo/actions/workflows/deploy.yml/badge.svg"/></a>
  <a href="https://github.com/optimiumnexusllc/TaaGo/actions/workflows/android.yml"><img alt="Android" src="https://github.com/optimiumnexusllc/TaaGo/actions/workflows/android.yml/badge.svg"/></a>
  <a href="https://github.com/optimiumnexusllc/TaaGo/actions/workflows/ios.yml"><img alt="iOS" src="https://github.com/optimiumnexusllc/TaaGo/actions/workflows/ios.yml/badge.svg"/></a>
  <img alt="Tests" src="https://img.shields.io/badge/tests%20e2e-731%20r%C3%A9ussis-2EA44F"/>
  <img alt="Installation" src="https://img.shields.io/badge/installation-1%20commande-00F5A8"/>
  <img alt="Pays" src="https://img.shields.io/badge/lancement-Mali-F59E0B"/>
</p>

<p align="center">
  <a href="#-aperçu">Aperçu</a> ·
  <a href="#fonctionnalités">Fonctionnalités</a> ·
  <a href="#paiement-mobile-money-en-ligne">Paiements</a> ·
  <a href="#version-9--services-de-proximité">Services de proximité</a> ·
  <a href="#envois-automatiques">Envois automatiques</a> ·
  <a href="#-architecture">Architecture</a> ·
  <a href="#démarrage-local">Démarrage</a> ·
  <a href="#mise-en-production">Production</a> ·
  <a href="#-installation-tout-en-un">Installation</a> ·
  <a href="DEPLOIEMENT.md">Déploiement</a> ·
  <a href="CONFIANCE-ET-SOUVERAINETE.md">Confiance &amp; souveraineté</a> ·
  <a href="SECURITY.md">Sécurité</a>
</p>

---

## ✨ En bref

- 💳 **Mobile money en ligne** : Orange Money, Moov Money, Wave, Sama Money, Coris Money, Wizall Money et carte bancaire, en direct chez l'opérateur ou via CinetPay, Moneroo, FedaPay, PayDunya. Fournisseur de **secours automatique**, identifiants **chiffrés**, tout se règle dans le back-office ([détails](#paiement-mobile-money-en-ligne)).
- 🏍️ **Tous les véhicules** : motos-taxis, tricycles, voitures éco et confort, camionnettes, camions de déménagement, porteurs 10 t, semi-remorques 30 t.
- ⚖️ **Conforme à l'arrêté du 3 juin 2026** : hors des grandes agglomérations, une course à moto ne part que vers une moto de **moins de 125 cm³**, et le devis le rappelle.
- ⛽ **Pensé pour les pénuries** : les chauffeurs signalent les stations où ils trouvent de l'**essence ou du gasoil** et voient celles des autres ; supplément carburant activable (0 à 30 %), affiché à part dans le devis.
- 📦 **Colis payé par le destinataire** : lien signé reçu par SMS pour payer par mobile money, ou espèces au livreur ; argent en séquestre jusqu'à la remise ([détails](#paiement-à-la-livraison-contre-remboursement)).
- 🍲 **Repas et boutiques livrés** : vitrine des restaurants et boutiques du quartier dans l'app, menus avec options (taille, suppléments), le restaurant accepte avec son temps de préparation et le livreur arrive quand le plat est prêt ; marchandise payée à la livraison et créditée au commerce ([détails](#restauration-et-vitrine-des-commerces)).
- 📦 **Quatre services** : courses, **livraison de colis**, **déménagement** (déménageurs, étages, assurance) et **fret** (poids, volume, réservation jusqu'à 30 jours), avec photo du chargement et code de livraison.
- 🤝 **Prix fixe ou négocié** : le passager propose son prix, les chauffeurs font une offre.
- 🛡️ **Confiance** : appels masqués, selfie du chauffeur avant service, permis vérifiés, bouton SOS, suivi partagé.
- 🔒 **Sécurité auditée** : cloisonnement strict entre marques, double authentification imposée au back-office, journal d'audit, webhooks de paiement vérifiés au montant près, jetons chiffrés dans les apps ([détails](#historique-des-versions)).
- ⚖️ **Équité** : forfaits sans commission, « passager absent » sans pénalité, contestations traitées par l'équipe.
- 🏷️ **Marque blanche** : plusieurs pays et plusieurs marques sur un seul serveur, réglés depuis le back-office.
- 📟 **Sans smartphone ni Internet** : commande par **USSD** et par **SMS** (« MOTO Badalabougou > Hamdallaye ORANGE », le portefeuille en dernier mot), menus en français et en bambara. Code de connexion par SMS, ou par **WhatsApp** quand l'app le demande.
- 🛍️ **Commerce WhatsApp** : un lien de vente à partager, le client commande sans application et paie à la livraison ; avance de trésorerie au commerçant.
- 🚌 **Cars et places** : billets de car Bamako–Ségou, Sikasso, Mopti, Kayes ; places de **sotrama** ; **colis par car** avec retrait en gare.
- 🚛 **Bourse de fret** : corridors Dakar–Bamako, Abidjan–Bamako, Conakry–Bamako ; **retour à vide** ; suivi des camions même **sans réseau**.
- 🏫 **Vie de famille** : transport scolaire (parents prévenus à chaque montée), gaz et eau livrés, convois de mariage, moutons de Tabaski.
- 🤲 **Chauffeurs associés** : tontine numérique, location-vente de motos, partage des bénéfices ; récompenses clients en crédit téléphonique.
- 💸 **Argent envoyé tout seul** : reversements aux commerçants, retraits des chauffeurs et récompenses partent automatiquement, avec plafonds et vérification auprès des opérateurs.
- 🗣️ **Langues** : français et anglais dans les apps ; bambara pour l'USSD et l'essentiel des écrans.
- 📶 **Réseau faible** : reconnexion automatique, positions GPS filtrées, polices et logos embarqués dans l'app.

## 📸 Aperçu

<sub>Captures prises sur la version actuelle (mises à jour du 13 au 17 décembre 2026), avec les données de démonstration (`npm run seed:demo` et `npm run demo:services`).</sub>

<p align="center"><img src="docs/images/admin-tableau-de-bord.png" alt="Tableau de bord" width="100%"/></p>
<p align="center"><i>Tableau de bord en temps réel : courses, volume d'affaires, commission, chauffeurs en ligne, activité sur 14 jours.</i></p>

### Le site taago.ml

<table>
<tr>
<td width="50%"><img src="docs/images/site-vitrine-accueil.jpg" alt="Accueil du site"/><br/><sub><b>Accueil</b> : sur le plan de Bamako, la moto, le taxi et le tricycle se relaient sur le trajet commandé pendant qu'un camion et une camionnette circulent.</sub></td>
<td width="50%"><img src="docs/images/site-vitrine-vehicules.jpg" alt="Véhicules et services"/><br/><sub><b>Véhicules et services</b> : moto, tricycle, taxi, voiture confort, camionnette et camion défilent ; chaque service a son illustration animée.</sub></td>
</tr>
</table>

### Les usagers, avec ou sans smartphone

<table>
<tr>
<td width="33%" align="center"><img src="docs/images/suivi-telephone.png" alt="Suivi partagé" width="260"/><br/><sub><b>Suivi partagé</b> : un proche suit le trajet en direct dans son navigateur, sans application.</sub></td>
<td width="33%" align="center"><img src="docs/images/commande-whatsapp.png" alt="Commande depuis WhatsApp" width="260"/><br/><sub><b>Lien de vente WhatsApp</b> : le client commande en 3G sans application et paie à la livraison.</sub></td>
<td width="33%"><sub>

**Pour qui n'a pas d'application**
- un proche suit la course par un simple lien ;
- le client d'une boutique commande depuis WhatsApp ou Facebook ;
- n'importe quel téléphone commande par **USSD** ou par **SMS** (ci-dessous).

Le fond de carte des captures est illustratif. En production, il vient d'OpenStreetMap ou de votre serveur de tuiles.

</sub></td>
</tr>
</table>

<p align="center"><img src="docs/images/ussd-sans-internet.png" alt="Commande par USSD" width="100%"/></p>
<p align="center"><i>Commande par USSD, sans Internet. Les quatre écrans sont de vraies réponses de l'API : menu, quartiers de départ, confirmation avec la distance, et menu en bambara.</i></p>

### Le back-office

<p align="center"><img src="docs/images/admin-moyens-de-paiement.png" alt="Moyens de paiement" width="100%"/></p>
<p align="center"><i>Moyens de paiement : pour chaque moyen, le fournisseur principal, le secours automatique, les montants acceptés et l'état de la connexion.</i></p>

<table>
<tr>
<td width="50%"><img src="docs/images/admin-connexions-paiement.png" alt="Connexions de paiement"/><br/><sub><b>Connexions</b> : opérateurs en direct, agrégateurs et code marchand, avec le résultat du dernier test.</sub></td>
<td width="50%"><img src="docs/images/admin-connexion-fournisseur.png" alt="Connexion d'un fournisseur"/><br/><sub><b>Connecter un fournisseur</b> : mode test ou production, secrets masqués (4 derniers caractères), URL de notification propre à la marque.</sub></td>
</tr>
<tr>
<td><img src="docs/images/admin-sante-paiements.png" alt="Santé des paiements"/><br/><sub><b>Santé des encaissements</b> : taux de réussite, abandons, délai de confirmation, motifs de refus et paiements sauvés par le secours.</sub></td>
<td><img src="docs/images/admin-paiements-a-verifier.png" alt="Paiements à vérifier"/><br/><sub><b>À vérifier</b> : paiements par code marchand (Sama Money…) avec la référence du SMS, validés ou refusés par l'équipe.</sub></td>
</tr>
<tr>
<td><img src="docs/images/admin-restaurants-boutiques.png" alt="Restaurants et boutiques"/><br/><sub><b>Restaurants &amp; boutiques</b> : fiches créées ou reprises des candidatures, activation, commandes suivies étape par étape ; une commande sans livreur revient « à relancer ».</sub></td>
<td><img src="docs/images/admin-menu-restaurant.png" alt="Menu d'un restaurant"/><br/><sub><b>Menu d'un restaurant</b> : rubriques, prix, options obligatoires (accompagnement, taille), stock et « épuisé ».</sub></td>
</tr>
</table>

<table>
<tr>
<td width="50%"><img src="docs/images/admin-courses.png" alt="Courses"/><br/><sub><b>Courses</b> : filtres (en cours, colis, prix négocié, signalées), statuts et montants.</sub></td>
<td width="50%"><img src="docs/images/admin-detail-course.png" alt="Détail d'une course"/><br/><sub><b>Détail d'une course</b> : livraison issue d'un lien WhatsApp, paiement encaissé à la livraison, repère pour le livreur.</sub></td>
</tr>
<tr>
<td><img src="docs/images/admin-reversements-commercants.png" alt="Reversements commerçants"/><br/><sub><b>Reversements commerçants</b> : envoyés automatiquement ; l'équipe ne voit que les exceptions (refus de l'opérateur, plafond), avec le motif et la relance en un clic.</sub></td>
<td><img src="docs/images/admin-services-lignes.png" alt="Lignes à places"/><br/><sub><b>Lignes à places</b> : cars Bamako–Ségou, Sikasso, Mopti, Kayes et sotramas, avec prix de la place et tarif des colis par car.</sub></td>
</tr>
<tr>
<td><img src="docs/images/admin-services-fret.png" alt="Bourse de fret"/><br/><sub><b>Bourse de fret</b> : charges ouvertes, en route ou livrées, avec le transporteur retenu et le prix convenu.</sub></td>
<td><img src="docs/images/admin-services-quartiers.png" alt="Quartiers et repères"/><br/><sub><b>Quartiers et repères</b> : ils servent aux commandes USSD et SMS (synonymes tolérés : « ACI », « dabanani »).</sub></td>
</tr>
<tr>
<td><img src="docs/images/admin-services-scolaire.png" alt="Transport scolaire"/><br/><sub><b>Transport scolaire</b> : abonnements payés par mobile money ; les parents sont prévenus à chaque montée et arrivée.</sub></td>
<td><img src="docs/images/admin-services-location-vente.png" alt="Location-vente"/><br/><sub><b>Location-vente</b> : moto ou tricycle payé jour après jour sur le portefeuille du chauffeur.</sub></td>
</tr>
<tr>
<td><img src="docs/images/admin-services-partage-benefices.png" alt="Partage des bénéfices"/><br/><sub><b>Partage des bénéfices</b> : aperçu par score (courses × qualité) avant de distribuer aux chauffeurs associés.</sub></td>
<td><img src="docs/images/admin-services-recompenses.png" alt="Récompenses"/><br/><sub><b>Récompenses</b> : crédit et internet envoyés automatiquement ; ici, la seule demande refusée par le fournisseur.</sub></td>
</tr>
<tr>
<td><img src="docs/images/admin-chauffeurs.png" alt="Chauffeurs"/><br/><sub><b>Chauffeurs</b> : dossiers, validation, véhicules, notes, portefeuille.</sub></td>
<td><img src="docs/images/admin-confiance-conformite.png" alt="Confiance et conformité"/><br/><sub><b>Confiance &amp; conformité</b> : permis vérifiés, selfies, contestations, export pour les autorités.</sub></td>
</tr>
<tr>
<td><img src="docs/images/admin-tarifs.png" alt="Villes et tarifs"/><br/><sub><b>Villes &amp; tarifs</b> : prise en charge, prix au km et à la minute, majorations horaires, camions et déménagement.</sub></td>
<td><img src="docs/images/admin-marques-white-label.png" alt="Marques"/><br/><sub><b>Marques (white label)</b> : pays, devise, couleurs, support et options (dont les services de proximité).</sub></td>
</tr>
<tr>
<td><img src="docs/images/admin-paiements.png" alt="Paiements"/><br/><sub><b>Paiements</b> : moyen et fournisseur, bascule sur le secours, référence déclarée, statut ; rapprochement automatique.</sub></td>
<td><img src="docs/images/admin-croissance.png" alt="Croissance"/><br/><sub><b>Croissance</b> : parrainage, objectifs chauffeurs, forfaits sans commission.</sub></td>
</tr>
<tr>
<td><img src="docs/images/admin-tableau-de-bord-clair.png" alt="Thème clair"/><br/><sub><b>Thème clair</b> : un clic pour basculer, contrastes vérifiés.</sub></td>
<td><img src="docs/images/admin-connexion.png" alt="Connexion"/><br/><sub><b>Connexion</b> : double authentification (TOTP) pour l'équipe, verrouillage après 5 échecs.</sub></td>
</tr>
<tr>
<td><img src="docs/images/console-equipe.jpg" alt="Équipe"/><br/><sub><b>Équipe</b> : chaque membre avec son rôle (intégré ou personnalisé), sa double authentification, et les actions permises : modifier, bloquer, nouveau mot de passe.</sub></td>
<td><img src="docs/images/console-roles-permissions.jpg" alt="Rôles et permissions"/><br/><sub><b>Rôles et permissions</b> : 42 permissions par groupe (lecture, modification, sensible) ; personne ne donne une permission qu'il n'a pas.</sub></td>
</tr>
</table>

### 🎨 Identité visuelle

<p align="center"><img src="docs/images/identite-visuelle.png" alt="Identité visuelle" width="100%"/></p>

Logos vectoriels, icônes des stores, favicons et image de partage dans [`brand/`](brand/).

## 🧱 Architecture

```mermaid
flowchart LR
  P[📱 App passager<br/>Flutter] -- HTTPS + WebSocket --> API
  D[🏍️ App chauffeur<br/>Flutter] -- HTTPS + WebSocket --> API
  B[🖥️ Back-office<br/>React] -- HTTPS --> API
  T[🔗 Suivi partagé · commande WhatsApp<br/>pages web] --> API
  U[📟 Téléphone simple<br/>USSD · SMS] -- passerelle opérateur --> API
  subgraph Serveur["Serveur (Docker + Caddy HTTPS)"]
    API[API NestJS<br/>attribution · tarifs · paiements · sécurité<br/>services de proximité · planificateur]
    API --> PG[(PostgreSQL)]
    API --> R[(Redis<br/>positions GEO · verrous · temps réel)]
  end
  API -- webhooks signés par marque --> MM[💳 Mobile money et carte<br/>Orange · Moov · Wave · Sama<br/>CinetPay · Moneroo · FedaPay · PayDunya]
  API --> AT[📶 Recharges crédit / data]
  API --> SMS[✉️ SMS / appels masqués]
  API --> FCM[🔔 Notifications push]
```

```
taago/
├── backend/   API NestJS + PostgreSQL + Redis + temps réel Socket.IO
├── admin/     Back-office React (tableau de bord, carte en direct, chauffeurs, tarifs, marques…)
├── mobile/    Apps Flutter : packages/taago_core (partagé), apps/passenger, apps/driver
├── brand/     Logos, icônes, favicons, images de partage
├── docs/      Captures d'écran (régénérées sur les données de démonstration)
├── deploy/    Production : install.sh (tout-en-un), compose, Caddy, scripts (déploiement, retour arrière, sauvegardes)
├── .github/   CI, déploiement continu, surveillance, apps Android et iOS (TestFlight), Dependabot
├── Makefile   Raccourcis (make aide)
```

> 🌍 **Marque sœur** : [Sondaa](https://github.com/optimiumnexusllc/Sondaa), la même plateforme adaptée au Niger.

## Fonctionnalités

| | |
|---|---|
| **Passager** | Connexion par SMS (OTP), choix du départ et de la destination sur la carte, devis par catégorie (moto, éco, confort, tricycle), code promo, paiement en espèces ou mobile money, suivi du chauffeur en direct, code de démarrage à 4 chiffres, partage du trajet, bouton SOS, notation, historique |
| **Chauffeur** | Inscription avec photos des documents, validation par l'équipe, passage en ligne ou hors ligne, offres de course avec compte à rebours, navigation, encaissement, portefeuille (commissions, recharge, retrait mobile money), revenus |
| **Attribution** | Offre au chauffeur libre le plus proche (index géographique Redis), expiration après 15 s puis passage au suivant, élargissement du rayon, verrou anti double attribution |
| **Tarifs** | Par ville et par catégorie (prise en charge, km, minute, minimum, frais), majorations par jour et par heure, arrondi, prix final recalculé sur le trajet réel et plafonné à +25 % du devis |
| **Argent** | Commission configurable par marque. Course en espèces : la commission est débitée du chauffeur. Course payée en ligne : la part du chauffeur lui est créditée. Part reversée aux parcs (flottes). Solde minimum avant blocage |
| **Paiements** | Espèces, Orange Money, Moov Money, Wave, Sama Money, Coris Money, Wizall Money, carte (et Airtel Money, Zamani Cash, MTN MoMo pour d'autres pays). En direct : Orange Money Web Pay, Wave Checkout, Airtel Money. Agrégateurs : CinetPay, Moneroo, FedaPay, PayDunya, iPayMoney. Sans API : code marchand validé par l'équipe. Secours automatique, montants min./max., identifiants chiffrés par marque, webhooks signés puis revérifiés, protégés contre les doublons. **Envois automatiques** (reversements, retraits, récompenses) avec plafonds et rapprochement |
| **Moyens de paiement** (back-office) | Moyens proposés et leur ordre, fournisseur principal et de secours, connexions en mode test ou production avec bouton « Tester », URL de notification à copier, santé des encaissements, paiements par code marchand à vérifier |
| **Services de proximité** | USSD et SMS, liens de vente WhatsApp, gaz et eau, points relais, transport scolaire, offres de saison, convois, cars et sotramas, colis par car, bourse de fret avec suivi hors réseau, tontine, location-vente, partage des bénéfices (voir la [version 9](#version-9--services-de-proximité)) |
| **White label** | Chaque marque a son pays, sa devise, son indicatif, son fuseau, ses langues, ses couleurs, son logo, ses moyens de paiement, sa commission et son support. Les apps lisent leur configuration au démarrage |
| **Back-office** | Tableau de bord en temps réel, carte en direct, courses, chauffeurs (documents, validation, solde), passagers, paiements, reversements commerçants, services de proximité, tarifs, promos, SOS, marques avec aperçu de l'app, équipe, rôles personnalisés et matrice des permissions, journal d'audit |
| **Sécurité** | JWT avec renouvellement, limite de requêtes sur les OTP, rôles intégrés (superadmin, admin, support, gestionnaire de parc) et rôles personnalisés par marque avec 42 permissions vérifiées sur chaque route du back-office, sans escalade possible, documents privés servis par liens signés et expirants, journal d'audit |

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

## Version 8 : colis, déménagement, fret

| | |
|---|---|
| **Quatre services** | Course, colis, déménagement, fret : chaque catégorie de véhicule déclare les services qu'elle assure, l'app ne propose que les véhicules adaptés |
| **Flotte utilitaire** | Camionnette 12 m³ / 1,2 t, camion de déménagement 20 m³ / 3,5 t, porteur 10 t, semi-remorque 30 t (tarifs et capacités réglables dans *Villes & tarifs*) |
| **Prix transparent** | Trajet + déménageurs (par personne) + étages sans ascenseur + assurance facultative en % de la valeur déclarée ; détail affiché avant de commander, conservé au prix final |
| **Capacité** | Un véhicule trop petit (poids, volume, déménageurs) n'est pas proposé ; la raison est expliquée ; chargement hors flotte refusé clairement |
| **Preuves** | Photo du chargement obligatoire avant le départ et à la livraison (chiffrées, liens signés), code de livraison remis par le client ou son contact à l'arrivée |
| **Permis poids lourd** | Un chauffeur ne peut être validé sur un camion sans la catégorie exigée (C, CE) |
| **Réservation longue** | Déménagements et fret réservables jusqu'à 30 jours à l'avance ; prix négociable pour les gros transports |
| **Options de marque** | Déménagement et fret activables séparément pour chaque marque et chaque pays |

## Paiement à la livraison (contre-remboursement)

C'est le premier besoin des boutiques en ligne et des vendeurs sur WhatsApp et Facebook à Bamako : le client paie le colis à la livraison.

**Le destinataire choisit** : par mobile money avec le lien signé reçu par SMS, ou en espèces au livreur.

```
Destinataire ── ouvre le lien (page légère, 3G), choisit Orange Money, Moov, Wave… ──▶ valide sur son téléphone
TaaGo ── paiement confirmé ──▶ argent en séquestre ; livreur prévenu « colis payé » (il n'encaisse rien)
Livreur ── saisit le code du destinataire ──▶ remise ; solde commerçant +24 750 (frais 1 %, min. 100)
```

Une demande à la fois (pas de double paiement), 5 par heure et par colis ; le livreur peut renvoyer le lien (une fois par minute, 5 fois au plus). Livraison annulée après paiement, ou paiement arrivé après l'annulation : rien n'est versé au commerçant, le remboursement du destinataire est signalé à l'équipe.

Paiement en espèces au livreur :

```
Boutique ── commande le colis + « 25 000 à encaisser » ──▶ TaaGo ── SMS au destinataire (montant + code)
Livreur ── encaisse 25 000 en espèces, saisit le code ──▶ portefeuille livreur −25 000 (argent détenu pour la boutique)
Boutique ── solde commerçant +24 750 (frais 1 %, min. 100) ──▶ demande de reversement Orange Money / Moov / Wave
Envoi ── automatique vers le mobile money du commerçant (l'équipe ne traite que les exceptions)
```

| | |
|---|---|
| **Côté boutique** | Montant à encaisser saisi avec le destinataire ; écran *Paiement à la livraison* : solde, mouvements, reversements vers son mobile money |
| **Côté livreur** | Montant affiché dans l'offre **avant** d'accepter ; à la remise, l'app demande de confirmer l'encaissement avant le code du destinataire |
| **Comptabilité** | Écritures dans une seule transaction, encaissement impossible à rejouer, frais séparés au journal, montant retenu dès la demande de reversement (pas de double demande) |
| **Back-office** | Page *Reversements commerçants* : les envois partent seuls ; l'équipe ne voit que les exceptions (refus de l'opérateur, plafond) et relance l'envoi, paie à la main avec la référence, ou refuse (montant restitué) |
| **Réglages** | Option activable par marque ; frais (%) et minimum par colis réglés par le super-admin |

> L'argent encaissé est retenu sur le portefeuille du livreur : il le reverse en rechargeant son portefeuille par mobile money, comme pour les commissions des courses en espèces. Un livreur dont le solde passe sous le seuil autorisé ne reçoit plus de courses avant d'avoir reversé.

## Paiement mobile money en ligne

Le client paie dans l'application, sur la page de suivi ou depuis un lien WhatsApp avec le moyen qu'il utilise déjà. Tout se règle dans **Back-office > Moyens de paiement**, marque par marque, sans toucher au serveur.

**Au Mali (TaaGo)**

| Moyen | En direct chez l'opérateur | Par un agrégateur | Sans API |
|---|---|---|---|
| Orange Money | Orange Money Web Pay | CinetPay, Moneroo, FedaPay, PayDunya | code marchand |
| Moov Money | | CinetPay, Moneroo, PayDunya | code marchand |
| Wave | Wave Checkout (encaissement et envois) | CinetPay, PayDunya | code marchand |
| Sama Money | | | code marchand |
| Carte bancaire | | CinetPay, Moneroo, FedaPay, PayDunya | |

Au Niger, [Sondaa](https://github.com/optimiumnexusllc/Sondaa) propose Airtel Money en direct, Moov Money (Flooz), Zamani Cash et la carte via iPayMoney, Moneroo ou FedaPay. Le même code sert les deux pays : la liste des fournisseurs s'adapte au pays de la marque.

| | Comment ça marche |
|---|---|
| **Connexions** | Un fournisseur par carte : identifiants, mode **test** (bac à sable) ou **production**, bouton **Tester la connexion** (appel authentifié, résultat mémorisé). Les valeurs secrètes sont chiffrées en base (AES-256-GCM) et ne sont plus jamais affichées : seuls leurs 4 derniers caractères le sont. Chaque modification est journalisée, sans les valeurs |
| **Moyens proposés** | Pour chaque moyen : libellé, fournisseur principal, **fournisseur de secours**, montants minimum et maximum, ordre d'affichage dans les apps. Une couverture non annoncée par le fournisseur déclenche un avertissement |
| **Secours automatique** | Si le fournisseur principal est injoignable ou refuse de créer le paiement, le secours prend le relais dans la même seconde. Le paiement garde la trace de la bascule |
| **Notifications** | Une URL par marque et par fournisseur (`/payments/webhook/<fournisseur>/t/<marque>`). La signature est vérifiée avec les identifiants de la marque (HMAC Wave et Moneroo, empreinte PayDunya, jeton Orange, secret iPayMoney), puis le statut et le montant sont **revérifiés auprès du fournisseur** avant tout crédit |
| **Code marchand** | Pour un opérateur sans API (Sama Money) ou en attendant un contrat : le client paie le numéro marchand par USSD, puis saisit la référence du SMS sur une page légère. Le paiement passe « à vérifier », l'équipe valide après contrôle du relevé. Une référence ne sert qu'une fois |
| **Santé** | Par fournisseur et par moyen : taux de réussite, refus, abandons, délai médian de confirmation, dernier succès, motifs de refus, paiements sauvés par le secours |
| **Compatibilité** | Sans connexion dans le back-office, les clés du fichier `.env` continuent de servir. Le bilan de mise en service vérifie chaque moyen actif : connexion en production, dernier test réussi |

<p align="center"><img src="docs/images/paiement-code-marchand.png" alt="Paiement par code marchand" width="300"/><br/><sub>Paiement par code marchand : numéro, consignes et référence du SMS, sur une page qui tient en 3G.</sub></p>

> **À faire de votre côté** : ouvrir les comptes marchands (Orange Money, Wave, un agrégateur), saisir leurs clés en mode test, faire un paiement réel de 100 F, puis passer en production. Les champs d'API suivent la documentation publique de chaque fournisseur ; votre contrat peut les faire varier, d'où le test systématique.

## Version 9 : services de proximité

Les grandes plateformes s'arrêtent au smartphone et à la ville. La version 9 va là où elles ne vont pas : les téléphones sans Internet, le commerce sur WhatsApp, les cars et les sotramas, les camions sur les corridors, la vie de famille, et les chauffeurs eux-mêmes.

### Pour tous, même sans smartphone

| | |
|---|---|
| **USSD** | Menu `CON` / `END` au format Africa's Talking (repris par la plupart des passerelles) : moto, colis, suivi, annulation, choix de la langue. Les quartiers sont proposés par pages de 8. Le prix estimé et le code de démarrage s'affichent, puis tout arrive par SMS |
| **SMS** | `MOTO Badalabougou > Hamdallaye`, `TAXI … > …`, `COLIS … > … 76123456`, `STATUT`, `ANNULER`. Recherche tolérante (accents, synonymes : « ACI », « dabanani ») |
| **Repères** | Le livreur reçoit le repère écrit (« derrière la mosquée, portail vert ») et un message vocal chiffré |
| **Adresse mémorisée** | Le destinataire peut, **s'il le veut**, mémoriser son lieu depuis sa page de suivi. Un expéditeur qui lui a déjà livré un colis peut ensuite y envoyer le livreur **sans jamais voir les coordonnées**. Un inconnu qui connaît seulement le numéro ne voit rien. L'adresse s'efface en un geste |
| **Points relais** | Boutiques de quartier qui reçoivent les colis. Le destinataire retire le sien avec un code reçu par SMS, et la boutique est rémunérée à chaque remise |

### Commerce

| | |
|---|---|
| **Lien de vente WhatsApp** | Le commerçant crée un article (prix, stock, livraison) et partage le lien. La page de commande est légère et fonctionne en 3G, avec aperçu WhatsApp. Le client indique son quartier ou sa position. Une course avec paiement à la livraison part au moment choisi par le commerçant, ou aussitôt |
| **Avance de trésorerie** | Jusqu'à 50 % des paiements à la livraison en route, pour les commerçants qui ont déjà 5 encaissements. Frais de 2 % ; l'avance se rembourse seule sur les encaissements suivants |
| **Gaz et eau** | Catalogue de dépôt (bonbonnes avec échange de bouteille, packs et bidons d'eau). Le livreur encaisse la marchandise **pour le dépôt**, jamais pour l'acheteur |

### Restauration et vitrine des commerces

Deux tuiles de l'accueil, **Repas** et **Boutiques**, ouvrent la vitrine : les commerces ouverts et les plus proches d'abord, recherche par plat (« brochettes », « riz gras »), filtre par spécialité. Le client compose son panier, options comprises, et commande ; il ne paie rien tant que le commerce n'a pas accepté.

```
Client ── panier (2 × riz gras, grand, viande + œuf ; 1 bissap) ──▶ TaaGo recalcule les prix du menu : 5 900
Restaurant ── notification, vibration et SMS « nouvelle commande #4821 » ──▶ Accepter (prête dans 30 min) ou Refuser (motif)
TaaGo ── 22 min plus tard (30 − 8 min de trajet du livreur) ──▶ course de livraison au nom du client, 5 900 à encaisser
Livreur ── donne le code de retrait au comptoir, remet la commande contre le code du client ──▶ restaurant crédité (frais déduits)
```

| | |
|---|---|
| **Côté client** | Vitrine avec distance, temps de préparation et « ouvre à 18:00 » ; options obligatoires et suppléments ; total affiché avant de commander ; *Mes commandes* (aussi dans Mon compte) : en attente, en préparation, livraison retardée, en livraison avec suivi, livrée ; annulation libre tant que le commerce n'a pas accepté |
| **Côté commerce** | *Mon compte > Mon commerce* : commandes à accepter en 8 minutes, temps de préparation choisi à chaque commande, « C'est prêt », relance d'une livraison sans livreur, **code de retrait** à donner au livreur, « Fermé maintenant » ; menu (prix, options, stock, épuisé), horaires (plages de nuit acceptées) et commande minimum |
| **Argent** | Prix toujours recalculés depuis le menu ; marchandise payée à la livraison (espèces au livreur ou mobile money, séquestre jusqu'à la remise) ; course réglée par le client avec son moyen habituel ; commande refusée, expirée ou annulée : rien à payer, stock remis |
| **Équité** | Le client n'est pas au comptoir : ni « passager absent », ni attente payante sur ces courses, le retard d'un commerce n'est jamais payé par le client |
| **Données personnelles** | Le commerce voit le prénom, le quartier saisi et la consigne, jamais le numéro ni la position exacte du client |
| **Robustesse** | Une seule course par commande (réservation en base avant la création de la course), course perdue relancée, acceptation unique sous concurrence, stock jamais négatif, 3 commandes en cours et 10 commandes par minute au plus par client |
| **Arrivée des commerces** | Candidature « Restaurant » ou « Boutique » (emplacement obligatoire) : fiche en brouillon à la validation, menu ajouté par le commerce, activation par l'équipe ; ou création dans la console (*Restaurants & boutiques*) ; options *Restauration* et *Vitrine des boutiques* par marque |

### Famille, saisons, événements

| | |
|---|---|
| **Transport scolaire** | Lignes maison → école, abonnement mensuel payé par mobile money. Chaque montée et arrivée est notifiée aux deux parents (notification et SMS), sans doublon. Le chauffeur de la ligne est rémunéré à chaque paiement |
| **Offres de saison** | Exemple : moutons de Tabaski, avec un prix par mouton ajouté au trajet sur la période de l'offre. Le prix unitaire est **toujours fixé par le serveur** |
| **Convois** | Mariage, baptême, funérailles, délégation : de 2 à 30 véhicules réservés ensemble, avec une remise de groupe (5 % dès 3, 10 % dès 6). Tout ou rien : si un véhicule ne peut être réservé, rien n'est retenu. Une annulation libère tout le convoi |

### Lignes à places

| | |
|---|---|
| **Cars interurbains** | Départs programmés par la compagnie et sièges numérotés, sans surréservation possible. Billet à code envoyé par SMS, contrôlé une seule fois à la montée. Paiement en espèces ou par mobile money |
| **Sotrama / taxi collectif** | Le chauffeur annonce son départ (« 4 places dans 10 min »), les passagers réservent leur place |
| **Colis par car** | Tarif au poids et suivi public : enregistré → déposé → chargé → arrivé → retiré. Le code de retrait est envoyé au destinataire à l'arrivée et n'est jamais montré à l'expéditeur |

### Fret longue distance

| | |
|---|---|
| **Bourse** | L'expéditeur publie une charge ; les transporteurs font une offre, il choisit. Une commission de 5 % est prélevée à la livraison |
| **Retour à vide** | Le camionneur annonce son trajet retour, et les charges compatibles (villes, date ±3 jours, charge utile) lui sont présentées en premier |
| **Hors réseau** | Le téléphone garde les positions sans réseau et les envoie dès qu'il le retrouve, par lots de 500. Les doublons sont écartés et les heures futures refusées. Le suivi montre les **trous de suivi** et les **points de passage** (frontières, péages, incidents), sur un lien public à partager avec le destinataire |
| **Corridors et documents** | Frontières, documents exigés, zones sans réseau connues. Lettre de voiture, facture, déclaration en douane : joints, chiffrés, servis par liens signés |

### Chauffeurs associés et fidélité

| | |
|---|---|
| **Tontine** | Créée entre chauffeurs. L'ordre de passage est tiré au sort par un générateur cryptographique, puis la cotisation est prélevée sur le portefeuille et la cagnotte versée à tour de rôle |
| **Location-vente** | Échéance journalière prélevée une seule fois par jour, jamais le jour de repos. Au-delà du délai de grâce, le véhicule est immobilisé (plus de courses) jusqu'à la recharge |
| **Partage des bénéfices** | Aperçu calculé par score (courses × qualité), puis distribution définitive sur les portefeuilles |
| **Récompenses clients** | Des points pour chaque course, échangés contre du crédit téléphonique ou de l'internet. En cas de refus, les points sont restitués |

### Au Mali (TaaGo)

- **Lignes** : Bamako–Ségou, Bamako–Sikasso, Bamako–Mopti, Bamako–Kayes, et les sotramas Banconi–Grand marché et Kalaban Coura–Grand marché.
- **Corridors** : Dakar–Bamako (Kidira / Diboli), Abidjan–Bamako (Pogo / Zégoua), Conakry–Bamako (Kourémalé), Bamako–Gao.
- **Divers** : 14 quartiers et repères de Bamako, Orange Money en direct, récompenses Orange et Moov.

### Mise en service

L'installateur génère le secret de la passerelle USSD/SMS et termine par un **bilan de mise en service** (`scripts/mise-en-service.sh`, ou `make mise-en-service`). Il vérifie :
- DNS, HTTPS et mode production ;
- SMS, moyens de paiement réellement configurés et clés de chiffrement ;
- quartiers, code USSD, données d'exemple à personnaliser ;
- sauvegardes et espace disque.

Il donne aussi les adresses à déclarer chez l'opérateur USSD, et sépare les points **bloquants** des points **conseillés**. Pendant une mise à jour, Caddy retient les requêtes jusqu'à 30 secondes au lieu de renvoyer une erreur.

### Envois automatiques

Plus rien n'attend l'équipe dans le cas normal : l'argent et les récompenses partent seuls, et l'équipe n'intervient que sur les exceptions.

| | |
|---|---|
| **Reversements commerçants** | Envoi immédiat vers le mobile money du commerçant. Chaque moyen a son canal : Wave et Airtel Money par leur propre API ; Orange Money, Moov Money et les autres par l'API Transfert de CinetPay. Une référence de l'opérateur est enregistrée et le commerçant est prévenu par notification et par SMS |
| **Avances** | Créditées instantanément sur le solde ; le commerçant les reçoit ensuite par l'envoi automatique |
| **Retraits chauffeurs** | Même canal d'envoi, avec repli sur CinetPay Transfert si l'opérateur n'a pas d'API d'envoi |
| **Récompenses** | Crédit téléphonique et forfaits internet envoyés par Reloadly (opérateur détecté depuis le numéro, montant en francs CFA) |
| **Garde-fous** | Plafonds par envoi et par commerçant et par jour (`AUTO_PAYOUT_MAX`, `AUTO_PAYOUT_DAILY_MAX`). Chaque demande est réservée avant l'envoi, donc jamais payée deux fois. Une réponse incertaine (coupure réseau) laisse l'envoi « en cours » : il ne peut être ni refusé ni renvoyé tant que l'opérateur n'a pas confirmé |
| **Rapprochement** | Chaque minute, les envois « en cours » sont vérifiés auprès de l'opérateur, puis confirmés ou renvoyés à l'équipe avec le motif. Au-delà de 24 h sans réponse, un signalement est ajouté |
| **Exceptions** | Refus de l'opérateur ou dépassement de plafond : la demande arrive au back-office avec son motif. L'équipe **relance l'envoi automatique** en un clic (y compris au-delà du plafond, sur sa décision), paie à la main avec la référence, ou refuse (montant ou points restitués) |

### Suivi des camions en arrière-plan

| | |
|---|---|
| **Application fermée, écran éteint** | Dès le démarrage d'un transport, un service Android de premier plan (notification « Transport en cours ») relève une position par minute. Sur iOS, le mode « localisation en arrière-plan » fait de même |
| **Sans réseau** | Positions mises de côté sur le téléphone (jusqu'à environ 3 jours), envoyées dès le retour du réseau, par lots |
| **Reprise automatique** | Le suivi reprend seul à l'ouverture de l'application et s'arrête à la livraison |
| **Silence surveillé** | Sans position depuis 2 h : le chauffeur est relancé et le suivi redémarre. Depuis 6 h : l'expéditeur est prévenu par notification et SMS, en citant les zones sans réseau connues du corridor. Une alerte par épisode de silence |

> **Limites connues :**
> - **Langues locales** : les menus en bambara sont une première version, à faire relire par un locuteur avant le lancement.
> - **Comptes opérateurs** : les envois automatiques demandent vos comptes (code secret Airtel pour les versements, mot de passe Transfert CinetPay, compte Reloadly). Sans eux, la plateforme bascule seule sur la file manuelle, et le bilan de mise en service le signale.
> - **CinetPay** : certains comptes exigent une validation des transferts par e-mail, à faire désactiver par CinetPay.
> - **Message vocal** : l'enregistrement du repère depuis l'application arrive dans une prochaine version (il s'envoie déjà par l'API).

## Applications mobiles : client et chauffeur

Charte **claire** : fonds blancs et gris très clairs, texte foncé, couleurs de la marque en accent, carte en couleurs (CARTO Voyager) lisible en plein soleil ; l'écran de démarrage reste foncé. Comme chez Yango, il y a **deux applications** : l'app client, légère, pour commander ; l'app chauffeur, avec le GPS en continu, pour travailler. **Un même numéro sert dans les deux** : un chauffeur peut commander comme client (jamais sa propre course), chaque app garde son rôle et ses notifications.

| Accueil client | Mon compte | Travaillez comme chauffeur | Bandeau chauffeur |
|---|---|---|---|
| ![Accueil client](docs/images/app-client-accueil.jpg) | ![Mon compte](docs/images/app-client-mon-compte.jpg) | ![Travaillez comme chauffeur](docs/images/app-client-travaillez-comme-chauffeur.jpg) | ![Bandeau chauffeur](docs/images/app-chauffeur-bandeau.jpg) |

| Repas livrés | Options d'un plat |
|---|---|
| ![Vitrine des restaurants](docs/images/app-client-vitrine-restaurants.jpg) | ![Options d'un plat](docs/images/app-client-plat-options.jpg) |

- **Accueil client** : tuiles de services (Course « à partir de N min », Livraison, **Repas**, **Boutiques**, Déménagement, Fret, Plus), grande barre « Où allons-nous ? », favoris et destinations fréquentes ; voitures libres autour sur la carte.
- **Repas livrés** : restaurants ouverts et proches d'abord, temps de préparation, « ouvre à 18:00 » ; **options d'un plat** : taille obligatoire (premier choix coché), suppléments, quantité, prix mis à jour.
- **Mon compte** : historique, assistance, services, profil, réductions, **Mes commandes**, **Mon commerce**, paiement à la livraison, **Travaillez comme chauffeur**, Devenir partenaire, sécurité, et la **fiabilité du client** (« Top ! Peu d'annulations ») : au-delà de 25 % d'annulations après l'acceptation d'un chauffeur, la recherche démarre 8 secondes plus tard.
- **Travaillez comme chauffeur** : les étapes et les conditions, puis l'app chauffeur s'ouvre (lien `<marque>-driver://open`) ou se télécharge (lien réglé dans la console, « Marques »).
- **App chauffeur** : bandeau priorité, gains et courses du jour ; « Ma priorité » détaille les points.

Les captures sont produites par la CI (`flutter test --update-goldens test_captures`, tests de widgets avec les vraies polices).

## Recherche de chauffeurs et parcours de course

Quand une course est commandée, la plateforme cherche les chauffeurs **en ligne, libres et de la bonne catégorie** autour du point de départ, à partir des positions GPS que leur application envoie en continu (index géographique Redis), dans un rayon de 5 km puis 10 km. Elle les classe comme le font les grands services de VTC :

- **Qui arrivera le plus vite** : temps estimé pour rejoindre le client (détour de la route compris), pénalité pour un véhicule qui roule dans l'autre sens.
- **Priorité du chauffeur** : points gagnés avec la note des passagers, le taux de courses acceptées et l'ancienneté, perdus avec les désistements. Un point vaut 15 secondes d'avance ; le chauffeur voit le détail dans « Ma priorité ».
- **Commandes en chaîne** : un chauffeur qui dépose son client à moins de 1,5 km reçoit une course qui démarre à moins de 2 km de là. Elle s'active à la fin de la course en cours. L'acceptation et la fin de course sont atomiques (scripts Redis).
- L'offre va à un chauffeur à la fois (15 s pour accepter), puis au suivant ; en mode « prix proposé », aux 15 meilleurs en même temps.

Côté passager et côté chauffeur :

- **Avant de commander** : les voitures libres autour (positions ramenées à une grille de 200 m, aucune si moins de 2) et « voiture à N min » par catégorie (`GET /rides/nearby`, réservé aux passagers, limité).
- **Heure d'arrivée annoncée** à l'acceptation ; si le chauffeur a plus de 3 minutes de retard, l'annulation est gratuite.
- **Attente au départ** : minutes gratuites par catégorie (3 par défaut), puis la minute est facturée (15 au plus) et ajoutée au prix. Elle ne compte que si le chauffeur s'est déclaré arrivé à moins de 500 m du client. Réglable par catégorie et désactivable par marque (`paidWaiting`, `chainOrders`).
- **Destinations proposées** : favoris et lieux où le passager va souvent à cette heure-ci (`GET /me/destinations`).

## Inscriptions, partenaires et webhooks

Les parcours complets (chauffeur, livreur, camionneur, partenaires, clients, console) sont décrits pas à pas dans le document « Workflows TaaGo et Sondaa ».

- **Dossier du chauffeur, du livreur ou du camionneur** : l'app affiche « Mon dossier », une liste de contrôle (`GET /driver/me/checklist`) qui dit ce qui manque et qui doit agir. La console montre l'avancement dans la file de validation. Avec `strictOnboarding` (actif par défaut), la validation est refusée tant qu'une pièce manque. Refus et suspension exigent un motif, envoyé par notification et SMS, comme toute pièce refusée.
- **Permis** : une classe lourde ajoutée après la validation est contrôlée contre la catégorie du permis ; un permis refusé met le chauffeur hors ligne ; un permis expiré ne peut pas être déclaré vérifié.
- **Candidatures partenaires** : point relais, parc, vendeur, opérateur de ligne, transport scolaire, transporteur, commerçant et vendeur de véhicules candidatent depuis l'app (« Devenir partenaire »). L'équipe décide dans « Candidatures partenaires ». À la validation, la plateforme crée ce qui peut l'être : point relais, parc (aussi pour une société de transport), ligne de car et produit du catalogue en brouillon inactif à vérifier. Chaque décision est journalisée.
- **Gestionnaire de parc** : un espace « Mon parc » (chauffeurs, courses de la semaine, note, solde) et des reversements plafonnés au solde. La part d'un parc reste entre 0 et 50 %.
- **Code d'invitation des parcs** : chaque parc a un code de 6 caractères (sans 0/O ni 1/I), envoyé par SMS au gérant quand il est accepté. Le chauffeur le saisit dans l'app (« Mon parc ») et se rattache seul : un parc à la fois, 5 essais par heure. Le gérant ou l'équipe renouvelle le code ; le gérant peut retirer un chauffeur.
- **Prospects partenaires** : la console garde la liste des entreprises à démarcher (parcs, gares, boutiques, vendeurs de véhicules). Import d'un tableur (500 lignes, numéros du pays seulement, doublons ignorés, lignes refusées expliquées), étapes à contacter → contacté → visité → inscrit → actif, invitation SMS vers « Devenir partenaire » (une par jour et par entreprise, plafond par marque), réponse STOP respectée. La candidature déposée avec le même numéro est rattachée toute seule.
- **Vendeurs de véhicules et location-vente** : un vendeur accepté publie ses offres (prix, apport, échéance par jour, stock) ; les chauffeurs les voient dans « Acheter un véhicule » et envoient une demande ; l'équipe crée le contrat de location-vente aux montants de l'offre, stock décompté, une seule fois par demande. Le vendeur voit le prénom du chauffeur, jamais son numéro.
- **Webhooks sortants** (`PUT /me/webhook`) : `ride.accepted`, `ride.started`, `ride.completed`, `ride.cancelled`, `cod.paid`, `sale_order.created`. Chaque envoi est signé (`X-Signature: t=…,v1=HMAC-SHA256(t.corps)`), va seulement vers une adresse https publique (vérifiée à la connexion), est retenté deux fois puis mis en pause après 20 échecs.
- **Codes de retrait et de livraison** (relais, colis de car, fret) : bloqués après 5 erreurs en une heure, essais comptés avant la comparaison.

## Historique des versions

<details open>
<summary><b>Restauration et vitrine des commerces (décembre 2026)</b></summary>

| Domaine | Changement |
|---|---|
| App client | Tuiles **Repas** et **Boutiques** ; vitrine, menu par rubriques, options, panier, *Mes commandes* avec suivi |
| Commerce | *Mon compte > Mon commerce* : acceptation avec temps de préparation, refus motivé, « C'est prêt », code de retrait, fermeture, menu, horaires |
| Livraison | Course lancée 8 minutes avant la fin de la préparation, au nom du client ; marchandise payée à la livraison et créditée au commerce ; course perdue relancée par le commerce |
| Partenaires et console | Candidatures « Restaurant » et « Boutique » ; page *Restaurants & boutiques* ; options par marque |
| Sécurité | Prix recalculés, une seule course par commande, pas de « passager absent » ni d'attente payante sur les courses de commerce, limites par client, numéro du client jamais montré au commerce |
| Tests | 731 vérifications de bout en bout (+45 : `e2e-rbac.js`, +3 : comptes d'examen, +38 : `e2e-acces.js`), 64 tests unitaires |

</details>

<details>
<summary><b>Mali : 125 cm³, pénuries de carburant, colis payé par le destinataire (décembre 2026)</b></summary>

| Domaine | Changement |
|---|---|
| Réglementation | Cylindrée déclarée par le chauffeur ; hors agglomération, une course à moto ne part que vers une moto de moins de 125 cm³ (arrêté du 3 juin 2026) ; devis avec avertissement |
| Carburant | Stations signalées par les chauffeurs (essence, gasoil ; disponible, longue file, vide), visibles 3 heures dans un rayon de 15 km ; supplément carburant de 0 à 30 % réglé dans le back-office, affiché à part |
| Paiements | Coris Money et Wizall Money (code marchand) ; relance du paiement d'une course, avec un autre portefeuille si besoin ; une demande annulée chez nous mais validée ensuite chez l'opérateur, ou un second paiement d'une course déjà réglée, passe « à vérifier » pour remboursement ; la bascule en espèces n'annule plus les paiements d'autres usages |
| Colis | Paiement par le destinataire, par lien signé ; séquestre jusqu'à la remise ; rien versé si annulé |
| Sans smartphone | SMS avec le portefeuille en dernier mot (`ORANGE`, `MOOV`, `WAVE`, `SAMA`, `CORIS`, `WIZALL`) ; « Payer avec » à l'USSD quand une marque n'accepte pas les espèces |
| Connexion | Code par WhatsApp (API WhatsApp Cloud) quand l'app le demande, repli SMS |

</details>

<details>
<summary><b>Quatrième audit : sécurité, argent et apps mobiles (décembre 2026)</b></summary>

Revue complète (sécurité, logique, architecture, interfaces, preuves de test, conformité), puis corrections dans les deux plateformes.

| Domaine | Correction |
|---|---|
| Argent | La tontine ne verse plus que les cotisations réellement prélevées ; retraits, avances, achats de forfaits et cagnottes verrouillés contre les demandes simultanées ; exposition du paiement à la livraison plafonnée par chauffeur |
| Paiements | Un succès d'agrégateur n'est crédité qu'avec le montant complet, sinon il passe « À vérifier » ; un envoi d'argent à la réponse ambiguë reste « en cours » et n'est jamais renvoyé ; adresses d'API limitées aux domaines officiels |
| Marques | Un administrateur ne voit et ne modifie que sa marque ; moyens de paiement et commission réservés au super-administrateur ; crédit manuel plafonné |
| Back-office | Double authentification imposée dès la connexion, journal d'audit de toutes les modifications (secrets masqués), liens piégés neutralisés |
| Comptes | Codes de démarrage et de livraison bloqués après 5 erreurs, limites des codes SMS atomiques, verrouillage de connexion par adresse IP |
| Données personnelles | Notifications sans nom, prénom d'enfant, numéro ni ville ; historiques sans codes ni numéros |
| Production | L'API refuse de démarrer avec un secret faible, le simulateur de paiement actif ou un CORS ouvert ; fichiers téléversés inclus dans la sauvegarde hors serveur |
| Apps mobiles | Jetons de session chiffrés (Keystore, Trousseau), sauvegarde Android et trafic HTTP en clair désactivés, publication refusée sans API en https, premiers tests Flutter |

`npm run test:e2e` : 18 tests unitaires et **378 vérifications** de bout en bout, dont 29 dédiées à l'audit ; 16 tests Flutter en CI.

</details>

<details>
<summary><b>Version 6 : sécurité avancée (troisième audit)</b></summary>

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

</details>

<details>
<summary><b>Version 5 : anti-fraude et terrain (second audit)</b></summary>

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

</details>

<details>
<summary><b>Version 4 : robustesse (premier audit)</b></summary>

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
| Qualité | Pipeline d'intégration continue (`.github/workflows/ci.yml`) : compilation, tests unitaires, 378 vérifications de bout en bout, analyse Flutter |

La suite `e2e-hardening.js` redémarre l'API pour prouver la reprise.

</details>

<details>
<summary><b>Version 3 : identité visuelle et interfaces animées</b></summary>

- **Charte graphique** : `brand/`. Elle contient le logo (symbole, logotype clair et sombre, variante chauffeur, version monochrome), les favicons, les icônes des stores et PWA, l'icône adaptative Android, l'icône de notification, l'écran de démarrage et l'image de partage. Les fichiers sources sont en SVG ; les PNG en sont tous générés.
- **Back-office** : thème Nuit futuriste (thème Jour disponible), fond « aurore » animé, cartes en verre dépoli, indicateurs animés avec mini-courbes, graphique lissé animé, carte de nuit où les véhicules pulsent et glissent, transitions de page, chargements « shimmer », icônes maison.
- **Apps mobiles** : écran de démarrage animé (le T se trace), connexion sur fond animé, boutons en dégradé avec reflet, radar de recherche, marqueurs pulsés, cartes de nuit, panneaux qui glissent et s'enchaînent. Les icônes et l'écran de démarrage natifs se génèrent avec `dart run flutter_launcher_icons` et `dart run flutter_native_splash:create`.
- **Pages publiques** : page de suivi `/t/<code>` (carte de nuit, progression animée, chauffeur et plaque) et page de retour de paiement animée.
- **Démo** : `npm run seed:demo` charge 24 chauffeurs en ligne et 14 jours d’activité, pour les présentations ; `npm run seed:demo -- --clear` retire tout.
- **Démo des services de proximité** : `npm run demo:services`, API lancée avec `OTP_DEV_FIXED_CODE=123456 PAYMENTS_MOCK=true AUTO_PAYOUT_MAX=30000`, **avant** `seed:demo`. Le script crée une boutique WhatsApp et ses commandes, des livraisons payées à la livraison et des reversements dans tous les états, le gaz livré, un colis en point relais, Tabaski et un convoi. Il ajoute le transport scolaire, les cars et les colis par car, la bourse de fret avec un camion suivi hors réseau, une tontine, la location-vente et les récompenses. Ce sont les données des captures du README.
- Ne jamais utiliser ces démos en production : les chauffeurs fictifs captent les vraies demandes.

</details>

<details>
<summary><b>Version 2 : fonctionnalités inspirées des meilleures plateformes</b></summary>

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

</details>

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

### ⚡ Installation tout-en-un

Un serveur Ubuntu neuf → TaaGo en ligne, en **une commande** (sécurisation du serveur, HTTPS, base de données, sauvegardes, données initiales, super-administrateur, préparation du déploiement continu) :

```bash
curl -fsSL https://raw.githubusercontent.com/optimiumnexusllc/TaaGo/main/deploy/install.sh -o install.sh
sudo bash install.sh
```

Serveur partagé avec d'autres SaaS ? L'outil **[vps](https://github.com/optimiumnexusllc/Sondaa/blob/main/hebergement/README.md)** (commun à Sondaa et TaaGo) prépare le serveur, installe TaaGo, fait passer un site existant derrière un Caddy frontal commun et déploie toute autre application Docker Compose, avec contrôles et retour arrière automatiques :

```bash
curl -fsSL https://raw.githubusercontent.com/optimiumnexusllc/Sondaa/main/hebergement/installer.sh | sudo bash
vps preparer --email tech@taago.ml
vps installer taago --api api.taago.ml --admin admin.taago.ml --admin-email admin@taago.ml
```

### 🔁 Livraison continue

Ensuite, tout est automatique : tests → images Docker → analyse de sécurité → test de démarrage → **préproduction** à chaque push sur `main`, **production** à chaque tag `vX.Y.Z` après votre approbation. Un échec déclenche le retour automatique à la version précédente, et la plateforme est surveillée toutes les 15 minutes.

```bash
make release VERSION=v1.0.0               # publie une version (production après approbation)
make retour-arriere SERVER=deploy@IP      # revient à la version précédente en quelques secondes
```

Guide complet : **[DEPLOIEMENT.md](DEPLOIEMENT.md)**.

<details>
<summary>Essai local sur une seule machine, sans la chaîne automatisée</summary>

```bash
cp .env.example .env && cp backend/.env.example backend/.env   # remplir les deux
docker compose up -d --build
docker compose exec api node dist/database/seed.js
```
</details>

Caddy obtient les certificats HTTPS automatiquement pour `API_DOMAIN` et `ADMIN_DOMAIN`.

Pour des itinéraires précis sans coût par requête, installez **OSRM** sur les données OpenStreetMap d'Afrique de l'Ouest (Geofabrik), puis mettez `ROUTING_PROVIDER=osrm`. Sans OSRM, l'estimation à vol d'oiseau × 1,35 fonctionne mais reste moins précise.

## Avant le lancement au Mali : ce qui dépend de vous

Le code est prêt, mais ces éléments ne peuvent pas être fournis par le logiciel :

La plupart relèvent d'un expert dont l'appel à candidatures et le cahier des charges sont prêts : voir [`docs/EXPERTS.md`](docs/EXPERTS.md).

- [ ] **Société et autorisations** : immatriculation, statut d'exploitant de plateforme de transport, conditions imposées aux chauffeurs (permis, assurance, autorisation de transport). À valider avec un avocat local.
- [ ] **Données personnelles** : déclaration auprès de l'APDP (Autorité de Protection des Données à caractère Personnel du Mali). Politique de confidentialité et CGU à publier (URL à saisir dans Marques).
- [ ] **Marque** : recherche d'antériorité et dépôt à l'OAPI, nom de domaine.
- [ ] **Paiements** : comptes marchands Orange Money (Web Pay) et Wave, et un agrégateur pour Moov Money et la carte (CinetPay, Moneroo ou PayDunya). Clés à saisir dans **Back-office > Moyens de paiement > Connexions**, en mode test d'abord. **Vérifiez chaque intégration en bac à sable** : les champs d'API suivent la documentation publique des fournisseurs et peuvent varier selon votre contrat. Sama Money, Coris Money et Wizall Money : numéros marchands pour le paiement par code marchand (puis activer chaque moyen).
- [ ] **Agglomérations** : déclarez dans **Back-office > Villes** chaque chef-lieu desservi (centre et rayon) : hors de ces zones, seules les motos de moins de 125 cm³ reçoivent des courses. Demandez aux chauffeurs moto de renseigner leur cylindrée.
- [ ] **WhatsApp** (facultatif) : compte WhatsApp Business (API Cloud de Meta) et modèle « authentication » approuvé, puis `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID`, `WHATSAPP_TEMPLATE`.
- [ ] **SMS** : compte Orange SMS API (ou Africa's Talking / Twilio) avec un nom d'expéditeur validé.
- [ ] **Notifications push** : projet Firebase et clé de compte de service à déposer en secret Docker (voir `SECURITY.md`).
- [ ] **Serveur** : un VPS de 4 Go de RAM suffit au départ. Les sauvegardes de la base et des fichiers téléversés sont automatiques ; il reste à brancher un stockage distant chiffré (`backup-offsite.sh`) et à tester une restauration.
- [ ] **Stores** : compte Google Play (Android en priorité au Mali), compte Apple Developer (la CI envoie les apps iPhone sur TestFlight : voir `mobile/README.md`), captures et fiches, compte d'examen (`STORE_REVIEW_ACCOUNTS`).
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

`npm run test:e2e` lance 64 tests unitaires (en-tête des apps et versions minimales, durée des sessions web, changement de clé des jetons, comptes d'examen des boutiques, permission déclarée sur chaque route de l'équipe, classement des chauffeurs, fiabilité du client, signatures de webhook, montants, envois ambigus, domaines autorisés, masquage du journal, code de connexion WhatsApp, adresses des webhooks sortants, codes devinés en parallèle, dossier chauffeur, horaires des commerces et options des plats) puis dix-neuf suites (731 vérifications ; `e2e-acces.js` en compte 38 pour l'accès à l'API : app absente, trop ancienne ou mauvaise app refusée (426) à la connexion, au renouvellement et sur chaque appel, chauffeur dans l'app client, back-office non concerné, session web bornée à 12 h même renouvelée, compte de l'équipe ou d'un parc jamais ouvert par code SMS, jetons non signés, d'une autre clé, sans émetteur ou d'un autre algorithme refusés, changement de clé sans déconnexion, temps réel sans jeton dans l'adresse ; `e2e-rbac.js` en compte 45 pour les rôles et permissions de l'équipe : rôles personnalisés par marque, refus par défaut, pas d'escalade de droits, effet immédiat d'un changement de rôle, blocage et réinitialisations, cloisonnement, journal sans mot de passe, création concurrente ; `e2e-shops.js` en compte 80 pour la restauration et la vitrine : brouillon à la validation, menu et options, prix recalculés, pause et horaires, acceptation unique sous concurrence, refus, expiration, livreur lancé à la fin de la préparation, une seule course par commande, code de retrait, pas de « passager absent », course perdue relancée, commerce crédité, stock disputé, numéro du client jamais montré, cloisonnement ; `e2e-partner-tools.js` en compte 70 pour les outils d'intégration des partenaires : code d'invitation des parcs, prospects et STOP définitif, brouillons créés à la validation, offres de véhicules et contrats aux montants vus par le chauffeur ; `e2e-rides.js` en compte 32 pour les parcours de course : voitures autour du passager, chauffeur prioritaire, attente au départ, annulation équitable, commandes en chaîne, fiabilité du client, même compte client et chauffeur ; `e2e-workflows.js` en compte 43 pour les parcours : dossier chauffeur et ses refus motivés, candidatures partenaires, portail et reversement des parcs, cloisonnement des services, webhooks sortants ; `e2e-mali.js` en compte 38 pour le Mali : portefeuilles, supplément carburant, règle des 125 cm³ hors agglomération, cylindrée verrouillée après validation, stations signalées (chauffeurs validés, sur place, sans numéro), SMS avec le portefeuille, colis payé par le destinataire en séquestre, remise en attente d'un paiement mobile en cours, paiements validés après annulation signalés à l'équipe, relance d'un paiement ; `e2e-trust.js` en compte 39 pour la version 7, `e2e-logistics.js` 25 pour la version 8, `e2e-cod.js` 18 pour le paiement à la livraison, `e2e-v9.js` 101 pour les services de proximité, `e2e-auto.js` 23 pour les envois automatiques et la surveillance des camions, `e2e-payments.js` 40 pour le paramétrage des paiements : secrets masqués, webhook signé par marque, code marchand de bout en bout, secours, santé, `e2e-audit.js` 35 pour la non-régression de l'audit de sécurité : cloisonnement entre marques (aussi parcs et prospects), champs protégés, retraits simultanés, codes bloqués après 5 erreurs, historique sans secrets, iPayMoney, racine de l'API sans détail sensible, compte d'examen des boutiques limité à son numéro et sans retrait). La première, `e2e-ride-flow.js`, déroule 22 vérifications de bout en bout sur une vraie base de données :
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

## Skills et experts

Le dossier [`.claude/skills/`](.claude/skills) contient huit guides de travail. Claude les lit avant d'intervenir dans le domaine concerné :

| Skill | Domaine |
|---|---|
| `conventions-plateforme` | organisation, publication, portage entre TaaGo et Sondaa |
| `paiements-mobile-money` | fournisseurs, webhooks, envois d'argent |
| `cloisonnement-multimarque` | marques, rôles, endpoints du back-office |
| `integrite-argent` | soldes, cagnottes, avances, concurrence |
| `donnees-personnelles-mali-niger` | APDP (Mali), HAPDP (Niger), notifications |
| `mobile-flutter-terrain` | apps Android et iPhone pour le terrain |
| `exploitation-production` | déploiement, sauvegardes, incidents |
| `tests-non-regression` | suites de tests, compteurs, preuves |

Les vérifications qui demandent une personne qualifiée (test d'intrusion, juriste, recette des paiements, réglementation, exploitation, mobile, UX terrain, fraude, comptabilité) sont décrites dans [`docs/EXPERTS.md`](docs/EXPERTS.md).

---

<p align="center"><sub>Code original · TaaGo · Afrique de l'Ouest</sub></p>
