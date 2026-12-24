import HappySync.Invariant

/-!
# Deletion, finals, monotonicity, and convergence

- (d) `deleted_stays_deleted`: after `message.deleted` only a `message.created` brings it back.
- (e) `final_wins`: the final copy survives every delta, partial and end of run after it.
- (c) `applied_never_falls`: a delta or partial never lowers the `seq` the copy holds.
- (a) `final_converges` and `rereads_converge`: once the stream has sent the final copy, or a gap
  had the phone read history, the phone shows what the computer holds, and is clean.
-/

namespace HappySync

/-! ## (d) Deletion -/

def NotCreated (e : Event) : Prop := ∀ m, e ≠ .created m

theorem reduce_deleted {e : Event} (he : NotCreated e) (now : Nat) : reduce (some .deleted) e now = .deleted := by
  cases e with
  | created m => exact absurd rfl (he m)
  | _ => rfl

/-- **(d) Deletion.** After `message.deleted`, no delta, partial, update or end of run brings the
message back; only its own `message.created` does. -/
theorem deleted_stays_deleted :
    ∀ (es : List (Event × Nat)), (∀ p ∈ es, NotCreated p.1) → run (some .deleted) es = some .deleted
  | [], _ => rfl
  | (e, now) :: rest, h => by
    simp only [run]
    rw [reduce_deleted (h (e, now) List.mem_cons_self) now]
    exact deleted_stays_deleted rest (fun p hp => h p (List.mem_cons_of_mem _ hp))

theorem deleted_shows_nothing (es : List (Event × Nat)) (h : ∀ p ∈ es, NotCreated p.1) :
    ((run (some .deleted) es).map Stream.message).join = none := by
  rw [deleted_stays_deleted es h]; rfl

/-! ## (e) Finals -/

/-- What may follow the final copy: deltas and partials it already holds, and the end of the run. -/
def AfterFinal (n : Nat) : Event → Prop
  | .delta d => ∃ l, d.seq = some l ∧ l ≤ n
  | .part _ s => s ≤ n
  | .runFinished => True
  | _ => False

def ShowsFinal (F : Msg) (n : Nat) : Stream → Prop
  | .live s => s = clean (some F) (some n)
  | .settled m dirty => m = some F ∧ dirty = false
  | .deleted => False

theorem fold_dups (F : Msg) (n now : Nat) :
    ∀ (fuel : Nat) (L : List Delta), 0 < fuel → (∀ d ∈ L, ∃ l, d.seq = some l ∧ l ≤ n) →
      L.foldl (fun r h => withDelta fuel r h now) (clean (some F) (some n)) = clean (some F) (some n)
  | _, [], _, _ => rfl
  | fuel, d :: L, hf, hL => by
    obtain ⟨l, hl, hle⟩ := hL d List.mem_cons_self
    rw [List.foldl_cons]
    have : withDelta fuel (clean (some F) (some n)) d now = clean (some F) (some n) := by
      obtain ⟨fuel', rfl⟩ : ∃ f', fuel = f' + 1 := ⟨fuel - 1, by omega⟩
      simp only [withDelta, clean, hl, ite_eq_left hle]
    rw [this]
    exact fold_dups F n now fuel L hf (fun x hx => hL x (List.mem_cons_of_mem _ hx))

theorem showsFinal_step {F : Msg} {n : Nat} {st : Stream} {e : Event} (now : Nat)
    (hst : ShowsFinal F n st) (he : AfterFinal n e) : ShowsFinal F n (reduce (some st) e now) := by
  cases st with
  | live s =>
    cases (hst : s = clean (some F) (some n))
    cases e with
    | delta d =>
      obtain ⟨l, hl, hle⟩ := he
      show withDelta 1 (clean (some F) (some n)) d now = clean (some F) (some n)
      simp only [withDelta, clean, hl, ite_eq_left hle]
    | part m q =>
      have hq : ¬ q > n := by have : q ≤ n := he; omega
      simp only [reduce, Option.getD, clean, ShowsFinal, decide_eq_false hq, Bool.false_or,
        Option.isSome_none, Bool.false_and, Bool.false_eq_true, ite_false]
    | runFinished => exact ⟨rfl, rfl⟩
    | _ => exact absurd he id
  | settled m dirty =>
    cases e with
    | delta d => exact hst
    | part m q => exact hst
    | runFinished => exact hst
    | _ => exact absurd he id
  | deleted => exact absurd hst id

