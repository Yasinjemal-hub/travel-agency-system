#!/bin/sh
# BAK-01: daily database + attachment backup, kept BACKUP_RETENTION_DAYS (default 30) days.
# Runs inside the `backup` service of docker-compose.yml / docker-compose.prod.yml (image postgres:16-alpine).
#
#   BACKUP_DIR              where dumps are written (a mounted volume; copy it off the server, see below)
#   BACKUP_RETENTION_DAYS   default 30
#   BACKUP_AT               time of day, HH:MM in the container time zone (TZ), default 01:30
#   BACKUP_REMOTE_CMD       optional command run after each backup to copy BACKUP_DIR off the server,
#                           e.g. "rclone copy /backups remote:travel-agency-backups"
#   PGHOST PGUSER PGPASSWORD PGDATABASE   standard libpq variables
#   UPLOAD_DIR              the attachments volume (default /uploads)
set -eu

BACKUP_DIR="${BACKUP_DIR:-/backups}"
RETENTION="${BACKUP_RETENTION_DAYS:-30}"
AT="${BACKUP_AT:-01:30}"
UPLOAD_DIR="${UPLOAD_DIR:-/uploads}"

log() { echo "{\"ts\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\",\"service\":\"backup\",\"msg\":\"$1\"}"; }

run_backup() {
  stamp="$(date +%Y-%m-%d_%H%M)"
  mkdir -p "$BACKUP_DIR"
  db_file="$BACKUP_DIR/db_${stamp}.dump"
  files_file="$BACKUP_DIR/uploads_${stamp}.tar.gz"

  if pg_dump -Fc -f "$db_file.partial" && mv "$db_file.partial" "$db_file"; then
    log "database backup written: $(basename "$db_file") ($(du -h "$db_file" | cut -f1))"
  else
    rm -f "$db_file.partial"
    log "ERROR database backup failed"
    return 1
  fi

  if [ -d "$UPLOAD_DIR" ]; then
    tar -czf "$files_file" -C "$UPLOAD_DIR" . && log "attachment backup written: $(basename "$files_file")"
  fi

  # Keep RETENTION days.
  find "$BACKUP_DIR" -maxdepth 1 -type f \( -name 'db_*.dump' -o -name 'uploads_*.tar.gz' \) -mtime +"$RETENTION" -print -delete \
    | while read -r f; do log "expired backup removed: $(basename "$f")"; done

  if [ -n "${BACKUP_REMOTE_CMD:-}" ]; then
    sh -c "$BACKUP_REMOTE_CMD" && log "off-server copy done" || log "ERROR off-server copy failed"
  fi
}

if [ "${1:-}" = "--now" ]; then
  run_backup
  exit $?
fi

log "backup scheduler started: daily at $AT, retention ${RETENTION} days"
while true; do
  now="$(date +%H:%M)"
  if [ "$now" = "$AT" ]; then
    run_backup || true
    sleep 61
  fi
  sleep 30
done
