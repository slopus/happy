# Browser Runtime (Agent Browser PoC)

Plan/spec: Saydo `specs/agent-browser-poc/` (spec, plan, contracts, acceptance).
This file records the implementation decisions made at T01 and the module
boundaries. `contracts.ts` is the typed version of the plan's contract.

## T01 findings that shaped this

- Agent sessions are spawned by the Happy daemon as detached children
  (`daemon/run.ts` spawnSession). Nothing aborts a turn when the Desktop client
  disconnects; only abort/stop/archive/idle-reaper end it. Follow-up messages go
  through the server (`POST /v3/sessions/:id/messages`, `happy agent prompt`).
- Existing `mcp__happy__browser_*` tools go session MCP → daemon `/browser/request`
  → extension WebSocket. A missing `tabId` falls back to the active tab inside
  the extension (`protocol.js` resolveTab).
- No SQLite dependency; durable state elsewhere uses temp-file + fsync + rename
  + directory fsync (`checkpoint/checkpointTurnApplyJournal.ts`). `node:sqlite`
  is unavailable on the supported Node 20 floor, so TaskStore reuses that
  pattern (no new dependency).
- Agents are not sandboxed by default and can read `~/.happy`. Runtime secrets
  therefore never live under `~/.happy` and never on the agent's host
  filesystem: the Runtime, Chromium, profile and journal run in Linux
  containers; the host only holds an agent grant (whose power equals the agent
  tool surface) and the harness issuer key under a harness-only directory.

## Topology (PoC substitute for "separate Linux execution machine")

```
macOS host (execution machine H' + client C on the same box — see results)
  Happy daemon + real agent session (claude)       Desktop (Electron) = client C
     │ MCP tools browser_task_* (agentTools.ts)        │ console / approve / takeover
     ▼                                                 ▼
  127.0.0.1:<runtime-port> ── HTTP JSON (bearer grant / interactive capability)
  ┌──── docker networks abp-<runId>-a / -b (OrbStack Linux), one per browser ────┐
  │ runtime container: node runtimeMain (TaskStore volume, writer lock)   │
  │    └─ CDP over ws ─► browser container(s) per profile:                │
  │         Xvfb + Chromium (--remote-debugging-port, internal only)      │
  │         + noVNC (published 127.0.0.1) + browserInstanceId file        │
  │ fixture container: site A (a.poc-one.test), site B (b.poc-two.test), │
  │    control/ledger API (harness token), barrier                        │
  └───────────────────────────────────────────────────────────────────────┘
```

## Modules (src/browserRuntime)

| File | Responsibility | Must not |
|---|---|---|
| contracts.ts | IDs, DTOs, error codes, limits, driver port, API port | I/O |
| taskStore.ts | durable task/action/approval/event records, dedupe, seq, writer lock + fencing, quota | know about CDP |
| stateMachine.ts | pure transition rules (status × event → status), pause reasons | I/O |
| inputLease.ts | per-tab owner/epoch/segment, profile or tab user fence | persist by itself |
| policy.ts | origin allowlist, fixture action risk classes, approval binding hash, redaction | trust page text |
| auth.ts | grant/capability sign+verify, revocation list | accept identity from request JSON |
| runtime.ts | BrowserRuntimeApi: all operations, batch worker, cancel fence, recovery | hold a lock across driver awaits |
| drivers/cdpDriver.ts | explicit target CDP driver, OOPIF, refs, screenshot, trusted input | active-tab fallback, Runtime.evaluate exposure |
| server.ts / runtimeMain.ts | HTTP transport, health, single instance | business rules |
| agentTools.ts | MCP tool surface for the agent (claude/utils/startHappyServer wiring) | approve/takeOver |

Harness and fixture: `scripts/browser-poc/` (fixture server, container images,
runner, A01–A12 scenarios). Unit tests next to modules (`*.test.ts`, unit
project). Browser E2E suites are `src/browserRuntime/e2e/*.poc.test.ts` in the
`browser-poc` vitest project (needs docker).

## As built (2026-09-25)

- Each browser container sits on its own network (`abp-<run>-a` / `-b`); the Runtime and
  the fixture join both, so a browser or page can never reach the other profile's CDP.
  The CDP proxy accepts only `Host: browser-<profile>:9223`; noVNC needs a per-run password.
- Owned tabs are opened as background windows (a background tab in the user's window is
  hidden in a headful browser and cannot be captured), capped per profile (see "Agent windows").
- Refs resolve only against snapshots the agent received; dispatch-time checks use
  `describeRef` (no new snapshot). Approvals persist a structural element identity so a
  pending approval survives a Runtime-only restart when document and node are unchanged.
- Writer lock = heartbeat lease (5 s refresh, stale after 20 s) + fencing token;
  `runtimeMain` waits for a dead writer's lease to expire before giving up.
- Acceptance results, gates and the No-go verdict: Saydo `specs/agent-browser-poc/results.md`.

## Deployment readiness (S2, 2026-09-25)

Saydo `specs/agent-browser-deploy/` D3 (verify), D4, D8, D9, D10 (Runtime side).

- Modes: without `ABP_CONFIG_FILE` the Runtime runs exactly as the PoC harness (abp1 keys file,
  TCP admin with bearer). With `/etc/abp/runtime.json` (`runtimeConfig.ts`, schema-validated)
  identity, profile owners (`profiles[].principalId`) and `trustedIssuers` come from the file.
  `authMode: "production"` accepts interactive capabilities only as `abp2` (Ed25519, `aud` =
  machineId, `iss` = saycode-server, lifetime ≤ 5 min), keeps internally minted abp1 agent
  grants, creates the agent key inside the state volume, and serves admin on a 0600 unix socket.
