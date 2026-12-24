import HappySync.Apply
import HappySync.Server

/-!
# The computer's copies, and its deltas laid on them

`copy_grow`: a genuine delta laid on a copy it continues gives the copy after it.
`copy_replay`, `final_replay`: laid on a copy that already holds it, it changes nothing.
-/

namespace HappySync
namespace Server

variable (S : Server)

theorem window_split {j k m : Nat} (hjk : j ≤ k) (hkm : k ≤ m) :
    (S.deltas.drop j).take (m - j) = (S.deltas.drop j).take (k - j) ++ (S.deltas.drop k).take (m - k) := by
  have h : m - j = (k - j) + (m - k) := by omega
  rw [h, List.take_add, List.drop_drop]
  have h2 : j + (k - j) = k := by omega
  rw [h2]

theorem apps_split {j k m : Nat} (b : Nat) (hjk : j ≤ k) (hkm : k ≤ m) :
    S.apps j m b = S.apps j k b ++ S.apps k m b := by
  unfold apps
  rw [S.window_split hjk hkm, List.filter_append, List.flatMap_append]

theorem mem_window_of_later {j k m : Nat} {x : Nat × Text} (hjk : j ≤ k) (hkm : k ≤ m)
    (hx : x ∈ (S.deltas.drop k).take (m - k)) : x ∈ (S.deltas.drop j).take (m - j) := by
  rw [S.window_split hjk hkm]
  exact List.mem_append_right _ hx

