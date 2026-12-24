import HappySync.Copies

/-!
# What the phone shows is always something the computer held

`Inv` holds of every state the reducer reaches on genuine events: a copy numbered `a` is the
computer's copy after `a` deltas or a later one, every held delta is genuine, and the copy is
dirty exactly while deltas wait. `shown_was_held` is property (b).
-/

namespace HappySync
namespace Server

variable (S : Server)

/-- The computer's copy after `k` deltas, or, at `n`, its final copy. -/
def AtLevel (m : Msg) (k : Nat) : Prop := (k ≤ S.n ∧ m = S.copy k) ∨ (k = S.n ∧ m = S.final)

/-- The copy a whole copy naming `seq` brings: at that level, or, with none, the current one. -/
def CopyAt (m : Msg) : Option Nat → Prop
  | none => S.AtLevel m S.n
  | some a => S.AtLevel m a

def LiveInv (s : Live) : Prop :=
  (∀ d ∈ s.buffered, S.Genuine d) ∧ (s.dirtySince = none ↔ s.buffered = []) ∧
  match s.applied with
  | none => s.message = none ∨ ∃ m, s.message = some m ∧ S.AtLevel m S.n
  | some a => ∃ k m, a ≤ k ∧ S.AtLevel m k ∧ s.message = some m

def Inv : Stream → Prop
  | .live s => S.LiveInv s
  | .settled m _ => m = none ∨ ∃ M, m = some M ∧ S.Held M
  | .deleted => True

def InvOpt : Option Stream → Prop
  | none => True
  | some st => S.Inv st

theorem AtLevel.le_n {S : Server} {m : Msg} {k : Nat} (h : S.AtLevel m k) : k ≤ S.n := by
  rcases h with ⟨h, _⟩ | ⟨h, _⟩ <;> omega

theorem AtLevel.held {S : Server} {m : Msg} {k : Nat} (h : S.AtLevel m k) : S.Held m := by
  rcases h with ⟨hk, hm⟩ | ⟨_, hm⟩
  · exact Or.inl ⟨k, hk, hm⟩
  · exact Or.inr hm

/-- A genuine delta laid on a copy at level `k` it continues gives a copy at a level at least
its last delta's, and never below `k`. -/
theorem applyDelta_level (hF : S.FinalHolds) {m : Msg} {k : Nat} (hm : S.AtLevel m k) {d : Delta}
    {f l b : Nat} (hg : S.GenuineAt d f l b) (hf : f - 1 ≤ k) :
    ∃ m' k', applyDelta (some m) d = some m' ∧ S.AtLevel m' k' ∧ l ≤ k' ∧ k ≤ k' := by
  rcases hm with ⟨hk, rfl⟩ | ⟨hk, rfl⟩
  · by_cases hkl : k < l
    · exact ⟨S.copy l, l, S.copy_grow hg hf hkl, Or.inl ⟨hg.last_le, rfl⟩, Nat.le_refl _, Nat.le_of_lt hkl⟩
    · exact ⟨S.copy k, k, S.copy_replay hg (by omega), Or.inl ⟨hk, rfl⟩, by omega, Nat.le_refl _⟩
  · exact ⟨S.final, S.n, S.final_replay hF hg, Or.inr ⟨rfl, rfl⟩, hg.last_le, by omega⟩

theorem mem_keepLast {α : Type} {k : Nat} {l : List α} {x : α} (h : x ∈ keepLast k l) : x ∈ l := by
  unfold keepLast at h
  exact List.mem_of_mem_drop h

theorem keepLast_ne_nil {α : Type} {k : Nat} {l : List α} (hk : 0 < k) (hl : l ≠ []) : keepLast k l ≠ [] := by
  intro h
  unfold keepLast at h
  have h' := List.drop_eq_nil_iff.mp h
  have : 0 < l.length := List.length_pos_iff.mpr hl
  omega

theorem withGap_buffered (s : Live) (d : Delta) (now : Nat) :
    (withGap s d now).buffered = keepLast bufferLimit (s.buffered ++ [d]) := rfl

theorem withGap_inv {s : Live} {d : Delta} (now : Nat) (hs : S.LiveInv s) (hd : S.Genuine d) :
    S.LiveInv (withGap s d now) := by
  obtain ⟨hbuf, _, hlev⟩ := hs
  refine ⟨?_, ?_, ?_⟩
  · intro x hx
    rw [withGap_buffered] at hx
    rcases List.mem_append.mp (mem_keepLast hx) with h | h
    · exact hbuf x h
    · rw [List.mem_singleton.mp h]; exact hd
  · have hne : (withGap s d now).buffered ≠ [] := by
      rw [withGap_buffered]; exact keepLast_ne_nil (by decide) (by simp)
    have hds : (withGap s d now).dirtySince ≠ none := by simp [withGap]
    exact ⟨fun h => absurd h hds, fun h => absurd h hne⟩
  · exact hlev

