# Android cold-start interaction repair

Base: c23cb52. The production reproduction spent 39.526s switching sessions; a separate CPU profile attributed 83.84% of samples in its slow window to warm-cache deletion.

## Implementation

- Replay authoritative deletions in bounded groups with real task yields; install deletion generations before yielding and retain late-writer/account fences.
- Batch warm-cache, project-cache and store deletions. Missing IDs do not rewrite the large cache or notify the full session list; unrelated drafts, modes and unread state survive.
- Reuse a validated encrypted-cache decode while its stored bytes/account are unchanged; aggregate user recency once per fetched message page.
- Native session navigation compacts the owning stack to home + target in one NAVIGATE. Keep Expo navigation handling and parent drawer focus propagation. Loading/cache/error state remains inside the target route.
- Foreground route opening and UI paint have priority over native historical reconciliation. Do not pause generic snapshot hydration needed by the foreground: a regression initially found that this causes a circular wait.

The native cursor remains conservative and is reset on process restore. Replayed tombstones are now bounded/idempotent; this change deliberately does not claim durable checkpoint support. Advancing a cursor without atomically committing all deletion effects risks skipping cleanup after a crash.

## Cases and status

| Case | Pass condition | Current status |
| --- | --- | --- |
| Cold start | Existing session opens after process force-stop | Three release-native trials passed; first-session controls observed after 1.675–3.775s |
| Startup +25s | Historical replay does not freeze drawer/session switching | Three release-native trials: 2.815s, 1.072s, 1.038s to different target messages and composer |
| Continuous switch | Final target wins; no intermediate home or stale-session messages | Six cold-start switches and six warm switches passed; router/real parent drawer integration passed |
| Missing data/offline | Target route shows loading and stays navigable | Uncached target loading observed after 1.316s; Back reached home after 1.468s; network restored |
| State and Back | Unrelated drafts/modes survive deletion; Back returns home | Draft/mode preservation regression passed; native Back after repeated switching and during loading passed |

## Validation

Initial added regression failed because deletion replay never yielded and the batch warm-cache API was absent. The later foreground/background hydration cycle failed with `blocked` instead of `ready`; narrowing the priority gate makes it pass. The final full App suite passed **668 files / 6,531 tests** (after rebasing onto d3874e7 and the independent-review fixes). App typecheck and `git diff --check` passed.

Release validation used an arm64 API36 emulator with 2 vCPU / 2560MB, the real protected account and normal restoration UI, production package `build.paws` / runtime25. The locally built APK contains this patch on base c23cb52; the Expo database showed successful embedded launches and no downloaded production OTA replacing the patch. These measurements belong to the original candidate, before the independent-review fixes below. This APK has not been published.

| Repeated-switch run | Individual response observations (seconds) | Median |
| --- | --- | --- |
| Cold start, begin at +25s | 1.038, 0.982, 0.980, 3.264, 1.015, 0.991 | 1.003s |
| Warm, no deliberate pause | 1.033, 1.005, 1.023, 1.088, 0.948, 1.163 | 1.028s |

These are touch-request-to-accessibility observations of a different message identifier plus composer, including observer work. They are **not** first-pixel response measurements or a guarantee of sub-100ms feedback. Video shows the earlier pressed state and target transition; navigation no longer awaits data or paints home between sessions. Cold first-home accessibility observations can precede the native splash disappearing and are not reported as interactive startup times. The 3.264s outlier is retained. The original 39.526s symptom did not recur in these trials; this is a separate emulator installation, not a controlled benchmark or verification of the user's phone.

Three H.264 / 720×1616 / CFR30 videos were converted preserving original presentation timestamps, fully decoded without error, and sent through Happy: cold start plus six switches (40.00s), six warm switches, and uncached offline loading plus Back. The cold recording intentionally retains the wait until +25s; it is not sped up.

Native diagnostics/media remain in the task's private Happy OPS `repair-20261129` record. No model messages, purchases or original-account/session deletion were performed. The original phone is unavailable; emulator and device results remain separate.

## Independent review and remaining validation

The user explicitly authorized a temporary Codex reviewer for this task. The first review passed the original candidate's mobile video evidence and requested three code fixes. Each finding was independently reproduced by regression tests before changing implementation:

- Native deferred reconciliation was lost when an opening route ended without a Web history store. Terminal compensation now checks the account after bootstrap and re-enters the current route's priority gate. Tests cover Back, a replacement opening route, and an account switch.
- Failed MMKV writes mutated the reusable committed decode. All cache updates now use copy-on-write; only a successful write publishes a new decode. A failed deletion write is retried on replay, and previous read snapshots stay stable.
- Repeated tombstone pruning scanned the entire set per 64-item slice. Each slice now visits only its own IDs, computes the oldest writer once, and leaves the full sweep to writer completion. A 500-tombstone/older-writer overlap test reduced writer-set traversals from 4,000 to at most 10 and verifies no resurrection.

The two targeted suites passed 123 tests after five initial failures demonstrated the bugs. The final full suite passed 6,531 tests and typecheck passed. Independent follow-up code review passed with no remaining blockers. The reviewer separately passed the original mobile evidence, preserving its revision boundary. A refreshed local release-native run and exact production OTA verification remain scheduled. The earlier videos/timings above remain attributed to their original candidate; they do not claim to verify subsequent source changes. PR and existing CI publication will proceed under the user’s explicit authorization; final release receipts will be recorded separately.
