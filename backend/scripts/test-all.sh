#!/usr/bin/env bash
# Lance les tests unitaires puis toutes les suites de bout en bout contre une API locale fraîchement démarrée.
set -euo pipefail
cd "$(dirname "$0")/.."
export OTP_DEV_FIXED_CODE=${OTP_DEV_FIXED_CODE:-123456} STORE_REVIEW_ACCOUNTS='+22370000099:482915,+22360000099:482915' PAYMENTS_MOCK=true LONG_STOP_MINUTES=0.05 NO_SHOW_WAIT_MINUTES=0.02 CALLS_PROVIDER=mock FACE_MATCH_PROVIDER=mock
export RESTART_CMD="bash scripts/restart-api.sh"
# comme les vraies apps, les suites envoient « X-Client: passenger/1.0.0 (android) » (voir test/client-mobile.js)
export NODE_OPTIONS="--require $PWD/test/client-mobile.js ${NODE_OPTIONS:-}"
# ancienne clé de signature acceptée en vérification : e2e-acces.js teste le changement de clé sans déconnexion
export JWT_SECRET_PREVIOUS=${JWT_SECRET_PREVIOUS:-$(openssl rand -hex 24)}
[ -n "${SKIP_UNIT:-}" ] || node --test test/unit/*.test.js
# configuration de test : faux serveur Firebase local + secret Wave
eval "$(node -e '
const { generateKeyPairSync } = require("crypto");
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
const sa = JSON.stringify({ client_email: "test@taago.iam", private_key: privateKey, project_id: "taago-test" });
const q = (s) => "\x27" + s.replace(/\x27/g, "\x27\\\x27\x27") + "\x27";
console.log("export FCM_SERVICE_ACCOUNT_JSON=" + q(sa));
console.log("export FCM_TEST_PUBLIC_KEY=" + q(publicKey));
')"
# isolation : aucun chauffeur d'une suite précédente ne reste en ligne (base de TEST uniquement)
reset() {
  for pat in 'geo:*' 'online:*' 'busy:*' 'drv:*' 'drvride:*' 'drvnext:*' 'chainlock:*' 'offerchain:*' 'drvdest:*' 'throttle:*' 'adminfail:*' 'otpcool:*' 'otphour:*' 'comp:*' 'codefail:*' 'fleetjoin:*' 'fleetchg:*' 'fleetsms:*' 'prospinv:*' 'prospinvday:*' 'shopdisp:*' 'lock:shops' 'shoprate:*' 'shopsms:*' 'perm:*'; do
    redis-cli --scan --pattern "$pat" | xargs -r redis-cli del >/dev/null
  done
  psql "$DATABASE_URL" -qc 'update drivers set online = false' >/dev/null 2>&1 || true
  # suites historiques : selfie et vérification du permis désactivés (testés par e2e-trust)
  psql "$DATABASE_URL" -qc "update tenants set features = features || '{\"driverSelfie\":false,\"licenseCheck\":false,\"riderSelfie\":false,\"strictOnboarding\":false}'::jsonb" >/dev/null 2>&1 || true
}
export FILES_ENCRYPTION_KEY=$(openssl rand -hex 32)
export AUTO_PAYOUT_MAX=30000 AUTO_PAYOUT_DAILY_MAX=50000 FREIGHT_SILENCE_DRIVER_MIN=0.02 FREIGHT_SILENCE_SHIPPER_MIN=0.04
export SHOPS_TICK_MS=2000
export FCM_TOKEN_URL=http://localhost:4555/token FCM_SEND_URL=http://localhost:4555/send WAVE_WEBHOOK_SECRET=test-wave-secret
reset && bash scripts/restart-api.sh && node test/e2e-ride-flow.js
reset && bash scripts/restart-api.sh && node test/e2e-features.js
reset && bash scripts/restart-api.sh && node test/e2e-hardening.js
reset && bash scripts/restart-api.sh && node test/e2e-fraud.js
reset && bash scripts/restart-api.sh && node test/e2e-security.js
reset && bash scripts/restart-api.sh && node test/e2e-trust.js
reset && bash scripts/restart-api.sh && node test/e2e-logistics.js
reset && bash scripts/restart-api.sh && node test/e2e-cod.js
reset && bash scripts/restart-api.sh && node test/e2e-v9.js
reset && bash scripts/restart-api.sh && node test/e2e-auto.js
reset && bash scripts/restart-api.sh && node test/e2e-payments.js
reset && bash scripts/restart-api.sh && node test/e2e-audit.js
reset && bash scripts/restart-api.sh && node test/e2e-mali.js
reset && bash scripts/restart-api.sh && node test/e2e-workflows.js
reset && bash scripts/restart-api.sh && node test/e2e-partner-tools.js
reset && bash scripts/restart-api.sh && node test/e2e-shops.js
reset && bash scripts/restart-api.sh && node test/e2e-rbac.js
reset && bash scripts/restart-api.sh && node test/e2e-rides.js
reset && bash scripts/restart-api.sh && node test/e2e-acces.js
