# Offline first

The app opens on the last state it saw, with no network, and every action
a person takes shows at once, is kept on the phone, and goes to the
server or computer when it can. This covers both account kinds: a paired
computer ("agent", `SyncEngine` over Tailcat) and a Happy account
("legacy", `LegacySyncEngine` over the relay server).

## Rules

1. **Read from disk first.** Every screen draws from what is kept on the
   phone; the network only brings diffs. No screen waits for a request to
   draw something it has drawn before.
2. **Every action is optimistic and durable.** It is applied locally in
   the same step that writes it to the account's outbox, before anything
   is sent. Killing the app at any point after the tap keeps the action.
3. **Sent in the background, in order, with backoff.** Delivery runs off
   the main thread once the account is reachable, retries transient
   failures at 1, 2, 4 … 30 seconds, and is idempotent: each action has a
   client ID sent as the server's `mutationId` where the route takes one,
   and every other route it uses sets a state (read, archived, a name), so
   sending it twice has one effect.
4. **Pending wins.** Until an action is acknowledged or definitively
   refused, it is laid over whatever the server or computer says, so a
   stale snapshot, event or bootstrap read never flickers the old state
   back.
5. **A refusal rolls back, quietly.** A definitive refusal (a 4xx other
   than 408/429, or the computer's or machine's own refusal) drops the
   action and its overlay, so the server's state shows again, and the
   screen says why in a subtle notice. "Already done" (404 on archive,
   leave or delete) counts as done.
6. **One per thing.** A newer action on the same thing replaces an older
   one still waiting (rename twice sends the last name; archive then
   unarchive sends unarchive). An acknowledgement only removes the exact
   action it answers, never a newer one queued meanwhile.

## The intent outbox

`IntentOutbox` (`Sources/HappyCore/Sync/IntentOutbox.swift`) is the one
implementation of these rules for both account kinds. Each account keeps
its rows in its own database. The agent's local state is the overlay laid
from the rows themselves; the legacy account writes the row first and its
`session` change second, and every launch makes `session.archiving` agree
with the rows, so a kill between the two still keeps the row out:

| Account kind | Database | Table |
| --- | --- | --- |
| Agent | `Application Support/Agents/<account>/direct.sqlite` (`SyncStorage`) | `intent`, migration `direct-v3-intents` |
| Legacy | `Application Support/Happy/accounts/<id>/…sqlite` (`LocalStore`) | `intent`, migration `v8-intents` |

An `Intent` is `{ id, kind, target, value, createdAt, attempts,
nextAttemptAt }`. `id` is the idempotency key. `kind` + `target` is the
slot: one row per slot (`archive` and `unarchive` share one). `value` is
what the action carries (a title, answers).

