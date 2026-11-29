import HappySync.MessageStream

/-!
# The message the computer streams, and what a phone may receive of it

A `Server` is one message's life on the computer: the copy `message.created` announced, the deltas
it streamed in order (delta `i + 1` is `deltas[i]`: a block and the text appended to it), and its
final copy. `copy S k` is the message after its first `k` deltas.

What reaches the phone is any list of `Genuine` events, in any order, with any of them dropped or
repeated: the creation, any delta or merged run of consecutive deltas of one block, any partial
`copy S s` with its `seq`, any streamed `message.updated`, the final copy, the end of the run, the
deletion, and a history read of the message as the computer holds it now.
-/

namespace HappySync

structure Server where
  start : Msg
  deltas : List (Nat × Text)
  final : Msg

namespace Server

variable (S : Server)

def n : Nat := S.deltas.length

/-- What deltas `j + 1 .. k` appended to block `b`. -/
def apps (j k b : Nat) : Text :=
  (((S.deltas.drop j).take (k - j)).filter (fun x => x.1 == b)).flatMap (·.2)

/-- The message after its first `k` deltas. -/
def copy (k : Nat) : Msg :=
  { id := S.start.id, blocks := S.start.blocks.mapIdx (fun i blk => { blk with text := blk.text ++ S.apps 0 k i }) }

/-- Every delta grows a block the message has, of a kind that streams. -/
def WF : Prop := ∀ x ∈ S.deltas, ∃ blk, S.start.blocks[x.1]? = some blk ∧ blk.kind ≠ .other

/-- The message as the computer holds it now: its final copy, or its copy after every delta. -/
def Current (m : Msg) : Prop := m = S.copy S.n ∨ m = S.final

/-- Something the computer held: a copy after some deltas, or the final one. -/
def Held (m : Msg) : Prop := (∃ k, k ≤ S.n ∧ m = S.copy k) ∨ m = S.final

/-- Delta `d` carries deltas `first..last`, all of block `block`, as the computer sent them. -/
structure GenuineAt (d : Delta) (first last block : Nat) : Prop where
  first_pos : 1 ≤ first
  first_le : first ≤ last
  last_le : last ≤ S.n
  seq : d.seq = some last
  firstSeq : d.firstSeq.getD last = first
  messageId : d.messageId = S.start.id
  blockIs : d.block = block
  sameBlock : ∀ x ∈ (S.deltas.drop (first - 1)).take (last - (first - 1)), x.1 = block
  offset : ∃ blk, S.start.blocks[block]? = some blk ∧ blk.kind ≠ .other ∧ d.offset = (blk.text ++ S.apps 0 (first - 1) block).length
  append : d.append = S.apps (first - 1) last block

/-- A delta, or a merged run of consecutive deltas of one block, as the computer sent it. -/
def Genuine (d : Delta) : Prop := ∃ first last block, S.GenuineAt d first last block

/-- An event the computer could have sent about the message, or a history read of it now. -/
def GenuineEvent : Event → Prop
  | .created m => m = S.start
  | .updated m (some s) => (s ≤ S.n ∧ m = S.copy s) ∨ (s = S.n ∧ m = S.final)
  | .updated m none => S.Current m
  | .part m s => s ≤ S.n ∧ m = S.copy s
  | .delta d => S.Genuine d
  | .deleted => True
  | .runFinished => True

/-- The final copy holds every streamed word: each block of `copy S n` is a prefix of its own. -/
def FinalHolds : Prop :=
  S.final.id = S.start.id ∧ ∀ b blk, S.start.blocks[b]? = some blk → ∃ fin rest, S.final.blocks[b]? = some fin ∧
    fin.kind = blk.kind ∧ fin.text = blk.text ++ S.apps 0 S.n b ++ rest

end Server

end HappySync