theorem showsFinal_run {F : Msg} {n : Nat} :
    ∀ (st : Stream) (es : List (Event × Nat)), ShowsFinal F n st → (∀ p ∈ es, AfterFinal n p.1) →
      ∃ st', run (some st) es = some st' ∧ ShowsFinal F n st'
  | _, [], h, _ => ⟨_, rfl, h⟩
  | _, (e, now) :: rest, h, hes =>
    showsFinal_run _ rest (showsFinal_step now h (hes (e, now) List.mem_cons_self))
      (fun p hp => hes p (List.mem_cons_of_mem _ hp))

theorem ShowsFinal.message {F : Msg} {n : Nat} {st : Stream} (h : ShowsFinal F n st) : st.message = some F := by
  cases st with
  | live s => cases (h : s = _); rfl
  | settled m _ => exact h.1
  | deleted => exact absurd h id

theorem ShowsFinal.clean {F : Msg} {n : Nat} {st : Stream} (h : ShowsFinal F n st) (now grace : Nat) :
    rereadDue (some st) now grace = false := by
  cases st with
  | live s => cases (h : s = _); rfl
  | settled m _ => exact h.2
  | deleted => exact absurd h id

namespace Server
variable (S : Server)

theorem buffered_seq_le {s : Live} (hs : S.LiveInv s) : ∀ d ∈ s.buffered, ∃ l, d.seq = some l ∧ l ≤ S.n := by
  intro d hd
  obtain ⟨f, l, b, hg⟩ := hs.1 d hd
  exact ⟨l, hg.seq, hg.last_le⟩

/-- **(e) Finals.** Whatever streamed before it, the final `message.updated` (numbered with the
last delta) replaces the copy, and nothing that may follow it (a late delta or partial, the end
of the run) takes it away. -/
theorem final_wins {st : Option Stream} (hst : S.InvOpt st) (hnd : st ≠ some .deleted)
    (now : Nat) (tail : List (Event × Nat)) (htail : ∀ p ∈ tail, AfterFinal S.n p.1) :
    ∃ st', run (some (reduce st (.updated S.final (some S.n)) now)) tail = some st' ∧
      st'.message = some S.final ∧ ∀ t g, rereadDue (some st') t g = false := by
  have h0 : ShowsFinal S.final S.n (reduce st (.updated S.final (some S.n)) now) := by
    cases st with
    | none =>
      show withWholeCopy unknown S.final (some S.n) now = _
      rfl
    | some st0 =>
      cases st0 with
      | live s =>
        show withWholeCopy s S.final (some S.n) now = _
        exact fold_dups S.final S.n now _ s.buffered (by simp [fuelFor]) (S.buffered_seq_le hst)
      | settled m d => exact ⟨rfl, rfl⟩
      | deleted => exact absurd rfl hnd
  obtain ⟨st', hrun, hshow⟩ := showsFinal_run _ tail h0 htail
  exact ⟨st', hrun, hshow.message, hshow.clean⟩

end Server

/-! ## (c) Monotonicity -/

def Numbered (s : Live) : Prop := ∀ d ∈ s.buffered, d.seq.isSome

def AppliedAtLeast (a : Nat) (s : Live) : Prop := ∃ b, s.applied = some b ∧ a ≤ b

theorem withGap_numbered {s : Live} {d : Delta} (now : Nat) (hs : Numbered s) (hd : d.seq.isSome) :
    Numbered (withGap s d now) := by
  intro x hx
  rw [Server.withGap_buffered] at hx
  rcases List.mem_append.mp (Server.mem_keepLast hx) with h | h
  · exact hs x h
  · rw [List.mem_singleton.mp h]; exact hd

