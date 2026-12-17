#!/bin/sh
# Restaure une base depuis une sauvegarde (à tester chaque trimestre sur un serveur isolé).
#   docker compose run --rm backup /scripts/restore.sh 2026-12-17 easystock
# Arrêter d'abord le logiciel concerné (docker compose stop stock-api).
set -eu
day="$1"; db="$2"
file="/backups/$day/$db.dump"
[ -f "$file" ] || { echo "introuvable : $file" >&2; exit 1; }
: "${PGHOST:=postgres}" "${PGUSER:=postgres}"
export PGHOST PGUSER
echo "Restauration de $db depuis $file — la base actuelle sera remplacée."
pg_restore --clean --if-exists --no-owner --role="$db" -d "$db" "$file"
echo "Terminé. Redémarrer le logiciel puis vérifier un lot et un mouvement connus."
