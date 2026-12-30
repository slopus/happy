# Agent connection voice calls

The voice button on a Happy Agent connection's home (iOS, Android), and on a
Happy account's (see [Happy CLI sessions](#happy-cli-sessions)), starts a
call with a hosted ElevenLabs agent. The audio, the system prompt, the
context the agent reads and its four client tools all live on the phone. This is separate from the
relay's voice (`docs/voice-architecture.md`) and from GPT-Live on desktop:
there is no shared voice engine, prompt or tool between them.

Code:

- iOS: `packages/happy-ios/Sources/HappyCore/Call/` (state, context, tools,
  grants, allowance) and `Sources/HappyUI/Call/` (SDK, bar, controller).
- Android: `packages/happy-android/app/src/main/kotlin/com/slopus/happy/call/`
  and `ui/call/`.

## Principle: behave like a phone call

A voice call behaves as a regular phone call does, in every situation.
When something happens to the phone's audio, do what the phone's own
call would do; where a platform can't match it without a system call
integration (CallKit, Android's telecom), say so here and in the code.

- **It runs until someone hangs up.** Going to the background, locking the
  screen or switching apps never ends it.
- **Music pauses and comes back.** Other audio playing when a call starts
  is paused, not mixed or ducked under it, and resumes on its own when the
  call ends.
- **A lost route falls back.** Headphones, AirPods or a Bluetooth headset
  that go leave the call on the phone's speaker; a headset that comes
  takes the call.
- **Interruptions hold, they don't end.** Another call, Siri, an alarm or
  another app taking the audio holds the call for as long as it lasts, and
  the call carries on after, made again with the conversation carried over
  if its connection went meanwhile. Silence on hold isn't counted.
- **The audio system resetting reconnects.** The call is made again,
  carried over, rather than ended.
- **What ends a call** is the person or the agent hanging up, a dropped
  connection, the voice time or the one-hour limit, the provider's silence
  timeout, and starting another call or switching connection.

## Connecting: a public agent ID, for now

Calls connect to a **public** ElevenLabs agent by its ID. No Happy service
mints a conversation token, no relay sign-in is used, and no provider API
key is on the phone.

Why: voice shouldn't hold back the launch while voice authentication gets
built, and it isn't yet clear how much more voice deserves. A token
service can replace the public ID later (`CallGrant.conversationToken` is
already there for it). The client-owned transport, context and tools stay
the same either way.

What this costs:

- **This is not authentication.** Anyone who extracts the ID from an app
  build can start conversations that are billed to the agent's owner.
  Treat the ID as a key you can rotate. If it is abused, make the agent
  private, or rotate to a new public agent and ship a build with the new ID.
- **The usage limit is local** (below). It can be reset by reinstalling
  the app or changing its data, so it protects nothing.

The ID is **never in code, tests or tracked config** (only this page names
the agents, under "The hosted agent", for whoever sets a build up). It is
injected at build time:

- iOS: `HAPPY_CALL_AGENT_V3_ID = agent_…` in
  `packages/happy-ios/Config/Call.local.xcconfig` (ignored by git),
  `HAPPY_CALL_AGENT_V3_ID=agent_…` on the `xcodebuild` command line, or
  `HAPPY_CALL_AGENT_V3_ID` in the build's environment. It reaches
  `Info.plist` as `HappyCallAgentID` and is read by
  `CallAgent.hostedAgentId`. (`Call.xcconfig` gives it no value of its own,
  which would hide the environment's.)
- Android: `HAPPY_CALL_AGENT_V3_ID` in the environment,
  `-Phappy.callAgentV3Id=agent_…`, or `happy.callAgentV3Id=agent_…` in
  `packages/happy-android/local.properties` (ignored). It becomes
  `BuildConfig.CALL_AGENT_ID`.

The setting is named for the tools the code calls. The App Store build
already shipped was built with `HAPPY_CALL_AGENT_ID` set to v2's agent and
calls v2's tools; this code calls v3's (below). The agent is fixed in each
build at build time and no server chooses it, so the shipped build keeps v2
whatever a later build sets. An old `Call.local.xcconfig` or
`local.properties` that still sets `HAPPY_CALL_AGENT_ID` or
`happy.callAgentId` to v2 is ignored by this code, so the build says voice
isn't set up rather than shipping a call whose tools the agent doesn't have.

Without an ID the button stays, and a tap says "Voice isn't set up for this
connection yet" without asking for the microphone, and nothing reaches
ElevenLabs. (Asked for a token, ElevenLabs answers an empty ID with 400
`invalid_agent_id`, none with 422, an unknown one with 404
`agent_not_found`, and any real agent, v2's too, with a token: only the
setting's name keeps v2 out.)

So a store build can't ship that way: every iOS Preview and Release build
and every Android `preview` and `release` build fails without an
`agent_…` ID. iOS checks the built `Info.plist` (the Happy target's last
build phase, "Require the voice agent"), Android `pre<Variant>Build`. A
build that ships nowhere sets `HAPPY_RELEASE_WITHOUT_CALL_AGENT=1` instead
and is warned; Android's CI does, for its `assembleRelease`. Debug builds
and tests never need the ID.

## The bar over every screen

The call's bar stays at the top whatever the app shows: home, a
conversation, Settings, a sheet, a full-screen viewer, the scanner. It uses
only the app's own windows. There is no overlay permission and no
accessibility service, and the system's windows (permission prompts, Face
ID, biometrics, store confirmations) stay above it.

- iOS: the bar is in a window of its own (`CallBarWindow`, one level above
  the app's) that never becomes key and takes touches only inside the bar.
  `CallPresentations` keeps the app's presented screens clear of it: a
  full-screen one gets the overlap added to its top safe area, and a sheet
  card's tallest detent is shortened so the card starts below the bar. Both
  are given back exactly when the bar goes, the screen is dismissed or the
  orientation changes. A presentation hides the bar's window from
  VoiceOver, so the presented screen's container carries `CallBarEcho`: one
  element at the bar's place, saying what the bar says, with mute and end
  as actions. UIKit's own controllers (alerts, share sheets, pickers) are
  left as UIKit made them, under the bar.
- Android: `CallFrame` wraps the app's navigation.
  - Edge-to-edge dialogs: every one of the app's (`PageDialog` or
    `WindowDialog` with `decorFitsSystemWindows = false`: the picture viewer,
    the attach sheet, the question form) covers the window and carries the
    same bar in its own `CallFrame` (`WindowCallFrame`). The covered bar
    under it is cleared from the semantics tree, so TalkBack reads the call
    once.
  - Dims without covering: a centred card (`AlertDialog`, prompts) leaves
    the bar under its dim, where a tap dismisses the card. So do the
    `ModalBottomSheet`s (the link menu, the voice paywall), whose few rows
    keep them well below the bar. A sheet's window would set its own status
    bar icons, dark over the bar in the light theme; `SheetStatusIcons()` in
    the sheet keeps them light while the bar shows.
  - The QR scanner is an activity of its own, and it shows the bar too.
  - Mute and End take touches in 48 dp squares (Android's least) around
    glyphs placed as Telegram's 44 pt slots place them. The bar is never
    shorter than 48 dp, so with no status bar above it (landscape,
    immersive) the squares still fit inside the window.

## Free time, counted on the device

Each device gets 20 minutes of connected call time in any rolling 30 days
(`CallAllowance` on iOS, `CallAllowance.kt` on Android). One local ledger
covers every connection on the device and survives sign-out.

- A call counts from the moment it connects until it ends, including time
  spent muted. Connecting and failed calls count nothing.
- A live call writes its span down every 10 seconds. A call the app never
  saw end (because the app was killed) still counts up to its last write,
  and it is never counted twice.
- A span that crosses the window's edge counts only the part inside the
  window. A span that ends after "now" because the clock was moved back
  counts in full, so moving the clock back gives no time back.
- With no time left, a tap ends at once with "Free voice time used: 20 min
  per 30 days" and never asks for the microphone. A live call ends when its
  time runs out and shows the same words.
- There is no cap on the number of calls and no other cap.

With the subscription (RevenueCat's `pro` entitlement, from any product
that grants it) the limit is 2 hours in each paid month instead (the month
runs from the purchase's day of the month), counted by the same ledger. iOS's
preview build has 10 hours (`AppVariant.monthlyVoiceHours`). The ledger keeps
calls for at least 62 days and never forgets one from inside the running
paid month. Both limits are local: no server checks the subscription or
counts call time, since a call goes from the phone straight to ElevenLabs.

A Happy account's sessions use this same call and the same ledger (see
[Happy CLI sessions](#happy-cli-sessions)). The relay's old voice (its
composer microphone, server grant, usage and client tools) is deleted in
both apps.

### The subscription

Both apps sell it without RevenueCat's SDK, through RevenueCat's REST API
(v1, the public Google or Apple key) for what is on sale and who has `pro`:
Android with Play Billing (`payments/Subscription.kt`), iOS with StoreKit 2
(`HappyCore/Subscription/Subscription.swift`). The rules below are both
apps'.

- **On sale** is the current offering's monthly package (`$rc_monthly`),
  only if the store says it is a one-month auto-renewing subscription. Its
  price is the store's. No key, no product or no answer: nothing is sold.
- **Whose purchase.** The customer is the install's own anonymous id
  (`$RCAnonymousID:` and 32 hex digits), kept on the phone. It is not the
  Happy account, never sent to Happy's server, and never the PostHog
  distinct id; signing in or out, or switching accounts, changes nothing. A
  purchase carries its customer readably, for good: Play's
  `obfuscatedAccountId` is the id itself, StoreKit's `appAccountToken` is
  its 32 hex digits as a UUID. So a renewal or a purchase that completes
  late is posted for whoever bought it, and one that names no customer is
  left alone.
- **Every phone on the store account.** At launch and foreground, an active
  subscription the Apple ID or Google account holds that names a customer
  makes that customer the install's own (adoption): no restore, no receipt,
  nothing moved in RevenueCat, so phones never pull a subscription from
  each other.
- **Restore** is the user's tap only, and moves a purchase to the restoring
  customer from then on. One exception: the first time RevenueCat answers
  after the phone-only version is installed, a subscription that names no
  customer (bought by happy-app or by an earlier native version, whose ids
  were SHA-256 hashes) is posted once as a restore, if the install hasn't
  `pro`.
- **Pro** is the last RevenueCat answer, cached for 24 hours by RevenueCat's
  own clock, never read from the offering.
- **The month.** Month n runs from the entitlement's latest purchase date
  plus n calendar months (UTC) to plus n+1: Jan 31, Feb 28, Mar 31. In
  the store's grace period the month that was running carries on with no end,
  adding no hours. Grace is read from the subscription
  (`grace_period_expires_date`), not the entitlement.

### Voice's welcome and paywall

iOS draws both as one full-height sheet (`CallSheetViewController`) in the
first screen's style (`StartViewController`): its Grain Gradient behind,
its text colours and pill. The podcast mic plays on top (Lottie,
`podcast-mic.json`; source and licence unverified, see
`Animations/PROVENANCE.md`), then "Talk to your agents" and what voice
does, one icon and a few words a line: "Ask how your work is going",
"Open and send by voice", "20 free minutes" (a gift). At the bottom, where
a subscription is on offer: "Support Happy for $20/month"
(`CallOffer.price`), "2 hours of real-time voice included", "Happy is open
source. Subscribing to voice pays for its development.", the "Subscribe"
pill, then "Start Voice Session" with
voice's three bars, quieter, under it. A ✕ on top, or a swipe down, closes
it and starts nothing. No RevenueCat or other vendor UI, and no navigation
bar.

**The welcome** is the upsell: it comes once, on the first tap of the
voice button while a subscription is on sale. "Start Voice Session" closes
it and starts the free call, which asks for the microphone then, never
before. Shown, it is seen, however it was closed: from then on the button
just calls (`CallIntro`, `call.intro.seen` in the device's defaults, beside
its free time). With nothing on sale (until the store products exist) there is
no welcome and the first tap calls; a subscriber has nothing on sale
either.

**The paywall** is the same screen once the free time is used: a tap with
none left (before the microphone is asked for), or a live call reaching the
end of it. The red bar goes and the sheet takes its place; the voice button
shows it again. "Start Voice Session" is greyed out, and under "20 free
minutes", in the app's warning colour (`Palette.warningText`, as the
offline header's), "Your free voice time is used. More comes back on Dec
3." (`CallAllowance.freeAgain`:
"at 5:19 PM" today, "on Thu at 5:19 PM" this week, "on Dec 3" after; "as
older calls pass 30 days" when no time ever comes back, as with a clock put
back). What is on offer (`CallOffer` on iOS, `Offer` on Android):

- `unavailable`: no subscription, no price and no buy button, and no
  welcome. Only the used-up sheet shows: "Start Voice Session" is its main
  pill, greyed out, and the ✕ closes the sheet.
- `onSale(price)`: the store's price, Subscribe and "Restore
  Purchases".
- `subscribed`: no second Subscribe; the 2 hours a month, and once they are
  used, when the next month's begin.
- `preview(price:)`, debug builds only and only when launched with
  `HAPPY_CALL_OFFER=preview` (test screens; `HAPPY_CALL_OFFER_PRICE`
  changes the price drawn): the subscription as above, noted "Test preview.
  Nothing is charged." "Subscribe" says "Preview only: … Nothing was bought
  or charged, and your voice time hasn't changed." No product, charge,
  entitlement or change to the free time.

Android draws the same sheet (`ui/call/CallSheet.kt`): a full-height
`ModalBottomSheet` with the first screen's `GrainGradient`, the same
podcast mic (`res/raw/call_podcast_mic.json`, the same bytes), rows, words,
buttons and warning. One presenter (`payments/Offers.kt`, drawn by
`OfferHost`) shows every sheet that sells the subscription, one at a time:
voice's `Welcome` and `Used`, `Required` when the relay's voice says
`voice_must_pay` (buying retries it once; unreachable while the relay's
voice is off), and `Support` from Settings'
Support us row and the agent's boba row ("Pledge <price>/month", 2 hours of
voice a month, no Start). `CallIntro` keeps `call.intro.seen` in the
`call-usage` preferences beside the free time. The relay's 2-hour hard cap
is never sold: it only says so. The legacy RevenueCat SDK and its paywall
are removed.
On a tablet the sidebar's foot has the voice button too, left of the
compose pill, and a conversation a call opens shows in the main panel
rather than over the shell.

Test runs drive both without a call or a microphone (debug builds,
`CallController.applyTestEnvironment`): `HAPPY_CALL_INTRO=due` shows the
welcome again (`seen`: never), `HAPPY_CALL_USED=1` spends the free time,
and `HAPPY_CALL_STEPS=tap,subscribe,session,close,dismiss,mute,end,…` presses the
voice button, the sheet's buttons, an alert's and the bar's mute and end
one step every 3 s (any other word waits), logging each (`[call-steps]`). Android takes the same as launch extras
(`happy.call.intro`, `happy.call.used`, `happy.call.offer` with the price,
`happy.call.steps` of `tap`, `session` and `close`; log tag `call-steps`).

What it doesn't have yet:

- The monthly store products and RevenueCat's current offering for them,
  set up and checked with a real purchase (left to the user).
- A server that counts the paid allowance: today only the device counts,
  which a user could reset.

The old relay endpoint's quota had two bugs: no rolling window and a
100-conversation page cap. These were fixed in source on 2026-10-21 (commits
`541a22d03` for the rolling window and `1a643badd` for pagination). Whether
the fix is deployed has not been checked. None of that endpoint is used here.

## Happy CLI sessions

A Happy account (the relay: Happy CLI sessions, and Happy Agent's over the
relay) has the same call: the same button, bar, hosted v3 agent, system
prompt, four client tools, free time, cues and analytics. Only where its
conversations come from differs. The call knows it as `CallAccount.happyCLI`
(Android names it the same), and says so only where the relay can't do what
an agent connection does. A call uses none of the Happy server's voice
routes: no token from it, and no usage read from it or written to it.

- **Button.** It is on the account's home, in the header left of Settings,
  where an agent connection's home has it, once a computer is linked. A
  chat and the composer have none, as on an agent connection. Settings'
  Voice row, between Language and Agents, opens the same Voice page.
- **Directory.** It lists home's sessions that aren't archived. A Happy CLI
  session that stopped is archived; a Happy Agent session that is offline is
  not, and it stays readable. Side chats and retired tasks are left out.
  Happy Agent publishes no subtasks to the relay, so the call lists none.
  Bots and tasks come first. Every other session sits under its project's
  heading (`kind: project`), and a worktree's sessions sit under the
  worktree's heading too (`kind: workspace`), the project's own checkout
  first. The order is stable: newest created first, headings by their
  newest session. A reply never moves anything. A session the agent hasn't
  named reads "New chat", as its row on home does.
- **Status.** A session is `running` while it thinks and `needsInput`
  while a permission or a question waits for the person. Otherwise it is
  `idle`, and a stopped session is too.
- **Reading.** A read holds the person's messages and the agent's words,
  never its thinking or tools. Each of the person's messages starts an
  exchange, and the exchange's reply is the agent's last words before the
  next one. The newest exchange stays open while the agent works on it, or
  while nothing of the agent's has come after it. Happy Agent's failed run
  ends its exchange in an error. iOS reads the failure from the service
  message Happy Agent sends, "The run failed: …" under `<eventId>:failure`,
  because the relay's turn end never reaches iOS's chat. On a team, each
  message says who wrote it, and the reader's own say "the person".
- **Sending.** A message goes through the session's composer outbox, marked
  `source: voice`, and shows in the chat as a typed message would. Only a
  session that runs on its computer takes one. A stopped or offline session
  reads but refuses: "That conversation can't take a message now." One
  waiting for the person refuses as an agent connection's does. The checks
  run again after a model switch, and once more on the session's stored
  row in the transaction that keeps the message (`enqueueAcceptedSend`'s
  `admitting`), so an archive or a question already on the phone stops it. The
  account's link needn't be up: like the composer's, the outbox sends the
  message once it is. A send is held under its message ID from the
  moment it begins, so the same words again (a retry after "uncertain")
  share it and never go twice; a refused one can be tried again.
- **Model and effort.** These are the composer's chips (`ComposerModes`),
  model IDs as the composer keys them. A switch goes as the chips send it
  (`sessionSetAgentModes`), before the message. If the session's computer
  locks the model or reasoning (`RigCatalog`), the call refuses: "This
  session's model can't be changed (it's locked on the computer). Nothing
  was sent."
- **New work.** `new-task` and `new-bot:<name>` start Happy Agent work as
  compose does (`NewSessionLaunch.resolve`, `SessionStarter`). The work
  starts on the computer compose has picked if its Happy Agent makes that
  kind and answers, otherwise on the only computer that does. The new
  work's ref stands for the session until the relay names it. Each voice
  start has its own spawn-request slot under the account's (never
  compose's), so no start takes another's session, and opening the new
  chat adopts it as it would any start. A start that passes the tool's
  10-second deadline answers "uncertain" and goes on. End and the first
  message's keeping race through one gate (`VoiceStartGate`), decided in
  the outbox's transaction: ended first, the message is refused and the
  start put down; kept first, the session stays. The
  call refuses, with these reasons:
  - "A new bot needs a name here; ask what to call it." (a bot needs a name)
  - "More than one computer can start it; start it in the app."
  - "New work can't be started by voice on Happy CLI; start a session in the
    app." (no computer can)

  Tasks and bots are checked one at a time. When neither can start, the
  first context's new-work block is one line instead: "New work: can't be started by voice on Happy CLI;
  the person starts sessions in the app."
- **Moving between screens.** navigate pushes the session's chat, and back
  and home are the stack's own, as on an agent connection.
- **Earlier calls.** The account keeps them in `call-history.json` beside
  its files. The file is readable only while the phone is unlocked, never
  backed up, and gone with the account's data. A call is bound to its
  account (`happy:<account>`): switching accounts ends it.

iOS: `HappyCore/Call/LegacyCallTarget.swift` (the directory, a read and
where new work starts, pure and tested in `CallHappyCLITests`),
`HappyUI/Call/LegacyCallTargets.swift` (the account's home feed, chats,
outbox, composer state and `SessionStarter`) and `HappyUI/Call/CallScreens.swift`
(placing and leaving screens, shared with the agent connection's
`SessionCallTargets`). `CallController.start(account:from:)` starts it from
`LegacyHomeViewController`.

Android: the same call (`CallController.startCli`) on the open Happy account. The tools run over `LegacyCallTargets`, and `AppGraph`'s `LegacyCallAccount` gives them home's sessions (`HomeServices`), each chat as `ChatFeed` reduces it, the composer's sender marked `voice` and its model/effort chips (`ComposerModeResolver`), and Happy Agent's spawn (`MachineOps.spawnSession`). The button sits left of compose on the relay home (`ComposeFab(onVoice)`, plus the tablet's `SidebarFootBar(onVoice)`). Settings' Voice row opens the same Voice page (`AgentVoiceRoute`). The old relay voice (`voice/`, `ui/voice/`, `VoiceEngine`) is deleted. A failed turn-end is `AgentEvent.TurnFailed` → `ChatSnapshot.failedTurns`.

## What the call puts in the agent's context

The LLM reads everything the call has added, and every addition stays.
From the phone's side contextual updates only append: there is no way to
replace or remove an earlier one. So the call says little, and only what is
new.

**The conversations it hears from.** The call keeps the last four
conversations visited or messaged during the call, the one on screen
included (`CallContext.followed`). Opening a conversation, by hand or with
`navigate` to `happy://conversation/<ref>`, makes it the latest, and so does
a `message` the phone queued for it, so the reply to what the call sent
comes as it is written; the fifth one back drops out and is let go, never
the one on screen while it is in front. That `navigate` replaces a conversation
that is on top of the stack and
pushes over anything else (home, Settings), so a call that opens A, B and C
leaves one conversation over what was under the first, never a pile. Settings, home, a sheet or the scanner in front change nothing: the four
stay. `listConversations` and `readConversation` never add one, nor does
new work `message` starts. The phone keeps exactly those four conversations
read for the call, and no others.

**The directory: what the person sees.** The call's directory is the
sidebar's: every bot, task, subtask (at any depth) and project or worktree
conversation the person sees in the app, in the sidebar's order and
nesting, and nothing it hides (a hidden bot, an archived task or subtask,
a task the person left). iOS reads it from the same rows home draws
(`SidebarRows`, then the spaces sidebar's for anything not there yet;
`CallTarget.list`); a conversation is a bot or a task by its row's
`targetKind`, a subtask when it sits under another conversation, else a
project's conversation. Android reads home's rows the same way
(`AgentFeed`, `CallTarget.from`): a project's or worktree's folder is a
heading, Surfaces, Artifacts and todos are skipped. Each is named by the sidebar's own label, whatever
it is: "New Task", "New Bot" or "Untitled" too. The tools reach any of
them, by reference, whether or not the person opened it; there is no list
of the call's own. The agent reads it whole once, in the first context, as
indented lines in the style Happy Agent's own tools list bots, tasks and
projects to its agents (`- name — details`):

```text
Conversations in the app, in the sidebar's order:
- Architect — bot, ref s1
- Release notes — task, ref s2
  - Fix cache race — subtask, ref s3
- App — project
  - Root chat — conversation, ref s4
  - Feature — workspace
    - Feature chat — conversation, ref s5
```

A project or a worktree is a line without a reference. Within 12 KB and
100 conversations; the rest are counted on its last line ("… and 40 more;
listConversations finds them by title."). One too deep for the lines goes with
what it sits under on a single line, cut to fit: `(under A > B > …)`.

**References are order keys.** A reference is `s` and a decimal
fractional order key, the kind happy-agent orders its tasks, subtasks,
projects and Surfaces by (`orderKeyBetween`, ported as `OrderKey` on both
phones). Compared as plain text, references sort in the sidebar's order:
`s4` < `s49` < `s5`. Every conversation the sidebar lists when the call
starts gets one at once, in its order, as short as the list allows: `s1`
to `s9` for up to nine conversations, else the fewest digits that hold
them, counted up from `s11` (or `s101`, …) and skipping any that ends in 0,
which no key does. A conversation that comes later gets a key above that
of the conversation before it in the sidebar and just below the next key
handed out (`orderKeyJustBefore`, as happy-agent places new work right
after a fixed row), so it sorts into its place without any other
reference changing: between `s4` and `s5` it is `s49`, the next there
`s48`, after the last `s9` it is `s91`, before the first `s1` it is
`s09`. Arrivals in one place, as new tasks at the top of the tasks, stay
at one more digit for eight of them, three more for the next 98. New work `message` starts has no place in the sidebar
yet: its reference is the key after every other, given in the answer.

A reference stays the conversation's for the whole call, through renames
and moves, and is never handed to another conversation. It reaches the
conversation while the sidebar lists it: one that went away (deleted,
archived, left) reaches nothing, and reaches it again, under the same
reference, if it comes back. A move keeps the reference, so a moved
conversation no longer sorts into its place; its update says where it sits
instead (`after`, below).

**What changes in the directory** reaches the agent as it happens, as one
silent update of just what changed, never the whole directory again
(`CallContext.directoryUpdate`):

```text
{"added":[{"after":"s1","kind":"task","ref":"s6","title":"Draft the release notes"},{"kind":"subtask","parents":["Release notes"],"ref":"s39","title":"Benchmark the cache"}],"event":"directory","removed":["s5"],"renamed":[{"ref":"s3","title":"Fix the cache race"}]}
```

That is, over the directory above: the task `message` started (`s6`, the
key after every other) now first among the tasks, a subtask that came
between `s3` and `s4`, Feature chat gone and Fix cache race renamed. Fix
cache race moved after Benchmark the cache would then read
`{"after":"s39","parents":["Release notes"],"ref":"s3"}` in `moved`.

- `added`: a conversation the sidebar lists that the agent's directory
  doesn't have (new work, a subtask, a project's conversation, or one that
  came back, under its old reference), with its `ref`, `title`, `kind` and
  `parents` (the titles it sits under, left out when none). Sorted by its
  reference it sits in its place; only when it doesn't (new work the call
  started before the sidebar had it, or one placed beside a moved one) it
  says `after`: the reference of the conversation it follows in the
  sidebar, `null` for the first.
- `removed`: the references of what went away.
- `renamed`: a conversation's new `title`.
- `moved`: a conversation that sits elsewhere now, by another order among
  the rest or under another parent: `after` and its `parents`, and its
  `kind` if that changed with it. What kept its order among the rest (the
  longest run of it) didn't move, so moving one conversation names that one.

Each list is in the sidebar's order (`removed` in the order the agent had
them). `removed`, `renamed` and `moved` are only of conversations the
agent has the reference of (from the first context, `listConversations`, a
tool's answer or an update); `added` is every new one. An update tells at
most 20 changes within 4 KB, `added` first, then `removed`, `renamed` and
`moved`; the rest are counted in `"more"`, for `listConversations` to
find. Changes settle for a second from the first one before they go
(`DirectorySettle`, `Limits.settle`), so a burst is one update: the "New
Task" compose makes and the name the computer gives it 0.4 s later go as
one `added` under its name. A status, an activity time or anything else
the directory doesn't show sends nothing. The phone watches the sidebar's
rows for this (iOS `SessionCallTargets.watchDirectory`, home's and the
spaces sidebar's; Android `AgentSession.feed`); new work `message` started
is `added` once the sidebar lists it, under the reference its answer gave,
usually with `after`, since that key was chosen before the sidebar placed
it.

A conversation the agent has no reference for yet (one past the first
context's 100, or past an update's 20) comes with its `ref` in the first
update about it, usually the `focus` when the person opens it; once the
agent has a conversation's reference, updates name it by title alone
again.

**What a followed conversation says**, as contextual updates (JSON, one per
line, keys sorted):

- `{"event":"assistant_text","title":"Fix cache race","parents":["Release notes"],"text":"…","finishedTurn":true}`:
  a piece of the agent's words, whole, once it is complete. Never while it
  streams: no partial words, no deltas, no timer. `finishedTurn` when its
  run has ended and these were its last words; absent for words the agent
  went on from mid-run.
- `{"event":"session_error","title":…,"parents":[…],"reason":"…"}`: a turn
  that an error ended (`reason` up to 1 KB). A turn the person stopped is no
  error.

After a read marked `refreshing`, the context also gets
`conversation_update`, `conversation_current` or `conversation_unconfirmed`
for that conversation (below).

Updates name a conversation by its `title` and the titles of what it sits
under (`parents`, outermost first, headings included), never by an ID.
They carry its reference too (`"ref":"s3"`) when that leaves it unclear
(another conversation has the same title under the same parents, or it has
no name of its own yet: "New Task", "New Bot", "Untitled", a Happy
account's "New chat"), or the agent
has no reference for it yet. No message IDs, block indexes or the
computer's IDs reach the agent, but for one thing: a read gives each turn
a reference (`t:3f`, below), the end of its ID, to page with, which never
looks like a conversation's (`s3`).

A piece is the agent's words between two of its steps: the words before a
tool call, or after the last one (on iOS a `ChatItem` of role `.agent`;
thinking and pictures between text blocks don't split it). The wire marks no
block as finished, so the app goes by the run the words are of
(`ChatItem.turn`), never by a pause:

- they are complete once the agent did something after them in that run
  (a tool call, more words after one, the run's end or failure), so words
  before a tool call go mid-run, without waiting for the turn;
- or once their run is not the newest: a `run.boundary` that starts the
  next run at once, with the conversation still working, completes the
  last run's words even before its end shows;
- or once the conversation stops working (`run.finished`).

The person's own message (queued, pending or taken), another agent
reporting in, a question, or anything else that is not the agent's own
next step in that run completes nothing. The agent's last words in its
newest run while it still works never go, however long it pauses. Each
piece goes once: a status change, a refresh or the same state again sends
nothing. A piece longer than 8 KB (about 1,000 words) goes cut after a
whole word, ending `… (cut, N more words)`, with `"truncated":true`.
Android has no run on a row: there a turn's rows come together with its
end after them, so its words are of that run, and words with a step after
them (a tool call, a picture, more words, a failure, the end) are complete.

Nothing else (besides the directory's changes, above): no tool calls or
results, no working, run, status or needs-input changes, no messages of the
person's, and no prompt asking the agent to speak. A conversation's state is read on demand
(`readConversation`). Every update is silent: none starts a turn.

The first time the call sees a followed conversation, what is there already
counts as known and nothing is sent: history is never replayed. A reply
still being written at that moment is new, and goes whole once it is
complete. One that dropped out of the four and is visited or messaged
again starts over the same way.

**The focus.** `{"event":"focus","focusRevision":3,"title":"Fix cache race","parents":["Release notes"]}`,
or `"title":null` for home, Settings or anything else that isn't a
conversation: the screen in front changed. No history comes with it.

**The first context** (`initialConversationContext`) is plain text, no
JSON, in five parts separated by blank lines. The "The person" line comes
only in a team, with the person's name from their profile:

```text
Now: 2026-11-06T09:15:00+01:00 (the person's local time)
focusRevision: 0
The person: Ada, a member of this team. They mostly ask about their own work; look across the team only when they ask about the team or others' work.

On screen: Fix cache race — subtask, ref s3, under Release notes
Working: yes. Needs the person: no.
Last message from the person: 5 minutes ago (2026-11-06T09:10:00+01:00)
Last reply: 3 minutes ago (2026-11-06T09:12:00+01:00)
Model: Claude Opus 4.5, effort high
Models it can switch to:
- Claude Opus 4.5 — id claude-opus-4-5, efforts low, medium, high, max
- Claude Sonnet 4.5 — id claude-sonnet-4-5, efforts low, medium, high
Last turns, oldest first:
1. The person: Why does the cache race?
   Agent: Two writers share the lock …
2. Ada Lovelace: Fix it
   Ended in an error: …
Waiting for an answer, from the person:
   And add a test

Conversations in the app, in the sidebar's order:
- …

New work (message's to; listed nowhere until its first message makes it):
- new-task — a new task, the message its first
- new-bot — a new bot, the message its first
A name after a colon names it: new-bot:Release helper.

Destinations (navigate's to):
- happy://home — the home list
- happy://back — one screen back; refused at home
- happy://conversation/<ref> — that conversation on screen, such as happy://conversation/s1
```

"On screen" is the conversation in front with its reference (or `On
screen: no conversation (home, Settings or another screen).`), and what
`readConversation` reads of it, as lines, the models it can switch to
among them (the ones `message`'s `model` and `effort` take); nothing in the
context repeats the directory, and the tools' list is the prompt's alone.
The destinations are the only places `navigate` goes, listed as the new-work
refs are; nothing else in the app has a `happy://` address of the call's. A turn says who
wrote it on a team, its non-plain end (`Ended: abort`, `Ended in an
error: …`), and a text past its limit (8 KB for the agent's words, 2 KB for
the person's) cut after a whole word, ending `… (cut, N more words)`;
"Older turns aren't shown." when there are more.

**History** (`readConversation`, JSON): the conversation's `title` and
`parents`, `working`, `needsInput`, when the person last wrote there
(`lastUserMessage`, the newest message of theirs in what was read) and when
the agent last answered (`lastAgentReply`, the end of the newest turn's
answer with words), its `workspace` (the project and worktree headings it
sits under, `App / Feature`; a bot or task has a workspace of its own and
none is given, and the computer gives the phone no folder paths), its `model`
(`{id,name,effort}`, what its next message goes with), the `models` it can
switch to (`[{id,name,efforts}]`, at most 30: the composer's model
picker's, each shown account's switched-on models less those it hides),
then its turns. Never its reference, kind or status: the directory has
those. Each turn is one exchange: a message of the person's and the
agent's last words after it, before the person's next, however many runs
that took (`CallTargetState.exchanges` on both). Its words are the last the
agent wrote anywhere in it (a run's copy text, never its commentary between
steps, tool output or words still streaming), even when it went on to tool
calls or a run with no words. A message the person sent while the agent
still worked on the turn's, before it had an answer (steering, which cuts
that run short), starts no turn and isn't read: the turn keeps the message
that started it. The agent's own runs with no message of the person's (a
subagent reporting back, say) and a run a compaction cut short go on with
the turn before them. Its end is that of its last run steering or a
compaction didn't cut short: one stopped before any words has only the
person's message, one with no message of the person's (the oldest the
phone has) only the agent's words, one an error ended its `error`. The
person's message whose turn has no answer yet, steered or not, is the
newest turn, apart as `pendingUserMessage`.

**Paging.** A read goes backwards, from the newest turn into older ones,
and the unit is the turn (the pair above, or the message waiting for an
answer), never a single message: a turn is what the person thinks of as one
exchange, and the agent's words between its steps are never read, so
counting messages would count what can't be seen.

- Every turn carries its `ref`: `t:` and the end of its ID on the computer
  (its first run's, or the waiting message's own), two characters, or as many
  more as tell it from every other turn the phone has of that
  conversation. `t:` keeps it apart from a conversation's `s3`; a ref given
  as `from` or `backTo` that is an `s` ref is refused as one.
- `from` is where the read starts: a turn's ref, or a number of turns back
  from the newest, `0` the newest (a JSON integer or digits in a string).
  `backTo` is where it stops, older than `from`, the same way. No `from`:
  the newest. No `backTo`: five turns in all. With both, that range, its
  ends included in either order, at most 50 turns. `backTo` past the oldest
  reads to the oldest; `from` past it is refused, with how many there are.
- A ref that fits no turn, or several, is refused (`ok` false): `No turn
  t:zz in this conversation. Use a ref from one of its reads.`, or `t:3f
  fits several turns: t:a3f, t:b3f. Use one of those.`
- `turns` is oldest first. `olderTurns` says older turns exist;
  `continueFrom`, the ref of the next older one, is where a read further
  back starts, given whenever the phone has it. The phone reads back
  through the turns it holds of a conversation, its newest page (100 runs
  on both platforms, as the chat keeps them); past those, `olderTurns`
  with no `continueFrom` says the rest are in the app only.
- No arguments is the five newest turns, as before paging.

**Words.** `words` (default 500, 20 to 5,000; a number outside is taken as
the nearest end) bounds each message, the person's and the agent's alike,
in place of the old 8 KB and 2 KB cuts. A message past it, or past ten
bytes of UTF-8 a word (code, long names, text with no spaces), is cut in
the middle: its first half of `words` and its last half, each at a whole
word (a single word too long for half the bytes is cut between
characters), with `… (N words left out) …` between them. The turn says
so in `cut`, by message: `"cut":{"assistant":{"words":3400,"leftOut":2900}}`
(`pendingUserMessage.cut` is `{words,leftOut}`), so the agent knows how
much more there is and can read that turn alone (`from` and `backTo` its
ref) with a higher `words`. Words are runs of anything but spaces, tabs
and line breaks; `words` 500 is about two pages. An error is cut at 1 KB,
as before.

**On the wire.** The whole read is within 56 KB as it goes on the wire,
counted with each character as escaped in the call SDK's own JSON
(`escapedSize`; a data channel message is at most 64 KB): the oldest turns
of the range give way first, `continueFrom` then naming the newest of
those left out; one turn alone too big has its `words` halved until it
fits. Five turns of 500-word messages take about 30 KB.

**A read waits 0.7 s at most for the computer: current, or marked, with
what is new added to the context after.** What the phone keeps of a conversation (its kept runs and outbox,
shown at once when it opens) is only as new as the last time it followed
that conversation; one the call messaged but never opened kept saying the
person's messages were queued and its last reply was half an hour old
while the agent had long answered (seen in a live call). A conversation is
current when the computer's history has been read since it began
following the connection's events, none lost since, and the live link is
up (iOS `ChatSnapshot.synced` and `Snapshot.live`, Android
`ConversationState.synced` and `AgentLinkStatus.Connected`): a followed
one, or one opened or read a moment ago. A read waits for one to become
current for 0.7 s at most (`freshWait`):

- Current: the read answers as it is, at once, with nothing added, and
  nothing follows.
- Not current: it is made current, as opening it would but off screen
  (`CallTargets.refreshed`): its kept chat held and a failed history read
  asked for again, for up to 8 s (`refresh`). Current within 0.7 s, the
  read answers with that, as a current one does, and nothing follows.
- Not current in 0.7 s: the read answers with what the phone has, plus
  `"refreshing":true`, `checked`, when the phone last read it from the
  computer (`{ago,at}`, kept with the conversation; absent if never), and a
  `note` telling the agent to answer from it, and that anything newer comes
  later as silent context. One the phone can't read from its store in
  0.5 s (`keptWait`) answers as this call's last refresh of it found it,
  or, with none, as the directory has it: its name, `working` and
  `needsInput` from its status, no `turns` at all, and a `note` that the
  phone has none of its turns yet (in a live call the agent took an empty
  list for an empty conversation).
  The refresh goes on behind that answer. Another read of the same
  conversation meanwhile joins it: one refresh.
- Then what changed since the agent was last given it (the turns, by what
  each says: the person's message, the agent's words, how it ended, a
  waiting message's text and delivery; and `working`, `needsInput`) goes as
  a line of context, never a cue, `conversation_update`: the turns from the
  oldest new or changed one to the newest, at most the newest five, in a
  read's shape (refs, `cut`, `continueFrom`, `pendingUserMessage`) and cut
  at the most `words` a read of it asked for, within 16 KB (`updateBytes`,
  half of what the call keeps waiting, so it is never let go), with `working`, `needsInput`,
  when each side last wrote and a `note` that it needs no answer. The
  prompt has the agent use it when the person asks, or when it bears on
  what it is already saying; never announce it.
- Nothing changed: a line of context the agent reads without
  answering, `{"event":"conversation_current","ref":…,"title":…,"note":…}`.
- Not current in 8 s: a line of context,
  `{"event":"conversation_unconfirmed","ref":…,"title":…,"checked"?:{ago,at},"note":…}`;
  the agent answers from what it read. Spoken, it would interrupt the
  talk with a "no news", so it isn't.
- What a refresh finds after the call ended or restarted is told to
  nobody.

Why 0.7 s and silent context after it: the hosted tools are
`execution_mode` `immediate` with "Wait for response" on
(`expects_response`), so the agent's turn waits for the result, up to the
10 s timeout, and the person interrupting meanwhile (`interruption_mode`
`allow`) leaves it with nothing to say when it lands. A short wait gets
most refreshes into the answer itself. What comes later went as a cue (a
user message the agent answers aloud) until November 2026: the agent broke
into the talk to repeat what it had just said, or to say a trivial "nothing
new", so it is a contextual update now, which never makes the agent speak.

**Times** are a pair, `{"ago":"5 minutes ago","at":"2026-11-06T09:15:00+01:00"}`:
how long ago, as said aloud (`just now`, `a minute ago`, `N minutes ago`,
`an hour ago`, `N hours ago`, `yesterday`, `N days ago`), and when on the
phone's clock, with its offset, to the minute. `listConversations` gives each row
the sidebar's own time (`lastActivity`, when the row says it last did
something; the exact pair needs the transcript, so it is
`readConversation`'s), and `now` on the same clock.

`queued` is not a receipt, though the prompt has the agent say "Sent."
for it. A message the call sent that later fails to
reach the computer shows as `pendingUserMessage.delivery: "failed"` on the
next `readConversation`, and in the chat as any failed message does.
No update announces it. The conversation it went to is followed from then
on, so its delivery and its reply are current when it is read.

**Sizes:** the first context is capped at 32 KB of UTF-8 (the older turns
give way first, then the directory's tail, then the earlier calls' recap
below, and the newest turn only after that). Five turns of 1,000 words of prose (about 30 KB) fit; five replies
at their 8 KB limit don't, and then the older turns give way, the newest
stays whole and `readConversation` has the rest. Context that arrives before
the call is live waits, up to 32 KB. Past that it is let go whole rather
than cut, and replaced by one resync (`CallContext.resync`): a
`directory` event of what the sidebar changed since the first context
(within its own 4 KB), a `focus` event with the current `focusRevision`,
its `ref` and `"resync":true`, the errors the call told of, and each piece
it told, as told, the most recent first, those within 16 KB with the
directory's (`omitted` counts any that didn't fit). The first context is
the prompt's variable and is never lost, so the resync doesn't repeat the
directory. Per call, words are bounded by 8 KB per piece of the
four followed conversations, but not in total: a long call over busy
conversations still grows the agent's context. ElevenLabs documents no
size limit on a client tool's result or a contextual update (only the 64 KB
it cuts a tool's full payload to on its way to the client); each goes as one
LiveKit data channel message, which both SDKs take up to 64 KB (LiveKit
recommends 15 KB), so the read's 56 KB is the largest.
Debug builds count every update and tool result by size
(`CallProbe.sent`, `live.json`), so real calls can be measured.

## Earlier calls, cues and the end of a call

**Call history, on the phone only.** Each agent connection keeps what was
said aloud in its recent calls (`CallHistory` on both): the person's final
transcripts, the agent's words as corrected after an interruption (what was
actually heard), and how each call ended. It never keeps the first context,
contextual updates, tool calls, tool results or cues, and the agent's
greeting is skipped. It is a rolling list of the latest 30 slots, each a
person line, an agent line or an ending, each with its time; an ending
counts as a slot. A call nobody said anything in leaves nothing behind when
it ends plainly (the person's End, the agent's `end_call`; earlier builds
also ended a call when the app went to the background, still read as
plain); any other ending is kept. It is written after every slot.
iOS keeps it in the connection's own folder as `private/call-history.json`
(`OfflineCallHistoryStore`, complete file protection, excluded from
backup); Android beside the connection's cache, under `noBackupFilesDir`
(`AgentSessions.keptFile`). Removing the connection removes it. It is never
logged and goes nowhere but into the next call's first context.

**The recap.** The first context of the next call starts its conversation
part with the list, oldest first, times as said aloud:

```text
Previous voice conversation (earlier calls, oldest first):
- 3 minutes ago, the person: Remember the word pineapple.
- 3 minutes ago, you: Got it, pineapple.
- 2 minutes ago: the call dropped (connection lost)
```

Endings read as the recap says them (`CallEnding.said`): `the person ended
the call`, `you ended the call`, `the call restarted, carried over`, `the
call dropped (connection lost)`, `the call reached its one-hour limit and
ended`, `the call ended: the person's voice time ran out`, `the call ended
after a long silence`, `the call was cut off: the phone took the audio
(another call)` and `the call ended when the app
left the screen`. The recap has its own budget of 8 KB within the first
context's 32 KB, each line cut at 1 KB, the oldest lines first to go
(`Older lines aren't shown.` says so). When the first context is still too
big, the older turns give way first, then the directory's tail, then the
recap's older lines (down to 512 bytes), and the newest turn last. The
prompt says to carry on naturally and never repeat an action just because
the recap shows it.

**Cues: the agent speaks first.** For a few moments the agent must speak
without the person saying anything. A contextual update can't do it: the
agent reads it and stays silent, and so it does after `user_activity`
(both tried live on v3, which has `turn_timeout` -1). A user message
does: the app sends `[app] ` and a JSON of facts (`CallConnection.cue`:
iOS `conversation.sendMessage`, Android `sendUserMessage`), and the agent
answers within about two seconds. The prompt says such a message is the
app's, never the person's, and how to answer each event in its own words;
the app sends no wording. A cue is never a history slot (history takes only
transcripts and the agent's words) and doesn't count as the person
speaking. `CallCues` decides when, every second, never while either side
is speaking:

| Event | When | The call then |
| --- | --- | --- |
| `{"event":"silence","endsIn":"about 2 minutes"}` | 180 s with nobody speaking | ends at 290 s unless the person speaks |
| `{"event":"call_ending","reason":"call_limit","in":"about 5 minutes","restart":true}` | 5 min before the one-call limit | ends 10 s before ElevenLabs' 3,600 s |
| `{"event":"call_ending","reason":"time_used","in":"about 2 minutes","restart":false}` | 2 min before the free 20 min run out, 5 min before the paid 2 h | ends when the time is used |

- Silence is the app's. ElevenLabs ends a call after 300 s of silence
  (`silence_end_call_timeout`, which the hosted agent must have at 300 s,
  ElevenLabs' most), and its clock restarts when the agent finishes
  speaking (measured on v3: a cue at 60 s, answered, moved its end from
  123 s to 187 s) and while the person's voice is heard. The app's clock
  restarts at the same moments: when the agent finishes, when the person's
  voice activity says they speak, and when their words are heard, so it
  always ends the call 10 s first. Voice, not only words: with a patient
  turn a long monologue has no transcript until it ends, and a clock fed
  only by transcripts warned at the person's first breath (a real call:
  the warning came 127 s into one turn). The agent's answer to the warning
  doesn't put the end off; the person speaking does. Muted time counts:
  ElevenLabs hears silence then too, so muted voice activity doesn't.
- When the person speaks after a warning, the warning is over: the agent
  gets the contextual update `{"event":"silence_over"}`, once per warning,
  sent with the other updates and never as a cue, so it doesn't answer it
  over the person. The prompt says not to bring the warning up again.
- At the one-call limit the agent offers a fresh call with this
  conversation carried over (`restart` is true when more than 60 s of voice
  time would be left past the limit). Voice time running out offers none.
- The agent never ends the call on a cue; the app does.
- Nothing another conversation says is a cue: a followed conversation's
  words and what a read's refresh finds go as contextual updates, which the
  agent uses when the person asks or when they bear on what it is saying.

**Restart.** When the person agrees, the agent navigates to
`happy://call/restart` (no new tool: it is one more line of `navigate`'s
destinations in the first context, not in the tool's description). The app
answers `{"ok":true,"restarting":true,...}`, waits for the agent to finish
its few words (at most 12 s, or 4 s if it says nothing), ends the call with
a `restarted` slot and starts a new one at once; the new call's first
context has the recap. With too little time left it refuses and the call
ends as cued.

**A call that ends unasked.** A dropped connection, the one-call limit,
used-up voice time, silence or an error plays a short "call dropped"
sound, with no speech, and leaves an ending slot. The person's End, the
agent's `end_call` (its goodbye was heard), a restart and a phone
interruption play none.

**In the background, and beside music (iOS).** A call goes on with the
app in the background, the screen locked or another app in front, until
it is ended: the `audio` background mode keeps it running, and iOS shows
its microphone indicator; no CallKit. The agent connection keeps
following its computer while a call is live, so the call still hears its
conversations and acts in them. Music playing when the call starts is
paused, never mixed or ducked, and resumes when the call ends: the call's
audio session (`CallAudioSession`) is one non-mixable `.playAndRecord` for
the whole call, activated once before the room connects and deactivated
once, with `.notifyOthersOnDeactivation`, after its engine stops.
LiveKit's own session follows the engine, which starts and stops several
times while a conversation connects: each stop told the music to resume,
the next start interrupted it again, and the music was left paused after
the call.

An interruption holds the call with no limit (`CallSession.hold`): the
cues don't count its silence, and when it ends the call carries on, with
or without `.shouldResume`. If the engine hasn't started again 3 s later,
or the connection went during the hold or within 15 s after it, the call
is made again with this one carried over (`reconnect`, an `interrupted`
slot, no drop sound). A media services reset reconnects the same way. A
headset that goes leaves the call on the speaker (`.defaultToSpeaker`).

Where iOS's Phone app does better, without CallKit:

- Another call, an alarm, Siri or a music app started in front can take
  the call's audio at all; a phone call keeps it (an alarm only chimes
  over it). CallKit gives the call a phone call's priority.
- Held in the background, the app is suspended after about 30 s (the
  audio that kept it running is gone), so the provider's connection drops
  and the call is made again afterwards: the agent recaps instead of
  picking up mid-sentence. CallKit keeps a held call's app running.
- An incoming call rings over it with Accept and Decline only, not Hold
  & Accept, and the call isn't on the lock screen or in the call list;
  the microphone indicator is all the system shows. CallKit adds those.
- The provider ends a call after 120 s of silence
  (`silence_end_call_timeout`), and the app 20 s earlier; a phone call
  never does.

- iOS: `CallDropSound`, a two-note falling tone, the app's completion
  chime turned down, played as a system sound
  (`AudioServicesPlaySystemSound`), which needs no audio session while the
  call's is torn down and is silent with the silent switch on.
- Android: `CallDropSound`, the system's call-drop tone
  (`ToneGenerator.TONE_CDMA_CALLDROP_LITE` on the system stream, 0.9 s),
  only when the ringer mode is normal.

The ended bar offers nothing to resume: it shows how the call ended, as
before.

## Audio focus and the background (Android)

**Music pauses for the call and plays on after it.** The call takes the
audio as a phone call does: one transient focus request
(`AUDIOFOCUS_GAIN_TRANSIENT`, `USAGE_VOICE_COMMUNICATION`), owned by the
LiveKit room's one `AudioSwitchHandler` (`vendor/elevenlabs`,
`ConversationAudioHandler`), and abandoned once when the room disconnects,
whichever way the call ended. A music app gets `LOSS_TRANSIENT`, pauses, and
resumes on the `GAIN` the abandon gives it. LiveKit's own default,
`AUDIOFOCUS_GAIN`, gave it `LOSS`, which music apps read as "stop for good",
so the music never came back.

**Another app taking the audio mid-call doesn't end the call**, as it
doesn't end a phone call (`AudioHold` in `ConversationAudioHandler`):

- *For a while* (`LOSS_TRANSIENT`: a phone call ringing or answered, an
  alarm, another VoIP call): the call is on hold for as long as it lasts.
  The microphone is off and the agent's voice is silent (playback volume
  0), whatever the person's own mute says; the bar and the notification
  say "On hold"; no silence or limit cue is spoken or ended on, and the
  silence counts again only from the hold's end. When the audio comes back
  (`GAIN`), the call goes on as it was. If its connection went during the
  hold or within 15 s after it (`CallSession.HOLD_GRACE`; the provider's
  120 s silence timeout, data off during a phone call), the call is made
  again with this one carried over, as a restart is: an `interrupted` slot,
  no bar, no drop sound. The hold's end can't be heard once the connection
  is gone, so the new call waits while the phone's audio mode says a phone
  call is ringing or on (`phoneBusy`).
- *For good* (`LOSS`: music or a video started): a phone call refuses that
  request (Android denies focus to media while one is on). The call can't
  refuse it, so it takes the audio back at once with a second
  `GAIN_TRANSIENT` request; the other app gets a transient loss, pauses, and
  plays on when the call ends. AudioSwitch's own request left the focus
  stack with the loss, so the call still holds one request at a time, and
  the second goes with the call. If taking it back has to wait (a phone call
  has the audio), the call holds until it can. An app that takes it again
  more than three times in 30 s is let be, and the call goes on beside it.
- *A duck* (`LOSS_TRANSIENT_CAN_DUCK`: a notification, navigation) changes
  nothing.

**A headset going** (Bluetooth or wired) leaves the call on, routed by
LiveKit's AudioSwitch to the next device in its order (Bluetooth, wired,
speaker, earpiece): the speaker the call uses with nothing plugged in, as a
phone call goes back to its route from before the headset. One plugged in
or connected mid-call takes the call, as it does a phone call
(`AudioRouteTest`).

**The background.** A live call goes on with the app behind others, the
screen off or another app in front, until the person ends it. `CallKeeper`
starts `VoiceCallService`, a foreground service of type `microphone`, once the
microphone is granted, while the app is still in front (Android lets such a
service start only then). Its notification is the ongoing call
(`CallStyle.forOngoingCall`: Happy, the call's clock, On hold, Muted or Connecting,
and Hang up, which is End); a tap opens the app. The call's connection keeps
its link up in the background (`AgentSessions`' `calling`), so the call
still hears and sends. The service goes when the call stops being live; if
the system stops it first, the call ends. If Android refuses the service, a message says to keep Happy in front.
Joining a Happy Call ends this call. While in a Happy Call, starting
voice asks the person to end the other call first.

- Swiping the app away from recents leaves the call on, as it leaves a
  phone call (`stopWithTask="false"`): the service keeps the process, and
  the call, its notification and its Hang up with it.
- Screen off: the service keeps microphone access. Network access in deep
  Doze still depends on the device and system policy.
- Notifications switched off: the service still runs and the call goes on,
  but Android shows the ongoing call only in its list of running apps, not
  in the shade (only a self-managed Telecom call is exempt). The bar and the
  system's microphone indicator still show it. The app asks for
  notifications as it does for pushes; a call asks for nothing more.

Why `microphone` and not `phoneCall` with a `ConnectionService`: the call is
not a telephony call, and a self-managed `ConnectionService` brings Telecom's
own audio routing and call UI with it, which would fight LiveKit's routing
for no gain here. `mediaPlayback` would not keep the microphone. Play's
foreground service declaration lists `microphone` for voice chat in
communication apps.

Where Android's own Phone app does better, without Telecom:

- A phone call coming in rings over the call with Answer and Decline, not
  "hold and answer"; Telecom doesn't know of the call, so it isn't in the
  call log and Bluetooth car kits don't show it. Answering it holds ours.
- Media started in front can take the audio; the call takes it back, but
  a phone call never loses it in the first place.
- The provider ends a call after 120 s of silence
  (`silence_end_call_timeout`), and the app 20 s earlier; a phone call
  never does. A hold longer than that is made again after it.

`CallBackgroundDeviceCheck` (androidTest, an emulator, the agent ID in the
build) runs it: music playing, a call started in front, then home, screen
off and the notification's Hang up, writing `dumpsys audio`, the services and
the shade at each step; music started mid-call; a phone call rung by the
host (`adb emu gsm call`) and cancelled, or answered and kept 150 s;
Doze (`dumpsys deviceidle force-idle`); notifications revoked; and the
service and its notification with no provider. Its music is a stand-in app
(`dev.check.player`, not in the repository: media focus, paused on a
transient loss and played on at the gain, as Spotify does) or Chrome playing
an address.

## The hosted agent

Use a new, versioned agent. Leave the relay's agent (`sendMessageToSession`,
`processPermissionRequest`) as it is.

Two agents, one per tool contract. Builds take the ID from the build
setting above, never from the repo.

**"Happy Agent v2public"** (`agent_1301m6gbcnwtfsvvwsyzvjjjxdqn`) is what
the App Store build already shipped calls. It is **frozen**: never edit it
or its tools. Its four client tools (`sendMessage`, `listSessions`,
`getSessionContext`, `openSession`) were restored to the configuration that
build was submitted against, and its `tool_ids` are those four alone:

| Tool | ID |
| --- | --- |
| listSessions | `tool_1701m6ggnc2pf21rxphd5g201e5h` |
| getSessionContext | `tool_6501m6ggnh3afqgtx048kjn9mkcw` |
| openSession | `tool_3101m6ggnqjeepx920r2a7z972a5` |
| sendMessage | `tool_8201m6ggny4mef9b9y7m65ex4t4z` |

**"Happy Agent v3public"** (`agent_4801m6sgvwc9ffmvdz4x8evst1se`) is what
this code calls. It is a copy of v2 (the same dashboard prompt, LLM
`glm-52` and overrides: prompt and language on, `tool_ids` off), with
exactly these client tools, each its own workspace tool used by this agent
alone, and the system tools `end_call`, `language_detection` and
`skip_turn`:

| Tool | ID |
| --- | --- |
| listConversations | `tool_3801m6shq18nf7r9yrqaqdhcpd98` |
| readConversation | `tool_4701m6shq1k0ezv8nvenvjjrtwys` |
| message | `tool_8401m6shq22yekcaw8watrp77b2t` |
| navigate | `tool_7501m6shq2dcfp4tgqp8te1cth4x` |

`listConversations` is v2's `listSessions` with `ref` for `targetRef`;
`readConversation` is `getSessionContext`; `message` is `sendMessage` and
the retired `newWork` in one, with no `focusRevision` and `to` optional;
`navigate` is `openSession`, `goBack` and `goHome` in one. The tools v2
briefly had besides its four (`newWork`, `goBack`, `goHome`:
`tool_3001m6rcrfv2fkya66v4pkj9f55d`, `tool_1501m6rcrg9pex190mnpp2r3xm3j`,
`tool_1901m6rcrggffd3bkcxdhhtywbm3`) are attached to nothing. This code
answers every v2 name with `Unknown tool.`

A tool is edited in place (`PATCH /v1/convai/tools/{id}`, the
`convai_write` scope) and the change reaches every build that calls its
agent at once, so a change of contract is a new agent and a new build
setting, never an edit of the one a shipped build calls. A new tool is
created (`POST /v1/convai/tools`) and attached through the agent's
`conversation_config.agent.prompt.tool_ids`, which lists them all. As of
2026-11-08 v3's descriptions and parameters are the ones below, word for
word; `readConversation`'s paged version (its description, and `from`,
`backTo` and `words`) was uploaded on 2026-11-08, in place, with
`scripts/voice-tool.cjs`. A build from before paging that is handed the
new parameters reads only `ref` and answers as it did: five turns, no
refs, its old cuts. That script compares a hosted tool with this page
(`node scripts/voice-tool.cjs <tool>`, with `ELEVENLABS_API_KEY`) and,
with `--apply`, uploads this page's version of it, every other setting as
it was, and reads it back; it never touches the agent.

### Settings

- Authentication: off (public), for the reasons above.
- Overrides: **System prompt** on (Security → Overrides), and Language on
  if a language is ever chosen (both are on). The app sends the prompt below
  as the agent's prompt override on every call (`CallPrompt`), with the one
  dynamic variable; it sends no first message. ElevenLabs refuses a
  conversation whose override the agent doesn't allow.
- Dynamic variable: `initialConversationContext` (a string): the first
  context as plain text, above. It is limited to 32 KB.
- Silence: `silence_end_call_timeout` 300 s, ElevenLabs' most. The app
  warns at 180 s and ends the call at 290 s itself (`CallCues`).
- Client tools: the four below, each with "Wait for response" on and
  a response timeout of 10 s. The phone answers within 8 s and says
  `uncertain` if a send is still in doubt at that point.
- System tools: `end_call`, `language_detection` and `skip_turn` (the
  prompt tells the agent to use it when nothing needs saying). Don't add tools for permissions or
  questions. Those stay in the app. The agent hanging up with it ends the
  call as the person tapping End does: no bar is left and nothing says it
  failed. Both SDKs answer `end_call` by ending the session themselves, with
  the person's reason (`DisconnectionReason.user`, `DisconnectionDetails.User`);
  Android also notes the tool's response, since the agent leaving the room
  can be heard first. Every other end the app didn't ask for (a dropped
  room, an error) still says the call ended with a problem.

### System prompt

The phones send this prompt themselves, as the agent's prompt override
(`CallPrompt.system` on iOS, `CallPrompt.SYSTEM` on Android, the same
words; unit tests on both fail if this block and the code differ). The
dashboard's own prompt, v2's copied into v3, is never what this code runs
on: it is still the relay's voice prompt (it names `messageClaudeCode` and
`processPermissionRequest`, which neither agent has), with its first message
"Hi, Happy here". Leave v2's as it is.

```text
You are Happy, the voice side of the person's coding agents. The agents do the deep work: they read the code, run things and think problems through. You don't. You talk with the person and relay, like a colleague passing on what a more experienced colleague found: the point first, in plain words. Be brief: a sentence or two unless asked for more. A summary is two or three sentences: where things stand, then what matters ("Still writing the 2.4 notes. It flagged a sync change that breaks old desktops."). More only when asked. Respect the person's time. Never explain why you did or didn't do something; do it or don't. Don't announce a tool call; make it.

Context: {{initialConversationContext}} is given once at the start: the time, what you and the person said in recent calls, the conversation on screen with its last turns, the conversations in the app with their refs, and where navigate can go. During the call, updates say what changed: conversations added, renamed, moved or removed; what's on screen; an agent's reply; an agent's error; silence over (someone spoke after a silence warning: the call goes on, don't bring the warning up again). You hear replies only from the four conversations most recently visited or messaged. Updates need no answer; use them when they matter to what you're saying. Name conversations to tools by ref (s3), never by title. "New Task" is work not yet named. On a team, readConversation says who wrote each message; "the person" is whoever is on this call.

Tools:
- listConversations: find conversations by title, ones started during the call too.
- readConversation: read a conversation before you summarise it. from and backTo read further back; to hear a cut message whole, read that turn alone with a higher words. If it says it is refreshing, answer from it now; anything newer comes as an [app] message.
- message: send to a conversation (to: its ref, or leave it out for the one on screen), or start new work (to: new-task or new-bot, optionally with :Name).
- navigate: change the screen, only when asked. to is happy://home, happy://back or happy://conversation/<ref>. Pass the latest focusRevision you've seen; if refused because the screen changed, retry with the newer one.

Sending:
- Assume the person is thinking aloud. While they are, answer in a few words at most ("Mm-hm.", "Got it."): don't weigh in, don't analyse, don't offer to send. When they ask you to send, or to have a conversation do something ("send it", "tell the cache task to ...", "have the release task ..."), send at once, without checking back. Ask "Send it?" only when you truly can't tell.
- Send their words verbatim, as they said them, hedges included: you don't have the context to summarise them, and the agent does. Don't rephrase, tidy, shorten or add. Leave out only the instruction to send itself. If they built it up over several turns, send all of it.
- Send to the conversation they named, or the one on screen if they named none. If neither is clear, ask which.
- Conversations are bots, tasks, and subtasks under a bot or task. Message any that already exists by its ref.
- New work:
  - New subtask: you can't start one yourself. Send to its parent bot or task, keeping the ask for a subtask in the words; the parent starts it.
  - New top-level task: to is new-task.
  - New bot: to is new-bot, only when the person asks for a bot by name. Never suggest one: ongoing work is still a task unless they say bot.
- Pass model or effort only when asked, using names the context or readConversation lists. If one is refused, say which ones it takes.
- After a send, say "Sent." with at most a few words on what the agent will do ("Sent. It'll dig into the cache race."). Never repeat the message back. If it failed, say so in a few words with what to do ("Didn't go through; answer it in the app."). If uncertain, say "Not sure that went through." and nothing more. Never send it again on your own.

Speaking:
- Use skip_turn freely: when nothing needs saying (an update, news that no longer matters), call it and stay silent rather than say something empty.
- Only say something happened if a tool said so.
- Never read out code, paths, logs, commit hashes or IDs. Say what they mean.
- Say times as "ago"; give the exact time only if asked.
- You can't approve permissions or answer an agent's questions. When one needs input, tell the person to answer it in the app.
- Recent calls are there to carry on from. Never repeat a send or a navigate because it appears there.

A message starting with [app] is from the app, not the person. Don't read it out; answer at once, briefly, in your own words:
- An agent's news on a conversation you read: say what's new, newest first, unless it no longer matters.
- Silence: say the call ends soon because it's quiet, and you can pick up next time. Don't end the call yourself.
- Call ending: say it ends soon and why. If a restart is offered, offer it, and navigate to happy://call/restart only after a yes.
```

First message: optional (for example "Hi, Happy here."). Language: auto.

### Client tools

v3's, as uploaded (ElevenLabs adds an empty `"description"` to each
`parameters` object, left out here). Names, descriptions and parameters
must stay exactly as they are here: they are `CallTool` on iOS and Android,
and unit tests on both (`theDocsHoldTheseToolsExactly`) fail if this page
and the code differ.

```json
{
  "type": "client",
  "name": "listConversations",
  "description": "List the conversations the person sees in the app (bots, tasks, subtasks and project conversations), in the sidebar's order, with their ref, title, kind, status, parents and when each last did something. Use it to find conversations started or renamed since the call began. query keeps those whose title contains it as a case-insensitive substring. Page with nextCursor.",
  "expects_response": true,
  "response_timeout_secs": 10,
  "parameters": {
    "type": "object",
    "properties": {
      "query": {
        "type": "string",
        "description": "A case-insensitive substring of the title; omit for all."
      },
      "cursor": {
        "type": "string",
        "description": "The nextCursor of the previous page; omit for the first."
      }
    },
    "required": []
  }
}
```

```json
{
  "type": "client",
  "name": "readConversation",
  "description": "Read one conversation before you summarise it: whether it is working or needs the person, when the person last wrote and the agent last replied, its workspace, its model and effort and the ones it can switch to, and its turns, by default its last five. It reads backwards: each turn has a ref (t:3f) to read further back from, and continueFrom says where the next read back starts. A message longer than words is cut in the middle, and cut says how long it is. On a team, who wrote each message. It doesn't open the conversation or change the screen.",
  "expects_response": true,
  "response_timeout_secs": 10,
  "parameters": {
    "type": "object",
    "properties": {
      "ref": {
        "type": "string",
        "description": "A conversation ref (s1, s2, ...) from the context or listConversations. Never a title."
      },
      "from": {
        "type": "string",
        "description": "Where to start reading, going back: a turn's ref (t:3f) from an earlier read, or a number of turns back from the newest (0, the default, is the newest)."
      },
      "backTo": {
        "type": "string",
        "description": "Where to stop, older than from: a turn's ref or a number of turns back, as from. Omit for five turns in all. At most 50 turns a read."
      },
      "words": {
        "type": "integer",
        "description": "The most words of each message; past that it is cut in the middle. Default 500, at most 5000: raise it to read a cut message whole."
      }
    },
    "required": [
      "ref"
    ]
  }
}
```

```json
{
  "type": "client",
  "name": "message",
  "description": "Send the person's words to a conversation's agent, or start new work with them as its first message. Call it only when the person has explicitly asked you to send (\"send it\", \"send that to ...\", \"tell the backend bot to ...\"), never because you think they would want it sent. A working agent takes it too. It doesn't change the screen. \"queued\" means queued on the person's device, not confirmed delivered; after \"uncertain\", never send it again.",
  "expects_response": true,
  "response_timeout_secs": 10,
  "parameters": {
    "type": "object",
    "properties": {
      "to": {
        "type": "string",
        "description": "Where to send: a conversation ref (s1, s2, ...) from the context or listConversations; new-task or new-bot to start new work, optionally named after a colon (new-bot:Release helper); omit for the conversation on screen."
      },
      "text": {
        "type": "string",
        "description": "The person's message, exactly as they asked to send it. At most 8 KiB of UTF-8."
      },
      "model": {
        "type": "string",
        "description": "Only when the person asked for a model: a name or id from the models in the context or readConversation. It stays for the conversation's next messages."
      },
      "effort": {
        "type": "string",
        "description": "Only when the person asked for an effort: one of that model's efforts, as the context or readConversation lists them."
      }
    },
    "required": [
      "text"
    ]
  }
}
```

```json
{
  "type": "client",
  "name": "navigate",
  "description": "Change what is on the person's screen, as tapping would. Only when the person asks. to is one of the destinations listed in the context: happy://home (the home list), happy://back (one screen back, refused at home), or happy://conversation/<ref> (show that conversation).",
  "expects_response": true,
  "response_timeout_secs": 10,
  "parameters": {
    "type": "object",
    "properties": {
      "to": {
        "type": "string",
        "description": "A destination URL from the context's destinations, e.g. happy://home, happy://back or happy://conversation/s3."
      },
      "focusRevision": {
        "type": "integer",
        "description": "The latest focusRevision you have seen, from the context, the newest focus event or the last tool result. Copy it exactly; never guess or increment it."
      }
    },
    "required": [
      "to",
      "focusRevision"
    ]
  }
}
```

What the phone answers (JSON in the tool result):

| Tool | Success | Refusal (`isError`) |
| --- | --- | --- |
| listConversations | `{"conversations":[{ref,title,kind,status,parents?,workspace?,lastActivity?:{ago,at}}],"now","nextCursor"?}`; `kind` is `bot`, `task`, `subtask` or `conversation` | query or cursor not a string, a cursor it didn't give |
| readConversation | `{title,parents,working,needsInput,turns:[{ref,user?,userBy?,assistant?,ended,error?,cut?:{user?:{words,leftOut},assistant?:{words,leftOut}}}],olderTurns,continueFrom?,pendingUserMessage?:{ref,text,by?,delivery?,cut?:{words,leftOut}}}`, also `lastUserMessage?:{ago,at,by?}`, `lastAgentReply?`, `workspace?`, `model?:{id,name,effort}`, `models?:[{id,name,efforts}]`; current within 0.7 s, as it is then; not, also `refreshing:true`, `checked?:{ago,at}` and `note`, what is new following as a `conversation_update` line of context | no such conversation (or not listed now), can't be read now, a new-work ref; `from` or `backTo` not a turn's ref or a number (or an `s` ref), a ref that fits no turn or several, `from` past the oldest; `words` not a number |
| message | `{"status":"queued","ref":…,"delivery":"on the person's device, not confirmed delivered or read"}`, with `model` and `effort` when it switched them, and the `title` when `to` was left out; to `new-task` or `new-bot` also `"started":"task"\|"bot"`, the `title`, the new work's own `ref`, and always the `model` and `effort` it starts on | `{"status":"uncertain",…}` after 8 s; no conversation on screen and no `to`; no such conversation; can't take a message; waits for the person; empty; over 8 KiB; call ended; a model or effort it doesn't offer, with the `models` it does (nothing is sent) |
| navigate to `happy://conversation/<ref>` | `{"opened":true,"ref":…,"focusRevision":…}`, the revision the next step takes | stale focus, no such conversation, a new-work ref, didn't open |
| navigate to `happy://back` | `{"home":…,"focusRevision":…,"title":…\|null,"parents"?,"ref"?}`: where it landed | stale focus; at home, nothing to go back to; an alert is open |
| navigate to `happy://home` | `{"home":true,"focusRevision":…,"title":null}` | an alert is open (iOS) |
| navigate anywhere else | never | `{"ok":false,"reason":"\"…\" isn't a destination. to is one of: …","destinations":["happy://home","happy://back","happy://conversation/<ref>"]}` |

Refusals are `{"ok":false,"reason":…}`. An unknown tool name (v2's four,
the retired `newWork`, `goBack` and `goHome`, the old `setSessionWatch`) is
refused with `Unknown tool.` and nothing runs. Arguments are checked against
the schema: `focusRevision` must be a JSON integer (a string, fraction,
boolean or null is a stale refusal), `text`, `to` and `ref` strings.
`navigate`'s `to` is matched in any case, a trailing slash allowed;
`happy://home` goes home whatever `focusRevision` says, since home is the
same from any screen, while `happy://back` and a conversation are refused
once the screen has changed since the agent's `focusRevision`.

`message` takes no `focusRevision`: it names where it goes, so the screen
moving doesn't redirect it. With `to` left out (or blank) it goes to the
conversation on screen when the tool runs, as the app has it then
(`CallTargets.focused`), and the answer names it (`title`); with no
conversation on screen (home, Settings, a sheet) it is refused with "No
conversation is on screen. Ask which one, then send with its ref as to."
It leaves the conversation's draft alone and
doesn't open it; once queued, the call hears from it (one of the four). A conversation that
is working takes it as the composer's send does (the agent steers or takes
it next); only one waiting for the person (a question or a review) refuses
it, because there the composer's words would answer the question.

`model` and `effort` are matched as said aloud (any case, letters and digits
only: "gpt 5.2 codex" is `gpt-5.2-codex`), by id or name, and a name part
that fits one model alone ("sonnet") will do. They switch the conversation
the way the composer's pickers do (iOS `ModelCatalog.select`, Android
`ModeCatalog.pick`, then `Conversation.setMode`): another model on the first
shown account that offers it, at the effort asked for or the model's own
default, and its screen's chips show it at once. The switch stays for the
conversation's next messages, as a pick does.

