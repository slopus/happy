#!/bin/bash
# Usage: withpg.sh diff.sh <scenario>
# Fresh database per server, both servers up, scenario run against each, normalized
# transcripts compared. Exit code 1 on any difference. Build the Rust server first.
source "$(dirname "$0")/env.sh"
S=$1
# Per-scenario server environment (third-party credentials pointing at the mock).
if [ -f "$COMPAT/$S.env" ]; then set -a; source "$COMPAT/$S.env"; set +a; fi
"$COMPAT/freshdb.sh" d_ts_$S && "$COMPAT/freshdb.sh" d_rs_$S || exit 1
rm -rf "$WORK/data-d_ts_$S" "$WORK/data-d_rs_$S"
start_pair "$S" || exit 1
node "$COMPAT/run.mjs" $S http://127.0.0.1:$TS_PORT d_ts_$S http://127.0.0.1:$RS_PORT d_rs_$S
RC=$?
# RS_METRICS_DUMP=1 (with METRICS_ENABLED=true): keep the Rust server's /metrics.
if [ -n "$RS_METRICS_DUMP" ]; then
    curl -qfs "http://127.0.0.1:$RS_METRICS_PORT/metrics" > "$WORK/rs-$S.metrics" || RC=1
fi
exit $RC
