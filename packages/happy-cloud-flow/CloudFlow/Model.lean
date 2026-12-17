/-!
# Happy Cloud's connect flow

One state machine for every client (iOS, Android, desktop): from Happy Cloud's sign-in to a
server opened, or held on the waitlist. A client keeps one `Flow`, gives `step` every tap and
every answer from the network, runs the effects it returns, and draws `Flow.screen`. Nothing
else navigates.

The rules that keep it sound:

* **One wait, one ticket.** An effect that will answer later carries a ticket. A screen that
  waits holds the ticket it waits for. An answer with any other ticket changes nothing
  (`stale_ignored`): a reply to a screen the person left, or to an account they signed out of,
  cannot move, save or open anything.
* **Tickets are never reused** (`issued_fresh`), so an old answer never matches a new wait.
* **What is saved or opened comes only from `step`.** `keep` (a waitlisted server saved on the
  device) and `open` are effects of the step that took the answer; the network code never does
  either on its own. You're on the waitlist shows only once `keep` has answered that the
  sign-in is stored (`reserved_only_once_kept`).
* **Nothing is derived twice.** Whether the name form reserves or creates is `Home.waitlist` of
  the list just read (`Screen.form`), and where Back goes is whether that list has a server
  (`leave`). Neither is stored beside the list, so neither can disagree with it.
-/

namespace CloudFlow

/-- Names one effect waiting for its answer. -/
abbrev Ticket := Nat
abbrev Server := Nat
abbrev Name := Nat
/-- What an admission hands back for the server: the sign-in the device keeps. -/
abbrev Pass := Nat

/-- What a server says of the account: `GET /v0/server/access`. -/
inductive Access where
  | active | waitlisted | banned
  deriving DecidableEq, Repr, Inhabited

/-- One answer of `GET /v1/servers`: the account's servers, and whether a server it creates
now starts on the waitlist. Its email travels with it, so no screen shows another account's. -/
structure Home where
  waitlist : Bool
  servers : List Server
  deriving DecidableEq, Repr, Inhabited

/-- `h` with `s` in it: a server just made is in the list at once. -/
def Home.having (h : Home) (s : Server) : Home :=
  if s ∈ h.servers then h else { h with servers := h.servers ++ [s] }

/-- Why a name wasn't taken on. -/
inductive Problem where
  /-- Another account's. -/
  | taken
  /-- The API's own refusal: one server per account while the waitlist is on, an invalid name. -/
  | refused
  /-- Not answered: offline, a timeout. -/
  | failed
  deriving DecidableEq, Repr, Inhabited

