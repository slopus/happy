import SyncProofs.Delta

/-!
# One message's stream (`MessageStreams`, happy-agent-client's `reduceMessageStream`)

A message streams through numbered `message.delta`s, whole copies sent while it
streams (`message.partial`, every 5 s), whole copies that always win
(`message.updated`), its run's end (`run.finished`) and `message.deleted`. The
phone keeps, per message, `applied`: the `seq` of the last delta its copy holds,
whether the copy is dirty (a delta did not fit), and the deltas that waited for a
whole copy. `history` is the phone's own: a read of the conversation, a whole
copy without a `seq`, which after a deletion counts only when the read began
after it (`read` cursor at or past the deletion's).

A block's text is a list of UTF-16 units and a message is its blocks.
-/

namespace SyncProofs.Stream

open SyncProofs.Delta (grow grow_merges grow_gives_up_iff_gap)

abbrev Text := List Nat
abbrev Msg := List Text

/-- `message.delta`: `append` laid on block `block` from `offset`; `seq` its
number, `first` the first one's when merged from several. -/
structure Delta where
  block : Nat
  offset : Nat
  append : Text
  seq : Option Nat := none
  first : Option Nat := none
  deriving DecidableEq, Repr

/-- A message whose run has not finished. `msg` is the copy (none: never seen). -/
structure Live where
  msg : Option Msg := none
  applied : Option Nat := none
  dirty : Option Nat := none
  buffered : List Delta := []
  deriving DecidableEq, Repr

inductive Stream where
  | live (l : Live)
  /-- Its run finished: only whole copies change it. -/
  | settled (msg : Option Msg) (dirty : Bool)
  /-- `message.deleted` at `cursor`; only `message.created` brings it back. -/
  | deleted (cursor : Option Nat)
  deriving DecidableEq, Repr

inductive Event where
  | created (m : Msg)
  | updated (m : Msg) (seq : Option Nat)
  | partialCopy (m : Msg) (seq : Nat)
  | delta (d : Delta)
  | deleted (cursor : Option Nat)
  | finished
  /-- A read of the conversation holding the message, whose cursor is `read`. -/
  | history (m : Msg) (read : Option Nat)
  /-- A read that no longer holds it: its copy is gone. -/
  | absent (read : Option Nat)
  deriving DecidableEq, Repr

/-- At most this many deltas wait; older ones drop. -/
def limit : Nat := 512
/-- How deep held deltas are released into each other (Swift recurses
without a bound). A release nested inside another tries only deltas the
outer one held besides the one it is trying, so the depth is at most the
`limit` held plus one, and `deep` never runs out. -/
def deep : Nat := 1024

/-- `applyMessageDelta`: the copy grown, or none (`reconcile`). -/
def applyDelta (m : Option Msg) (d : Delta) : Option Msg :=
  match m with
  | none => none
  | some m =>
    match m[d.block]? with
    | none => none
    | some t => (grow t d.offset d.append).map (fun t' => m.set d.block t')

/-- `withGap`: the text kept, the delta held, dirty since the first gap. -/
def withGap (l : Live) (d : Delta) (now : Nat) : Live :=
  { l with buffered := (l.buffered ++ [d]).drop ((l.buffered.length + 1) - limit),
           dirty := some (l.dirty.getD now) }

/-- A duplicate: its last `seq` is held already. -/
def isDup (applied : Option Nat) (d : Delta) : Bool :=
  match applied, d.seq with
  | some a, some s => decide (s ≤ a)
  | _, _ => false

/-- A gap: it starts past the next `seq`. -/
def isGap (applied : Option Nat) (d : Delta) : Bool :=
  match applied, d.seq with
  | some a, some s => decide (a + 1 < d.first.getD s)
  | _, _ => false

/-- `withDelta`. -/
def withDelta : Nat → Live → Delta → Nat → Live
  | 0, l, d, now => withGap l d now
  | fuel + 1, l, d, now =>
    if isDup l.applied d then l
    else if isGap l.applied d then withGap l d now
    else match applyDelta l.msg d with
      | none => withGap l d now
      | some m =>
        l.buffered.foldl (fun r h => withDelta fuel r h now)
          { msg := some m, applied := d.seq, dirty := none, buffered := [] }

/-- `withWholeCopy`: the copy replaced, then the held deltas tried on it. -/
def withWholeCopy (l : Live) (m : Msg) (seq : Option Nat) (now : Nat) : Live :=
  l.buffered.foldl (fun r h => withDelta deep r h now)
    { msg := some m, applied := seq, dirty := none, buffered := [] }

/-- `message.partial` is taken over the copy. -/
def takesPartial (l : Live) (seq : Nat) : Bool :=
  match l.applied with
  | none => true
  | some a => decide (a < seq) || (l.dirty.isSome && decide (a ≤ seq))

def covers (deletedAt read : Option Nat) : Bool :=
  match deletedAt, read with
  | some c, some r => decide (c ≤ r)
  | _, _ => false

def unknown : Live := {}

/-- One event on the message's stream (`MessageStreams.apply`). `none`: the phone knows nothing of it. -/
def step (s : Option Stream) (e : Event) (now : Nat) : Option Stream :=
  let cur := s.getD (.live unknown)
  match e with
  | .created m =>
    match s with
    | some (.live _) | some (.settled _ _) => s
    | _ => some (.live { msg := some m, applied := some 0 })
  | .deleted c => some (.deleted c)
  | .finished =>
    match cur with
    | .live l => some (.settled l.msg l.dirty.isSome)
    | x => some x
  | .updated m seq =>
    match cur with
    | .deleted c => some (.deleted c)
    | .settled _ _ => some (.settled (some m) false)
    | .live l => some (.live (withWholeCopy l m seq now))
  | .partialCopy m seq =>
    match cur with
    | .live l => if takesPartial l seq then some (.live (withWholeCopy l m (some seq) now)) else some cur
    | x => some x
  | .delta d =>
    match cur with
    | .live l => some (.live (withDelta deep l d now))
    | x => some x
  | .history m read =>
    match s with
    | some (.deleted c) =>
      if covers c read then some (.live (withWholeCopy unknown m none now)) else s
    | _ =>
      match cur with
      | .settled _ _ => some (.settled (some m) false)
      | .live l => some (.live (withWholeCopy l m none now))
      | x => some x
  | .absent _ =>
    match s with
    | some (.deleted c) => some (.deleted c)
    -- A dirty one still waits for a whole copy, and is not read for again.
    | some (.live l) => if l.dirty.isSome then some (.live { unknown with dirty := l.dirty, buffered := l.buffered }) else none
    | _ => none

/-- Events with the time each arrived. -/
def run (s : Option Stream) : List (Event × Nat) → Option Stream
  | [] => s
  | (e, now) :: rest => run (step s e now) rest

/-- What the chat shows of the message. -/
def shown : Option Stream → Option Msg
  | some (.live l) => l.msg
  | some (.settled m _) => m
  | _ => none

/-- `messageStreamRereadDue`. -/
def rereadDue (s : Option Stream) (now grace : Nat) : Bool :=
  match s with
  | some (.settled _ d) => d
  | some (.live l) => match l.dirty with
    | some t => decide (t + grace ≤ now)
    | none => false
  | _ => false


/-! ## The computer's side -/

/-- One message as the computer streams it from its `message.created`:
`final` its blocks at the end, `len k b` block `b`'s length once it has sent
`k` deltas, `last` the deltas it sends, `grows k` the block delta `k` grows.
Blocks only grow, and each delta grows one. -/
structure Server where
  final : Msg
  len : Nat → Nat → Nat
  last : Nat
  grows : Nat → Nat
  len_le : ∀ k b, len k b ≤ (final.getD b []).length
  mono : ∀ j k b, j ≤ k → len j b ≤ len k b
  one : ∀ k c, c ≠ grows (k + 1) → len (k + 1) c = len k c
  grows_lt : ∀ k, grows k < final.length

namespace Server

variable (S : Server)

/-- The message once `k` deltas were sent: what a `message.partial` or a
streamed `message.updated` with `seq = k` carries. -/
def copy (k : Nat) : Msg := S.final.mapIdx (fun b t => t.take (S.len k b))

/-- Deltas `f` to `s` of one block, merged (`firstSeq = f`, `seq = s`). -/
def range (f s : Nat) : Delta :=
  { block := S.grows s, offset := S.len (f - 1) (S.grows s),
    append := ((S.final.getD (S.grows s) []).drop (S.len (f - 1) (S.grows s))).take
      (S.len s (S.grows s) - S.len (f - 1) (S.grows s)),
    seq := some s, first := some f }

/-- A delta the computer sent: a run of one block's deltas merged, or one
delta alone (no `firstSeq`). -/
def Genuine (d : Delta) : Prop :=
  ∃ f s, 1 ≤ f ∧ f ≤ s ∧ s ≤ S.last ∧ (∀ k, f ≤ k → k ≤ s → S.grows k = S.grows s) ∧
    (d = S.range f s ∨ (f = s ∧ d = { S.range s s with first := none }))

/-- What the stream can carry about the message: anything the computer sent,
in any order, any number of times, or not at all; but never a whole copy
without `seq` (`history`), whose limit `offset_only_can_splice` shows. -/
inductive Numbered : Event → Prop
  | created : Numbered (.created (S.copy 0))
  | updated (p : Nat) : Numbered (.updated (S.copy p) (some p))
  | partialCopy (p : Nat) : Numbered (.partialCopy (S.copy p) p)
  | delta (d : Delta) : S.Genuine d → Numbered (.delta d)
  | deleted (c : Option Nat) : Numbered (.deleted c)
  | finished : Numbered .finished
  | absent (r : Option Nat) : Numbered (.absent r)

/-- A live copy is the computer's at some point `j`, holding at least the
deltas through `applied`; what waits is what the computer sent. -/
def LiveOk (l : Live) : Prop :=
  ((l.msg = none ∧ l.applied = none) ∨ (∃ j k, l.msg = some (S.copy j) ∧ l.applied = some k ∧ k ≤ j)) ∧
  ∀ d ∈ l.buffered, S.Genuine d

def Ok : Option Stream → Prop
  | some (.live l) => S.LiveOk l
  | some (.settled m _) => m = none ∨ ∃ j, m = some (S.copy j)
  | _ => True

theorem copy_get (j : Nat) {b : Nat} (hb : b < S.final.length) :
    (S.copy j)[b]? = some ((S.final.getD b []).take (S.len j b)) := by
  simp [copy, List.getElem?_mapIdx, List.getD_eq_getElem?_getD, List.getElem?_eq_getElem hb]

/-- Outside the block a run of deltas grows, nothing moves during it. -/
theorem outside {f s c : Nat} (hf : 1 ≤ f) (hb : ∀ k, f ≤ k → k ≤ s → S.grows k = S.grows s)
    (hc : c ≠ S.grows s) : ∀ i, f - 1 ≤ i → i ≤ s → S.len i c = S.len (f - 1) c := by
  intro i
  induction i with
  | zero => intro h _; have : f - 1 = 0 := by omega
            rw [this]
  | succ i ih =>
    intro h1 h2
    by_cases e : f - 1 = i + 1
    · rw [e]
    · have g : S.grows (i + 1) = S.grows s := hb (i + 1) (by omega) h2
      rw [S.one i c (by rw [g]; exact hc)]
      exact ih (by omega) (by omega)

/-- **A run of deltas laid on any copy from before it** gives the computer's
copy after it, or the held one when that is further on. -/
theorem apply_range {j f s : Nat} (hf : 1 ≤ f) (hfs : f ≤ s)
    (hb : ∀ k, f ≤ k → k ≤ s → S.grows k = S.grows s) (hj : f - 1 ≤ j) :
    applyDelta (some (S.copy j)) (S.range f s) = some (S.copy (max j s)) := by
  have lt := S.grows_lt s
  generalize hB : S.grows s = b at lt hb
  have hlen : (S.copy j).length = S.final.length := by simp [copy]
  simp only [applyDelta, range, hB, S.copy_get j lt]
  have hn := S.len_le j b
  have hs := S.len_le s b
  have ho1 : S.len (f - 1) b ≤ S.len j b := S.mono _ _ _ hj
  have ho2 : S.len (f - 1) b ≤ S.len s b := S.mono _ _ _ (by omega)
  rw [grow_merges _ _ _ _ hn (by omega) ho1]
  simp only [Option.map_some]
  congr 1
  apply List.ext_getElem?
  intro i
  rw [List.getElem?_set, hlen]
  by_cases e : b = i
  · subst e
    simp only [ite_true, lt, S.copy_get (max j s) lt]
    congr 2
    have : S.len (f - 1) b + (S.len s b - S.len (f - 1) b) = S.len s b := by omega
    rw [this]
    by_cases js : j ≤ s
    · rw [Nat.max_eq_right js, Nat.max_eq_right (S.mono _ _ _ js)]
    · rw [Nat.max_eq_left (show s ≤ j by omega), Nat.max_eq_left (S.mono s j b (by omega))]
  · simp only [e, ite_false]
    simp only [copy, List.getElem?_mapIdx]
    by_cases js : j ≤ s
    · rw [Nat.max_eq_right js]
      have hc : i ≠ S.grows s := by rw [hB]; exact Ne.symm e
      have hb' : ∀ k, f ≤ k → k ≤ s → S.grows k = S.grows s := by intro k a c; rw [hb k a c, hB]
      rw [S.outside hf hb' hc j hj js, S.outside hf hb' hc s (by omega) (Nat.le_refl s)]
    · rw [Nat.max_eq_left (show s ≤ j by omega)]


theorem genuine_apply {d : Delta} (g : S.Genuine d) :
    ∃ f s, 1 ≤ f ∧ f ≤ s ∧ s ≤ S.last ∧ d.seq = some s ∧ d.first.getD s = f ∧
      ∀ j, f - 1 ≤ j → applyDelta (some (S.copy j)) d = some (S.copy (max j s)) := by
  obtain ⟨f, s, h1, h2, h3, hb, e⟩ := g
  refine ⟨f, s, h1, h2, h3, ?_, ?_, ?_⟩
  · rcases e with e | ⟨_, e⟩ <;> subst e <;> rfl
  · rcases e with e | ⟨fs, e⟩ <;> subst e
    · rfl
    · simp [fs]
  · intro j hj
    rcases e with e | ⟨fs, e⟩ <;> subst e
    · exact S.apply_range h1 h2 hb hj
    · subst fs
      have : applyDelta (some (S.copy j)) { S.range f f with first := none } =
          applyDelta (some (S.copy j)) (S.range f f) := rfl
      rw [this]; exact S.apply_range h1 h2 hb hj

theorem foldl_preserves {P : Live → Prop} {Q : Delta → Prop} {f : Live → Delta → Live}
    (hf : ∀ r d, P r → Q d → P (f r d)) :
    ∀ (L : List Delta) r, (∀ d ∈ L, Q d) → P r → P (L.foldl f r)
  | [], _, _, h => h
  | d :: L, r, hL, h => by
    simp only [List.foldl_cons]
    exact foldl_preserves hf L (f r d) (fun x hx => hL x (List.mem_cons_of_mem d hx))
      (hf r d h (hL d (List.mem_cons_self ..)))

theorem gap_genuine {l : Live} {d : Delta} (now : Nat) (hb : ∀ x ∈ l.buffered, S.Genuine x) (g : S.Genuine d) :
    ∀ x ∈ (withGap l d now).buffered, S.Genuine x := by
  intro x hx
  simp only [withGap] at hx
  rcases List.mem_append.mp (List.mem_of_mem_drop hx) with a | a
  · exact hb x a
  · simp at a; subst a; exact g

theorem withGap_ok {l : Live} {d : Delta} (now : Nat) (h : S.LiveOk l) (g : S.Genuine d) :
    S.LiveOk (withGap l d now) := by
  refine ⟨h.1, ?_⟩
  intro x hx
  simp only [withGap] at hx
  rcases List.mem_append.mp (List.mem_of_mem_drop hx) with a | a
  · exact h.2 x a
  · simp at a; subst a; exact g

/-- Every way a delta is taken keeps the copy one the computer had. -/
theorem withDelta_ok : ∀ fuel (l : Live) (d : Delta) now,
    S.LiveOk l → S.Genuine d → S.LiveOk (withDelta fuel l d now)
  | 0, l, d, now, h, g => by simp only [withDelta]; exact S.withGap_ok now h g
  | fuel + 1, l, d, now, h, g => by
    simp only [withDelta]
    split
    · exact h
    · rename_i nd
      split
      · exact S.withGap_ok now h g
      · rename_i ng
        split
        · exact S.withGap_ok now h g
        · rename_i m hm
          apply foldl_preserves (P := S.LiveOk) (Q := S.Genuine)
            (fun r x hr hx => withDelta_ok fuel r x now hr hx) l.buffered _ h.2
          obtain ⟨f, s, _, _, _, hs, hfirst, happ⟩ := S.genuine_apply g
          refine ⟨?_, by simp⟩
          rcases h.1 with ⟨hn, _⟩ | ⟨j, k, hj, hk, hkj⟩
          · simp [hn, applyDelta] at hm
          · rw [hk] at nd ng
            simp [isDup, hs] at nd
            simp [isGap, hs, hfirst] at ng
            rw [hj, happ j (by omega)] at hm
            simp at hm
            right; exact ⟨max j s, s, by rw [hm], hs, by omega⟩

theorem withWholeCopy_ok {l : Live} {p : Nat} (now : Nat) (h : S.LiveOk l) :
    S.LiveOk (withWholeCopy l (S.copy p) (some p) now) :=
  foldl_preserves (P := S.LiveOk) (Q := S.Genuine)
    (fun r x hr hx => S.withDelta_ok deep r x now hr hx) l.buffered _ h.2
    ⟨Or.inr ⟨p, p, rfl, rfl, Nat.le_refl p⟩, by simp⟩

theorem ok_cur {s : Option Stream} (h : S.Ok s) : S.Ok (some (s.getD (.live unknown))) := by
  cases s with
  | none => exact ⟨Or.inl ⟨rfl, rfl⟩, by simp [unknown]⟩
  | some x => exact h

theorem step_ok {s : Option Stream} {e : Event} (now : Nat) (h : S.Ok s) (n : S.Numbered e) :
    S.Ok (step s e now) := by
  have unk : S.LiveOk unknown := ⟨Or.inl ⟨rfl, rfl⟩, by simp [unknown]⟩
  have cur : ∀ l, s.getD (.live unknown) = .live l → S.LiveOk l := by
    intro l e
    cases s with
    | none => simp at e; subst e; exact unk
    | some x => simp at e; subst e; exact h
  cases n with
  | created =>
    simp only [step]
    split <;> first | exact h | exact ⟨Or.inr ⟨0, 0, rfl, rfl, Nat.le_refl 0⟩, by simp⟩
  | updated p =>
    simp only [step]
    split
    · trivial
    · exact Or.inr ⟨p, rfl⟩
    · rename_i l e; exact S.withWholeCopy_ok now (cur l e)
  | partialCopy p =>
    simp only [step]
    split
    · rename_i l e
      split
      · exact S.withWholeCopy_ok now (cur l e)
      · simp only [Ok, e]; exact cur l e
    · exact S.ok_cur h
  | delta d g =>
    simp only [step]
    split
    · rename_i l e; exact S.withDelta_ok deep l d now (cur l e) g
    · exact S.ok_cur h
  | deleted c => trivial
  | finished =>
    simp only [step]
    split
    · rename_i l e
      rcases (cur l e).1 with ⟨hn, _⟩ | ⟨j, _, hj, _, _⟩
      · exact Or.inl hn
      · exact Or.inr ⟨j, hj⟩
    · exact S.ok_cur h
  | absent r =>
    simp only [step]
    split
    · trivial
    · rename_i l
      split
      · exact ⟨Or.inl ⟨rfl, rfl⟩, h.2⟩
      · trivial
    · trivial

theorem run_ok : ∀ (evs : List (Event × Nat)) (s : Option Stream),
    S.Ok s → (∀ x ∈ evs, S.Numbered x.1) → S.Ok (run s evs)
  | [], _, h, _ => h
  | (e, now) :: rest, s, h, n => by
    simp only [run]
    exact run_ok rest _ (S.step_ok now h (n (e, now) (List.mem_cons_self ..)))
      (fun x hx => n x (List.mem_cons_of_mem _ hx))


theorem run_append : ∀ (a b : List (Event × Nat)) (s : Option Stream), run s (a ++ b) = run (run s a) b
  | [], _, _ => rfl
  | (e, t) :: a, b, s => by simp only [List.cons_append, run]; exact run_append a b _

/-! ## (b) No corrupted text -/

/-- **(b) What the chat shows is a copy the computer had.** However the
stream delivers the message's events (any order, repeated, dropped, merged
runs of deltas, partials before, between or after their deltas, deletions
and creations), the message shown is nothing or the computer's copy at some
point: never text spliced from two of them. -/
theorem shows_what_the_computer_had (evs : List (Event × Nat)) (n : ∀ x ∈ evs, S.Numbered x.1) :
    shown (run none evs) = none ∨ ∃ j, shown (run none evs) = some (S.copy j) := by
  have h := S.run_ok evs none trivial n
  generalize run none evs = r at h ⊢
  match r, h with
  | none, _ => exact Or.inl rfl
  | some (.live l), h =>
    rcases h.1 with ⟨hn, _⟩ | ⟨j, _, hj, _, _⟩
    · exact Or.inl hn
    · exact Or.inr ⟨j, hj⟩
  | some (.settled m _), h => exact h
  | some (.deleted _), _ => exact Or.inl rfl

