#!/usr/bin/env bash
# Redémarre l'API locale (utilisé par les tests de reprise)
pkill -f "node dist/main.js" || true
sleep 1
(node dist/main.js >> "${API_LOG:-/tmp/api.log}" 2>&1 &)
for i in $(seq 1 30); do curl -sf localhost:${PORT:-3000}/health/ready >/dev/null && exit 0; sleep 1; done
echo "API non disponible" >&2; exit 1
