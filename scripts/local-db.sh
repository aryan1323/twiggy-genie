#!/usr/bin/env bash
# Private Postgres for development, using the binaries already on this machine.
# Data lives on the Linux disk because Postgres refuses NTFS permissions.
set -euo pipefail
INITDB=$(ls /usr/lib/postgresql/*/bin/initdb 2>/dev/null | sort -V | tail -1 || true)
BIN=${INITDB%/initdb}
[ -n "$BIN" ] || { echo "Postgres is not installed. Use 'docker compose up -d db' or a Neon URL instead."; exit 1; }
DIR=${TWIGGY_PGDATA:-$HOME/.local/share/twiggy-pg}
PORT=${TWIGGY_PGPORT:-5544}
if [ "${1:-start}" = stop ]; then "$BIN/pg_ctl" -D "$DIR" stop -m fast; exit; fi
[ -f "$DIR/PG_VERSION" ] || "$BIN/initdb" -D "$DIR" -U twiggy --auth=trust -E UTF8 >/dev/null
"$BIN/pg_ctl" -D "$DIR" status >/dev/null 2>&1 || \
  "$BIN/pg_ctl" -D "$DIR" -w -l "$DIR/server.log" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=$DIR" start >/dev/null
for db in twiggy twiggy_test; do
  "$BIN/psql" -h 127.0.0.1 -p "$PORT" -U twiggy -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='$db'" | grep -q 1 || \
    "$BIN/createdb" -h 127.0.0.1 -p "$PORT" -U twiggy "$db"
done
echo "Ready: postgres://twiggy@127.0.0.1:$PORT/twiggy"
