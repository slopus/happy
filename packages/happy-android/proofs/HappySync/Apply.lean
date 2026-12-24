import HappySync.MessageStream

/-!
# Laying one delta on a copy (`MessageDelta.applyTo`)

Two facts carry every proof about text: a delta whose words are already in the block changes
nothing (`applyDelta_replay`), and a delta that starts within the block and runs past its end
adds exactly what is missing (`applyDelta_grow`).
-/

namespace HappySync

theorem setText_self (M : Msg) (i : Nat) (B : Block) (hb : M.blocks[i]? = some B) :
    M.setText i B B.text = M := by
  obtain ⟨h, hB⟩ := List.getElem?_eq_some_iff.mp hb
  cases M with
  | mk id blocks =>
    simp only [Msg.setText, Msg.mk.injEq, true_and]
    have : ({ B with text := B.text } : Block) = blocks[i] := by rw [← hB]
    rw [this]
    exact List.set_getElem_self h

theorem applyDelta_some (M : Msg) (d : Delta) (B : Block)
    (hid : M.id = d.messageId) (hb : M.blocks[d.block]? = some B) (hk : B.kind ≠ .other) :
    applyDelta (some M) d =
      if B.text.length < d.offset then none
      else if B.text.length = d.offset then some (M.setText d.block B (B.text ++ d.append))
      else if d.append.length ≤ B.text.length - d.offset then
        (if (B.text.drop d.offset).take d.append.length = d.append then some M else none)
      else if d.append.take (B.text.length - d.offset) = B.text.drop d.offset then
        some (M.setText d.block B (B.text ++ d.append.drop (B.text.length - d.offset)))
      else none := by
  simp only [applyDelta, hid, ne_eq, not_true_eq_false, ite_false, hb, hk]

/-- A delta whose words the block already holds at its offset leaves the copy as it is. -/
theorem applyDelta_replay (M : Msg) (d : Delta) (B : Block) (P Y : Text)
    (hid : M.id = d.messageId) (hb : M.blocks[d.block]? = some B) (hk : B.kind ≠ .other)
    (ht : B.text = P ++ d.append ++ Y) (hP : P.length = d.offset) :
    applyDelta (some M) d = some M := by
  rw [applyDelta_some M d B hid hb hk]
  have hlen : B.text.length = P.length + d.append.length + Y.length := by
    rw [ht]; simp only [List.length_append]
  have hdrop : B.text.drop d.offset = d.append ++ Y := by
    rw [ht, ← hP, List.append_assoc, List.drop_left' rfl]
  rw [ite_eq_right (by omega)]
  by_cases he : B.text.length = d.offset
  · have ha : d.append = [] := List.eq_nil_of_length_eq_zero (by omega)
    rw [ite_eq_left he, ha, List.append_nil, setText_self M d.block B hb]
  · rw [ite_eq_right he, ite_eq_left (by omega), hdrop, List.take_left' rfl, ite_eq_left rfl]

/-- A delta that starts within the block, its first words already there, appends the rest. -/
theorem applyDelta_grow (M : Msg) (d : Delta) (B : Block) (P R Z : Text)
    (hid : M.id = d.messageId) (hb : M.blocks[d.block]? = some B) (hk : B.kind ≠ .other)
    (ht : B.text = P ++ R) (hP : P.length = d.offset) (ha : d.append = R ++ Z) :
    applyDelta (some M) d = some (M.setText d.block B (P ++ d.append)) := by
  rw [applyDelta_some M d B hid hb hk]
  have hlen : B.text.length = P.length + R.length := by rw [ht]; simp only [List.length_append]
  have halen : d.append.length = R.length + Z.length := by rw [ha]; simp only [List.length_append]
  have hdrop : B.text.drop d.offset = R := by rw [ht, ← hP, List.drop_left' rfl]
  rw [ite_eq_right (by omega)]
  by_cases he : B.text.length = d.offset
  · have hR : R = [] := List.eq_nil_of_length_eq_zero (by omega)
    rw [ite_eq_left he, ht, hR, List.append_nil]
  · rw [ite_eq_right he]
    by_cases hle : d.append.length ≤ B.text.length - d.offset
    · have hZ : Z = [] := List.eq_nil_of_length_eq_zero (by omega)
      have hA : d.append = R := by rw [ha, hZ, List.append_nil]
      rw [ite_eq_left hle, hdrop, hA, List.take_length, ite_eq_left rfl, ← ht, setText_self M d.block B hb]
    · have hov : B.text.length - d.offset = R.length := by omega
      rw [ite_eq_right hle, hdrop, hov, ha, List.take_left' rfl, ite_eq_left rfl, List.drop_left' rfl, ht,
        List.append_assoc]

end HappySync
