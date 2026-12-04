# Long-session scrolling and on-demand tool originals

Approved scope: ordinary scrolling and older-history paging both need improvement. Tool originals must remain available through encrypted attachments. Existing sessions use frontend changes; no database migration.

## Resulting behavior

- Web work groups, tool groups, Skill strips and expanded subagent lists use an internal variable-height virtual viewport, capped at 288 px or half the viewport. Only visible rows plus overscan mount. Short content allows scrolling to continue through the main transcript.

  Subsequent refinement: [activity summaries now use natural transcript flow](activity-summary-natural-flow.md). Skill strips and subagent lists no longer create independent virtual scrollports; work-group and detailed tool bodies retain the bounded viewport described here.
- Inner tool scrolling does not claim outer-history navigation. Clipped overscan cannot become the saved reading anchor. A saved wire/block is revealed inside nested viewports before outer restoration completes, including a cold reload where numeric geometry is absent and an outer marker shares the target identity.
- Overlapping committed history rows reuse normalized results on Web, iOS and Android under the exact encryption owner and wire identity. Evicted rows are released. The bounded reducer is still rebuilt; this change does not claim an incremental reducer.
- Normal encrypted-wire residency remains 8 MiB (6 MiB during compaction). Explicit paging may retain an atomic protected viewport plus up to 100 requested neighboring events within a separate 32 MiB/5,000-event hard bound, evicting unrelated offscreen rows. The pathological hard-cap guard remains. These estimates do not represent total JavaScript/DOM memory.
- New CLI tool arguments/results over 8 KiB use the existing per-session secretbox attachment channel. Messages retain a shape-preserving preview of at most 2 KiB plus a versioned JSON reference, original byte length and SHA-256. User/assistant text, structured Task/Agent/Todo/permission/MCP App payloads and file-edit records remain inline. Failure, rate limiting or oversized attachment limits preserve the full inline original.
- Upload preparation runs in the ordered outbox, live retries reuse encoded messages, and history snapshots are captured before asynchronous work. A per-session 64-entry LRU stores successful references only, reducing redundant uploads on replay.
- Web and Native detail surfaces load complete input/output only while opened. They check session ownership, byte length, decryption and digest, retain the preview during loading/failure, offer explicit retry and release plaintext on close. The bounded attachment request covers headers and body. Pending permission actions always use authoritative execution-host arguments, including sidechains.

## Validation

- Final full App suite: 711 files / 7,206 tests passed, including all restoration and full-original reachability fixes. App typecheck and final Web export passed after rebasing to main `44e190e3d`.
- CLI: 121 focused tests and typecheck passed. Final complete CLI packaging build passed; wire: 32 tests and build passed.
- Regression cases were observed failing before fixes: protected viewport paging, repeated normalization, unbounded 300-row bodies, inner wheel/key/touch ownership, cold inner restoration, shallow outer-marker alias, hydration/display, authoritative permission arguments, bounded transfer retry and mutable history capture.
- Independent cross-reviews and a fresh whole-branch review checked CLI transport, App hydration and UI geometry. All must-fix findings were corrected; the final reading-ownership patch was independently verified with 25 tests.
- Ego opened the original real session and an isolated complete local App connected to the existing account. A user wheel advanced the older cursor from 3,583 to 2,956 without a history error while the first surviving work row remained at 416 px. The final build also passed two expanded groups: internal scroll 0→220 px, outer offset stayed at 2,711 px, and the durable anchor moved from sequence 3,682 in the earlier group to 3,934 in the actual scrolled group after passive settlement. Its height remained 288 px; mounted descendants were 113→146. Saved ownership stayed historical (`followLatest: false`).

## Rollout and limits

This branch is not production activation. Ship the App reader through the normal main Web/OTA workflows before switching execution hosts to the new CLI. No CLI install, daemon restart, server deployment, npm publication, APK or runtime change is part of this source change.

Older large payloads remain inline on the server. New payload fallback and exempt semantic tools can still produce large pages. Existing attachment rate/size limits are unchanged. No fixed FPS, universal zero-jank, all-pages-KB or subsecond latency claim is made. Native device behavior, the user's original browser tab and production rollout require their own evidence.