- Profile assignments (runtime.json schema 2, required in production; 2026-09-30): each profile has
  an `assignmentId` (128-bit hex) that `abp-stack set-principal` draws anew for every reassignment
  and every rollback, and keeps across ordinary restarts. At start-up, before any request (API,
  viewer ticket, broker) is admitted, `BrowserRuntime` ends whatever another assignment (or owner)
  left, also when the same owner is back (A → B → A): its spaces close (`principal-changed`, off the
  quota), its unfinished tasks end `cancelled` with pending approvals expired and resume claims
  cleared, in-flight writes become uncertain outcomes (kept by retention), input control is
  released. Only then `assignments.json` records the assignment; a failed or interrupted cleanup
  keeps every API call and broker route `RUNTIME_UNAVAILABLE` and runs again on the next start.
  Spaces and tasks carry their assignment; agent grants carry theirs and are refused in any other
  (token check and task API). The owner may still read an earlier assignment's records
  (`getTask`, `subscribe`), nothing else. The broker revokes registrations of another assignment at
  start (sessions ended) and keeps a durable ledger of each logical session's assignment, so a
  resumed chat of an earlier assignment cannot bind again. Resumes, forks and recoveries register
  with their lineage (parent session ids — a resume names the session itself — and
  `claude:`/`codex:` conversation ids; trusted as the daemon token holder). A lineage is admitted
  only when a parent bound in the current assignment vouches for it (or, without parents, every
  conversation is recorded in it); anything known from another assignment, or unknown (from before
  the ledger, or a lost state volume), is refused, so such a chat continues without a browser grant.
  A fresh chat (no lineage) is always admitted. A registration refused with retryable
  `RUNTIME_UNAVAILABLE` (admission held) is retried by the daemon for up to 60 s before the spawn;
  a bind, in the background for up to 10 minutes (the unbound registration issues nothing); a denial, the
  deadline or the session's end revokes it. Attention of earlier assignments or
  retired sessions is suppressed (the feed cursor still advances). `admissionHold: true` (a
  reassignment not yet verified by abp-stack) keeps admission closed until the root-only admin
  socket's `POST /admin/open-admission { assignments }` (checked against config and the completed
  cleanup); `GET /admin/ready` reports checks, admission, applied assignments and configured
  profiles under the API fence.
- Broker (`broker.ts`, `/run/abp/broker.sock` 0660): the daemon registers at spawn (the Happy
  session id does not exist yet), binds the registration when the session reports its id, and
  revokes it at exit; session processes get 55-minute grants with their per-session secret
  (`brokerGrantSource.ts`) and renew 5 minutes early. `GET /v1/attention` serves the outbox.
  Registry changes, issuance and revocation are serialized after the request body is read.
  Every revocation attempt first persists a `revoking` tombstone (issuance blocked, grant ids
  kept; registry rename + directory fsync), revokes each grant, then drops the registration.
  From start-up, tombstoned grant ids are on the task API's credential denylist
  (`withRevokingGrants`, broker started before the API) and `/v1/ready` reports
  `revocations: false` until the background replay (retried) finishes them. The daemon keeps
  unconfirmed revocations in `~/.happy/browser-task-revocations.json` (exclusive temp file,
  fsync, rename, directory fsync; failed writes retried) and retries them with backoff
  (≤ 5 min) across restarts; an unreadable or malformed queue disables the daemon broker
  instead of being read as empty.
- Attention outbox (`attention.ts`): transitions are tagged `data.attention` at commit time
  (approval decided, takeover released, user resume, recovery); the outbox observes TaskStore
  commits and `reconcile()` repairs a crash between the task commit and the outbox write.
  Readers see only sequences already on disk (a failed write is retried), so repair never
  reassigns a sequence the daemon acknowledged. A per-task `unresolved` index, independent of
  the 1,000-event retention, feeds the `CURSOR_EXPIRED` snapshot. Expiry: `afterSeq + 1 < oldestSeq`.
- User resume (D8): interactive `resume` only from `user-input-complete`, and only while the
  task's stored grant is valid; approval waits, uncertain writes, cancel requests and
  browser replacement are never released by the user. Completion uses the same rules as the
  agent's resume (`userWaitCompleted`): a handoff needs no check (the agent re-observes), a
  login needs the site's `loginCompleteWhen`, other waits their predicate; a wait without a
  recorded condition is refused. The final write rechecks task state, grant validity and
  input ownership, since the login check awaits the browser, and records `user-resumed`.
- Task space reclamation (spaces otherwise outlive aborted sessions and fill
  `maxSpacesPerProfile`, which is runtime.json config, default min(4, maxAgentWindows); the
  harness keeps the PoC limit of 2):
  - Session end: the broker's session revocation calls `endSession` under the tombstone
    (failure or crash retried like a grant revocation). The session's spaces are durably
    marked `reclaimReason: 'session-ended'` and its unfinished tasks go through the cancel
    fence.
  - `reclaimSpaces` (at start, every 30 s, and right after a session ends) closes marked
    spaces tab by tab once no batch is running. It also closes spaces whose tasks are all
    finished and that were idle for `spaceIdleReclaimMs` (default 15 min; harness only with
    `ABP_SPACE_IDLE_RECLAIM_MS`). Closed or reclaiming spaces refuse `createTask` and
    `openPage` (CONFLICT, "create a new task space").
  - Retained work: a task whose write outcome is unknown stays paused
    (`cancelled-with-unknown-effect`, visible in the console) with its space and tabs. That
    space no longer counts against the quota, except reclaiming spaces beyond 2 per profile
    (`RECLAIMING_SPACE_RESERVE`), so a pile-up still surfaces as `QUOTA_EXCEEDED`. The
    operator reconciles the action (admin `reconcile-action`) or force-closes the space.
    Its windows still count toward `maxAgentWindows`.
  - A tab blocking unload stays open, is recorded in `reclaimBlockedTabs` and reported, and
    is retried on each pass.
  - Tabs kept for the user (2026-10-29): see "Tab provenance and tabs kept for the user"
    below. Reclamation never closes them; a space holding one stays open (reclaiming) and
    every pass reports them as `retainedTabs`.
  - Operator: admin socket `GET /admin/spaces` (owner session, tasks, tabs, kept tabs, age, counted)
    and `POST /admin/close-space { taskSpaceId, force? }` (cancel, then close; `force`
    also closes a space with unknown-outcome tasks, whose records stay for reconcile, and
    tabs kept for the user).
    TODO (S6 installer stream): wire `abp-stack spaces list|close <id> [--force]` to these.
