#!/bin/sh
# Sauvegarde quotidienne de toutes les bases de l'Easy Suite.
#   /backups/AAAA-MM-JJ/<base>.dump   (format custom pg_dump, restaurable avec restore.sh)
# Conservation : BACKUP_KEEP_DAYS jours. Copier aussi /backups hors du serveur
# (disque USB chiffré ou second site) : une sauvegarde sur le même disque ne protège
# pas d'une panne du serveur.
set -eu
: "${PGHOST:=postgres}" "${PGUSER:=postgres}" "${BACKUP_HOUR:=1}" "${BACKUP_KEEP_DAYS:=14}"
export PGHOST PGUSER

run_backup() {
  day=$(date +%F)
  dir="/backups/$day"
  mkdir -p "$dir"
  for db in $(psql -At -c "SELECT datname FROM pg_database WHERE datname LIKE 'easy%' ORDER BY 1"); do
    pg_dump -Fc -f "$dir/$db.dump.part" "$db" && mv "$dir/$db.dump.part" "$dir/$db.dump"
    echo "$(date -Iseconds) sauvegarde $db → $dir/$db.dump ($(du -h "$dir/$db.dump" | cut -f1))"
  done
  pg_dumpall --globals-only > "$dir/roles.sql"
  find /backups -mindepth 1 -maxdepth 1 -type d -mtime +"$BACKUP_KEEP_DAYS" -exec rm -rf {} +
  date -Iseconds > /backups/derniere-sauvegarde.txt
}

if [ "${1:-}" = "now" ]; then run_backup; exit 0; fi

echo "Sauvegarde planifiée chaque jour à ${BACKUP_HOUR}h (Africa/Tunis), conservation ${BACKUP_KEEP_DAYS} jours."
last=""
while true; do
  hour=$(date +%H | sed "s/^0//")
  today=$(date +%F)
  if [ "$hour" = "$BACKUP_HOUR" ] && [ "$last" != "$today" ]; then
    run_backup || echo "$(date -Iseconds) ÉCHEC de la sauvegarde" >&2
    last="$today"
  fi
  sleep 300
done
