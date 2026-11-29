import HappySync

/-! `lake exe vectors`: writes the traces `MessageStreamVectorsTest` replays against
`MessageStream.reduce` and `MessageStream.rereadDue`. Every expected state is computed by the Lean
model. The path is relative to this directory:
`../app/src/test/resources/sync/message_stream_vectors.json`. -/

open HappySync

/-! ## A minimal JSON writer -/

inductive J
  | null
  | bool (b : Bool)
  | num (n : Nat)
  | str (s : String)
  | arr (items : List J)
  | obj (fields : List (String × J))

def escapeJson (s : String) : String :=
  s.foldl (fun acc c => acc ++ match c with
    | '"' => "\\\""
    | '\\' => "\\\\"
    | '\n' => "\\n"
    | c => c.toString) ""

partial def J.render : J → String
  | .null => "null"
  | .bool b => toString b
  | .num n => toString n
  | .str s => "\"" ++ escapeJson s ++ "\""
  | .arr items => "[" ++ ",".intercalate (items.map J.render) ++ "]"
  | .obj fields =>
    let field := fun (k, v) => "\"" ++ escapeJson k ++ "\":" ++ J.render v
    "{" ++ ",".intercalate (fields.map field) ++ "}"

def opt (f : α → J) : Option α → J
  | none => .null
  | some a => f a

/-! ## Deterministic randomness -/

structure Rng where
  state : Nat

def Rng.next (r : Rng) : Rng := ⟨(r.state * 6364136223846793005 + 1442695040888963407) % 2 ^ 64⟩

def Rng.below (r : Rng) (n : Nat) : Nat × Rng :=
  let r := r.next
  ((r.state / 2 ^ 33) % n, r)

/-! ## Shapes -/

def jId (n : Nat) : J := .str s!"m{n}"

def jKind : Kind → J
  | .text => .str "text"
  | .reasoning => .str "reasoning"
  | .other => .str "other"

def jMsg (m : Msg) : J :=
  .obj [("id", jId m.id), ("blocks", .arr (m.blocks.map fun b =>
    .obj [("type", jKind b.kind), ("text", .str (String.ofList b.text))]))]

def jDelta (d : Delta) : J :=
  .obj [("messageId", jId d.messageId), ("blockIndex", .num d.block), ("offset", .num d.offset),
    ("append", .str (String.ofList d.append)), ("seq", opt .num d.seq), ("firstSeq", opt .num d.firstSeq)]

def jEvent : Event → J
  | .created m => .obj [("type", .str "message.created"), ("message", jMsg m)]
  | .updated m seq => .obj [("type", .str "message.updated"), ("message", jMsg m), ("seq", opt .num seq)]
  | .part m seq => .obj [("type", .str "message.partial"), ("message", jMsg m), ("seq", .num seq)]
  | .delta d => .obj [("type", .str "message.delta"), ("delta", jDelta d)]
  | .deleted => .obj [("type", .str "message.deleted")]
  | .runFinished => .obj [("type", .str "run.finished")]

def jStream : Stream → J
  | .live s => .obj [("status", .str "live"), ("message", opt jMsg s.message), ("applied", opt .num s.applied),
      ("dirtySince", opt .num s.dirtySince), ("buffered", .arr (s.buffered.map jDelta))]
  | .settled m dirty => .obj [("status", .str "settled"), ("message", opt jMsg m), ("dirty", .bool dirty)]
  | .deleted => .obj [("status", .str "deleted")]

def grace : Nat := 7000

/-- One step: the event, when it came, and the state after it with `rereadDue` now and a grace later. -/
def jStep (st : Option Stream) (e : Event) (now : Nat) (expect : Bool) : J × Option Stream :=
  let next := reduce st e now
  let fields := [("event", jEvent e), ("now", .num now)]
  let checks := if expect then
      [("expect", jStream next), ("rereadDue", .arr [
        .obj [("now", .num now), ("due", .bool (rereadDue (some next) now grace))],
        .obj [("now", .num (now + grace - 1)), ("due", .bool (rereadDue (some next) (now + grace - 1) grace))],
        .obj [("now", .num (now + grace)), ("due", .bool (rereadDue (some next) (now + grace) grace))]])]
    else []
  (.obj (fields ++ checks), some next)