- Imported site cookies (personal desktop only, 2026-11-10, Desktop ADR-087): Saycode Desktop
  decrypts the cookies its user chose for one host and sends them through the daemon's
  Desktop-only control routes `/browser/desktop-login/cookies/{set,remove,list}` (capability
  `cookieImport: 1`) to the admin socket's `POST /admin/cookies/set|remove` and
  `GET /admin/cookies`. The runtime starts the browser if needed and writes each cookie with
  `Storage.setCookies` into the default context (host-only cookies by URL so they stay
  host-only), and keeps `cookie-imports.json` in the state dir with keys only, never values.
  Removal writes the recorded keys expired. No agent grant, interactive capability or
  `/v1/ops` operation reaches these; values go in and never come back out.
- Retention (`retentionDays`, config mode, at start and hourly): terminal tasks without
  uncertain actions whose last change is older than the retention are deleted
  (`BrowserRuntime.purgeExpiredTasks`). Their still-open browser tabs are closed first and
  only then dropped from the space; if one cannot be closed (browser unreachable,
  beforeunload, a user holding it) the task keeps all its state and the next run (also after
  a restart) retries. The store never deletes a task whose tab is still open. The task
  directory (journal, checkpoint with approvals,
  batches and request records) is renamed into `tasks-purged/` — the commit point — then the
  space references (tabs, targets, lease epochs, request records naming the task) are dropped
  and the directory removed; an interrupted deletion finishes on the next open or run. The
  attention outbox forgets the task's cursor and unresolved entry (or prunes them at
  reconcile after a crash); its old feed events age out.
- Writer lock (D9): the image entrypoint runs `exec flock -n -E 75 -F <state>/runtime.flock node`;
  production refuses to start unless `/proc/locks` shows this pid holding it. The heartbeat
  lease and fencing token stay. The Runtime runs as uid 10870 (no host login user).
- Production start (`privilegeDrop.ts`): the installed permissions are `/etc/abp/runtime.json`
  root 0600 and `/run/abp` root:abp-session 0750, so the container starts as root with only
  SETUID/SETGID (`--user 0:0 --cap-drop ALL --cap-add SETUID --cap-add SETGID
  --security-opt no-new-privileges`). The entrypoint creates the state dir and lock file as the
  runtime user; node reads the config, binds broker (root:abp-session 0660, group by
  membership) and admin (root 0600) sockets, then drops to `ABP_RUNTIME_UID/GID` and exits if
  any capability is left. If that fails it closes the sockets and exits before the state
  volume, any browser or the task API is opened (`runtimeProcess.test.ts`). The production
  smoke audits `/proc/1/fd`: no config descriptor, one `runtime.flock`, the two listeners.
  The harness still runs the image as uid 10870 directly.

  lease and fencing token stay. The container runs as uid 10870 (no host login user).

## Shared Linux page view

`sharedPageView` in `runtime.json` defaults on only for Linux, schema 2, production auth and shared tenancy.
It selects the existing CDP Page View API instead of the profile-wide viewer. The Runtime does not load
the VNC password or create a viewer proxy, even when endpoints are configured. The daemon checks local
health before advertising support and before forwarding a customer-bound console request. Upgrade the
issuer and Desktop/daemon first: old tokens lack the signed `sharedSessionVerified: 1` owner check.

- Bootstrap with `pageViewInfo`; all other interactive calls require a signed `pageViewScope` for the
  logical session and current browser binding. A restart needs a new binding. Session-exclusive spaces
  only: no joining another chat, delegated client, or reuse of a previously multi-member space. Quotas,
  capture budget and site storage (including login) are still shared **within** one user's profile.
- User ownership, pending takeover and CDP input drain fence just the target tab. Each space persists
  one human owner in its own `profileUserOwner` field. A second tab in that space needs release first.
  Unknown input on restart fences the task's tabs, or the profile if the tabs are unknown. Explicit
  profile fences are always global. Giving control back does not resume the agent.
- Finish active work, release control and reconcile uncertain input before switching modes in either
  direction: ownership and request deduplication have different scopes. For managed machines use
  `abp-install --shared-page-view false` so rollback survives runtime config regeneration. For unmanaged
  machines set `sharedPageView: false` and restart. Do not expose CDP or x11vnc outside the private profile networks.

## Runtime viewer (S4, 2026-09-25)

Saydo `specs/agent-browser-deploy/` D2. Files: `viewerProxy.ts`, `rfb.ts`, `server.ts` routes.

- `POST /v1/ops/viewerTicket` (interactive operation) → one-time ticket, 30 s or the capability's expiry,
  bound to the capability and profile. `GET /v1/viewer/websockify?ticket=` spends the ticket even when
  refused.
