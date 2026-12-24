# Sourced by withpg.sh and its children. No fallback to a developer's database.
COMPAT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$COMPAT/../../.." && pwd)"
export PGHOST=127.0.0.1 PGHOSTADDR=127.0.0.1 PGDATABASE=postgres PGUSER=postgres
unset PGSERVICE PGSERVICEFILE

# Servers that need the port in their config before they start cannot bind :0
# themselves. Ask the kernel for distinct ports, holding all of them until picked.
loopback_ports() {
    node --input-type=module - "$1" <<'JS'
import { createServer } from 'node:net';
import { once } from 'node:events';
const servers = [];
for (let i = 0; i < Number(process.argv[2]); i++) {
    const server = createServer().listen(0, '127.0.0.1');
    await once(server, 'listening');
    servers.push(server);
}
console.log(servers.map(s => s.address().port).join(' '));
for (const server of servers) server.close();
JS
}

wait_http() {
    local pid=$1 url=$2 log=$3
    for ((i=0; i<160; i++)); do
        kill -0 "$pid" 2>/dev/null || break
        curl -qfs --noproxy '*' --max-time 2 -o /dev/null "$url" && return 0
        sleep 0.25
    done
    echo "Service did not become ready at $url" >&2
    tail -20 "$log" >&2
    return 1
}

stop_servers() {
    local pid
    for pid in "$@"; do kill "$pid" 2>/dev/null || true; done
    for pid in "$@"; do wait "$pid" 2>/dev/null || true; done
}

start_pair() {
    local suffix=$1
    "$COMPAT/tsserver.sh" "d_ts_$suffix" "$TS_PORT" > "$WORK/ts-$suffix.log" 2>&1 & TS=$!
    "$COMPAT/rsserver.sh" "d_rs_$suffix" "$RS_PORT" > "$WORK/rs-$suffix.log" 2>&1 & RS=$!
    trap 'stop_servers "$TS" "$RS"' EXIT
    wait_http "$TS" "http://127.0.0.1:$TS_PORT/" "$WORK/ts-$suffix.log" || return 1
    wait_http "$RS" "http://127.0.0.1:$RS_PORT/" "$WORK/rs-$suffix.log"
}
