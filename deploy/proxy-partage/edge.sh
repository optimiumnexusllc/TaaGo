#!/usr/bin/env bash
# Caddy frontal partagé : un seul programme ouvre les ports 80/443 et sert plusieurs plateformes.
#
#   sudo bash edge.sh installer               crée /opt/edge et le réseau Docker « edge » (sans démarrer)
#   sudo bash edge.sh site <fichier.caddy>    ajoute ou remplace un site (sites/<nom>.caddy), vérifie, recharge
#   sudo bash edge.sh reseau <réseau>         relie le Caddy frontal au réseau Docker d'un site existant
#   sudo bash edge.sh demarrer                démarre le Caddy frontal si les ports 80/443 sont libres
#   sudo bash edge.sh verifier                vérifie la configuration (sans rien changer)
#   sudo bash edge.sh etat                    sites, réseaux, conteneur, ports
#
# Variables : EDGE_DIR (défaut /opt/edge), ACME_EMAIL (adresse pour Let's Encrypt).
# Idempotent : relancer une commande ne casse rien et ne supprime aucun site.
set -Eeuo pipefail

EDGE_DIR=${EDGE_DIR:-/opt/edge}
SRC=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
IMAGE=caddy:2-alpine

die() { printf '✗ %s\n' "$*" >&2; exit 1; }
ok() { printf '✓ %s\n' "$*"; }
[[ $EUID -eq 0 ]] || die "Lancez en root : sudo bash edge.sh $*"
command -v docker >/dev/null || die "Docker n'est pas installé"

running() { [[ $(docker inspect -f '{{.State.Running}}' edge-caddy 2>/dev/null) == true ]]; }
compose() { (cd "$EDGE_DIR" && docker compose "$@"); }

# processus ou conteneur qui tient un port (vide si libre)
holder() {
  local line
  line=$(ss -Htlpn "( sport = :$1 )" 2>/dev/null | head -n 1)
  [[ -z $line ]] && return 0
  if [[ $line == *docker-proxy* ]]; then
    docker ps --format '{{.Names}} {{.Ports}}' | awk -v p=":$1->" 'index($0, p) {print $1; exit}'
  else
    sed -E 's/.*users:\(\("([^"]+)".*/\1/' <<< "$line"
  fi
}

# adresse Let's Encrypt : variable d'environnement, sinon celle enregistrée dans /opt/edge/.env
acme_email() { [[ -n ${ACME_EMAIL:-} ]] && { echo "$ACME_EMAIL"; return; }; sed -n 's/^ACME_EMAIL=//p' "$EDGE_DIR/.env" 2>/dev/null; }

verifier() {
  if running; then
    docker exec edge-caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
  else
    docker run --rm -v "$EDGE_DIR/Caddyfile:/etc/caddy/Caddyfile:ro" -v "$EDGE_DIR/sites:/etc/caddy/sites:ro" \
      -e "ACME_EMAIL=$(acme_email)" "$IMAGE" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
  fi
}

recharger() {
  verifier || die "Configuration refusée par Caddy : rien n'a été rechargé"
  if running; then
    docker exec edge-caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
    ok "Caddy frontal rechargé, sans coupure"
  else
    ok "Configuration valide (Caddy frontal pas encore démarré)"
  fi
}

