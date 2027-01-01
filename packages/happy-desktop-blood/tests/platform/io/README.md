# Platform I/O checks

For a completely offline run, use `bash tests/platform/io/run.sh --offline`. This runs the memory cache tests and separate Mac processes for preload, exit flush, relaunch and isolation. Browser preference tests use the actual module with an instrumented Web Storage substitute in Node. Both hosts cap preferences at 256 entries, 1 MiB per value and 4 MiB of total UTF-8 values. The native host preloads before the first Blood event and flushes before termination. The web surface flushes on page hide. Normal updates coalesce for 100 ms. A successful store means acceptance into memory. The web flush returns zero if writes need retrying.

Run `bash tests/platform/io/run.sh` from `packages/happy-desktop-blood` with a current Node release and the integration header at `platform/happy.h`. On macOS this compiles both Objective-C variants with ARC and warnings as errors. It checks the QA executable's undefined symbols before launching it. The harness binds an ephemeral IPv4 loopback port, sets a temporary absolute `HAPPY_BLOOD_PROFILE`, and removes its private directory on exit. No credentials or production services are required.

The native production variant with a profile override disables network access, browser launch and Keychain access. It stores test values as private files. `HB_QA=1` removes the external launch and Keychain item code from the build. This variant also requires `HAPPY_BLOOD_QA_ORIGIN` with the exact local origin and a valid profile. Only the fixture endpoints are mapped. The hosted client uses same-origin HttpOnly cookies. Its secret-storage calls always fail closed.

The browser adapter reserves storage mode 2 for nonsecret markers in `sessionStorage` with a 1 KiB value limit. The app's `signal.session` localStorage key and these tab markers save immediately. Only a peer change to `signal.session` emits a storage notification, carrying just the logical key. Restoring a page from browser history reloads both caches before notifying Blood. The offline suite checks these behaviors with simulated browser events.

The browser also reads, writes and removes `signal.renewal` immediately. A peer renewal sends no event and preserves existing workspace and image permissions. The marker is a random generation value with no authority to grant access. POSTs to `/auth/refresh` and `/auth/logout` use a shared origin Web Lock through the synchronous HTTP completion. Blood writes a fresh marker inside this callback after a verified renewal. A queued refresh that observes another valid generation returns status zero so Blood can recheck the current session. A same-owner logout still runs. The adapter rechecks the session and logout markers before dispatch. Browsers without Web Locks can only serialize mutations in the same JavaScript realm. `node tests/platform/io/renewal.mjs` checks the ordering with held synthetic responses.

On a top-level workspace root the adapter sets `cloud.return` to `pending` before profile lookup if browser navigation reports a redirect or the same origin's login or handoff route referred the page. The tab stores only that word. Blood must verify the session before permitting cached restore and then remove the marker. A missing marker cannot establish who is signed in. The browser may suppress the redirect count and referrer, especially for cross-origin visits. `node tests/platform/io/picker.mjs` checks this adapter behavior without a browser. A separate browser test must verify the first visible owner with an actual delayed session response.

The loopback tests exercise UTF-8, bounded storage, request cancellation, PKCE, blocked redirects, errors, oversized decompressed bodies and frames, and delivery of 10,000 ordered events. The web test in this script uses Node's implementation of Fetch with synthetic Wasm memory.

## Browser session check

The optional browser check uses Playwright and the Cloud QA fixture, both supplied separately. Point `NODE_PATH` at the directory containing Playwright and `PW_PREINSTALLED` at a local Chromium executable. Set `HOME`, `TMPDIR`, `TEMP`, and `TMP` to disposable directories under the workspace's ignored `.context` for the run. From the package directory, run the following command with the fixture's `cloud.mjs` path.

```sh
HB_REPEAT=4 node tests/platform/io/browser.mjs /path/to/fixture/cloud.mjs
```

The fixture serves the web module and the wrapper from one loopback origin. The check exercises login, handoff, session restore, refresh, ordered streams and sign-out, and rejects unexpected requests. It uses a lightweight event callback. Stream timings exclude Blood application work and painting.

For an integrated run, use a separate, unpacked QA copy. Rename the copy's `io.mjs` to `io-base.mjs`, place `qa.mjs` beside it as `io.mjs` and serve the copy from the same local fixture. This gives Blood a logical Studio origin while keeping traffic on that run's loopback server. Do not package the wrapper in a distributable build.

## Server avatars

The offline test covers the 108 × 108 center crop, rounded mask and disposal with a generated wide PNG on Mac. The simulated web worker checks early dimension rejection, cookie-only credentials and cancellation. In a reserved local test window, run `bash tests/platform/io/run.sh --avatars` with Chromium and Playwright configured as above to exercise the native fixture and an actual browser worker against the same ephemeral server.

The native test also checks the two physical sizes of the 36-point server tile. For a scoped directory or node image with square sides between 36 and 160 pixels, the image worker uses the original to prepare a 36-pixel rendition and a second rendition up to 72 pixels. Both together retain at most 25,920 bytes of pixel data. Each draw chooses a rendition using the current graphics transform. The test checks the exact bytes drawn at both scales, odd and even inputs, release, and the existing 108-pixel fallback for member photos, unscoped images and larger inputs.

Only scoped server pictures allow up to 8 MiB of encoded data and the first frame of a GIF, in addition to PNG, JPEG and WebP. The client checks the declared media type, signature, delivered byte count, 4096-pixel axis limit and 4,194,304-pixel area limit. Larger than 1 MiB and GIF inputs are stored as small PNGs after decoding. All other picture routes retain the 1 MiB limit and their original formats. The offline checks cover malformed GIF dimensions, truncation, status codes, streamed overflow, and a full queue. The Mac queue admits three active requests and decodes serially. The browser admits two workers. Both cap outstanding handles at 192.

Mac calls accept the exact versioned server image URL with the account bearer or the node avatar endpoint with a server bearer. Blood selects the correct credential and releases obsolete handles. The browser accepts only the node endpoint on the current origin and rejects bearer arguments. Both hosts allow only the fixed 64-pixel light or dark node query. The QA adapter maps the approved logical origin to the disposable local service. The two browser avatar modules must be served beside `io.mjs` with JavaScript MIME types and same-origin module workers allowed.
