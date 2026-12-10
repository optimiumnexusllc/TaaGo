#!/usr/bin/env bash
# Contrôles après déploiement.
#   smoke-test.sh <url_api> <url_admin> [version]   depuis n'importe où (utilisé par GitHub Actions)
#   smoke-test.sh --local [version]                 depuis le serveur, via Caddy (lit /opt/taago/.env)
set -Eeuo pipefail
if [[ ${1:-} == --local ]]; then
  # shellcheck disable=SC1091
  source "${APP_DIR:-/opt/taago}/.env"
  API="https://$API_DOMAIN"; ADMIN="https://$ADMIN_DOMAIN"; VERSION=${2:-}
  # interroge Caddy en local, sans dépendre du DNS ; certificat non exigé (premier démarrage)
  CURL=(curl -fsS --max-time 10 -k --resolve "$API_DOMAIN:443:127.0.0.1" --resolve "$ADMIN_DOMAIN:443:127.0.0.1")
else
  API=${1:?url de l\'API}; ADMIN=${2:?url du back-office}; VERSION=${3:-}
  CURL=(curl -fsS --max-time 15 --retry 3 --retry-delay 5 --retry-all-errors)
fi
TENANT=${SMOKE_TENANT:-taago-ml}
fail=0
check() { local name=$1; shift; if "$@" >/dev/null 2>&1; then echo "✓ $name"; else echo "✗ $name"; fail=1; fi; }
status_is() { [[ $("${CURL[@]/-fsS/-sS}" -o /dev/null -w '%{http_code}' "$2") == "$1" ]]; }
admin_points_to_api() { "${CURL[@]}" "$ADMIN/config.js" | grep -qF "$API"; }

health=$("${CURL[@]}" "$API/health/ready" || true)
check "API en bonne santé (base + Redis)" grep -q '"status":"ok"' <<<"$health"
if [[ -n $VERSION ]]; then check "API en version $VERSION" grep -q "\"version\":\"$VERSION\"" <<<"$health"; fi
check "configuration publique de la marque $TENANT" "${CURL[@]}" "$API/api/v1/public/tenants/$TENANT/config"
check "page de suivi publique (404 sur un faux lien)" status_is 404 "$API/t/inexistant"
check "back-office servi" "${CURL[@]}" "$ADMIN/"
check "back-office relié à l'API" admin_points_to_api
exit $fail
