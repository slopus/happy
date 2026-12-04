# Gemini / Antigravity session Fork

## Delivered source behavior

The existing session Fork, message Fork, user long-press and DuplicateSheet actions accept Gemini and Antigravity. A fresh independent native session receives a verified frozen portable-history archive. No provider resume ID or logical conversation membership is copied, and the parent is not updated.

- Response forks retain exactly the selected persisted text block; user rewind points retain the selected question and its turn until the next question.
- Capture reads complete detached persisted history, including prior logical segments and frozen prefixes, rather than the visible UI page.
- Private reasoning/live approvals are filtered by the existing portable projection; original encrypted attachments remain accessible through thread_attachment. Large tool input/output JSON references are preserved as source-scoped encrypted attachments, including pointer-only results; previews are explicitly labeled, with expected byte length/SHA retained for comparison.
- Archive heads and attachment keys are narrowed to the retained prefix. Missing, stale or ambiguous boundaries fail before spawn.
- The target gets portableFork=1, parent/continuation lineage, optional message lineage and the committed descriptor only after authenticated upload verification.
- Frozen transcript pages bind the descriptor, hash, machine/path, parent and account/encryption owner. They never read or seek the parent's live message window. Clear/reset does not revive the frozen prefix.
- Source provider/path/machine identity is rechecked after fresh capture. A failed attach returns the known target ID rather than silently claiming success or creating a replacement worker.

## Verified on 2026-12-04

| Check | Evidence |
| --- | --- |
| Existing baseline | 3 App files / 42 tests passed before implementation |
| Targeted behavioral regression | Source eligibility, exact response provenance, duplicate picker, frozen pagination, stale descriptors, continuation/reset, source freshness and commit failure tests passed |
| Full App suite | `pnpm --filter happy-app exec vitest run`: 712 files, 7,270 tests passed after the cold-start fix |
| Type checking | `pnpm --filter happy-app typecheck`: passed after the cold-start fix |
| Existing CLI compatibility | Gemini lifecycle + portable context store + real MCP tools: 3 files, 28 tests passed; CLI/paws-agent build passed |
| Runtime contract | OTA runtime contract tests passed in the App suite; no native, package, channel or runtime changes |
| Independent review | No confirmed P1/P2; reviewed transcript cutoff, archive integrity, source isolation and first-message context path |
| Whitespace | `git diff --check`: passed |

New behavior tests were observed failing before implementation. After integrating concurrent main PR #1009, a real tool-payload preparer reproduced missing full tool bodies; authenticated JSON attachment materialization was verified with a local fixture, and the reference projection/regression now passes. Existing react-test-renderer deprecation and pkgroll build warnings remain warnings; they are not claimed resolved by this change.

## Runtime and delivery limits

Antigravity 1.5.21 was initialized read-only via ACP without creating a native session or sending a model prompt: it advertised load/resume, not fork. Its standard fork request also cannot express a message cutoff. Both supported runners already expose portable history tools, and the existing App first-message path injects the saved history preview. This change therefore requires the existing portable-capable CLI, not a new native runtime.

A parent still producing output can invalidate the captured revision; this rejects the operation rather than dropping or mixing history. Validation covers completed replies. Historical portable items do not carry original timestamps in the existing strict wire schema; picker timestamps are omitted and frozen display dates use the branch fallback.

Production browser/model acceptance verified a real Gemini child receives the selected first-turn history, excludes later parent content, and can answer from that inherited context. The source conversation retains its original turns and does not gain the child's prompt. A cold reload exposed a separate startup race: the branch's own restored messages were visible before machine encryption or the socket was ready, leaving a retryable frozen-history error; manual retry after synchronization restored the correct prefix.

The follow-up fix waits on existing machine-hydration and socket-status events before the first frozen-history RPC. Readiness recovery can release the startup error; a real archive/integrity failure remains explicit and does not repeat on unrelated machine updates. Verified cached prefixes remain readable through machine refreshes and disconnection. Regression coverage includes both cold-start orderings, one read after readiness, failed hydration recovery, and all existing descriptor/hash/owner guards. This fix still requires production deployment and a fresh reload verification; automated checks do not replace that device result. Private runtime evidence and release receipts remain outside this document.
