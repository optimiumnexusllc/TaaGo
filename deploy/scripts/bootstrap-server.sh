#!/usr/bin/env bash
# Prépare un serveur Ubuntu 22.04 / 24.04 neuf pour TaaGo. À lancer UNE fois, en root :
#   curl -fsSL https://raw.githubusercontent.com/optimiumnexusllc/TaaGo/main/deploy/scripts/bootstrap-server.sh -o bootstrap.sh
#   less bootstrap.sh                      # relisez avant d'exécuter
#   sudo DEPLOY_PUBKEY="ssh-ed25519 AAAA… github-actions" \
#        API_DOMAIN=api.taago.ml ADMIN_DOMAIN=admin.taago.ml ACME_EMAIL=tech@taago.ml \
#        bash bootstrap.sh
# Idempotent : peut être relancé sans dommage (ne régénère jamais un secret existant).
set -Eeuo pipefail

APP_DIR=${APP_DIR:-/opt/taago}
DEPLOY_USER=${DEPLOY_USER:-deploy}
SWAP_GB=${SWAP_GB:-2}
TZ_NAME=${TZ_NAME:-Africa/Bamako}

[[ $EUID -eq 0 ]] || { echo "À lancer en root (sudo)" >&2; exit 1; }
# lu dans un sous-shell : /etc/os-release définit aussi VERSION, ID… qui ne doivent pas fuir dans le script
OS_ID=$(. /etc/os-release && echo "$ID")
VERSION_CODENAME=$(. /etc/os-release && echo "$VERSION_CODENAME")
[[ $OS_ID == ubuntu ]] || { echo "Ubuntu requis (trouvé : $OS_ID)" >&2; exit 1; }
step() { printf '\n\033[1;32m▶ %s\033[0m\n' "$*"; }

step "Mises à jour et paquets de base"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get -yq upgrade
apt-get -yq install ca-certificates curl gnupg ufw fail2ban unattended-upgrades jq rclone cron
# serveur partagé avec d'autres sites (KEEP_TZ=yes) : on ne change pas son fuseau horaire
[[ ${KEEP_TZ:-no} == yes ]] || timedatectl set-timezone "$TZ_NAME" || true
# mises à jour de sécurité automatiques
dpkg-reconfigure -f noninteractive unattended-upgrades

step "Docker (dépôt officiel)"
if ! command -v docker >/dev/null; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $VERSION_CODENAME stable" > /etc/apt/sources.list.d/docker.list
  apt-get update -q
  apt-get -yq install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
# rotation des journaux des conteneurs
if [[ ! -f /etc/docker/daemon.json ]]; then
  echo '{ "log-driver": "json-file", "log-opts": { "max-size": "20m", "max-file": "5" }, "live-restore": true }' > /etc/docker/daemon.json
  systemctl restart docker
fi
systemctl enable --now docker

step "Utilisateur de déploiement « $DEPLOY_USER »"
id "$DEPLOY_USER" >/dev/null 2>&1 || adduser --disabled-password --gecos "" "$DEPLOY_USER"
usermod -aG docker "$DEPLOY_USER"
install -d -m 700 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "/home/$DEPLOY_USER/.ssh"
if [[ -n ${DEPLOY_PUBKEY:-} ]]; then
  touch "/home/$DEPLOY_USER/.ssh/authorized_keys"
  grep -qxF "$DEPLOY_PUBKEY" "/home/$DEPLOY_USER/.ssh/authorized_keys" || echo "$DEPLOY_PUBKEY" >> "/home/$DEPLOY_USER/.ssh/authorized_keys"
  chown "$DEPLOY_USER:$DEPLOY_USER" "/home/$DEPLOY_USER/.ssh/authorized_keys"; chmod 600 "/home/$DEPLOY_USER/.ssh/authorized_keys"
fi

step "SSH : connexion par clé uniquement"
# on ne coupe les mots de passe que si une clé permet déjà d'entrer (évite de s'enfermer dehors)
if [[ -s /root/.ssh/authorized_keys || -s /home/$DEPLOY_USER/.ssh/authorized_keys ]]; then
  # « 00- » : sshd garde la première valeur lue, et le 50-cloud-init.conf d'Ubuntu réactive les mots de passe
  rm -f /etc/ssh/sshd_config.d/60-taago.conf
  cat > /etc/ssh/sshd_config.d/00-taago.conf <<'CONF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
