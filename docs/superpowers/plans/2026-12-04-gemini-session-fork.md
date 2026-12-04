# Gemini Session Fork Implementation Plan

> For agentic workers: use independent scoped workers and review their changes before integration. Track each observable deliverable with the checkboxes below.

**Goal:** Gemini/Antigravity can fork independently from the existing message/session actions with frozen, complete prior history.

**Architecture:** Reuse portable context capture/upload/first-prompt and MCP history. Crop by authenticated source sequence and rendered text-block provenance, attach independent lineage only after upload verification, and render frozen history without touching live source windows.

**Tech Stack:** TypeScript, React/React Native, Vitest, existing encrypted Paws RPC.

**Spec:** ../specs/2026-12-04-gemini-session-fork-design.md

## Global constraints

- Root stays clean main at origin/main; changes live only in sibling happy--gemini-session-fork.
- No composer additions, no Tauri, no native dependency/runtime changes, no polling.
- Do not change portable wire shape: existing CLI strict parsers must continue to accept archives.
- Parent/provider state and logical conversation authority must stay unchanged.

## Review focus

Exact boundaries within one raw record; inherited branches and explicit clears; original encrypted attachments; failed/uncertain spawn or upload; stale account/source identity and descriptor changes. Each is exercised by its owner task below.

### Task 1: exact immutable archive cutoff

- [x] Add failing tests in sync/portableContext.test.ts for transcript cutoff, parent prefix, missing/ambiguous boundary and attachment key narrowing.
- [x] Implement truncatePortableForkArchive(archive, {sessionId,seq,blockKey?,retainSelectedTurn?}) in sync/portableContext.ts without input mutation.
- [x] Verify the focused archive tests pass.

### Task 2: independent portable fork orchestration

- [x] Add failing integration tests for fork-and-spawn, complete source capture, unchanged parent, failed commit and known target recovery.
- [x] Add sync/portableSessionFork.ts; expose forkPortableSession and listPortableForkPoints; route portable sources from ops.forkAndSpawn.
- [x] Extend handoff attachment options and metadata/scope guards for verified portableFork, keeping clear boundaries distinct.
- [x] Verify integration, existing continuation and native fork tests.

### Task 3: existing actions and frozen transcript

- [x] Add failing eligibility/action/frozen-history tests.
- [x] Extend sessionFork/messageForkPoint helpers, existing message/actions and DuplicateSheet for Gemini/Antigravity.
- [x] Add bounded frozen history loading/rendering to useContinuationHistory, including later continuations and clear behavior.
- [x] Verify source windows stay untouched and descriptor changes prevent stale publication.

### Task 4: integration review and delivery

- [x] Independently review the combined diff, run relevant App checks and existing CLI runtime/store/MCP tests.
- [x] Verify root cleanliness and record exactly which runtime/browser/device checks ran.
- [ ] Deliver the reviewed source/PR and verify the exact CI preview artifact; production and user-device checks remain separate.
