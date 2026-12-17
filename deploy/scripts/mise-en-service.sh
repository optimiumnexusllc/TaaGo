#!/usr/bin/env bash
# Bilan de mise en service : ce qui est prêt, ce qui manque avant d'ouvrir au public.
#   sudo -u deploy /opt/taago/scripts/mise-en-service.sh            (rapport)
#   sudo -u deploy /opt/taago/scripts/mise-en-service.sh --strict   (code de sortie 1 si un point BLOQUANT manque)
# Aucune donnée n'est modifiée. Les points « bloquants » empêchent un usage réel (connexion,
# paiement, sécurité) ; les « conseillés » améliorent le service (USSD, push, sauvegardes hors site).
set -Eeuo pipefail
APP_DIR=${APP_DIR:-/opt/taago}
cd "$APP_DIR"
STRICT=no
[[ ${1:-} == --strict ]] && STRICT=yes

green=$'\e[32m'; yellow=$'\e[33m'; red=$'\e[31m'; bold=$'\e[1m'; off=$'\e[0m'
[[ -t 1 ]] || { green=''; yellow=''; red=''; bold=''; off=''; }
blocking=0; advised=0
ok() { printf '  %s✓%s %s\n' "$green" "$off" "$*"; }
block() { printf '  %s✗ BLOQUANT%s %s\n' "$red" "$off" "$*"; blocking=$((blocking + 1)); }
advise() { printf '  %s• conseillé%s %s\n' "$yellow" "$off" "$*"; advised=$((advised + 1)); }
section() { printf '\n%s%s%s\n' "$bold" "$*" "$off"; }

# shellcheck disable=SC1091
source .env
BE=backend.env
val() { sed -n "s/^$1=//p" "$BE" | tail -n1; }
has() { [[ -n $(val "$1") ]]; }
compose() { docker compose --env-file .env "$@"; }
DB=${DB_NAME:-taago}
psql_q() { compose exec -T postgres psql -U "$DB" -d "$DB" -tAc "$1" 2>/dev/null | tr -d '[:space:]'; }
# une ligne par enregistrement (les valeurs ne contiennent pas d'espace)
psql_rows() { compose exec -T postgres psql -U "$DB" -d "$DB" -tAc "$1" 2>/dev/null | tr -d ' \r'; }

section "1. Serveur et sécurité"
compose ps --status running --services 2>/dev/null | grep -qx api && ok "API démarrée" || block "API arrêtée : sudo -u deploy $APP_DIR/scripts/deploy.sh <version>"
health=$(compose exec -T api wget -qO- http://127.0.0.1:3000/health/ready 2>/dev/null || true)
grep -q '"status":"ok"' <<<"$health" && ok "base de données et Redis joignables" || block "API pas en bonne santé : docker compose logs api"
PUBLIC_IP=$(curl -fsS --max-time 5 https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')
for d in "$API_DOMAIN" "$ADMIN_DOMAIN"; do
  ip=$(getent ahostsv4 "$d" | awk 'NR==1{print $1}')
  [[ $ip == "$PUBLIC_IP" ]] && ok "DNS $d → ce serveur" || block "DNS : $d doit pointer vers $PUBLIC_IP (actuellement : ${ip:-aucun})"
done
if exp=$(echo | timeout 10 openssl s_client -servername "$API_DOMAIN" -connect "$API_DOMAIN:443" 2>/dev/null | openssl x509 -noout -enddate 2>/dev/null); then
  ok "certificat HTTPS valide (${exp#notAfter=})"
else
  block "HTTPS pas encore actif sur $API_DOMAIN (Caddy l'obtient seul dès que le DNS pointe ici)"
fi
[[ $(val NODE_ENV) == production || -z $(val NODE_ENV) ]] && ok "mode production" || block "NODE_ENV doit valoir production"
[[ $(val PAYMENTS_MOCK) != true ]] && ok "paiements simulés désactivés" || block "PAYMENTS_MOCK=true : les paiements seraient simulés"
[[ $(val CLIENT_CHECK) != off ]] && ok "versions des apps mobiles contrôlées (minimum client $(val MIN_APP_VERSION_PASSENGER || echo 1.0.0), chauffeur $(val MIN_APP_VERSION_DRIVER || echo 1.0.0))" || advise "CLIENT_CHECK=off : les vieilles versions des apps ne sont plus refusées (à réserver à un dépannage)"
[[ $(val ADMIN_2FA_REQUIRED) == true ]] && ok "double authentification exigée pour l'équipe" || advise "ADMIN_2FA_REQUIRED=true conseillé : sinon un mot de passe volé suffit pour le back-office"
[[ -s secrets/files-encryption.key ]] && ok "clé de chiffrement des documents présente" || block "secrets/files-encryption.key absente"
# lu dans ufw.conf (lisible par tous) : « ufw status » exige root et le bilan tourne sous « deploy »
grep -qs '^ENABLED=yes' /etc/ufw/ufw.conf && ok "pare-feu actif" || advise "pare-feu (ufw) inactif"

section "2. Connexion des usagers (SMS)"
sms=$(val SMS_PROVIDER)
case $sms in
  orange) has ORANGE_SMS_CLIENT_ID && has ORANGE_SMS_CLIENT_SECRET && ok "SMS via Orange" || block "SMS Orange : ORANGE_SMS_CLIENT_ID / ORANGE_SMS_CLIENT_SECRET manquants" ;;
  africastalking) has AT_USERNAME && has AT_API_KEY && ok "SMS via Africa's Talking" || block "SMS Africa's Talking : AT_USERNAME / AT_API_KEY manquants" ;;
  twilio) has TWILIO_ACCOUNT_SID && has TWILIO_AUTH_TOKEN && ok "SMS via Twilio" || block "SMS Twilio : identifiants manquants" ;;
  *) block "SMS_PROVIDER non configuré : les codes de connexion ne partent pas" ;;
