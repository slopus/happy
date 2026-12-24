# Lean proofs of Android's sync

Lean 4 models of the pure sync code in `app/`, with proofs of what the rest of the app relies on.
No Mathlib, no `sorry`, no `axiom`, no `native_decide`; the theorems use only `propext`,
`Quot.sound` and `Classical.choice`.

```sh
lake build          # checks every proof and builds the vector generator
lake exe vectors    # regenerates app/src/test/resources/sync/*.json from the models
```

The Kotlin is the source of truth, and each model mirrors it: same states, same events, same
branches in the same order. The vectors are traces computed by the models, and the app's unit
tests replay them against the real code, so a model the code stopped following fails
`./gradlew :app:testDebugUnitTest`. After changing a modelled function, change the model and its
proofs, run `lake exe vectors`, and commit the new vectors.

| Vector file | Contents | Replayed against |
| --- | --- | --- |
| `message_stream_vectors.json` | 14 named scenarios (a lost delta held then mended by a late partial, a grace running out, partials before their deltas, merged and overlapping ranges, a duplicate whose offset would fit, a partial for a message never seen, a replayed creation, deletion and re-creation, finals against late partials, history reads without `seq`, older daemons without `seq`, wrong message, non-text block and disagreeing text, a run ending dirty), one trace holding more deltas than the buffer keeps, and 300 random traces of a producer streaming up to 12 deltas over two blocks through a lossy transport (lost, merged, repeated, partials fresh and stale, streamed and history copies, final lost or not, deletion and re-creation, late arrivals). The state and `rereadDue` (now, a millisecond before the grace, at it) after every event | `MessageStream.reduce` and `MessageStream.rereadDue` in `MessageStreamVectorsTest` |
| `cursor_vectors.json` | 5 named scenarios and 200 random 24-step traces of hellos (gaps, resumes, fresh streams; after a cutover from `00000000-…`), snapshot reads with and without a cursor, and events; the cursor held after each | `AgentCatalog.withHello`, `withBootstrap`, `apply` in `CatalogCursorTest` |

## Models

- `MessageStream.lean`: `conversation/MessageStream.kt`, which ports happy-agent-client's
  `reduceMessageStream`, `messageStreamRereadDue` and `applyMessageDelta` (0.0.188). The only
  addition is `fuel`, bounding the nesting of held-delta releases; the vectors give it the buffer's
  length and one, and every proof holds for any fuel.
- `Server.lean`: one message's life on the computer (its creation, its numbered deltas, its final
  copy) and the `Genuine` events a phone may receive of it: in any order, any of them lost or
  repeated, deltas merged into ranges, partials and streamed updates of any copy, and history
  reads of the current copy.
- `Cursor.lean`: where home resumes the journal.

## Theorems

| Theorem | Property |
| --- | --- |
| `Server.shown_was_held` | (b) No corrupted text: over any list of genuine events, every message shown is a copy the computer held (after some number of deltas, or final). A lost delta never shows spliced text. |
| `Server.final_converges`, `Server.rereads_converge` | (a) Convergence: once the final copy arrives, the phone shows it and is clean, whatever came before and whatever late deltas, partials or end of run follow. Once it reads history (a gap, a reconnect, or a due reread), it shows the computer's current copy, and after at most one more read per delta it held it is clean, with no read due. |
| `applied_never_falls` | (c) Monotonicity: on a numbered stream a delta or partial never lowers the `seq` of the copy shown. Only a whole `message.updated` may, as API.md has it. |
| `deleted_stays_deleted`, `deleted_shows_nothing` | (d) Deletion: after `message.deleted`, nothing but its own `message.created` brings the message back. |
| `Server.final_wins` | (e) Finals: the final copy, numbered with the last delta, replaces any copy and survives every late delta, partial and end of run. |
| `Cursor.no_gap_loop` | (f) No gap loop: after a gap's hello, and whatever snapshots and events follow, the phone holds a cursor the server handed out, so its next connect resumes. |
| `Cursor.gap_adopts_lower`, `Cursor.event_never_lowers` | A gap's hello is taken even when it sorts below the held cursor; within one stream events only move it forward. |
| `Cursor.max_everywhere_loops` | Why: a phone that kept its cursor monotone across streams would hold a pre-cutover cursor forever and meet a gap on every connect. |
| `Examples.offset_alone_splices`, `Examples.seq_holds_the_gap` | Why numbers: a lost reasoning delta followed by the answer's first delta at offset 0 splices when laid by offset (what Android did before), and is held when numbered. |
| `Examples.seqless_copy_splices` | The protocol's own limit: a copy without `seq` (a history read while the message streams) takes deltas by offset alone, so a delta lost right after it splices until the next whole copy. `shown_was_held` therefore allows copies without `seq` only of what the computer holds now. |

## What is not modelled

The conversation around the reducer (`Conversation.kt`: runs, rows, the history read and the
events held while it runs) is covered by `ConversationTest`, not by a model. Neither is the
catalog's version merging, beyond the cursor.