theorem apps_other {j k b b' : Nat} (hall : ∀ x ∈ (S.deltas.drop j).take (k - j), x.1 = b)
    (hne : b' ≠ b) : S.apps j k b' = [] := by
  unfold apps
  have : List.filter (fun x : Nat × Text => x.1 == b') ((S.deltas.drop j).take (k - j)) = [] := by
    rw [List.filter_eq_nil_iff]
    intro a ha
    rw [hall a ha]
    simp only [beq_iff_eq]
    exact fun h => hne h.symm
  rw [this]
  rfl

theorem copy_get (k i : Nat) :
    (S.copy k).blocks[i]? = (S.start.blocks[i]?).map (fun blk => { blk with text := blk.text ++ S.apps 0 k i }) := by
  simp only [copy, List.getElem?_mapIdx]

theorem apps_zero (k b : Nat) : S.apps k k b = [] := by
  simp [apps]

theorem copy_zero : S.copy 0 = S.start := by
  have hb : (S.copy 0).blocks = S.start.blocks := by
    apply List.ext_getElem?
    intro i
    rw [copy_get, apps_zero]
    cases S.start.blocks[i]? <;> simp
  cases hs : S.start with
  | mk id blocks =>
    have hid : (S.copy 0).id = id := by simp [copy, hs]
    rw [hs] at hb
    cases hc : S.copy 0 with
    | mk id' blocks' =>
      rw [hc] at hb hid
      simp only at hb hid
      rw [hb, hid]

/-- A genuine delta laid on a copy it continues (it starts at or before the copy's next delta and
ends after the copy) gives exactly the copy after its last delta. -/
theorem copy_grow {d : Delta} {f l b k : Nat} (hg : S.GenuineAt d f l b) (hk1 : f - 1 ≤ k) (hk2 : k < l) :
    applyDelta (some (S.copy k)) d = some (S.copy l) := by
  obtain ⟨blk, hblk, hkind, hoff⟩ := hg.offset
  have hb : (S.copy k).blocks[d.block]? = some { blk with text := blk.text ++ S.apps 0 k b } := by
    rw [hg.blockIs, copy_get, hblk]; rfl
  have hid : (S.copy k).id = d.messageId := by rw [hg.messageId]; rfl
  have hR : blk.text ++ S.apps 0 k b = (blk.text ++ S.apps 0 (f - 1) b) ++ S.apps (f - 1) k b := by
    rw [S.apps_split b (Nat.zero_le _) hk1, List.append_assoc]
  have hA : d.append = S.apps (f - 1) k b ++ S.apps k l b := by
    rw [hg.append, S.apps_split b hk1 (Nat.le_of_lt hk2)]
  rw [applyDelta_grow (S.copy k) d _ (blk.text ++ S.apps 0 (f - 1) b) (S.apps (f - 1) k b) (S.apps k l b)
    hid hb hkind hR hoff.symm hA]
  congr 1
  have hlt : b < S.start.blocks.length := by
    obtain ⟨h, _⟩ := List.getElem?_eq_some_iff.mp hblk; exact h
  have hfull : blk.text ++ S.apps 0 (f - 1) b ++ d.append = blk.text ++ S.apps 0 l b := by
    rw [hg.append, List.append_assoc, ← S.apps_split b (Nat.zero_le _) (by omega)]
  cases hc : S.copy k with
  | mk id blocks =>
    have hbl : blocks = (S.copy k).blocks := by rw [hc]
    have hid' : id = S.start.id := by
      have : (S.copy k).id = S.start.id := rfl
      rw [hc] at this; exact this
    simp only [Msg.setText]
    unfold copy
    simp only [Msg.mk.injEq, hid', true_and]
    apply List.ext_getElem?
    intro i
    rw [List.getElem?_set, List.getElem?_mapIdx]
    have hlen : blocks.length = S.start.blocks.length := by
      rw [hbl]; simp [copy]
    by_cases hi : b = i
    · subst hi
      rw [hg.blockIs, ite_eq_left rfl, ite_eq_left (by omega), hblk, hfull]
      rfl
    · rw [hg.blockIs, ite_eq_right hi, hbl, copy_get]
      have hz : S.apps k l i = [] :=
        S.apps_other (fun x hx => hg.sameBlock x (S.mem_window_of_later hk1 (Nat.le_of_lt hk2) hx))
          (fun h => hi h.symm)
      rw [S.apps_split i (Nat.zero_le k) (Nat.le_of_lt hk2), hz, List.append_nil]

/-- A genuine delta laid on a copy that already holds its last delta changes nothing. -/
theorem copy_replay {d : Delta} {f l b k : Nat} (hg : S.GenuineAt d f l b) (hk : l ≤ k) :
    applyDelta (some (S.copy k)) d = some (S.copy k) := by
  obtain ⟨blk, hblk, hkind, hoff⟩ := hg.offset
  have hb : (S.copy k).blocks[d.block]? = some { blk with text := blk.text ++ S.apps 0 k b } := by
    rw [hg.blockIs, copy_get, hblk]; rfl
  have hid : (S.copy k).id = d.messageId := by rw [hg.messageId]; rfl
  have hf : f - 1 ≤ l := by have := hg.first_le; omega
  have ht : blk.text ++ S.apps 0 k b = (blk.text ++ S.apps 0 (f - 1) b) ++ d.append ++ S.apps l k b := by
    rw [hg.append, S.apps_split b (Nat.zero_le _) (Nat.le_trans hf hk), S.apps_split b hf hk]
    simp only [List.append_assoc]
  exact applyDelta_replay (S.copy k) d _ _ _ hid hb hkind ht hoff.symm

/-- The final copy holds every streamed word, so no genuine delta changes it. -/
theorem final_replay (hF : S.FinalHolds) {d : Delta} {f l b : Nat} (hg : S.GenuineAt d f l b) :
    applyDelta (some S.final) d = some S.final := by
  obtain ⟨blk, hblk, hkind, hoff⟩ := hg.offset
  obtain ⟨hfid, hfin⟩ := hF
  obtain ⟨fin, rest, hfb, hfk, hft⟩ := hfin b blk hblk
  have hb : S.final.blocks[d.block]? = some fin := by rw [hg.blockIs]; exact hfb
  have hid : S.final.id = d.messageId := by rw [hg.messageId, hfid]
  have hf : f - 1 ≤ l := by have := hg.first_le; omega
  have hl := hg.last_le
  have ht : fin.text = (blk.text ++ S.apps 0 (f - 1) b) ++ d.append ++ (S.apps l S.n b ++ rest) := by
    rw [hft, hg.append, S.apps_split b (Nat.zero_le _) (Nat.le_trans hf hl), S.apps_split b hf hl]
    simp only [List.append_assoc]
  exact applyDelta_replay S.final d fin _ _ hid hb (by rw [hfk]; exact hkind) ht hoff.symm

end Server
end HappySync
