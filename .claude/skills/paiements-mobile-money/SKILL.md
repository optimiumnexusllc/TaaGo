---
name: paiements-mobile-money
description: À lire avant d'ajouter ou modifier un fournisseur de paiement (Orange Money, Moov, Wave, Airtel, CinetPay, Moneroo, FedaPay, PayDunya, iPayMoney, code marchand), un webhook, un envoi d'argent (retraits, versements marchands, rachats) ou l'écran « Moyens de paiement » de TaaGo / Hanyago.
---

# Paiements mobile money

Le code vit dans `backend/src/modules/payments/` : `providers/*.provider.ts` (un fichier par fournisseur), `catalog.ts` (description, champs, domaines autorisés), `payment-connections.service.ts` (connexions chiffrées par marque), `payments.service.ts` (cycle de vie), `payments-admin.controller.ts` (back-office).

## Règles non négociables

1. **Un webhook ne crédite que s'il est authentique** : signature HMAC ou secret comparé à temps constant (`timingSafeEqual`), avec la clé **de la marque** du paiement (`/payments/webhook/<fournisseur>/t/<tenantId>`). Jamais la clé d'une autre marque.
2. **Montant et devise vérifiés** : un succès est crédité seulement si le fournisseur annonce un montant ≥ montant attendu et la même devise. Sinon : statut `processing`, `raw.needsReview` (motif lisible), notification `payment:to-verify` aux admins. Jamais de crédit « par confiance ».
3. **Statuts inconnus ignorés** : seuls les statuts explicitement « réussi » ou « échoué » changent l'état ; « pending », « initiated »… ne font rien.
4. **Idempotence** : une transition se fait par `UPDATE … WHERE status IN ('pending','processing')` ; un rejeu du webhook ne crédite pas deux fois. Une référence de code marchand ne sert qu'une fois.
5. **Envois d'argent ambigus** : erreur 5xx, délai dépassé ou réponse illisible ⇒ `processing` (jamais `failed`), puis réconciliation par l'API de statut. Renvoyer un envoi « échoué » à tort = payer deux fois.
6. **Débit avant envoi, dans la même transaction** que la création du paiement ; recrédit seulement sur échec certain.
7. **Adresses d'API** limitées aux domaines officiels (`ALLOWED_API_HOSTS` dans `catalog.ts`) : sinon fuite des clés vers un serveur tiers (SSRF).
8. **Clés de l'environnement** utilisables seulement par les marques de `PAYMENTS_ENV_TENANTS` ; les autres passent par une connexion du back-office.
9. **Simulateur** (`provider === 'mock'`) refusé en production et sans effet sur un paiement d'un vrai fournisseur.
10. **Numéros** normalisés avec `normalizePhone` et la longueur nationale du pays (`nationalLength`, `DIAL_CODE` dans `common/util.ts`).

## Ajouter un fournisseur

1. `providers/<nom>.provider.ts` qui implémente `PaymentProvider` (`initiate`, `parseWebhook` → `{ reference, providerRef, status?, amount?, currency? }`, `status`, et `payout` s'il envoie de l'argent).
2. Entrée dans `catalog.ts` : moyens couverts par pays, champs (secrets marqués `secret: true`), domaines autorisés, note honnête sur ce qui est automatique ou à vérifier.
3. Tests unitaires dans `backend/test/unit/payments.test.js` avec `fetch` simulé : signature valide / invalide, montant inférieur, statut intermédiaire, réponse 5xx sur `payout`.
4. Scénario de bout en bout dans `e2e-payments.js` ou `e2e-audit.js` (webhook signé, rejeu, montant manquant).
5. Mettre à jour la doc de l'écran « Moyens de paiement » et `SECURITY.md`.

## Simulateur de test

Retraits se terminant par `666` : échec ; par `777` : reste en cours. Recharges téléphoniques : `66` échec, `77` en cours.