installer() {
  install -d -m 755 "$EDGE_DIR" "$EDGE_DIR/sites" "$EDGE_DIR/modeles"
  install -m 644 "$SRC/docker-compose.yml" "$EDGE_DIR/docker-compose.yml"
  install -m 644 "$SRC/Caddyfile" "$EDGE_DIR/Caddyfile"
  install -m 644 "$SRC"/modeles/*.caddy "$EDGE_DIR/modeles/"
  install -m 750 "$SRC/edge.sh" "$EDGE_DIR/edge.sh"
  touch "$EDGE_DIR/.env"
  [[ -n $(acme_email) ]] || die "Indiquez l'adresse pour Let's Encrypt : ACME_EMAIL=vous@domaine bash edge.sh installer"
  if [[ -n ${ACME_EMAIL:-} ]]; then
    if grep -q '^ACME_EMAIL=' "$EDGE_DIR/.env"; then sed -i "s|^ACME_EMAIL=.*|ACME_EMAIL=$ACME_EMAIL|" "$EDGE_DIR/.env"
    else echo "ACME_EMAIL=$ACME_EMAIL" >> "$EDGE_DIR/.env"; fi
  fi
  docker network inspect edge >/dev/null 2>&1 || docker network create edge >/dev/null
  ok "Caddy frontal prêt dans $EDGE_DIR (réseau Docker « edge »)"
  if running; then recharger; fi
}

site() {
  local f=${1:?usage : edge.sh site <fichier.caddy>} name
  [[ -f $f ]] || die "Fichier introuvable : $f"
  name=$(basename "$f")
  [[ $name =~ ^[a-z0-9-]+\.caddy$ ]] || die "Nom de fichier attendu : minuscules, chiffres et tirets, puis .caddy"
  [[ -d $EDGE_DIR/sites ]] || die "Lancez d'abord : edge.sh installer"
  local backup=""
  if [[ -f $EDGE_DIR/sites/$name ]]; then backup=$(mktemp); cp "$EDGE_DIR/sites/$name" "$backup"; fi
  install -m 644 "$f" "$EDGE_DIR/sites/$name"
  if ! verifier; then
    if [[ -n $backup ]]; then cp "$backup" "$EDGE_DIR/sites/$name"; else rm -f "$EDGE_DIR/sites/$name"; fi
    die "Site $name refusé par Caddy : l'ancienne configuration est conservée"
  fi
  [[ -n $backup ]] && rm -f "$backup"
  ok "Site $name installé"
  recharger
}

reseau() {
  local net=${1:?usage : edge.sh reseau <réseau-docker>}
  [[ $net =~ ^[A-Za-z0-9][A-Za-z0-9_.-]*$ ]] || die "Nom de réseau invalide : $net"
  docker network inspect "$net" >/dev/null 2>&1 || die "Réseau Docker inconnu : $net (voir : docker network ls)"
  local over=$EDGE_DIR/docker-compose.override.yml nets=()
  if [[ -f $over ]]; then mapfile -t nets < <(sed -n 's/^  \([A-Za-z0-9_.-]*\): *{ *external: true.*/\1/p' "$over"); fi
  local n; for n in "${nets[@]}"; do [[ $n == "$net" ]] && { ok "Déjà relié au réseau $net"; return 0; }; done
  nets+=("$net")
  {
    echo "# Réseaux des sites existants joints par le Caddy frontal (écrit par edge.sh reseau)"
    echo "services:"
    echo "  caddy:"
    echo "    networks:"
    echo "      - edge"
    for n in "${nets[@]}"; do echo "      - $n"; done
    echo "networks:"
    for n in "${nets[@]}"; do echo "  $n: { external: true, name: $n }"; done
  } > "$over"
  ok "Caddy frontal relié au réseau $net"
  if running; then compose up -d >/dev/null && ok "Caddy frontal redémarré sur ses réseaux"; fi
}

demarrer() {
  [[ -f $EDGE_DIR/docker-compose.yml ]] || die "Lancez d'abord : edge.sh installer"
  if running; then ok "Le Caddy frontal tourne déjà"; return 0; fi
  local p h busy=0
  for p in 80 443; do
    h=$(holder "$p")
    if [[ -n $h ]]; then printf '✗ Port %s déjà tenu par : %s\n' "$p" "$h" >&2; busy=1; fi
  done
  ((busy)) && die "Libérez d'abord les ports 80/443 (DEPLOIEMENT.md, « Proxy partagé : faire passer un site existant derrière »)"
  verifier || die "Configuration refusée par Caddy"
  compose up -d
  ok "Caddy frontal démarré : il obtient les certificats des domaines de sites/ (quelques secondes par domaine)"
}

etat() {
  echo "Dossier   : $EDGE_DIR"
  echo "Sites     : $(find "$EDGE_DIR/sites" -name '*.caddy' -printf '%f ' 2>/dev/null)"
  echo "Conteneur : $(docker inspect -f '{{.State.Status}}' edge-caddy 2>/dev/null || echo absent)"
  echo "Réseaux   : $(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' edge-caddy 2>/dev/null || echo -)"
  local p; for p in 80 443; do echo "Port $p   : $(holder "$p" || true)"; done
}

case ${1:-} in
  installer) installer ;;
  site) site "${2:-}" ;;
  reseau) reseau "${2:-}" ;;
  demarrer) demarrer ;;
  verifier) verifier && ok "Configuration valide" ;;
  recharger) recharger ;;
  etat) etat ;;
  *) sed -n '2,12p' "$0"; exit 2 ;;
esac
