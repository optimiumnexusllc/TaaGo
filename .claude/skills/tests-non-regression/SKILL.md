---
name: tests-non-regression
description: À lire avant d'écrire ou de lancer des tests dans TaaGo / Hanyago (backend/test/e2e-*.js, backend/test/unit/*.test.js, scripts/test-all.sh, CI) ou avant d'annoncer qu'un changement est vérifié.
---

# Tests de non-régression

## Lancer

```bash
cd backend && npm run build
node --test test/unit/*.test.js                 # unitaires (jamais « node --test test/unit », qui échoue)
set -a && . ./.env && set +a && npm run test:e2e # unitaires + toutes les suites e2e
```
`scripts/test-all.sh` remet Redis à zéro entre les suites (clés `otp*`, `otpcool:*`, `otphour:*`, `comp:*`, `codefail:*`, `adminfail:*`…) et redémarre l'API avec `PAYMENTS_MOCK=true`. Une nouvelle clé Redis de limitation doit y être ajoutée.

## Écrire une suite e2e

- Fichier `backend/test/e2e-<sujet>.js` autonome : helpers `call`, `ok`, `fails`, `login` ; marque par défaut `SMOKE_TENANT || 'taago-ml'` (Hanyago : `'hanyago-ne'`).
- **Numéros uniques** par exécution (`sfx = Date.now()`), et un numéro différent par scénario : le délai entre deux codes SMS (45 s) bloque sinon.
- Tester le **refus** autant que le succès : autre marque → 403, champ protégé ignoré, montant hors bornes → 400.
- Concurrence : `Promise.all` de 5 requêtes identiques.
- Ne rien laisser derrière soi qui casse une autre suite (ex. connexion de paiement : la restaurer telle qu'elle était).
- Ajouter la suite à `scripts/test-all.sh` et mettre à jour les compteurs (README, en-tête de `ci.yml`, `Makefile`).

## Avant de dire « vérifié »

Donner les chiffres réellement observés (« 378 vérifications réussies »), pas une estimation. Si une partie n'a pas pu être lancée (Flutter, fournisseur réel), le dire explicitement.
