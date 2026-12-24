import HappySync.Properties

/-!
# Why numbers, not offsets, and the one place offsets still decide

The computer thinks, then answers: block 0 (reasoning) gets "Thinking" and " more", then block 1
(text) gets "Answer". The phone loses the second delta. The answer's delta starts its own block
at offset 0, which fits any copy, so its offset alone cannot show that anything was lost.

- `offset_alone_splices`: laid by offset alone, it shows "Thinking" + "Answer", which the computer
  never held (the Android code before this model did exactly that).
- `seq_holds_the_gap`: numbered, the phone keeps the copy it had, holds the delta and is dirty.
- `seqless_copy_splices`: the protocol's own limit. A copy with no `seq` (a history read while
  the message streams) takes deltas by offset alone, so a delta lost right after it splices the
  same way until the next whole copy. `shown_was_held` therefore allows copies without `seq` only
  of what the computer holds now.
-/

namespace HappySync.Examples

open HappySync

def thinking : Server where
  start := ⟨1, [⟨.reasoning, []⟩, ⟨.text, []⟩]⟩
  deltas := [(0, "Thinking".toList), (0, " more".toList), (1, "Answer".toList)]
  final := ⟨1, [⟨.reasoning, "Thinking more".toList⟩, ⟨.text, "Answer".toList⟩]⟩

/-- The answer's delta, `seq` 3. -/
def answer : Delta := ⟨1, 1, 0, "Answer".toList, some 3, none⟩

def spliced : Msg := ⟨1, [⟨.reasoning, "Thinking".toList⟩, ⟨.text, "Answer".toList⟩]⟩

theorem answer_genuine : thinking.Genuine answer := by
  refine ⟨3, 3, 1, ⟨by decide, by decide, by decide, rfl, rfl, rfl, rfl, ?_, ?_, by decide⟩⟩
  · intro x hx
    have : x = (1, "Answer".toList) := by simpa [thinking] using hx
    rw [this]
  · exact ⟨⟨.text, []⟩, rfl, by decide, by decide⟩

theorem spliced_never_held : ¬ thinking.Held spliced := by
  rintro (⟨k, hk, h⟩ | h)
  · have : k = 0 ∨ k = 1 ∨ k = 2 ∨ k = 3 := by
      have : thinking.n = 3 := rfl
      omega
    rcases this with rfl | rfl | rfl | rfl <;> revert h <;> decide
  · revert h; decide

theorem offset_alone_splices :
    applyDelta (some (thinking.copy 1)) answer = some spliced ∧ ¬ thinking.Held spliced :=
  ⟨by decide, spliced_never_held⟩

theorem keepLast_short {α : Type} {k : Nat} {l : List α} (h : l.length ≤ k) : keepLast k l = l := by
  unfold keepLast
  rw [Nat.sub_eq_zero_of_le h, List.drop_zero]

theorem seq_holds_the_gap (now : Nat) :
    reduce (some (.live (clean (some (thinking.copy 1)) (some 1)))) (.delta answer) now =
      .live ⟨some (thinking.copy 1), some 1, some now, [answer]⟩ := by
  simp only [reduce, Option.getD, step, fuelFor, withDelta, clean, answer]
  rw [ite_eq_right (by decide), ite_eq_left (by decide)]
  simp only [withGap, List.nil_append, Option.getD]
  rw [keepLast_short (by decide)]

theorem seqless_copy_splices (now : Nat) :
    reduce (some (.live (clean (some (thinking.copy 1)) none))) (.delta answer) now =
      .live (clean (some spliced) (some 3)) ∧ ¬ thinking.Held spliced := by
  refine ⟨?_, spliced_never_held⟩
  have h : applyDelta (some (thinking.copy 1)) answer = some spliced := by decide
  simp only [reduce, Option.getD, step, fuelFor, withDelta, clean]
  rw [h]
  rfl

/-- A dirty copy is read from history once its grace has run out, and not before. -/
theorem reread_due_after_grace (now : Nat) :
    rereadDue (some (.live ⟨some (thinking.copy 1), some 1, some now, [answer]⟩)) (now + 6999) 7000 = false ∧
    rereadDue (some (.live ⟨some (thinking.copy 1), some 1, some now, [answer]⟩)) (now + 7000) 7000 = true := by
  simp [rereadDue]

end HappySync.Examples
