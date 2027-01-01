# Workspace store integration tests

Run from the package root on a Mac with the package toolchain, Node 24 or later, Playwright and Chromium available. Set `PLAYWRIGHT_ROOT` to the Playwright module directory and `PW_PREINSTALLED` to a compatible Chromium executable if they are outside the normal locations. The fixture also needs the synthetic avatar assets under `tests/auth/fixtures/avatars`.

```sh
node --test --test-concurrency=1 tests/workspace/fixture/*.test.mjs
tests/workspace/integration/check
```

Run with TCP loopback available. Every listener binds to an ephemeral port on 127.0.0.1. The test entry compiles the app's actual workspace store with the package IO adapters, a disposable profile and a synthetic Cloud server. No app service or signed-in user is needed. Both targets run in sequence. The build script removes its private temporary directory on exit.

The browser uses the package's QA transport to map the hosted origin onto loopback. The real Blood controller starts signed out, navigates to the synthetic sign-in page, checks the returned session and binds workspace requests. A reload opens the saved descriptor through the controller. The tests can hold the session check while inspecting the restored data. The host never supplies a cookie, a session marker or a web token. The native store driver obtains each synthetic grant over the local fixture's HTTP flow.

To run only the checkout, read-state and pending edit regressions, pass the Node selector through the build script.

```sh
tests/workspace/integration/check --test-name-pattern='checkout totals|deleted checkout|independent task|authorize one pending edit' tests/workspace/integration/scenarios.mjs
```

The deterministic Wasm probe can deliver canceled callbacks, out-of-order grants and early timers. The native and Chromium scenarios exercise the real request paths, pagination, dropped streams, stale subscriptions, session changes and the first restored store state. The packaged app tests separately verify drawing, presentation and startup with the network unavailable.

`WORKSPACE_TEST_TIMINGS=1` records up to 20,000 native command samples per host. Each contains the operation name, the number of earlier commands still pending and the elapsed milliseconds through response parsing. This includes pipe and main-thread waiting. The separate host counters cover native callback work. Neither measures a presented window. The timing log excludes command arguments, response contents and session credentials.

## Drafts and teams

An explicit `drafts` option on Studio enables owner-only creation and reuse. Choose `both` for an existing empty draft followed by a newer saved composer, `nonempty` for the composer alone, or `none` for no existing drafts. The harness rejects regular task creation and message sends. A client that sends its own task and agent IDs receives that pair with HTTP 201. Replaying the same IDs returns the existing draft with 201 and no additional commit. An ID-free request reuses an empty draft with 200.

`holdNext('draft')` holds a prepared reply. `failNext('draft')` rejects before committing. `loseNextAck('draft')` closes the connection after committing. A browser can transparently repeat the same request on a fresh connection. The test verifies a single store request and a single browser fetch in that case. To require a new user action, `loseNextAck('draft', {afterHeaders:true})` interrupts the response body. Both paths check the operation, task, agent and number of commits. Other cases exercise a dormant restored draft and closing a tab before the reply arrives. The team list is fetched on demand, with failure, recovery and offline lookup checked separately.

## Checking a local restart

`client.committed()` waits for the latest local generation with no pending writes. `client.relaunch({paused:true})` starts a fresh native process with the same private profile or reloads the browser page in the same isolated context. The driver retains the synthetic grant in memory. `client.restored()` waits for the first local workspace and `client.command('first')` returns what it contained before any authenticated response. `client.command('resume')` starts background reconciliation. On Mac an activation returned by `client.prepare(label)` also accepts `{paused:true}`.

The checkpoint test compares all 1,000 saved rows, the event cursor, local generation and theme while the workspace connection is paused. It submits the last title and checks for zero remote search calls. The visible palette filters local rows in a separate UI test. Full offline application startup, including cached web assets and session restoration, needs the packaged app tests. The storage tests use the normal native SQLite and web IndexedDB adapters.

The journal test restarts with a pending preference, profile status and sidebar move, confirms one server commit each, then restarts offline again. The conflict test changes the same preference on the server alongside a separate preference, a task deletion and an insertion. The native switch test alternates saved profiles without starting a request.

## Checking nested work, unread indicators and checkout totals

`createWorkspace({tall:true,avatars:true})` gives Studio a quest, two levels of work, a separate task mention, protected pictures and a second server. Use `visibleLines:true` to place the second checkout on Update design tokens. The saved layout remains the same. In `hierarchy.mjs`, the first stream is held before its hello, then the repository response is held after it is prepared. The tests check that the batch starts once after hello and that a newer deletion survives the delayed response. They also check the saved counts on a native restart or page reload while all workspace HTTP is held.

