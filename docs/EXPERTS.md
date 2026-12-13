# Experts à associer à la plateforme

Les skills du dossier `.claude/skills/` encadrent le travail fait avec Claude. Certaines vérifications exigent en revanche une personne qualifiée, responsable de son avis. Voici les profils à engager, avec une mission précise et un livrable attendu pour chacun. Ils sont classés par ordre de priorité avant le lancement.

| # | Expert | Pourquoi | Mission | Livrable |
|---|---|---|---|---|
| 1 | **Testeur d'intrusion (pentest) applicatif et mobile** | Un audit fait par l'équipe qui a écrit le code ne remplace pas un regard extérieur | Test boîte grise de l'API, du back-office et des deux APK : contournement du cloisonnement entre marques, webhooks, retraits, OTP, sessions | Rapport classé par gravité, puis contre-test après corrections |
| 2 | **Juriste en protection des données (Mali et Niger)** | Déclarations obligatoires à l'APDP (loi n° 2013-015) et à la HAPDP (loi n° 2022-59 modifiée) | Registre des traitements, déclarations, transferts hors du pays (Google, Apple, fournisseurs de paiement), politique de confidentialité, CGU | Dossiers de déclaration déposés, textes publiés dans les apps |
| 3 | **Spécialiste paiements mobile money / agrégateurs** | Chaque fournisseur a ses particularités non documentées (statuts, délais, rejeux) | Recette en conditions réelles avec de petits montants : encaissement, webhook, remboursement, retrait, panne de l'opérateur | Procès-verbal de recette par fournisseur et par pays |
| 4 | **Conseil réglementaire transport et paiement** | Licence de VTC ou de taxi, statut des chauffeurs, règles BCEAO sur la monnaie électronique (portefeuilles, tontines, avances) | Qualifier chaque fonctionnalité financière (portefeuille, tontine, avance marchand) et le statut juridique des chauffeurs | Note de conformité et liste des agréments à obtenir |
| 5 | **Ingénieur SRE / exploitation** | Disponibilité, sauvegardes, supervision, astreinte | Mise en place de la supervision et des alertes, test de restauration, procédure d'incident, test de charge | Tableau de bord, procédures écrites, résultat du test de charge |
| 6 | **Développeur Flutter senior** | Les apps ne sont vérifiées qu'en CI, pas sur de vrais téléphones | Tests sur des Android d'entrée de gamme et en 2G/3G, performances, publication sur le Play Store | Rapport de tests sur appareils, fiches Play Store |
| 7 | **Designer UX terrain (Afrique de l'Ouest)** | Utilisateurs qui lisent peu, multilinguisme (bambara, haoussa, zarma…) | Tests avec de vrais passagers, chauffeurs et commerçants à Bamako et Niamey | Synthèse des tests, priorités d'ergonomie, textes simplifiés |
| 8 | **Analyste fraude et risques** | Faux trajets, collusion chauffeur–passager, abus de primes | Règles de détection, seuils, revue des signalements du back-office | Règles documentées et indicateurs de suivi |
| 9 | **Expert-comptable / fiscaliste** | Commissions, TVA, retenues sur les chauffeurs, rapprochement avec les opérateurs | Plan de comptes, exports comptables, rapprochement mensuel | Procédure de clôture mensuelle |

## Appels à candidatures et cahiers des charges

Chaque expert a son appel à candidatures et son cahier des charges, communs à TaaGo et Hanyago. Ces documents sont privés : partagez-les depuis Claude avant de les diffuser.

| Expert | Document |
|---|---|
| Testeur d'intrusion | [appel et cahier des charges](https://claude.ai/artifact/HTVMX9LowWApfVBU5Uu8eD) |
| Juriste données personnelles | [appel et cahier des charges](https://claude.ai/artifact/MZoCpdM4eCQpu4H1v9WEPu) |
| Spécialiste mobile money | [appel et cahier des charges](https://claude.ai/artifact/MPa5FUyxYiiLqXAgTKLKZt) |
| Conseil réglementaire | [appel et cahier des charges](https://claude.ai/artifact/URYzyf7pNmfQNXcneUC2vC) |
| Ingénieur SRE | [appel et cahier des charges](https://claude.ai/artifact/Dp35xzgWabBMNY5GvEXE86) |
| Développeur Flutter senior | [appel et cahier des charges](https://claude.ai/artifact/Ahvr2dTDGSYcVmZ7ky4KW8) |
| Designer UX terrain | [appel et cahier des charges](https://claude.ai/artifact/WZmB8LJ283tiX5Vpx4tB6x) |
| Analyste fraude | [appel et cahier des charges](https://claude.ai/artifact/1A7dLYs4kqDsFDL8FquFsB) |
| Expert-comptable | [appel et cahier des charges](https://claude.ai/artifact/BmS8jDAFQHgVQysnrGv5Lg) |

Décisions communes à prendre avant de les publier : la société qui signe dans chaque pays, le pays d'hébergement, les dates et les budgets.

## Comment s'en servir

- Donner à chaque expert l'accès à la **préproduction** seulement, jamais aux données réelles sans contrat de sous-traitance.
- Chaque constat devient un ticket, puis une correction et un test de non-régression dans `backend/test/e2e-audit.js`.
- Garder les rapports hors du dépôt public : ils décrivent des failles.
