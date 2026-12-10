#!/bin/sh
# Écrit la configuration d'exécution du back-office à partir des variables d'environnement.
# Exécuté automatiquement par l'image nginx officielle avant le démarrage du serveur.
set -eu
api_url=$(printf '%s' "${API_URL:-}" | tr -cd 'A-Za-z0-9:/._-')
version=$(printf '%s' "${APP_VERSION:-dev}" | tr -cd 'A-Za-z0-9._-')
cat > /usr/share/nginx/html/config.js <<JS
window.__APP_CONFIG__ = { apiUrl: "${api_url}", version: "${version}" };
JS
echo "back-office : API=${api_url:-même origine}, version=${version}"