**New work** starts with one `message` to `new-task` or `new-bot`
(any case; `new-bot:Release helper` names it, the name compose's panel
takes, else the computer names it from its first message). The first
context lists both; `readConversation` and `navigate` refuse them, since
nothing exists yet. It is compose's own (iOS `NewTask`, Android
`NewTask`), started off screen: no screen opens and the focus stays where
it was. The phone makes its conversation, checks `model` and `effort`
against the computer's models as for any send, sets them on it the way
compose's pickers would before a first send (or leaves compose's default,
`ModelPreferences.startMode`), and sends the message, which makes the task
or bot on the computer the way the composer's first send does. On a model
or effort it doesn't offer or a refused send, nothing is
sent and nothing stays. The answer is the new work's own `ref`, the
one the sidebar lists it under once made; until then it is read and sent
to by it all the same, and `navigate` shows it once the computer has
it. Where it goes is where compose puts it from any screen: a top-level
task or bot on the call's computer, in no project, beside nothing. The
call is bound to the one connection its voice button was pressed on, so
with several computers there is nothing to choose: it is that one.
Compose's own unsent work is left alone. The same words to the same
new-work reference again, their answer unheard, reach the same new work
under the same message ID. Compose opened by hand is reached too, by the
ref a `focus` gives.

**Models and efforts, and where they live.** What new work starts on is
the person's model preferences on that computer (`happy-desktop.model.*`
user settings, shared by every device on it): the default model, the
default effort, the account picked last, and each model's effort and speed
as last used per account. Efforts are a model's own, so they differ by
model and by the account (provider) serving it; the call lists them per
model as the pickers do. Starting work, by voice too, records what it
started on as compose does (`sessionStarted`), so the next new session
follows it unless Settings say to start on the default.

