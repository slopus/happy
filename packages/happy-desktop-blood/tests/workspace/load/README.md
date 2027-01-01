# Workspace replay

Run from the desktop package with the normal Blood toolchain and the test
dependencies for `tests/workspace/integration/check`. Set `PLAYWRIGHT_ROOT`
to the absolute path of the local `playwright` package and `PW_PREINSTALLED`
to its matching Chromium executable. The test uses a new synthetic cloud on
loopback and a private disposable profile per target. No account is required.

```sh
node --test tests/workspace/load/*.test.mjs
bash tests/workspace/integration/check tests/workspace/load/check.mjs
```

The second command builds optimized native and Wasm test entries using the
shared store and platform I/O. It runs them sequentially. Append `mac` or
`web` to isolate one target. Run both together to compare ordered checkpoints.
This run measures the workspace store. Measure the packaged app separately for
paint, visible row work, scroll and keyboard latency.

## What runs

Each client starts with 1,000 active tasks. The first ten seconds only change
the bottom hundred rows. Three 28-second cycles follow in the same client.
Each cycle has 2,000 changes over 20 seconds, then 8,000 over 8 seconds.
The generator interleaves task renames, agent updates, highlight counts and
unrelated file events. It also sends 200 duplicate and 100 older notifications,
closes a stream, and expires a cursor range on a second disconnect. Actual
delivery counts vary because a disconnected stream misses notifications.

No navigation, simulated input or client state reads run during a phase. After
each phase the driver checks the exact high-water cursor, every active task's
position, ID, name, running state and unread count, and the feed count. The
expected projection is maintained independently of the fixture's wire model.
The native and browser projections must both match those expectations.

## Reading the output

The driver prints JSON lines. Separate counters distinguish generated changes,
frames sent, events fetched, host callbacks, published store revisions and
structural revisions. A callback can process an entire catch-up page. A full
snapshot can replace a missing range. Neither count is a per-event apply count.
The request budget allows one initial sidebar fetch and stream, then one new
stream per interruption, bounded catch-up pages, and a single sidebar fetch for
the expired range. No unrelated endpoint is allowed. Response bytes include
application payloads and SSE frames, excluding HTTP headers and TLS overhead.

`observedSettleMs` includes the harness observation interval after the final
send. `maxLatenessMs` measures generator scheduling skew. `updateMs` is time
inside the test client's update calls. `cumulativeMaxUpdateMs` covers all calls
since startup. Memory samples are process RSS on Mac and Wasm allocation and
available JS heap counters in Chromium. Compare growth within one target, as
the memory measures have different scopes.
