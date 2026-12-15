# Raccourcis TaaGo. « make » ou « make aide » pour la liste.
SHELL := /bin/bash
.DEFAULT_GOAL := aide
SERVER ?= deploy@$(shell sed -n 's/^SSH_HOST=//p' .deploy 2>/dev/null)

aide: ## Liste des commandes
	@grep -hE '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  \033[36m%-18s\033[0m %s\n", $$1, $$2}'

installer: ## Installe les dépendances (API et back-office)
	cd backend && npm ci
	cd admin && npm ci

api: ## Lance l'API en développement (Postgres et Redis locaux requis)
	cd backend && npm run start:dev

admin: ## Lance le back-office en développement
	cd admin && npm run dev

tests: ## Lance les tests unitaires et les 564 vérifications de bout en bout
	cd backend && npm run build && npm run test:e2e

verifier: ## Contrôles rapides : types, shellcheck, workflows, compose de production
	cd backend && npx tsc --noEmit -p .
	cd admin && npx tsc --noEmit -p .
	shellcheck -S warning deploy/*.sh deploy/scripts/*.sh mobile/scripts/*.sh admin/docker-entrypoint.d/*.sh
	actionlint
	cp deploy/server.env.example /tmp/prod.env && sed -i 's/^POSTGRES_PASSWORD=$$/POSTGRES_PASSWORD=x/' /tmp/prod.env
	cd deploy && touch backend.env && mkdir -p secrets && touch secrets/firebase-service-account.json secrets/files-encryption.key \
	  && docker compose -f docker-compose.prod.yml --env-file /tmp/prod.env config -q; rm -rf backend.env secrets

images: ## Construit les images Docker en local (version = commit courant)
	docker build -t taago-api:local --build-arg APP_VERSION=local backend
	docker build -t taago-admin:local --build-arg APP_VERSION=local admin

release: ## Crée et pousse un tag de version : make release VERSION=v1.2.0 (déclenche la production)
	@[[ "$(VERSION)" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$$ ]] || { echo "Usage : make release VERSION=v1.2.0"; exit 1; }
	git tag -a $(VERSION) -m "TaaGo $(VERSION)" && git push origin $(VERSION)

deployer-staging: ## Déploie le commit courant de main en préproduction (via GitHub)
	gh workflow run deploy.yml -f environment=staging

retour-arriere: ## Production : revient à la version précédente (SERVER=deploy@ip)
	ssh $(SERVER) /opt/taago/scripts/rollback.sh

mise-en-service: ## Production : bilan de mise en service (points bloquants et conseillés)
	ssh $(SERVER) 'sudo -u deploy /opt/taago/scripts/mise-en-service.sh'

journal: ## Production : dernières lignes du journal de déploiement et de l'API
	ssh $(SERVER) 'tail -n 40 /opt/taago/deploy.log; cd /opt/taago && docker compose logs --tail 60 api'

.PHONY: aide installer api admin tests verifier images release deployer-staging retour-arriere journal mise-en-service
