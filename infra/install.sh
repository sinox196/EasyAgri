#!/bin/sh
# Installation de l'Easy Suite sur le serveur local de Zina Fresh.
#   cd infra && ./install.sh
# Idempotent : relancer le script met à jour les images sans toucher aux données ni aux secrets.
set -eu
cd "$(dirname "$0")"

say() { printf '\n\033[1;32m▶ %s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31m✖ %s\033[0m\n' "$*" >&2; exit 1; }

command -v docker >/dev/null || fail "Docker n'est pas installé (https://docs.docker.com/engine/install/)."
docker compose version >/dev/null 2>&1 || fail "Le plugin « docker compose » est requis."
command -v openssl >/dev/null || fail "openssl est requis pour générer les secrets."

if [ ! -f .env ]; then
  say "Génération de infra/.env (secrets aléatoires, lisibles par root uniquement)"
  cp .env.example .env
  for var in POSTGRES_PASSWORD EASYSTOCK_DB_PASSWORD EASYHUB_DB_PASSWORD HUB_KEY_EASYSTOCK HUB_ADMIN_KEY EASYSTOCK_JWT_SECRET; do
    sed -i "s/^$var=\$/$var=$(openssl rand -hex 24)/" .env
  done
  printf "Nom ou IP du serveur sur le réseau local [zina.local] : "
  read -r name || true
  [ -n "${name:-}" ] && sed -i "s/^SERVER_NAME=.*/SERVER_NAME=$name/" .env
  chmod 600 .env
fi
mkdir -p backups

say "Construction et démarrage des services (plusieurs minutes la première fois)"
docker compose up -d --build

say "Attente d'EasyStock"
i=0
until docker compose exec -T stock-api node -e "fetch('http://localhost:4000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null; do
  i=$((i + 1)); [ "$i" -lt 60 ] || fail "EasyStock ne répond pas : docker compose logs stock-api"
  sleep 5
done

if ! docker compose exec -T postgres psql -U postgres -d easystock -tAc "SELECT 1 FROM organizations WHERE slug='zina-fresh'" | grep -q 1; then
  say "Mise en service : compte administrateur de Zina Fresh"
  printf "E-mail de l'administrateur : "; read -r admin_email
  stty -echo 2>/dev/null || true
  printf "Mot de passe (12 caractères minimum) : "; read -r admin_password; echo
  stty echo 2>/dev/null || true
  docker compose exec -T -e ZINA_ADMIN_EMAIL="$admin_email" -e ZINA_ADMIN_PASSWORD="$admin_password" stock-api node dist/cli/setup-zina.js
fi

env_get() { sed -n "s/^$1=//p" .env | tail -1; }
SERVER_NAME=$(env_get SERVER_NAME); BACKUP_HOUR=$(env_get BACKUP_HOUR); BACKUP_DIR=$(env_get BACKUP_DIR)
say "Easy Suite prête"
echo "  Portail   : http://${SERVER_NAME}"
echo "  EasyStock : http://${SERVER_NAME}:8101"
echo "  Sauvegardes quotidiennes à ${BACKUP_HOUR}h dans infra/${BACKUP_DIR#./} — à copier aussi hors du serveur."
