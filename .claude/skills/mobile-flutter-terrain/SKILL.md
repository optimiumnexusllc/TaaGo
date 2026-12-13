---
name: mobile-flutter-terrain
description: À lire avant de modifier les apps Flutter passager ou chauffeur de TaaGo / Hanyago (mobile/apps/passenger, mobile/apps/driver) : contraintes du terrain (Android d'entrée de gamme, données chères, réseau instable), robustesse, partage de liens, textes.
---

# Apps mobiles pour le terrain

Public : téléphones Android d'entrée de gamme, forfaits de données coûteux, réseau 2G/3G intermittent, lecture parfois difficile.

## Règles

- **Ne jamais supposer une liste non vide** venant de la configuration de marque (`paymentMethods`, `cities`, `vehicleClasses`) : prévoir une valeur par défaut et un `DropdownButtonFormField` dont la `value` appartient aux `items` (sinon assertion Flutter).
- **Réseau** : délais d'attente explicites, nouvel essai manuel visible, état « hors ligne » clair ; ne pas bloquer l'écran sur un chargement.
- **Données** : images compressées, pas de rechargement en boucle ; positions envoyées à intervalle raisonnable.
- **Liens partagés** : suivi de course via le lien court `${Env.apiUrl}/t/<jeton>` (pas l'URL d'API).
- **Textes** : français simple, phrases courtes, montants avec `formatMoney` ; icônes explicites pour les personnes qui lisent peu.
- **Sécurité** : aucun secret dans l'app ; jetons en stockage sécurisé ; pas de journalisation des numéros.
- **Accessibilité** : cibles tactiles ≥ 48 dp, contraste suffisant, libellés pour les lecteurs d'écran.

## Vérification

Si le SDK Flutter est disponible : `flutter analyze` et `flutter test` dans chaque app. Sinon, la CI (`Apps mobiles (analyse)`, qui lance aussi `flutter test` du paquet commun, `APK passenger`, `APK driver`) fait foi : attendre qu'elle soit verte avant de fusionner, et le dire.
