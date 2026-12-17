#!/bin/sh
# Premier démarrage de PostgreSQL : une base et un rôle par logiciel.
# (Sur un serveur déjà installé, install.sh crée les bases ajoutées depuis.)
# Un logiciel ne peut ni lire ni écrire la base d'un autre (aucun GRANT croisé) :
# les échanges passent uniquement par EasyHub.
set -eu

create() {
  db="$1"; pw="$2"
  [ -n "$pw" ] || { echo "mot de passe manquant pour $db" >&2; exit 1; }
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<SQL
CREATE ROLE $db LOGIN PASSWORD '$pw';
CREATE DATABASE $db OWNER $db;
REVOKE ALL ON DATABASE $db FROM PUBLIC;
SQL
}

create easystock "$EASYSTOCK_DB_PASSWORD"
create easyhub   "$EASYHUB_DB_PASSWORD"
create easyrh    "$EASYRH_DB_PASSWORD"
# Les bases des logiciels suivants seront ajoutées ici à leur mise en service :
# create easyagri   "$EASYAGRI_DB_PASSWORD"
# create easycompta "$EASYCOMPTA_DB_PASSWORD"
# create easypaie   "$EASYPAIE_DB_PASSWORD"
# create easybi     "$EASYBI_DB_PASSWORD"
