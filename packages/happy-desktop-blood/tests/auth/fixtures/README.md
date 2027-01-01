# Local Cloud verification

## Shared controller

After the package toolchain setup, run `bash tests/auth/integration-check.sh` from the package. This compiles the real shared controller as optimized Wasm in an isolated test entry. The in-memory platform drives the native and hosted flows with a simulated clock and deliberately reordered replies. It checks every controller transition. Separate platform and app runs are needed to check actual storage, browser cookies and rendered frames.

## HTTP contract

Run from the repository root with Node 24+ and permission to connect to this run's loopback listener.

```sh
set -eu
umask 077
mkdir -p .context
TMPDIR=$(mktemp -d "$PWD/.context/cloud.XXXXXX")
export TMPDIR TEMP="$TMPDIR" TMP="$TMPDIR"
trap 'rm -rf "$TMPDIR"' EXIT
node --test --test-timeout=6000 packages/happy-desktop-blood/tests/auth/integration.test.mjs
```

The tests exercise the synthetic HTTP contract. Run the shared app separately for evidence of client behavior. No external service, user data, private keys or saved credentials are needed. The listener uses `127.0.0.1` on an ephemeral port. All control operations are in-process. It never forwards requests.

## App checks

Use a fresh private profile and server per scenario. Only the test build may use a fixture. Keep the unmodified ZIP in a separate directory for signed-out launch checks. Never register a URL scheme, launch a real browser login, or read or modify installed credentials. A different `HOME` by itself does not isolate Keychain. A new loopback port by itself does not isolate browser cookies.

```js
import { startCloud } from './fixtures/cloud.mjs';
import { createWorkspace } from '../workspace/fixture/workspace.mjs';

const fixture = createWorkspace();
const cloud = await startCloud({ workspace: fixture.workspace });
try {
    // Start the test build here. Keep the same cloud and profile for relaunch.
    // Capture cloud.stats() before and after each step.
} finally {
    fixture.close();
    await cloud.close();
}
```

- Mac QA uses `-DHB_QA=1`, `HAPPY_BLOOD_PROFILE` set to a fresh absolute scratch directory, and `HAPPY_BLOOD_QA_ORIGIN` set to `cloud.origin`. The test I/O primitive reads an inert authorization response as text. No callback reaches the OS. `sign-in.mjs` is for protocol and workspace-only tests. Use the app's sign-in button for app verification.
- Hosted web QA adds `serve(req, res)` to `startCloud` for a static copy of the web app with the QA I/O module. Restrict assets and all other traffic to the exact test origin. Block service workers, popups, external navigation and sockets. The login redirects stay local. Cookies are host-only and HttpOnly. The plain HTTP test listener omits the Secure attribute. The optional `picker: true` simulates a separate account picker origin whose cookie can list servers but cannot open a workspace. Use a fresh browser context for each origin.
- Never record callback URLs, request bodies, cookies, response bodies containing grants or authorization headers. `cloud.stats()` counts attempts and completed response statuses by endpoint. Bytes refer to request and response bodies, excluding URLs, headers, cookies, assets and workspace traffic. Use the workspace responder's counts for bootstrap, reads, writes and streams. The local `authorize` exchange simulates browser interaction and is reported separately from API calls.

### Restarting a signed-in browser process

For a saved Studio edit, use `createWorkspace({ sharedStudio: true })` and `startCloud({ workspace: fixture.workspace, serve, webServer: 'studio', sharedStudio: true, persistentSession: true })`. Keep the same listener and origin alive across a full browser exit and restart. Use a disposable persistent browser profile with all other origins blocked. Never copy or log profile data, cookies or handoff URLs.

The workspace-only option gives successful handoff and renewal a host-only HttpOnly Strict cookie with a ten-minute browser lifetime. This synthetic HTTP listener omits Secure and represents access and renewal with one opaque handle. The access lifetime reported by the service remains one hour. Default tests use session cookies. No browser state is installed by the fixture until a successful login.

Cloud uses independent access and renewal cookies, with lifetimes of one hour and 30 days. The fixture disables reuse of the previous handle immediately. This is stricter than the service’s retry behavior. A refusal clears the fixture cookie.

