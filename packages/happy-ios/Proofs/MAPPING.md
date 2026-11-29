# Sync proofs: model to code

Machine-checked Lean 4 proofs about how the iOS app keeps what it shows in
step with the computer. `./check.sh` builds them (Lean 4.34, no Mathlib)
and fails on any `sorry`, `admit`, new `axiom`, or a theorem resting on an
axiom other than `propext`, `Classical.choice` and `Quot.sound`.

The model follows the decisions the code makes, not its Swift line by line:
the same comparisons in the same order. When the Swift below changes,
re-check its rows.

## What is proved

**New data is always merged.**

- An `agent.updated` is laid over the held copy only when it was made from
  the held version (`Versions.applied_only_on_its_base`); an older or
  already-held version changes nothing (`old_news_is_free`); the held
  version never goes back (`after_monotone`, `Chain.step_monotone`).
- A bootstrap read is merged with what is held, the newer of each agent
  (`merge_*`); however events and reads interleave, the copy is the newest
  of everything it has seen (`merge_all`).
- Home's refresh loop takes every read that lands. Once the loop has
  nothing left to do, home holds exactly what the computer has, however
  changes, applied events, reads, failures and exits interleaved
  (`Refresh.quiet_is_current`).
- A streamed word that starts within what the phone holds is merged, and
  the result is the computer's text through the end of the word
  (`Delta.grow_merges`); replays are free (`Delta.replay_is_free`).

**Nothing fresh is fetched again.**

- An `agent.updated` asks for a read exactly when the phone missed a
  version: holding version `j`, the event for `k` reads only when
  `j + 1 < k` (`Chain.reread_iff_missed`).
- An unbroken stream from a bootstrap's cursor, with reads interleaved
  anywhere, asks for no read at all (`Chain.in_order_never_rereads`).
- The loop reads only for news it couldn't apply or to retry a failed read
  (`Refresh.reads_le`, `no_staleness_no_reads`), and any amount of news
  while a read is on its way costs one more read (`reads_count_raises`).
- A conversation is read again for a word only when the word starts past
  what it holds (`Delta.grow_gives_up_iff_gap`), and only once for each
  message that breaks (see the limits below).
- Back on the stream with no stale news outstanding and no read on its way,
  home already holds what the computer has, so a reconnect that picks up
  where it left off reads nothing (`Refresh.resume_is_current`).

**A message's stream is what the computer had** (`Stream`, the model of
`MessageStreams`, happy-agent-client's `reduceMessageStream`).

- (b) However the stream delivers a message's events (any order, repeated,
  dropped, merged runs of deltas, partials before, between or after their
  deltas, deletions and creations), the copy shown is nothing or the
  computer's copy at some point, never text spliced from two of them
  (`Server.shows_what_the_computer_had`, on the invariant `Server.Ok`
  kept by `Server.run_ok`). The key fact is `Server.apply_range`: a run of
  deltas laid on any copy from before it gives the computer's copy after it.
  A lost delta is seen by its number even when its offset fits
  (`lost_delta_is_held`, and the reasoning-then-answer `example`).
- (c) A delta or a partial never lowers the `seq` held
  (`Server.streamed_never_goes_back`); a partial no newer than a clean copy
  changes nothing (`stale_partial_is_dropped`).
- (d) After `message.deleted`, late deltas, partials, whole copies, the
  run's end and reads that began before the deletion leave it deleted
  (`deleted_stays`, `deleted_never_shows`); only its creation
  (`created_after_deletion`) or a read begun after the deletion that still
  holds it (`later_read_restores`) bring it back.
- (e) Whatever came before it, the final `message.updated` is shown, and
  nothing sent before it, late or again, takes its place
  (`Server.final_is_kept`).
- (a) Delivered with its run's end, the phone settles on the computer's
  message with no read due (`Server.converges_when_delivered`); with the
  final copy lost, the read made after the run ended settles it, a second
  read being due only when the first leaves it dirty
  (`Server.converges_after_reread`). Home's convergence is
  `Refresh.quiet_is_current` and `Versions.merge_all` above.

