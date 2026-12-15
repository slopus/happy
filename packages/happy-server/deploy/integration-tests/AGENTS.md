# Integration tests

## Local Linux tests

Run `./run-all.sh --local` to start three disposable Node replicas, a TCP
proxy, Redis and a fresh PostgreSQL database. Install the workspace dependencies,
PostgreSQL server tools and `redis-server` first. This path requires no
Kubernetes context or Docker daemon. It never deploys anything.

Keep local listeners on loopback TCP. Use an OS-assigned port where possible,
wait for readiness and shut down only this run's processes. Create an ignored
per-run directory in the workspace, export `TMPDIR`, `TEMP` and `TMP` and delete
it on exit. Never write to `/tmp`, which may be memory-backed, or use implicit
Unix socket connections in tests or helpers.

The full suite checks Redis stream pressure at 5,000 entries/s, RPC registration,
reconnects, routing across replicas and dead-daemon detection. To focus on one
RPC scenario, pass its name after `--local`.

```bash
./run-all.sh --local rolling-deploy
./run-all.sh --local crash-recovery
```

`rolling-deploy` checks the immediate reply deadline during graceful shutdown.
`crash-recovery` sends SIGKILL and requires all 30 daemons to recover within
30 seconds. The other RPC cases are `fire-and-forget`, `register-race-timing`,
`reconnect-no-ack`, `rapid-sessions`, `ios-session-flow`, `high-concurrency`
and `cross-replica-3pod`.

## Optional Minikube tests

Use a disposable cluster with the `minikube` context selected, and install
`kubectl` and `curl`. The runner opens loopback port-forwards to the deployed
server and Redis, checks readiness and closes its own tunnels on exit.

```bash
./run-all.sh --safe-only   # stream pressure and seven RPC scenarios
./run-all.sh               # also delete test pods to check recovery
```

Use three replicas for cross-replica routing. Port-forwarding to the service
can drop connections if the backing pod is restarted. Use the local Linux
runner above for a stable proxy during forced outages.

`./run-all.sh --deploy` also builds and deploys the local overlay. Only use it
with explicit deployment authorization and a preconfigured Minikube Docker
TCP endpoint (`DOCKER_HOST`, `DOCKER_TLS_VERIFY=1` and `DOCKER_CERT_PATH`,
with `DOCKER_CONTEXT` unset). Never fall back to the host Docker socket.

When invoking the individual Node scripts manually, set `SERVER_URL` to the
forwarded HTTP URL. `stress-prod-realistic.mjs` also requires `REDIS_PORT`
for a dedicated, disposable Redis instance. `stress-rpc-registration.mjs all`
skips pod-killing scenarios. `test-rpc-dead-daemon.mjs` deletes a test pod.