esac

section "3. Paiements"
# chaque moyen actif : connexion de la marque (back-office « Moyens de paiement »), sinon clés du fichier .env
rows=$(psql_rows "select t.slug||'|'||(p->>'method')||'|'||(p->>'provider')||'|'||coalesce(c.enabled::text,'none')||'|'||coalesce(c.mode,'')||'|'||coalesce(c.\"lastTestOk\"::text,'')||'|'||coalesce(p->>'fallbackProvider','') from tenants t cross join jsonb_array_elements(t.\"paymentProviders\") p left join payment_connections c on c.\"tenantId\" = t.id and c.provider = p->>'provider' where t.active and (p->>'enabled')::boolean and p->>'method' <> 'cash'")
env_ok() {
  case $1 in
    cinetpay) has CINETPAY_API_KEY && has CINETPAY_SITE_ID ;;
    wave) has WAVE_API_KEY && has WAVE_WEBHOOK_SECRET ;;
    orange_money) has OM_CLIENT_ID && has OM_MERCHANT_KEY ;;
    airtel_money) has AIRTEL_CLIENT_ID && has AIRTEL_CLIENT_SECRET ;;
    *) return 1 ;;
  esac
}
while IFS='|' read -r slug m prov enabled mode tested fallback; do
  [[ -n $slug ]] || continue
  label="$slug / $m via $prov"
  if [[ $prov == mock ]]; then block "$label : fournisseur de simulation activé"
  elif [[ $enabled == true ]]; then
    if [[ $mode != live ]]; then block "$label : connexion en mode test (aucun paiement réel)"
    elif [[ $tested == false ]]; then block "$label : le dernier test de connexion a échoué"
    elif [[ -z $tested ]]; then advise "$label : connexion jamais testée (bouton « Tester la connexion »)"
    else ok "$label : connexion en production, test réussi"
    fi
  elif env_ok "$prov"; then ok "$label : clés du fichier .env"
  else block "$label : fournisseur non connecté (back-office > Moyens de paiement > Connexions)"
  fi
  [[ -n $fallback ]] && ok "$label : secours $fallback"
done <<< "$rows"
psql_q "select 1 from tenants t, jsonb_array_elements(t.\"paymentProviders\") p where t.active and (p->>'enabled')::boolean limit 1" | grep -q 1 || block "aucun moyen de paiement activé"
pending=$(psql_q "select count(*) from payments where provider = 'merchant_code' and status = 'processing' and \"updatedAt\" < now() - interval '1 hour'")
[[ ${pending:-0} -gt 0 ]] && advise "$pending paiement(s) par code marchand attendent une vérification depuis plus d'une heure" || true

section "3 bis. Envois automatiques (reversements, retraits, récompenses)"
methods=$(psql_q "select string_agg(distinct p->>'method', ',') from tenants t, jsonb_array_elements(t.\"paymentProviders\") p where (p->>'enabled')::boolean and t.active and p->>'method' <> 'cash'")
for m in ${methods//,/ }; do
  case $m in
    wave) { has WAVE_API_KEY || [[ $(psql_q "select count(*) from payment_connections where provider = 'wave' and enabled") -gt 0 ]]; } && ok "envois Wave automatiques" || advise "envois Wave : WAVE_API_KEY absent, reversements traités à la main" ;;
    airtel_money) { has AIRTEL_DISBURSEMENT_PIN && has AIRTEL_PIN_PUBLIC_KEY; } && ok "envois Airtel Money automatiques" || { has CINETPAY_TRANSFER_PASSWORD && ok "envois Airtel Money via CinetPay Transfert"; } || advise "envois Airtel Money : AIRTEL_DISBURSEMENT_PIN / AIRTEL_PIN_PUBLIC_KEY absents, reversements traités à la main" ;;
    *) has CINETPAY_TRANSFER_PASSWORD && ok "envois $m via CinetPay Transfert" || advise "envois $m : CINETPAY_TRANSFER_PASSWORD absent, reversements traités à la main" ;;
  esac
