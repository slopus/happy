# List archive

Archiving a conversation from the person's list takes it out of the list and
leaves it running. It is the person's preference, kept on the computer in
their user settings (happy-agent `API.md`, "User settings") under desktop's
key, so it follows them to every device that acts as them. It is never the
agent's own archive (`POST /v0/agents/:id/archive`), which ends its run.
`ListArchive` (`Sources/HappyCore/AgentConnection/ListArchive.swift`) holds
the rules and `SyncEngine`'s "List archive" section does the work, for agent
connections only: a Happy CLI (relay) account has no such preference, and
its own archive and `hideInactiveSessions` are untouched.

Home doesn't draw any of it yet. The list, its archived section, the swipe,
the menu and Select wait for the approved design; nothing in `HappyUI` calls
this, and no row moves.

## The key and its value

| | |
|---|---|
| Key | `happy-desktop.agent.<agentId>`, the agent's ID as the computer gives it (`^[a-z][a-z0-9]+$`, 2–96, so at most 116 of a key's 128) |
| Archived | exactly `{ "archived": true }`; any other value, a clear included, shows the conversation |
| Back to the list | `null` (a clear) |
| Ignored | a key whose rest is no agent ID |

One key per conversation, so two devices archiving two conversations never
touch the same key. The value carries no ID of its own.

## Who and which

- The owner is whoever the connection authenticates as, never chosen here.
  A change records the bootstrap's `profile.userId` (null on a standalone
  computer) and goes only while the connection still belongs to that owner.
  A computer found belonging to someone else stops the account
  (`account_identity_changed`, as before), and nothing kept for it goes
  anywhere.
- Each account keeps its own changes in its own `direct.sqlite`
  (checkpoint `list-archive`); no account sees another's.
- Only a conversation the computer lists for the person may be archived or
  brought back (`ListArchive.presence`): a project's or workspace's, or a
  subtask under anything, as `SidebarRows` draws them before the person's own
  filters (hidden projects, hidden bots, archived from the list), so one out
  of the normal list can come back. A bot's and a task's own rows have their
  own ways out (hidden, leave). The computer takes any key and never asks
  whether its agent exists, so nothing is written for an ID it doesn't list,
  and nothing is read by ID either.

## Written once

Settings are last write wins per key, on `updatedAt`: a tie applies, and a
time past the computer's clock counts as its clock. A write sent again after
an answer that never came can therefore undo a newer choice another device
made meanwhile: at the same `updatedAt`, or from a phone whose clock runs
ahead (cut to the computer's clock, which has moved on by then). So:

1. The person's change is kept at once (`ListArchive.Kept`), with the time
   they made it (`updatedAt`, ms, this phone's clock, later than their last
   change of that conversation) and the key's version they saw. A newer
   change of theirs replaces one not sent yet.
2. It goes only on a verified connection, while the computer, as last read
   there, still lists the conversation for the person. Gone from that list
   (archived for good, its project archived, out of the person's reach), it
   is dropped for good (`superseded`), its key neither read nor written.
   Missing where an agent's subtasks weren't supplied (an older daemon's:
   `API.md` says the omission is no removal), it waits, unsent and kept,
   for the next read of the computer, which decides.
3. Its key is read (`GET /v0/user-settings/:key`). If the
   connection's owner isn't the change's, or the key's version isn't the one
   the person saw, it is dropped unsent (`superseded`): another device chose
   since. If the key holds it already, it is done (`applied`).
4. It is kept as sent, and only then written, once
   (`PUT` with `mutationId`, `value`, `updatedAt`).
5. The answer is the person's copy of the key from then on, taken only when
   newer than the copy (version), and it makes any read of home begun before
   it read again rather than land over it.
6. A sent change whose answer never came (lost, a 5xx, a timeout, the app
   killed) is settled by its write's echo (`user_settings.updated` naming its
   `mutationId`) or by reading the key, never by writing it again: `applied`
   when the key holds what the person asked for, else `notApplied`. Whether
   its conversation is still listed doesn't matter then: it is only read.
7. An answer that comes once its run is over (paused, the account closed or
   switched, its owner found changed) is left: the change stays as it was,
   and only a later run's read settles it. Pinned with a transport deaf to
   cancellation (`testAnAnswerThatComesAfterAPauseIsNotTaken`,
   `testAnAnswerThatComesAfterTheOwnerChangedIsNotTaken`).

A change made while another of the same conversation is sent and unanswered
waits for it: its base is the version that one left when it applied, else
the version the person saw before it.

The read in step 3 is a read, not part of the write; the API has no
compare-and-set. A write another device makes between the two still wins or
loses on `updatedAt`. Those limits are pinned by tests rather than hidden:
`testAWriteBetweenTheReadAndTheWriteWinsOnTime` and
`testAClockBehindLosesToAWriteMadeAMomentBefore` (a phone whose clock runs
behind the computer's loses to a write made a moment before; it is said so
and not sent again).

Many conversations at once are many changes, each written alone: no
all-or-nothing. A full store (`409 settings_full`, 1,000 keys per person
across every setting) refuses only those that don't fit (`refused`).

## Older computers

A computer that serves no settings (its bootstrap names none, the routes
answer 404) keeps nothing of this: the person's choices stay on this phone
alone (`ListArchive.Asked.device`, `State.synced == false`), through
relaunches, and never go anywhere, not even once the computer is updated and
keeps settings. From then on its copy decides.

## The settings queue

`SyncEngine.setSetting` (projects hidden, model preferences) is unchanged,
and still sends a change again until it is answered. It refuses these keys
(`ListArchive.KeyRefused`), so nothing writes them twice.

## For the design, once approved

- `SyncEngine.archiveFromList(_:)` (one or many) and `restoreToList(_:)`
  answer at once: `kept`, `device`, `unchanged`, `notListed`, `unavailable`.
- `listArchiveState()` and `listArchiveStates()`: `archived`, the
  preferences as the person's changes leave them (some may name a
  conversation the list doesn't show: never drawn), `pending`, `synced`.
- `listArchiveSettlements()`: each change's outcome (`applied`,
  `notApplied`, `superseded`, `refused`, `device`), for a notice.
- `ListArchive.split(rows, archived:)`: the list without the archived
  conversations, and the archived ones, each with what nests under it, in
  the list's order. Made from the rows the list draws, never from
  `DesktopSnapshot.archivedAgents` (agents whose run ended, a partial list).
- Home draws from `SidebarRows.make`'s rows before the split; which
  conversations may be asked already reads the computer's list before any
  filter (`ListArchive.presence`), so archived ones can come back. `derive`
  then runs when the archive moves: today the answers are taken without
  drawing home again, since no row reads these keys.
