# Confiance, conformité et souveraineté (version 7)

Ce document explique comment activer et exploiter les fonctions de confiance de Taago, et ce qu'elles garantissent **réellement**.

---

## 1. Appels masqués

**Principe.** Le passager touche « Appeler ». La plateforme l'appelle depuis son propre numéro. Quand il décroche, elle compose le numéro du chauffeur. Chacun ne voit que le numéro de la plateforme.

**Ce qui est garanti dans le code :**
- l'API ne renvoie plus aucun numéro aux apps (passager, chauffeur, proche transporté, destinataire d'un colis) ;
- un appel n'est possible que pendant la course et dans les 2 h qui suivent (objet oublié) ;
- 8 appels maximum par course et par personne (anti-harcèlement) ;
- le journal des appels ne contient aucun numéro.

**Mise en service :**
1. Ouvrez un compte voix chez **Africa's Talking** ou **Twilio** et obtenez un numéro joignable depuis le Mali. Vérifiez la couverture d'Orange Mali et de Moov Africa Malitel, ainsi que le prix par minute.
2. Renseignez `CALLS_PROVIDER`, `CALLS_FROM_NUMBER` et, pour Africa's Talking, `CALLS_CALLBACK_TOKEN` (une longue chaîne aléatoire).
3. Chez Africa's Talking, déclarez l'URL de rappel `https://API_DOMAIN/api/v1/calls/at/<CALLS_CALLBACK_TOKEN>`.
4. Faites un essai réel entre deux téléphones maliens avant l'ouverture.

**Limite :** sans fournisseur de téléphonie, désactivez l'option « Appels masqués » dans Marques. Les apps reviennent alors à l'appel direct. La messagerie intégrée reste disponible dans les deux cas.

---

## 2. Selfie de contrôle

| | Chauffeur | Passager |
|---|---|---|
| Quand | Avant de passer en ligne, si le dernier contrôle date de plus de 12 h (réglable) | Avant la 1re course, si l'option est activée |
| Pourquoi | Empêcher le prêt ou la location d'un compte validé | Protéger les chauffeurs, surtout la nuit |
| Par défaut | Activé | Désactivé : c'est une étape en plus, qui peut faire perdre des clients au lancement |

**Anti-fraude :** un geste est tiré au hasard (pouce levé, signe V…). La consigne est valable 5 minutes et une seule fois. Seule la caméra frontale est proposée, pas la galerie.

**Trois modes de vérification (`FACE_MATCH_PROVIDER`) :**
- `manual` (recommandé au lancement) : le selfie part en revue dans Confiance & conformité. Le chauffeur peut travailler en attendant. Un refus le déconnecte immédiatement.
- `http` : un service de comparaison faciale avec détection du vivant reçoit le selfie et la photo du dossier, puis renvoie `{ match, score, liveness }`. Un petit adaptateur suffit pour brancher le fournisseur choisi.
- `mock` : réservé aux tests.

**Données :** photos chiffrées au repos, accessibles seulement par lien signé de 30 minutes, supprimées après 30 jours (`SELFIE_RETENTION_DAYS`). La biométrie est une donnée sensible : mentionnez-la dans votre déclaration à l'APDP et dans la politique de confidentialité.

---

## 3. Permis et assurances vérifiés

- Un chauffeur **ne peut pas être validé** tant que son permis n'a pas été marqué « vérifié » avec la **référence de la réponse de l'autorité**.
- Si le chauffeur modifie son numéro de permis, sa catégorie ou sa date d'expiration, le permis repasse « à vérifier ».
- Permis ou assurance expirés : passage en ligne refusé. Un contrôle horaire déconnecte aussi les chauffeurs déjà en ligne.
- Rappels automatiques à J-30, J-7 et J-1.
- **Export CSV** (Confiance & conformité → Exporter) à remettre aux autorités lors d'un contrôle. Il est protégé contre l'injection de formules Excel.

**À organiser avec l'administration :** le logiciel trace la vérification, mais la vérification elle-même se fait auprès de l'autorité qui délivre les permis. Au départ, cela peut passer par un courrier ou un déplacement. À terme, visez une convention d'accès au registre.

---

## 4. Équité envers les chauffeurs

- **Passager absent :** après 5 minutes d'attente sur place (`NO_SHOW_WAIT_MINUTES`), le chauffeur clôt la course. Il n'a **aucune pénalité** et reçoit les frais d'attente. Avant cette version, le bouton annulait la course comme un désistement et la relançait à un autre chauffeur.
- **Contestations :** depuis le portefeuille ou le compte, le chauffeur conteste une commission, une pénalité, des frais ou une note. L'équipe répond par écrit. Le remboursement est crédité au portefeuille, une seule fois.
- **Transparence :** gain net et commission affichés sur chaque course terminée.

---

## 5. Effet de réseau : la carte de la demande