/-- What is on screen. `home` is `none` only for a kept waitlisted server opened on its own
(the switcher's Waitlist row), where no account's list is under it. -/
inductive Screen where
  /-- Not on screen. -/
  | closed
  /-- The welcome, with its sign-in. -/
  | signedOut
  /-- Signed in, the list being read. -/
  | loading (t : Ticket)
  /-- Only a fresh, ordinary sign-in may ask for a first server. -/
  | loadingFirst (t : Ticket)
  | firstLoadFailed
  /-- The reserved first-server request, still over the loading screen. -/
  | starting (home : Home) (t : Ticket)
  /-- The list couldn't be read: Try again. -/
  | loadFailed
  /-- Your servers; `reload` while it is being read again. -/
  | list (home : Home) (reload : Option Ticket)
  /-- The name form: Reserve server handle, or Create your server (`Screen.form`). -/
  | naming (home : Home) (problem : Option Problem)
  /-- The name sent. -/
  | creating (home : Home) (name : Name) (t : Ticket)
  /-- Connecting: the server asked whether the account may use it. -/
  | connecting (home : Option Home) (server : Server) (t : Ticket)
  /-- Connecting: let in, the device signing in (the member's profile, if asked for). -/
  | entering (home : Option Home) (server : Server) (t : Ticket)
  /-- Connecting: on the waitlist, the sign-in being saved on the device. -/
  | keeping (home : Option Home) (server : Server) (t : Ticket)
  /-- Connecting didn't go through: Try again. -/
  | failed (home : Option Home) (server : Server)
  /-- You're on the waitlist; `asking` while the server is being asked again. -/
  | reserved (home : Option Home) (server : Server) (asking : Option Ticket)
  /-- This server is unavailable. -/
  | banned (home : Option Home) (server : Server)
  /-- The server is open; the flow is over. -/
  | entered (server : Server)
  deriving DecidableEq, Repr, Inhabited

/-- An answer from the network. Every effect with a ticket is answered exactly once, within
its time limit; a timeout is `failed`. -/
inductive Result where
  | home (h : Home)
  | created (s : Server)
  | rejected (p : Problem)
  | admitted (a : Access) (p : Pass)
  /-- The device is signed in to the server and the connection saved (`enter`), or the
  waitlisted server's sign-in is saved (`keep`). -/
  | ready
  | failed
  /-- The account's session ended. -/
  | expired
  deriving DecidableEq, Repr, Inhabited

inductive Event where
  /-- The flow comes on screen; `account`: a live session is held. -/
  | opened (account : Bool)
  /-- A kept waitlisted server's own screen (the switcher's row). -/
  | openedKept (s : Server)
  /-- The flow is taken off screen without a choice made: Close, another flow in its place. -/
  | dismissed
  | signedIn
  /-- A fresh sign-in outside an invite, re-authentication or server switch. -/
  | signedInForStarter
  | back
  /-- Try again. -/
  | retry
  | serverTapped (s : Server)
  /-- The list's +. -/
  | createTapped
  | submitted (n : Name)
  /-- Use another account. -/
  | anotherAccount
  /-- The account's session was found ended by something outside the flow's own effects: the
  name check as the person types. -/
  | sessionEnded
  /-- Time to ask again: the screen appeared, its timer fired, the app came back. -/
  | tick
  | answer (t : Ticket) (r : Result)
  deriving DecidableEq, Repr, Inhabited

inductive Effect where
  /-- `GET /v1/servers`. -/
  | load (t : Ticket)
  /-- `POST /v1/servers`; repeating it for a server the account made answers that server. -/
  | create (n : Name) (t : Ticket)
  /-- `POST /v1/servers` with the reserved `@starter`, never a user-entered name. -/
  | starter (t : Ticket)
  /-- A token for the server, then its answer: `admitted`, with the pass. -/
  | ask (s : Server) (t : Ticket)
  /-- Sign the device in with the pass and save the connection: `ready`. -/
  | enter (s : Server) (p : Pass) (t : Ticket)
  /-- Save the server on the device, waitlisted, with the pass: `ready` once it is stored
  where a restart finds it, `failed` when it couldn't be. -/
  | keep (s : Server) (p : Pass) (t : Ticket)
  /-- Open the server and end the flow. -/
  | «open» (s : Server)
  | signOut
  /-- Take the flow off screen. -/
  | close
  deriving DecidableEq, Repr, Inhabited

/-- The ticket an effect waits on. -/
def Effect.ticket : Effect → Option Ticket
  | .load t | .starter t | .create _ t | .ask _ t | .enter _ _ t | .keep _ _ t => some t
  | _ => none

structure Flow where
  screen : Screen
  /-- The next ticket to give out. -/
  next : Ticket
  deriving DecidableEq, Repr, Inhabited

def Flow.start : Flow := ⟨.closed, 0⟩

/-- The ticket a screen waits for. -/
def Screen.waits : Screen → Option Ticket
  | .loading t | .loadingFirst t | .starting _ t | .creating _ _ t | .connecting _ _ t | .entering _ _ t | .keeping _ _ t => some t
  | .list _ r => r
  | .reserved _ _ a => a
  | _ => none

/-- Which name form shows. -/
inductive Form where
  | reserve | create
  deriving DecidableEq, Repr

def Screen.form : Screen → Option Form
  | .naming h _ | .creating h _ _ => some (if h.waitlist then .reserve else .create)
  | _ => none

abbrev Out := Flow × List Effect

def go (f : Flow) (sc : Screen) (fx : List Effect := []) : Out := ({ f with screen := sc }, fx)

/-- A screen that waits, and the effect it waits for, under a new ticket. -/
def issue (f : Flow) (sc : Ticket → Screen) (fx : Ticket → Effect) : Out :=
  ({ screen := sc f.next, next := f.next + 1 }, [fx f.next])

/-- Back from a server's screen or the name form: the list where the account has a server,
read again as it shows; the sign-in where it has none; off screen for a kept server. -/
def leave (f : Flow) : Option Home → Out
  | none => go f .closed [.close]
  | some h =>
    if h.servers = [] then go f .signedOut [.signOut]
    else issue f (fun t => .list h (some t)) .load

/-- A list read: never an empty list, the name form in its place. -/
def listed (f : Flow) (h : Home) : Out :=
  if h.servers = [] then go f (.naming h none) else go f (.list h none)

/-- The answer the screen waits for. -/
def answered (f : Flow) (r : Result) : Out :=
  match r with
  | .expired => go f .signedOut [.signOut]
  | r =>
    match f.screen, r with
    | .loadingFirst _, .home h =>
      if h.servers = [] ∧ h.waitlist = false then issue f (.starting h) .starter else listed f h
    | .loadingFirst _, _ => go f .firstLoadFailed
    | .starting h _, .created s => issue f (.connecting (some (h.having s)) s) (.ask s)
    | .starting h _, .rejected _ => go f (.naming h none)
    -- A lost success can only be recovered by a read. Never send a second starter.
    | .starting _ _, _ => issue f .loading .load
    | .loading _, .home h => listed f h
    | .loading _, _ => go f .loadFailed
    | .list _ _, .home h => listed f h
    -- Not read again: the list stays as it was.
    | .list h _, _ => go f (.list h none)
    | .creating h _ _, .created s => issue f (.connecting (some (h.having s)) s) (.ask s)
    | .creating h _ _, .rejected p => go f (.naming h (some p))
    | .creating h _ _, _ => go f (.naming h (some .failed))
    | .connecting home s _, .admitted .active p => issue f (.entering home s) (.enter s p)
    | .connecting home s _, .admitted .waitlisted p => issue f (.keeping home s) (.keep s p)
    | .connecting home s _, .admitted .banned _ => go f (.banned home s)
    | .connecting home s _, _ => go f (.failed home s)
    | .entering _ s _, .ready => go f (.entered s) [.open s]
    | .entering home s _, _ => go f (.failed home s)
    -- Saved: only now is it You're on the waitlist.
    | .keeping home s _, .ready => go f (.reserved home s none)
    | .keeping home s _, _ => go f (.failed home s)
    | .reserved home s _, .admitted .active p => issue f (.entering home s) (.enter s p)
    | .reserved home s _, .admitted .banned _ => go f (.banned home s)
    -- Still waitlisted, or not answered: asked again on the next tick.
    | .reserved home s _, _ => go f (.reserved home s none)
    | _, _ => (f, [])

def step (f : Flow) : Event → Out
  | .opened account =>
    match f.screen with
    | .closed | .entered _ => if account then issue f .loading .load else go f .signedOut
    | _ => (f, [])
  | .openedKept s =>
    match f.screen with
    | .closed | .entered _ => issue f (fun t => .reserved none s (some t)) (.ask s)
    | _ => (f, [])
  | .dismissed => go f .closed
  | .signedInForStarter =>
    match f.screen with
    | .signedOut => issue f .loadingFirst .load
    | _ => (f, [])
  | .signedIn =>
    match f.screen with
    | .signedOut => issue f .loading .load
    | _ => (f, [])
  | .back =>
    match f.screen with
    | .closed | .entered _ => (f, [])
    | .signedOut => go f .closed [.close]
    | .loadingFirst _ | .firstLoadFailed | .starting _ _ | .loading _ | .loadFailed | .list _ _ => go f .signedOut [.signOut]
    | .naming h _ => leave f (some h)
    -- The name is the person's again; what the create answers now changes nothing.
    | .creating h _ _ => go f (.naming h none)
    | .connecting home _ _ | .entering home _ _ | .keeping home _ _ | .failed home _
    | .reserved home _ _ | .banned home _ => leave f home
  | .retry =>
    match f.screen with
    | .firstLoadFailed => issue f .loadingFirst .load
    | .loadFailed => issue f .loading .load
    | .failed home s => issue f (.connecting home s) (.ask s)
    | _ => (f, [])
  | .serverTapped s =>
    match f.screen with
    | .list h _ => if s ∈ h.servers then issue f (.connecting (some h) s) (.ask s) else (f, [])
    | _ => (f, [])
  | .createTapped =>
    match f.screen with
    | .list h _ => go f (.naming h none)
    | _ => (f, [])
  | .submitted n =>
    match f.screen with
    | .naming h _ => issue f (.creating h n) (.create n)
    | _ => (f, [])
  | .anotherAccount =>
    match f.screen with
    | .loadingFirst _ | .firstLoadFailed | .starting _ _ | .loading _ | .loadFailed | .list _ _ => go f .signedOut [.signOut]
    | _ => (f, [])
  | .sessionEnded =>
    match f.screen with
    | .loadingFirst _ | .firstLoadFailed | .starting _ _ | .loading _ | .loadFailed | .list _ _ | .naming _ _ | .creating _ _ _ =>
      go f .signedOut [.signOut]
    -- A kept server's own screen has no account under it.
    | .connecting (some _) _ _ | .entering (some _) _ _ | .keeping (some _) _ _
    | .failed (some _) _ | .reserved (some _) _ _ | .banned (some _) _ =>
      go f .signedOut [.signOut]
    | _ => (f, [])
  | .tick =>
    match f.screen with
    | .list h none => issue f (fun t => .list h (some t)) .load
    | .reserved home s none => issue f (fun t => .reserved home s (some t)) (.ask s)
    | _ => (f, [])
  | .answer t r => if f.screen.waits = some t then answered f r else (f, [])

/-- Every event of a trace, in order, with the effects of each. -/
def run (f : Flow) : List Event → Flow × List (List Effect)
  | [] => (f, [])
  | e :: es =>
    let (f', fx) := step f e
    let (f'', rest) := run f' es
    (f'', fx :: rest)

end CloudFlow