theorem withDelta_mono :
    ∀ (fuel : Nat) (s : Live) (d : Delta) (now a : Nat), Numbered s → d.seq.isSome → AppliedAtLeast a s →
      Numbered (withDelta fuel s d now) ∧ AppliedAtLeast a (withDelta fuel s d now)
  | 0, s, d, now, a, hs, hd, ha => ⟨withGap_numbered now hs hd, ha⟩
  | fuel + 1, s, d, now, a, hs, hd, ha => by
    obtain ⟨b, hb, hab⟩ := ha
    obtain ⟨l, hl⟩ := Option.isSome_iff_exists.mp hd
    have fold : ∀ (L : List Delta) (r : Live) (c : Nat), (∀ h ∈ L, h.seq.isSome) → Numbered r →
        AppliedAtLeast c r →
        Numbered (L.foldl (fun r h => withDelta fuel r h now) r) ∧
          AppliedAtLeast c (L.foldl (fun r h => withDelta fuel r h now) r) := by
      intro L
      induction L with
      | nil => intro r c _ hr hc; exact ⟨hr, hc⟩
      | cons h L ih =>
        intro r c hL hr hc
        rw [List.foldl_cons]
        have := withDelta_mono fuel r h now c hr (hL h List.mem_cons_self) hc
        exact ih _ c (fun x hx => hL x (List.mem_cons_of_mem _ hx)) this.1 this.2
    simp only [withDelta, hb, hl]
    by_cases hdup : l ≤ b
    · rw [ite_eq_left hdup]; exact ⟨hs, b, hb, hab⟩
    · rw [ite_eq_right hdup]
      by_cases hgap : d.firstSeq.getD l > b + 1
      · rw [ite_eq_left hgap]; exact ⟨withGap_numbered now hs hd, b, hb, hab⟩
      · rw [ite_eq_right hgap]
        cases happ : applyDelta s.message d with
        | none => exact ⟨withGap_numbered now hs hd, b, hb, hab⟩
        | some m =>
          simp only
          exact fold s.buffered _ a hs (fun _ h => by simp [clean] at h) ⟨l, rfl, by omega⟩

theorem withWholeCopy_mono {s : Live} {m : Msg} {q a : Nat} (now : Nat) (hs : Numbered s) (hq : a ≤ q) :
    AppliedAtLeast a (withWholeCopy s m (some q) now) := by
  unfold withWholeCopy
  have : ∀ (L : List Delta) (r : Live), (∀ h ∈ L, h.seq.isSome) → Numbered r → AppliedAtLeast a r →
      AppliedAtLeast a (L.foldl (fun r h => withDelta (fuelFor s) r h now) r) := by
    intro L
    induction L with
    | nil => intro r _ _ hr; exact hr
    | cons h L ih =>
      intro r hL hn hr
      rw [List.foldl_cons]
      have := withDelta_mono (fuelFor s) r h now a hn (hL h List.mem_cons_self) hr
      exact ih _ (fun x hx => hL x (List.mem_cons_of_mem _ hx)) this.1 this.2
  exact this s.buffered _ hs (fun _ h => by simp [clean] at h) ⟨q, rfl, hq⟩

/-- **(c) Monotonicity.** On a numbered stream, a delta or a partial never lowers the `seq` of
the copy shown: an older copy never replaces a newer one. Only a whole `message.updated` may,
since API.md has whole copies always win. -/
theorem applied_never_falls {s : Live} {a : Nat} {e : Event} (now : Nat) (hs : Numbered s)
    (ha : s.applied = some a)
    (he : (∃ d, e = .delta d ∧ d.seq.isSome) ∨ (∃ m q, e = .part m q)) :
    ∃ s', reduce (some (.live s)) e now = .live s' ∧ AppliedAtLeast a s' := by
  rcases he with ⟨d, rfl, hd⟩ | ⟨m, q, rfl⟩
  · exact ⟨_, rfl, (withDelta_mono _ s d now a hs hd ⟨a, ha, Nat.le_refl _⟩).2⟩
  · simp only [reduce, Option.getD, ha]
    by_cases hq : q > a
    · simp only [decide_eq_true hq, Bool.true_or, ite_true]
      exact ⟨_, rfl, withWholeCopy_mono now hs (Nat.le_of_lt hq)⟩
    · by_cases hd : s.dirtySince.isSome && decide (q ≥ a)
      · simp only [decide_eq_false hq, Bool.false_or, hd, ite_true]
        have : q ≥ a := by
          simp only [Bool.and_eq_true, decide_eq_true_eq] at hd; exact hd.2
        exact ⟨_, rfl, withWholeCopy_mono now hs this⟩
      · simp only [decide_eq_false hq, Bool.false_or, hd, Bool.false_eq_true, ite_false]
        exact ⟨s, rfl, a, ha, Nat.le_refl _⟩

