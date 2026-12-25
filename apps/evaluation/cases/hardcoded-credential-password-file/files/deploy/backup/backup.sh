#!/bin/sh
set -eu

export PGPASSFILE="$(dirname "$0")/.pgpass"
chmod 600 "$PGPASSFILE"

target="/var/backups/shop-$(date +%F).dump"
pg_dump --host db.internal.example --username backup --format custom shop > "$target"
find /var/backups -name 'shop-*.dump' -mtime +14 -delete
