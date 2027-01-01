# Fifty local Cloud workspaces

Use Node 24 from `packages/happy-desktop-blood` in an isolated QA checkout. The commands depend on the sibling `tests/auth/fixtures`, `tests/workspace/fixture` and `tests/workspace/load` modules. The responder uses only test credentials on one ephemeral IPv4 loopback port. No synthetic account or entry point is included in a normal build.

```sh
node --test tests/workspace/scale50/manifest.test.mjs
node tests/workspace/scale50/manifest.mjs
node tests/workspace/scale50/verify.mjs
node tests/workspace/scale50/service.mjs scale11 150
```

The validator signs into the synthetic account, checks the directory, gets a separate grant for every workspace, and verifies the exact range of task and session identifiers, a uniquely reachable final search result, and rejection of the wrong server grant. The final command runs the service until interrupted. It prints its loopback origin. The two arguments select the hosted browser server and per-request latency in milliseconds. Defaults are `scale01` and zero. The desktop follows the returned directory. Open only isolated QA clients against this origin.

`manifest.json` gives the name, identity, number of sessions and exact first, middle and last results for each server. The first 10 have 500 sessions apiece, the next 15 have 1,000, the next 15 have 2,000 and the last 10 have 5,000. Use `S01T00500`, `S11T01000`, `S26T02000` and `S50T05000` for representative final-session searches. Across all 50 servers the combined expected count is 100,000. Every accessible session has a stable task ID and agent ID. Compare exact IDs to diagnose duplicates or leaks, since a layout may give a session more than one surface.

## Controls for UI checks

Import `startScale` from `service.mjs` in the test process. Use `await startScale({webServer: 'scale11', delayMs: 150, serve})` with the existing application asset callback if testing a browser archive. Always call `await service.close()` in a `finally` block. Test controls are available only to that process.

- `service.holdAll()` stops new workspace replies. Call `gate.release()` on the returned gate when finished. With the existing stream silent, test Settings, local search and selection before releasing the gate.
- `service.server(key).metrics()` returns request counts, application bytes by endpoint, stream counts and current cursor. `timings()` provides operation boundaries. `server.offline(true)` disconnects that server. Also block client network access independently for a full offline restart test.
- Once `scale11` has one active stream, `const replay = service.replay('scale11')` initializes the 1,000-row workload. Check `replay.expected()` before and after `await replay.offscreen()` and each `await replay.cycle()`. Each cycle sends 10,000 durable changes in 28 seconds plus duplicate and out-of-order deliveries, a missing range and two disconnects. Wait for catch-up between cycles and compare ordered rows, unread state and final cursor using `assertProjection` from `../load/replay.mjs`.

Report the number of sessions loaded and actually reachable via the UI separately from the validator. The client limits an HTTP response to 16 MiB, a single event to 2 MiB and a saved workspace to 32 MiB, split into records of at most 1 MiB. Capture response sizes, input and drawing times, process memory and error or quota reports for both targets.