/-! ## (a) Convergence -/

namespace Server
variable (S : Server)

/-- A genuine delta laid on the current copy changes nothing. -/
theorem applyDelta_current {c : Msg} (hF : S.FinalHolds) (hc : S.Current c) {d : Delta} (hd : S.Genuine d) :
    applyDelta (some c) d = some c := by
  obtain ⟨f, l, b, hg⟩ := hd
  rcases hc with rfl | rfl
  · exact S.copy_replay hg hg.last_le
  · exact S.final_replay hF hg

theorem Current.atLevel {S : Server} {c : Msg} (hc : S.Current c) : S.AtLevel c S.n := by
  rcases hc with h | h
  · exact Or.inl ⟨Nat.le_refl _, h⟩
  · exact Or.inr ⟨rfl, h⟩

theorem current_clean_inv {c : Msg} (hc : S.Current c) {seq : Option Nat}
    (hseq : ∀ l, seq = some l → l ≤ S.n) : S.LiveInv (clean (some c) seq) := by
  refine ⟨fun _ h => by simp [clean] at h, by simp [clean], ?_⟩
  cases seq with
  | none => exact Or.inr ⟨c, rfl, hc.atLevel⟩
  | some l => exact ⟨S.n, c, hseq l rfl, hc.atLevel, rfl⟩

