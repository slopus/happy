import SyncProofs.Stream
import SyncProofs.Cursor

/-!
# `lake exe vectors`: the stream model's answers, for the Swift reducer

Prints `Tests/HappyCoreTests/Fixtures/message-stream-vectors.json`: under
`cursors`, what a fresh stream's hello does to the cursors held
(`Cursor.hello`, run against `HelloCursors`); under `cases`, event
sequences for one message `m` in run `r`, each event with the time it
arrives, and after each the state `SyncProofs.Stream.step` reaches.
`MessageStreamVectorTests` runs every case through `MessageStreams` and
`Transcript` and compares each state. Regenerate with
`lake exe vectors > ../Tests/HappyCoreTests/Fixtures/message-stream-vectors.json`.

Text units are letters (`0` is `a`), so a UTF-16 offset is a letter count.
Block 0 is reasoning, the rest are text. Cursors are 8-digit strings, so
their order as strings is their order as numbers.
-/

open SyncProofs.Stream

/-! ## JSON -/

def jstr (s : String) : String := "\"" ++ s ++ "\""
def jarr (xs : List String) : String := "[" ++ ",".intercalate xs ++ "]"
def jobj (kvs : List (String × String)) : String :=
  "{" ++ ",".intercalate (kvs.map fun (k, v) => jstr k ++ ":" ++ v) ++ "}"
def jnat (n : Nat) : String := toString n
def jopt (f : α → String) : Option α → String
  | none => "null"
  | some a => f a
def jbool (b : Bool) : String := if b then "true" else "false"

def letters (t : Text) : String := String.ofList (t.map fun u => Char.ofNat (97 + u % 26))
def cursor (n : Nat) : String :=
  let s := toString n
  String.ofList (List.replicate (8 - s.length) '0') ++ s

def blockJson (i : Nat) (t : Text) : String :=
  jobj [("type", jstr (if i = 0 then "reasoning" else "text")), ("text", jstr (letters t))]

def msgJson (m : Msg) : String :=
  jobj [("id", jstr "m"), ("role", jstr "agent"), ("createdAt", "1"), ("metadata", "{}"),
    ("content", jarr (m.mapIdx blockJson))]

def deltaPayload (d : Delta) : List (String × String) :=
  [("agentId", jstr "a"), ("runId", jstr "r"), ("messageId", jstr "m"), ("blockIndex", jnat d.block),
   ("offset", jnat d.offset), ("append", jstr (letters d.append))] ++
  (match d.seq with | some s => [("seq", jnat s)] | none => []) ++
  (match d.first with | some f => [("firstSeq", jnat f)] | none => [])

/-- An event as the stream carries it; `history` and `absent` are the
phone's reads, not stream events. -/
def eventJson (e : Event) (at_ : Nat) : String :=
  let env (type : String) (payload : List (String × String)) :=
    jobj [("type", jstr type), ("cursor", jstr (cursor at_)), ("payload", jobj payload)]
  let base := [("agentId", jstr "a"), ("runId", jstr "r")]
  match e with
  | .created m => env "message.created" (base ++ [("message", msgJson m)])
  | .updated m seq => env "message.updated" (base ++ [("message", msgJson m)] ++
      (match seq with | some s => [("seq", jnat s)] | none => []))
  | .partialCopy m seq => env "message.partial" (base ++ [("message", msgJson m), ("seq", jnat seq)])
  | .delta d => env "message.delta" (deltaPayload d)
  | .deleted c => jobj [("type", jstr "message.deleted"), ("cursor", jopt (fun c => jstr (cursor c)) c),
      ("payload", jobj (base ++ [("messageId", jstr "m")]))]
  | .finished => env "run.finished" [("agentId", jstr "a"), ("run", jobj [("id", jstr "r"), ("status", jstr "completed")])]
  | .history m r => jobj [("type", jstr "history"), ("readCursor", jopt (fun c => jstr (cursor c)) r), ("message", msgJson m)]
  | .absent r => jobj [("type", jstr "absent"), ("readCursor", jopt (fun c => jstr (cursor c)) r)]

