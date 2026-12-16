#!/usr/bin/env bash
# ┌───────────────────────────────────────────────────────────────────────────┐
# │  TaaGo — installation TOUT-EN-UN sur un serveur Ubuntu 22.04 / 24.04     │
# │  Serveur neuf → plateforme en ligne (API, back-office, base, HTTPS,        │
# │  sauvegardes, pare-feu) en une commande, ~10 minutes.                      │
# └───────────────────────────────────────────────────────────────────────────┘
#
#   curl -fsSL https://raw.githubusercontent.com/optimiumnexusllc/TaaGo/main/deploy/install.sh -o install.sh
#   less install.sh                       # relisez toujours un script avant de le lancer en root
#   sudo bash install.sh                  # questions posées à l'écran
#
# Sans questions (automatisation) : variables d'environnement
#   sudo API_DOMAIN=api.taago.ml ADMIN_DOMAIN=admin.taago.ml ACME_EMAIL=tech@taago.ml \
#        ADMIN_EMAIL=admin@taago.ml GHCR_TOKEN=ghp_… bash install.sh --yes
#
# Options : --yes (aucune question) · --version v1.2.0 (défaut : main) · --ref <branche du dépôt>
#           --firebase /chemin/cle.json · --sans-ci (ne prépare pas le déploiement continu GitHub)
#           --proxy-partage : serveur partagé avec d'autres plateformes ; TaaGo n'ouvre aucun port et passe
#             par le Caddy frontal commun /opt/edge (deploy/proxy-partage). Choisi d'office si 80/443 sont déjà pris
#             par un autre programme ; le fuseau horaire du serveur n'est alors pas modifié.
# Relancer le script met à jour la configuration et la version sans toucher aux données ni aux secrets.
set -Eeuo pipefail

REPO=${REPO:-optimiumnexusllc/TaaGo}
REF=${REF:-main}
APP_DIR=${APP_DIR:-/opt/taago}
VERSION=${VERSION:-main}
ASSUME_YES=no
WITH_CI=yes
SHARED=${PROXY_PARTAGE:-no}
FIREBASE_FILE=${FIREBASE_FILE:-}
while (($#)); do
  case $1 in
    --yes|-y) ASSUME_YES=yes ;;
    --version) VERSION=$2; shift ;;
    --ref) REF=$2; shift ;;
    --firebase) FIREBASE_FILE=$2; shift ;;
    --sans-ci) WITH_CI=no ;;
    --proxy-partage) SHARED=yes ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    *) echo "Option inconnue : $1" >&2; exit 2 ;;
  esac; shift
done

bold=$'\033[1m'; green=$'\033[1;32m'; yellow=$'\033[1;33m'; red=$'\033[1;31m'; off=$'\033[0m'
step() { printf '\n%s━━ %s%s\n' "$green" "$*" "$off"; }
warn() { printf '%s⚠ %s%s\n' "$yellow" "$*" "$off"; }
die() { printf '%s✗ %s%s\n' "$red" "$*" "$off" >&2; exit 1; }
trap 'die "Échec ligne $LINENO. Corrigez puis relancez : le script reprend là où il en était."' ERR

ask() { # ask VAR "question" "défaut"
  local var=$1 q=$2 def=${3:-} val=${!1:-}
  if [[ -z $val && $ASSUME_YES == no && -t 0 ]]; then read -r -p "$q${def:+ [$def]} : " val; fi
  val=${val:-$def}
  [[ -n $val ]] || die "$var est requis (variable d'environnement ou réponse)"
  printf -v "$var" '%s' "$val"
}
valid_domain() { [[ $1 =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$ ]]; }
setkv() { # setkv fichier CLÉ valeur : ajoute ou remplace
  if grep -q "^$2=" "$1"; then sed -i "s|^$2=.*|$2=$3|" "$1"; else echo "$2=$3" >> "$1"; fi
}

[[ $EUID -eq 0 ]] || die "Lancez en root : sudo bash install.sh"
# lu dans un sous-shell : /etc/os-release définit VERSION (« 24.04.5 LTS… ») et écraserait la version à installer
OS_ID=$(. /etc/os-release && echo "$ID")
[[ $OS_ID == ubuntu ]] || die "Ubuntu requis (trouvé : $OS_ID)"
[[ $VERSION =~ ^[A-Za-z0-9._-]+$ ]] || die "Version invalide : $VERSION"

