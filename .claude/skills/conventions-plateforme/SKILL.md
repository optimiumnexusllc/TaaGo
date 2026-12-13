---
name: conventions-plateforme
description: À lire avant toute modification de TaaGo (Mali) ou de Hanyago (Niger) — API NestJS, back-office React, apps Flutter, déploiement, captures, README. Donne l'organisation des dépôts jumeaux, l'identité de publication, les commandes de test et le portage d'un dépôt à l'autre.
---

# Conventions TaaGo / Hanyago

Deux dépôts jumeaux, même code, marques différentes :
- `optimiumnexusllc/TaaGo` : Mali, marque par défaut `taago-ml`, indicatif +223, XOF, APDP.
- `optimiumnexusllc/Hanyago` : Niger, marque par défaut `hanyago-ne`, indicatif +227, XOF, HAPDP.

Toute correction faite dans l'un se porte dans l'autre (voir « Portage »). Tout est rédigé en **français** : code commenté, messages d'erreur, textes d'interface, documentation.

## Publication (règle absolue)

- Auteur des commits : `git -c user.name="OPTIMIUM NEXUS LLC" -c user.email="contact@optimiumnexus.com" commit …`. Jamais de `Co-Authored-By` ni de mention de l'assistant.
- Travailler sur une branche, ouvrir la PR avec `gh api repos/optimiumnexusllc/<Dépôt>/pulls -f head=… -f base=main -f title=… -F body=@fichier` ; le corps finit par « — OPTIMIUM NEXUS LLC ».
- Fusion après CI verte : `gh api -X PUT repos/optimiumnexusllc/<Dépôt>/pulls/N/merge -f merge_method=squash -f commit_title="… (#N)" -f commit_message="…\n\nOPTIMIUM NEXUS LLC"`.
- Ne jamais committer : `.env`, secrets, `node_modules`, `dist`, `uploads`, `admin/tsconfig.tsbuildinfo` (le restaurer avec `git checkout --`), `dump.rdb`.

## Organisation

| Dossier | Contenu |
|---|---|
| `backend/` | API NestJS 10, TypeORM 0.3 (migrations jouées au démarrage), PostgreSQL, Redis, Socket.IO `/rt`, préfixe `api/v1` |
| `backend/src/modules/` | un module par domaine (auth, rides, dispatch, payments, merchant, v9/…) |
| `backend/src/common/` | garde d'authentification, `scopeTenant`, `assertTenantAccess`, utilitaires, journal d'audit |
| `backend/test/` | suites `e2e-*.js` et `unit/*.test.js` |
| `admin/` | back-office React + Vite (HashRouter) |
| `mobile/apps/{passenger,driver}` | apps Flutter |
| `deploy/` | Caddy, compose de production, `install.sh`, `scripts/mise-en-service.sh`, sauvegardes |

## Vérifier avant de publier

```bash
cd backend && npx tsc --noEmit -p . && npm run build
cd admin && npx tsc --noEmit -p . && npm run build
shellcheck -S warning deploy/*.sh deploy/scripts/*.sh
cd backend && set -a && . ./.env && set +a && npm run test:e2e   # unitaires + toutes les suites
```

Postgres et Redis locaux doivent tourner. Il n'y a pas de SDK Flutter dans tous les environnements : dans ce cas, les apps sont vérifiées par la CI (`flutter analyze` et construction des APK) — modifier le Dart avec prudence et le signaler.

Quand le nombre de vérifications change, mettre à jour : `README.md` (section tests et tableau qualité), le commentaire d'en-tête de `.github/workflows/ci.yml`, `Makefile` (`tests:`).

## Portage d'un dépôt à l'autre

```bash
cd TaaGo && git format-patch -1 HEAD --stdout -- . ':!README.md' ':!docs/images' > /tmp/x.patch
cd ../Hanyago && git apply --reject --whitespace=nowarn /tmp/x.patch
```
Résoudre chaque `.rej` à la main, puis remplacer les éléments de marque : `taago-ml`→`hanyago-ne`, `admin@taago.local`→`admin@hanyago.local`, « Mali »→« Niger », APDP→HAPDP, `TAAG-`→`HNYG-`. Les fichiers de verrouillage (`package-lock.json`) se recopient en changeant seulement le nom du paquet. Relancer toute la batterie de Hanyago avant la PR.

## Migrations

Toujours compatibles avec la version précédente (ajout de colonnes ou de tables ; suppression au déploiement suivant). Fichier `backend/src/database/migrations/<horodatage>-<Nom>.ts`, horodatage supérieur au dernier.