MaxAuthTries 4
CONF
  systemctl reload ssh 2>/dev/null || systemctl reload sshd
else
  echo "⚠ Aucune clé SSH installée : mots de passe laissés actifs. Ajoutez une clé puis relancez ce script."
fi

step "Pare-feu (SSH, HTTP, HTTPS) et fail2ban"
ufw default deny incoming
ufw default allow outgoing
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable
systemctl enable --now fail2ban

step "Mémoire d'échange (${SWAP_GB} Go)"
if ! swapon --show | grep -q .; then
  fallocate -l "${SWAP_GB}G" /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  sysctl -w vm.swappiness=10 >/dev/null; echo 'vm.swappiness=10' > /etc/sysctl.d/60-taago.conf
fi

step "Dossier de l'application $APP_DIR"
install -d -m 750 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "$APP_DIR" "$APP_DIR/scripts" "$APP_DIR/backups"
install -d -m 700 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "$APP_DIR/secrets"
if [[ ! -f $APP_DIR/.env ]]; then
  cat > "$APP_DIR/.env" <<ENV
IMAGE_PREFIX=ghcr.io/optimiumnexusllc
TAAGO_VERSION=main
API_DOMAIN=${API_DOMAIN:-api.taago.ml}
ADMIN_DOMAIN=${ADMIN_DOMAIN:-admin.taago.ml}
ACME_EMAIL=${ACME_EMAIL:-}
POSTGRES_PASSWORD=$(openssl rand -hex 24)
OFFSITE_REMOTE=
ENV
  chmod 600 "$APP_DIR/.env"
fi
[[ -f $APP_DIR/secrets/files-encryption.key ]] || openssl rand -hex 32 > "$APP_DIR/secrets/files-encryption.key"
chmod 600 "$APP_DIR/secrets/files-encryption.key"
if [[ ! -f $APP_DIR/backend.env ]]; then
  # gabarit minimal : complétez les clés SMS, paiement, appels (modèle : backend/.env.example du dépôt)
  cat > "$APP_DIR/backend.env" <<ENV
NODE_ENV=production
PORT=3000
JWT_SECRET=$(openssl rand -hex 48)
CORS_ORIGINS=https://${ADMIN_DOMAIN}
PAYMENTS_MOCK=false
CALLS_PROVIDER=none
ADMIN_2FA_REQUIRED=true
DATA_REGION=
SEED_SUPERADMIN_EMAIL=
SEED_SUPERADMIN_PASSWORD=
ENV
  chmod 600 "$APP_DIR/backend.env"
fi
chown -R "$DEPLOY_USER:$DEPLOY_USER" "$APP_DIR"
# clé lisible par le groupe 1000 (« node », utilisateur du conteneur de l'API) : sinon erreur 500 au chiffrement
chgrp 1000 "$APP_DIR/secrets/files-encryption.key" && chmod 640 "$APP_DIR/secrets/files-encryption.key"

step "Copie hors serveur des sauvegardes (chaque nuit à 3 h 30)"
echo "30 3 * * * $DEPLOY_USER $APP_DIR/scripts/backup-offsite.sh >> $APP_DIR/backup-offsite.log 2>&1" > /etc/cron.d/taago-backup
chmod 644 /etc/cron.d/taago-backup

cat <<FIN

✅ Serveur prêt.

Il reste à faire, une seule fois :
  1. Déposer la clé Firebase : $APP_DIR/secrets/firebase-service-account.json (droits 600, voir SECURITY.md)
  2. Compléter $APP_DIR/backend.env (SMS, paiements, appels, SEED_SUPERADMIN_*)
  3. Faire pointer les DNS de ${API_DOMAIN:-api…} et ${ADMIN_DOMAIN:-admin…} vers ce serveur
  4. Lancer le workflow « Déploiement » sur GitHub (ou pousser sur main)
  5. Créer le superadmin : cd $APP_DIR && docker compose exec api node dist/database/seed.js
  6. Facultatif : rclone config (remote « offsite »), puis OFFSITE_REMOTE=offsite:taago-backups dans $APP_DIR/.env
FIN
