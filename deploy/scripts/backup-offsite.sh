#!/usr/bin/env bash
# Copie chiffrée des sauvegardes hors du serveur (stockage objet compatible S3, autre serveur…)
# avec rclone. Planifié chaque nuit par bootstrap-server.sh (cron).
#   Configuration une fois : rclone config   (remote nommé « offsite », de préférence chiffré « crypt »)
#   Variables (dans /opt/taago/.env) : OFFSITE_REMOTE=offsite:taago-backups
set -Eeuo pipefail
APP_DIR=${APP_DIR:-/opt/taago}
# shellcheck disable=SC1091
source "$APP_DIR/.env"
REMOTE=${OFFSITE_REMOTE:-}
[[ -n $REMOTE ]] || { echo "OFFSITE_REMOTE non défini : copie hors serveur désactivée"; exit 0; }
command -v rclone >/dev/null || { echo "rclone absent : apt install rclone" >&2; exit 1; }
rclone copy "$APP_DIR/backups" "$REMOTE/$(hostname)" --min-age 1m --transfers 2 --log-level NOTICE
# contrôle d'intégrité : la dernière sauvegarde quotidienne doit être lisible
latest=$(find "$APP_DIR/backups/last" -name '*.sql.gz' -printf '%T@ %p\n' 2>/dev/null | sort -rn | head -n1 | cut -d' ' -f2-)
if [[ -n $latest ]]; then gzip -t "$latest" && echo "Dernière sauvegarde valide : $latest"; fi