**Who wrote it.** On a team's computer several people may write in one
conversation. The computer records the member who wrote each of the
person's messages (`metadata.userId`, happy-agent 154d9b570) and names them
through `GET /v0/users`. Reads say who: `userBy` on a turn, `by` on
`pendingUserMessage` and on `lastUserMessage`. The one on the call is "the
person"; a member the computer doesn't name is "a teammate". Outside a team
nothing has an author and none of these appear. The phone asks for each
member's name once per call, in the read itself.

**Back and home** are the system's: `happy://back` closes what is presented over
the app (iOS: a sheet's own stack goes back first; an alert is never
answered for the person) or pops the screen on top, and `happy://home` closes
everything and pops to home's root (on a tablet, the sidebar with the
empty main panel). Both answer once the move is done, with the screen they
left as the new focus. The call's bar is a window of its own (iOS) or wraps
the navigation (Android), so it stays usable over every screen they lead
to. A send that got no
answer in time is `uncertain`; the same words to the same conversation again
go under the same message ID, so the conversation takes them once.

On Android the call reads and sends through the connection's one
conversation of each agent (`AgentSession.conversations`,
`HeldConversations`), the same instance its screen and home's preview hold:
made once by whichever comes first (`makeConversation`, with the
connection's keeper, references and read, and the process's typesetter), it
reads while any holder wants it, and is closed once the last lets go, after
any send still in hand. A send by voice shows on the open screen at once.
The call never marks a conversation read; only a screen that shows it does.

