#!/bin/bash
# Usage: withpg.sh withminio.sh <command...>. The data directory belongs to withpg.sh.
set -e
source "$(dirname "$0")/env.sh"
: "${WORK:?run under withpg.sh}"
MINIO_BIN="${MINIO_BIN:-$ROOT/.context/minio/minio}"
read -r MINIO_PORT console_port < <(loopback_ports 2)
export MINIO_PORT
minio_data=$(mktemp -d "$WORK/minio.XXXXXXXX")
MINIO_ROOT_USER=compatadmin MINIO_ROOT_PASSWORD=compatsecret "$MINIO_BIN" server "$minio_data" \
    --address "127.0.0.1:$MINIO_PORT" --console-address "127.0.0.1:$console_port" --quiet > "$WORK/minio.log" 2>&1 &
MINIO=$!
trap 'stop_servers "$MINIO"' EXIT
wait_http "$MINIO" "http://127.0.0.1:$MINIO_PORT/minio/health/live" "$WORK/minio.log"
node "$COMPAT/minio-init.mjs"
"$@"
