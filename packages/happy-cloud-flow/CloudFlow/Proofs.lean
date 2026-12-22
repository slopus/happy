import CloudFlow.Model

/-!
# What the flow guarantees

Each theorem is one of the rules the clients broke before there was a model. They hold for
every screen, every event and every answer, in any order.
-/

namespace CloudFlow

/-- A ticket a screen waits for was given out earlier. -/
def Flow.Fresh (f : Flow) : Prop :=
  match f.screen.waits with
  | some t => t < f.next
  | none => True

/-- `s` is one of the list's servers, where there is a list. -/
def under : Option Home → Server → Prop
  | some h, s => s ∈ h.servers
  | none, _ => True

/-- A server's screen over an account's list is one of that list's servers. -/
def Screen.Listed : Screen → Prop
  | .connecting home s _ | .entering home s _ | .keeping home s _ | .failed home s
  | .reserved home s _ | .banned home s => under home s
  | .chatting h s => s ∈ h.servers
  | _ => True

/-- How many answers a screen is from letting the person act again. -/
def Screen.busy : Screen → Nat
  | .creating _ _ _ => 3
  | .loading _ | .connecting _ _ _ => 2
  | .creatingChat _ _ | .entering _ _ _ | .keeping _ _ _ => 1
  | _ => 0

/-- On screen: every screen but the two the flow ends on. -/
def Screen.shown : Screen → Bool
  | .closed | .entered _ => false
  | _ => true

theorem Home.mem_having (h : Home) (s : Server) : s ∈ (h.having s).servers := by
  unfold Home.having
  split <;> simp_all

theorem Home.mem_chatting (h : Home) (s : Server) : s ∈ (h.chatting s).servers := by
  simp [Home.chatting, Home.mem_having]

