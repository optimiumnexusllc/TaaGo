---
name: cloisonnement-multimarque
description: À lire avant d'écrire ou modifier un endpoint, une requête ou un écran du back-office de TaaGo / Hanyago : cloisonnement entre marques (tenants), rôles, champs protégés, création sans identifiant imposé, données renvoyées au client.
---

# Cloisonnement entre marques et contrôle d'accès

La plateforme est multi-marques : chaque ligne métier porte un `tenantId`. Un administrateur de marque ne doit **jamais** lire ni modifier une autre marque ; seul le `superadmin` voit tout.

## Liste de contrôle pour chaque endpoint

- **Rôles** : `@Roles(...)` explicite. Le rôle `support` lit, il ne modifie ni l'argent ni les statuts sensibles.
- **Marque** : `const scope = scopeTenant(user, query.tenantId)` pour une liste ; `assertTenantAccess(user, row.tenantId)` après avoir chargé une ligne par son identifiant. Charger puis vérifier, jamais l'inverse.
- **Création** : passer le corps dans `fresh(body)` (retire `id`, `createdAt`, `updatedAt`) et imposer `tenantId` depuis le jeton, jamais depuis le corps.
- **Modification** : liste blanche de champs (voir `TENANT_ADMIN_FIELDS` / `TENANT_SUPERADMIN_FIELDS`), pas de `Object.assign(row, body)`. Les moyens de paiement, la commission et le statut d'une marque sont réservés au super-administrateur.
- **DTO** : `class-validator` sur tout le corps ; liens `https://` uniquement (`@Matches(/^https:\/\//)`, `@MaxLength`) ; `PartialType` pour les PATCH.
- **Montants** : entiers, bornés ; plafond pour les crédits manuels (`ADMIN_WALLET_CREDIT_MAX`).
- **Réponse** : ne jamais renvoyer codes de démarrage, jetons de suivi, numéros d'autres personnes, commissions internes. Passer par une fonction de présentation (ex. `RidesService.listItem`).
- **Erreurs** : messages en français, sans détail interne (pas de pile, pas de SQL) ; les endpoints publics n'exposent que les `HttpException` < 500.
- **Journal** : toute écriture sous `/api/v1/admin/` est tracée par `AdminAuditInterceptor` ; ne pas la contourner.

## Côté back-office

- Afficher un lien ou une image fournie par un utilisateur seulement via `safeUrl()` (`admin/src/api.ts`).
- Une erreur 403 `MFA_ENROLL_REQUIRED` renvoie vers l'activation de la double authentification.

## Test obligatoire

Ajouter dans `backend/test/e2e-audit.js` le cas « admin d'une autre marque → 403 » et, pour une création, « identifiant d'une autre marque → nouvelle ligne, l'autre marque intacte ».
