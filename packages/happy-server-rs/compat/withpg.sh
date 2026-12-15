#!/bin/bash
# Usage: withpg.sh <command...>. Each run owns its cluster, ports and scratch.
set -e
source "$(dirname "$0")/env.sh"
if ! command -v initdb >/dev/null; then export PATH="$(pg_config --bindir):$PATH"; fi
mkdir -p "$ROOT/.context"
WORK=$(mktemp -d "$ROOT/.context/compat.XXXXXXXX")
export WORK TMPDIR="$WORK" TMP="$WORK" TEMP="$WORK"
cleanup() {
    if [ -f "$WORK/pgdata/postmaster.pid" ]; then
        pg_ctl -D "$WORK/pgdata" -m fast -w stop >/dev/null || return 1
    fi
    rm -rf -- "$WORK"
}
trap cleanup EXIT
read -r PGPORT TS_PORT RS_PORT TS_METRICS_PORT RS_METRICS_PORT mock_port < <(loopback_ports 6)
export PGPORT TS_PORT RS_PORT TS_METRICS_PORT RS_METRICS_PORT COMPAT_MOCK="http://127.0.0.1:$mock_port"
export HOST=127.0.0.1 HAPPY_SERVER_HOST=127.0.0.1 METRICS_HOST=127.0.0.1
unset REDIS_URL REDIS_PASSWORD S3_HOST S3_BUCKET MINIO_PORT ELEVENLABS_API_KEY
unset GITHUB_APP_ID GITHUB_PRIVATE_KEY GITHUB_CLIENT_ID GITHUB_CLIENT_SECRET GITHUB_REDIRECT_URI GITHUB_WEBHOOK_SECRET
PGPASSWORD=$(node -e "console.log(require('node:crypto').randomBytes(24).toString('hex'))")
export PGPASSWORD
printf '%s\n' "$PGPASSWORD" > "$WORK/password"
initdb -D "$WORK/pgdata" -U postgres --auth=scram-sha-256 --pwfile="$WORK/password" >/dev/null
rm "$WORK/password"
cat >> "$WORK/pgdata/postgresql.conf" <<CONF
listen_addresses = '127.0.0.1'
unix_socket_directories = ''
port = $PGPORT
fsync = off
synchronous_commit = off
full_page_writes = off
max_connections = 400
CONF
if [ -n "$PG_DURABLE" ]; then
    printf 'fsync = on\nsynchronous_commit = on\nfull_page_writes = on\n' >> "$WORK/pgdata/postgresql.conf"
fi
pg_ctl -D "$WORK/pgdata" -l "$WORK/pg.log" -w start >/dev/null || { tail -5 "$WORK/pg.log"; exit 1; }
psql -X -h 127.0.0.1 -p "$PGPORT" -c 'SELECT 1' >/dev/null
"$@"
