#!/bin/bash
# Usage: withpg.sh load.sh [target...]
# Targets: ts, rs1, rs2, rs4, rsN (HAPPY_WORKERS=N, or all CPUs for rsN). Each target
# gets a fresh database and runs examples/loadgen.rs's sockets, fanout and rpc
# scenarios; one JSON line per scenario, with the host's load average and IO
# pressure at its start (SCENARIOS picks a subset, RS_BIN another server binary).
# Build first: cargo build --release --bins --examples.
source "$(dirname "$0")/env.sh"
TARGETS="${*:-ts rs1 rs2 rs4 rsN}"
SCENARIOS="${SCENARIOS:-sockets fanout rpc}"
LOADGEN="$ROOT/packages/happy-server-rs/target/release/examples/loadgen"
export PROFILE=release COMPAT_NO_PRELOAD=1 METRICS_ENABLED=true
set -o pipefail
# Both the server and loadgen need a descriptor per simultaneous connection.
# Do not report a machine's soft limit as a server scalability failure.
needed=$(( ${SOCKETS:-2000} + 256 ))
if [[ $(ulimit -Sn) != unlimited && $(ulimit -Sn) -lt $needed ]]; then
    ulimit -Sn "$needed" || { echo "Need at least $needed open file descriptors" >&2; exit 1; }
fi
host() { printf '{"load":"%s","io_full_avg10":%s,"io_some_avg10":%s}' "$(cut -d' ' -f1-3 /proc/loadavg)" \
    "$(awk '/^full/{split($2,a,"=");print a[2]}' /proc/pressure/io)" "$(awk '/^some/{split($2,a,"=");print a[2]}' /proc/pressure/io)"; }
# TcpExt ListenOverflows + ListenDrops: a SYN dropped on a full accept queue costs the client a 1 s retransmit.
drops() { awk '/^TcpExt:/{if(!h){split($0,k);h=1}else{split($0,v);for(i in k)if(k[i]=="ListenOverflows"||k[i]=="ListenDrops")n+=v[i];print n}}' /proc/net/netstat; }
# Rust only: items per group-commit batch so far, from the metrics port (null without the histogram).
batch() { curl -s http://127.0.0.1:$1/metrics | awk '/^message_write_batch_size_sum/{s=$2} /^message_write_batch_size_count/{c=$2} END{if(c>0) printf "{\"batches\":%d,\"avg_items\":%.2f}", c, s/c; else printf "null"}'; }
for target in $TARGETS; do
    db=d_load_$target
    "$COMPAT/freshdb.sh" $db || exit 1
    port=$RS_PORT metrics_port=$RS_METRICS_PORT
    case $target in
        ts) port=$TS_PORT metrics_port=$TS_METRICS_PORT; "$COMPAT/tsserver.sh" $db "$port" > "$WORK/load-$target.log" 2>&1 & ;;
        rsN) "$COMPAT/rsserver.sh" $db "$port" > "$WORK/load-$target.log" 2>&1 & ;;
        rs*) HAPPY_WORKERS=${target#rs} "$COMPAT/rsserver.sh" $db "$port" > "$WORK/load-$target.log" 2>&1 & ;;
        *) echo "Unknown target $target" >&2; exit 1 ;;
    esac
    SRV=$!
    trap 'stop_servers "$SRV"' EXIT
    wait_http "$SRV" "http://127.0.0.1:$port/" "$WORK/load-$target.log" || exit 1
    for s in $SCENARIOS; do
        h=$(host); d0=$(drops)
        r=$(SERVER_PID=$SRV "$LOADGEN" 127.0.0.1:$port $s 2>&1 | tail -1) || { echo "$r" >&2; exit 1; }
        echo "{\"target\":\"$target\",\"host\":$h,\"listen_drops\":$(( $(drops) - d0 )),\"result\":$r,\"batch\":$(batch $metrics_port)}"
        node -e 'const result = JSON.parse(process.argv[1]); if (result.failed || result.open !== result.sockets) process.exit(1)' "$r" || exit 1
        sleep 2
    done
    # The fanout messages that reached Postgres (a sanity check on its ops/s).
    echo "{\"target\":\"$target\",\"session_messages\":$(psql -h 127.0.0.1 -p $PGPORT -U postgres -d $db -At -c 'SELECT count(*) FROM "SessionMessage"')}"
    stop_servers "$SRV"
    trap - EXIT
    sleep 1
done