- **Authorization boundary = the ticket.** It is obtainable only with a live interactive capability
  (server-signed abp2 in production) for that profile, 256-bit random, single use, ≤ 30 s, and the
  connection stays bound to the capability (expiry/revocation close it; input additionally needs the
  capability's viewer to own the takeover lease).
- `Origin` is defense in depth, not a boundary. Accepted: a configured `viewerOrigins` entry, or any
  http loopback origin when the Host is a loopback literal. That refuses other sites' pages reaching the
  Runtime port directly and DNS-rebound names, but behind the Saycode machine tunnel it proves nothing:
  the happy-server preview relay rewrites Origin to loopback, so every relayed viewer passes it. The
  contract line "Origin은 Runtime 자기 origin 또는 설정된 터널 origin만" is therefore not an effective
  control through the tunnel; checking the viewer page's real origin would have to happen at the relay.
- Two independent RFB sessions per connection: RFB 3.8 server to the viewer (security None — the ticket
  authenticated it; desktop name replaced), RFB client of x11vnc (VNC authentication with the per-run
  password, shared). x11vnc listens on the profile network (no `-localhost`), is never published.
- Viewer→upstream: every message is parsed (`rfb.ts` generator parsers + `StreamFramer`). SetPixelFormat,
  SetEncodings (≤ 64, filtered to Raw/CopyRect/Hextile/DesktopSize/Cursor) and
  FramebufferUpdateRequest pass. Key/Pointer/ClientCutText (≤ 64 KiB) pass only while every user-owned
  tab of the profile belongs to this capability's viewer, no takeover is settling and the capability is
  live. Each change of that state bumps an authorization epoch (`InputLeaseManager.subscribe`, admin
  revocation calls `ViewerProxy.revokeCapability` synchronously). An input message is bound to the epoch
  at its type byte, checked when complete and again right before `socket.write` (queued input under
  backpressure); a mismatch discards it without losing framing. At most 16 distinct keys are held.
- Control loss: queued input is dropped. With no input ever written the connection stays view-only.
  Otherwise bytes may already be in flight, so the proxy writes key-up / button release for what was
  actually written (not queued intent), sends EOF, closes the viewer (4002 = reconnect with a new
  ticket; 4001 on capability expiry/revocation) and fences the profile (`InputLeaseManager.fenceProfile`)
  until x11vnc closes its side. The fence blocks every new input owner: agent acquire and user
  takeOver get STALE_LEASE, and `userControl` reports settling, so a replacement viewer (even one of the
  same viewer session that still owns the lease) gets no input through until the drain completes.
  Setting and lifting a fence notify viewers. x11vnc processes messages in order and
  closes only after reading EOF, so its close proves the input and releases were consumed; a
  FramebufferUpdateRequest round-trip cannot (libvncserver merges requests and may answer an older one).
  A hung x11vnc keeps the fence (fail closed, logged after 10 s). An agent step or a takeover during the
  fence gets STALE_LEASE before any intent or lease change is written.
- Upstream→viewer: framed, not byte-passthrough. The server stream's lengths follow from headers only
  for the filtered encodings, so the proxy validates every header (message type, rectangle inside the
  framebuffer, encoding actually requested, ZRLE/cut-text length bounds) before forwarding and streams
  the payload. A malformed or unexpected server message closes the connection (1011) instead of reaching
  the viewer's decoder. Tight and ZRLE are not offered: their zlib payload could only be bounded by
  inflating it in the Runtime (a 1x1 ZRLE rectangle can expand to 512 KiB). Cost: noVNC uses Hextile
  (more bandwidth over the tunnel).
- `/viewer/` serves the pinned noVNC client (Runtime image copies Debian bookworm `novnc=1:1.3.0-1`,
  no CDN; `vnc_lite.html?path=v1/viewer/websockify%3Fticket%3D…`). The Runtime adds three inline scripts to
  `vnc_lite.html` only: one before noVNC's module hands the page's RFB object to its same-origin console as
  `window.__abpRfb` (first assignment of `scaleViewport`, initial value from the console's
  `__abpViewerFit`; `viewOnly` from `__abpViewerControl` = the user holds the shown task's control, so
  without control a wheel over an actual-size screen pans the frame instead of being swallowed), one
  last in `<head>` restores `?path=` a relay stripped. The third reports each viewer WebSocket close code
  to the same-origin console (`abp-viewer-closed`); on 4002 the console asks for a new ticket and reconnects
  (noVNC drops the screen on close), showing "reconnecting" in the frame. Fit / actual size in the
  console is therefore noVNC's own `scaleViewport` switched in place (same frame, same ticket; the lease
  and capability are untouched); `resizeSession` is never set, so the display size never changes the
  remote resolution. Verified with the pinned 1.3.0 (class accessor) and Debian 1.0.0 (prototype accessor).
- Console (`GET /console`, consolePage.ts; aplus `agent-browser-screen-first`): one column that fills the
  window — header with the task menu (`#taskMenu`, `#needCount` = tasks needing the user, shown while
  closed), approval card when one is pending, one state + control bar, then the screen taking the width
  and the remaining height; Activity and Advanced are buttons on the screen's head line whose panels
  open under it, closed by default. Fit (`#fitToggle`) / actual size (`#actualSize`) as above.
- Harness: `poc.mjs up --viewer runtime` (pocStack `viewer: 'runtime'`) is the production layout — no
  websockify, nothing published but the Runtime. The default harness layout still starts and publishes
  noVNC (`ABP_HARNESS_NOVNC=1`) because A11 probes it directly; A04/A09 inject human input with xdotool
  on the display and do not depend on either viewer. The browser image starts websockify only when
  `ABP_HARNESS_NOVNC=1`.

## Deployment readiness (Saydo `specs/agent-browser-deploy/`, S5: D5–D7)

### Agent windows (D5)

