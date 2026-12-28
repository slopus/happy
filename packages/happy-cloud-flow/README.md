# Happy Cloud's connect flow

One state machine for iOS, Android and desktop: from Happy Cloud's sign-in to a server opened,
or held on the waitlist. It is a Lean 4 model with proofs, and vectors every client replays.
No Mathlib, no `sorry`, no axioms beyond Lean's own.

```sh
./check.sh          # builds the proofs, checks their axioms, checks the vectors are current
lake exe vectors    # rewrites vectors/cloud_flow.json
```

iOS, Android and desktop each run a port of it. The model is the source of truth: a change to
the flow starts here, and a client that disagrees with the vectors is wrong.

## Why

Each client ran this flow as screens that moved each other from network callbacks, checking by
hand after every wait whether the answer still mattered. Adding one flag (`server_waitlist`)
cost eight bugs and their fixes a dozen more, nearly all one bug: a late answer acting on a
screen or an account that had moved on. Here that cannot be written.

## How a client uses it

- It keeps one `Flow` and has one pure function, `step(flow, event) → (flow, effects)`, ported
  from [`CloudFlow/Model.lean`](CloudFlow/Model.lean) line for line.
- Every tap and every network answer is an event. Nothing else changes the flow.
- It runs the effects `step` returns, and draws `flow.screen`. Screens never navigate each other.
- Its tests replay [`vectors/cloud_flow.json`](vectors/cloud_flow.json) against its `step`.

## Browsing servers across accounts

The welcome screen and **Add Server** show the same directory when accounts are saved. After
regular sign-in, return to that directory with the new account included. With no saved accounts,
show the usual welcome choices. Invites, scans and pairing requests keep their own destinations.

Each saved account gets a section. Read `GET /v1/servers` with that account's session and show
all its memberships, including servers this device has never opened. Load sections independently.
One slow request, failed request or expired session should leave every other section usable.
Discard an answer if the account was removed, its session replaced or its `account.id` differs
from the caller's. Browsing alone must never create a server or start an onboarding chat.

On a signed-in phone, an account with no servers has no creation action. If all accounts are
empty, the only setup action is to scan the pairing QR shown by Happy Desktop. Keep recovery
actions for failed or expired sessions. A pending or failed read cannot establish that a
directory is empty. Desktop can create a server and show the code that links a phone to it.
Pairing does not transfer an in-progress onboarding session between devices.

A row identifies **deployment, directory account ID and server ID**. For example, if both Work
and Personal belong to Studio, each section has a Studio row. Tapping Work's row opens Studio
with the Work membership, even if Personal is currently connected. An account's name, username
and email can change or be absent. None identifies the session or the row.

The directory sits outside `Flow`. A tap selects the owner and the action together. The
connection flow below handles one owner's server, creation or waitlist at a time. Back and
Close leave the saved accounts available. The model's `signOut` effect clears its selection.
An explicit **Sign out** removes that account's session and its own server connections from
the device. Connections added independently, including QR-only profiles, stay in place.

The app stores each account's refresh token securely, replaces it on rotation and renews the
session independently of the picker. A network failure leaves that session saved for retry.
An expired or revoked refresh grant requires signing in again.

## Screens

