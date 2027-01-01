# Cloud controller runtime checks

From `packages/happy-desktop-blood` on a Mac with the package toolchain installed, run the following commands. Use Node 24 or newer. The web check reads Playwright from the normal Node search path or `NODE_PATH`. Set `PW_PREINSTALLED` to the local Chromium headless executable if needed.

```sh
tests/auth/controller/run.sh compile
tests/auth/controller/run.sh offline
tests/auth/controller/run.sh native
tests/auth/controller/run.sh web
```

With no argument, the script runs all checks sequentially. It stages the production Blood session and sign-in views with a small, separate event entry. This entry can advance time, send the same actions as the workspace, and return numeric phase and credential information. The test has no drawing surface. The packaged app does not expose the entry.

The native test links the real Mac I/O adapter with `HB_QA=1`. It uses the loopback approval endpoint and a disposable profile, including across app restarts. The hosted test uses a fresh Chromium context and the test-only origin mapper. Each run creates its own Cloud responder on an ephemeral loopback port. The test accepts no live login input. It does not exercise a real identity provider, production Keychain or hosted Cloud installation.

The Mac test holds a storage completion until local logout finishes and reopens the profile. The browser test uses two tabs on one origin. Their shared HttpOnly cookie changes while a session reply is held and while one tab is away. It checks the account exposed by the controller after every event. The Back navigation reports `persisted` so the log distinguishes a browser cache restore from a new document. A separate injected `pageshow` event exercises the resume handler even when Chromium chooses a new document.

The offline check runs four separate Mac processes against a single disposable profile. It first seeds synthetic credentials, then reopens a saved account, switches to another server, restarts, signs out and starts again. A test adapter immediately rejects every HTTP call and counts all attempts. The test checks that the first network attempt occurs only after a matching local frame callback. No browser or listener is needed for `offline`.

The runtime probes explicitly signal the first local frame with `reconcile`. They check for zero requests before that signal and one request after two matching signals. Browser reloads use IndexedDB through the web worker. The two-tab cases hold responses during logout, force a failed logout and retry after restart, and distinguish an expired access cookie from loss of the session or workspace membership. `web` requires the `sharedStudio` fixture so that two synthetic accounts can independently select the same hosted server.