1. Sign in as Avery, save an edit offline, quit and reopen the same profile offline. Verify the saved Studio view and edit before permitting traffic. Reconnect and check one write to Avery and no duplicate on reload.
2. In fresh scenarios, clear cookies while preserving local app data, or call `cloud.expire('all')` before reconnect. No old edit may reach a workspace after a denial. Use `cloud.expire('access')` for recovery with a single renewal and fresh session confirmation.
3. To test a changed principal, call `cloud.select('harbor')` and complete a new same-origin login. Selection alone leaves the current cookie alone. Verify the new Studio membership belongs to Mina, with no old edit visible or sent to Mina.
4. Run successful logout, check the next session reports signed out, close the browser, stop the fixture and listener and remove the scratch profile.

Run `node --test tests/auth/integration-restart.mjs` from the package to verify access-only expiry, stale handle refusal and changed membership in memory. For the optional browser contract, place `integration-browser-restart.mjs` and the adjacent `fixtures/` in a private test workspace. Supply an isolated scratch `HOME` under `TMPDIR` and pass the approved Playwright `chromium` and headless shell path to `checkBrowserRestart(chromium, executablePath)`. The probe launches one browser at a time and starts its own single loopback listener. Run it only within the QA reservation. Its output covers browser storage and synthetic routes. Use a matching app build to check an actual saved edit.

### Checking a picker handoff between distinct hosts

For a single disposable browser context spanning both local hosts, start the picker with `picker: true, localhostPicker: true, serve` and Studio with `pickerOrigin: picker.origin, serve, workspace`. Both services bind to `127.0.0.1` on separate assigned ports. Map `localhost` to `127.0.0.1` in the isolated runner. Allow only those two exact origins. Use a separate static copy with the corresponding QA adapter at each origin. The picker can navigate to the other host only through an approved test adapter mapping the logical destination to its exact fixture equivalent. Keep the fragment in the navigation and never log it.

Studio accepts an initial cross-site `GET /` only for a document navigation with the configured picker as its exact referrer. The exception excludes login, API requests, images and query strings. Subsequent requests are same-origin. Cookie jars use different hostnames because a distinct port alone cannot isolate cookies. Delete the test context and close both services at the end.

## Sequences

1. Sign in as Avery. Expect Studio and **Design review**. On native, select Orbit and verify **Orbit launch checklist**. Restore with the same private profile and listener. Sign out, reopen, and verify signed-out state. For native call `cloud.select('harbor')` before a fresh sign-in for Mina. Expect **Gather launch notes** and no Avery data. On web the listener always represents one host. Create a fresh `startCloud({ webServer: 'harbor', workspace: fixture.workspace, serve })` and browser context, matching the QA adapter’s `https://harbor.happybases.com` logical host. Selecting Mina on the Studio listener must fail membership checks. Selecting Orbit on that listener still signs Avery into Studio.
2. Use `cloud.authorize(mode)` to choose `cancel`, `deny`, `mismatch`, `duplicate`, `duplicateCode`, `wrongHost`, `wrongPath`, `fragment`, `expired` or `allow`. On web, any refusal skips the handoff and returns to the signed-out app. Native checks distinguish malformed and expired codes. Use `cloud.hold('authorize')` or `cloud.hold('grant')`, perform the action, await the hold's `reached` promise with a timeout, cancel and call `release()` on the hold. No late result should open a workspace.
3. Use `cloud.servers('empty' | 'ineligible' | 'mixed' | 'studioOnly' | 'ready')` to set the native or picker roster. A mixed list has only Orbit eligible for Avery. The `studioOnly` list contains just Studio for Avery and denies Orbit grants. Set `avatars: true` to include its green picture. `cloud.failNext('servers', 503)` fails once. Count requests before, during and after retry. `cloud.expire('server')` rejects workspace access, `cloud.expire('access')` leaves renewal available, `cloud.expire()` expires everything. Trigger a workspace action to exercise recovery.
4. Check idle traffic after the workspace settles, repeated sign-in inputs and overlapping unauthorized responses. Verify one workspace bootstrap per new ready session, no idle auth polling, and no late workspace switch or retry after sign-out. Report any differences separately from the server tests.
5. For a same-origin account switch, opt in with both `createWorkspace({sharedStudio:true})` and `startCloud({sharedStudio:true, workspace:fixture.workspace, serve})`. Open two tabs in one fresh browser context. A second sign-in with `cloud.select('harbor')` now admits Mina to Studio with her own member ID and tasks. Verify both tabs drop Avery’s data when the shared cookie changes. Reloading the same account should cause no session broadcast to the other tab. Signing out in one tab must close the other tab’s workspace too. The default Studio fixture continues to reject Mina.