Spike 2026-09-25 against the pinned headful Chromium 153.0.8010.52 (`abp-browser:pocfix`,
Xvfb, no window manager), reproducible with `scripts/browser-poc/spikes/window-placement/`.

| Question (anchor pool: driver-owned anchor tab per window, task tab via `window.open('about:blank','_blank','noopener')`) | Result |
|---|---|
| Lands in the anchor's window as its active tab | yes (every run); `window.open` returns null, target has `openerId` but `canAccessOpener: false` |
| Attach via `Target.targetCreated` + `attachToTarget` | yes |
| Paints for `Page.captureScreenshot` while other windows exist | yes (two task tabs in two anchor windows, exact colours) |
| Closing the task tab keeps the window/anchor; `beforeunload` still blocks `Page.close` | yes / yes |
| Anchor closed while a task tab is in its window | task tab survives, window stays (becomes unpooled) |
| **Does not take focus from the user's window** | **no: X input focus moved to the anchor window 3/3, a typed key reached the task tab 3/3.** `createTarget(newWindow, background)` kept focus 3/3 |

Memory (sum over Chromium processes in the container):

| | per window RSS / PSS | browser_ui targets per window | 400-window churn PSS (first 50 → 400) |
|---|---|---|---|
| default | +147 / +40 MiB | 2 (`chrome://omnibox-popup.top-chrome/…`) | 349 → 487 → 472 MiB |
| `--disable-features=WebUIOmniboxPopup,WebUIOmniboxAimPopup,WebUIOmniboxFullPopup` | +130 / +23 MiB | 0 | 340 → 387 → 422 MiB |

Decision: the anchor pool is **not** used (focus theft would send the viewer's keystrokes into an
agent tab). Instead: one background window per owned tab as before, at most `maxAgentWindows`
(default 4, `ABP_MAX_AGENT_WINDOWS`, ≤ tab quota) per profile, and the omnibox WebUI features off
in the browser image. Accounting (review P1-8): one reservation per target — taken before
`createTarget`, moved to the live target in the same tick, released only on `targetDestroyed`
(a failed cleanup keeps it); popups of owned tabs count too, and a popup over the cap is closed
with every request of it failed. Whether this meets the 30-minute soak criterion is measured by
`soak.mjs`, which reports cgroup memory and the Chromium process RSS sum separately.

### Tab provenance and tabs kept for the user (2026-10-29)

Provenance. A space tab is the agent's only because `openPage` created it; its disposition
(`SpaceRecord.tabDispositions[tabId]`, optional, compatible) records `createdBy: 'agent'`, and
`adoptedAtMs` when a restarted Runtime re-took it by its persisted targetId (adoption is not
creation). Everything else is of unknown origin and is never closed by task cleanup: popups
(their opener is known from CDP, their cause is not — a page timer or an earlier user popup can
open one during an agent click), and pages the user opens. The driver's existing security and
quota closes (disallowed origin, failed interception, over the window cap) are unchanged. No
popup, active tab or window position ever makes a page the agent's.

Kept for the user. From the moment a tab is handed to the user — a hand-off (`waitReason:
'handoff'`), a page that lands on a login or captcha wait — or a user takes it over, its
disposition carries `retained { reason, taskId, atMs }`, written before that step is acknowledged
(a failed write fails the takeover or the step). A takeover writes it first and then checks
again — credential, task not terminal or waiting for an approval, tab still open in its space,
lease epoch, in-flight driver call — and fences with no await in between: of two takeovers with
the same epoch one succeeds and one gets `STALE_LEASE`, and a task cancelled meanwhile is not
taken over. A refused takeover leaves the (sticky) record. The store's metadata queue only
serializes space writes; it does not lock the tab's lifecycle (driver events, and other work
after the write completes, can still run before the takeover continues), which is why the
final synchronous checks, not the queue, make the fence safe. The record is sticky: giving control back, resuming,
finishing, cancelling, the session ending, idling, expiring or a restart do not clear it. Such a
tab keeps its task, space, target, lease epoch and disposition records and stays counted against
`maxActiveTabs` and `maxAgentWindows`, and its task record is not purged:

- reclamation (session end, idle, operator without `force`) closes the space's other tabs and
  reports the kept ones as `retainedTabs`; the space stays open (reclaiming, counted beyond the
  reserve) and is reported on every pass;
- retention keeps the expired task; a local client's end completes without waiting for it;
- the agent's `closePage` and `closeSpace` refuse it (CONFLICT); only the operator's forced
  `close-space` closes it;
- once the user closed its window, the next cleanup drops it with its disposition (the space can
  then close and stop counting) — but only when the browser it was opened in, connected and of the
  same instance, no longer lists its persisted targetId (`BrowserDriver.targetExists`). The
  driver's own view is not evidence: a detached session, a crashed renderer or a remembered close
  leave a kept tab in place; while that cannot be asked (connection lost, another instance, no
  answer) it stays and is retried. Nothing is ever sent to such a tab;
- a restart re-adopts it in the same browser with the disposition unchanged; a replaced browser
  or a vanished target drops it (and its disposition) as before — nothing is re-attached by URL,
  active tab or window position;
- a tab without a disposition comes from a Runtime before dispositions. Its tasks only show a
  hand-off that is still current (a release, resume or finish clears it), so their silence proves
  nothing: at restart it gets `retained` when a current user wait or user control on it is shown,
  otherwise `retentionUnknown: true`. That `retained` reason can be inferred from task-level
  state (a task paused for user control marks each of its tabs), so it is not proof that the
  user controlled that particular tab. Either way the tab is kept exactly like a retained tab (also across further
  restarts, reclamation, agent close, local client end and retention), but not labelled a
  hand-off. Until that repair a missing disposition counts as kept too. Tabs this Runtime opens
  always carry their own disposition and close normally unless handed over.

