# Règles de sécurité TaaGo / Hanyago

Plateforme multi-marques de transport, livraison et paiement mobile money (Mali, Niger). Signaler comme grave toute modification qui enfreint l'une de ces règles.

## Cloisonnement entre marques
- Tout endpoint qui lit ou modifie une ligne métier doit appliquer `scopeTenant(user, …)` (listes) ou `assertTenantAccess(user, row.tenantId)` après avoir chargé la ligne. Seul le rôle `superadmin` traverse les marques.
- À la création, le corps passe par `fresh(body)` et `tenantId` vient du jeton, jamais du corps.
- À la modification : liste blanche de champs, jamais `Object.assign(entity, body)` ni `repo.save({...body})`. `paymentProviders`, `commissionBps` et le statut d'une marque sont réservés au super-administrateur.
- Le rôle `support` ne modifie ni l'argent, ni les statuts de départ, ni les marques.

## Argent
- Tout mouvement de solde se fait dans `ds.transaction` avec la ligne verrouillée (`pessimistic_write`), ou par `UPDATE … WHERE status = …` avec vérification de `affected`. Une lecture puis une écriture sans verrou est une faille (double dépense).
- Une cagnotte, une prime ou un remboursement ne verse jamais plus que ce qui a été réellement prélevé ou encaissé.
- Montants entiers (XOF), bornés, strictement positifs. Le crédit manuel par un admin de marque est plafonné (`ADMIN_WALLET_CREDIT_MAX`).

## Paiements
- Un webhook ne change un paiement que si sa signature ou son secret est vérifié à temps constant (`timingSafeEqual`) avec la clé de la marque du paiement.
- Un succès n'est crédité que si le montant annoncé est au moins égal au montant attendu, dans la même devise ; sinon `processing` + `needsReview`.
- Une réponse d'opérateur ambiguë (5xx, délai, JSON illisible) sur un envoi d'argent doit donner `processing`, jamais `failed` : sinon double paiement.
- `baseUrl`, `scriptUrl` et toute URL de fournisseur doivent passer `apiUrlAllowed()` (SSRF et fuite de clés).
- Le simulateur (`mock`) ne doit jamais agir en production ni sur un paiement d'un autre fournisseur.

## Authentification
- Jetons de rafraîchissement à usage unique (`jti`) ; un jeton marqué `enr` (double authentification à activer) n'accède qu'aux routes d'activation.
- Codes à 4 chiffres (démarrage, livraison), OTP et connexion admin : limites Redis atomiques (`SET NX EX`, `INCR`) et blocage après échecs.
- En production : refus de démarrer avec `JWT_SECRET` faible, `PAYMENTS_MOCK=true` ou CORS `*`. Ne pas assouplir.

## Données personnelles
- Notifications push et SMS : aucun nom, prénom d'enfant, numéro, adresse, ville ni code. Données jointes limitées à `PUSH_DATA_KEYS`.
- Aucun contenu de SMS, code OTP, numéro complet ni secret dans les journaux.
- Les réponses d'historique et les endpoints publics ne renvoient jamais `startPin`, `deliveryCode`, `shareToken`, le numéro d'un tiers ni les montants internes.

## Entrées et affichage
- Toute URL fournie par un utilisateur (documents, images) doit être en `https://` côté API (`@Matches`) et passer par `safeUrl()` côté back-office.
- Les pages HTML servies par l'API (suivi `/t/…`) échappent toute donnée avec `esc()`.
- Les endpoints publics n'exposent que les messages des `HttpException` < 500, jamais une erreur interne.