**A gap is crossed once** (`Cursor`, the model of `HelloCursors`).

- (f) A fresh stream's cursor is taken whatever its order
  (`Cursor.fresh_cursor_taken`), so the reconnect after a gap resumes
  (`Cursor.reconnect_then_resumes`, `frames_keep_resuming`,
  `at_most_one_gap`). Keeping the larger cursor instead loops on gaps
  forever once the server's head sorts lower, as a quiet tenant's zero
  cursor does after a cutover (`Cursor.max_policy_loops`). A home read the
  new cursor sorts below covers nothing until one of the new journal lands
  (`reset_skips_nothing`); on a journal that only grows it stands
  (`ordered_keeps_cover`).

**Tied to the code.** `lake exe vectors` prints
`Tests/HappyCoreTests/Fixtures/message-stream-vectors.json` from `Stream.step`
and `Cursor.hello`: the reference client's own test cases and 160 seeded
interleavings, with the state after every event. `MessageStreamVectorTests`
lays each event on the real `MessageStreams` and `Transcript`, decoded from
its wire JSON as `Conversation` decodes it, and compares every state, the
text shown and `rereadDue`; and runs each cursor case through
`HelloCursors.taking`. Regenerate the fixture when the model changes.

**What changed.** The loop used to drop a read whenever news arrived while
it was on its way. With news on every streamed word, home then never moved
until the agents stopped (`Refresh.dropped_never_moves`); taking each read
keeps it one read behind at most (`merged_keeps_up`, and
`merged_turn_is_the_loop` shows that turn is a run of the loop's steps).

## Map

| Model (`SyncProofs/…`) | Swift (`Sources/HappyCore/…`) |
| --- | --- |
| `Versions.decide` | `AgentUpdate.apply`'s `patch`: absent agent → `.unchanged`; no held version → `.reread`; `version <= held` → unchanged; `previousVersion == held` → applied; else `.reread` (AgentConnection/AgentUpdate.swift). `SyncEngine` runs the same decision on the agent `AgentIndex` finds (`apply(_:to:index:)`), which `AgentUpdateTests` holds to the walk on every update |
| `Versions.merge` | `AgentUpdate.keepingNewer`: the read's agents, each at the newer version |
| `Chain`, `Chain.previous` | the daemon's per-agent versions and each event's `previousVersion` |
| `Chain.Input`, `Chain.run`, `InOrder` | `SyncEngine.run`'s stream loop over `client.events(after: cursor)` with `reconcile` merges between |
| `Refresh.Step.change` | an event `scheduleReconcile` answers: any catalog prefix, or `AgentUpdate` → `.reread` (SyncEngine.run) |
| `Refresh.Step.applied` | `AgentUpdate` → `.applied`: `desktop` changed in place, then `agentsMoved` redraws the rows whose drawn fields moved |
| `Refresh.Step.begin` / `fail` / `exit` | `scheduleReconcile`'s loop: `while dirty { sleep; dirty = false; reconcile }`, its `catch` (dirty again, back off), and `refresh = nil`; a read cancelled by a disconnect is a `fail` (it never advances `covered`) |
| `Refresh.Step.gap` | a `hello` with `gap`, or from another `daemonId`, while resuming: home is read before anything is delivered |
| `resume_is_current`'s premise | `covered == signalled` with a verified `daemonId`: `run`, back within `resumeWindow`, resumes from `streamCursor` and skips the bootstrap read, the conversations' `.resync` and the authors' re-read; with news outstanding (`covered != signalled`) it resumes too and the refresh loop reads home for it |
| `Refresh` (the same loop) | `Store.schedulePlacesReload`, reading bots and tasks after an `agent.updated` the sidebar can't follow or a `bot.`/`task.` event; it used to restart its wait on each one and so never read while they kept coming |
| `Refresh.Step.finish` | `reconcile` taking the read: `self.desktop = keepingNewer(read, than: held)` |
| `Refresh.droppedTurn` | the removed `guard self.revision == revision else { return }` |
| `Stream.step` | `MessageStreams.apply` (Agents/MessageStreams.swift), case by case: `created` (a held copy is kept), `updated`, `partialCopy` (`takesPartial`), `delta` (`withDelta`: `isDup`, `isGap`, `applyDelta`, the held deltas released), `deleted`, `finished`, and the phone's `history` / `absent` |
| `Stream.applyDelta` | `Transcript.growth` → `Conversation.growth` (`Delta.grow`), then `Transcript.append` |
| `Stream.rereadDue` | `MessageStreams.rereadDue`; `Conversation.streamChanged` / `checkStreams` read for it after `partialGrace` (7 s) with `capabilities.messagePartials`, at once without, once per dirty spell (`behind`), and once more when the run ends dirty |
| `Event.history`, `Event.absent` | `Conversation.adoptStreams`: each message of a read with the read's cursor (`min` of the bootstrap's and the page's), `finished` for its finished runs, `absent` for what it no longer holds |
| `Event.finished` | `run.finished` and `run.boundary`'s `finishedRun`, for every message of the run (`settleStreams`) |
| `Server.Numbered` | what the daemon and the cluster's relay send: deltas numbered from 1 per `message.created`, merged by the relay (`firstSeq`), partials with their `seq` |
| `Cursor.hello` | `HelloCursors.taking`, on every fresh hello in `SyncEngine.run`: `streamCursor` and `cursor`, and the Feed's unread cursor (`FeedLibrary.streamFresh`) |
| `Delta.grow` | `Conversation.grow`, on one block's UTF-16 units (Agents/Conversation.swift); the stream applies it as `Conversation.growth` on `Transcript`'s held block, appending in place |

## Assumptions and limits

- Versions are compared as numbers. The daemon's are UUIDv7 strings of one
  length, whose string order is their time order.
- The daemon's history of an agent is a chain: each event's
  `previousVersion` is the version just before it, and versions only grow.
  The bootstrap read has every version before its cursor (the daemon's
  "the bootstrap cursor precedes its reads").
- `Refresh` abstracts home to one growing version and has one read in
  flight. Two can overlap across a reconnect; `reconcile` then keeps only
  a read begun after the last one taken (`adopted`), which is the newer
  one, so the merge is the same.
- Projects, workspaces, bots and tasks carry no version, so any event about
  them marks home stale and is read; that read is needed, not proven
  minimal per field. Structural agent changes (`workspaceId`,
  `parentAgentId`, `subtasks`) are read too.
- `Delta` says when a word can't be laid on what is held, not how often
  history is read for it. The daemon's history leaves out a message the
  agent is still writing, so a read can't mend it. `Conversation` reads
  once for each broken message (`behind`) and then waits for the
  message's next `message.updated`, which carries all of it. This bound
  is in the code and its tests, not in the proofs.
- `Stream` models one message; its text blocks are lists of UTF-16 units
  and other blocks are left out (a delta to one is a gap in the code, as in
  the reference). Its server streams one creation's deltas; a message
  deleted and made again is a new server, and no delta of the old one
  arrives after the new creation (the relay drops queued deltas at a
  deletion).
- A read's copy has no `seq` (`offset_only_can_splice`): deltas after it are
  taken by offset alone, as the protocol says, so a delta lost right after a
  read into another block can show text the computer never had until the
  next partial or whole copy. The proofs of (b) cover what carries numbers;
  history pages naming the `seq` of a streaming message would close this.
- `withDelta` runs on fuel (`deep`) where Swift recurses; it never runs out
  (see its comment).
- Not modelled: the sidebar document (`Store`, which has its own versioned
  operations), intents laid over home (`IntentOverlay`), the feed, and
  timing (the 200 ms coalescing and 250 ms redraw).