Not covered: after a task is terminal, the user cannot take over a kept tab again (takeover and
the console listing still exclude finished tasks); the tab stays open in the profile's browser
until the operator closes it. A profile reassignment (another owner or assignment) ends the
previous assignment's spaces as before, kept tabs included. Stopping the browser stack still
ends every page.

Downgrade risk: a Runtime from before dispositions ignores them and closes kept tabs on its next
cleanup. Before running one on this state: fence new work, stop the Runtime only (keep the
browser), keep the state volume and the inventory of kept browserInstanceId/targetId pairs, and
either run a dispositions-aware Runtime or get an explicit decision for those targets. Do not
erase dispositions, lower quotas or stop the whole stack to make a downgrade look clean. No
command automates this.

Known gap, unchanged here: a popup opened before a Runtime restart is released
at the new connection's attach, so its requests are no longer checked (observed 2026-10-29: a
POST to a disallowed origin was sent after restart).

### Destinations before requests (review P0-3)

The driver auto-attaches every new page at browser level, paused (`waitForDebuggerOnStart`).
Owned tabs, their OOPIFs and workers, and their popups (recursively, including `noopener`) get
`Fetch.enable` before they run; other pages are released at once. Document, XHR, Fetch, Ping,
EventSource, CSP-report and Other requests whose destination is not an allowed origin of the tab
are failed unsent (redirect hops included); subresources (script, style, image, font, media) are
not checked. A popup whose document is stopped is closed. `blockedReports()` keeps origins only.
Not covered: WebSocket/WebTransport/WebRTC, service-worker-initiated fetches, subresource GETs.
A paused target answers only Fetch/auto-attach until resumed, and a same-site popup shares its
opener's renderer (over the cap it is resumed with its requests failed). Fail closed (integration
review P0-3): if interception (`Fetch.enable`) or recursive auto-attach cannot be established for a
popup or frame — or auto-attach for a worker, whose requests pause in its parent's session (workers
have no Fetch domain) — the target is never resumed: a popup is closed while paused, a frame or
worker stays paused, and the owning tab refuses further work (`RUNTIME_UNAVAILABLE`, `closeTab`
still allowed). Fault-injection hook: `testHooks.guardFailure`.

### Approval binding (D6)

- `describeRef` returns the complete form submission (`FormSubmission`): absolute action,
  method, enctype, effective target (own, else `<base target>`), every entry in submission order
  (duplicates kept), the submitter with `formaction/formmethod/formenctype` overrides. Built by
  hand (no `formdata` event) through `HTMLFormElement.prototype` getters. `formDigest` = SHA-256 of
  its canonical JSON. A form whose content cannot be bound — a non-empty password, a chosen file,
  a form-associated custom element — is `opaque`: its submit/form click is handed to the user
  (`awaiting-user`, `waitReason: 'handoff'`), never approved (review P0-5).
- The approval payload hash binds the digest, the live role/name, link URL and target. The
  persisted summary is value-free: method, destination without query, new-window flag, field
  names (review P0-6). The user sees the values in the viewer.
- Approve and dispatch re-describe the element; a different identity, digest, label or document
  expires the approval. The click carries the expectation into the driver (`DriverOptions.expect`),
  which re-checks it after the hover and arms a one-shot in-page guard: a capturing `submit`
  listener recomputes the submission and cancels a changed one; a `formdata` listener compares the
  final entries and destination. Verdicts reach the driver through an isolated-world binding
  (Runtime domain on only while armed). Independently of those page events (which a page can
  suppress), the submission candidate — the next document request of the form's frame, or of any
  frame/popup of the tab when the form targets another context — is verified at interception time,
  after every page handler ran (reviews P0-1, A1): method, URL with query and body (urlencoded,
  multipart, text/plain) must equal the approved submission (`drivers/submissionCheck.ts`), else it
  is not sent; a substituted navigation or an unverifiable request is not sent either.
- Driver checks right before input: same-node relabel → `STALE_REF`; for elements in iframes
  every ancestor document must hit the iframe element at the click point. A transformed or
  zoomed iframe (or ancestor) is not guessed: handed to the user (review P0-7).
- Limits: purely visual relabels (CSS `content`, images, canvas); JS that sends data itself
  (e.g. `fetch` in a click handler) to an allowed origin; a JS navigation of the form's frame right
  after a click on a form element is refused as a non-matching submission (conservative); step
  payload hashes in the journal are unkeyed.

### Site policy (D7)

- `sites: [{ origin, actions: [{ match, risk }], loginCompleteWhen }]` (`policy.ts`,
  `ABP_SITE_POLICY` JSON, validated strictly; required at startup). Match conditions: `kinds`
  (navigate, link, submit, form-click, click, fill), `targetPaths`/`pagePaths` (exact or `prefix*`),
  `namePrefixes`, `roles` — no regular expressions. First matching rule wins.
- Origins without a policy cannot be opened; the agent grant's origins are narrowed to sited
  origins for every navigation/redirect/observation.
- Decisions: `auto`, `requires-approval`, `handoff`, `deny`. Refused outright: destinations that
  are not http(s) (`javascript:`, `data:`, `vbscript:`, `mailto:` …) or not sited, for navigation,
  links and forms. A link inside a form is a form click. Unmatched submit / form click / other
  click / fill → approval (fills via the approval flow, value never persisted); links outside forms
  and navigation → automatic. `openPage` applies the navigation rules (a held page is not opened,
  `APPROVAL_REQUIRED`); a navigate step held by policy is handed to the user (review P0-1/2).
  Held for approval regardless of rules: elements without a snapshot label, elements in frames of
  unsited origins.