printf '%s\n  TaaGo — installation tout-en-un%s\n  dépôt %s@%s · version %s · dossier %s\n' "$bold" "$off" "$REPO" "$REF" "$VERSION" "$APP_DIR"

# ─────────────────────────────────────────────────────────── 1. paramètres
step "1/8 Paramètres"
EXISTING_ENV="$APP_DIR/.env"
if [[ -f $EXISTING_ENV ]]; then
  : "${API_DOMAIN:=$(sed -n 's/^API_DOMAIN=//p' "$EXISTING_ENV")}"
  : "${ADMIN_DOMAIN:=$(sed -n 's/^ADMIN_DOMAIN=//p' "$EXISTING_ENV")}"
  : "${ACME_EMAIL:=$(sed -n 's/^ACME_EMAIL=//p' "$EXISTING_ENV")}"
fi
ask API_DOMAIN "Nom de domaine de l'API" "api.taago.ml"
ask ADMIN_DOMAIN "Nom de domaine du back-office" "admin.taago.ml"
ask ACME_EMAIL "E-mail pour les certificats HTTPS (alertes d'expiration)" "tech@${API_DOMAIN#*.}"
ask ADMIN_EMAIL "E-mail du super-administrateur" "admin@${API_DOMAIN#*.}"
valid_domain "$API_DOMAIN" || die "Domaine invalide : $API_DOMAIN"
valid_domain "$ADMIN_DOMAIN" || die "Domaine invalide : $ADMIN_DOMAIN"
PUBLIC_IP=$(curl -fsS --max-time 5 https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')
echo "Adresse IP publique : $PUBLIC_IP"
# serveur déjà occupé (autre site sur 80/443, hors Caddy de TaaGo) : mode proxy partagé obligatoire
grep -q '^PROXY_PARTAGE=oui' "$EXISTING_ENV" 2>/dev/null && SHARED=yes
if [[ $SHARED != yes ]] && ss -Htln '( sport = :80 or sport = :443 )' 2>/dev/null | grep -q . \
   && ! docker ps --format '{{.Names}}' 2>/dev/null | grep -qx 'taago-caddy-1'; then
  warn "Les ports 80/443 sont déjà utilisés par un autre programme : passage en mode proxy partagé"
  SHARED=yes
fi
[[ $SHARED == yes ]] && echo "Mode : proxy partagé (Caddy frontal commun dans /opt/edge)"

# ─────────────────────────────────────────────────────────── 2. fichiers du dépôt
step "2/8 Téléchargement de la configuration ($REPO@$REF)"
RAW="https://raw.githubusercontent.com/$REPO/$REF"
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
for f in deploy/docker-compose.prod.yml deploy/Caddyfile deploy/server.env.example \
         deploy/scripts/bootstrap-server.sh deploy/scripts/deploy.sh deploy/scripts/smoke-test.sh \
         deploy/scripts/rollback.sh deploy/scripts/restore.sh deploy/scripts/backup-offsite.sh backend/.env.example \
         deploy/docker-compose.proxy-partage.yml deploy/proxy-partage/docker-compose.yml deploy/proxy-partage/Caddyfile \
         deploy/proxy-partage/edge.sh deploy/proxy-partage/modeles/taago.caddy deploy/proxy-partage/modeles/taago-site.caddy \
         deploy/proxy-partage/modeles/site-existant-https.caddy deploy/scripts/mise-en-service.sh; do
  mkdir -p "$TMP/$(dirname "$f")"
  curl -fsSL --retry 3 "$RAW/$f" -o "$TMP/$f" || die "Téléchargement impossible : $RAW/$f"
done
echo "✓ $(find "$TMP" -type f | wc -l) fichiers"

# ─────────────────────────────────────────────────────────── 3. serveur
step "3/8 Sécurisation du serveur (Docker, pare-feu, SSH, mises à jour automatiques)"
BOOT_LOG=/var/log/taago-bootstrap.log
# serveur partagé : on garde son fuseau horaire (les tâches planifiées des autres sites en dépendent)
KEEP_TZ=$([[ $SHARED == yes ]] && echo yes || echo no)
if ! API_DOMAIN=$API_DOMAIN ADMIN_DOMAIN=$ADMIN_DOMAIN ACME_EMAIL=$ACME_EMAIL APP_DIR=$APP_DIR DEPLOY_PUBKEY=${DEPLOY_PUBKEY:-} KEEP_TZ=$KEEP_TZ \
     bash "$TMP/deploy/scripts/bootstrap-server.sh" > "$BOOT_LOG" 2>&1; then
  tail -n 25 "$BOOT_LOG" >&2; die "Préparation du serveur en échec (journal complet : $BOOT_LOG)"
fi
grep -E '▶|⚠' "$BOOT_LOG" | sed 's/\x1b\[[0-9;]*m//g' || true

# ─────────────────────────────────────────────────────────── 4. configuration
step "4/8 Configuration de l'application"
install -m 640 -o deploy -g deploy "$TMP/deploy/docker-compose.prod.yml" "$APP_DIR/docker-compose.yml"
install -m 640 -o deploy -g deploy "$TMP/deploy/Caddyfile" "$APP_DIR/Caddyfile"
install -m 750 -o deploy -g deploy "$TMP"/deploy/scripts/*.sh "$APP_DIR/scripts/"
install -m 640 -o deploy -g deploy "$TMP/backend/.env.example" "$APP_DIR/backend.env.reference"
ENVF="$APP_DIR/.env"
setkv "$ENVF" IMAGE_PREFIX "ghcr.io/${REPO%%/*}"
setkv "$ENVF" API_DOMAIN "$API_DOMAIN"
setkv "$ENVF" ADMIN_DOMAIN "$ADMIN_DOMAIN"
setkv "$ENVF" ACME_EMAIL "$ACME_EMAIL"
if [[ $SHARED == yes ]]; then
  # TaaGo sans port ouvert : le Caddy frontal /opt/edge le joint par le réseau Docker « edge »
  install -m 640 -o deploy -g deploy "$TMP/deploy/docker-compose.proxy-partage.yml" "$APP_DIR/docker-compose.proxy-partage.yml"
  setkv "$ENVF" PROXY_PARTAGE oui
  setkv "$ENVF" COMPOSE_FILE docker-compose.yml:docker-compose.proxy-partage.yml
  ACME_EMAIL=$ACME_EMAIL bash "$TMP/deploy/proxy-partage/edge.sh" installer
  sed -e "s/__API_DOMAIN__/$API_DOMAIN/g; s/__ADMIN_DOMAIN__/$ADMIN_DOMAIN/g" "$TMP/deploy/proxy-partage/modeles/taago.caddy" > "$TMP/taago.caddy"
  # site vitrine facultatif sur le domaine principal (SITE_DOMAIN=taago.ml ; www y redirige)
  if [[ -n ${SITE_DOMAIN:-} ]]; then
    valid_domain "$SITE_DOMAIN" || die "Domaine du site vitrine invalide : $SITE_DOMAIN"
    printf '\n' >> "$TMP/taago.caddy"
    sed -e "s/__SITE_DOMAIN__/$SITE_DOMAIN/g" "$TMP/deploy/proxy-partage/modeles/taago-site.caddy" >> "$TMP/taago.caddy"
  fi
else
  sed -i '/^PROXY_PARTAGE=/d; /^COMPOSE_FILE=/d' "$ENVF"
fi

BE="$APP_DIR/backend.env"
# valeurs sûres par défaut : rien de simulé en production, chaque service s'active une fois ses clés renseignées
grep -q '^SEED_SUPERADMIN_PASSWORD=.\+' "$BE" || { ADMIN_PASSWORD=$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-20); setkv "$BE" SEED_SUPERADMIN_PASSWORD "$ADMIN_PASSWORD"; }
setkv "$BE" SEED_SUPERADMIN_EMAIL "$ADMIN_EMAIL"
# région d'hébergement affichée aux usagers : seulement si vous la déclarez (DATA_REGION=… à l'appel du script),
# jamais devinée : un serveur hébergé hors du pays ne doit pas annoncer « hébergé au Mali »
grep -q '^DATA_REGION=.\+' "$BE" || { [[ -n ${DATA_REGION:-} ]] && setkv "$BE" DATA_REGION "$DATA_REGION"; } || true
grep -q '^CORS_ORIGINS=.\+' "$BE" || setkv "$BE" CORS_ORIGINS "https://$ADMIN_DOMAIN"
grep -q '^CALLS_PROVIDER=' "$BE" || setkv "$BE" CALLS_PROVIDER none
grep -q '^FACE_MATCH_PROVIDER=' "$BE" || setkv "$BE" FACE_MATCH_PROVIDER manual
grep -q '^PAYMENTS_MOCK=' "$BE" || setkv "$BE" PAYMENTS_MOCK false
# passerelle USSD / SMS entrants (version 9) : secret partagé avec l'opérateur ou Africa's Talking
grep -q '^USSD_WEBHOOK_SECRET=.\+' "$BE" || setkv "$BE" USSD_WEBHOOK_SECRET "$(openssl rand -hex 20)"
chown deploy:deploy "$BE"; chmod 600 "$BE"

SA="$APP_DIR/secrets/firebase-service-account.json"
if [[ -n $FIREBASE_FILE ]]; then
  [[ -f $FIREBASE_FILE ]] || die "Clé Firebase introuvable : $FIREBASE_FILE"
  install -m 600 -o deploy -g deploy "$FIREBASE_FILE" "$SA"; echo "✓ clé Firebase installée"
elif [[ ! -f $SA ]]; then
  install -m 600 -o deploy -g deploy /dev/null "$SA"
  warn "Pas de clé Firebase : notifications push désactivées (à ajouter plus tard, voir SECURITY.md)"
fi
# secrets montés dans le conteneur de l'API, qui tourne sous l'utilisateur « node » (gid 1000) :
# lecture par ce groupe, sinon la double authentification et les documents chiffrés échouent (erreur 500)
chgrp 1000 "$APP_DIR/secrets/files-encryption.key" "$SA" && chmod 640 "$APP_DIR/secrets/files-encryption.key" "$SA"
echo "✓ configuration écrite dans $APP_DIR"

# ─────────────────────────────────────────────────────────── 5. registre d'images
step "5/8 Accès aux images (ghcr.io)"
if [[ -n ${GHCR_TOKEN:-} ]]; then
  sudo -u deploy docker login ghcr.io -u "${GHCR_USER:-${REPO%%/*}}" --password-stdin <<< "$GHCR_TOKEN" >/dev/null && echo "✓ connecté à ghcr.io"
elif ! sudo -u deploy docker manifest inspect "ghcr.io/${REPO%%/*}/taago-api:$VERSION" >/dev/null 2>&1; then
  die "Image ghcr.io/${REPO%%/*}/taago-api:$VERSION inaccessible. Rendez les paquets publics (GitHub → Packages → Package settings) ou fournissez GHCR_TOKEN (jeton avec read:packages)."
else
  echo "✓ images publiques accessibles"
fi

# ─────────────────────────────────────────────────────────── 6. déploiement
step "6/8 Déploiement de la version $VERSION (sauvegarde, bascule, contrôles)"
sudo -u deploy APP_DIR="$APP_DIR" SEED_AVANT_CONTROLES=yes "$APP_DIR/scripts/deploy.sh" "$VERSION"
EDGE_STARTED=yes
if [[ $SHARED == yes ]]; then
  # le site TaaGo n'est ajouté qu'une fois l'API et la console en ligne sur le réseau « edge »
  bash /opt/edge/edge.sh site "$TMP/taago.caddy"
  bash /opt/edge/edge.sh demarrer || { EDGE_STARTED=no; warn "Caddy frontal non démarré : ports 80/443 encore pris (voir le résumé)"; }
fi

# ─────────────────────────────────────────────────────────── 7. données initiales
step "7/8 Données initiales (marque TaaGo Mali, Bamako, super-administrateur)"
(cd "$APP_DIR" && sudo -u deploy docker compose --env-file .env exec -T api node dist/database/seed.js) | tail -3

# ─────────────────────────────────────────────────────────── 8. déploiement continu
SECRETS_FILE=/root/taago-secrets-github.txt
if [[ $WITH_CI == yes ]]; then
  step "8/8 Déploiement continu depuis GitHub"
  KEY=/root/.ssh/taago_github_deploy
  if [[ ! -f $KEY ]]; then
    install -d -m 700 /root/.ssh
    ssh-keygen -q -t ed25519 -N "" -C "github-actions-taago@$(hostname)" -f "$KEY"
    AUTH=/home/deploy/.ssh/authorized_keys
    touch "$AUTH"; grep -qF "$(cat "$KEY.pub")" "$AUTH" || cat "$KEY.pub" >> "$AUTH"
    chown deploy:deploy "$AUTH"; chmod 600 "$AUTH"
  fi
  {
    echo "# Secrets à créer dans GitHub → $REPO → Settings → Environments → (staging ou production)"
    echo "# PUIS SUPPRIMEZ CE FICHIER : shred -u $SECRETS_FILE"
    echo; echo "SSH_HOST = $PUBLIC_IP"; echo "SSH_USER = deploy"
    echo; echo "SSH_KNOWN_HOSTS ="; ssh-keyscan -t ed25519 localhost 2>/dev/null | sed "s/^localhost/$PUBLIC_IP/"
    echo; echo "SSH_PRIVATE_KEY ="; cat "$KEY"
    echo; echo "# Variables de l'environnement : API_URL = https://$API_DOMAIN · ADMIN_URL = https://$ADMIN_DOMAIN"
  } > "$SECRETS_FILE"
  chmod 600 "$SECRETS_FILE"
  echo "✓ clé de déploiement créée ; valeurs à copier dans GitHub : $SECRETS_FILE"
else
  step "8/8 Déploiement continu : ignoré (--sans-ci)"
fi

# ─────────────────────────────────────────────────────────── résumé
DNS_OK=no
[[ $(getent ahostsv4 "$API_DOMAIN" | awk 'NR==1{print $1}') == "$PUBLIC_IP" ]] && DNS_OK=yes
cat <<FIN

${green}${bold}✅ TaaGo est installé et en ligne sur ce serveur.${off}

  Back-office      https://$ADMIN_DOMAIN
  API              https://$API_DOMAIN
  Super-admin      $ADMIN_EMAIL
FIN
if [[ -n ${ADMIN_PASSWORD:-} ]]; then
  echo "  Mot de passe     ${bold}$ADMIN_PASSWORD${off}   ← notez-le maintenant : il ne sera plus affiché"
  echo "                   (activez ensuite la double authentification dans « Équipe & audit »)"
fi
cat <<FIN

${bold}À faire${off}
FIN
[[ ${EDGE_STARTED:-yes} == yes ]] || echo "  • Proxy partagé : libérez les ports 80/443 puis lancez  sudo bash /opt/edge/edge.sh demarrer  (DEPLOIEMENT.md, « Proxy partagé »)"
[[ $DNS_OK == yes ]] || echo "  • DNS : créez deux enregistrements A → $PUBLIC_IP pour $API_DOMAIN et $ADMIN_DOMAIN (HTTPS automatique ensuite)"
cat <<FIN
  • SMS : renseignez SMS_PROVIDER et ses clés dans $APP_DIR/backend.env (modèle : backend.env.reference),
          sinon les codes de connexion des apps ne partent pas
  • Paiements Orange Money / Moov Money / Wave, appels masqués : mêmes fichier et procédure
  • Puis appliquez : sudo -u deploy $APP_DIR/scripts/deploy.sh $VERSION
  • Commande sans smartphone : déclarez chez l'opérateur USSD les adresses données par le bilan ci-dessous
  • Bilan complet avant l'ouverture au public : sudo -u deploy $APP_DIR/scripts/mise-en-service.sh
FIN
[[ $WITH_CI == yes ]] && echo "  • GitHub : copiez $SECRETS_FILE dans les secrets de l'environnement, puis supprimez-le (voir DEPLOIEMENT.md)"
echo
echo
echo "${bold}Bilan de mise en service${off}"
sudo -u deploy env APP_DIR="$APP_DIR" "$APP_DIR/scripts/mise-en-service.sh" || true
echo
echo "Journal : $APP_DIR/deploy.log · Retour arrière : sudo -u deploy $APP_DIR/scripts/rollback.sh"
