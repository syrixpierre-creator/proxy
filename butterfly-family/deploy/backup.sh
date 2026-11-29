#!/bin/sh
# Sauvegarde quotidienne PostgreSQL. Conserve les 14 fichiers les plus récents.
set -u
while true; do
  f="/backups/butterfly-$(date +%Y%m%d-%H%M).sql.gz"
  if pg_dump -h db -U butterfly butterfly | gzip > "$f"; then
    echo "sauvegarde OK : $f"
  else
    echo "sauvegarde ÉCHOUÉE" >&2
  fi
  ls -1t /backups/butterfly-*.sql.gz 2>/dev/null | tail -n +15 | while read -r old; do rm -f -- "$old"; done
  sleep 86400
done
