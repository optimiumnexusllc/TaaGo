#!/usr/bin/env bash
# Déploie une version de TaaGo sur ce serveur, avec retour arrière automatique.
#   scripts/deploy.sh <version>          ex. scripts/deploy.sh sha-1a2b3c4  ou  v1.4.0
# Étapes : verrou → téléchargement des images → sauvegarde de la base → bascule →
#          attente de l'état « sain » → vérification de la version → contrôles.
# En cas d'échec après la bascule : retour à la version précédente, code de sortie 1.
set -Eeuo pipefail

APP_DIR=${APP_DIR:-/opt/taago}
HEALTH_TIMEOUT=${HEALTH_TIMEOUT:-180}
KEEP_PREDEPLOY_DUMPS=${KEEP_PREDEPLOY_DUMPS:-10}
VERSION=${1:?usage : deploy.sh <version>}
[[ $VERSION =~ ^[A-Za-z0-9._-]+$ ]] || { echo "Version invalide : $VERSION" >&2; exit 2; }

cd "$APP_DIR"
log() { printf '%s  %s\n' "$(date -u +%FT%TZ)" "$*" | tee -a "$APP_DIR/deploy.log"; }
compose() { docker compose --env-file .env "$@"; }
current_version() { sed -n 's/^TAAGO_VERSION=//p' .env; }
set_version() {
  if grep -q '^TAAGO_VERSION=' .env; then sed -i "s/^TAAGO_VERSION=.*/TAAGO_VERSION=$1/" .env; else echo "TAAGO_VERSION=$1" >> .env; fi
}

# un seul déploiement à la fois
exec 9>"$APP_DIR/.deploy.lock"
flock -n 9 || { echo "Un déploiement est déjà en cours" >&2; exit 3; }

for f in .env backend.env docker-compose.yml Caddyfile secrets/files-encryption.key secrets/firebase-service-account.json; do
  [[ -e $f ]] || { echo "Fichier manquant : $APP_DIR/$f (voir DEPLOIEMENT.md)" >&2; exit 4; }
done

PREVIOUS=$(current_version)
REQUESTED=$VERSION

# 1. images d'abord : si le téléchargement échoue, rien n'a changé
TAAGO_VERSION=$VERSION compose pull --quiet api admin
# services d'infrastructure présents dans ce mode (en proxy partagé, le Caddy intégré n'existe pas)
mapfile -t SERVICES < <(compose config --services)
has() { local s; for s in "${SERVICES[@]}"; do [[ $s == "$1" ]] && return 0; done; return 1; }
INFRA=(postgres redis backup); has caddy && INFRA+=(caddy)
FRONT=(api admin); has caddy && FRONT+=(caddy)
compose pull --quiet "${INFRA[@]}" || true

# une étiquette mobile (main, latest, 1.4) est résolue en version exacte (sha-… ou vX.Y.Z) lue dans
# l'image : c'est elle qui est enregistrée, vérifiée et utilisée pour un éventuel retour arrière
PREFIX=$(sed -n 's/^IMAGE_PREFIX=//p' .env)
RESOLVED=$(docker image inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$PREFIX/taago-api:$VERSION" 2>/dev/null | sed -n 's/^APP_VERSION=//p')
if [[ -n $RESOLVED && $RESOLVED != "$VERSION" && $RESOLVED =~ ^[A-Za-z0-9._-]+$ ]]; then
  for c in api admin; do docker tag "$PREFIX/taago-$c:$VERSION" "$PREFIX/taago-$c:$RESOLVED"; done
  VERSION=$RESOLVED
fi
log "Déploiement $VERSION${REQUESTED:+ (demandé : $REQUESTED)} — précédente : ${PREVIOUS:-aucune}"

# 2. base de données démarrée et sauvegardée AVANT les migrations de la nouvelle version
compose up -d --wait postgres redis
mkdir -p backups/predeploy
DUMP="backups/predeploy/taago-$(date -u +%Y%m%dT%H%M%SZ)-avant-$VERSION.dump"
compose exec -T postgres pg_dump -U taago -d taago -Fc > "$DUMP"
[[ -s $DUMP ]] || { log "Sauvegarde vide : arrêt"; rm -f "$DUMP"; exit 5; }
log "Sauvegarde : $DUMP ($(du -h "$DUMP" | cut -f1))"
# rotation des sauvegardes de déploiement
mapfile -t OLD < <(find backups/predeploy -name '*.dump' -printf '%T@ %p\n' | sort -rn | tail -n +"$((KEEP_PREDEPLOY_DUMPS + 1))" | cut -d' ' -f2-)
((${#OLD[@]})) && rm -f -- "${OLD[@]}"

wait_healthy() { # attend que l'API soit saine ET serve la version attendue
  local want=$1 deadline=$((SECONDS + HEALTH_TIMEOUT)) id state body
  while ((SECONDS < deadline)); do
    id=$(compose ps -q api)
    state=$( [[ -n $id ]] && docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$id" 2>/dev/null || echo absent)
    if [[ $state == healthy ]]; then
      body=$(compose exec -T api wget -qO- http://127.0.0.1:3000/health/ready 2>/dev/null || true)
      # « * » : n'importe quelle version (retour à une étiquette mobile comme « main », que l'API annonce par son sha)
      if [[ $want == "*" || $body == *"\"version\":\"$want\""* ]]; then return 0; fi
    fi
    [[ $state == unhealthy || $state == exited ]] && return 1
    sleep 3
  done
  return 1
}

rollback() {
  log "ÉCHEC de $VERSION : retour à ${PREVIOUS:-rien}"
  compose logs --no-color --tail 80 api >> "$APP_DIR/deploy.log" 2>&1 || true
  if [[ -n $PREVIOUS && $PREVIOUS != "$VERSION" ]]; then
    set_version "$PREVIOUS"
    compose up -d --remove-orphans "${FRONT[@]}"
    local want=$PREVIOUS
    [[ $PREVIOUS == sha-* || $PREVIOUS == v[0-9]* ]] || want="*"
    if wait_healthy "$want"; then log "Retour arrière réussi : $PREVIOUS est en ligne"; else log "RETOUR ARRIÈRE EN ÉCHEC : intervention manuelle (scripts/restore.sh $DUMP)"; fi
  fi
  exit 1
}

# 3. bascule
set_version "$VERSION"
compose up -d --remove-orphans || rollback
if ! wait_healthy "$VERSION"; then rollback; fi

# première installation : la marque et le super-administrateur sont créés avant les contrôles,
# qui vérifient justement la configuration publique de la marque
if [[ ${SEED_AVANT_CONTROLES:-no} == yes ]]; then
  compose exec -T api node dist/database/seed.js | tail -3 || rollback
fi

# 4. contrôles fonctionnels depuis le serveur (via Caddy et le vrai domaine)
if ! "$APP_DIR/scripts/smoke-test.sh" --local "$VERSION"; then rollback; fi

echo "$(date -u +%FT%TZ) $VERSION" >> "$APP_DIR/releases.log"
docker image prune -f --filter "until=168h" >/dev/null 2>&1 || true
log "Déploiement $VERSION réussi"