done
ok "plafonds : $(val AUTO_PAYOUT_MAX || true) par envoi, $(val AUTO_PAYOUT_DAILY_MAX || true) par commerçant et par jour (vides = 250 000 / 1 000 000)"
[[ $(val AIRTIME_PROVIDER) == reloadly ]] && has RELOADLY_CLIENT_ID && ok "récompenses envoyées automatiquement (Reloadly$([[ $(val RELOADLY_SANDBOX) == false ]] || echo ', bac à sable'))" || advise "récompenses : AIRTIME_PROVIDER=reloadly et clés Reloadly absents, crédits envoyés à la main"

section "4. Services de proximité (version 9)"
lm=$(psql_q "select count(*) from landmarks where active")
[[ ${lm:-0} -gt 0 ]] && ok "$lm quartiers et repères (USSD, SMS, pages de commande)" || block "aucun quartier : lancez les données initiales ou ajoutez-les dans « Services de proximité »"
if has USSD_WEBHOOK_SECRET; then
  ok "passerelle USSD/SMS protégée. Adresses à déclarer chez l'opérateur ou Africa's Talking :"
  for s in $(psql_q "select string_agg(slug, ',') from tenants where active" | tr ',' ' '); do
    echo "      USSD  https://$API_DOMAIN/api/v1/ussd/$s?key=$(val USSD_WEBHOOK_SECRET)"
    echo "      SMS   https://$API_DOMAIN/api/v1/sms/inbound/$s?key=$(val USSD_WEBHOOK_SECRET)"
  done
else
  block "USSD_WEBHOOK_SECRET absent : la passerelle USSD/SMS refuse tout en production"
fi
codes=$(psql_q "select count(*) from tenants where active and \"ussdCode\" is not null")
[[ ${codes:-0} -gt 0 ]] && ok "code USSD affiché aux clients" || advise "code USSD non renseigné (Marques → « Code USSD ») une fois attribué par l'opérateur"
offers=$(psql_q "select count(*) from seasonal_offers where active and \"endsAt\" > now()")
[[ ${offers:-0} -gt 0 ]] && advise "$offers offre(s) de saison d'exemple ouvertes : recalez dates et prix (Tabaski…)" || ok "offres de saison à jour"
[[ $(psql_q "select count(*) from catalog_items where \"vendorName\" like '%exemple%' and active") == 0 ]] && ok "catalogue gaz / eau personnalisé" || advise "catalogue gaz / eau : remplacez le dépôt d'exemple par vos vrais dépôts et prix"
[[ $(psql_q "select count(*) from lines where \"operatorName\" = 'Compagnie partenaire' and active") == 0 ]] && ok "lignes de cars associées à de vraies compagnies" || advise "lignes de cars d'exemple : indiquez les compagnies partenaires et leurs horaires"

section "5. Notifications et continuité"
[[ -s secrets/firebase-service-account.json ]] && ok "notifications push (Firebase)" || advise "clé Firebase absente : pas de notifications push (les SMS restent envoyés)"
last=$(find backups \( -name '*.dump' -o -name '*.sql.gz' \) -mtime -1 2>/dev/null | head -n1 || true)
[[ -n $last ]] && ok "sauvegarde de moins de 24 h ($last)" || advise "aucune sauvegarde récente dans $APP_DIR/backups"
[[ -n ${OFFSITE_REMOTE:-} ]] && ok "copie des sauvegardes hors du serveur ($OFFSITE_REMOTE)" || advise "sauvegardes hors site non configurées (scripts/backup-offsite.sh)"
free=$(df -Pm "$APP_DIR" | awk 'NR==2{print $4}')
[[ ${free:-0} -gt 5000 ]] && ok "espace disque libre : $((free / 1024)) Go" || advise "moins de 5 Go libres sur le disque"
case $(val CALLS_PROVIDER) in
  mock) block "CALLS_PROVIDER=mock : les appels masqués seraient simulés" ;;
  ""|none) advise "appels masqués désactivés (CALLS_PROVIDER)" ;;
  *) ok "appels masqués ($(val CALLS_PROVIDER))" ;;
esac
has DATA_REGION && ok "région d'hébergement déclarée : $(val DATA_REGION)" || advise "DATA_REGION vide : les apps affichent « non déclarée » ; indiquez le pays réel du serveur"
[[ $(val CORS_ORIGINS) == "*" || -z $(val CORS_ORIGINS) ]] && block "CORS_ORIGINS doit lister le domaine du back-office (l'API refuse de démarrer sinon)" || ok "CORS limité à $(val CORS_ORIGINS)"

echo
if [[ $blocking -eq 0 ]]; then
  printf '%s%s✅ Prêt pour la mise en service%s (%d point(s) conseillé(s))\n' "$green" "$bold" "$off" "$advised"
else
  printf '%s%s%d point(s) bloquant(s)%s, %d conseillé(s). Modifiez %s/backend.env puis : sudo -u deploy %s/scripts/deploy.sh %s\n' "$red" "$bold" "$blocking" "$off" "$advised" "$APP_DIR" "$APP_DIR" "${TAAGO_VERSION:-main}"
fi
[[ $STRICT == yes && $blocking -gt 0 ]] && exit 1
exit 0
