import Lean.Data.Json
import CloudFlow

/-!
`lake exe vectors` writes `vectors/cloud_flow.json`: traces of `CloudFlow.step` from
`Flow.start`, with the effects and the flow after every event. Each client replays them
against its own `step`, so iOS, Android and desktop cannot drift from the model or from
each other.

- `scenarios`: named traces, one for each way the flow went wrong before it had a model, or
  in the first clients built on it.
- `random`: traces of taps and answers in any order, awaited, late and unasked for.

The generator is deterministic: the same toolchain always writes the same file.
-/

open Lean (Json)
open CloudFlow

/-! ## A deterministic generator -/

structure Gen where
  seed : UInt64

def Gen.next (g : Gen) : Nat × Gen :=
  let s := g.seed * 6364136223846793005 + 1442695040888963407
  ((s >>> 33).toNat, ⟨s⟩)

abbrev GenM := StateM Gen

def below (n : Nat) : GenM Nat := modifyGet fun g =>
  let (x, g) := g.next
  (if n = 0 then 0 else x % n, g)

def chance (percent : Nat) : GenM Bool := do return (← below 100) < percent

def pick {α : Type} [Inhabited α] (xs : List α) : GenM α := do return xs[← below xs.length]!

/-! ## Encoding -/

def natJson (n : Nat) : Json := Json.num n

def optJson {α : Type} (f : α → Json) : Option α → Json
  | some a => f a
  | none => Json.null

def homeJson (h : Home) : Json :=
  Json.mkObj [("waitlist", Json.bool h.waitlist), ("servers", Json.arr (h.servers.map natJson).toArray),
    ("chat", Json.bool h.chat), ("chats", Json.arr (h.chats.map natJson).toArray)]

def problemJson : Problem → Json
  | .taken => "taken"
  | .refused => "refused"
  | .failed => "failed"

def accessJson : Access → Json
  | .active => "active"
  | .waitlisted => "waitlisted"
  | .banned => "banned"

def formJson : Form → Json
  | .reserve => "reserve"
  | .create => "create"

def screenJson (s : Screen) : Json :=
  let form := optJson formJson s.form
  match s with
  | .closed => Json.mkObj [("screen", "closed")]
  | .signedOut => Json.mkObj [("screen", "signedOut")]
  | .loading t => Json.mkObj [("screen", "loading"), ("ticket", natJson t)]
  | .loadFailed => Json.mkObj [("screen", "loadFailed")]
  | .list h r => Json.mkObj [("screen", "list"), ("home", homeJson h), ("reload", optJson natJson r)]
  | .naming h p =>
    Json.mkObj [("screen", "naming"), ("home", homeJson h), ("form", form),
      ("problem", optJson problemJson p)]
  | .creating h n t =>
    Json.mkObj [("screen", "creating"), ("home", homeJson h), ("form", form), ("name", natJson n),
      ("ticket", natJson t)]
  | .creatingChat h t =>
    Json.mkObj [("screen", "creatingChat"), ("home", homeJson h), ("ticket", natJson t)]
  | .chatting h s =>
    Json.mkObj [("screen", "chatting"), ("home", homeJson h), ("server", natJson s)]
  | .connecting h s t =>
    Json.mkObj [("screen", "connecting"), ("home", optJson homeJson h), ("server", natJson s),
      ("ticket", natJson t)]
  | .entering h s t =>
    Json.mkObj [("screen", "entering"), ("home", optJson homeJson h), ("server", natJson s),
      ("ticket", natJson t)]
  | .keeping h s t =>
    Json.mkObj [("screen", "keeping"), ("home", optJson homeJson h), ("server", natJson s),
      ("ticket", natJson t)]
  | .failed h s =>
    Json.mkObj [("screen", "failed"), ("home", optJson homeJson h), ("server", natJson s)]
  | .reserved h s a =>
    Json.mkObj [("screen", "reserved"), ("home", optJson homeJson h), ("server", natJson s),
      ("asking", optJson natJson a)]
  | .banned h s =>
    Json.mkObj [("screen", "banned"), ("home", optJson homeJson h), ("server", natJson s)]
  | .entered s => Json.mkObj [("screen", "entered"), ("server", natJson s)]