- `enqueue` writes the row (replacing the slot's older one) and publishes
  the pending list; the account applies it as an overlay at once.
- Delivery takes due rows oldest first, one at a time, through the
  account's `deliver` closure. Success deletes the row by `id`; a thrown
  `IntentRefusal` deletes it and publishes a rejection; anything else
  bumps `attempts` and `nextAttemptAt` and moves on, so one unreachable
  machine never holds back another chat's read.
- The owner turns delivery on only once the account is verified live
  (agent: after the bootstrap read; legacy: socket connected,
  `LegacySyncEngine.setConnected`), and off on pause, background and
  sign-out.
- `attempt(id)` sends one now whether or not the account is said to be
  reachable, for a screen that waits on the answer (legacy archive, leave
  and delete; agent question answers), and says `taken`, `refused(why)`
  or `waiting`. Waiting means the action stands and goes later: the
  screen moves on as if it were done.
- `verdict(id, within:)` and `outcome(id)` wait for an answer; nothing on
  the main thread waits on them.
- Each rejection says whether someone waiting on it was told (`heard`).
  One nobody heard (sent after a relaunch, or once back online) is said
  by the account's home: the agent home's notice row, the legacy home's
  alert. Either way the row is back by then.

Messages keep their own outboxes, which predate this one and already
follow the same rules with more to them (attachments, uploads, order
within a chat): `outbox` in `direct.sqlite` (agent,
`SyncEngine.drainMessages`) and `outbox` + `attachment` in `LocalStore`
(legacy, `LegacySyncEngine.flushOutbox`). Settings have theirs too
(`pendingSetting`, both kinds).

## What is covered

| Action | Agent | Legacy |
| --- | --- | --- |
| Mark a chat read (opening it) | intent `read`: the home dot and counters clear at once, kept through relaunch and stale reads, `POST /v0/agents/:id/read` | local only: `session.unread` is this phone's own (`markSessionRead`), nothing to send |
| Send a message | message outbox (existing), pending bubble, in order | message outbox (existing), "Sending…", in order, `dependsOn` |
| Rename a task or bot | intent `rename`, title shown at once | — (no rename in the legacy app) |
| Archive a task, bot or subtask | intent `archive` | intent `archive`: `session.archiving` kept through relaunch while it waits; one try now (`killSession`, else the server), the rest when the socket is back |
| Leave a task / Surface | intent `leave`; one for a cluster's vault from an older app takes it out of the sidebar | intent `leave` (`leaveTask` RPC) |
| Edit a document Surface | every change kept at once in `documents/<surfaceId>/`, sent in batches under a mutation ID a retry repeats, the rest sent on reconnect or after a relaunch with or without the editor open (`DocumentSync`, docs/DOCUMENT-EDITOR.md) | — |
| Rename a Happy Agent's Surface | intent `rename`, kind `surface` (`PATCH /v0/surfaces/:id`) | — |
| Change a todo list (add, edit, check off, move, delete, restore) | intents `todo.create`, `todo.text`, `todo.status`, `todo.move`, one slot per todo and kind: shown at once over the list (`TodoReducer.overlay`), a todo's changes sent in the order made, the intent ID as the mutation ID and the todo ID as a creation's retry key; one the computer already has is dropped unsent; a 409 takes the computer's todo and sends the change again over it (3 tries, as desktop); any other 4xx is undone with a notice (`TodoLibrary`) | — |
| See a Feed entry, Mark All Read | intents `feed.seen` (one slot per subject, `through` the entry's cursor) and `feed.readAll`: the dot and the count go at once (`FeedLibrary`), kept through a relaunch, the computer's answer closing the held entries; an older daemon's 404 counts as done, any other 4xx is dropped quietly | — (no Feed) |
| Delete a session | — (no delete for agent work) | intent `delete`: gone here at once, a list read meanwhile doesn't bring it back (`LocalStore.deletePending`); refused, a full pass of the list brings it back |
| Settings (mute, hide projects, Prioritizing, …) | `pendingSetting` (existing) | `pendingSettings` (existing) |
| Permission mode / model | the dock's pick is kept locally and sent with the next message | kept in `composerState`, sent with the next message |
| Answer a question | intent `answer` (mutation ID), the form shows its answer while it waits | — RPC to the machine; see below |
| Task / bot made by its first message | `NewTask` (mutation ID, existing): made on send, retried with the message | — |
| Disconnect / sign out | gone at once, the next agent open in the same call; nothing to send (device tokens can't revoke themselves); the rest after, kept in `Happy/removals.json` across a kill (docs/accounts.md) | gone at once, the next account open once its store is; the push token's removal queued (`PushUnregisterQueue`, retried until the server answers); the rest after, kept in `Happy/removals.json` |

Not covered yet, and why:

- Legacy permission answers and question answers are RPCs to the machine
  that asked, through the relay; the machine drops a request it no
  longer holds, so a queued answer can arrive after the turn moved on.
  They stay online-only with an error, until the CLI accepts answers by
  request ID after a reconnect.
- Agent sidebar edits (move, fold, sections) are optimistic with three
  retries under one mutation ID (`Store.edit`) but not kept across a
  relaunch.
- A legacy bot's or task's archive and a task's leave need its machine.
  While the socket is up, a machine that doesn't answer is a refusal, as
  before. With the socket down, it is this phone that can't reach it, so
  the action waits.
- Legacy rename, pin and unarchive: the legacy app has none.
- The Feed's Following (follow, mute) and peeking are online only, as on
  desktop: they act on the computer's subscriptions, which nothing on
  the phone lays a pending change over yet.

## What is kept per account kind

| | Agent (`Agents/<account>/`) | Legacy (`Happy/accounts/<id>/`) |
| --- | --- | --- |
| Home lists | `direct.sqlite` checkpoint `desktop` (bootstrap + cursor), `snapshot.json` (sidebar document, spaces, bots, tasks, Surfaces) | `LocalStore` `session`, `machine`, `project` |
| Chats | checkpoint `conversation:<agentId>`: every loaded message | `message` table, `chatHistory` paging state |
| Profiles, team members | bootstrap `profile`, checkpoint `users` | `accountProfile` |
| Avatars and pictures | `pictures/` (`OfflineFile.keepPicture`) | `session.avatar` descriptor + `AttachmentPictures` |
| Artifact metadata | checkpoint `artifacts`, one catalog per account held by its engine, deleted ones kept as tombstones (`?includeDeleted=true`) so the Feed can still name them | — |
| Feed | checkpoint `feed`: the newest 200 entries (references only: no title, picture or text), the unread count and its cursor, and whether the computer keeps a feed | — |
| What only the Feed names | checkpoint `feed-lookups`: agents, team users, projects, workspaces, artifacts and todos the bootstrap doesn't hold, read by ID (`FeedLookups`), read again on their events and after a gap | — |
| A cluster's vaults | checkpoint `vaults` (made the first time from the vaults kept in `desktop`) | — |
| Surfaces, todo lists | checkpoints `surface-catalog` and `todos:<surfaceId>`: each list opened, its deleted ones once shown, and the names of who added them | — |
| Documents opened | `documents/<surfaceId>/`: the Yjs replica, local changes since, the batch on its way (`DocumentKeep`) | — |
| Media | `media/` (`MediaStore`, docs/media.md) | `media/` beside `files/` |
| Drafts | `drafts` in the offline folder | `draft`, `composerState` |
| Pending actions | `intent`, `outbox`, `pendingSetting` | `intent`, `outbox`, `attachment`, `pendingSettings` |

Removing the account removes its folder, pending actions included.

## Schema and migrations

Migrations only add: a new table, or a column with a default. No migration
rewrites or drops what an earlier version kept, so an update opens on
everything the previous build saved, pending sends included.

- `SyncStorage`: `direct-v1` (checkpoint, setting, pendingSetting),
  `direct-v2-outbox`, `direct-v3-intents` (`intent(slot TEXT PRIMARY KEY,
  id TEXT UNIQUE, value BLOB, createdAt INTEGER)`).
- `LocalStore` (`Schema.swift`): `v1` … `v7-private-avatars`,
  `v8-intents` (the same `intent` table).
- `LocalStore` resets live-only state at launch (`thinking`, a `sending`
  outbox row back to `queued`); `archiving` is reset only for sessions
  with no pending archive intent.

## Conflicts and duplicates

- **Server state vs pending action**: pending wins (rule 4). An
  acknowledged action stays laid over what was last read until a read
  that began after the acknowledgement lands (agent: `SyncEngine.settling`,
  cleared by the next `reconcile`, which the ack schedules), so the
  moment between the ack and the next read can't flicker either. That
  read is the truth.
- **A newer server state after the ack**: the server wins; a chat read
  here and answered again on the computer shows unread again.
- **Two devices**: last writer wins on the server for names and settings
  (`updatedAt` on settings); read and archive are idempotent.
- **Lost acknowledgement**: the action is sent again under the same ID
  (or as the same state), so it takes effect once.
- **Messages**: a message's client ID is its `localId`; the server's echo
  carrying that ID replaces the pending bubble, so a retry never shows two.

## The title while away

Both kinds' headers say where sync is, as Telegram's chat list does. On
home (phone, and the switcher over an iPad's sidebar) the account's name in
the switcher gives way to the status, a small spinner before it; a chat
says it under its name, with the same spinner.

| State (`LinkState`) | Home's title | A chat's subtitle |
| --- | --- | --- |
| No network path (`NetworkPath`, `NWPathMonitor`), or the network check found no internet | "Waiting for network…" | "waiting for network…" |
| The network check met a Wi-Fi's sign-in page | "Wi-Fi needs sign-in" | "Wi-Fi needs sign-in" |
| The internet works but Happy Cloud or the relay doesn't (firewall, VPN, DNS filter) | "Network blocking Happy" | "network blocking Happy" |
| Reaching the server or computer | "Connecting…" | "connecting…" |
| Connected, catching up | "Updating…" | "updating…" |
| Live | the name | the session's own status |

**No link is ever offline.** There is no offline state: whatever account
kind (a Happy Cloud or team server, a paired computer, a Happy account),
a link that isn't connected while the phone has a network is
"Connecting…", and it is asked again with backoff for as long as the
account is there. What the network can't fix (a pairing to redo, a
sign-in that ended, an update to install) home's notice says, in its own
words, while the headers say "Connecting…".

**An ordinary reconnect says only "Connecting…".** Back from the
background, a deploy, a daemon restarting: a link that comes back within
ten seconds (`Connectivity.checkAfter`) shows no notice and is never
checked, so nothing blames a network that is fine. Only a link still away
after that is checked.

**The network is blamed, never the server.** A link that stays away is
checked (`Connectivity.diagnose`): no path is offline; otherwise Apple's
captive-portal page (`http://captive.apple.com/hotspot-detect.html`) is
loaded without following redirects. Anything but its "Success" is a
Wi-Fi's sign-in page; "Success" means the internet works and the network
stops Happy; no answer is offline. One check stands ten seconds on the
same path, and is redone on later retries and dropped when the path
changes or the link connects. A paired computer reached directly that
doesn't answer may just be asleep, so only a Happy Cloud server's link
and a Happy account's relay say "Network blocking Happy". Home's notice
says what to do (sign in to the Wi-Fi; try cellular, another Wi-Fi or
no VPN), and Settings › Connection offers Sign In to Wi-Fi, which opens
the check's page in Safari for the Wi-Fi to answer. Every message about a
failed connection says Happy couldn't connect (`Strings.Connectivity`),
a gateway's 502, 503 or 504 included: never that the server is down.

**One model per account, read by every header.** Each kind works its
`LinkState` out of its own sources and feeds one `LinkIndicator`; home's
title and every chat of that account watch it, so they change together:

- agent: `Session.headerState(status:snapshot:network:)`, from the
  pairing's check, the engine's snapshot and the path. An open stream is
  the truth whatever the pairing's check last said. A stream down, for any
  account (a server, a paired computer), is on its way back: "connecting"
  until it is live again (`HomeSnapshot.reconnecting`), and home lists no
  reason for it. The pairing answered with the stream not yet open is
  "updating".
- legacy: `LegacyLink`, the one reader of the session's socket status and
  catch-up streams (`AccountSession.statusUpdates`, `catchUpUpdates`). The
  socket retries for as long as the account is signed in, so a socket that
  is down is "connecting"; connected, it is "updating" until what the
  connect pulls for home has landed (`LegacySyncEngine.caughtUp`).

**Debounced** (`LinkStateDebounce`, pure, tested on a made-up clock):
"Connecting…" and "Updating…" show only once the link has been away
0.8 s, and whatever shows stays at least 0.6 s, so a short wobble never
flickers the title. "Waiting for network…" is news and shows at once,
over any hold. Live again gives the name back once it has stood 0.3 s:
the sources say their parts one at a time (a socket connected a moment
before its catch-up begins), so a status gives way to the next one
directly, without the name flashing between them.

**Motion.** The name and the status trade places in 0.25 s: the one going
lifts 6 points and fades as the one coming rises into place, and the
switcher's width and glass follow (`AccountSwitcherButton.setStatus`). The
switcher draws its own glass (`hidesSharedBackground`), since the bar's
would jump to the new width. The picture and the bar's other items never
move. One status for another changes only the words; the spinner stays.
With Reduce Motion they only crossfade.

**VoiceOver.** The switcher's value says the status before the name
("Connecting…, Studio Mac"). A change that stands half a second is
announced once while home is on screen; back live, "Online".

**One statement per cause.** A link that is only away (no network path,
or a computer or server that doesn't answer) is said by the title alone,
and a chat's, over its session's status; home shows no notice for it.
When the path comes back the account reconnects at once rather than at
the end of its backoff (agent: `SyncEngine.reconnect`; legacy:
`AccountSession.networkReturned`, a fresh socket), and what waited is
sent.

## Tests

- `IntentOutboxTests` (HappyCore): coalescing, ack never removes a newer
  intent, refusal, backoff, order, persistence across a reopen.
- `SyncEngineTests`: a pending read and archive survive a kill and
  relaunch offline, then flush after reconnect; a stale bootstrap does
  not bring the unread dot back; a refusal rolls back with a notice.
- `LegacyIntentTests` (HappyCore): a legacy account's archive kept
  through a kill and relaunch offline and a stale list, then sent once;
  an archive not pending reset at launch; a delete a stale list doesn't
  undo; a refusal after a relaunch putting the row back, unheard; a
  task's archive offline waiting rather than refused.
- `SessionActionsTests`: a 4xx puts the archived row back at once; a 5xx
  keeps it waiting.
- `LinkStateDebounceTests` (HappyCore): the debounce on a made-up clock.
- `LinkTitleLayoutTests`, `ChatHeaderSpinnerLayoutTests` (HappyLayout):
  the status in the name's place and under a chat's name, long
  translations and narrow bars.
- `HostedLinkTitleTests`: both homes through connecting, updating and
  live, the header held still and the frames mid-change; a
  legacy chat's subtitle from the same link.
- `HostedOfflineAgentTests`: a paired computer read online, then
  airplane mode: a chat read and a task archived offline, the app killed
  and opened again still offline. Home is drawn from disk at once with
  the dot gone and the task gone and "waiting for network…" in the
  header; the chat read before opens from disk. When the network comes
  back the read and the archive each reach the computer once, and the
  dot doesn't come back.
- `HostedOfflineLegacyTests`: a Happy account in airplane mode archives a
  chat and sends two messages, is killed and opened again still offline:
  home opens with the chat still archived and "waiting for network…",
  the chat opens from disk with both messages "Sending…" and its header
  saying "waiting for network…". When the network is back each message
  is posted once, in order, the archive once, and the bubbles settle in
  the order they were sent.
