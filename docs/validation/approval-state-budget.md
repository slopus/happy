# Completed approval cache and agent-state packet budget

Large tool arguments accumulated indefinitely in `completedRequests`. Once the
whole encrypted state exceeded Socket.IO's packet limit, reconnecting retried
the same oversized update while holding the agent-state lock. Message history
could contain a completed turn while the persisted status remained running.

## Change

`ApiSessionClient.updateAgentState` compacts completed approval cache entries at
the shared write boundary, including no-op updates inherited from old workers.
The cache retains at most 100 recent decisions and at most 128 KiB of serialized
UTF-8 JSON. An individually oversized completed entry is omitted. Pending
approval requests and their full arguments remain unchanged.

The actual encrypted/base64 update packet is checked before socket emission,
with a 900,000-byte ceiling and room for Socket.IO framing. A deterministic
oversize rejection exits retry handling and releases the state lock, allowing
subsequent terminal updates to proceed. Awaiting callers receive the failure;
fire-and-forget producers have a rejection handler. Debug output records packet
size and version instead of duplicating the entire approval state.

Completed approval entries are a UI cache. Persisted messages, tool events,
attachments and generated files are untouched. Very old approval option
highlights may no longer be supplied by this cache after a refresh; the original
tool messages remain available.

## Validation

- Regression tests first reproduced encrypted packets larger than 2 MB for both
  supported encryption variants, and an oversized pending request blocking the
  state update path.
- Helper tests cover 400 decisions, UTF-8 and JSON escaping, exact byte boundaries,
  individual oversized entries, immutable inputs, pending requests, lifecycle
  fields, deterministic ordering and special object keys.
- API tests verify compaction of inherited state, completed status persistence,
  full pending argument preservation, local oversize rejection and the next
  terminal update succeeding.
- CLI build and 11 browser-capture tests passed. Complete CLI unit suite:
  2,934 passed and 3 skipped. The first ambient run failed because this Paws
  process injects a Codex account profile into test children (and process startup
  contention); the unchanged suite passed with the account profile removed only
  from the test child and concurrency limited to four workers.
- Independent code review found no blockers.
- The existing worker was repaired in place at its state transport boundary,
  using this same compactor. Its queued real acknowledgements naturally persisted
  the already recorded completed turn; no synthetic terminal event or model input
  was sent. Before/after hashes of all original messages and the movie matched.
- The original formal Web session displayed completed and the normal send button.
  A successor local CLI was built from the existing runtime, preserving every
  unrelated source file, and its daemon registered successfully; old workers
  retained their process identities. Detailed environment evidence is private.
