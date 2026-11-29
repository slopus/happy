/-!
# One message against its stream (`conversation/MessageStream.kt`)

The model of `MessageStream.reduce` and `MessageStream.rereadDue`, which port
happy-agent-client's `reduceMessageStream` and `messageStreamRereadDue`. Same states, same
events, same branches, in the same order. Text is a list of UTF-16 units (`Char` here; the
vectors use ASCII, where a `Char` is one unit).
-/

namespace HappySync

abbrev Text := List Char

/-- A content block's kind: text and reasoning stream; nothing else does. -/
inductive Kind
  | text
  | reasoning
  | other
  deriving DecidableEq, Repr

structure Block where
  kind : Kind
  text : Text
  deriving DecidableEq, Repr

/-- A message: its ID and its content blocks. -/
structure Msg where
  id : Nat
  blocks : List Block
  deriving DecidableEq, Repr

/-- `MessageDelta`: `append` onto block `block` of `messageId` at `offset`, numbered `firstSeq..seq`. -/
structure Delta where
  messageId : Nat
  block : Nat
  offset : Nat
  append : Text
  seq : Option Nat
  firstSeq : Option Nat
  deriving DecidableEq, Repr

/-- Block `i`'s text replaced by `t`. -/
def Msg.setText (m : Msg) (i : Nat) (b : Block) (t : Text) : Msg :=
  { m with blocks := m.blocks.set i { b with text := t } }

/-- `MessageDelta.applyTo` (happy-agent-client's `applyMessageDelta`); `none` is "reconcile". -/
def applyDelta (m : Option Msg) (d : Delta) : Option Msg :=
  match m with
  | none => none
  | some m =>
    if m.id ≠ d.messageId then none else
    match m.blocks[d.block]? with
    | none => none
    | some b =>
      if b.kind = .other then none else
      let t := b.text
      if t.length < d.offset then none
      else if t.length = d.offset then some (m.setText d.block b (t ++ d.append))
      else
        let overlap := t.length - d.offset
        if d.append.length ≤ overlap then
          (if (t.drop d.offset).take d.append.length = d.append then some m else none)
        else if d.append.take overlap = t.drop d.offset then
          some (m.setText d.block b (t ++ d.append.drop overlap))
        else none

/-- `MessageStream.Live`'s fields. -/
structure Live where
  message : Option Msg
  applied : Option Nat
  dirtySince : Option Nat
  buffered : List Delta
  deriving DecidableEq, Repr

inductive Stream
  | live (s : Live)
  | settled (message : Option Msg) (dirty : Bool)
  | deleted
  deriving DecidableEq, Repr

/-- `MessageStream.Event`; `part` is `Partial` (`partial` is a Lean keyword). -/
inductive Event
  | created (m : Msg)
  | updated (m : Msg) (seq : Option Nat)
  | part (m : Msg) (seq : Nat)
  | delta (d : Delta)
  | deleted
  | runFinished
  deriving DecidableEq, Repr

def bufferLimit : Nat := 512

/-- The last `k` of `l` (Kotlin's `takeLast`, JavaScript's `slice(-k)`). Irreducible, so that
unification never unfolds `512` into a numeral subtraction. -/
@[irreducible] def keepLast {α : Type} (k : Nat) (l : List α) : List α := l.drop (l.length - k)

def unknown : Live := ⟨none, none, none, []⟩

def clean (m : Option Msg) (applied : Option Nat) : Live := ⟨m, applied, none, []⟩

/-- `withGap`: the text stays, the delta waits, the copy is dirty from `now` if it wasn't. -/
def withGap (s : Live) (d : Delta) (now : Nat) : Live :=
  { s with
    buffered := keepLast bufferLimit (s.buffered ++ [d])
    dirtySince := some (s.dirtySince.getD now) }

/-- `withDelta`. `fuel` bounds the nesting of releases; the vectors give it the buffer's length
and one (enough: each release runs on a stream holding fewer deltas than the one it came from).
The proofs hold for every `fuel`: out of fuel the delta is held, as a gap is. -/
def withDelta : Nat → Live → Delta → Nat → Live
  | 0, s, d, now => withGap s d now
  | fuel + 1, s, d, now =>
    let go : Unit → Live := fun _ =>
      match applyDelta s.message d with
      | none => withGap s d now
      | some m => s.buffered.foldl (fun r h => withDelta fuel r h now) (clean (some m) d.seq)
    match s.applied, d.seq with
    | some a, some l =>
      if l ≤ a then s
      else if d.firstSeq.getD l > a + 1 then withGap s d now
      else go ()
    | _, _ => go ()

def fuelFor (s : Live) : Nat := s.buffered.length + 1

/-- `withWholeCopy`: the copy replaced, clean, and every held delta run again after it. -/
def withWholeCopy (s : Live) (m : Msg) (seq : Option Nat) (now : Nat) : Live :=
  s.buffered.foldl (fun r h => withDelta (fuelFor s) r h now) (clean (some m) seq)

def step (s : Live) (d : Delta) (now : Nat) : Live := withDelta (fuelFor s) s d now

/-- `MessageStream.reduce`. -/
def reduce (st : Option Stream) (e : Event) (now : Nat) : Stream :=
  let current := st.getD (.live unknown)
  match e with
  | .created m =>
    match st with
    | some .deleted | none => .live (clean (some m) (some 0))
    | some s => s
  | .deleted => .deleted
  | .runFinished =>
    match current with
    | .live s => .settled s.message s.dirtySince.isSome
    | s => s
  | .updated m seq =>
    match current with
    | .deleted => .deleted
    | .settled _ _ => .settled (some m) false
    | .live s => .live (withWholeCopy s m seq now)
  | .part m seq =>
    match current with
    | .live s =>
      let accepted := match s.applied with
        | none => true
        | some a => decide (seq > a) || (s.dirtySince.isSome && decide (seq ≥ a))
      if accepted then .live (withWholeCopy s m (some seq) now) else .live s
    | s => s
  | .delta d =>
    match current with
    | .live s => .live (step s d now)
    | s => s

/-- `MessageStream.rereadDue`. -/
def rereadDue (st : Option Stream) (now grace : Nat) : Bool :=
  match st with
  | some (.settled _ dirty) => dirty
  | some (.live s) => match s.dirtySince with
    | some since => decide (now ≥ since + grace)
    | none => false
  | _ => false

def Stream.message : Stream → Option Msg
  | .live s => s.message
  | .settled m _ => m
  | .deleted => none

/-- A trace from nothing: each event with the time it came. -/
def run (st : Option Stream) : List (Event × Nat) → Option Stream
  | [] => st
  | (e, now) :: rest => run (some (reduce st e now)) rest

end HappySync
