#!/usr/bin/env bash
# Revient à une version déjà déployée (par défaut : l'avant-dernière de releases.log).
#   scripts/rollback.sh            → version précédente
#   scripts/rollback.sh v1.3.2     → version précise
# Les images restent en cache sur le serveur : aucun accès au registre nécessaire.
# Le code revient en arrière, pas la base. Si une migration doit être annulée :
# scripts/restore.sh backups/predeploy/<sauvegarde prise avant le déploiement>.
set -Eeuo pipefail
APP_DIR=${APP_DIR:-/opt/taago}
cd "$APP_DIR"
TARGET=${1:-$(awk '{print $2}' releases.log 2>/dev/null | tail -n 2 | head -n 1)}
[[ -n $TARGET ]] || { echo "Aucune version précédente connue (releases.log vide)" >&2; exit 1; }
echo "Retour à $TARGET…"
exec "$APP_DIR/scripts/deploy.sh" "$TARGET"