- After a handoff the user takes over, acts, releases; `resume` returns the task to
  `awaiting-agent` without re-running the step.
- Login completion uses the site's `loginCompleteWhen` (URL prefix + optional text/element);
  login *detection* is still the fixture's `/login` path rule.
- Harness mode: `testing/fixtureSitePolicy.ts` reproduces the PoC classifier for the synthetic origins.

### Hand-off reasons and returning a hand-off (2026-10-29)

- `TaskView.handoff` and `BatchResult.handoff` (optional `HandoffDetail { reason, tabId, actionId, atMs }`) come with
  `waitReason: 'handoff'`. The reason is only what the Runtime decided or the driver reported: `permission` (a
  navigation the site policy holds), `manual-control` (a form the digest cannot bind; a target the driver cannot
  verify, such as a transformed frame — `BrowserRuntimeError.handoff`), `file-chooser` (a gated driver's receipt
  reported `Page.fileChooserOpened` during the write: the write stays confirmed and the batch stops after it), `unknown`
  (a driver hand-off without a stated cause). A reader maps any other value, or no detail (an older Runtime), to the
  general hand-off.
- Not detected: browser permission prompts (camera, location, notifications) and OS dialogs, which no CDP event the
  driver uses reports; no native API is added for them. Nor a chooser opened after the call ended, during a click
  that waits for its postcondition, or on a driver without receipts. A reported chooser is not proof the write opened it.
- The detail is shown while the hand-off lasts (waiting, under the user's control or released until resumed, parked
  for a grant, recovering); the view hides it otherwise and an expiry drops it from the record. It only describes the
  wait: nothing reads it to decide what may run.
- A hand-off (and a login or captcha wait) goes back to the agent only by an explicit resume of the current state:
  the user's takeover, release (current lease epoch) and resume (current `stateVersion`, the task's stored grant
  valid), or the agent's resume after that release with a live grant. Never by a prompt closing (no event is acted
  on), a reconnect, a Runtime restart or a new grant:
  - a user wait parked for its expired grant goes back to `awaiting-user` on the agent's resume with a new grant
    (before: `awaiting-agent`, and the agent's next write ran without the user);
  - a task whose connection dropped while it was not running gets back the state it had (`statusAfterDisconnect`)
    also when the Runtime restarts before the reconnect, or a sweep finds it still `recovering` (before: `awaiting-agent`);
  - a wait lost with a replaced browser is cleared on resume, so a later grant expiry cannot restore it;
  - a wait the user already gave back (released, not resumed) stays given back when only its grant ended, in the
    sweep and in restart recovery, also while the connection was down: the agent resumes it with a new grant (a
    login still needs its site condition). A revoked running segment, a pending write or a replaced browser decide
    as before.
- The console names the known reasons and shows the general text otherwise; the user's control state comes first.

## Task-scoped Auto (2026-10-23 source candidate)

`approve` accepts either the existing bound action decision or a separate human-only
`{taskId, requestId, mode: "auto" | "manual", origins, runtimeId}` branch. A mode
change never consumes a pending approval or resumes a batch. Existing interactive
`approve` capability and task ownership checks apply; agent grants cannot change modes.

Consent lives only in `BrowserRuntime` memory. Exact origins must have been observed
in the task and admitted by its grant. A runtime nonce prevents stale clients from
replaying enables after a restart. Consent expires with the earlier human/agent
credential, and is discarded on task/session end, cancellation, grant revocation or
runtime restart. A disabled/replaced consent is checked again immediately before
CDP input; late descriptions and pointer preparation cannot retain earlier consent.

`policy.ts` applies explicit site policy and handoff rules first. Only unmatched,
non-form disclosure/tab interactions with live DOM evidence can gain automatic
classification. Unknown buttons, effectful labels and sensitive contexts still ask;
Auto never grants general sending, deletion, upload, payment or account privileges.
The CDP driver recomputes UI evidence after hover alongside the existing label/link/form
binding. DOM semantics are a conservative classifier, not proof of arbitrary site JS
being harmless; keep the admitted action set narrow when extending it. The existing
postcondition requirement for formerly approval-held clicks remains in effect.

The console shows the selected task's mode, exact sites, expiry and an explicit
scope dialog, with native modal focus/Escape handling. Missing `approvalMode` means
an older runtime: no enabled Auto control. Neither a new service/model nor a new
capability token format, organization policy, persisted consent or runtime pin is introduced.
Source changes require an ordinary reviewed runtime release before installed users see them.

Review hardening: consent also records the interactive capability ID, whose revocation
immediately invalidates the final input fence. Mode bookkeeping preserves the agent's
stateVersion and wakes subscribers by sequence only. Request IDs are bounded to 64
per active task, retained to prevent stale enables, and discarded on task/session end.
At the bound, manual revocation remains possible while further enables require a new
task. Failed requests are retriable only while no newer user choice superseded them;
in-flight requests never report success early. UI-evidence comparison applies only to
clicks that actually gained permission from Auto, preserving manual/site-auto behavior.

### Desktop approval entry

The console advertises task-scoped controls with `window.__abpTaskAutoControls === 1`. Desktop scoped launches withhold the interactive capability until this marker is confirmed. An older console never receives it through that path. `agentSessionId` is a UI selection hint, not authority: the task API still checks the capability owner/profile. An empty scope clears the previous selection and never picks another conversation. Approval cards share the explicit scope dialog; changing mode does not answer their pending approval.

## Agent observation output (2026-10-29)

`agentTools.ts` `wrapObservation` shapes the `Observation` DTO for the model in the observe tool,
in the direct `result.steps[]` of submit_batch and in `getTask`'s last batch. The DTO, the DOM
collector, refs and `sanitizeObservation` are unchanged; submit_batch's nested `task.lastBatch`
is passed through as before.

- Elements leave out `visible: true` and a `frameOrigin` equal to the origin of `url`. Applying
  the note's two rules gives back the DTO's elements exactly.
- Frame text is sent once when the frames' texts are the whole page text: the top document's
  text was collected (`frames[0]`, which the driver lists first) and `text` is the join of the
  non-empty frame texts, or `''` because a frame was denied. Then `pageText` is the top
  document's text and each other frame keeps its own `frames[].pageText`; a frame without
  `pageText` had no text collected. Otherwise (partial per-frame text, a fake driver) `pageText`
  stays the whole page text and frames keep theirs, as before, so no text is dropped. The note
  says which of the two the output is.

`cdpDriver.poc.test.ts` "agent observation output" checks this on real same- and cross-origin
frames. Measured through the real Runtime and tool handler on local fixtures, the observe tool
output is 40–52% smaller (bytes and local tokenizer estimates); a whole submit_batch response
shrinks less (18–25%) because `task.lastBatch` is unchanged. The longer note makes an observation
with a denied frame and fewer than about four elements slightly larger. The collector path is
untouched: timing the registered observe tool in-process (MCP client to response, through the
Runtime and CDP collection) against the code before this change on the same fixtures, in eight
interleaved rounds, gave the same median latency (within 1%) and overlapping p95 ranges.
Transport, network, UI and model latency were not measured.

## Input boundary and action receipts (2026-10-29)

A write step (navigate/click/fill) is split at its input: before it, a failure or fence is a
recoverable failure; from it on, an unknown outcome (`outcome-unknown`, operator reconcile) that
is never sent again. The durable intent, actionId reuse refusal and lease fencing are unchanged.

- Driver: navigate/click/fill send the write's input (pointer press and release, typed text or
  keys, the navigation) only through `OpContext.markDispatch(opts.validateDispatch)`; scroll,
  hover, focus and selecting the field's text come before it and are not treated as the write.
  `CdpDriver.gatesInputOnValidateDispatch` declares this. From the first input on, every failure
  (connection closed, timeout, abort, a session reported gone because the frame was replaced, a
  page check) is `mayHaveSideEffects: true, retryable: false`; navigate counts as side-effecting
  too. After typing, fill checks the field is still in the document; a field the page replaced
  meanwhile is `OUTCOME_UNKNOWN` instead of a success.
