#!/usr/bin/env bash
# Contrôles après déploiement.
#   smoke-test.sh <url_api> <url_admin> [version]   depuis Internet (GitHub Actions, surveillance)
#   smoke-test.sh --local [version]                 sur le serveur : interroge les conteneurs directement
#                                                   (ne dépend ni du DNS ni du certificat HTTPS)
set -Eeuo pipefail
TENANT=${SMOKE_TENANT:-taago-ml}
fail=0
check() { local name=$1; shift; if "$@" >/dev/null 2>&1; then echo "✓ $name"; else echo "✗ $name"; fail=1; fi; }

if [[ ${1:-} == --local ]]; then
  APP_DIR=${APP_DIR:-/opt/taago}
  cd "$APP_DIR"
  VERSION=${2:-}
  # shellcheck disable=SC1091
  source .env
  in_api() { docker compose --env-file .env exec -T api wget -qO- "http://127.0.0.1:3000$1"; }
  in_admin() { docker compose --env-file .env exec -T admin wget -qO- "http://127.0.0.1$1"; }
  status_404() { docker compose --env-file .env exec -T api sh -c "wget -S -O /dev/null 'http://127.0.0.1:3000$1' 2>&1 | grep -q ' 404 '"; }

  health=$(in_api /health/ready || true)
  check "API en bonne santé (base + Redis)" grep -q '"status":"ok"' <<<"$health"
  if [[ -n $VERSION ]]; then check "API en version $VERSION" grep -q "\"version\":\"$VERSION\"" <<<"$health"; fi
  check "configuration publique de la marque $TENANT" in_api "/api/v1/public/tenants/$TENANT/config"
  # double authentification, documents des chauffeurs : la clé de chiffrement doit être lisible par l'API
  key_readable() { docker compose --env-file .env exec -T api sh -c 'test -r /run/secrets/files_key'; }
  check "clé de chiffrement lisible par l'API" key_readable
  # la page /t/… est servie pour tout lien (elle interroge l'API ensuite) : c'est l'API de suivi qui répond 404
  track_page() { in_api /t/inexistant | grep -q '<html'; }
  check "page de suivi publique servie" track_page
  check "suivi public : 404 sur un faux lien" status_404 /api/v1/public/track/inexistant
  v9_cfg() { in_api "/api/v1/public/tenants/$TENANT/config" | grep -q '"saleLinks"'; }
  check "services de proximité publiés dans la configuration" v9_cfg
  sale_page() { in_api /s/inexistant | grep -q 'plus actif'; }
  check "page de commande WhatsApp (lien inactif géré)" sale_page
  check "suivi public des colis par car (404 sur un faux code)" status_404 /api/v1/public/bus-parcels/INEXISTANT
  check "suivi public du fret (404 sur un faux lien)" status_404 /api/v1/public/freight/inexistant
  check "back-office servi" in_admin /
  admin_cfg() { in_admin /config.js | grep -qF "https://$API_DOMAIN"; }
  check "back-office relié à https://$API_DOMAIN" admin_cfg
  # passage par Caddy et le certificat : informatif (le DNS peut ne pas encore pointer ici)
  if curl -fsS --max-time 10 --resolve "$API_DOMAIN:443:127.0.0.1" "https://$API_DOMAIN/health" >/dev/null 2>&1; then
    echo "✓ HTTPS opérationnel sur $API_DOMAIN"
  else
    echo "ℹ HTTPS pas encore actif sur $API_DOMAIN (DNS à faire pointer ici ; Caddy obtiendra le certificat tout seul)"
  fi
  exit $fail
fi

API=${1:?url de l\'API}; ADMIN=${2:?url du back-office}; VERSION=${3:-}
CURL=(curl -fsS --max-time 15 --retry 3 --retry-delay 5 --retry-all-errors)
status_is() { [[ $(curl -sS --max-time 15 -o /dev/null -w '%{http_code}' "$2") == "$1" ]]; }
admin_points_to_api() { "${CURL[@]}" "$ADMIN/config.js" | grep -qF "$API"; }

health=$("${CURL[@]}" "$API/health/ready" || true)
check "API en bonne santé (base + Redis)" grep -q '"status":"ok"' <<<"$health"
if [[ -n $VERSION ]]; then check "API en version $VERSION" grep -q "\"version\":\"$VERSION\"" <<<"$health"; fi
check "configuration publique de la marque $TENANT" "${CURL[@]}" "$API/api/v1/public/tenants/$TENANT/config"
track_page() { "${CURL[@]}" "$API/t/inexistant" | grep -q '<html'; }
check "page de suivi publique servie" track_page
check "suivi public : 404 sur un faux lien" status_is 404 "$API/api/v1/public/track/inexistant"
v9_cfg() { "${CURL[@]}" "$API/api/v1/public/tenants/$TENANT/config" | grep -q '"saleLinks"'; }
check "services de proximité publiés dans la configuration" v9_cfg
sale_page() { "${CURL[@]}" "$API/s/inexistant" | grep -q 'plus actif'; }
check "page de commande WhatsApp (lien inactif géré)" sale_page
check "suivi public des colis par car (404 sur un faux code)" status_is 404 "$API/api/v1/public/bus-parcels/INEXISTANT"
check "suivi public du fret (404 sur un faux lien)" status_is 404 "$API/api/v1/public/freight/inexistant"
check "back-office servi" "${CURL[@]}" "$ADMIN/"
check "back-office relié à l'API" admin_points_to_api
exit $fail