## Server switching and pictures

`startCloud({delayMs:150, avatars:true, workspace:fixture.workspace})` adds the same round-trip budget to every Cloud and workspace request. Static assets still load immediately. For a blocked-network interaction, use `const gate = cloud.holdAll()` alongside the workspace fixture’s `holdAll()` once connected. Check the attempt counters during the hold. Release both gates in `finally`. `cloud.timings()` records the first 4,096 API timings in process-relative milliseconds, with numeric status and a fixed operation name. A disconnected response has status 0. Use workspace metrics for response generation and streaming.

The picture option supplies two directory images for Avery and none for Mina. The source handles `studio`, `orbit` and `harbor` differ from their display names. `cloud.avatar('studio', mode)` changes the next directory and picture responses. Supported modes are `replacement`, `missing`, `error` and `original`. A stale version is rejected. Use the account credential for a directory image. The server bearer cannot retrieve one. Match the active workspace with `createWorkspace({avatars:true})` and change its config and image through the workspace fixture separately.

The three test images are the existing synthetic `scripts/mobile-captures/fixtures/icons/feed-{0,1,2}-160.png` inputs in order. `avatars/metadata.json` contains each image’s dimensions, SHA-256 and standard Base64 ThumbHash calculated with the repository’s `happy-server` encoder on 80 × 80 samples. No external image is fetched.

## Large directory

Pass the same `servers` array from `tests/workspace/scale50/manifest.mjs` to `createWorkspace({scale:servers})` and `startCloud({scale:servers,workspace:fixture.workspace})`. This selects the 50-server roster in place of the two-account baseline. Use `signIn(cloud, 'scale50')` to exercise the last server or `signInAccount(cloud)` once to request individual grants from the directory. Web contexts each have one pinned `webServer` handle and an independent cookie jar. Match the logical origin in the QA adapter to this handle. The default in this mode is `scale01`.

For the optional directory traversal in `integration-check.sh`, set `HAPPY_BLOOD_TEST_SCALE` to the absolute path of the shared JSON manifest, with its `servers` array. This drives the optimized controller through all 50 choices and checks grant ownership, exact recency eviction, relaunch selection, return visits and sign-out. It loads no workspace task rows.

## Populated account and linked servers

Load `rail/manifest.json` from this fixture folder. Pass the parsed object as `rail` to `createWorkspace({rail, tall: true, avatars: true})` and `startCloud({rail, avatars: true, workspace: fixture.workspace})`. Keep the original two-server Avery case separate by omitting `rail` in both constructors. Use the matching QA transport only.

Avery starts with 17 eligible destinations and one onboarding-open directory row. The nineteenth entry becomes available later. Studio and Orbit retain their existing identities. Choose Studio explicitly on first sign-in and open the next six keys in `rail.linked` in order. This creates a single Cloud group. A directory row alone must never establish a saved link. A canceled or denied addition must leave the previous choice intact.

- `cloud.roster('added')` makes the nineteenth entry eligible. `cloud.roster('removed')` removes Orbit. `cloud.roster('changed')` does both, leaving 17 eligible. `cloud.roster('initial')` restores the original directory. Removed credentials stay invalid even if the membership returns.
- Only Studio, Orbit and Beacon have directory image responses. The `picture` field selects their test bytes. `nodeAvatar` and `nodePicture` describe the active workspace independently. The seven examples include image, icon, art, emoji and missing pictures. Check inactive and active rendering separately.
- `node --test tests/auth/integration-rail-contract.mjs` verifies the fixture in memory. The optimized controller check also exercises explicit selection, grant scope, interruption, reordering and relaunch. Use the same scratch setup as above. Neither test demonstrates foreground app draws or native storage.