L'app chauffeur affiche des cercles là où des passagers attendent ou n'ont pas trouvé de chauffeur dans l'heure. La carte est mise à jour chaque minute, agrégée par zone d'environ 500 m et ne permet d'identifier aucune course.

Le logiciel ne crée pas l'effet de réseau à lui seul. Au lancement :
- concentrez l'offre sur quelques quartiers de Bamako aux heures de pointe, plutôt que de couvrir toute la ville ;
- recrutez d'abord les motos-taxis, via leurs associations ;
- utilisez les objectifs (« Défi de lancement ») et les forfaits sans commission pour garder les premiers chauffeurs.

---

## 6. Souveraineté des données

**Ce que fait le code :**
- base de données, fichiers et Redis sur le serveur que **vous** choisissez ;
- `DATA_REGION` affichée dans les apps et sur `/health/ready` ;
- serveur de cartes configurable (`MAP_TILES_URL`) : avec des tuiles auto-hébergées, aucune position n'est envoyée à un tiers ;
- polices embarquées dans l'app : plus aucun appel à Google Fonts au démarrage ;
- export complet de ses données par chaque utilisateur (« Télécharger mes données ») ;
- suppression de compte, purge automatique des codes SMS, des messages et des selfies.

**Ce qui part encore hors du serveur, à déclarer honnêtement :**
- notifications push (Firebase, Google) : leur contenu est neutre, sans adresse ni nom ;
- SMS et appels : opérateur ou agrégateur choisi ;
- paiements : CinetPay, Wave ou Orange Money ;
- itinéraires, si vous utilisez Google au lieu d'OSRM auto-hébergé.

La promesse juste est donc : « **vos données sont hébergées au Mali, et les seuls transferts sont ceux qu'exigent les services utilisés, déclarés à l'APDP** ». Ne promettez pas « aucune donnée ne quitte le Mali ».

**Cadre légal :** loi n° 2013-015 du 21 mai 2013 sur la protection des données personnelles, modifiée en 2017. L'autorité de contrôle est l'APDP. Faites valider la déclaration et les éventuels transferts par un juriste.

**Où héberger (à vérifier au moment du choix) :**
- un datacenter national Tier III a été inauguré à Bamako le 31 janvier 2026. Il vise d'abord les données de l'État ; renseignez-vous sur son ouverture aux entreprises ;
- il existe aussi des opérateurs privés locaux, comme Afribone Mali ;
- compromis à mesurer : un hébergement local réduit la latence, mais il est plus exposé aux coupures électriques et aux coupures de liaison internationale. Prévoyez un onduleur ou une alimentation redondante, des sauvegardes hors site chiffrées et un plan de reprise testé.

**Prospects démarchés par l'équipe (console > Prospects partenaires) :** nom de l'entreprise, numéro de téléphone (parfois celui d'une personne), quartier, secteur et notes de visite. Base légale à déclarer : intérêt légitime de prospection commerciale B2B.
- minimisation : pas de date de naissance, pas de pièce d'identité, notes limitées à 1 000 caractères (n'y écrivez que ce qui sert au partenariat) ;
- chaque SMS d'invitation dit « Répondez STOP » ; une réponse STOP coupe toute invitation sans créer de compte, et l'équipe peut aussi cocher « Ne plus contacter » ;
- une invitation au plus par jour et par entreprise, plafond quotidien par marque (`PROSPECT_INVITES_PER_DAY`, 300 par défaut) ;
- suppression d'un prospect à la demande : bouton « Supprimer » de sa fiche ;
- le contenu des SMS n'est jamais écrit dans les journaux de production.

**Vendeurs de véhicules :** ils voient le prénom du chauffeur qui demande une offre, jamais son numéro ; l'équipe fait le lien et signe le contrat.

**Commandes de repas et de boutiques (vitrine) :** articles commandés, montant, quartier et repère de livraison, consigne pour la cuisine, position de livraison. Traitement à déclarer : gestion des commandes et de leur livraison.
- le commerce voit le prénom du client, le quartier qu'il a saisi (« montré au commerce »), son repère et sa consigne ; jamais son numéro ni sa position exacte, qui ne vont qu'au livreur avec la course ;
- le SMS envoyé au commerce ne contient que le numéro court de la commande et son montant ; les notifications push restent neutres (« Une commande attend votre réponse ») ;
- les commandes restent visibles dans l'historique du client et du commerce ; elles suivent la durée de conservation des courses à déclarer.

---

## 7. Ancrage local

- `mobile/i18n/bambara-a-traduire.csv` : les 59 phrases des apps, à faire traduire puis relire par deux locuteurs natifs. Les traductions provisoires actuelles ne sont **pas** validées.
- Motos-taxis et tricycles, espèces, Orange Money, Moov Money et Wave sont déjà pris en charge.
- Raison sociale et numéro d'autorisation d'exploiter : à saisir dans Marques, ils s'affichent dans les apps.
