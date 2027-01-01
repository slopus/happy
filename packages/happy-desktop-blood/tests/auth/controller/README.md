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

The offline check runs eleven separate Mac processes across four disposable profiles. The first four seed two opened servers, restore the saved account, switch while disconnected, restart, sign out and launch again. The test adapter counts all attempts and immediately rejects each request. A matching local frame callback starts the first network attempt.

Two fresh profiles then exercise explicit server selection. The controller receives synthetic approval, identity, directory and grant replies in memory. Enter selects the first server. End followed by Enter selects the last server. The checks distinguish the ordered list of opened servers from the complete directory, hold and cancel an addition, inject its delayed reply, reorder the opened list and return to a known server. A separate process restores each selection without a request. `offline` builds only the Mac controller and needs no browser, network listener or OS sign-in session.

The last three processes share a profile that starts with no linked server. The first quits as soon as the chooser appears and runs the Mac shutdown flush. The second checks the saved account and directory for the absence of any server grant or link. It restores the chooser with one local picture read, no provider prompt and no network calls. End followed by Enter uses the saved account for one synthetic Orbit grant. The third process opens only Orbit offline. Picture requests are intercepted at the platform boundary, so the check covers their scope and local-only flag without loading or drawing image bytes.

The `native` transport check uses an isolated loopback responder. It tests the same chooser actions and ordered links with real Mac HTTP and asynchronous profile operations, including transfers interrupted by logout or account replacement. The directory lists Studio then Orbit. Fresh links sort by handle, so adding Orbit places it first. A manual reorder moves Studio ahead of Orbit without changing the active server. The tests check that order again after switching, restarting offline and reading the directory in the background. The probes expose only synthetic positions, counts, flags and controller phases.

The runtime probes explicitly signal the first local frame with `reconcile`. They check for zero requests before that signal and one request after two matching signals. Browser reloads use IndexedDB through the web worker. The two-tab cases hold responses during logout, force a failed logout and retry after restart, and distinguish an expired access cookie from loss of the session or workspace membership. `web` requires the `sharedStudio` fixture so that two synthetic accounts can independently select the same hosted server.

Mac timing lines measure controller state only. The offline clock starts at preference preload or at main-thread dispatch of a switch. The transport clock includes the command and reply pipes, the Mac queue and processing in the runner. All 21 alternating choices share a submission time. Each must produce the expected paused selection and resume the same epoch in order. The report keeps all elapsed values, including queueing, and counts values at or above 25 ms. A held request is timed separately before and after its deliberate stall. Backoff tests advance virtual time. The probes have no workspace renderer, display timer or production network.
