# Long-session scrolling and lazy tool payloads

**Goal:** Improve both ordinary scrolling and history pagination, keep old sessions readable, and retain complete new tool payloads in encrypted attachments.

**Approved scope:** Both reported jank modes; summary + encrypted Blob, never destructive truncation; frontend fallback for existing sessions, no database migration. Base: `23a2557ccc7e7fa4810b2a41fcbb9ddcbfe5df6b`.

**Architecture:** Keep the current outer virtualizer and scroll coordinator. Bound Web work-group bodies independently. Reuse normalized history rows under exact wire/encryption ownership. Keep normal 8 MiB residency policy; a protected atomic viewport may use a separately bounded 32 MiB navigation exception after unrelated offscreen rows are evicted. New large tool fields use optional versioned references through the existing encrypted attachment channel, hydrated only in tool details.

**Constraints:** Clean main in root; work in sibling worktree. Ego only for browser validation. Existing theme tokens, no composer additions. Native shares protocol/loading changes but keeps current group UI. No native dependencies or runtime change. No deployment from a feature branch. Commit/PR review and release remain separate; no production mutation is inferred from browser inspection.

## Tasks and acceptance

- [x] History: first add regressions for overlap reuse, ownership races, protected near-capacity turns, both navigation directions, hard bound, and reload flags; implement cache and window changes; run sync/history suites.
- [x] Web group bodies: first test mounted-child bounds, inner scroll ownership, expansion persistence and prepend behavior; implement bounded variable-height viewport and include large activity strips; run component regressions.
- [x] Transcript: ignore inner wheel/keyboard/touch for outer history intent; retain actual layout measurements and verify anchor continuity rather than removing geometry checks indiscriminately.
- [x] CLI/wire: add optional JSON attachment descriptor, extract >8 KiB tool fields before encryption in ordered send queue; preserve semantic tools and fail back to original inline payload on upload failure; test provider shapes, ordering, failures and full roundtrip.
- [x] App: carry descriptor through normalization/reducer, download/decrypt/hash-check on opening detail, show loading/error/retry and retain preview; fence account/session changes; test integrity, cancellation and full input/output restoration.
- [x] Review actual diff independently, run relevant tests/typechecks and Web build. Use Ego for targeted real-session checks where the environment permits. Record observed metrics and explicit limitations; never substitute test results for current-device acceptance.

## Review focus

Out-of-order results, stale account responses, untrusted ref paths/oversized bytes, collapsed/expanded group anchors, nested scrolling at either end, and old-client preview compatibility require explicit checks. No FPS or latency target is claimed before a valid browser baseline.

**Completed validation:** App 7,206 tests / CLI 121 focused tests / wire 32 tests, App and CLI typechecks/builds, independent approval, and real Ego paging plus focused inner-reading ownership. See `docs/validation/session-scroll-and-tool-payloads.md`. No production or CLI activation performed.
