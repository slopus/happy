#!/usr/bin/env bash
#
# One-click integration test runner.
#
#   ./run-all.sh --local      # disposable loopback cluster (no Kubernetes)
#   ./run-all.sh              # run all tests (assumes cluster is deployed)
#   ./run-all.sh --deploy     # build, deploy, then run all tests
#   ./run-all.sh --safe-only  # skip pod-killing tests
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
if [[ ${1:-} == --local ]]; then
    shift
    exec "$SCRIPT_DIR/../../../happy-server-rs/compat/withpg.sh" node "$SCRIPT_DIR/run-local.mjs" "$@"
fi
REDIS_PORT=""
DEPLOY=false
SAFE_ONLY=false
PF_PIDS=()
SERVER_URL=""

# --- Colors ---
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BOLD='\033[1m'
NC='\033[0m'

# --- Arg parsing ---
for arg in "$@"; do
    case "$arg" in
        --deploy)  DEPLOY=true ;;
        --safe-only) SAFE_ONLY=true ;;
        -h|--help)
            echo "Usage: $0 [--local [scenario] | --deploy] [--safe-only]"
            echo "  --local      Use isolated local PostgreSQL, Redis and three Node replicas"
            echo "  --deploy     Build image and redeploy before testing"
            echo "  --safe-only  Skip pod-killing (destructive) tests"
            exit 0
            ;;
        *) echo "Unknown arg: $arg"; exit 1 ;;
    esac
done

# --- Cleanup on exit ---
cleanup() {
    echo ""
    echo -e "${BOLD}Cleaning up...${NC}"
    for pid in "${PF_PIDS[@]+"${PF_PIDS[@]}"}"; do
        kill "$pid" 2>/dev/null && wait "$pid" 2>/dev/null || true
    done
    rm -rf -- "$scratch"
}
scratch_root="$SCRIPT_DIR/../../../../.context"
mkdir -p "$scratch_root"
scratch=$(mktemp -d "$scratch_root/integration.XXXXXXXX")
export TMPDIR="$scratch" TEMP="$scratch" TMP="$scratch"
trap cleanup EXIT

# --- Prerequisites ---
echo -e "${BOLD}=== Integration Test Runner ===${NC}"
echo ""

for cmd in kubectl node; do
    if ! command -v "$cmd" &>/dev/null; then
        echo -e "${RED}Missing: $cmd${NC}"
        exit 1
    fi
done

if [[ $(kubectl config current-context) != minikube ]]; then
    echo 'Select the minikube context or run ./run-all.sh --local.' >&2
    exit 1
fi

echo -e "${GREEN}Prerequisites OK${NC}"

# --- Deploy (optional) ---
if $DEPLOY; then
    echo ""
    echo -e "${BOLD}=== Building & Deploying ===${NC}"
    bash "$SCRIPT_DIR/local.sh" 2>&1
fi

# --- Wait for pods ---
echo ""
echo -e "${BOLD}Waiting for pods...${NC}"
kubectl wait --for=condition=ready pod -l app=handy-server --timeout=120s
PODS=$(kubectl get pods -l app=handy-server --no-headers | wc -l | tr -d ' ')
echo -e "${GREEN}$PODS server pods ready${NC}"

# kubectl reports the assigned loopback port once it is listening.
forward_service() {
    local service=$1 remote=$2 log="$scratch/$1.log" pid port
    kubectl port-forward --address=127.0.0.1 "svc/$service" ":$remote" > "$log" 2>&1 &
    pid=$!
    PF_PIDS+=("$pid")
    for i in {1..100}; do
        kill -0 "$pid" 2>/dev/null || break
        port=$(sed -nE 's/^Forwarding from 127\.0\.0\.1:([0-9]+) ->.*/\1/p' "$log" | head -1)
        if [[ -n $port ]]; then FORWARDED_PORT=$port; return; fi
        sleep 0.1
    done
    cat "$log" >&2
    return 1
}

setup_server_url() {
    forward_service handy-server 3000
    SERVER_URL="http://127.0.0.1:$FORWARDED_PORT"
    forward_service happy-redis 6379
    export REDIS_PORT=$FORWARDED_PORT
    curl -qfsS --noproxy '*' --retry 10 --retry-connrefused --max-time 3 -o /dev/null "$SERVER_URL/health"
}

wait_for_pods() {
    echo -e "  ${YELLOW}Waiting for pods to recover...${NC}"
    for i in {1..60}; do
        READY=$(kubectl get pods -l app=handy-server --no-headers 2>/dev/null | grep -c "Running" || true)
        if [ "$READY" -ge 2 ]; then
            break
        fi
        sleep 1
    done
    kubectl wait --for=condition=ready pod -l app=handy-server --timeout=120s 2>/dev/null || true
}

# --- Test runner ---
RESULTS=()
PASSED=0
FAILED=0
SKIPPED=0

