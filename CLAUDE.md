# Repères pour Claude

Plateforme de transport et de livraison multi-marques. Ce dépôt (TaaGo, Mali) a un jumeau : Hanyago, pour le Niger. Toute correction se porte de l'un à l'autre.

Avant de travailler, lire le skill qui correspond dans `.claude/skills/` :

| Sujet | Skill |
|---|---|
| Toute modification, publication, portage | `conventions-plateforme` |
| Paiements, webhooks, envois d'argent | `paiements-mobile-money` |
| Endpoints, rôles, back-office | `cloisonnement-multimarque` |
| Soldes, cagnottes, avances, primes | `integrite-argent` |
| Données personnelles, notifications | `donnees-personnelles-mali-niger` |
| Apps Flutter | `mobile-flutter-terrain` |
| Déploiement, configuration, incident | `exploitation-production` |
| Tests | `tests-non-regression` |

Experts humains à associer : `docs/EXPERTS.md`.

Le plugin Security Guidance relit chaque modification, chaque commit et chaque push avec les règles du projet décrites dans `.claude/claude-security-guidance.md`. Un constat grave se corrige avant de publier.

Règles absolues :
- Commits et PR au nom d'OPTIMIUM NEXUS LLC, jamais de mention de l'assistant.
- Tout en français.
- Ne jamais committer de secrets.
- Ne jamais annoncer « vérifié » sans les chiffres de tests réellement obtenus.