`createWorkspace({readMatrix:true})` starts a separate quiet quest with a joined channel. Use `studio.readState('quest','new_messages')`, `studio.readState('child','turn_finished')` or `studio.readState('deep','mention')`. Each returns the new events for optional replay. `read` clears the specified conversation. On the quest it clears the task membership and its mentions. The channel accepts `manual`, `mute`, `unmute` and `read`. The child unread preference is local and can be changed in the test host with `client.command('subtaskUnread', true)`.

`createWorkspace({pipelines:true})` tests a legacy page with a same-name task, channel and saved URL. `studio.pipelineNav(false)` removes just the built-in destination. `createWorkspace({rows:5000,taskPictures:{Studio:[6,5000]}})` gives two independent pictures. Use `studio.taskAvatar('replacement',6)`, change the picture again and pass the first batch to `studio.staleTaskAvatar(batch)` to deliver an old version at a newer cursor.

## Driving a measurement

Pass another Node entry to `tests/workspace/integration/check` to reuse the host setup. A driver beside this file can use the following imports.

```js
import { runStore } from './run.mjs';
await runStore({ target: 'mac', rows: 1000 }, async ({ studio, fixture, client }) => {
  const activate = await client.prepare('Orbit');
  const start = performance.now();
  await activate();
  await client.until(s => s.restored && s.server === 'Orbit', 'switch');
  console.log(performance.now() - start, fixture.server('Orbit').metrics().endpoints);
});
```

`target` accepts `mac` or `web`. `prepare` is native only and keeps the grant inside its activation function. A hosted server gets its own origin. A same-origin account test opts into `sharedStudio` and signs out before starting a second membership. `client.state()` returns the current store summary. `client.command('first')` captures the first restored summary in the event that installed it. `client.projection()` walks all visible tasks, so sample it outside timed workloads. `client.metrics()` includes event counts, cumulative and maximum update time, and memory measurements available from the chosen host.

## Repeatable conditions

`createWorkspace` in `../fixture/workspace.mjs` accepts `populated`, `multiOwner`, `avatars`, `rows`, `extraMentions`, `mentionPageSize`, `settings` and the synthetic scale manifest. The populated Studio example has 25 tasks, a folder, a nested child and a split. Scale servers keep one entry per task with seventeen pins. `fixture.server(name)` selects a server's own controls. `fixture.holdAll()` returns a gate that pauses subsequent API calls while the existing stream remains connected and silent. Release it in `finally`.

- `server.holdNext(operation)` exposes an `entered` promise and a `release()` method. Use bounded waits. `server.failNext` rejects before commit. `server.loseNextAck` commits a change, drops the event stream and closes the HTTP response. Its journal remains available for reconciliation.
- `server.offline()` closes the workspace transport. `server.offlineChanges()` changes two settings, removes a loose task and inserts another. `server.offline(false)` restores transport availability. The hosted shell and authentication transport have separate checks.
- `server.delay(operation, milliseconds)` adds delay to one operation. A Cloud server configured with `delayMs` already delays every API dispatch. Avoid applying both for a single latency profile.
- `server.metrics()` counts attempts, commits, dropped replies, stream frames, catch-up pages and application body bytes. On routes with mutation IDs, `distinctMutations` counts at most 4096 unique IDs and `mutationOverflow` reports truncation. `server.timings()` includes the last 512 requests on the Node monotonic clock. Neither report records raw credentials, request bodies or query text.

## Separate picture and branch data

`multiOwner:true` provides eight tasks in Studio. Avery and Sam alternate as owners. Expand the second task and its first child to exercise both descendant levels. The fifth task has an emoji and the sixth has a protected picture. Use `server.taskAvatar('replacement')` for a version change at the same URL, `missing` to remove the image or `original` to restore its first bytes. The synthetic source files are `orbit.png` and `replacement.png` in the auth fixture. A second signed-in member on the same Studio origin has separate data when both fixtures use `sharedStudio:true`.

## Placement checks

The test entry uses the store's preview and drop functions. It reads the real rows and widget spans and compares them with the fixture after each move. The checks cover insertion into a list, large and small pin order, an empty target, section reorder, moving into and out of a folder, creating a split, lifting a member and hiding a split child. The recovery test rejects a write, queues the retry while paused and discards its successful response after commit. A separate eligibility test clears one saved scope on confirmed revocation and checks a delayed search response. Ordinary pointer capture, presentation and animation remain packaged UI checks.