end Server

/-- **(b) A lost delta is seen by its number**, whatever its offset says:
a delta past the next `seq` keeps the text, waits, and dirties the copy. -/
theorem lost_delta_is_held {l : Live} {d : Delta} {k s : Nat} (fuel now : Nat)
    (hk : l.applied = some k) (hs : d.seq = some s) (gap : k + 1 < d.first.getD s) (fs : d.first.getD s ≤ s) :
    withDelta (fuel + 1) l d now = withGap l d now ∧ (withGap l d now).msg = l.msg ∧
      (withGap l d now).dirty.isSome := by
  refine ⟨?_, rfl, by simp [withGap]⟩
  have nd : isDup l.applied d = false := by simp [isDup, hk, hs]; omega
  have ng : isGap l.applied d = true := by simp [isGap, hk, hs]; omega
  simp [withDelta, nd, ng]

/-- The case a text offset can't tell: the reasoning's next words are lost
and the answer's first word starts its own block at offset 0, which fits any
copy. The number holds it, and the copy stays as it was. -/
example : run none [(.created [[], []], 0), (.delta { block := 0, offset := 0, append := [1], seq := some 1 }, 0),
    (.delta { block := 1, offset := 0, append := [3], seq := some 3 }, 5)] =
    some (.live ⟨some [[1], []], some 1, some 5, [{ block := 1, offset := 0, append := [3], seq := some 3 }]⟩) := by rfl

