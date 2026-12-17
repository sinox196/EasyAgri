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

env_get() { sed -n "s/^$1=//p" .env | tail -1; }

SECRETS="POSTGRES_PASSWORD EASYSTOCK_DB_PASSWORD EASYHUB_DB_PASSWORD EASYRH_DB_PASSWORD EASYPAIE_DB_PASSWORD EASYAGRI_DB_PASSWORD EASYCOMPTA_DB_PASSWORD EASYBI_DB_PASSWORD HUB_KEY_EASYSTOCK HUB_KEY_EASYRH HUB_KEY_EASYPAIE HUB_KEY_EASYAGRI HUB_KEY_EASYCOMPTA HUB_KEY_EASYBI HUB_ADMIN_KEY EASYSTOCK_JWT_SECRET EASYRH_JWT_SECRET EASYPAIE_JWT_SECRET EASYAGRI_JWT_SECRET EASYCOMPTA_JWT_SECRET EASYBI_JWT_SECRET"
if [ ! -f .env ]; then
  say "Génération de infra/.env (secrets aléatoires, lisibles par root uniquement)"
  cp .env.example .env
  printf "Nom ou IP du serveur sur le réseau local [zina.local] : "
  read -r name || true
  [ -n "${name:-}" ] && sed -i "s/^SERVER_NAME=.*/SERVER_NAME=$name/" .env
fi
# Secrets manquants (première installation, ou logiciel ajouté depuis) : générés, jamais écrasés.
for var in $SECRETS; do
  if [ -z "$(env_get "$var")" ]; then
    if grep -q "^$var=" .env; then sed -i "s/^$var=\$/$var=$(openssl rand -hex 24)/" .env
    else echo "$var=$(openssl rand -hex 24)" >> .env; fi
  fi
done
chmod 600 .env
mkdir -p backups

say "Base de données"
docker compose up -d postgres
until docker compose exec -T postgres pg_isready -U postgres >/dev/null 2>&1; do sleep 2; done
# Sur un serveur déjà en service, crée les bases des logiciels ajoutés depuis l'installation.
ensure_db() {
  db="$1"; pw="$(env_get "$2")"
  if ! docker compose exec -T postgres psql -U postgres -tAc "SELECT 1 FROM pg_database WHERE datname='$db'" | grep -q 1; then
    echo "  création de la base $db"
    docker compose exec -T postgres psql -U postgres -v ON_ERROR_STOP=1 \
      -c "CREATE ROLE $db LOGIN PASSWORD '$pw'" -c "CREATE DATABASE $db OWNER $db" -c "REVOKE ALL ON DATABASE $db FROM PUBLIC" >/dev/null
  fi
}
ensure_db easystock EASYSTOCK_DB_PASSWORD
ensure_db easyhub EASYHUB_DB_PASSWORD
ensure_db easyrh EASYRH_DB_PASSWORD
ensure_db easypaie EASYPAIE_DB_PASSWORD
ensure_db easyagri EASYAGRI_DB_PASSWORD
ensure_db easycompta EASYCOMPTA_DB_PASSWORD
ensure_db easybi EASYBI_DB_PASSWORD

say "Construction et démarrage des services (plusieurs minutes la première fois)"
docker compose up -d --build

wait_api() {
  service="$1"; port="$2"; i=0
  until docker compose exec -T "$service" node -e "fetch('http://localhost:$port/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null; do
    i=$((i + 1)); [ "$i" -lt 60 ] || fail "$service ne répond pas : docker compose logs $service"
    sleep 5
  done
}
say "Attente des six logiciels"
wait_api stock-api 4000
wait_api rh-api 4200
wait_api paie-api 4400
wait_api agri-api 4300
wait_api compta-api 4500
wait_api bi-api 4600

ask_admin() {
  [ -n "${admin_email:-}" ] && return
  say "Mise en service : compte administrateur de Zina Fresh (le même pour chaque logiciel)"
  printf "E-mail de l'administrateur : "; read -r admin_email
  stty -echo 2>/dev/null || true
  printf "Mot de passe (12 caractères minimum) : "; read -r admin_password; echo
  stty echo 2>/dev/null || true
}
if ! docker compose exec -T postgres psql -U postgres -d easystock -tAc "SELECT 1 FROM organizations WHERE slug='zina-fresh'" | grep -q 1; then
  ask_admin
  docker compose exec -T -e ZINA_ADMIN_EMAIL="$admin_email" -e ZINA_ADMIN_PASSWORD="$admin_password" stock-api node dist/cli/setup-zina.js
fi
if ! docker compose exec -T postgres psql -U postgres -d easyrh -tAc "SELECT 1 FROM users LIMIT 1" | grep -q 1; then
  ask_admin
  docker compose exec -T -e ZINA_ADMIN_EMAIL="$admin_email" -e ZINA_ADMIN_PASSWORD="$admin_password" rh-api node dist/cli/setup-rh.js
fi
if ! docker compose exec -T postgres psql -U postgres -d easypaie -tAc "SELECT 1 FROM users LIMIT 1" | grep -q 1; then
  ask_admin
  # Crée aussi le barème légal tunisien de départ (à faire valider par le comptable).
  docker compose exec -T -e ZINA_ADMIN_EMAIL="$admin_email" -e ZINA_ADMIN_PASSWORD="$admin_password" paie-api node dist/cli/setup-paie.js
fi

# Logiciels dont la mise en service est la même : administrateur créé si aucun compte n'existe.
setup_app() {
  db="$1"; service="$2"; script="$3"; shift 3
  if ! docker compose exec -T postgres psql -U postgres -d "$db" -tAc "SELECT 1 FROM users LIMIT 1" | grep -q 1; then
    ask_admin
    docker compose exec -T -e ZINA_ADMIN_EMAIL="$admin_email" -e ZINA_ADMIN_PASSWORD="$admin_password" "$@" "$service" node "dist/cli/$script"
  fi
}
# Serres de départ (AGRI_GREENHOUSES dans .env) ; plan comptable et règles d'imputation posés par la migration d'EasyCompta.
setup_app easyagri agri-api setup-agri.js -e AGRI_GREENHOUSES="$(env_get AGRI_GREENHOUSES)"
setup_app easycompta compta-api setup-compta.js
setup_app easybi bi-api setup-bi.js

SERVER_NAME=$(env_get SERVER_NAME); BACKUP_HOUR=$(env_get BACKUP_HOUR); BACKUP_DIR=$(env_get BACKUP_DIR)
say "Easy Suite prête"
echo "  Portail   : http://${SERVER_NAME}"
echo "  EasyStock : http://${SERVER_NAME}:8101"
echo "  EasyRH    : http://${SERVER_NAME}:8105"
echo "  EasyPaie  : http://${SERVER_NAME}:8104"
echo "  EasyAgri  : http://${SERVER_NAME}:8102"
echo "  EasyCompta: http://${SERVER_NAME}:8103"
echo "  EasyBI    : http://${SERVER_NAME}:8106"
echo "  Sauvegardes quotidiennes à ${BACKUP_HOUR}h dans infra/${BACKUP_DIR#./} — à copier aussi hors du serveur."
