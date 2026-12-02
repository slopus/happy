# Motion Collaboration and Lifecycle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. The current agent implements inline; one fresh whole-branch reviewer is required before integration.

**Goal:** Make explicitly associated films open immediately, remain the current conversation’s editing target across turns, expose fresh project/editor context to AI, and release idle native sessions safely.

**Architecture:** Preserve explicit encrypted project links and execution grants. Treat film references as durable selected work objects; ordinary file attachments retain their existing one-message semantics. Route fresh context and lifecycle operations through the owned machine host, expose the same context through Happy MCP, and use native connected-client/work guards plus event-driven Paws ownership for service lifetime.

**Tech Stack:** TypeScript, React Native Web/Expo, Zod4 shared wire, Paws daemon/control transport, installed MotionHarness0.1.8, Vitest.

**Spec:** docs/superpowers/specs/2026-12-03-motion-collaboration-lifecycle-design.md

## Global Constraints

- Work only in sibling happy--motion-collaboration-lifecycle; root stays clean main aligned with origin/main.
- No polling; context and lifetime use events and one-shot deadlines. Preserve unrelated source, media, edits, history and existing services.
- Current-conversation association sets the current target and opens once, without sending an AI task. Close/reopen retains the reference; ordinary file references still clear after submission.
- Fresh permission/identity/version checks before dispatch. Account/machine/session/project changes invalidate late responses. Frozen queued messages do not follow later UI selection.
- Idle project timeout30minutes; empty native daemon10minutes. Never use global daemon stop for a single film or terminate shared/external active work.
- Reuse existing reference pill and workbench controls/theme; no unsolicited composer UI. Supported platforms exclude Tauri.
- Complete necessary automated checks, native integration, whole-branch review, head CI, normal PR integration and existing Web CI activation; CLI activation and current-device results are separate evidence.

## Review Focus

- A late association/inspection response after changing account/session/film cannot replace the new target or reopen a closed workspace.
- Normal send, cross-agent send, cancelled send and queued work preserve the right film and versions across two turns.
- Two consumers, external Studio, open-in-flight, unsaved changes or running/queued AI/export prevent unsafe release.
- Lost browser connection or stale deadline cannot stop a later viewer; a reference/open intent alone cannot keep an abandoned service alive forever.
- Old workers/transports and missing native support fail clearly without claiming tools or service cleanup succeeded.

---

### Task 1: Continuous film association and current-conversation workflow

**Files:** MotionArtifactPanel.web.tsx/test.tsx; MotionWorkbench.web.tsx/test.tsx; SessionView.tsx/agentSpace.test.tsx; fileWorkspace/fileContext.ts/test.ts; context.ts; platform preparation helper if needed.
**Interfaces:** association consumes verified MotionProject and MotionWorkbenchSnapshot; produces persisted link, FileReference.motion and one openMotionProject(projectPath,projectId) intent. Ordinary and cross-agent sends retain film references while clearing ordinary references.

- [ ] Add tests for association→fresh reference→single auto-open, scoped failure/late responses, and two accepted sends preserving film reference.
- [ ] Run targeted tests and record expected failures.
- [ ] Implement the single verified handoff and current-conversation binding; preserve standalone project choosing behavior.
- [ ] Run associated component/provider/composer tests and typecheck. Expected: every relevant test passes, late responses remain inert, no model messages on association.
- [ ] Commit the user-flow repair.

### Task 2: Fresh saved project and live editor context for messages and MCP

**Files:** happy-wire/src/motionWorkbench.ts/test.ts; app motionWorkbench context/preparation modules; SessionView and useSessionAgentComposer.types/shared; CLI motionWorkbench/editor.ts/machineHost.ts and tests; motion context MCP registration plus daemon local control, startHappyServer and happyMcpBridgeTools and tests.
**Interfaces:** prepare selected film reference asynchronously before queueing; bounded versioned editor view schema; machine context operation validates current session/project; motion_project_context MCP forwards through authenticated local daemon and returns fresh saved snapshot plus available live view, never native URL/token.

- [ ] Add failing tests for consecutive fresh versions, view positions/selection, closed-view absence, permission/identity changes and safe MCP forwarding.
- [ ] Implement bounded context events, request-time flush/read and MCP tool registration for supported executors. No periodic state queries.
- [ ] Run targeted wire/app/CLI/control/MCP tests and typechecks. Expected: fresh snapshots and real view state, no native access data, clear unavailable behavior on old runtimes.
- [ ] Commit fresh context delivery.

### Task 3: Native project ownership, idle release and explicit stop

**Files:** CLI motionWorkbench/nativeSession.ts, nativeSession.test.ts, lifecycle.ts, lifecycle.test.ts and editor/machineHost integration; app workbench menu/status and wire stop contract; native integration tests.
**Interfaces:** project-level manager shared by runtime owners; attach/release consumer and event-bound work protection; context updates share its project identity. Native close must respect Studio/work/save guards. Explicit stop(projectPath) cannot stop other bindings; idle timeout30minutes cancels on new use. Host disposal releases only its ownership.

- [ ] Verify installed native capabilities/read-only status and connected-view lease/event protocol using a disposable authorized fixture. Record actual behavior and any justified adapter design decision.
- [ ] Write failing tests with controlled clock for multi-consumer release/reacquire/deadline races, work/save protection, failed open, external Studio and explicit stop.
- [ ] Implement native participation and one-shot release, preserving native empty-daemon behavior. If native active-client protection is available, reuse it; never simulate successful stop by dropping bindings.
- [ ] Add workbench menu entry and saved/blocked/stopped behavior without composer UI changes.
- [ ] Run lifecycle/native/controller and app interaction tests. Expected: exact project stops only when safe and reference can start it again; no polling.
- [ ] Commit lifecycle support.

### Task 4: End-to-end verification and delivery

**Files:** docs/validation/motion-collaboration-lifecycle.md; design integration docs; minimal existing E2E harness updates if necessary.
**Interfaces:** approved workflow traced one-to-one to automation, native and actual page evidence.

- [ ] Run wire/CLI/App relevant suites, full required typechecks, Web export and runtime contract as applicable. Record actual evidence.
- [ ] Verify native project release/reopen and two-consumer safety with disposable fixture; restore/clean only owned QA.
- [ ] Perform fresh whole-branch review, resolve substantive findings with regression tests, then commit documentation/evidence.
- [ ] Read appropriate Release OPS GitHub operations, push normal feature branch, create/update PR, inspect exact-head CI, merge normally under existing authorization and verify resulting production Web/OTA outcomes separately.
- [ ] Activate required local CLI/daemon via established safe release process without stopping unrelated workers; use Ego only for actual page acceptance and session-bound key-frame receipts.
- [ ] Verify daily entry association/reference/auto-open, two real AI context reads, close/reopen, manual stop and sharing. Clearly separate current-device access gap if present.
- [ ] Update task/OPS evidence; finish only when core functionality is available or an explicit external blocker is reported.


## Native capability ruling from final review

MotionHarness0.1.8 cannot atomically close only an unchanged viewer set. The implemented menu releases its own saved view into the confirmed native idle policy; immediate stop returns UNSUPPORTED. No native force-close is used in product code. Modern open negotiates leaseProtocol1; legacy requests keep their previous lifecycle until refreshed. This narrows the original immediate-stop implementation proposal to satisfy its shared-viewer safety requirement. Review fixes and RED/GREEN evidence are recorded in docs/validation/motion-collaboration-lifecycle.md.
