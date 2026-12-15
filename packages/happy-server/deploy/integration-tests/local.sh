#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../../../.." && pwd)"
OVERLAY="$SCRIPT_DIR/../overlays/local"

echo "=== Happy Local Deployment (minikube) ==="

# Preparing Minikube via the Docker driver would silently contact the host's
# Unix socket. Require a preconfigured test cluster and its explicit TLS endpoint.
if [[ ${DOCKER_HOST:-} != tcp://* || ${DOCKER_TLS_VERIFY:-} != 1 || -n ${DOCKER_CONTEXT:-} ]]; then
    echo 'Set DOCKER_HOST to the Minikube TCP endpoint, configure client TLS, and unset DOCKER_CONTEXT. For local tests use run-all.sh --local.' >&2
    exit 1
fi
if [[ $(kubectl config current-context) != minikube ]]; then
    echo 'Select the minikube test context first.' >&2
    exit 1
fi
mkdir -p "$REPO_ROOT/.context"
scratch=$(mktemp -d "$REPO_ROOT/.context/deploy.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
export TMPDIR="$scratch" TEMP="$scratch" TMP="$scratch"

# 3. Build the server image
echo "Building happy-server:local image..."
docker --host "$DOCKER_HOST" --tlsverify build -t happy-server:local -f "$REPO_ROOT/Dockerfile.server" "$REPO_ROOT"

# 4. Run prisma migrations inside a temporary pod
echo "Running database migrations..."
kubectl kustomize "$OVERLAY" --load-restrictor=LoadRestrictionsNone | kubectl apply -f -

echo "Waiting for postgres to be ready..."
kubectl wait --for=condition=ready pod -l app=happy-postgres --timeout=60s

# Run migrations via a one-shot job
kubectl run happy-migrate --rm -i --restart=Never \
    --image=happy-server:local \
    --image-pull-policy=Never \
    --env="DATABASE_URL=postgresql://happy:happy@happy-postgres:5432/happy" \
    -- sh -c "cd /repo && npx prisma migrate deploy --schema=packages/happy-server/prisma/schema.prisma" \
    2>/dev/null || true

# 5. Restart server pods to pick up fresh image
echo "Restarting server pods..."
kubectl rollout restart deployment/handy-server
kubectl rollout status deployment/handy-server --timeout=120s

# 6. Print status
echo ""
echo "=== Deployed ==="
kubectl get pods
echo ""
echo "Server replicas: $(kubectl get deployment handy-server -o jsonpath='{.spec.replicas}')"
echo ""
echo "To access the server:"
echo "  kubectl port-forward --address=127.0.0.1 svc/handy-server :3000"
echo ""
echo "To view logs from both pods:"
echo "  kubectl logs -l app=handy-server --all-containers -f"
echo ""
echo "To test cross-process events, connect WebSocket clients"
echo "and verify events route between pods."