def stateJson (s : Option Stream) (now : Nat) : String :=
  let due := [("due", jbool (rereadDue s now MESSAGE_PARTIAL_GRACE)),
              ("dueLater", jbool (rereadDue s (now + MESSAGE_PARTIAL_GRACE) MESSAGE_PARTIAL_GRACE))]
  match s with
  | none => jobj ([("status", jstr "unknown")] ++ due)
  | some (.live l) => jobj ([("status", jstr "live"), ("applied", jopt jnat l.applied),
      ("dirtySince", jopt jnat l.dirty), ("buffered", jarr (l.buffered.map fun d => jobj (deltaPayload d))),
      ("message", jopt (fun m => jarr (m.map (jstr ∘ letters))) l.msg)] ++ due)
  | some (.settled m d) => jobj ([("status", jstr "settled"), ("dirty", jbool d),
      ("message", jopt (fun m => jarr (m.map (jstr ∘ letters))) m)] ++ due)
  | some (.deleted _) => jobj ([("status", jstr "deleted")] ++ due)
where MESSAGE_PARTIAL_GRACE := 7000

/-- One case: each event's cursor is its place in the list, from 1. -/
def caseJson (name : String) (evs : List (Event × Nat)) : String := Id.run do
  let mut s : Option Stream := none
  let mut steps : List String := []
  let mut i := 1
  for (e, now) in evs do
    s := step s e now
    steps := steps ++ [jobj [("event", eventJson e i), ("now", jnat now), ("expect", stateJson s now)]]
    i := i + 1
  return jobj [("name", jstr name), ("steps", jarr steps)]

/-! ## The computer: one message streamed, its copy at every `seq` -/

structure Producer where
  blocks : List Text := [[], []]
  copies : List Msg := [[[], []]]
  deltas : List Delta := []
  seq : Nat := 0

def Producer.delta (p : Producer) (b : Nat) (a : Text) : Producer :=
  let t := p.blocks.getD b []
  let blocks := p.blocks.set b (t ++ a)
  { blocks, copies := p.copies ++ [blocks], seq := p.seq + 1,
    deltas := p.deltas ++ [{ block := b, offset := t.length, append := a, seq := some (p.seq + 1) }] }

def Producer.copy (p : Producer) (k : Nat) : Msg := p.copies.getD k [[], []]
def Producer.d (p : Producer) (k : Nat) : Delta := p.deltas.getD (k - 1) {block := 0, offset := 0, append := []}

/-- Deltas `f` to `s` merged, as a relay's outbox joins them. -/
def Producer.merged (p : Producer) (f s : Nat) : Delta :=
  let first := p.d f
  { first with append := ((List.range (s - f + 1)).map fun i => (p.d (f + i)).append).foldl (· ++ ·) [],
               seq := some s, first := some f }

def words (p : Producer) (spec : List (Nat × Text)) : Producer := spec.foldl (fun p (b, a) => p.delta b a) p

/-! ## The reference client's own cases (happy-agent-client `messageStream.test.ts`) -/

def at0 (evs : List Event) : List (Event × Nat) := evs.map (·, 0)