theorem clean_inv {m : Msg} {seq : Option Nat}
    (h : S.CopyAt m seq) :
    S.LiveInv (clean (some m) seq) := by
  refine ⟨fun _ h => by simp [clean] at h, by simp [clean], ?_⟩
  cases seq with
  | none => exact Or.inr ⟨m, rfl, h⟩
  | some a => exact ⟨a, m, Nat.le_refl _, h, rfl⟩

theorem fold_inv (fuel now : Nat)
    (ih : ∀ r d, S.LiveInv r → S.Genuine d → S.LiveInv (withDelta fuel r d now)) :
    ∀ (L : List Delta) (r : Live), (∀ d ∈ L, S.Genuine d) → S.LiveInv r →
      S.LiveInv (L.foldl (fun r h => withDelta fuel r h now) r)
  | [], r, _, hr => hr
  | d :: L, r, hL, hr => by
    rw [List.foldl_cons]
    exact fold_inv fuel now ih L _ (fun x hx => hL x (List.mem_cons_of_mem _ hx))
      (ih r d hr (hL d List.mem_cons_self))

theorem withDelta_inv (hF : S.FinalHolds) :
    ∀ (fuel : Nat) (s : Live) (d : Delta) (now : Nat), S.LiveInv s → S.Genuine d →
      S.LiveInv (withDelta fuel s d now)
  | 0, s, d, now, hs, hd => S.withGap_inv now hs hd
  | fuel + 1, s, d, now, hs, hd => by
    obtain ⟨f, l, b, hg⟩ := hd
    have hd : S.Genuine d := ⟨f, l, b, hg⟩
    -- Laying it on: a gap, or a clean copy at a level past `l` and every held delta again.
    have go : ∀ k, (∀ m, s.message = some m → ∃ k', k' ≥ k ∧ S.AtLevel m k') → f - 1 ≤ k →
        S.LiveInv (match applyDelta s.message d with
          | none => withGap s d now
          | some m => s.buffered.foldl (fun r h => withDelta fuel r h now) (clean (some m) (some l))) := by
      intro k hlev hfk
      cases hmsg : s.message with
      | none => exact S.withGap_inv now hs hd
      | some m =>
        obtain ⟨k', hk', hm⟩ := hlev m hmsg
        obtain ⟨m', k'', happ, hm', hl, _⟩ := S.applyDelta_level hF hm hg (by omega)
        simp only [happ]
        apply S.fold_inv fuel now (fun r d hr hd => withDelta_inv hF fuel r d now hr hd) _ _ hs.1
        exact ⟨fun _ h => by simp [clean] at h, by simp [clean], ⟨k'', m', hl, hm', rfl⟩⟩
    have hlev := hs.2.2
    simp only [withDelta]
    rw [hg.seq]
    cases ha : s.applied with
    | none =>
      rw [ha] at hlev
      simp only
      apply go S.n _ (by have := hg.first_le; have := hg.last_le; omega)
      intro m hm
      rcases hlev with h | ⟨m', h, hm'⟩
      · rw [h] at hm; exact nomatch hm
      · rw [h] at hm; cases hm; exact ⟨S.n, Nat.le_refl _, hm'⟩
    | some a =>
      rw [ha] at hlev
      obtain ⟨k, m0, hak, hm0, hmsg⟩ := hlev
      simp only
      by_cases hdup : l ≤ a
      · rw [ite_eq_left hdup]; exact hs
      · rw [ite_eq_right hdup]
        by_cases hgap : d.firstSeq.getD l > a + 1
        · rw [ite_eq_left hgap]; exact S.withGap_inv now hs hd
        · rw [ite_eq_right hgap]
          rw [hg.firstSeq] at hgap
          apply go k _ (by omega)
          intro m hm
          rw [hmsg] at hm; cases hm
          exact ⟨k, Nat.le_refl _, hm0⟩

theorem withWholeCopy_inv (hF : S.FinalHolds) {s : Live} {m : Msg} {seq : Option Nat} (now : Nat)
    (hs : S.LiveInv s) (h : S.CopyAt m seq) :
    S.LiveInv (withWholeCopy s m seq now) :=
  S.fold_inv _ now (fun r d hr hd => S.withDelta_inv hF _ r d now hr hd) _ _ hs.1 (S.clean_inv h)

theorem unknown_inv : S.LiveInv unknown := ⟨fun _ h => by simp [unknown] at h, by simp [unknown], Or.inl rfl⟩

theorem settle_inv {s : Live} (hs : S.LiveInv s) : S.Inv (.settled s.message s.dirtySince.isSome) := by
  have hlev := hs.2.2
  show s.message = none ∨ _
  cases ha : s.applied with
  | none =>
    rw [ha] at hlev
    rcases hlev with h | ⟨m, h, hm⟩
    · exact Or.inl h
    · exact Or.inr ⟨m, h, hm.held⟩
  | some a =>
    rw [ha] at hlev
    obtain ⟨k, m, _, hm, h⟩ := hlev
    exact Or.inr ⟨m, h, hm.held⟩

/-- The copy a genuine whole copy brings, at the level its `seq` names. -/
theorem updated_level {m : Msg} {seq : Option Nat} (he : S.GenuineEvent (.updated m seq)) :
    S.CopyAt m seq := by
  cases seq with
  | none =>
    rcases (he : S.Current m) with h | h
    · exact Or.inl ⟨Nat.le_refl _, h⟩
    · exact Or.inr ⟨rfl, h⟩
  | some a =>
    rcases (he : (a ≤ S.n ∧ m = S.copy a) ∨ (a = S.n ∧ m = S.final)) with h | h
    · exact Or.inl h
    · exact Or.inr h

theorem updated_held {m : Msg} {seq : Option Nat} (he : S.GenuineEvent (.updated m seq)) : S.Held m := by
  have h := S.updated_level he
  cases seq with
  | none => exact AtLevel.held h
  | some a => exact AtLevel.held h

theorem ite_inv {c : Bool} {A B : Stream} (ha : S.Inv A) (hb : S.Inv B) :
    S.Inv (if c = true then A else B) := by
  cases c
  · exact hb
  · exact ha

theorem reduce_live_inv (hF : S.FinalHolds) {s : Live} {e : Event} (now : Nat)
    (hs : S.LiveInv s) (he : S.GenuineEvent e) (hnc : ∀ m, e ≠ .created m) :
    S.Inv (reduce (some (.live s)) e now) := by
  cases e with
  | created m => exact absurd rfl (hnc m)
  | deleted => exact trivial
  | runFinished => exact S.settle_inv hs
  | updated m seq => exact S.withWholeCopy_inv hF now hs (S.updated_level he)
  | part m q =>
    simp only [reduce, Option.getD]
    exact S.ite_inv (S.withWholeCopy_inv (seq := some q) hF now hs (Or.inl he)) hs
  | delta d => exact S.withDelta_inv hF _ s d now hs he

/-- Every genuine event keeps `Inv`. -/
theorem reduce_inv (hF : S.FinalHolds) {st : Option Stream} {e : Event} (now : Nat)
    (hst : S.InvOpt st) (he : S.GenuineEvent e) : S.Inv (reduce st e now) := by
  have hstart : S.Inv (.live (clean (some S.start) (some 0))) :=
    S.clean_inv (Or.inl ⟨Nat.zero_le _, by rw [copy_zero]⟩)
  cases e with
  | created m =>
    have hm : m = S.start := he
    subst hm
    cases st with
    | none => exact hstart
    | some st0 =>
      cases st0 with
      | live s => exact hst
      | settled m dd => exact hst
      | deleted => exact hstart
  | _ =>
    cases st with
    | none => exact S.reduce_live_inv hF now S.unknown_inv he (fun _ h => nomatch h)
    | some st0 =>
      cases st0 with
      | live s => exact S.reduce_live_inv hF now hst he (fun _ h => nomatch h)
      | settled m dd =>
        first
        | exact hst
        | exact trivial
        | exact Or.inr ⟨_, rfl, S.updated_held he⟩
      | deleted => exact trivial

def AllGenuine (es : List (Event × Nat)) : Prop := ∀ p ∈ es, S.GenuineEvent p.1

theorem run_inv (hF : S.FinalHolds) :
    ∀ (st : Option Stream) (es : List (Event × Nat)), S.InvOpt st → S.AllGenuine es → S.InvOpt (run st es)
  | _, [], hst, _ => hst
  | _, (e, now) :: rest, hst, hes =>
    run_inv hF _ rest (S.reduce_inv hF now hst (hes (e, now) List.mem_cons_self))
      (fun p hp => hes p (List.mem_cons_of_mem _ hp))

theorem inv_message_held {st : Stream} (h : S.Inv st) {m : Msg} (hm : st.message = some m) : S.Held m := by
  cases st with
  | live s =>
    obtain ⟨_, _, hlev⟩ := h
    simp only [Stream.message] at hm
    cases ha : s.applied with
    | none =>
      rw [ha] at hlev
      rcases hlev with h | ⟨m', h, hm'⟩
      · rw [h] at hm; exact nomatch hm
      · rw [h] at hm; cases hm; exact hm'.held
    | some a =>
      rw [ha] at hlev
      obtain ⟨k, m', _, hm', h⟩ := hlev
      rw [h] at hm; cases hm; exact hm'.held
  | settled m' _ =>
    simp only [Stream.message] at hm
    rcases h with h | ⟨M, h, hM⟩
    · rw [h] at hm; exact nomatch hm
    · rw [h] at hm; cases hm; exact hM
  | deleted => exact nomatch hm

/-- **(b) No corrupted text.** Whatever genuine events reach the phone, in any order, with any of
them lost or repeated, every message it shows is one the computer held: its copy after some
number of deltas, or its final copy. Never words spliced around a lost delta. -/
theorem shown_was_held (hF : S.FinalHolds) (es : List (Event × Nat)) (hes : S.AllGenuine es)
    {st : Stream} (hrun : run none es = some st) {m : Msg} (hm : st.message = some m) : S.Held m := by
  have h := S.run_inv hF none es trivial hes
  rw [hrun] at h
  exact S.inv_message_held h hm

end Server
end HappySync
