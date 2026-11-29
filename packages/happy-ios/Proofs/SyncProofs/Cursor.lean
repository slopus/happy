/-!
# The stream's cursor across a gap (`SyncEngine.HelloCursors`)

The phone resumes the account's stream after `resume`, the last cursor it
took in, and holds `covered`, the cursor of the home read it holds: events
at or below it are already in that read. Cursors grow strictly, but only
within one unbroken journal: after a cutover, a Redis that lost its queue,
or a quiet tenant whose head is the zero UUIDv7, the server's new cursors may
sort below the old ones.

A server answers a resume after a cursor it still holds with `resumed`, and
any other with a fresh stream (`gap`, or no cursor asked) carrying its head.
The phone takes a fresh stream's cursor whatever its order, and a home read
whose cursor the fresh one sorts below no longer covers anything.
-/

namespace SyncProofs.Cursor

/-- The server's window: the cursors it can resume after, its head among them. -/
structure Server where
  holds : Nat → Bool
  head : Nat
  head_held : holds head = true

inductive Hello where
  | resumed
  /-- A fresh stream from `cursor` (`gap: true`, or nothing to resume). -/
  | fresh (cursor : Option Nat)
  deriving DecidableEq, Repr

def connect (S : Server) : Option Nat → Hello
  | some c => if S.holds c then .resumed else .fresh (some S.head)
  | none => .fresh (some S.head)

structure Client where
  resume : Option Nat := none
  covered : Option Nat := none
  deriving DecidableEq, Repr

/-- `HelloCursors.taking`: the fresh stream's cursor replaces the one held,
even when it sorts lower; a read held from past it covers nothing now. -/
def hello (c : Client) : Hello → Client
  | .resumed => c
  | .fresh h =>
    { resume := h,
      covered := match h, c.covered with
        | some h, some r => if h < r then none else some r
        | _, r => r }

/-- A frame taken in: the next resume is after it. -/
def frame (c : Client) (id : Nat) : Client := { c with resume := some id }

/-- One reconnect: ask, then take the hello. -/
def reconnect (S : Server) (c : Client) : Client := hello c (connect S c.resume)

def iter (f : Client → Client) : Nat → Client → Client
  | 0, c => c
  | n + 1, c => f (iter f n c)

/-- **(f) The server's cursor is taken.** After a gap, or a fresh stream,
the next resume is after the cursor the server handed out, whatever its
order against the one held. -/
theorem fresh_cursor_taken (c : Client) (h : Option Nat) : (hello c (.fresh h)).resume = h := rfl

/-- **(f) No gap loop.** Once a reconnect has taken the server's answer,
the next one resumes, as long as the server still holds what it handed out
and the frames since. -/
theorem reconnect_then_resumes (S : Server) (c : Client) :
    connect S (reconnect S c).resume = .resumed := by
  unfold reconnect
  cases hr : c.resume with
  | none => simp [connect, hello, S.head_held]
  | some x =>
    by_cases hx : S.holds x = true
    · simp [connect, hx, hello, hr]
    · simp [connect, hx, hello, S.head_held]

theorem frames_keep_resuming (S : Server) (c : Client) (ids : List Nat) (held : ∀ i ∈ ids, S.holds i = true)
    (ok : connect S c.resume = .resumed) :
    connect S (ids.foldl frame c).resume = .resumed := by
  induction ids generalizing c with
  | nil => exact ok
  | cons i rest ih =>
    simp only [List.foldl_cons]
    apply ih (frame c i) (fun j hj => held j (List.mem_cons_of_mem i hj))
    simp [frame, connect, held i (List.mem_cons_self ..)]

/-- Every reconnect after the first resumes: at most one gap per change
of the server's window. -/
theorem at_most_one_gap (S : Server) (c : Client) (n : Nat) :
    connect S (iter (reconnect S) (n + 1) c).resume = .resumed :=
  reconnect_then_resumes S _

/-- What the production bug did: keeping the cursor monotone (the larger
of the held one and the server's) never takes a head that sorts lower, so
every reconnect is a gap again, forever. -/
def helloMax (c : Client) : Hello → Client
  | .resumed => c
  | .fresh h => { c with resume := max c.resume h }

def reconnectMax (S : Server) (c : Client) : Client := helloMax c (connect S c.resume)

theorem max_policy_loops (S : Server) (x : Nat) (lower : S.head < x) (lost : S.holds x = false) (c : Client)
    (hc : c.resume = some x) (n : Nat) : connect S (iter (reconnectMax S) n c).resume = .fresh (some S.head) := by
  have keep : ∀ n, (iter (reconnectMax S) n c).resume = some x := by
    intro n
    induction n with
    | zero => exact hc
    | succ n ih =>
      simp only [iter, reconnectMax, ih, connect, lost, helloMax]
      simp [Nat.max_def]; omega
  rw [keep n]; simp [connect, lost]

/-- After the server's cursors went back, nothing is skipped as already
read until a read of the new journal lands. -/
theorem reset_skips_nothing (c : Client) (h r : Nat) (hc : c.covered = some r) (lower : h < r) :
    (hello c (.fresh (some h))).covered = none := by
  simp [hello, hc, lower]

/-- On a journal that only grows, a read held stays as it was. -/
theorem ordered_keeps_cover (c : Client) (h r : Nat) (hc : c.covered = some r) (le : r ≤ h) :
    (hello c (.fresh (some h))).covered = some r := by
  simp [hello, hc, Nat.not_lt.mpr le]

end SyncProofs.Cursor