/-- **The limit: a copy without `seq`.** A conversation read (`history`)
names no `seq`, so the deltas after it are taken by offset alone, as the
protocol says. Here the computer's copies were `[[], []]`, `[[1], []]` and
`[[1], [3]]`; the delta `seq` 1 was lost, and delta 2 fits the read's copy by
offset, so `[[], [3]]` shows, which the computer never had. The next
partial or whole copy mends it. -/
theorem offset_only_can_splice :
    shown (run none [(.history [[], []] none, 0),
      (.delta { block := 1, offset := 0, append := [3], seq := some 2 }, 0)]) = some [[], [3]] := by rfl

namespace Server

variable (S : Server)

/-! ## (c) Monotonicity -/

/-- A delta laid on the copy: what comes before the held ones are tried. -/
theorem base_ok {l : Live} {d : Delta} {m : Msg} (h : S.LiveOk l) (g : S.Genuine d)
    (nd : ¬isDup l.applied d = true) (ng : ¬isGap l.applied d = true) (hm : applyDelta l.msg d = some m) :
    S.LiveOk { msg := some m, applied := d.seq, dirty := none, buffered := [] } ∧
      ∃ s, d.seq = some s ∧ ∀ a, l.applied = some a → a < s := by
  obtain ⟨f, s, _, _, _, hs, hfirst, happ⟩ := S.genuine_apply g
  rcases h.1 with ⟨hn, _⟩ | ⟨j, k, hj, hk, hkj⟩
  · simp [hn, applyDelta] at hm
  · rw [hk] at nd ng
    simp [isDup, hs] at nd
    simp [isGap, hs, hfirst] at ng
    rw [hj, happ j (by omega)] at hm
    simp at hm
    refine ⟨⟨Or.inr ⟨max j s, s, by rw [hm], hs, by omega⟩, by simp⟩, s, hs, ?_⟩
    intro a ha; rw [hk] at ha; cases ha; omega