def jTrace (name : String) (events : List (Event × Nat)) (expectEvery : Nat := 1) : J :=
  let rec go : Nat → Option Stream → List (Event × Nat) → List J
    | _, _, [] => []
    | i, st, (e, now) :: rest =>
      let last := rest.isEmpty
      let (j, st') := jStep st e now (last || i % expectEvery == 0)
      j :: go (i + 1) st' rest
  .obj [("name", .str name), ("steps", .arr (go 0 none events))]

/-! ## Scenarios -/

def withTimes (start step : Nat) (es : List Event) : List (Event × Nat) :=
  (es.zipIdx).map fun (e, i) => (e, start + i * step)

/-- `thinking` from `Examples`, a producer of three deltas over two blocks. -/
def S := Examples.thinking

def d (k : Nat) : Delta :=
  match k with
  | 1 => ⟨1, 0, 0, "Thinking".toList, some 1, none⟩
  | 2 => ⟨1, 0, 8, " more".toList, some 2, none⟩
  | _ => Examples.answer

def scenarios : List J := [
  jTrace "in order" (withTimes 1000 100 [.created S.start, .delta (d 1), .delta (d 2), .delta (d 3),
    .updated S.final (some 3), .runFinished]),
  jTrace "a lost delta the next offset cannot show is held, then a late partial mends it"
    (withTimes 1000 100 [.created S.start, .delta (d 1), .delta (d 3), .part (S.copy 2) 2, .updated S.final (some 3)]),
  jTrace "the dirty copy's grace runs out with no partial" (withTimes 1000 4000 [.created S.start, .delta (d 1),
    .delta (d 3), .runFinished]),
  jTrace "a partial before the deltas it holds makes them duplicates"
    (withTimes 1000 100 [.created S.start, .part (S.copy 2) 2, .delta (d 1), .delta (d 2), .delta (d 3)]),
  jTrace "a merged range overlapping the copy appends its new part"
    (withTimes 1000 100 [.created S.start, .delta (d 1), .delta ⟨1, 0, 0, "Thinking more".toList, some 2, some 1⟩]),
  jTrace "a duplicate whose offset would fit is still a duplicate"
    (withTimes 1000 100 [.created S.start, .delta (d 1), .delta (d 2), .delta { d 2 with offset := 13 }]),
  jTrace "a partial for a message never seen creates it" (withTimes 1000 100 [.part (S.copy 2) 2, .delta (d 3)]),
  jTrace "a replayed creation keeps the grown copy" (withTimes 1000 100 [.created S.start, .delta (d 1), .created S.start]),
  jTrace "deleted, nothing stale brings it back, its creation does" (withTimes 1000 100 [.created S.start,
    .delta (d 1), .deleted, .delta (d 2), .part (S.copy 3) 3, .updated S.final (some 3), .runFinished,
    .created S.start, .delta (d 1)]),
  jTrace "the final copy wins over late partials and deltas" (withTimes 1000 100 [.created S.start, .delta (d 1),
    .updated S.final (some 3), .part (S.copy 2) 2, .delta (d 2), .runFinished, .part (S.copy 3) 3, .delta (d 3)]),
  jTrace "a history read without seq takes deltas by offset" (withTimes 1000 100 [.created S.start, .delta (d 1),
    .delta (d 3), .updated (S.copy 2) none, .delta (d 2), .delta (d 3)]),
  jTrace "older daemons: deltas without seq apply by offset" (withTimes 1000 100 [.created S.start,
    .delta { d 1 with seq := none }, .delta { d 2 with seq := none }, .delta { d 2 with seq := none, offset := 20 }]),
  jTrace "a delta for another message, a block that doesn't stream, and text that disagrees are gaps"
    (withTimes 1000 100 [.created ⟨1, [⟨.reasoning, []⟩, ⟨.text, []⟩, ⟨.other, []⟩]⟩,
      .delta { d 1 with messageId := 2 }, .delta { d 1 with block := 2 }, .delta { d 1 with block := 7 },
      .delta (d 1), .delta ⟨1, 0, 4, "XXXXX".toList, some 2, none⟩]),
  jTrace "a dirty copy settles dirty when its run ends first" (withTimes 1000 100 [.created S.start, .delta (d 1),
    .delta (d 3), .runFinished, .part (S.copy 3) 3, .updated S.final none])
]

/-- More deltas lost-and-held than the buffer keeps: the oldest go. -/
def overflow : J :=
  let gaps := (List.range 600).map fun i => Event.delta ⟨1, 1, 0, "x".toList, some (i + 3), none⟩
  jTrace "more held deltas than the buffer keeps" (withTimes 1000 1 ([.created S.start] ++ gaps)) 150

/-! ## Random producers and transports -/

def alphabet : List Char := "abxyz ".toList

def randomText (r : Rng) : Text × Rng := Id.run do
  let (len, r) := r.below 4
  let mut r := r
  let mut out : Text := []
  for _ in [0:len] do
    let (i, r') := r.below alphabet.length
    r := r'
    out := out ++ [alphabet.getD i 'a']
  (out, r)

/-- A server: two or three blocks, up to twelve deltas over the streaming ones, a final copy that
may add a block. -/
def randomServer (r : Rng) : Server × Rng := Id.run do
  let (three, r) := r.below 2
  let blocks : List Block := [⟨.reasoning, []⟩, ⟨.text, []⟩] ++ (if three == 1 then [⟨.other, []⟩] else [])
  let start : Msg := ⟨1, blocks⟩
  let (count, r) := r.below 13
  let mut r := r
  let mut deltas : List (Nat × Text) := []
  for _ in [0:count] do
    let (b, r1) := r.below 2
    let (t, r2) := randomText r1
    r := r2
    deltas := deltas ++ [(b, t)]
  let S0 : Server := ⟨start, deltas, start⟩
  let last := S0.copy S0.n
  let (extra, _) := r.below 3
  let final := if extra == 0 then { last with blocks := last.blocks ++ [⟨.other, []⟩] } else last
  (⟨start, deltas, final⟩, r)

/-- Deltas `f..l` of one block merged into one, as an outbox does. -/
def merged (S : Server) (f l : Nat) : Delta :=
  let b := (S.deltas.getD (f - 1) (0, [])).1
  let off := ((S.copy (f - 1)).blocks.getD b ⟨.text, []⟩).text.length
  ⟨1, b, off, S.apps (f - 1) l b, some l, if f == l then none else some f⟩

/-- The longest run from `f` of deltas of one block, at most `max` long. -/
def runFrom (S : Server) (f max : Nat) : Nat := Id.run do
  let b := (S.deltas.getD (f - 1) (0, [])).1
  let mut l := f
  while l < S.n && l - f + 1 < max && (S.deltas.getD l (0, [])).1 == b do
    l := l + 1
  l

/-- What reaches the phone: deltas in order, some lost, merged or repeated; partials and streamed
updates now and then (some stale); history reads without `seq`; a reconnect's partial; the
final copy and the end of the run, perhaps lost; sometimes a deletion and a re-creation. -/
def randomTrace (seed : Nat) : List (Event × Nat) := Id.run do
  let r : Rng := ⟨seed * 7919 + 17⟩
  let (S, r) := randomServer r
  let mut r := r
  let mut now := 1000
  let mut out : List (Event × Nat) := []
  let (skipCreate, r1) := r.below 8
  r := r1
  if skipCreate != 0 then out := out ++ [(.created S.start, now)]
  let mut k := 1
  while k ≤ S.n do
    let (dt, r1) := r.below 3000
    now := now + dt
    let (what, r2) := r1.below 20
    r := r2
    if what < 2 then
      k := k + 1 -- lost
    else if what < 5 then
      let (len, r3) := r.below 3
      r := r3
      let l := runFrom S k (len + 2)
      out := out ++ [(.delta (merged S k l), now)]
      k := l + 1
    else if what < 6 then
      -- a repeat of an earlier delta
      let (j, r3) := r.below k
      r := r3
      out := out ++ [(.delta (merged S (j + 1) (j + 1)), now)]
    else if what < 8 then
      let (j, r3) := r.below (k + 1)
      r := r3
      out := out ++ [(.part (S.copy j) j, now)]
    else if what < 9 then
      out := out ++ [(.updated (S.copy (k - 1)) (some (k - 1)), now)]
    else if what < 10 then
      out := out ++ [(.updated (S.copy (k - 1)) none, now)]
    else if what < 11 then
      out := out ++ [(.delta { merged S k k with seq := none, firstSeq := none }, now)]
      k := k + 1
    else if what < 12 then
      -- garbage: text that disagrees at the right number
      out := out ++ [(.delta { merged S k k with append := "#".toList }, now)]
    else
      out := out ++ [(.delta (merged S k k), now)]
      k := k + 1
  let (ending, r1) := r.below 10
  r := r1
  now := now + 500
  if ending < 6 then
    out := out ++ [(.updated S.final (some S.n), now), (.runFinished, now + 10)]
  else if ending < 7 then
    out := out ++ [(.runFinished, now)]
  else if ending < 8 then
    out := out ++ [(.part (S.copy S.n) S.n, now)]
  else if ending < 9 then
    out := out ++ [(.deleted, now), (.part (S.copy S.n) S.n, now + 10), (.created S.start, now + 20),
      (.delta (merged S 1 1), now + 30)]
  -- late arrivals after the end
  let (late, r1) := r.below 4
  r := r1
  for i in [0:late] do
    let (j, r2) := r.below (S.n + 1)
    let (kind, r3) := r2.below 3
    r := r3
    let e : Event := if kind == 0 then .part (S.copy j) j else if kind == 1 && j ≥ 1 then .delta (merged S j j) else .runFinished
    out := out ++ [(e, now + 100 + i * 10)]
  out

def randomTraces : List J :=
  (List.range 300).map fun i => jTrace s!"random {i}" (randomTrace i)

/-! ## Cursors -/

def hex8 (n : Nat) : String :=
  let digits := Nat.toDigits 16 n
  String.ofList (List.replicate (8 - digits.length) '0' ++ digits)

/-- Cursor `n` as a UUIDv7 whose text sorts as `n` does; `0` is a quiet tenant's head after the
cluster's cutover, below every earlier cursor. No cursor is the empty one. -/
def jCursor : Cursor.C → J
  | none => .str ""
  | some n => .str (hex8 n ++ "-0000-7000-8000-000000000000")

def jOp : Cursor.Op → J
  | .hello gap resumed c => .obj [("type", .str "hello"), ("gap", .bool gap), ("resumed", .bool resumed), ("cursor", jCursor c)]
  | .snapshot c => .obj [("type", .str "snapshot"), ("cursor", jCursor c)]
  | .event c => .obj [("type", .str "event"), ("cursor", jCursor c)]

def randomCursorTrace (seed : Nat) : J := Id.run do
  let mut r : Rng := ⟨seed * 104729 + 3⟩
  let (start, r1) := r.below 3
  r := r1
  -- What was kept: nothing, an ordinary cursor, or one from before a cutover above them all.
  let mut held : Cursor.C := if start == 0 then none else if start == 1 then some 40 else some 4000
  let mut steps : List J := [.obj [("held", jCursor held)]]
  let mut stream := 0
  for _ in [0:24] do
    let (kind, r1) := r.below 10
    let (x, r2) := r1.below 60
    let (flag, r3) := r2.below 4
    r := r3
    -- A new stream: a gap from wherever (after a cutover, from 0), a resume, or a fresh one.
    if kind < 2 then stream := (if flag == 0 then 0 else x)
    else if kind ≥ 4 then stream := stream + x / 10
    let op : Cursor.Op :=
      if kind < 2 then
        if flag < 2 then .hello true false (some stream)
        else if flag == 2 then .hello false true (some stream)
        else .hello false false (some stream)
      else if kind < 4 then .snapshot (if flag == 0 then none else some (stream + x / 6))
      else .event (if flag == 0 then none else some stream)
    held := Cursor.step held op
    steps := steps ++ [.obj [("op", jOp op), ("expect", jCursor held)]]
  .obj [("name", .str s!"random {seed}"), ("steps", .arr steps)]

def cursorScenarios : List J :=
  let trace (name : String) (held : Cursor.C) (ops : List Cursor.Op) : J :=
    let (_, steps) := ops.foldl (fun (h, acc) op =>
      let h' := Cursor.step h op
      (h', acc ++ [J.obj [("op", jOp op), ("expect", jCursor h')]])) (held, [J.obj [("held", jCursor held)]])
    .obj [("name", .str name), ("steps", .arr steps)]
  [ trace "a gap after the cutover takes the lower head, and the next connect resumes from it" (some 4000)
      [.hello true false (some 0), .snapshot (some 0), .event (some 1), .event (some 2)],
    trace "a snapshot without a cursor keeps the stream's" (some 4000) [.hello true false (some 7), .snapshot none, .event (some 9)],
    trace "a resumed stream keeps the cursor it resumed from" (some 30) [.hello false true (some 30), .event (some 31)],
    trace "within a stream an older event doesn't move it back" (some 30) [.hello false true (some 30), .event (some 35), .event (some 33), .event none],
    trace "a fresh stream lives from its hello" none [.hello false false (some 12), .snapshot (some 15), .event (some 13), .event (some 16)] ]

def main : IO Unit := do
  let cursorTraces := cursorScenarios ++ (List.range 200).map randomCursorTrace
  let cursorBody := "{\n\"traces\": [\n" ++ ",\n".intercalate (cursorTraces.map J.render) ++ "\n]\n}\n"
  IO.FS.createDirAll "../app/src/test/resources/sync"
  IO.FS.writeFile "../app/src/test/resources/sync/cursor_vectors.json" cursorBody
  IO.println s!"{cursorTraces.length} cursor traces"
  let traces := scenarios ++ [overflow] ++ randomTraces
  let body := "{\n\"bufferLimit\": " ++ toString bufferLimit ++ ",\n\"graceMs\": " ++ toString grace ++
    ",\n\"traces\": [\n" ++ ",\n".intercalate (traces.map J.render) ++ "\n]\n}\n"
  let path := "../app/src/test/resources/sync/message_stream_vectors.json"
  IO.FS.createDirAll "../app/src/test/resources/sync"
  IO.FS.writeFile path body
  IO.println s!"{traces.length} traces → {path}"