def handCases : List String :=
  let p := words {} [(1, [7]), (1, [11])]
  let inOrder := caseJson "applies numbered deltas in order" (at0 [.created (p.copy 0), .delta (p.d 1), .delta (p.d 2)])
  let p2 := words {} [(1, [0, 1]), (1, [0, 1])]
  let dupFits := caseJson "decides by seq, not by offset: a duplicate that would fit is still a duplicate"
    (at0 [.created (p2.copy 0), .delta (p2.d 1), .delta (p2.d 2), .delta { p2.d 1 with offset := 4 }])
  let p3 := words {} [(0, [19, 7]), (0, [12]), (1, [0])]
  let blocks := caseJson "sees a lost delta that the next delta's offset cannot show"
    (at0 [.created (p3.copy 0), .delta (p3.d 1), .delta (p3.d 3)])
  let p4 := words {} [(1, [14]), (1, [19]), (1, [7]), (1, [5])]
  let heal := caseJson "keeps the text through a gap, then heals from a late partial and the held deltas"
    [(.created (p4.copy 0), 1000), (.delta (p4.d 1), 1000), (.delta (p4.d 3), 1000), (.delta (p4.d 4), 1000),
     (.partialCopy (p4.copy 2) 2, 2000)]
  let p5 := words {} [(1, [0]), (1, [1]), (1, [2]), (1, [3])]
  let early := caseJson "accepts a partial before its deltas and drops them as duplicates"
    (at0 [.created (p5.copy 0), .delta (p5.d 1), .partialCopy (p5.copy 3) 3, .delta (p5.d 2), .delta (p5.d 3), .delta (p5.d 4)])
  let stale := caseJson "ignores a clean copy's partial that is not newer, wherever it lands"
    (at0 [.created (p5.copy 0), .delta (p5.d 1), .partialCopy (p5.copy 1) 1, .delta (p5.d 2),
          .partialCopy (p5.copy 1) 1, .partialCopy (p5.copy 2) 2])
  let dirtySame := caseJson "accepts a partial at the copy's own seq while dirty"
    [(.created (p5.copy 0), 0), (.delta (p5.d 1), 0), (.delta (p5.d 3), 0), (.partialCopy (p5.copy 1) 1, 5)]
  let range := caseJson "applies a merged range, and only its part past the copy on overlap"
    (at0 [.created (p5.copy 0), .delta (p5.d 1), .delta (p5.d 2), .delta (p5.d 3), .delta (p5.merged 2 4)])
  let rangeGap := caseJson "a range past a missing seq is a gap"
    (at0 [.created (p5.copy 0), .delta (p5.merged 2 4)])
  let conflict := caseJson "treats an overlapping range whose text cannot continue the copy as a gap"
    (at0 [.created (p5.copy 0), .delta (p5.d 1), .delta (p5.d 2), .delta { p5.merged 2 3 with append := [9, 2] }])
  let final := caseJson "lets the final message.updated win over a partial or delta racing it"
    (at0 [.created (p5.copy 0), .delta (p5.d 1), .updated (p5.copy 2) (some 2), .partialCopy (p5.copy 1) 1,
          .delta (p5.d 2), .finished, .partialCopy (p5.copy 2) 2, .delta (p5.d 3)])
  let mends := caseJson "mends a dirty message from message.updated, which is never stale"
    (at0 [.created (p5.copy 0), .delta (p5.d 1), .delta (p5.d 3), .updated (p5.copy 2) (some 2)])
  let p6 := words {} [(1, [3])]
  let deleted := caseJson "keeps a message deleted mid-stream gone until it is created again"
    (at0 [.created (p6.copy 0), .delta (p6.d 1), .deleted (some 3), .delta (p6.d 1), .partialCopy (p6.copy 1) 1,
          .updated (p6.copy 1) (some 1), .history (p6.copy 1) (some 2), .absent (some 2),
          .created (p6.copy 0), .delta { p6.d 1 with append := [5] }])
  let replayed := caseJson "never lets a replayed creation wipe a copy that has grown"
    (at0 [.created (p6.copy 0), .delta (p6.d 1), .created (p6.copy 0)])
  let joined := caseJson "joins mid-stream from a partial when it saw no creation"
    (at0 [.delta (p5.d 2), .partialCopy (p5.copy 3) 3, .delta (p5.d 4)])
  let unnumbered := caseJson "applies deltas by offset alone while no seq is known"
    (at0 [.created (p5.copy 0), .delta { p5.d 1 with seq := none }, .delta { p5.d 2 with seq := none },
          .delta { p5.d 2 with seq := none }, .history (p5.copy 2) none, .delta (p5.d 3)])
  let due := caseJson "says when a dirty message must be read from history"
    [(.created (p5.copy 0), 1000), (.delta (p5.d 2), 1000), (.finished, 9000), (.history (p5.copy 4) (some 2), 9300)]
  let readStale := caseJson "a read that began before the deletion leaves it deleted; one after brings it back"
    (at0 [.created (p6.copy 0), .delta (p6.d 1), .deleted (some 3), .history (p6.copy 1) (some 2),
          .history (p6.copy 1) (some 3)])
  let readGone := caseJson "a read that no longer holds a live message forgets it, and its next partial brings it"
    (at0 [.created (p5.copy 0), .delta (p5.d 1), .absent (some 2), .delta (p5.d 2), .partialCopy (p5.copy 2) 2])
  [inOrder, dupFits, blocks, heal, early, stale, dirtySame, range, rangeGap, conflict, final, mends,
   deleted, replayed, joined, unnumbered, due, readStale, readGone]

/-! ## Interleavings: a seeded generator, so a failing case reproduces -/

structure Rng where state : Nat

def Rng.next (r : Rng) : Nat × Rng :=
  let s := (r.state * 1103515245 + 12345) % 2147483648
  (s / 65536, ⟨s⟩)

/-- A number below `n`. -/
def Rng.below (r : Rng) (n : Nat) : Nat × Rng :=
  let (v, r) := r.next
  (v % (max n 1), r)

/-- True with probability `p` percent. -/
def Rng.chance (r : Rng) (p : Nat) : Bool × Rng :=
  let (v, r) := r.below 100
  (decide (v < p), r)