def flowJson (f : Flow) : Json :=
  Json.mkObj [("screen", screenJson f.screen), ("next", natJson f.next)]

def resultJson : Result → Json
  | .home h => Json.mkObj [("type", "home"), ("home", homeJson h)]
  | .created s => Json.mkObj [("type", "created"), ("server", natJson s)]
  | .rejected p => Json.mkObj [("type", "rejected"), ("problem", problemJson p)]
  | .admitted a p => Json.mkObj [("type", "admitted"), ("access", accessJson a), ("pass", natJson p)]
  | .ready => Json.mkObj [("type", "ready")]
  | .failed => Json.mkObj [("type", "failed")]
  | .expired => Json.mkObj [("type", "expired")]

def eventJson : Event → Json
  | .opened account => Json.mkObj [("type", "opened"), ("account", Json.bool account)]
  | .openedKept s => Json.mkObj [("type", "openedKept"), ("server", natJson s)]
  | .dismissed => Json.mkObj [("type", "dismissed")]
  | .signedIn => Json.mkObj [("type", "signedIn")]
  | .back => Json.mkObj [("type", "back")]
  | .retry => Json.mkObj [("type", "retry")]
  | .serverTapped s => Json.mkObj [("type", "serverTapped"), ("server", natJson s)]
  | .createTapped => Json.mkObj [("type", "createTapped")]
  | .submitted n => Json.mkObj [("type", "submitted"), ("name", natJson n)]
  | .chatCompleted s => Json.mkObj [("type", "chatCompleted"), ("server", natJson s)]
  | .anotherAccount => Json.mkObj [("type", "anotherAccount")]
  | .sessionEnded => Json.mkObj [("type", "sessionEnded")]
  | .tick => Json.mkObj [("type", "tick")]
  | .answer t r => Json.mkObj [("type", "answer"), ("ticket", natJson t), ("result", resultJson r)]

def effectJson : Effect → Json
  | .load t => Json.mkObj [("type", "load"), ("ticket", natJson t)]
  | .create n t => Json.mkObj [("type", "create"), ("name", natJson n), ("ticket", natJson t)]
  | .createChat t => Json.mkObj [("type", "createChat"), ("ticket", natJson t)]
  | .ask s t => Json.mkObj [("type", "ask"), ("server", natJson s), ("ticket", natJson t)]
  | .enter s p t =>
    Json.mkObj [("type", "enter"), ("server", natJson s), ("pass", natJson p), ("ticket", natJson t)]
  | .keep s p t =>
    Json.mkObj [("type", "keep"), ("server", natJson s), ("pass", natJson p), ("ticket", natJson t)]
  | .open s => Json.mkObj [("type", "open"), ("server", natJson s)]
  | .signOut => Json.mkObj [("type", "signOut")]
  | .close => Json.mkObj [("type", "close")]