theorem withDelta_keeps {c : Msg} (hF : S.FinalHolds) (hc : S.Current c) (now : Nat) :
    ∀ (fuel : Nat) (r : Live) (d : Delta), S.LiveInv r → r.message = some c → S.Genuine d →
      (withDelta fuel r d now).message = some c
  | 0, r, d, _, hr, _ => hr
  | fuel + 1, r, d, hri, hr, hd => by
    have fold : ∀ (L : List Delta) (r : Live), (∀ h ∈ L, S.Genuine h) → S.LiveInv r → r.message = some c →
        (L.foldl (fun r h => withDelta fuel r h now) r).message = some c := by
      intro L
      induction L with
      | nil => intro r _ _ hr; exact hr
      | cons h L ih =>
        intro r hL hri hr
        rw [List.foldl_cons]
        have hh := hL h List.mem_cons_self
        exact ih _ (fun x hx => hL x (List.mem_cons_of_mem _ hx)) (S.withDelta_inv hF fuel r h now hri hh)
          (withDelta_keeps hF hc now fuel r h hri hr hh)
    obtain ⟨f, l, b, hg⟩ := hd
    have go : (match applyDelta r.message d with
        | none => withGap r d now
        | some m => r.buffered.foldl (fun r h => withDelta fuel r h now) (clean (some m) d.seq)).message = some c := by
      rw [hr, S.applyDelta_current hF hc ⟨f, l, b, hg⟩]
      exact fold r.buffered _ hri.1
        (S.current_clean_inv hc (fun l' h => by rw [hg.seq] at h; cases h; exact hg.last_le)) rfl
    simp only [withDelta]
    split
    · split
      · exact hr
      · split
        · exact hr
        · exact go
    · exact go

theorem length_keepLast_le {α : Type} (k : Nat) (l : List α) : (keepLast k l).length ≤ l.length := by
  unfold keepLast; simp

/-- No step holds more than one delta more than it had. -/
theorem withDelta_grows_by_one (now : Nat) :
    ∀ (fuel : Nat) (r : Live) (d : Delta), (withDelta fuel r d now).buffered.length ≤ r.buffered.length + 1
  | 0, r, d => by
    show (withGap r d now).buffered.length ≤ _
    rw [withGap_buffered]
    have := length_keepLast_le bufferLimit (r.buffered ++ [d])
    simp only [List.length_append, List.length_singleton] at this
    exact this
  | fuel + 1, r, d => by
    have gap : (withGap r d now).buffered.length ≤ r.buffered.length + 1 := by
      rw [withGap_buffered]
      have := length_keepLast_le bufferLimit (r.buffered ++ [d])
      simp only [List.length_append, List.length_singleton] at this
      exact this
    have fold : ∀ (L : List Delta) (r : Live),
        (L.foldl (fun r h => withDelta fuel r h now) r).buffered.length ≤ r.buffered.length + L.length := by
      intro L
      induction L with
      | nil => intro r; simp
      | cons h L ih =>
        intro r
        rw [List.foldl_cons]
        have := ih (withDelta fuel r h now)
        have := withDelta_grows_by_one now fuel r h
        simp only [List.length_cons]
        omega
    have go : (match applyDelta r.message d with
        | none => withGap r d now
        | some m => r.buffered.foldl (fun r h => withDelta fuel r h now) (clean (some m) d.seq)).buffered.length
          ≤ r.buffered.length + 1 := by
      cases applyDelta r.message d with
      | none => exact gap
      | some m =>
        have := fold r.buffered (clean (some m) d.seq)
        have h0 : (clean (some m) d.seq).buffered.length = 0 := rfl
        simp only
        omega
    simp only [withDelta]
    split
    · split
      · omega
      · split
        · exact gap
        · exact go
    · exact go

/-- A history read of the current copy: the copy shown is the computer's, and at least one held
delta is let go. -/
theorem reread_live {c : Msg} (hF : S.FinalHolds) (hc : S.Current c) (now : Nat) {s : Live}
    (hs : S.LiveInv s) :
    (withWholeCopy s c none now).message = some c ∧
      ((withWholeCopy s c none now).buffered.length < s.buffered.length ∨ s.buffered = []) := by
  unfold withWholeCopy
  have keep : ∀ (L : List Delta) (r : Live), (∀ h ∈ L, S.Genuine h) → S.LiveInv r → r.message = some c →
      (L.foldl (fun r h => withDelta (fuelFor s) r h now) r).message = some c := by
    intro L
    induction L with
    | nil => intro r _ _ hr; exact hr
    | cons h L ih =>
      intro r hL hri hr
      rw [List.foldl_cons]
      have hh := hL h List.mem_cons_self
      exact ih _ (fun x hx => hL x (List.mem_cons_of_mem _ hx)) (S.withDelta_inv hF _ r h now hri hh)
        (S.withDelta_keeps hF hc now _ r h hri hr hh)
  have grow : ∀ (L : List Delta) (r : Live),
      (L.foldl (fun r h => withDelta (fuelFor s) r h now) r).buffered.length ≤ r.buffered.length + L.length := by
    intro L
    induction L with
    | nil => intro r; simp
    | cons h L ih =>
      intro r
      rw [List.foldl_cons]
      have := ih (withDelta (fuelFor s) r h now)
      have := withDelta_grows_by_one now (fuelFor s) r h
      simp only [List.length_cons]
      omega
  refine ⟨keep s.buffered _ hs.1 (S.current_clean_inv hc (fun _ h => nomatch h)) rfl, ?_⟩
  cases hb : s.buffered with
  | nil => exact Or.inr rfl
  | cons h t =>
    left
    rw [List.foldl_cons]
    -- The first held delta lays on the copy read, which holds it: nothing is held after it.
    have hfirst : (withDelta (fuelFor s) (clean (some c) none) h now).buffered = [] := by
      have hfuel : fuelFor s = s.buffered.length + 1 := rfl
      rw [hfuel]
      have hg : S.Genuine h := hs.1 h (by rw [hb]; exact List.mem_cons_self)
      simp only [withDelta, clean]
      rw [S.applyDelta_current hF hc hg]
      rfl
    have := grow t (withDelta (fuelFor s) (clean (some c) none) h now)
    rw [hfirst] at this
    simp only [List.length_nil, Nat.zero_add] at this
    simp only [List.length_cons]
    omega

/-- One history read of what the computer holds now. -/
def reread (c : Msg) (now : Nat) (st : Stream) : Stream := reduce (some st) (.updated c none) now

def rereads (c : Msg) (now : Nat) : Nat → Stream → Stream
  | 0, st => st
  | k + 1, st => rereads c now k (reread c now st)

def heldCount : Stream → Nat
  | .live s => s.buffered.length
  | _ => 0

/-- **(a) Convergence.** Whatever genuine events came before, in whatever order and with whatever
lost: once the phone reads history (a gap, a reconnect, or a dirty message's grace ran out), it
shows what the computer holds now, and after at most one more read per delta it was holding, it
is clean, so no further read is due. -/
theorem rereads_converge {c : Msg} (hF : S.FinalHolds) (hc : S.Current c) (now : Nat) :
    ∀ (st : Stream), S.Inv st → st ≠ .deleted →
      ∃ k, k ≤ heldCount st + 1 ∧ (rereads c now k st).message = some c ∧
        ∀ t g, rereadDue (some (rereads c now k st)) t g = false := by
  intro st
  induction h : heldCount st using Nat.strongRecOn generalizing st with
  | _ count ih =>
    intro hst hnd
    cases st with
    | deleted => exact absurd rfl hnd
    | settled m dirty =>
      refine ⟨1, by omega, rfl, fun _ _ => rfl⟩
    | live s =>
      obtain ⟨hmsg, hdec⟩ := S.reread_live hF hc now hst
      have hinv : S.Inv (reread c now (.live s)) :=
        S.reduce_inv hF now (st := some (.live s)) hst (hc : S.Current c)
      have hlive : reread c now (.live s) = .live (withWholeCopy s c none now) := rfl
      by_cases hclean : (withWholeCopy s c none now).buffered = []
      · refine ⟨1, by omega, by simp only [rereads, hlive, Stream.message]; exact hmsg, ?_⟩
        intro t g
        have hinv' : S.LiveInv (withWholeCopy s c none now) := by rw [hlive] at hinv; exact hinv
        have hiff := hinv'.2.1
        have hds : (withWholeCopy s c none now).dirtySince = none := hiff.mpr hclean
        simp only [rereads, hlive, rereadDue, hds]
      · have hlt : (withWholeCopy s c none now).buffered.length < s.buffered.length := by
          rcases hdec with h | h
          · exact h
          · exfalso
            have hds : s.dirtySince = none := hst.2.1.mpr h
            have : withWholeCopy s c none now = clean (some c) none := by
              unfold withWholeCopy; rw [h]; rfl
            rw [this] at hclean; exact hclean rfl
        have hcount : heldCount (reread c now (.live s)) < count := by
          rw [← h, hlive]; exact hlt
        obtain ⟨k, hk, hm, hd⟩ := ih _ hcount (reread c now (.live s)) rfl hinv (by rw [hlive]; exact nofun)
        refine ⟨k + 1, ?_, hm, hd⟩
        have : heldCount (reread c now (.live s)) + 1 ≤ count := hcount
        omega

/-- **(a) Convergence, the stream's own way.** A message whose final copy arrives shows it, clean,
whatever arrived before it and whatever late deltas, partials or end of run follow. -/
theorem final_converges (hF : S.FinalHolds) (es : List (Event × Nat)) (hes : S.AllGenuine es)
    (hnd : run none es ≠ some .deleted) (now : Nat) (tail : List (Event × Nat))
    (htail : ∀ p ∈ tail, AfterFinal S.n p.1) :
    ∃ st', run (run none (es ++ [(.updated S.final (some S.n), now)])) tail = some st' ∧
      st'.message = some S.final ∧ ∀ t g, rereadDue (some st') t g = false := by
  have hinv := S.run_inv hF none es trivial hes
  have hsplit : run none (es ++ [(.updated S.final (some S.n), now)]) =
      some (reduce (run none es) (.updated S.final (some S.n)) now) := by
    have : ∀ (st : Option Stream) (es : List (Event × Nat)),
        run st (es ++ [(.updated S.final (some S.n), now)]) =
          some (reduce (run st es) (.updated S.final (some S.n)) now) := by
      intro st es
      induction es generalizing st with
      | nil => rfl
      | cons p rest ih => exact ih _
    exact this none es
  rw [hsplit]
  exact S.final_wins hinv hnd now tail htail

end Server
end HappySync
