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

## On the phone

As the approved design has it (mock `kay6rvi57e2bkmm1jbwonl3m` v1):

- **Swipe.** A task's row, a project's or workspace's conversation and a
  subtask swipe to Archive, in grey: out of the list, still running. One in
  the Archived section swipes to Restore. A bot's own swipe is as it was:
  Archive in red, the bot's own archive, which ends it. A full swipe never
  reaches `POST …/archive` for anything but a bot.
- **Hold.** A conversation's hold offers Archive (or Restore in the
  Archived section) and, on a phone, Select. A bot's or task's hold still
  carries it to move it, so a phone's home, which lists bots and tasks,
  offers Select in its header instead: "Select" beside the call button,
  only while the list has a row to pick. Rows in the Archived section
  never carry.
- **Select.** A tap picks or unpicks what may be archived; the toolbar has
  Cancel and Archive Selected. Each picked row is its own change (below),
  none ends a run, offline included. An iPad's sidebar has no toolbar to
  act from, so it has no Select; its swipe, hold and "···" are the phone's.
- **The conversation's "···"** (left of Compose): Archive or Restore, for
  the conversations the list may archive or brings back. For a task the
  person may archive, apart and in red, "Archive task": the task's own
  archive, which ends it.
- **Archived · N**, under the list: what was archived, each with what nests
  under it, drawn from the rows before the person's filters
  (`ListArchive.home`). A project or worktree folder all of whose
  conversations went leaves the list; an empty worktree stays.

Where the task's own archive is: before (`35a77ec01`), a task row's full
swipe on home was `SyncEngine.archive(kind: "task")`, `POST
/v0/tasks/:id/archive`, which ends the task. Now that swipe is the list
archive, and the task's own archive is "Archive task" in its
conversation's "···". `testATaskArchivedFromTheListNeverAsksForItsOwnArchiveAndComesBack`
holds that no request a list archive makes ends in `/archive`, online,
offline and in a batch, that the task stays in the computer's list, and that
Restore brings it back.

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
  brought back (`ListArchive.presence`), as `SidebarRows` draws them before
  the person's own filters (hidden projects, hidden bots, archived from the
  list), so one out of the normal list can come back. The computer takes
  any key and never asks whether its agent exists, so nothing is written
  for an ID it doesn't list, and nothing is read by ID either.
  - Archived from here (`ListArchive.archivable`): a task's row, a
    project's or workspace's conversation, a subtask under anything.
  - Followed and brought back, never offered (`ListArchive.mirrored`): the
    person's own bot (not shared, not the Chief of Staff), which has its
    own ways out (hidden, its archive).
  - Neither: a shared bot, the Chief of Staff, a delegated subagent (never
    listed).
- A parent archived takes what nests under it, which comes back with it.
  A child archived itself shows once, under its archived parent or as an
  entry of its own, with its own Restore, so nothing archived is ever
  hidden without a way back.

## With desktop

Agreed with desktop's author (`bdrmuvm1noovvbephfn7q3ks`, branch
`feat/archived-agents-state`, base `f1165c58`), by the computer's agent ID,
the key's: a task's and a bot's is the agent the computer sends with them
(`tasks[].agent.id`, `bots[].agent.id`, desktop's `conversation.id`), a
subtask's its own, a project's conversation its session's. Neither side
puts a workspace ID or another alias in the key.

| Conversation | Archive offered (desktop / phone) | Followed and restored (desktop / phone) |
|---|---|---|
| A bot's or task's subtask | both | both |
| A task | both | both |
| The person's own bot | neither | both |
| A project's or worktree's conversation | phone only | both: desktop lists it under Archived, and its group leaves once all its conversations have |
| A subtask under a project's conversation | phone only | phone only |
| A shared bot, the Chief of Staff | neither | neither |

Who can start it, where one side alone can: a project's or worktree's
conversation is archived from the phone only, as desktop has no row for one
conversation (its group's tabs are the conversations, and closing one is
the agent's own archive); a subtask under a project's conversation is the
phone's alone, as desktop doesn't list it (a delegated session there), so
desktop neither shows that it was archived nor brings it back. Outcomes
read the same on both: saved is `applied`, kept on the device `device`,
superseded `superseded` or `notApplied` (another device's newer write),
withdrawn `superseded` (the conversation left the computer's list, or the
owner changed, nothing sent), failed `refused` or `notApplied`.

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
   On resumption, first writes wait for a bootstrap begun after the hello:
   SSE sends hello before replay and may omit private events at its cursor.
   Reads for already-sent changes and the ordinary delivery queues can continue.
3. Its key is read (`GET /v0/user-settings/:key`). If the
   connection's owner isn't the change's, or the key's version isn't the one
   the person saw, it is dropped unsent (`superseded`): another device chose
   since. If the key holds it already, it is done (`applied`).
4. It is kept as sent, and only then written, once
   (`PUT` with `mutationId`, `value`, `updatedAt`).
   If eligibility changes while writing the local mark, the mark can be
   undone only before the PUT starts. The original choice can then be
   revalidated, unless a newer choice replaced it.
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

## API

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
- `ListArchive.home(shown:unfiltered:archived:)` lays the Archived section
  over the list, from the rows before the person's filters, and `derive`
  runs when the archive moves.
