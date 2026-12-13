---
name: donnees-personnelles-mali-niger
description: À lire avant de collecter, afficher, notifier, exporter ou conserver une donnée personnelle dans TaaGo (Mali) ou Hanyago (Niger) — numéros, positions, pièces d'identité, selfies, enfants, adresses mémorisées — et avant de rédiger une politique de confidentialité ou une déclaration à l'autorité.
---

# Données personnelles (Mali, Niger)

Cadre légal (à faire valider par un juriste local, ce skill n'est pas un avis juridique) :
- **Mali** : loi n° 2013-015 du 21 mai 2013, modifiée par la loi n° 2017-070 ; autorité : **APDP**.
- **Niger** : loi n° 2022-59 du 16 décembre 2022, modifiée par la loi n° 2023-31 du 4 juillet 2023 (elle remplace la loi n° 2017-28) ; autorité : **HAPDP**.

## Règles de conception

- **Minimisation** : ne collecter que ce qui sert la course ou la livraison. Pas de nom complet là où un prénom suffit.
- **Notifications push** (transitent par Google / Apple, visibles écran verrouillé) : texte neutre, jamais de nom, prénom d'enfant, numéro, adresse, ville ni code. Données jointes limitées aux identifiants techniques (`PUSH_DATA_KEYS`).
- **SMS** : jamais écrits dans les journaux en production.
- **Positions** : coordonnées approchées (`approx()`) pour une adresse mémorisée ; carte de la demande agrégée par zone.
- **Pièces d'identité et selfies** : chiffrés au repos, liens signés de courte durée, durée de conservation limitée (`SELFIE_RETENTION_DAYS`).
- **Enfants** (convois scolaires) : données des parents seulement, aucun nom d'enfant hors de l'app.
- **Droits des personnes** : export des données et suppression du compte disponibles (`trust.service.ts`) ; citer la bonne loi selon le pays.
- **Transferts hors du pays** (Firebase, fournisseurs de paiement, tuiles de carte, sauvegardes hors serveur) : les lister dans `CONFIANCE-ET-SOUVERAINETE.md` et dans la déclaration à l'autorité.
- **Région d'hébergement** : n'afficher « hébergé au Mali / Niger » que si `DATA_REGION` est réellement déclarée.

## À chaque nouvelle donnée

1. Pourquoi la collecter ? Durée de conservation ? Qui la voit ?
2. Mettre à jour `CONFIANCE-ET-SOUVERAINETE.md` et la liste des traitements à déclarer.
3. Vérifier qu'elle ne sort pas dans une notification, un journal, un historique ou une réponse d'API destinée à un tiers.
