#!/bin/sh
# BAK-01: restore a backup into a NEW database (never over the live one), then verify it.
#
#   docker compose exec backup /scripts/restore.sh /backups/db_2026-12-08_0130.dump [target_db]
#
# The target database (default <PGDATABASE>_restore) is dropped and recreated. Switch the API to it only after checking
# the row counts printed at the end (see docs/deployment.md, "Restore drill").
set -eu

dump="${1:?usage: restore.sh <dump file> [target database]}"
target="${2:-${PGDATABASE}_restore}"

[ -f "$dump" ] || { echo "no such file: $dump" >&2; exit 1; }
case "$target" in "$PGDATABASE") echo "refusing to restore over the live database $PGDATABASE" >&2; exit 1;; esac

echo "Restoring $dump into $target ..."
dropdb --if-exists "$target"
createdb "$target"
pg_restore --no-owner -d "$target" "$dump"

echo "Row counts in $target:"
for t in users customers inquiries sales payments support_cases notifications audit_logs attachments; do
  n="$(psql -d "$target" -Atc "SELECT count(*) FROM $t" 2>/dev/null || echo '?')"
  printf '  %-16s %s\n' "$t" "$n"
done
psql -d "$target" -Atc "SELECT 'latest migration: ' || migration_name FROM _prisma_migrations ORDER BY finished_at DESC NULLS LAST LIMIT 1"
echo "Done. Record the date, dump name and counts in the restore log (docs/deployment.md)."