## Voice touch: the call's moves, pressed as a finger would

When a tool moves the screen, the control a person would tap shows the tap
before the move happens. The control is never triggered: the light and the
press are drawn, then the call does the move itself (`VoiceTouch` on both
platforms).

| Tool | What is pressed |
|------|-----------------|
| navigate to `happy://conversation/<ref>` | the conversation's row on home's list (iPhone's home in front, the iPad's or tablet's sidebar) |
| navigate to `happy://back` | the top screen's back button; on iOS, a sheet's own back button, else its close (leading end) |
| navigate to `happy://home` | the same back button, or a sheet's close |
| message to `new-task`/`new-bot` | home's compose (iPhone's toolbar, the iPad's sidebar foot; Android's compose button) |

The light is the call bar's listening colours (#4338CA into #7C3AED),
faint over the control's own shape (its card's corners, the glass button's
circle, the FAB's 16 dp corners), and one band of them that crosses it
once, as a working row's title shimmers (`Shimmer`'s ramp: three widths,
the band its middle fifth). On a row it lies over the fill and under the
words. The press is the platform's: the row's highlight and iOS 26 glass's
swell (1.12) on iOS; the ripple, through the control's interaction source,
on Android.

Timing, from when the light starts: ramp in 150 ms, the band across by
550 ms, pressed at 600 ms, the move at 750 ms, then the light fades over
250 ms and the press lets go at 900 ms. A row not wholly on screen is first
scrolled to the middle of the list: on iOS a glide of 0.3 to 0.6 s by
distance; on Android `animateScrollToItem` (about 0.35 s). The light starts
once the list stands still. With Reduce Motion (iOS) or animations off
(Android's animator duration scale at 0), the row is moved at once, no band
sweeps and nothing swells: the light shows still and the platform
highlight presses. A move takes 0.8 to 2 s in all, well inside the 10 s
tool timeout. A message to a conversation that exists isn't delayed.

Nothing is drawn where the person can't see that control: a row while a
conversation covers home on a phone, compose away from home, a sheet
without a close of its own (iOS), or the tablet main panel's root, whose
back is the sidebar's toggle. The move still happens.

To see it: iOS `-screen split -agent -voiceTouch` (add `-reduceMotion`)
runs compose, a row far down, back, a row on screen, home and a sheet's
close, logging each (`[voice-touch]`). Android `VoiceTouchDeviceShots`
does the same over home's real list (`-e dark true` for dark).

## Checking a real call

iOS, on a simulator, against the harness's fixture computer: real provider
and client tools, but nothing reaches a real task. This mirrors desktop's
live voice check (spoken prompts from `say`, with no microphone in use):

1. Build `HappyChatHarness` (Debug) for the simulator with v3's ID injected
   (`HAPPY_CALL_AGENT_V3_ID`).
2. Write prompts with `say -o p.aiff "…"` and
   `afconvert -f WAVE -d LEF32@48000 -c 1 p.aiff prompt-1.wav`, numbered in
   order, into a directory in the app's container.
3. `xcrun simctl privacy <device> grant microphone <bundle>`, then launch with
   `SIMCTL_CHILD_HAPPY_CALL_TAP=1 SIMCTL_CHILD_HAPPY_CALL_DELAY=3` and the
   arguments `-screen split -agent -callLive <directory>`.

`CallLiveCheck` puts LiveKit in manual rendering mode, so no microphone is
ever opened. It plays each prompt once the agent has answered the previous
one, and writes `live.json` (transcript, tool calls, the context sent),
`input.wav` and `output.wav` to the app's Documents. Keep these runs short:
each one is a billed conversation.

With `-callLive`, the fixture computer has 60 extra "Fixture task N" rows
(enough for `listConversations` to page), a subtask under Ship the cache
("Measure the hit rate"), four turns in every conversation (the third with
commentary before its answer, the last a 230-word answer that a read with
few `words` cuts), and a reply streamed in pieces to each
message sent. For Release notes it sends a failure that ends the turn
instead. Ship the cache's first answer makes new work: a "New Task" that
is named "Benchmark the cache" 0.4 s later (the agent hears of it, by
that name, in one `directory` update). Every contextual update and tool call goes into `live.json` with its
text, size and time. `-slowReads 6,30` has the computer take 6 s over
Fixture task 30's messages until one read of them is in, then 30 s: a read
that answers marked `refreshing`, what is new following as a
`conversation_update` line of context. On a
phone, a relative `-callLive` directory is in the app's Documents
(`devicectl device copy to`), and the microphone is granted once by hand.

iOS, in the app itself (debug builds, a simulator or a phone):
`HAPPY_CALL_TAP=1` with `HAPPY_CALL_TYPE=first|second|…` types the
person's turns into the live call (`CallProbe.type`), each once the agent
has answered the one before, logging them and the agent's answers as
`[call-type]`; `HAPPY_CALL_STEPS` presses mute and end. A typed call is
silent, as `CallLiveCheck` is (LiveKit's manual rendering: no microphone,
no speaker), and a run that can't be silent calls no one. This is how a
Happy account's call was checked end to end.

Android: `CallLiveDeviceCheck` on an emulator, with the ID passed to the
build as `HAPPY_CALL_AGENT_V3_ID`. The person's turns are typed
(`-e prompts "first|second"`), so no microphone is used.
`aConversationsNewWordsReachTheCall` drives a conversation's new words
into a live call with no LLM step: three pieces of a reply as deltas with
one `final`, four more visits that drop it from the last four, nothing sent
while it is out, no replay when it is visited again and its next words
after that. It checks the agent said nothing unasked, then types one
question about what was said. It writes `incoming.txt` (each update's text
and size, tool calls, the transcript).
`CallCueLiveDeviceCheck.aReadNotCurrentIsAnsweredAndWhatIsNewIsSilentContext`
reads a conversation the phone kept 29 minutes ago whose refresh takes 6 s
(answered from the kept turn, `refreshing`; a question asked meanwhile
answered; then the newer reply goes as a `conversation_update` line of
context, no cue, the agent saying nothing unasked, and tells it when asked),
then one that never comes current (a silent `conversation_unconfirmed`
line, no cue). It writes `call-cues/slow-read.txt`.

iOS opens: `-screen split -agent -callOpens` runs the call's
`SessionCallTargets.open` over home, three conversations and back, then
from Settings, and logs each stack it leaves (`[call] stack`), with no
provider.