theorem Home.mem_renamed (h : Home) (s s' : Server) : s' ∈ (h.renamed s s').servers := by
  simp [Home.renamed]

/-- One step unfolded. -/
macro "flow_simp" : tactic =>
  `(tactic| simp_all [step, answered, go, issue, leave, leaveChat, listed, Screen.waits,
      Screen.form, Screen.Listed, under, Screen.busy, Screen.shown, Effect.ticket, Flow.Fresh,
      Home.mem_having, Home.mem_chatting, Home.mem_renamed])

/-- One concrete case: unfold the step, split what it leaves undecided (an empty list or
not, a server in the list or not), then read the screen it reaches. -/
macro "flow_auto" : tactic =>
  `(tactic| ((try simp_all [step, answered, go, issue, leave, leaveChat, listed]) <;> (repeat' split) <;>
      intros <;> (try subst_vars) <;> (try flow_simp) <;> (try (simp only [Ticket] at *; omega))))

/-- One step, taken apart by its event, its screen and, for an answer, what it says. -/
macro "flow_cases" f:ident e:ident : tactic =>
  `(tactic| (
    obtain ⟨sc, n⟩ := $f
    rcases $e:ident with _ | _ | _ | _ | _ | _ | _ | _ | _ | _ | _ | _ | _ | ⟨t', r⟩
    rotate_right
    · by_cases hw : Screen.waits sc = some t'
      · rcases r with _ | _ | _ | ⟨a, p⟩ | _ | _ | _
        all_goals try cases a
        all_goals (cases sc <;> flow_auto)
      · simp [step, hw]
        try flow_auto
    all_goals (cases sc <;> flow_auto)))

/-- The awaited answer, taken apart by what it says and the screen it reaches. -/
macro "answer_cases" f:ident r:ident : tactic =>
  `(tactic| (
    obtain ⟨sc, n⟩ := $f
    rcases $r:ident with _ | _ | _ | ⟨a, p⟩ | _ | _ | _
    all_goals try cases a
    all_goals (cases sc <;> flow_auto)))

/-! ## Late answers -/

/-- An answer nobody waits for changes nothing and does nothing: a reply to a screen the
person left, to an account they signed out of, or to an earlier ask of the same screen. -/
theorem stale_ignored (f : Flow) (t : Ticket) (r : Result) (h : f.screen.waits ≠ some t) :
    step f (.answer t r) = (f, []) := by
  simp [step, h]

/-- A ticket given out is the flow's next, which then moves on: no two effects ever share
one, so an old answer never matches a new wait. -/
theorem issued_fresh (f : Flow) (e : Event) (x : Effect) (t : Ticket) :
    x ∈ (step f e).2 → x.ticket = some t → t = f.next ∧ (step f e).1.next = f.next + 1 := by
  flow_cases f e

theorem next_mono (f : Flow) (e : Event) : f.next ≤ (step f e).1.next := by
  flow_cases f e

/-- What a screen waits for was given out before, after any step. -/
theorem fresh_step (f : Flow) (e : Event) (h : f.Fresh) : (step f e).1.Fresh := by
  flow_cases f e

theorem fresh_start : Flow.start.Fresh := by
  simp [Flow.start, Flow.Fresh, Screen.waits]

theorem fresh_run (f : Flow) (es : List Event) (h : f.Fresh) : (run f es).1.Fresh := by
  induction es generalizing f with
  | nil => simpa [run] using h
  | cons e es ih => simpa [run] using ih (step f e).1 (fresh_step f e h)

/-- Whatever the awaited answer says, that wait is over: the screen never goes on waiting
for a ticket that has been answered. -/
theorem answer_ends_wait (f : Flow) (t : Ticket) (r : Result) (hf : f.Fresh)
    (hw : f.screen.waits = some t) : (step f (.answer t r)).1.screen.waits ≠ some t := by
  answer_cases f r

/-! ## Nobody is held -/

/-- Every answer to a busy screen, a failure as much as a success, brings it nearer to
done: a create is at most three answers from a screen that waits for nothing, and a list
read with no server at most two from the chat. -/
theorem answer_progress (f : Flow) (t : Ticket) (r : Result) (hw : f.screen.waits = some t) :
    0 < f.screen.busy → (step f (.answer t r)).1.screen.busy < f.screen.busy := by
  answer_cases f r

/-- Back always goes somewhere, from every screen, whether or not the network ever
answers: there is no dead end. -/
theorem back_leaves (f : Flow) : f.screen.shown = true → (step f .back).1.screen ≠ f.screen := by
  obtain ⟨sc, n⟩ := f
  cases sc <;> flow_auto

/-- Close takes the flow off screen from anywhere, signing nobody out. -/
theorem dismissed_closes (f : Flow) : step f .dismissed = ({ f with screen := .closed }, []) := rfl

/-! ## One name form -/

/-- The form is the list's own `waitlist`, never a value kept beside it. -/
theorem form_of_naming (h : Home) (p : Option Problem) :
    (Screen.naming h p).form = some (if h.waitlist then .reserve else .create) := rfl

/-- An account with no server and the list's + show the same form for the same answer. -/
theorem same_form (n n' : Ticket) (t : Ticket) (r : Option Ticket) (h₁ h₂ : Home)
    (hw : h₁.waitlist = h₂.waitlist) (he : h₁.servers = []) (hc : h₁.chat = false)
    (hc₂ : h₂.chat = false) :
    (step ⟨.loading t, n⟩ (.answer t (.home h₁))).1.screen.form
      = (step ⟨.list h₂ r, n'⟩ .createTapped).1.screen.form := by
  simp [step, answered, go, listed, Screen.waits, Screen.form, he, hw, hc, hc₂]

/-- A list read again that comes back empty gives way to the same form too. -/
theorem same_form_reloaded (n n' : Ticket) (t : Ticket) (r : Option Ticket) (h h₁ h₂ : Home)
    (hw : h₁.waitlist = h₂.waitlist) (he : h₁.servers = []) (hc : h₁.chat = false)
    (hc₂ : h₂.chat = false) :
    (step ⟨.list h (some t), n⟩ (.answer t (.home h₁))).1.screen.form
      = (step ⟨.list h₂ r, n'⟩ .createTapped).1.screen.form := by
  simp [step, answered, go, listed, Screen.waits, Screen.form, he, hw, hc, hc₂]

/-- What the server answers after the name is sent decides alone what happens next: the
form that was shown changes nothing. A reserve that comes back active goes in; a plain
create that comes back waitlisted is the waitlist, kept. -/
theorem form_never_decides (h h' : Home) (name : Name) (t n : Ticket) (r : Result) :
    (step ⟨.creating h name t, n⟩ (.answer t r)).2
      = (step ⟨.creating h' name t, n⟩ (.answer t r)).2 := by
  cases r <;> simp [step, answered, go, issue, Screen.waits]

/-! ## What is made, kept and opened -/

/-- A server is made only by the name form's own button. Try again, Back, the list and the
waitlist never make one, so a server that exists is never made twice. -/
theorem create_only_on_submit (f : Flow) (e : Event) (name : Name) (t : Ticket) :
    .create name t ∈ (step f e).2 → ∃ h p, f.screen = .naming h p ∧ e = .submitted name := by
  flow_cases f e

/-- A temporary server is asked for only while the list says the chat is on for the account:
by the awaited list read that has no server, or by the list's +. Never by Try again or Back. -/
theorem createChat_only_when_on (f : Flow) (e : Event) (t : Ticket) :
    .createChat t ∈ (step f e).2 →
      (∃ t' h, f.screen.waits = some t' ∧ e = .answer t' (.home h) ∧ h.servers = [] ∧
        h.chat = true) ∨
      (∃ h r, f.screen = .list h r ∧ e = .createTapped ∧ h.chat = true) := by
  flow_cases f e

/-- A server is saved as waitlisted only in the step that takes the server's own awaited
answer that it is, with the pass that answer brought: never by a late reply, and never once
it has answered active. -/
theorem keep_only_on_waitlisted_answer (f : Flow) (e : Event) (s : Server) (p : Pass)
    (t : Ticket) :
    .keep s p t ∈ (step f e).2 →
      ∃ home t', f.screen = .connecting home s t' ∧ e = .answer t' (.admitted .waitlisted p) := by
  flow_cases f e

/-- A server opens only in the step that takes the awaited answer that the device is in. -/
theorem open_only_when_ready (f : Flow) (e : Event) (s : Server) :
    .open s ∈ (step f e).2 → ∃ home t, f.screen = .entering home s t ∧ e = .answer t .ready := by
  flow_cases f e

/-- The device signs in to a server only on the awaited answer that let it in, with that
answer's pass: no second token is asked for. -/
theorem enter_only_when_let_in (f : Flow) (e : Event) (s : Server) (p : Pass) (t : Ticket) :
    .enter s p t ∈ (step f e).2 →
      ∃ t', f.screen.waits = some t' ∧ e = .answer t' (.admitted .active p) := by
  flow_cases f e

/-- You're on the waitlist shows only once the server's sign-in is stored on the device:
the screen comes from the awaited answer that the save is done, from the server's own row
(saved before), or was there already. A save that failed is Try again, never the waitlist. -/
theorem reserved_only_once_kept (f : Flow) (e : Event) (home : Option Home) (s : Server)
    (a : Option Ticket) :
    (step f e).1.screen = .reserved home s a →
      (∃ t, f.screen = .keeping home s t ∧ e = .answer t .ready) ∨ e = .openedKept s
        ∨ ∃ a', f.screen = .reserved home s a' := by
  flow_cases f e

/-- Nobody is signed out by surprise: only Back, Use another account, or the session found
ended (by the awaited answer, or by the name check). -/
theorem signOut_only_when_asked (f : Flow) (e : Event) :
    .signOut ∈ (step f e).2 →
      e = .back ∨ e = .anotherAccount ∨ e = .sessionEnded
        ∨ ∃ t, f.screen.waits = some t ∧ e = .answer t .expired := by
  flow_cases f e

/-! ## A made server is never lost -/

theorem listed_step (f : Flow) (e : Event) (h : f.screen.Listed) : (step f e).1.screen.Listed := by
  flow_cases f e

theorem listed_start : Flow.start.screen.Listed := by simp [Flow.start, Screen.Listed]

theorem listed_run (f : Flow) (es : List Event) (h : f.screen.Listed) :
    (run f es).1.screen.Listed := by
  induction es generalizing f with
  | nil => simpa [run] using h
  | cons e es ih => simpa [run] using ih (step f e).1 (listed_step f e h)

/-- The server just made is in the list under its screens at once. -/
theorem made_is_listed (h : Home) (name : Name) (t n : Ticket) (s : Server) :
    ∃ h', (step ⟨.creating h name t, n⟩ (.answer t (.created s))).1.screen
        = .connecting (some h') s n ∧ s ∈ h'.servers :=
  ⟨h.having s, by simp [step, answered, issue, Screen.waits], h.mem_having s⟩

/-- Back from any screen of a server over an account's list is that list, read again:
never the sign-in, and never the name form to make the same server a second time. -/
theorem back_to_the_list (f : Flow) (h : Home) (s : Server) (hl : f.screen.Listed)
    (hs : (∃ t, f.screen = .connecting (some h) s t) ∨ (∃ t, f.screen = .entering (some h) s t)
      ∨ (∃ t, f.screen = .keeping (some h) s t) ∨ f.screen = .failed (some h) s ∨ (∃ a, f.screen = .reserved (some h) s a)
      ∨ f.screen = .banned (some h) s) :
    step f .back = (⟨.list h (some f.next), f.next + 1⟩, [.load f.next]) := by
  obtain ⟨sc, n⟩ := f
  have ne : ∀ {s : Server} {l : List Server}, s ∈ l → l ≠ [] := by
    intro s l hm hn; simp [hn] at hm
  rcases hs with ⟨t, rfl⟩ | ⟨t, rfl⟩ | ⟨t, rfl⟩ | rfl | ⟨a, rfl⟩ | rfl <;>
    simp_all [step, leave, issue, Screen.Listed, under, ne hl]

end CloudFlow