run_test() {
    local name="$1"
    local cmd="$2"
    local destructive="${3:-false}"

    if $SAFE_ONLY && [ "$destructive" = "true" ]; then
        echo -e "  ${YELLOW}SKIP${NC} (--safe-only)"
        RESULTS+=("SKIP  $name")
        SKIPPED=$((SKIPPED + 1))
        return
    fi

    if eval "$cmd" 2>&1 | tail -5; then
        echo -e "  ${GREEN}PASS${NC}"
        RESULTS+=("PASS  $name")
        PASSED=$((PASSED + 1))
    else
        echo -e "  ${RED}FAIL${NC}"
        RESULTS+=("FAIL  $name")
        FAILED=$((FAILED + 1))
    fi

    # After destructive tests, wait for pods to recover
    if [ "$destructive" = "true" ]; then
        wait_for_pods
    fi
}

# --- Start ---
setup_server_url
echo ""
echo -e "${BOLD}=== Running Tests ===${NC}"
echo -e "Server: $SERVER_URL"
echo ""

# ---- SAFE TESTS (no pod killing) ----

echo -e "${BOLD}[1/10] stress-prod-realistic (5000 entries/s)${NC}"
run_test "stress-prod-realistic" \
    "SERVER_URL=$SERVER_URL node '$SCRIPT_DIR/stress-prod-realistic.mjs'"

echo ""
echo -e "${BOLD}[2/10] rpc-registration: fire-and-forget${NC}"
run_test "rpc: fire-and-forget" \
    "SERVER_URL=$SERVER_URL node '$SCRIPT_DIR/stress-rpc-registration.mjs' fire-and-forget"

echo ""
echo -e "${BOLD}[3/10] rpc-registration: register-race-timing${NC}"
run_test "rpc: register-race-timing" \
    "SERVER_URL=$SERVER_URL node '$SCRIPT_DIR/stress-rpc-registration.mjs' register-race-timing"

echo ""
echo -e "${BOLD}[4/10] rpc-registration: reconnect-no-ack${NC}"
run_test "rpc: reconnect-no-ack" \
    "SERVER_URL=$SERVER_URL node '$SCRIPT_DIR/stress-rpc-registration.mjs' reconnect-no-ack"

echo ""
echo -e "${BOLD}[5/10] rpc-registration: rapid-sessions${NC}"
run_test "rpc: rapid-sessions" \
    "SERVER_URL=$SERVER_URL node '$SCRIPT_DIR/stress-rpc-registration.mjs' rapid-sessions"

echo ""
echo -e "${BOLD}[6/10] rpc-registration: high-concurrency (50 daemons)${NC}"
run_test "rpc: high-concurrency" \
    "SERVER_URL=$SERVER_URL node '$SCRIPT_DIR/stress-rpc-registration.mjs' high-concurrency"

echo ""
echo -e "${BOLD}[7/10] rpc-registration: ios-session-flow${NC}"
run_test "rpc: ios-session-flow" \
    "SERVER_URL=$SERVER_URL node '$SCRIPT_DIR/stress-rpc-registration.mjs' ios-session-flow"

echo ""
echo -e "${BOLD}[8/10] rpc-registration: cross-replica-3pod${NC}"
run_test "rpc: cross-replica-3pod" \
    "SERVER_URL=$SERVER_URL node '$SCRIPT_DIR/stress-rpc-registration.mjs' cross-replica-3pod"

# ---- DESTRUCTIVE TESTS (kill pods) ----

echo ""
echo -e "${BOLD}[9/10] rpc-registration: rolling-deploy (kills a pod)${NC}"
run_test "rpc: rolling-deploy" \
    "SERVER_URL=$SERVER_URL node '$SCRIPT_DIR/stress-rpc-registration.mjs' rolling-deploy" \
    true

echo ""
echo -e "${BOLD}[10/10] test-rpc-dead-daemon (kills a pod)${NC}"
run_test "rpc-dead-daemon" \
    "SERVER_URL=$SERVER_URL node '$SCRIPT_DIR/test-rpc-dead-daemon.mjs'" \
    true

# ---- SUMMARY ----
echo ""
echo -e "${BOLD}========================================${NC}"
echo -e "${BOLD}           RESULTS${NC}"
echo -e "${BOLD}========================================${NC}"
for r in "${RESULTS[@]}"; do
    if [[ "$r" == PASS* ]]; then
        echo -e "  ${GREEN}$r${NC}"
    elif [[ "$r" == FAIL* ]]; then
        echo -e "  ${RED}$r${NC}"
    else
        echo -e "  ${YELLOW}$r${NC}"
    fi
done
echo ""
echo -e "  ${GREEN}Passed: $PASSED${NC}  ${RED}Failed: $FAILED${NC}  ${YELLOW}Skipped: $SKIPPED${NC}"
echo -e "${BOLD}========================================${NC}"

if [ "$FAILED" -gt 0 ]; then
    exit 1
fi