theorem withDelta_grows : ∀ fuel (l : Live) (d : Delta) now (a : Nat), S.LiveOk l → S.Genuine d →
    l.applied = some a → ∃ a', (withDelta fuel l d now).applied = some a' ∧ a ≤ a'
  | 0, l, d, now, a, _, _, ha => ⟨a, by simp [withDelta, withGap, ha], Nat.le_refl a⟩
  | fuel + 1, l, d, now, a, h, g, ha => by
    simp only [withDelta]
    split
    · exact ⟨a, ha, Nat.le_refl a⟩
    · rename_i nd
      split
      · exact ⟨a, by simp [withGap, ha], Nat.le_refl a⟩
      · rename_i ng
        split
        · exact ⟨a, by simp [withGap, ha], Nat.le_refl a⟩
        · rename_i m hm
          obtain ⟨bok, s, hs, lt⟩ := S.base_ok h g nd ng hm
          have p := foldl_preserves (P := fun r => S.LiveOk r ∧ ∃ a', r.applied = some a' ∧ a ≤ a') (Q := S.Genuine)
            (f := fun r x => withDelta fuel r x now)
            (fun r x ⟨hr, a', hr', le⟩ hx =>
              let ⟨a'', e, le'⟩ := withDelta_grows fuel r x now a' hr hx hr'
              ⟨S.withDelta_ok fuel r x now hr hx, a'', e, Nat.le_trans le le'⟩)
            l.buffered _ h.2 ⟨bok, s, hs, Nat.le_of_lt (lt a ha)⟩
          exact p.2

/-- **(c) Streamed text never goes back.** A delta or a partial the computer
sent never lowers the `seq` the copy holds. (`message.updated` is the
computer's own word and replaces the copy whatever its `seq`; agent and
entity versions only go forward: `Versions.after_monotone`.) -/
theorem streamed_never_goes_back {l : Live} {a : Nat} {e : Event} (now : Nat) (h : S.LiveOk l)
    (ha : l.applied = some a)
    (he : (∃ d, e = .delta d ∧ S.Genuine d) ∨ ∃ p, e = .partialCopy (S.copy p) p) :
    ∃ l' a', step (some (.live l)) e now = some (.live l') ∧ l'.applied = some a' ∧ a ≤ a' := by
  rcases he with ⟨d, rfl, g⟩ | ⟨p, rfl⟩
  · obtain ⟨a', e, le⟩ := S.withDelta_grows deep l d now a h g ha
    exact ⟨_, a', rfl, e, le⟩
  · simp only [step, Option.getD_some]
    by_cases t : takesPartial l p = true
    · simp only [t, ite_true]
      have le : a ≤ p := by
        simp [takesPartial, ha] at t
        omega
      have p' := foldl_preserves (P := fun r => S.LiveOk r ∧ ∃ a', r.applied = some a' ∧ a ≤ a') (Q := S.Genuine)
        (f := fun r x => withDelta deep r x now)
        (fun r x ⟨hr, a', hr', le⟩ hx =>
          let ⟨a'', e, le'⟩ := S.withDelta_grows deep r x now a' hr hx hr'
          ⟨S.withDelta_ok deep r x now hr hx, a'', e, Nat.le_trans le le'⟩)
        l.buffered { msg := some (S.copy p), applied := some p, dirty := none, buffered := [] } h.2
          ⟨⟨Or.inr ⟨p, p, rfl, rfl, Nat.le_refl p⟩, by simp⟩, p, rfl, le⟩
      obtain ⟨_, a', e, le'⟩ := p'
      exact ⟨_, a', rfl, e, le'⟩
    · simp only [t]
      exact ⟨l, a, rfl, ha, Nat.le_refl a⟩

end Server

/-- **(c) A partial no newer than a clean copy changes nothing**, wherever
it lands among its deltas. -/
theorem stale_partial_is_dropped {l : Live} {a p : Nat} (m : Msg) (now : Nat) (hd : l.dirty = none)
    (ha : l.applied = some a) (hp : p ≤ a) :
    step (some (.live l)) (.partialCopy m p) now = some (.live l) := by
  have : takesPartial l p = false := by simp [takesPartial, ha, hd]; omega
  simp [step, this]

/-! ## (d) Deletion -/

/-- What can come after a deletion without bringing the message back:
anything but its creation (or another deletion), and reads that began
before the deletion. -/
def StaleFor (c : Option Nat) : Event → Prop
  | .created _ => False
  | .deleted _ => False
  | .history _ r => covers c r = false
  | _ => True

/-- **(d) A deleted message stays deleted** through late deltas, partials,
whole copies, its run's end, and reads that began before the deletion. -/
theorem deleted_stays (c : Option Nat) :
    ∀ evs : List (Event × Nat), (∀ x ∈ evs, StaleFor c x.1) → run (some (.deleted c)) evs = some (.deleted c)
  | [], _ => rfl
  | (e, t) :: rest, h => by
    simp only [run]
    have he := h (e, t) (List.mem_cons_self ..)
    have : step (some (.deleted c)) e t = some (.deleted c) := by
      cases e with
      | created => exact he.elim
      | deleted => exact he.elim
      | history m r => simp only [StaleFor] at he; simp [step, he]
      | _ => rfl
    rw [this]
    exact deleted_stays c rest (fun x hx => h x (List.mem_cons_of_mem _ hx))

theorem deleted_never_shows (c : Option Nat) (evs : List (Event × Nat)) (h : ∀ x ∈ evs, StaleFor c x.1) :
    shown (run (some (.deleted c)) evs) = none := by
  rw [deleted_stays c evs h]; rfl

/-- Only its creation starts it again, from `seq` 0. -/
theorem created_after_deletion (c : Option Nat) (m : Msg) (now : Nat) :
    step (some (.deleted c)) (.created m) now = some (.live { msg := some m, applied := some 0 }) := rfl

/-- A read that began after the deletion and still holds the message is
newer than it: the message was made again. -/
theorem later_read_restores {c r : Option Nat} (m : Msg) (now : Nat) (h : covers c r = true) :
    shown (step (some (.deleted c)) (.history m r) now) = some m := by
  simp [step, h, withWholeCopy, unknown, shown]

namespace Server

variable (S : Server)

/-! ## (e) Finals and (a) convergence -/

/-- What may still arrive once the final copy came: anything the computer
sent before it, again or late, its run's end, and the final copy again. -/
inductive Late : Event → Prop
  | delta (d : Delta) : S.Genuine d → Late (.delta d)
  | partialCopy (p : Nat) : p ≤ S.last → Late (.partialCopy (S.copy p) p)
  | finished : Late .finished
  | created : Late (.created (S.copy 0))
  | final : Late (.updated (S.copy S.last) (some S.last))

def finalLive : Live := { msg := some (S.copy S.last), applied := some S.last }

def AtFinal (s : Option Stream) : Prop :=
  s = some (.live S.finalLive) ∨ s = some (.settled (some (S.copy S.last)) false)

theorem genuine_le {d : Delta} (g : S.Genuine d) : ∃ s, d.seq = some s ∧ s ≤ S.last := by
  obtain ⟨_, s, _, _, le, hs, _⟩ := S.genuine_apply g
  exact ⟨s, hs, le⟩

theorem final_takes_nothing {d : Delta} (fuel now : Nat) (g : S.Genuine d) :
    withDelta (fuel + 1) S.finalLive d now = S.finalLive := by
  obtain ⟨s, hs, le⟩ := S.genuine_le g
  have : isDup S.finalLive.applied d = true := by simp [finalLive, isDup, hs, le]
  simp [withDelta, this]

theorem final_copy {l : Live} (now : Nat) (h : S.LiveOk l) :
    withWholeCopy l (S.copy S.last) (some S.last) now = S.finalLive := by
  have := foldl_preserves (P := fun r => r = S.finalLive) (Q := S.Genuine)
    (f := fun r x => withDelta deep r x now)
    (fun r x hr hx => by subst hr; exact S.final_takes_nothing 1023 now hx) l.buffered S.finalLive h.2 rfl
  exact this

theorem late_step {s : Option Stream} {e : Event} (now : Nat) (h : S.AtFinal s) (l : S.Late e) :
    S.AtFinal (step s e now) := by
  rcases h with rfl | rfl
  · cases l with
    | delta d g => left; simp only [step, Option.getD_some]; rw [show deep = 1023 + 1 from rfl, S.final_takes_nothing 1023 now g]
    | partialCopy p le =>
      left
      have : takesPartial S.finalLive p = false := by simp [takesPartial, finalLive]; omega
      simp [step, this]
    | finished => right; rfl
    | created => left; rfl
    | final => left; simp only [step, Option.getD_some]; rw [S.final_copy now ⟨Or.inr ⟨S.last, S.last, rfl, rfl, Nat.le_refl _⟩, by simp [finalLive]⟩]
  · right; cases l <;> rfl

theorem late_run : ∀ (evs : List (Event × Nat)) (s : Option Stream),
    S.AtFinal s → (∀ x ∈ evs, S.Late x.1) → S.AtFinal (run s evs)
  | [], _, h, _ => h
  | (e, t) :: rest, s, h, l => by
    simp only [run]
    exact late_run rest _ (S.late_step t h (l (e, t) (List.mem_cons_self ..)))
      (fun x hx => l x (List.mem_cons_of_mem _ hx))

theorem settled_run : ∀ (evs : List (Event × Nat)),
    (∀ x ∈ evs, S.Late x.1) → run (some (.settled (some (S.copy S.last)) false)) evs =
      some (.settled (some (S.copy S.last)) false)
  | [], _ => rfl
  | (e, t) :: rest, l => by
    simp only [run]
    have : step (some (.settled (some (S.copy S.last)) false)) e t = some (.settled (some (S.copy S.last)) false) := by
      cases l (e, t) (List.mem_cons_self ..) <;> rfl
    rw [this]; exact settled_run rest (fun x hx => l x (List.mem_cons_of_mem _ hx))

theorem finished_settles : ∀ (evs : List (Event × Nat)) (s : Option Stream), S.AtFinal s →
    (∀ x ∈ evs, S.Late x.1) → (∃ t, (Event.finished, t) ∈ evs) →
    run s evs = some (.settled (some (S.copy S.last)) false)
  | [], _, _, _, ⟨_, h⟩ => by simp at h
  | (e, t) :: rest, s, h, l, ⟨t', ht⟩ => by
    simp only [run]
    have h' := S.late_step t h (l (e, t) (List.mem_cons_self ..))
    rcases List.mem_cons.mp ht with ee | ee
    · cases ee
      rcases h with rfl | rfl
      · exact S.settled_run rest (fun x hx => l x (List.mem_cons_of_mem _ hx))
      · exact S.settled_run rest (fun x hx => l x (List.mem_cons_of_mem _ hx))
    · exact finished_settles rest _ h' (fun x hx => l x (List.mem_cons_of_mem _ hx)) ⟨t', ee⟩

/-- **(e) The final copy is never lost.** Whatever came before it (any
interleaving of deltas, partials and copies the stream delivered), once the
message's final `message.updated` arrives the chat shows it, and nothing the
computer sent before it, arriving late or again, takes its place. -/
theorem final_is_kept (pre post : List (Event × Nat)) (now : Nat)
    (n : ∀ x ∈ pre, S.Numbered x.1) (alive : ∀ c, run none pre ≠ some (.deleted c))
    (l : ∀ x ∈ post, S.Late x.1) :
    shown (run none (pre ++ (.updated (S.copy S.last) (some S.last), now) :: post)) = some (S.copy S.last) := by
  rw [run_append]
  simp only [run]
  have ok := S.run_ok pre none trivial n
  have first : S.AtFinal (step (run none pre) (.updated (S.copy S.last) (some S.last)) now) := by
    generalize run none pre = r at ok alive
    match r, ok with
    | none, _ => left; simp [step, withWholeCopy, unknown, finalLive]
    | some (.live x), ok => left; simp only [step, Option.getD_some]; rw [S.final_copy now ok]
    | some (.settled _ _), _ => right; rfl
    | some (.deleted c), _ => exact (alive c rfl).elim
  rcases S.late_run post _ first l with e | e <;> rw [e] <;> rfl

/-- **(a) Convergence, delivered.** When the stream delivers the final copy
and the run's end, the phone settles on the computer's message, with no
read due. -/
theorem converges_when_delivered (pre post : List (Event × Nat)) (now grace : Nat)
    (n : ∀ x ∈ pre, S.Numbered x.1) (alive : ∀ c, run none pre ≠ some (.deleted c))
    (l : ∀ x ∈ post, S.Late x.1) (fin : ∃ t, (Event.finished, t) ∈ post) :
    run none (pre ++ (.updated (S.copy S.last) (some S.last), now) :: post) =
      some (.settled (some (S.copy S.last)) false) ∧
    rereadDue (run none (pre ++ (.updated (S.copy S.last) (some S.last), now) :: post)) now grace = false := by
  have ok := S.run_ok pre none trivial n
  have first : S.AtFinal (step (run none pre) (.updated (S.copy S.last) (some S.last)) now) := by
    generalize run none pre = r at ok alive
    match r, ok with
    | none, _ => left; simp [step, withWholeCopy, unknown, finalLive]
    | some (.live x), ok => left; simp only [step, Option.getD_some]; rw [S.final_copy now ok]
    | some (.settled _ _), _ => right; rfl
    | some (.deleted c), _ => exact (alive c rfl).elim
  have e : run none (pre ++ (.updated (S.copy S.last) (some S.last), now) :: post) =
      some (.settled (some (S.copy S.last)) false) := by
    rw [run_append]; simp only [run]; exact S.finished_settles post _ first l fin
  exact ⟨e, by rw [e]; rfl⟩

/-- The final copy as a read brings it: whatever the copy held, the deltas
that waited for it lay on it as replays. -/
theorem withDelta_on_final : ∀ fuel (r : Live) (d : Delta) now, r.msg = some (S.copy S.last) →
    (∀ x ∈ r.buffered, S.Genuine x) → S.Genuine d →
    (withDelta fuel r d now).msg = some (S.copy S.last) ∧ ∀ x ∈ (withDelta fuel r d now).buffered, S.Genuine x
  | 0, r, d, now, hm, hb, g => by
    simp only [withDelta]
    exact ⟨hm, S.gap_genuine now hb g⟩
  | fuel + 1, r, d, now, hm, hb, g => by
    simp only [withDelta]
    split
    · exact ⟨hm, hb⟩
    · split
      · exact ⟨hm, S.gap_genuine now hb g⟩
      · split
        · exact ⟨hm, S.gap_genuine now hb g⟩
        · rename_i m happ
          obtain ⟨f, s, _, fs, le, _, _, ap⟩ := S.genuine_apply g
          rw [hm, ap S.last (by omega), Nat.max_eq_left le] at happ
          simp at happ
          apply foldl_preserves (P := fun r => r.msg = some (S.copy S.last) ∧ ∀ x ∈ r.buffered, S.Genuine x)
            (Q := S.Genuine) (fun r x ⟨a, b⟩ hx => withDelta_on_final fuel r x now a b hx) r.buffered _ hb
          exact ⟨by rw [happ], by simp⟩

theorem reread_copy {l : Live} (now : Nat) (h : S.LiveOk l) :
    (withWholeCopy l (S.copy S.last) none now).msg = some (S.copy S.last) := by
  have := foldl_preserves (P := fun r => r.msg = some (S.copy S.last) ∧ ∀ x ∈ r.buffered, S.Genuine x)
    (Q := S.Genuine) (fun r x ⟨a, b⟩ hx => S.withDelta_on_final deep r x now a b hx) l.buffered
    { msg := some (S.copy S.last), applied := none, dirty := none, buffered := [] } h.2 ⟨rfl, by simp⟩
  exact this.1

/-- **(a) Convergence, after a gap.** Whatever the phone held (any state
the stream can leave it in, the final copy lost or not), the read made
after the run ended (its messages, then its end, as `adopt` takes a
finished run) shows the computer's message; when that leaves the copy
dirty, the read that is then due settles it, with nothing more due. A
deletion counts only when the read began before it. -/
theorem converges_after_reread (s : Option Stream) (r : Option Nat) (t now grace : Nat) (h : S.Ok s)
    (alive : ∀ c, s = some (.deleted c) → covers c r = true) :
    (∃ dirty, run s [(.history (S.copy S.last) r, t), (.finished, t)] = some (.settled (some (S.copy S.last)) dirty)) ∧
    run s [(.history (S.copy S.last) r, t), (.finished, t), (.history (S.copy S.last) r, t)] =
      some (.settled (some (S.copy S.last)) false) ∧
    rereadDue (some (.settled (some (S.copy S.last)) false)) now grace = false := by
  have first : (∃ dirty, run s [(.history (S.copy S.last) r, t), (.finished, t)] = some (.settled (some (S.copy S.last)) dirty)) := by
    match s, h with
    | none, _ => exact ⟨false, by simp [run, step, withWholeCopy, unknown]⟩
    | some (.live x), h =>
      refine ⟨(withWholeCopy x (S.copy S.last) none t).dirty.isSome, ?_⟩
      simp only [run, step, Option.getD_some]
      rw [S.reread_copy t h]
    | some (.settled _ _), _ => exact ⟨false, rfl⟩
    | some (.deleted c), _ =>
      have := alive c rfl
      exact ⟨false, by simp [run, step, this, withWholeCopy, unknown]⟩
  refine ⟨first, ?_, rfl⟩
  obtain ⟨d, e⟩ := first
  have : run s [(.history (S.copy S.last) r, t), (.finished, t), (.history (S.copy S.last) r, t)] =
      run (run s [(.history (S.copy S.last) r, t), (.finished, t)]) [(.history (S.copy S.last) r, t)] := by
    rw [← run_append]; rfl
  rw [this, e]; rfl

end Server

end SyncProofs.Stream