def randomCase (seed : Nat) : String := Id.run do
  let mut r : Rng := ⟨seed * 7919 + 17⟩
  -- The computer streams reasoning, then text.
  let (n0, r1) := r.below 16; r := r1
  let count := n0 + 1
  let mut p : Producer := {}
  for i in [0:count] do
    let (len, r1) := r.below 3; r := r1
    let (u, r1) := r.below 26; r := r1
    p := p.delta (if 3 * i < count then 0 else 1) ((List.range (len + 1)).map fun j => (u + j) % 26)
  let (lossy, r1) := r.chance 50; r := r1
  let (seesCreation, r1) := r.chance 90; r := r1
  let mut evs : List Event := if seesCreation then [.created (p.copy 0)] else []
  let mut partials : List (Nat × Event) := []
  -- Deltas in order among themselves; some lost, runs of one block merged, some again.
  let mut k := 1
  while k ≤ count do
    let (drop, r1) := r.chance (if lossy then 15 else 0); r := r1
    if drop then
      k := k + 1
      continue
    let (span, r1) := r.below 3; r := r1
    let mut s := k
    while s < count && s < k + span && (p.d (s + 1)).block == (p.d k).block do s := s + 1
    evs := evs ++ [.delta (if s == k then p.d k else p.merged k s)]
    let (again, r1) := r.chance 10; r := r1
    if again then evs := evs ++ [.delta (if s == k then p.d k else p.merged k s)]
    let (snap, r1) := r.chance 25; r := r1
    if snap then
      let (shift, r1) := r.below 5; r := r1
      partials := partials ++ [(evs.length + shift - 2, .partialCopy (p.copy s) s)]
    k := s + 1
  -- Partials land before, between or after the deltas they hold.
  for (at_, e) in partials.reverse do
    let i := min at_ evs.length
    evs := evs.take i ++ [e] ++ evs.drop i
  -- Now and then a read lands mid-stream, its copy a whole one from the past.
  let (reads, r1) := r.chance 20; r := r1
  if reads then
    let (j, r1) := r.below (count + 1); r := r1
    let (i, r1) := r.below (evs.length + 1); r := r1
    evs := evs.take i ++ [.history (p.copy j) (some i)] ++ evs.drop i
  -- The end: the final copy and the run's end, or a lost final read again,
  -- or a deletion (the inference rerun) with what streamed still arriving.
  let (ending, r1) := r.below 10; r := r1
  if ending < 6 then
    evs := evs ++ [.updated (p.copy count) (some count), .partialCopy (p.copy (count / 2)) (count / 2),
                   .delta (p.d count), .finished]
  else if ending < 8 then
    let c := evs.length + 1
    evs := evs ++ [.finished, .history (p.copy count) (some c), .finished, .history (p.copy count) (some c)]
  else
    let c := evs.length + 1
    evs := evs ++ [.deleted (some c), .delta (p.d count), .partialCopy (p.copy count) count,
                   .history (p.copy count) (some (c - 1)), .finished, .created (p.copy 0)]
  -- Times: each event a little after the one before, sometimes past the grace.
  let mut now := 1000
  let mut timed : List (Event × Nat) := []
  for e in evs do
    let (gapMs, r1) := r.below 9000; r := r1
    let (slow, r1) := r.chance 10; r := r1
    now := now + (if slow then gapMs else gapMs / 30)
    timed := timed ++ [(e, now)]
  return caseJson s!"interleaving {seed}" timed

/-! ## A fresh stream's cursors (`Cursor.hello`) -/

def cursorCases : List String := Id.run do
  let opts : List (Option Nat) := [none, some 5, some 20]
  let hellos : List (Option Nat) := [none, some 0, some 5, some 10, some 30]
  let mut out := []
  for resume in opts do
    for covered in opts do
      for h in hellos do
        let c' := SyncProofs.Cursor.hello { resume, covered } (.fresh h)
        let cur := jopt (fun n => jstr (cursor n))
        out := out ++ [jobj [("resume", cur resume), ("covered", cur covered), ("hello", cur h),
          ("expect", jobj [("resume", cur c'.resume), ("covered", cur c'.covered)])]]
  return out

def main : IO Unit := do
  let cases := handCases ++ (List.range 160).map randomCase
  IO.println (jobj [("generator", jstr "packages/happy-ios/Proofs: lake exe vectors"), ("cases", jarr cases),
    ("cursors", jarr cursorCases)])
