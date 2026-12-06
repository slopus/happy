# Antigravity catalog latency implementation plan

> **For agentic workers:** Use superpowers:executing-plans. Execution is authorized by the user's handoff and request to begin.

**Goal:** Show Antigravity models and reasoning levels promptly without requiring a refresh action.

**Architecture:** Keep a daemon-local catalog scoped to the native executable and login context. Prewarm once, serve snapshots immediately, and refresh on demand with one response carrying the fresh result. The client retains same-account/machine snapshots across directory changes and protects explicit selections.

**Tech Stack:** TypeScript, React Native/React, ACP, Vitest.

**Spec:** User-approved handoff in this conversation, 2026-12-06.

## Global constraints

- Root checkout stays clean main at origin/main; implementation uses sibling worktrees.
- No periodic polling, new composer controls, credentials in artifacts, or Tauri work.
- Existing UI, themes, permissions, and explicit model/effort selections remain authoritative.
- Snapshot identity must exclude other machines and account contexts.

## Review focus

- Directory changes while a discovery is pending must not reject with busy or publish an old response.
- Account or machine changes must not reuse earlier snapshots.
- Expired snapshots remain usable during refresh failure.
- Native default effort must be supported by the selected model; explicit picks must survive refresh.
- Background disposal must remain bounded and not overlap unlimited native probes.

### Task 1: Daemon catalog and lifecycle

Files: `packages/happy-cli/src/agent/acp/antigravityModelCatalog.ts`, related tests, `AcpBackend.ts`, daemon registration.

- [x] Reproduce current no-cache and disposal delay with focused tests.
- [x] Add scoped snapshot reuse, serialized discovery, and once-only startup prewarm.
- [x] Return results before cleanup; retain bounded process cleanup.
- [x] Verify targeted CLI tests and typecheck/build; commit CLI work for integration.

### Task 2: Client freshness and selection

Files: `packages/happy-wire/src/antigravityModelCatalog.ts`, `sources/sync/ops.ts`, `useAntigravityModelCatalog.ts`, `SessionConfigPanel.tsx`, `SessionComposerModeSelector.tsx`, `newSessionModelMetadata.ts`, `newSessionModeSelection.ts`, their tests.

Interface: optional RPC `refresh?: boolean`; default serves snapshot, `refresh: true` awaits native refresh. Shared freshness constant: five minutes.

- [x] Add failing regressions for same-machine directory reuse, menu-open deduplication, account isolation, stale refresh, and advertised default effort.
- [x] Implement freshness-aware hook and distinct open/explicit-refresh callbacks.
- [x] Retain same-machine historical options without writing fallback defaults as user picks.
- [x] Run affected client/wire tests, runtime contract and app typecheck.

### Task 3: Review and delivery

- [x] Integrate CLI commit and request independent whole-diff review.
- [ ] Verify the new-session and pending-switch paths with the smallest practical interaction checks.
- [x] Record checks, actual evidence, untested device boundaries, and screenshot decision in `docs/validation/antigravity-catalog.md`.
- [ ] Create reviewable PR using release-ops; preview OTA follows repository rules. Production merge/deployment requires its own authorized step.


## Execution ledger

- Task 1: native ACP fixture RED→GREEN for cached response, slow cleanup, serialized directories and conditional refresh. Real read-only agy: 5438ms cold, 1ms cached, one native read.
- Task 2: App 7337/7337; targeted190; wire5; App typecheck pass. Legacy daemon compatibility, provenance validation and reply relay defaults have RED→GREEN regressions.
- Final review: four Important findings fixed with regressions; no deferred minors. Provisional ENOENT finding was withdrawn after checking Node behavior, so no code change was made for it.
- Evidence boundaries: daemon harness41 failures reported, representative teardown failure persists without prewarm. Screenshots were asked but unanswered; browser, phone and current-device acceptance not performed. Production merge/deployment and active daemon replacement are not part of this PR creation step.
