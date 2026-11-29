/-!
# Where the phone resumes the journal (`AgentCatalog.withHello`, `withBootstrap`, `apply`)

Cursors are ordered only within one unbroken stream. After a gap or a resync the phone takes the
cursor the server hands it (the stream's hello, the snapshot's), even when it sorts below the one
it held: after the cluster's cutover a quiet tenant's head is `00000000-0000-7000-8000-…`, below
every cursor from before. Within the stream, events only move it forward.

- `gap_adopts_lower`: a gap's hello replaces the held cursor, whatever their order.
- (f) `no_gap_loop`: after a gap and resync, the next connect resumes from a cursor the server
  handed out, so it is not another gap.
- `max_everywhere_loops`: a phone that kept its cursor monotone across streams would never take
  the server's lower cursor and would meet a gap on every connect.
- `event_never_lowers`: within one stream, an event never moves the cursor back.
-/

namespace HappySync.Cursor

/-- A cursor; `none` is no cursor, or the empty one (`""`, an agent inside an event, a snapshot
read while the cluster's event Redis was unreachable). Greater means later, within one stream. -/
abbrev C := Option Nat

inductive Op
  /-- The stream's first frame: `gap` (the cursor sent was lost), `resumed` (it was honoured). -/
  | hello (gap resumed : Bool) (c : C)
  /-- A snapshot read (`GET /v0/bootstrap/desktop`) and its `cursor`. -/
  | snapshot (c : C)
  /-- A journal event and its `cursor`. -/
  | event (c : C)
  deriving DecidableEq, Repr

/-- `c` when there is one, else what is held. -/
def adopt (c held : C) : C :=
  match c with
  | some x => some x
  | none => held

/-- The cursor after one frame or read. -/
def step (held : C) : Op → C
  | .hello gap resumed c => if resumed && !gap then held else adopt c held
  | .snapshot c => adopt c held
  | .event none => held
  | .event (some e) =>
    match held with
    | some h => if e > h then some e else some h
    | none => some e

def run (held : C) (ops : List Op) : C := ops.foldl step held

/-- The journal a server keeps: the cursors it can resume a stream from. -/
structure Journal where
  resumable : Nat → Bool

/-- A connect from `held` meets a gap: it names a cursor the journal can't resume. -/
def Journal.gap (J : Journal) : C → Bool
  | none => false
  | some c => !J.resumable c

/-- Every cursor the server hands out it can resume from (the server's side of the contract). -/
def Honest (J : Journal) (ops : List Op) : Prop :=
  ∀ op ∈ ops, match op with
    | .hello _ _ c | .snapshot c | .event c => ∀ x, c = some x → J.resumable x = true

def Fine (J : Journal) (c : C) : Prop := ∀ x, c = some x → J.resumable x = true

theorem gap_adopts (held : C) (c : Nat) (resumed : Bool) :
    step held (.hello true resumed (some c)) = some c := by
  cases resumed <;> rfl

theorem gap_adopts_lower (h c : Nat) (resumed : Bool) (_lower : c < h) :
    step (some h) (.hello true resumed (some c)) = some c := gap_adopts _ c resumed

theorem event_never_lowers (h e : Nat) : ∃ x, step (some h) (.event (some e)) = some x ∧ h ≤ x := by
  simp only [step]
  by_cases he : e > h
  · exact ⟨e, by rw [ite_eq_left he], Nat.le_of_lt he⟩
  · exact ⟨h, by rw [ite_eq_right he], Nat.le_refl _⟩

theorem step_fine {J : Journal} {held : C} {op : Op} (hh : Fine J held)
    (hop : match op with | .hello _ _ c | .snapshot c | .event c => ∀ x, c = some x → J.resumable x = true) :
    Fine J (step held op) := by
  intro x hx
  cases op with
  | hello gap resumed c =>
    simp only [step] at hx
    split at hx
    · exact hh x hx
    · cases c with
      | none => exact hh x hx
      | some y => obtain rfl := Option.some.inj hx; exact hop _ rfl
  | snapshot c =>
    cases c with
    | none => exact hh x hx
    | some y => obtain rfl := Option.some.inj hx; exact hop _ rfl
  | event c =>
    cases c with
    | none => exact hh x hx
    | some e =>
      cases held with
      | none => obtain rfl := Option.some.inj hx; exact hop _ rfl
      | some h =>
        simp only [step] at hx
        split at hx
        · obtain rfl := Option.some.inj hx; exact hop _ rfl
        · obtain rfl := Option.some.inj hx; exact hh _ rfl

theorem run_fine {J : Journal} : ∀ (held : C) (ops : List Op), Fine J held → Honest J ops → Fine J (run held ops)
  | _, [], hh, _ => hh
  | held, op :: ops, hh, hops => by
    simp only [run, List.foldl_cons]
    exact run_fine _ ops (step_fine hh (hops op List.mem_cons_self))
      (fun o ho => hops o (List.mem_cons_of_mem _ ho))

/-- **(f) No gap loop.** Whatever cursor the phone held, even one from before a cutover that
sorts above everything the server now hands out: after a gap's hello (which names the stream's
cursor) and whatever snapshot reads, hellos and events follow, the phone holds a cursor the
server handed out, so its next connect resumes instead of meeting another gap. -/
theorem no_gap_loop (J : Journal) (held : C) (resumed : Bool) (c : Nat) (ops : List Op)
    (hops : Honest J (.hello true resumed (some c) :: ops)) :
    J.gap (run held (.hello true resumed (some c) :: ops)) = false := by
  have h1 : run held (.hello true resumed (some c) :: ops) = run (some c) ops := by
    simp only [run, List.foldl_cons]
    rw [gap_adopts]
  have hc : Fine J (some c) := by
    intro x hx
    obtain rfl := Option.some.inj hx
    exact hops _ List.mem_cons_self _ rfl
  have hf := run_fine (some c) ops hc (fun o ho => hops o (List.mem_cons_of_mem _ ho))
  rw [h1]
  cases hr : run (some c) ops with
  | none => rfl
  | some x => simp [Journal.gap, hf x hr]

/-! A phone that kept its cursor monotone everywhere, not only within a stream. -/

def stepMax (held : C) : Op → C
  | .hello _ _ c | .snapshot c | .event c =>
    match held, c with
    | some h, some x => some (max h x)
    | none, c => c
    | h, none => h

/-- It never takes the server's lower cursor: from a pre-cutover cursor above every one the
server hands out, it meets a gap on every connect, forever. -/
theorem max_everywhere_loops (old : Nat) (J : Journal) (hJ : ∀ x, J.resumable x = true → x < old) :
    ∀ ops : List Op, Honest J ops → ops.foldl stepMax (some old) = some old ∧ J.gap (some old) = true := by
  have hold : J.resumable old = false := by
    cases h : J.resumable old with
    | false => rfl
    | true => exact absurd (hJ old h) (Nat.lt_irrefl _)
  intro ops
  induction ops with
  | nil => intro _; exact ⟨rfl, by simp [Journal.gap, hold]⟩
  | cons op ops ih =>
    intro hops
    have hrest := ih (fun o ho => hops o (List.mem_cons_of_mem _ ho))
    have hop := hops op List.mem_cons_self
    have hstep : stepMax (some old) op = some old := by
      cases op with
      | hello g r c =>
        cases c with
        | none => rfl
        | some x => simp only [stepMax]; rw [Nat.max_eq_left (Nat.le_of_lt (hJ x (hop x rfl)))]
      | snapshot c =>
        cases c with
        | none => rfl
        | some x => simp only [stepMax]; rw [Nat.max_eq_left (Nat.le_of_lt (hJ x (hop x rfl)))]
      | event c =>
        cases c with
        | none => rfl
        | some x => simp only [stepMax]; rw [Nat.max_eq_left (Nat.le_of_lt (hJ x (hop x rfl)))]
    simp only [List.foldl_cons, hstep]
    exact hrest

end HappySync.Cursor
