# Agent Starting Status Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement the single task in the current session; request an independent whole-branch review before merging.

**Goal:** Replace the switching banner with an explicit target Agent startup row at the latest end of the transcript.

**Architecture:** Extend local switch activity with an optional target name, with no delivery authority. A small ConversationAgentStatus component consumes the existing metadata/submission/activity state and preserves the existing recovery operation. ChatList receives this node through a transcript activity slot, preserving historical-window behavior.

**Tech Stack:** React Native, TypeScript, Unistyles, Vitest, existing i18n and CodingAgentIcon.

**Spec:** `docs/superpowers/specs/2026-12-04-agent-starting-status-design.md`

## Global Constraints

- Work only in the sibling worktree; root stays clean main aligned with origin/main.
- Remove the top switching banner; no new content in the composer.
- Keep durable drafts, request identity, unknown ACK recovery and sending fences intact; no polling.
- Preserve native runtime/permissions/dependencies; distinguish Web verification from Android device evidence.
- Before/after screenshots remain optional and pending the user's reply.

## Review Focus

- Cold start before reservation: the row must show the locally selected target.
- Reload/other client without a local target: use the matching receipt or candidate, never the old source brand.
- Unknown ACK: keep the original explicit recovery path and disable duplicate clicks while recovering.
- Completion/source remount: obsolete activity must not appear under the newly active target.
- Historical windows/empty conversations: show only at the live end, while keeping empty-source startup visible.

### Task 1: Startup row and transcript integration

**Files:**
- Create `packages/happy-app/sources/components/ConversationAgentStatus.tsx` and its component test.
- Modify `sync/conversationSwitchActivity.ts`, `hooks/useSessionAgentComposer.shared.ts`, `sync/conversationSubmissionRuntime.ts` to expose the target for presentation.
- Modify `components/ChatList.tsx` and `-session/SessionView.tsx` to replace the top banner with the transcript activity slot.
- Update `text/_default.ts` and locale files for startup, confirmation and recovery copy.
- Update existing SessionView hydration and ChatList tests.

**Interfaces:** `beginConversationSwitchActivity(rootId, sourceId, agent?, requestId?)` remains an idempotently finished local operation; durable ownership includes its request identity. `ConversationAgentStatus({sessionId})` derives presentation and calls only the existing recovery API. `ChatList.activity?: React.ReactNode` renders at visualBottom only when at latest.

- [x] Write/run regressions for startup target, unknown ACK retry, recovery exclusion, completion cleanup and historical suppression; observe the intended failures.
- [x] Implement the row and local target presentation; remove the top banner and integrate the activity slot for ordinary, continuation and empty-source sessions.
- [x] Run focused component/hook/queue tests, app typecheck and runtime contract test. Check the diff for theme/localization and unrelated changes.
- [x] Obtain independent review of the actual diff; resolve material findings and repeat affected checks.
- [ ] Commit the exact files, push the feature branch, create PR and check the current head CI; use the existing authorized normal merge/main-CI release path.
- [ ] Verify the deployed Web from the main origin with a dedicated test conversation and clean up only this task's data. Report actual OTA artifacts and unverified original-device/mobile boundaries separately.