| Screen | Shows | Waits for |
| --- | --- | --- |
| `closed` | nothing: the flow is off screen | |
| `signedOut` | the welcome, with its sign-in | |
| `loading` | signed in, the list being read | the list |
| `loadFailed` | the list couldn't be read: Try again | |
| `list` | Your servers | the list read again, while it is |
| `naming` | **Reserve server handle** or **Create your server** | |
| `creating` | the name sent | the create |
| `creatingChat` | no server and the onboarding chat on: a temporary server being made | the create |
| `chatting` | the server's onboarding chat, full screen (its transcript and input are the chat's own, outside the flow) | |
| `connecting` | Connecting: the server asked whether the account may use it | the server's answer |
| `entering` | Connecting: let in, the device signing in (the member's profile, if asked for) | the sign-in |
| `keeping` | Connecting: on the waitlist, the sign-in being saved on the device | the save |
| `failed` | connecting didn't go through: Try again | |
| `reserved` | You're on the waitlist | the server's answer, while it is asked |
| `banned` | This server is unavailable | |
| `entered` | nothing: the server is open, the flow is over | |

Two things are never stored, so they can never disagree with the list:

- **Which name form shows** is `waitlist` of the list just read: on, Reserve server handle; off,
  Create your server. An account with no server and the list's + read the same value.
- **Where Back goes** is whether that list has a server: the list if it has, the sign-in if it
  has none, off screen for a kept server opened from the switcher. From a chat, the sign-in when
  the list has nothing but open chats (the list would only open the chat again).

The onboarding chat (happy-cluster `docs/onboarding-chat.md`): `Home` carries `chat` (the
list's `onboarding_chat`) and `chats` (its servers whose `onboarding_chat_open`). A list read
with no server and `chat` on, or the list's + with `chat` on, asks for a temporary server
(`createChat`) and shows its chat (`chat` is per account: the operator decides whether accounts
that have servers get it); a
refused or unanswered one is the name form, with why. A list of nothing but open chats shows the
first one's chat; a list with others shows the list, where tapping an open chat's row opens it.
Complete (`chatCompleted`, with the server under its real name) connects to it as to any server.

## Events

| Event | From |
| --- | --- |
| `opened(account)`, `openedKept(server)`, `dismissed` | the flow coming on screen (with a live session or not), a kept waitlisted server's row in the switcher, Close |
| `signedIn`, `anotherAccount` | the sign-in finishing, Use another account |
| `sessionEnded` | the session found ended outside the flow's own effects: the name check as the person types |
| `back`, `retry` | Back, Try again |
| `serverTapped(server)`, `createTapped`, `submitted(name)` | a row, the list's +, the name form's button |
| `chatCompleted(server)` | the chat's Complete answered, with the server under its real name |
| `tick` | time to ask again: the screen appeared, its timer fired, the app came back |
| `answer(ticket, result)` | the network: `home`, `created`, `rejected`, `admitted(access, pass)`, `ready`, `failed`, `expired` |

## Effects

| Effect | Does | Answers |
| --- | --- | --- |
| `load(ticket)` | `GET /v1/servers` | `home`, `failed`, `expired` |
| `create(name, ticket)` | `POST /v1/servers` | `created`, `rejected`, `failed`, `expired` |
| `createChat(ticket)` | `POST /v1/servers {onboarding_chat: true}` | `created`, `rejected`, `failed`, `expired` |
| `ask(server, ticket)` | a token for the server, then the server's own answer | `admitted(access, pass)`, `failed`, `expired` |
| `enter(server, pass, ticket)` | signs the device in with the pass, the profile if asked for, the connection saved | `ready`, `failed` |
| `keep(server, pass, ticket)` | saves the server on the device, waitlisted, with the pass | `ready` once it is stored where a restart finds it, `failed` |
| `open(server)` | opens the server and ends the flow | |
| `signOut` | clears the picker selection | |
| `close` | takes the flow off screen | |

## What is proved

All in [`CloudFlow/Proofs.lean`](CloudFlow/Proofs.lean), for every screen, event and answer.

| Theorem | Rule |
| --- | --- |
| `stale_ignored` | An answer nobody waits for changes nothing and does nothing: a reply to a screen the person left, to an account they signed out of, or to an earlier ask. |
| `issued_fresh`, `fresh_run` | No two effects share a ticket, so an old answer never matches a new wait. |
| `answer_ends_wait`, `answer_progress` | Every awaited answer, a failure as much as a success, ends its wait. A create is at most three answers from a screen that waits for nothing. |
| `back_leaves`, `dismissed_closes` | Back goes somewhere from every screen, and Close works from every screen, whether or not the network ever answers. There is no dead end. |
| `same_form`, `same_form_reloaded` | An account with no server, a list that comes back empty and the list's + show the same name form for the same answer. |
| `form_never_decides` | What the server answers decides what happens after the name is sent, never the form shown: a reserve that comes back active goes in, a plain create that comes back waitlisted is the waitlist. |
| `create_only_on_submit` | Only the name form's button makes a server. Try again, Back and the waitlist never do. |
| `createChat_only_when_on` | A temporary server is asked for only while the list says the chat is on for the account: by the list read with no server, or by +. Never by Try again or Back. |
| `made_is_listed`, `back_to_the_list` | A server just made is in the list at once, and Back from any of its screens is that list: never the sign-in, never the form to make it again. |
| `reserved_only_once_kept` | You're on the waitlist shows only after the awaited answer that the sign-in is stored on the device. A save that failed is Try again, never the waitlist. |
| `keep_only_on_waitlisted_answer` | A server is saved as waitlisted only in the step that takes the server's awaited answer that it is: never by a late reply, never after it answered active. |
| `enter_only_when_let_in`, `open_only_when_ready` | The device signs in only with the pass of the answer that let it in (no second token), and a server opens only on the awaited answer that the device is in. |
| `signOut_only_when_asked` | Only Back, Use another account or an ended session can clear the picker selection. |

## What the model asks of the code around it

**Of the client's driver and network code**

- Every effect with a ticket is answered exactly once, within a time limit. A timeout is
  `failed`, and so is a cancelled or thrown one. `enter` has a limit too: its clock stops only
  while it waits on the person (the profile).
- It never saves a waitlisted server or opens one on its own: only `keep` and `open` do. `keep`
  answers `ready` only after the sign-in is stored where a restart finds it.
- It never reads the account or the waitlist setting anywhere but `load`.
- **An answer nobody waits for changes nothing the person can see.** Work whose ticket is no
  longer awaited is cancelled where it can be. What it fetched (a server's name, a picture, an
  email, a remembered sign-in) is written only when `step` accepted its answer, never as it
  arrives, and what it reports to analytics is what the person saw.
- **The flow is told the moment the person leaves a screen**: Back as the pop begins, not when
  it ends; `dismissed` when the flow's screens are taken down whole.
- **While something outside the flow covers its screen** (an invite, the scanner, set up Happy
  on my machine, a sheet), the driver holds answers and ticks and gives them to `step` when the
  flow's screen is on top again. Nothing moves, saves or opens under or over what the person is
  looking at.
- A read outside the flow that finds the session ended (the name check) sends `sessionEnded`.
  It is held while the flow is covered like any answer, and it speaks only for the sign-in it
  was started under: after another sign-in began, its result is dropped.
- **`expired` and `sessionEnded` say the Happy Cloud account's session ended**, the one the
  flow acts as. A kept server whose own sign-in ended is not that: its `ask` answers `failed`,
  and the app shows the server as it shows any kept server signed out, with a way to sign in
  again that comes before "You're on the waitlist". It never signs out an account. A sign-in
  still being restored after a start has not ended: the `ask` waits for it. A client may renew
  the server's sign-in quietly instead, but only as the account that got it, which it checks
  again, with the ticket, as it asks for the token; the simple answer is preferred.
- **What is held belongs to the account it was asked for.** When the account changes while the
  flow is covered (an invite signs someone else in), what was held is dropped and the flow
  loads again for the account there now: `dismissed`, then `opened`, from every screen that
  has a list under it, a server's included. Only a kept server's own screen stays.
- **A write made for an answer is the last thing before the answer**: the ticket and the cover
  are checked again right before it, after every wait, not once at the start. The same holds
  for a request sent and a screen put up for a ticket.
- **Covered is not abandoned.** Work for a ticket still awaited waits for the cover to go and
  then goes on; only work whose ticket is no longer awaited is dropped.
- **The same account signing in again is not another account**: its screens stay, and what
  was held for it stays, since it is that account's. Only the old session's refusals go: a call
  refused because the session it was sent under was replaced is asked again under the new one,
  inside the same effect and its limit, and an `expired` held from before the new sign-in is
  not given but asked again likewise. A refused call made nothing, so asking again is safe,
  a create included. If asking again cannot be done, the answer is `failed`, never `expired`.
  An account that cannot be told to be the same is another account.
- **A call that answered in time has answered.** Its result is taken when it arrives; what a
  cover delays is giving it to `step`.
- **One limit for one ticket.** It counts the time its calls are out and the time it waits
  uncovered. Time spent held before a call under a cover is the person's, and is not counted:
  the work goes on when the cover goes. Asking again (a refused call under a new session, a
  read that failed and is read again) spends the same limit and never starts it over.
- **A read that could not be made is not an answer about what it reads.** A sign-in that could
  not be read is neither ended nor stored: the read is made again inside the limit, and what
  is known right before a request or a removal is sent decides it, not what was known when the
  wait began.
- **Until a new sign-in is known to be the same account, it is another one**: nothing of the
  old account is live on screen (a plain loading screen while nothing else covers the flow),
  and no write is sent or sent again. What tells the newest read of who is signed in from an
  older one is never reused or reset.
- **A randomized test of the driver** runs the real driver and `step` over a network whose
  every call the test settles later, in any order, with taps, covers, account changes and
  limits between them, and checks these rules after every move. The clients' ordering bugs
  were all found by a reviewer doing this by hand. Its checks read what the network was sent
  and as whom, what storage holds when read back, and which server is really open, never the
  driver's own fields; a call's result is fixed when it is sent, not when it is settled; a run
  ends uncovered and settled with the person on their server; it fails when a kind of move was
  never made; and a list of deliberate breaks, each of which it must catch, is kept beside it.
- **A late answer undoes nothing a later attempt did.** An attempt that cleans up after itself
  (a sign-in it saved, a server it added) does so only while it still owns what it made: once a
  retry or an invite has taken the same sign-in up, the older attempt leaves it alone, also
  after the flow closed.
- Taking the cover away and putting the next screen up is one move: the flow's screen is never
  on top in between, so nothing held is let go by a screen the person never saw.

**Of the server**

- `GET /v1/servers` answers the account's servers, `server_waitlist` and the `account` profile
  together. Check the returned account ID against the selected account before using this list.
- `POST /v1/servers` is safe to repeat: for a name the account already made, it answers that
  server. Today it answers "name taken".

## Vectors

`vectors/cloud_flow.json` holds traces from `Flow.start`, each step with its event, its effects
and the flow after it.

- `scenarios`: 38 named traces, one for each way the flow went wrong before it had a model or
  in the first clients built on it (a late list, a previous account's answer, a first server
  made but not connected, a plain create that comes back waitlisted, a save that fails, a
  waitlist left before it answers, a ban, a session ending).
- `random`: 200 traces of 50 taps and answers in any order: awaited, late and never asked for.

Servers, names and passes are numbers; a client maps them to its own values.

## Not in the model

- Provider sign-in, saved sessions, the grouped directory, invites and the scanner.
  They start or leave this flow but have their own screens.
- What a screen looks like, and the text typed into the name form, which belongs to the form:
  no late answer replaces the form, so it is never lost.
- The name check as the person types.
