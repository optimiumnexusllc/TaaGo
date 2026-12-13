---
name: integrite-argent
description: À lire avant de toucher un portefeuille, une cagnotte (tontine), une avance, un crédit, une prime, un abonnement, une commission ou toute opération qui fait bouger un solde dans TaaGo / Hanyago. Évite la création d'argent, les doubles débits et les courses entre requêtes simultanées.
---

# Intégrité de l'argent

Principe : **l'argent ne se crée pas**. Toute somme versée correspond à une somme réellement prélevée ou encaissée, et chaque mouvement laisse une ligne de transaction.

## Règles

1. **Transaction + verrou** : lire le solde et le modifier dans `ds.transaction(...)` avec la ligne verrouillée (`.setLock('pessimistic_write')`). Revérifier les conditions (solde, avances ouvertes, nombre de demandes) **à l'intérieur** du verrou.
2. **Mises à jour conditionnelles** pour les changements d'état : `UPDATE … SET status = 'x' WHERE id = :id AND status = 'y'` puis vérifier `affected === 1`. Sinon une autre requête est passée avant : ne rien faire.
3. **Redis atomique** pour les attributions concurrentes (offre de course : script Lua `takeOffer`) et les limites (`SET NX EX`, `INCR` + `EXPIRE`).
4. **Cagnottes** : verser ce qui a été collecté, pas ce qui était prévu. Un membre sans solde suffisant est marqué en défaut, pas débité en négatif.
5. **Annulations** : reprendre ce qui a été avancé (avance marchand, crédit passager) dans le même flux que l'annulation (`afterTerminal`).
6. **Montants** : entiers en francs CFA (XOF), jamais de flottants ; refuser ≤ 0 et les dépassements de plafond.
7. **Frais et compensations** : conditionnés à des preuves (chauffeur réellement arrivé à moins de 500 m) et plafonnés par paire et par jour pour empêcher la fraude organisée.
8. **Codes secrets** (démarrage, livraison) : 5 erreurs ⇒ blocage + alerte admin.

## Tester

Un test de concurrence par opération sensible : lancer 5 requêtes identiques avec `Promise.all`, vérifier qu'une seule passe, que le solde final est exact et qu'aucune ligne fantôme n'existe en base (voir « retraits simultanés » dans `e2e-audit.js`).