/-- A trace from `Flow.start`: each event, its effects, the flow after it. -/
def traceJson (events : List Event) : Json × Flow := Id.run do
  let mut f := Flow.start
  let mut steps : Array Json := #[]
  for e in events do
    let (f', fx) := step f e
    steps := steps.push (Json.mkObj [("event", eventJson e),
      ("effects", Json.arr (fx.map effectJson).toArray), ("flow", flowJson f')])
    f := f'
  return (Json.arr steps, f)

/-! ## Named scenarios -/

/-- No server, the waitlist off. -/
def none₀ : Home := { waitlist := false, servers := [] }
/-- No server, the waitlist on. -/
def none₁ : Home := { waitlist := true, servers := [] }
/-- Two servers, the waitlist off. -/
def two₀ : Home := { waitlist := false, servers := [1, 2] }
/-- Two servers, the waitlist on. -/
def two₁ : Home := { waitlist := true, servers := [1, 2] }

/-- No server, the chat on, the waitlist off. -/
def chat₀ : Home := { waitlist := false, servers := [], chat := true }
/-- No server, the chat on, the waitlist on. -/
def chat₁ : Home := { waitlist := true, servers := [], chat := true }
/-- One temporary server, its chat open. -/
def open₁ : Home := { waitlist := false, servers := [17], chat := true, chats := [17] }
/-- Two servers and a third whose chat is open. -/
def mixed : Home := { waitlist := false, servers := [1, 2, 17], chat := true, chats := [17] }

def signIn : List Event := [.opened false, .signedIn]

def scenarios : List (String × String × List Event) := [
  ("chat_first_server",
    "No server, the chat on: a temporary server, its chat, Complete names it; connected under that name and opened.",
    signIn ++ [.answer 0 (.home chat₀), .answer 1 (.created 17), .chatCompleted 23,
      .answer 2 (.admitted .active 40), .answer 3 .ready]),
  ("chat_first_server_waitlist",
    "The chat on and the waitlist on: the chat first, then the named server kept on the waitlist.",
    signIn ++ [.answer 0 (.home chat₁), .answer 1 (.created 17), .chatCompleted 23,
      .answer 2 (.admitted .waitlisted 40), .answer 3 .ready]),
  ("chat_refused_falls_back_to_the_form",
    "The temporary server is refused, or not answered: the name form, with why.",
    signIn ++ [.answer 0 (.home chat₁), .answer 1 (.rejected .refused), .back, .signedIn,
      .answer 2 (.home chat₀), .answer 3 .failed, .submitted 7, .answer 4 (.created 19)]),
  ("chat_reopened",
    "Back from the chat of the only server signs out; signing in again opens the same chat, never another server.",
    signIn ++ [.answer 0 (.home chat₀), .answer 1 (.created 17), .back, .signedIn,
      .answer 2 (.home open₁), .chatCompleted 23, .answer 3 (.admitted .active 40)]),
  ("chat_from_the_list",
    "A list with an open chat: tapping it opens the chat; Back is the list; another server connects as before.",
    signIn ++ [.answer 0 (.home mixed), .serverTapped 17, .back, .answer 1 (.home mixed),
      .serverTapped 1, .answer 2 (.admitted .active 40)]),
  ("chat_from_plus",
    "Servers already, the chat on for this account: + makes a temporary server and opens its chat; Complete connects.",
    signIn ++ [.answer 0 (.home { waitlist := false, servers := [1, 2], chat := true }), .createTapped,
      .answer 1 (.created 17), .chatCompleted 23, .answer 2 (.admitted .active 40)]),
  ("plus_without_chat",
    "Servers already, the chat off for this account: + is the name form, as before.",
    signIn ++ [.answer 0 (.home two₀), .createTapped, .submitted 7]),
  ("chat_left_while_creating",
    "Back while the temporary server is being made: its late answer opens no chat.",
    signIn ++ [.answer 0 (.home chat₀), .back, .answer 1 (.created 17), .signedIn,
      .answer 2 (.home open₁)]),
  ("first_server_plain",
    "No server, waitlist off: Create your server, made, let in, opened.",
    signIn ++ [.answer 0 (.home none₀), .submitted 7, .answer 1 (.created 17),
      .answer 2 (.admitted .active 40), .answer 3 .ready]),
  ("first_server_waitlist",
    "No server, waitlist on: Reserve server handle, kept on the device, asked until let in.",
    signIn ++ [.answer 0 (.home none₁), .submitted 7, .answer 1 (.created 17),
      .answer 2 (.admitted .waitlisted 40), .answer 3 .ready, .tick,
      .answer 4 (.admitted .waitlisted 41), .tick, .answer 5 (.admitted .active 42),
      .answer 6 .ready]),
  ("plus_plain",
    "The list's +, waitlist off: the same Create your server an account with none gets.",
    signIn ++ [.answer 0 (.home two₀), .createTapped, .submitted 7, .answer 1 (.created 17),
      .answer 2 (.admitted .active 40), .answer 3 .ready]),
  ("plus_waitlist",
    "The list's +, waitlist on: the same Reserve server handle, kept; Back is the list.",
    signIn ++ [.answer 0 (.home two₁), .createTapped, .submitted 7, .answer 1 (.created 17),
      .answer 2 (.admitted .waitlisted 40), .answer 3 .ready, .back,
      .answer 4 (.home { waitlist := true, servers := [1, 2, 17] })]),
  ("plain_create_comes_back_waitlisted",
    "The list said the waitlist was off, the server says waitlisted: the waitlist, kept.",
    signIn ++ [.answer 0 (.home none₀), .submitted 7, .answer 1 (.created 17),
      .answer 2 (.admitted .waitlisted 40), .answer 3 .ready, .tick,
      .answer 4 (.admitted .active 41), .answer 5 .ready]),
  ("reserve_comes_back_active",
    "The list said the waitlist was on, the server lets the account in: straight in.",
    signIn ++ [.answer 0 (.home none₁), .submitted 7, .answer 1 (.created 17),
      .answer 2 (.admitted .active 40), .answer 3 .ready]),
  ("made_but_not_connected",
    "The first server is made, then connecting fails twice: Try again asks the server and never makes it again; Back is a list that has it.",
    signIn ++ [.answer 0 (.home none₀), .submitted 7, .answer 1 (.created 17), .answer 2 .failed,
      .retry, .answer 3 (.admitted .active 40), .answer 4 .failed, .back,
      .answer 5 (.home { waitlist := false, servers := [17] }), .serverTapped 17, .answer 6 (.admitted .active 41),
      .answer 7 .ready]),
  ("name_refused_then_taken",
    "A name the API refuses, one that is taken, one that didn't go through: the form stays, with why.",
    signIn ++ [.answer 0 (.home none₁), .submitted 7, .answer 1 (.rejected .refused),
      .submitted 8, .answer 2 (.rejected .taken), .submitted 9, .answer 3 .failed, .submitted 9,
      .answer 4 (.created 19), .answer 5 (.admitted .waitlisted 40), .answer 6 .ready]),
  ("late_list_keeps_the_form",
    "The list is being read again when + is tapped: its late answer doesn't take the form's place.",
    signIn ++ [.answer 0 (.home two₀), .tick, .createTapped, .answer 1 (.home { waitlist := true, servers := [1, 2, 3] }),
      .submitted 7, .answer 2 (.created 17)]),
  ("previous_account_answers_late",
    "Signed out and in again while the first account's list is on its way: its answer is nobody's.",
    signIn ++ [.back, .signedIn, .answer 0 (.home two₁), .answer 1 (.home none₀)]),
  ("join_left_before_it_answers",
    "A server tapped, then Back: its late waitlisted answer keeps nothing, its late let-in opens nothing.",
    signIn ++ [.answer 0 (.home two₀), .serverTapped 1, .back, .answer 1 (.admitted .waitlisted 40),
      .answer 2 (.home two₀), .serverTapped 2, .back, .answer 3 (.admitted .active 41)]),
  ("waitlist_left_before_it_answers",
    "On the waitlist, asked, then Back: let in late, nothing opens over the list.",
    signIn ++ [.answer 0 (.home two₁), .serverTapped 1, .answer 1 (.admitted .waitlisted 40),
      .answer 2 .ready, .tick, .back, .answer 3 (.admitted .active 41), .answer 4 (.home two₁)]),
  ("entering_left_before_it_is_ready",
    "Let in, signing in, then Back: the late ready opens nothing.",
    signIn ++ [.answer 0 (.home two₀), .serverTapped 1, .answer 1 (.admitted .active 40), .back,
      .answer 2 .ready]),
  ("banned_while_waiting",
    "On the waitlist, then banned: its screen, and Back is the list.",
    signIn ++ [.answer 0 (.home two₁), .serverTapped 2, .answer 1 (.admitted .waitlisted 40),
      .answer 2 .ready, .tick, .answer 3 (.admitted .banned 0), .tick, .back]),
  ("banned_at_once",
    "A banned server tapped: its screen, nothing kept.",
    signIn ++ [.answer 0 (.home two₀), .serverTapped 2, .answer 1 (.admitted .banned 0)]),
  ("session_ends",
    "The session ends under the list's reload, the create and the waitlist's ask: the sign-in each time.",
    signIn ++ [.answer 0 (.home two₁), .tick, .answer 1 .expired, .signedIn, .answer 2 (.home none₁),
      .submitted 7, .answer 3 .expired, .signedIn, .answer 4 (.home two₁), .serverTapped 1,
      .answer 5 (.admitted .waitlisted 40), .answer 6 .ready, .tick, .answer 7 .expired]),
  ("list_cannot_be_read",
    "The list fails, Try again, fails, then loads; a failed reload leaves the list as it was.",
    signIn ++ [.answer 0 .failed, .retry, .answer 1 .failed, .retry, .answer 2 (.home two₀), .tick,
      .answer 3 .failed, .tick, .answer 4 (.home two₁)]),
  ("last_server_gone",
    "The list read again comes back empty: the name form takes its place, and Back signs out.",
    signIn ++ [.answer 0 (.home two₁), .tick, .answer 1 (.home none₁), .back]),
  ("kept_server_from_the_switcher",
    "A kept waitlisted server's own screen: asked as it opens, let in, opened; no account, so nothing is kept again.",
    [.openedKept 5, .answer 0 (.admitted .waitlisted 40), .tick, .answer 1 .failed, .tick,
      .answer 2 (.admitted .active 41), .answer 3 .ready]),
  ("kept_server_closed",
    "A kept waitlisted server's screen, Back: off screen, nobody signed out.",
    [.openedKept 5, .back, .answer 0 (.admitted .active 40)]),
  ("closed_while_creating",
    "Close while the name is on its way: its late answer does nothing; opened again, the list is read.",
    signIn ++ [.answer 0 (.home none₀), .submitted 7, .dismissed, .answer 1 (.created 17),
      .opened true, .answer 2 (.home { waitlist := false, servers := [17] }), .serverTapped 17,
      .answer 3 (.admitted .active 40), .answer 4 .ready]),
  ("create_taken_back",
    "Back while the name is on its way: the form again; the late answer does nothing; the name sent again is the same server.",
    signIn ++ [.answer 0 (.home none₀), .submitted 7, .back, .answer 1 (.created 17), .submitted 7,
      .answer 2 (.created 17), .answer 3 (.admitted .active 40), .answer 4 .ready]),
  ("taps_that_do_nothing",
    "Taps a screen doesn't offer, and answers nobody asked for, change nothing.",
    signIn ++ [.createTapped, .serverTapped 1, .submitted 3, .retry, .tick, .answer 5 .ready,
      .answer 0 (.home two₀), .serverTapped 9, .submitted 3, .retry, .signedIn, .opened true,
      .openedKept 1, .answer 0 (.home none₁)]),
  ("save_fails",
    "On the waitlist, but the sign-in couldn't be saved: Try again, never You're on the waitlist; saved the second time.",
    signIn ++ [.answer 0 (.home two₁), .serverTapped 1, .answer 1 (.admitted .waitlisted 40),
      .answer 2 .failed, .retry, .answer 3 (.admitted .waitlisted 41), .answer 4 .ready]),
  ("left_while_saving",
    "Back while the waitlisted sign-in is being saved: the list; the late answer shows no waitlist.",
    signIn ++ [.answer 0 (.home two₁), .serverTapped 1, .answer 1 (.admitted .waitlisted 40), .back,
      .answer 2 .ready, .answer 3 (.home two₁)]),
  ("name_check_finds_the_session_ended",
    "The name check finds the session ended while the form is up: the sign-in, then the form again.",
    signIn ++ [.answer 0 (.home none₁), .sessionEnded, .signedIn, .answer 1 (.home none₁),
      .submitted 7, .sessionEnded, .answer 2 (.created 17)]),
  ("session_ended_under_a_kept_server",
    "A kept server's own screen has no account: the account's session ending changes nothing there.",
    [.openedKept 5, .sessionEnded, .answer 0 (.admitted .waitlisted 40)]),
  ("another_account_while_loading",
    "Use another account while the list loads, and again when it can't be read.",
    signIn ++ [.anotherAccount, .answer 0 (.home two₀), .signedIn, .answer 1 .failed,
      .anotherAccount]),
  ("another_account",
    "Use another account from the list, then a different account's list.",
    signIn ++ [.answer 0 (.home two₀), .anotherAccount, .signedIn, .answer 1 (.home none₁)]),
  ("opened_again_after_entering",
    "A server opened, then Happy Cloud opened again with the session still held.",
    signIn ++ [.answer 0 (.home two₀), .serverTapped 1, .answer 1 (.admitted .active 40),
      .answer 2 .ready, .opened true, .answer 3 (.home two₀)])
]

/-! ## Random traces -/

def genHome : GenM Home := do
  let waitlist ← chance 50
  let servers ← pick [[], [], [1], [1, 2], [2, 3], [1, 2, 3]]
  let chat ← chance 40
  let chats ← if chat then pick [[], [], servers.take 1, servers.drop 1] else pure []
  return { waitlist, servers, chat, chats }

def genAccess : GenM Access := pick [.active, .waitlisted, .waitlisted, .banned]

/-- What the screen's own effect would answer, most of the time. -/
def genFitting (s : Screen) : GenM Result := do
  if ← chance 8 then return .expired
  if ← chance 15 then return .failed
  match s with
  | .loading _ | .list _ _ => return .home (← genHome)
  | .creating _ n _ =>
    if ← chance 25 then return .rejected (← pick [.taken, .refused]) else return .created (10 + n)
  | .creatingChat _ _ =>
    if ← chance 20 then return .rejected (← pick [.refused, .failed]) else return .created (20 + (← below 3))
  | .connecting _ _ _ | .reserved _ _ _ => return .admitted (← genAccess) (← below 50)
  | .entering _ _ _ | .keeping _ _ _ => return .ready
  | _ => return .failed

def genAny : GenM Result := do
  match ← below 7 with
  | 0 => return .home (← genHome)
  | 1 => return .created (← below 4)
  | 2 => return .rejected (← pick [.taken, .refused, .failed])
  | 3 => return .admitted (← genAccess) (← below 50)
  | 4 => return .ready
  | 5 => return .failed
  | _ => return .expired

/-- Something the screen offers. -/
def genOffered (s : Screen) : GenM Event := do
  match s with
  | .closed | .entered _ => if ← chance 80 then return .opened (← chance 60) else return .openedKept (← below 4)
  | .signedOut => return .signedIn
  | .loadFailed => return .retry
  | .list h _ =>
    match ← below 6 with
    | 0 | 1 | 2 => return .serverTapped (← pick (h.servers ++ [0]))
    | 3 | 4 => return .createTapped
    | _ => return .tick
  | .naming _ _ => return .submitted (← below 3)
  | .chatting _ _ => if ← chance 70 then return .chatCompleted (30 + (← below 3)) else return .back
  | .failed _ _ => return .retry
  | .reserved _ _ _ => return .tick
  | _ => return .back

def genAnything : GenM Event := do
  match ← below 16 with
  | 15 => return .chatCompleted (← below 4)
  | 14 => return .sessionEnded
  | 0 => return .opened (← chance 50)
  | 1 => return .openedKept (← below 4)
  | 2 => return .dismissed
  | 3 | 4 => return .signedIn
  | 5 => return .back
  | 6 => return .retry
  | 7 | 8 => return .serverTapped (← below 4)
  | 9 => return .createTapped
  | 10 | 11 => return .submitted (← below 3)
  | 12 => return .anotherAccount
  | _ => return .tick

def genEvent (f : Flow) : GenM Event := do
  let roll ← below 100
  -- The awaited answer, usually the kind its effect gives, sometimes any kind at all.
  if roll < 50 then
    match f.screen.waits with
    | some t => return .answer t (← if ← chance 85 then genFitting f.screen else genAny)
    | none => pure ()
  -- A late answer, or one never asked for.
  if roll < 58 then return .answer (← below (f.next + 2)) (← genAny)
  -- A tap the screen offers, or any tap at all.
  if roll < 88 then genOffered f.screen else genAnything

def randomTrace (length : Nat) : GenM Json := do
  let mut f := Flow.start
  let mut events : Array Event := #[]
  for _ in [0:length] do
    let e ← genEvent f
    events := events.push e
    f := (step f e).1
  return (traceJson events.toList).1

def randomTraces : GenM (List Json) := do
  let mut traces := []
  for _ in [0:200] do traces := traces ++ [← randomTrace 50]
  return traces

def main : IO Unit := do
  let named := scenarios.map fun (name, what, events) =>
    Json.mkObj [("name", name), ("what", what), ("steps", (traceJson events).1)]
  let (random, _) := randomTraces.run ⟨20261209⟩
  IO.FS.createDirAll "vectors"
  IO.FS.writeFile "vectors/cloud_flow.json"
    ((Json.mkObj [("scenarios", Json.arr named.toArray), ("random", Json.arr random.toArray)]).compress
      ++ "\n")
  IO.println s!"vectors: {named.length} scenarios, {random.length} random traces"