- The driver body can outlive a call that was given up (timeout, abort, a closed connection). So
  every further command of a write whose input began (the mouse release after the press, the key
  up after the key down) first checks the call was not given up and calls `validateDispatch`
  again, and every command that changes page state while preparing it (scroll into view, hover,
  focus and text selection, installing the submission guard) checks the same with
  `validateDispatch('prepare')`, which does not open the gate. Reads are not checked. After a
  fence (cancel, takeover, grant, another task's user control of the profile) nothing more is
  sent. What was already sent cannot be taken back: a press without its release, or a key down
  without its key up, may leave the page's pointer or key state pressed. The driver does not send
  a release or key up once control has passed, and the outcome stays unknown.
- Runtime: each write step has an in-memory input gate. `validateDispatch` (always passed for
  writes, not only for Auto, and again before each further command of the write) checks, with
  nothing awaited before the input: the gate is current,
  the worker not aborted, the task running and not cancelled, the intent still committed, the
  grant live, no disconnect since the intent (a per-profile connection epoch, so an input prepared
  on a lost connection is never sent on the next one), the browser instance, the tab's lease
  (including a user holding any tab of the profile) and Auto. Passing opens the gate.
- Fences (cancel, user takeover, grant revocation/expiry in sweep, driver disconnect) close the
  path to the gate first, then mark an intent whose gate never opened `skipped` instead of
  uncertain; the task ends `cancelled`, `user-control`, `grant-expired` or recovers to
  `awaiting-agent` without an unknown outcome. A worker's late result uses the same knowledge,
  and affirmative evidence wins: the driver call returned, the gate opened, or a fence already
  kept the action unknown. A destination refused after the input began (a blocked redirect), or
  an APPROVAL_REQUIRED after it (a later origin read that needs the user), is therefore an unknown
  outcome, not a safe failure or a hand-off; refusals and hand-offs before the input stay
  side-effect free. When a reconnect left the task running, the late result pauses it.
- Only a driver that declares the gate is trusted this way. For any other driver, or after a
  Runtime restart (the gate is not persisted), an interrupted intent stays an unknown outcome, as
  before: such a driver may have sent input before asking, so the Runtime's own refusal at the
  gate is no evidence, whichever of the late result and the fence's record comes first.
- Receipts: `StepResult.receipt` (and the `receipt` field of the step's driver-call or failure
  event) for gated drivers: `input` (`sent` once the gate opened) and what the driver saw during
  the call on that tab: dialogs (type only; the driver asks to dismiss them and does not await
  that), pages the tab opened (origin as known when
  the call ended, '' if not yet; `closed`), file choosers (mode). Bounded to 20 entries each.
  File choosers are observed with `Page.enable({ enableFileChooserOpenedEvent: true })` only; the
  driver does not intercept, answer or cancel them. A browser without that option reports none.
  The event can follow the answer to the release; one more round trip at the end of an observed
  click makes it likelier to be seen during the call, but that is a mitigation, not a protocol
  guarantee: an absent entry proves nothing.
  A receipt is what was observed, not causation: a page or the user can open a popup at the same
  time, and a page can react after the call. It never decides tab ownership or cleanup.

Not covered: exactly-once at the site; distinguishing, after a Runtime crash, an intent that never
reached its input (that would need a durable write before every input); an async popup, dialog or
chooser after the call ended; a page moving focus between the focus check and typing.
