# Product analytics

[`analytics-catalog.json`](analytics-catalog.json) is the source of truth.
Happy Desktop and the native iOS and Android apps send the events it lists
and nothing else. It lists each event's properties, the values they may
take, and which clients send the event, and how each event's account is
identified (its `identity` section). The catalog is byte-identical in
happy-desktop (`packages/happy-desktop-analytics/catalog.json`). Change it
here first and copy it there. Each client has a unit test that parses the
catalog and checks the client's own typed catalog against it. Happy Agent
(the daemon) sends nothing.

The rules every client follows:

- **Core usage stays minimal; onboarding and configuration record
  everything.** Core usage (conversations, messages, tasks, bots, chats,
  artifacts, voice) keeps few events. An event earns its place there only
  if it answers a question no other event answers. Anything that can be
  read off `message_sent` (the model family, the effort, the provider) is
  not its own event, and core screens have no tap tracking. Onboarding
  (desktop's local setup, getting in on every client, a server's gates),
  accounts, Settings and all configuration are recorded exhaustively, so
  we can see the paths people take and where they stop:
  every screen, sheet and dialog shown, with the place before it
  (`screen_viewed`, `onboarding_step_viewed`, `onboarding_gate_viewed`,
  all with `previous_screen`); every control used (`control_used`); every
  attempt and how it ended (`config_started` and `config_ended`, and the
  `sign_in_*`, `mobile_pairing_*`, `cloud_server_*` and
  `onboarding_gate_*` events where they already cover it); and every exit
  partway (`onboarding_left`). Both halves follow the same privacy rules
  below. Recording more means more events, never more kinds of data.
- **No private data.** A property holds a closed enum value, a count, a
  coarse duration bucket, a boolean or a version (numbers only; any
  `-`/`+` suffix is cut, anything else is null). A model is sent as its
  family from the catalog's `model_family_rule`, never as its id.
  It never holds text, IDs, names, paths, URLs, hosts, error messages, stack
  traces, device model, timezone or screen size. There are two exceptions.
  `app_crashed`'s code identifiers: class names and at most five
  `class.method:line` frames (never a message, file or argument), held to
  the catalog's `class_name` and `frame_list` patterns. And the account's
  identity, `happy_identity` and `connection_hash`, made only as the
  catalog's `identity` section says. Each client enforces this
  twice. A typed catalog means an unknown event or property does not
  compile, and a runtime allowlist at the send boundary drops anything else.
- **Identity.** `distinct_id` is a random install UUID, the same whichever
  account is open. It is never aliased to anything: no `$identify`, `alias`,
  `$groups` or person properties, and `$process_person_profile: false`,
  `$ip: null` and `$geoip_disable: true` are set on every event. Who did it
  is a property instead, computed on the client for the event's account:
  the conversation's or flow's, else the one on screen, else none. It is
  taken when the action starts (send, create, invite, sign in), not when
  its answer arrives. A flow that makes an account takes its kind from
  where it started (`identity.flow_accounts`), never from the screen.
  - `account_kind`: `happy_cloud`, `happy_relay`, `team_server`,
    `my_computer` or `none`.
  - `happy_identity`: on Happy Cloud
    `H("happy-identity:cloud:" + serverId + ":" + userId)`, which Happy can
    match to the Happy Cloud account; on a Happy relay account its `anonId`
    as it is, which Happy can't match; on My computer
    `H("happy-identity:agent:" + agentId)`; on a self-hosted team server, or
    with no account, the install ID. While an ID isn't known yet (no
    profile saved, an older Happy Agent), the install ID. A Happy Cloud
    event with no server (the account's sign-in, a failed server create) is
    `happy_cloud` with the install ID and null `connection_hash` and
    `member_role`.
  - `connection_hash`: `H("happy-connection:cloud:" + serverId)` or
    `H("happy-connection:agent:" + agentId)`, sent even before the user ID
    is known; null otherwise.
  - `member_role`: `owner` or `member` on Happy Cloud (from
    `GET /v0/permissions`), else null.

  `H(x)` is the lowercase hex SHA-256 of the UTF-8 string, first 32
  characters; the catalog has test vectors (`identity.hash.test_vectors`)
  and an attribution fixture (`identity.attribution_fixture`: the ids a
  client holds in, the four common values out) that every client's
  contract test reads.
  `serverId` and `agentId` are the server's or agent's health `instanceId`,
  `userId` the server's own user ID for the person. A self-hosted team
  server's operator didn't agree to Happy seeing their server, so nothing
  of it is hashed or sent. Timestamps are whole seconds.
- **No aggregates.** An event describes one action by one person. It never
  carries a count or total of state: accounts on the device, agents
  connected, members, tasks and so on. Count events in PostHog instead.
- **Nothing on disk but the install id** (and, on Android, the last JVM
  crash's `app_crashed` class names and frames, until the next start reads
  them or analytics is turned off). The queue, the dedupe sets, the
  throttle times and the onboarding walk and screen arrival state live in
  memory, and are only kept while analytics is on and consent is settled;
  unsent events are lost when the app quits. Opting out deletes the install id with everything else, and
  opting back in makes a new one. A stored switch that can't be read is
  off.
- **Requests** never follow a redirect, and go only to an https host (or
  a loopback capture host in a debug run).
- **Errors come first.** An error is recorded when a person saw it, not
  when it was thrown.
- **Events are named `<object>_<past-tense verb>`.** Core usage has one
  event per step, sent when the step succeeds. Onboarding and
  configuration use a few generic events with closed properties instead of
  one event per button: `control_used`, `config_started`, `config_ended`,
  `onboarding_left`. Names already in PostHog are kept.
- **Screen views and paths.** Screens, sheets and dialogs are recorded
  through `screen_viewed`. A core screen (home, conversation, activity,
  artifacts, artifact, handbook, vault) counts once per arrival, not
  again for the same screen within 5 seconds. Every other listed place
  (accounts, Settings and its pages, people, teams, computers, providers,
  plugins, and every configuration or onboarding sheet and dialog) counts
  on every arrival. A sheet arrives when it opens. When it closes, the
  place under it arrives again. None counts on a re-render or on coming
  back from the background. Onboarding's steps and gates keep their own
  events, `onboarding_step_viewed` (desktop's local setup, and getting in
  on every client: the welcome or Start, Happy Cloud's sign-in, email and
  code, the account's servers, create, the waitlist, and the phones'
  install, scan, restore, custom server, team server sign-in, QR sign-in,
  invite and profile) and `onboarding_gate_viewed` (a server's gates).
  All three carry `previous_screen`: the place shown just before, from
  one shared `place` list (the screens, `step_<step>`, `gate_<gate>`,
  `other` for an unlisted screen, `none` at launch). Following
  `previous_screen` from arrival to arrival gives the path. The mobile
  rating button also has an impression event because it may be
  offscreen. Nothing is counted on the device to be sent later.
- **Controls share one vocabulary.** `control_used`'s `control` names are
  the same on desktop, iOS and Android, so a funnel lines up across
  clients. Generic words (`back`, `close`, `swipe_dismiss`, `cancel`,
  `confirm`, `continue`, `skip`, `open`, …) are used wherever they mean the
  same thing. Otherwise the name is `<area>.<what>` (`welcome.my_computer`,
  `pair.scan`, `sign_in.google`, `gate.profile.skip`, `provider.connect`,
  `setting.analytics`). A new control takes an existing name when one
  fits; otherwise its name is added to the catalog first.
- **Its own module, easy to switch off.** Analytics lives in its own
  package or module on every platform behind one small facade. Deleting the
  module and its call sites removes it. Every client has an Analytics switch
  in Settings that stops sending at once and deletes everything analytics
  had.
- **Nothing is sent** from debug builds, tests, UI automation, or a build
  without a PostHog key (Info.plist `HappyPostHogKey` on iOS).

## Events

What each event means, in short. Its exact rule is its `fires` text in the
catalog. Desktop-only events are left out here.

Errors and results:

- `chat_failure_shown`: a failed agent turn's card is first drawn in the
  conversation the person is looking at, and the failure is at most 5
  minutes old. Once per message per device. `untyped` means a Happy Agent
  error without a typed failure. `provider_error` means the provider refused
  the turn; `provider_error_code` (version 15) says with which of its codes,
  such as `model_not_found`: the account may not run that model. Before
  version 15 these were sent as `other`. Happy CLI session errors are not sent.
- `chat_failure_action_clicked`: the person taps an action on a failure card.
- `agent_connection_lost`: the connection to the agent or relay was down
  for 10 seconds or more in the foreground. Sent once, when it ends.
- `cloud_delivery_changed` follows one Happy Cloud agent message from the
  original send. `pending` means delivery first had to wait for connectivity
  or retry. `failed` means the person needs to act. `confirmed` means the
  server has the message, even if the agent has yet to start work. A normal
  send produces just `confirmed`. Further attempts and repeated receipts
  do not count again. Each transition carries a `duration` bucket.
- `cloud_recovery_completed` measures from connection loss until the client
  has applied the required catch-up. It includes short interruptions and
  excludes the initial connection. Use `agent_connection_lost` separately to
  look at foreground outages of 10 seconds or longer.
- `cloud_sync_failed` counts episodes where a failed refresh leaves cached
  content stale. The surface is `home` or `chat`. Repeated failures on that
  surface count once until it catches up.
- `error_shown`: any other error a person saw. At most one per area and
  code every 10 minutes per device; the ones in between are dropped, not
  counted. A failed create is not one: it is its `*_created` event
  with `result: failed`. A Happy Agent conversation's failed history read
  (`conversation_load`) is one only when the chat is on screen with
  nothing to show; over the rows the phone kept, or off screen, it is not.
- `app_crashed`: the app died abnormally. Reported at the next launch from
  the OS's exit records, of which only the exception type or signal and the
  app version are read. On Android a JVM crash also carries its exception's
  class, its root cause's class and up to five frames (`exception_class`,
  `cause_class`, `crash_frames`), and a native crash its `signal`. On iOS a
  crash also carries its `signal`, Mach `exception_type` and
  `exception_code`, an Objective-C exception's class (`exception_class`),
  the crashed thread's top five frames as `binary+0xoffset`
  (`crash_frames`) and the app binary's UUID (`binary_id`), for
  symbolicating with the build's dSYM. Never the termination text, a
  message, addresses, memory regions, file paths or thread names.
- `rn_import_failed` (Android): at a start, the React Native app's account
  was on the phone but couldn't be opened, with why, at a start where it
  is the account the person would open (another readable account opens in
  its place, else the unlock screen shows; the account stays). Or, once, its
  server couldn't be trusted (`server_unconfirmed`). A Keystore read that
  throws is tried three times first; `error_class` and
  `error_cause_class` are the exception's platform classes (never an app
  class, a message or a trace), null for a reason that isn't an exception.
- `mobile_pairing_failed`: a phone pairing ended unlinked, with why.
- `sign_in_failed`: creating, restoring or signing in to an account failed
  (desktop too, for Happy Cloud and team servers). Leaving the flow sends
  nothing. On Android a Happy account's code is the
  step that failed: the key (`invalid_token`), the server's answer
  (`rejected`, `rate_limited`, `server_error`, `invalid_response`, which
  also covers a QR approval that doesn't open), the network
  (`unreachable`), or keeping the credentials (`storage_failed`).
- `voice_session_error`: voice failed to start or dropped.
- `paywall_error`: a purchase or restore failed, or a restore found nothing.
- `onboarding_gate_blocked`: a shown server onboarding gate went from
  passable to blocked (waiting on an owner, unavailable, or an update
  needed), once each time it does.

Usage:

- `app_opened`: desktop, once per launch. Mobile, a cold start or a return
  after 30 minutes or more in the background. It carries only the
  notification permission and whether it was a cold start. (It no longer
  says how many agents are connected: no aggregates.)
- `conversation_created`: a new conversation exists. On iOS that is when
  the Happy Agent has made the new work its first message asked for, or
  when a Happy CLI session started; never when the message is only queued.
- `message_sent`: the person sends a message. A new conversation is
  `source: new_session`; a send while the agent works is `is_steering`.
- `bot_created` and `task_created`: a create ends, `ok` or `failed`.
  `task_created` says where it was asked for (`source`).
- `mobile_pairing_completed` and `mobile_pairing_cancelled`: a phone
  pairing linked, or was left.
- `onboarding_way_chosen`: the person continues from Start (mobile) or the
  welcome choice (desktop) with Happy Cloud, My computer, a team server,
  self-hosted, or (phones) a scanned or entered code.
- `onboarding_step_viewed`: an onboarding step came on screen, once per
  arrival, with `surface` (first launch, adding an account, or signing in
  again) on the getting-in steps and `previous_screen` on every step, so
  each funnel can be read step by step. Version 10 adds the phones'
  `restore_account` and `custom_server`, and desktop's `server_sign_in`.
- `sign_in_completed`: a sign-in or account creation succeeded, by how
  (Happy Cloud, a Happy relay account made or restored, a team server, a
  computer's code), whether it made a new account (left out when the app
  doesn't know), from where (`sign_in_again` for any re-authentication),
  and for Happy Cloud, which sign-in it used (`sign_in_provider`: Apple,
  Google, GitHub or email). `sign_in_failed` carries it too.
- `team_server_signed_in`: signing in to a team server succeeded. Sent only
  with a team server's `sign_in_completed`, for one release, then removed.
- `cloud_server_created` and `cloud_server_joined`: a Happy Cloud server was
  made (with how long it took), or a new connection to one was added by an
  invite link, an invite code or signing in.
- `cloud_waitlist_notice_shown`, `_opened` and `_dismissed`: the notice
  that a Happy Cloud server let the account in off its waitlist came on
  screen (once per server per showing), was pressed to continue setup, or
  was closed. No properties, and no server or member id: they go with
  Happy Cloud install attribution (`identity.flow_accounts`).
- `onboarding_gate_viewed` and `onboarding_gate_completed`: a server
  onboarding gate was shown, once per arrival, and then accepted as done or
  skipped, once per walk, only if it wasn't done before the walk.
- `onboarding_completed`: `POST /v0/onboarding/complete` returned 200, with
  the part (organization when this device showed an organization gate),
  where the response lands the person and how long it took. On desktop it
  also still marks the end of local setup.
- `invite_created`: an invite link was made or an email invite sent.
- `rating_link_shown` and `rating_link_clicked` measure the boba dialog's
  “Yeah!” button on iOS and Android. Count the first time at least half
  the button is visible in each presentation. A tap also proves visibility.
  Count the first “Yeah!” before requesting an in-app review. “Not really”
  and dismissal only close the card. Both events require the same analytics
  consent generation and carry no extra properties. Neither event establishes
  that the store showed a sheet or that the person submitted a rating.
- `screen_viewed`: a listed screen, sheet or dialog became the top
  visible one, with `previous_screen`; the account switcher counts each
  time its menu or sheet opens. Core screens keep the 5-second rule;
  everything else counts each arrival.
- `account_switched`: the person's own selection changed the open account,
  by kind.
- `voice_session_stopped`: a connected voice session ended normally. It is
  also the voice usage event; there is no start event.
- `paywall_presented`, `paywall_purchased`, `paywall_restored`,
  `paywall_cancelled`: the purchase screen and how a purchase went.

Onboarding, accounts, Settings and configuration (version 11):

- `control_used`: the person used a control on an onboarding step or
  gate, or on an accounts, Settings or configuration screen, sheet or
  dialog (`screen`, from `tracked_place`). That includes buttons, links,
  rows, menu items, switches, pickers, back (button or edge swipe),
  close, a sheet swiped down (`swipe_dismiss`) and a dialog's cancel or
  confirm. One event per use. `control` comes from the shared vocabulary
  (see the catalog's `control` enum and the rules above). `open` is a row
  or link to another place, with `target`. A `setting.*` switch carries
  its new state in `is_on`. A control naming a vendor carries
  `provider_kind`. A control on a gate, or on a sheet a gate opened,
  carries `gate`. Nothing typed is sent: editing a field is not a use,
  submitting it is. Never on core screens.
- `config_started` and `config_ended`: one change to configuration
  (`action`, from `config_action`: connecting or disconnecting a model
  provider, adding, renaming or removing a computer, installing,
  enabling or configuring a plugin, invites, members' roles and
  removal, teams, removing an account or signing out, unpairing a phone,
  turning notifications or analytics on, the profile, secrets, policies,
  billing, synced settings, desktop's assistant sign-in, tunnels,
  repositories, and more). `config_started` fires when it begins.
  `config_ended` fires once when it ends: `ok`, `failed` with
  `error_code` (`config_error_code`: the shared error codes plus
  `invalid_input`, `invalid_credential`, `already_exists`,
  `limit_reached`, `payment_required`, `system_denied`, `storage_failed`,
  `browser_failed`), or `cancelled` when the person left it unfinished,
  with how long it took. Both carry `surface` (`onboarding`, `settings`,
  `other`), the `screen` it started from, and `provider_kind` and `gate`
  where they apply. What other events already cover sends no `config_*`:
  sign-ins (`sign_in_*`), phone pairing (`mobile_pairing_*`), creating
  or joining a Happy Cloud server (`cloud_server_*`), gate completion
  (`onboarding_gate_*`), permission prompts (`permission_result`),
  and desktop's setup (`onboarding_setup_result`). An explicit account
  selection uses `account_switch` for the attempt and outcome. Only a
  successful switch also sends `account_switched`, attributed to the
  destination. Count one of those signals when measuring conversions.
  A checkout starts when the person submits it. Opening the browser or
  seeing a change in the balance alone does not confirm a purchase.
  `failed` with `timeout` means the client could not confirm the outcome
  in time. Treat it separately from a payment refusal. Opening the billing
  portal has its own action (`billing_portal_open`).
  Turning analytics off sends nothing, because it
  deletes everything at once. `invite_created` is kept for continuity
  beside `config_ended`'s `ok` for `invite_link_create` and
  `invite_email_send`.
- The signup chat (step `interview`, version 14) says what it asked and
  what the person did:
  - `onboarding_chat_prompt_shown`: a question, a setup step's card, the
    theme picker or Complete came on screen, once per question. `wait` is
    how long the agent kept the person waiting for it.
  - `onboarding_chat_prompt_answered`: the server accepted this app's
    answer: which button (`answer`, `option_index`), theme, typed text
    (that it was, never what), or a step's card done or skipped, and how
    long it took.
  - `onboarding_chat_failed`: a failure or a stalled agent the person saw,
    once per episode.
  - `onboarding_chat_completed`: Complete went through. Servers on the wait
    list count here, long before `onboarding_completed`.
  - `control_used` with a `chat.*` control and `step`: the other buttons,
    such as a card's main button. Answers are never sent twice.

  The agent writes its questions and buttons freely, so their words are
  never sent. `topic` is the fixed subject the server puts on a question,
  and `answer` is an option's ID only when it is in the catalog's
  `chat_answer` list, else `unlisted`.
- `onboarding_left`: a step (`step`) or a gate (`gate`) was left
  unfinished: `back`, `close`, `swipe_dismiss`, `signed_out` (the
  account being onboarded was signed out or removed) or
  `account_switched`, with how long the person was on it. For a gate,
  `is_walk_ended` says whether leaving ended the server's onboarding
  altogether or went back to an earlier gate. Going forward, the app
  going to the background and quitting are not leaving.

Definitions:

- `message_sent` fires on send, even when the message is only queued
  locally. `conversation_created` waits until the conversation exists.

## Desktop plugin and secret configuration

An inline card qualifies when it offers a plugin or secret action. Count
all enabled options on that card, including links and other alternatives.
Exclude ordinary chat taps. The setup properties never include IDs, labels,
URLs, field names, values or other content.

- `setup_card_shown` counts a card when its first enabled option becomes
  visible in a foreground window. A bounded cache in each window suppresses
  repeat impressions of the same card. Use this count for clicks per card,
  even when a card offers several options.
- `setup_option_shown` counts each enabled option when it becomes visible
  in a foreground window. A bounded cache in each window suppresses repeat
  impressions of the same option.
- `setup_option_clicked` counts every use of an eligible option. For option
  click-through rate, divide clicks by impressions for the same `setup_kind`
  (the card offers `plugin`, `secret` or both as `mixed`), `option_kind`
  (the action) and `position` (one-based in document order, with `later`
  for the fifth option onward). Repeat clicks can take this above 100%.
- `setup_step` follows the `plugin` or `secret` flow, even when it starts
  on a mixed card. For a `plugin_configure` request that initiates OAuth,
  `config_ended` with `result=ok` confirms only the handoff. Use `setup_step`
  with `step=active` for activation observed by Desktop.

## iOS (`packages/happy-ios`)

- The SwiftPM target `HappyAnalytics` holds the whole client. HappyCore
  never imports it. `AnalyticsEvent` is the typed catalog.
  `AnalyticsSchema` is the allowlist, built from the same Swift enums.
  `AnalyticsEngine` keeps the queue (500 events, 7 days), the
  `error_shown` throttle and the failure dedupe set in memory, and the
  install id in the `happy-analytics` defaults suite, next to the
  Settings switch: the only two things analytics stores. Two errors in
  one area within 10 seconds, while the first is still queued, are one
  failure seen twice (a conversation read when it opens and again on the
  resync after): one `error_shown`, whose `unknown` code gives way to a
  specific one.
  `Analytics.shared` is the facade HappyUI and HappyApp call.
- What happens inside HappyCore (a send queued, a create, a start, a shown
  error, a call, an agent connection) is posted on `Happenings`, a hook with
  no analytics in it. Each post carries closed words and counts only: a
  failure is a `Problem` (its error's type and status), never the error.
  HappyAnalytics is its only listener, and only while analytics is on.
- Events are posted to `https://us.i.posthog.com/batch/` in one batch
  every 30 seconds while the app is active and once when it goes to the
  background, over a session that never follows a redirect. There is no
  PostHog SDK. A failed batch stays queued and is sent again later with
  the same `$insert_id`.
- Nothing is recorded until every signed-in Happy account's stored
  `analyticsOptOut` has been read this launch, and nothing from before is
  kept: only the launch's `app_opened` goes once they allow it. A setting
  changed while they are read wins over what the read found. Accounts'
  settings are never stored by analytics.
- Sending stops when the Analytics switch in Settings is off, or when any
  signed-in Happy account has `analyticsOptOut` on. Turning analytics off
  stops the `Happenings` listener and the connection watch, drops work
  handed on before (an `app_opened` reading its settings included), and
  deletes the queue, the throttle, the dedupe set and the install id at
  once, without waiting for a request on its way. If the switch can't be
  written down, Settings says so.
- PostHog's flags (`FeatureFlag.all`), such as the migration card's
  (`direct-connection-migration-note`); the first screen's is `mobile-onboarding`
  ([the experiment](#mobile-onboarding-experiment)); neither Happy Cloud's
  `happy-cloud-onboarding` nor `mobile-welcome` is asked here any more. They are asked for by HappyAnalytics alone, in one `/flags` request
  naming them (`flag_keys_to_evaluate`), with the same install UUID as `distinct_id`
  and the same rules: a release build with a key, every account allowing
  analytics. It asks once that allows it (before any account, on the
  first screen, too) and each time the app comes back. Flag targeting is
  per install, not per account. The answers are kept in memory for the
  launch and dropped on an opt-out; HappyCore's `FeatureFlag` only holds
  them, and without HappyAnalytics every flag reads as off.
- Crashes and hangs come from MetricKit at the next launch. Of each, the
  exception type and signal (mapped to `reason`) and the build that
  crashed are read. Of a crash, also its signature (`CrashSignature`):
  the exception's type, code and signal, `exceptionReason.className`, and
  from `callStackTree.jsonRepresentation()` only the attributed thread's
  top 5 frames' `binaryName` and `offsetIntoBinaryTextSegment` and the
  app binary's `binaryUUID`. Never addresses, other threads, the
  termination text, `composedMessage` or memory regions.
- Each event's account (`AnalyticsIdentity`) is read when its action
  starts. `log(_:in:)` takes the event's own account: a conversation's or
  a flow's connection (`.connection(id)`), a flow's account known by its
  kind alone (`.flow(kind)`: the Happy Cloud account on no server, a relay
  account that wasn't made, a team server's sign-in), no account
  (`.none`), or by default the one on screen (`.shown`). An action whose
  result comes later keeps an `Origin` read as it starts: a send
  (`agentSend`), new work (`Happening.newWorkStarted`, posted as
  `NewTask.make` begins) and an invite (its server's connection).
  `AccountsBridge` reads it off `AccountController`:
  a connection with a Happy Cloud server (`HappyCloud.serverName`) is
  `happy_cloud`, with its `instanceId` and the person's `userId` from the
  server's sign-in record; any other server is `team_server`, with nothing
  of it sent; one with no server is `my_computer`, with its `instanceId`; a
  relay account is `happy_relay`, with its `anonID`. An ID it doesn't have
  yet leaves the install ID. `member_role` comes from the server's
  permissions (`Session.adopt`), kept in memory per connection.
- A server's onboarding walk (`OnboardingWalk`) is kept in memory only
  while analytics is on and settled, as are screen arrivals and Happy
  Cloud's sign-in surface; opting out clears them. A gate is viewed once
  per arrival (a stance changing on the gate shown is none), blocked each
  time it goes from passable to not, and completed once, timed from its
  latest arrival, unless it was done when shown. `onboarding_completed`
  is sent from `OnboardingFlow.complete` as `POST /v0/onboarding/complete`
  answers, `lands_on` from that answer's `landingAgentId`.
  `provider_kind` is the vendor of the credential the inference gate's
  sheet saved (`claude-code` is Claude, ChatGPT's plan Codex); a custom
  endpoint says none.
- Sign-ins: Happy Cloud's surface is read as its flow opens
  (`CloudScreens.first`), `sign_in_again` when the account's session ended
  here (`signedOut`, or a kept account no longer live); `is_new_account`
  is whether the flow's own `GET /v1/servers` listed none, left out when
  the flow didn't list them (an invite's sign-in). `sign_in_provider` is
  the welcome's pill (Apple, Google, GitHub) or `email` for the email
  code, on `sign_in_completed` and `sign_in_failed` alike, invite or not;
  `qr_code` identifies a computer signing the phone in. A test account's
  sign-in and a Happy Cloud server's own sign-in leave it
  out. A server's own sign-in
  (`ServerSignInScreen`) reads its kind from the server's address and its
  surface as it starts: a team server's is `team_server` with
  `team_server_signed_in`; a Happy Cloud server's (its sign-in renewed) is
  the Happy Cloud account's, on no server. `cloud_server_joined` is sent
  only when `AccountController.addServer` says the connection is new here.
  `sign_in_started` counts provider, password and server sign-ins, Send code
  and retries after a failed verification. Resending keeps the same attempt.
  Leaving an unfinished sign-in sends `sign_in_cancelled`. An invite refusal
  or failed join sends `cloud_server_join_failed`. `permission_result` records
  QR camera and notification prompt answers, including the mobile app gate.
- `account_switched` is sent when the account switcher, a profile in
  Settings or Your servers' list opened another account than the one on
  screen; a pick that fails or picks the open account sends nothing.
- `screen_viewed` is sent from each listed screen's `viewDidAppear`, at most
  once per screen in 5 seconds (an account switch that lands on home within
  5 seconds of the last home sends none), and for `account_switcher` each
  time the switcher's menu opens (its deferred items are built). The iOS screens: home (agent and
  legacy), conversation (a Happy Agent chat as task, bot or Chief of
  Staff; a Happy CLI session as session), activity, artifacts, artifact (with
  its type), settings, account_add (Connect opened over an account), team
  members, team invites, teams, computers, model providers, plugins and
  vault. There is no handbook screen on iOS.
- Getting in: on Open Happy on your computer, **Scan QR code** records
  `onboarding_way_chosen` with `scan_code` and **Sign in** `happy_cloud`, as
  do the first screen's Scan QR code (⋯) and, in `login-first`, its four ways
  to sign in; Enter link on any of them records `scan_code`. **Continue on
  mobile** (`install_desktop.continue_on_phone`), **Create from
  computer** (`open` on `servers`, going to `install_desktop`) and **Create
  from this phone** (`servers.create`) choose no way. `onboarding_step_viewed` from each step's `viewDidAppear`,
  once per arrival: the same screen showing the same step again before
  its `viewDidDisappear` (an edge swipe let go of halfway, a sheet over
  it) is none; covered by a full-screen one (the scanner) and back is a
  new arrival. `welcome` is the first screen, either one, `install_desktop`
  Open Happy on your computer, `server_sign_in` `ServerSignInScreen`,
  `sign_in` the sign-in, `email` and `email_code` its email
  steps, `servers` Your servers, `create_server` Create your server and
  `waitlist` the waitlist (the switcher's too). The other arrivals are
  `qr_sign_in`, `invite` and `profile` (only before entering a server). `pair` has no screen of
  its own: it is sent as the scanner opens to add (`AccountAdding.begin`:
  Connect, home's scan and Settings) and as Enter link's prompt opens (`AccountAdding.enterLink`,
  Your servers' paste). A prompt over a step that never left (an alert):
  cancelled, or the code it took going nowhere, the step under it is a new
  arrival. Start's, install desktop's and `pair`'s surface is a way
  chosen's, on no account; Happy Cloud's steps' is the flow's sign-in's,
  read as it opens (Use another account offers a new one), on the Happy
  Cloud account, or a kept waitlisted server's connection on its
  waitlist; a waitlist opened from the switcher, outside a flow, reads
  its own;
  `server_sign_in`'s is its sign-in's (`sign_in_again` when the server is
  here already), on the server's kind.
- Happy Cloud's onboarding chat (`CloudOnboardingChatScreen`, the step
  `interview`): one `OnboardingChatReport` per opening of the screen
  sends `onboarding_step_viewed` with the chat's first page, and the four
  `onboarding_chat_*` events. Its `surface` is read once, as the chat
  opens: the phone connects to the chat's server partway. `wait` counts from
  the tap of the last accepted answer. It follows the chat's state after each
  update and keeps, in memory only, the prompts shown (by the agent item
  that asked), the taps and the failures on screen. A prompt or failure
  counts only with nothing over the chat; under a sheet or the computer's
  instructions it is looked at again until that has gone.
  `OnboardingChatState.taken` numbers the answers the server took: an
  accepted answer, or, where its reply was lost, a read whose item says the
  same. A step finished on another device, or one the server settles itself
  (the computer), sends no answer. The phone answers the notifications card
  outside the chat (`NotificationConsentFollow`): allowed is `step_done`,
  denied `step_skipped`. An answer kept from before the app quit is sent
  again but not counted: its prompt was never shown in this opening.
  `connect` stands from when the notice says it until the sign-in goes
  through, whatever its retries. A card's config events are on
  `step_interview` with its `gate`, as the gate screens send them, plus
  `provider_connect` for a found AI sign-in; the computer, name and
  notifications cards have none, as their gates have none. The sheets over
  the chat are `computer_add` (the scanner), `pairing_confirm`,
  `provider_add` (the other providers' menu, and then the provider's own
  sheet), `sign_in_browser` (a plugin's sign-in), `payment_method_add`,
  `credit_purchase`, `settings_profile` (the name prompt) and
  `invite_create` (the share sheet), all on the server being set up
  (`Analytics.chatSheets`). Leaving is `onboarding_left` by Back or the edge
  swipe, Close (the flow's button reads the step on screen), or the
  account's session ending (`signed_out`); completing never is.
- What iOS doesn't send, as it has no such step: `onboarding_way_chosen`
  for a team server or self-hosted (Start's ⋯ has Restore Happy CLI
  account and Happy CLI server, which are neither clearly);
  `onboarding_step_viewed`'s `setup`, `sandbox`, `subscriptions`,
  `get_app`, `connect_phone`, `notifications` and `done`;
  `cloud_waitlist_notice_shown`, `_opened` and `_dismissed` (Home has no
  Happy Cloud admission notice; they are typed for the contract only); `cloud_server_joined` by `invite_code`;
  `task_created` from chat, Chief of Staff or the sidebar (a phone
  starts tasks from home's compose, or by voice).
- A debug run can send to a capture endpoint on the same machine instead
  of PostHog: launch with `HAPPY_ANALYTICS_CAPTURE=http://127.0.0.1:<port>/batch/`.
  It never asks for the flag.
- Contract test: `Tests/HappyAnalyticsTests/AnalyticsCatalogContractTests.swift`.
  `AnalyticsIdentityTests` checks `H()` against the catalog's vectors, the
  catalog's attribution fixture, and which account each event is sent for.

### Removing analytics on iOS

Everything that sends or asks PostHog is inside the module. Outside it,
App and UI code makes only plain calls on `Analytics.shared` with the
app's own types. Paths are under `packages/happy-ios`.

1. Delete `Sources/HappyAnalytics` and `Tests/HappyAnalyticsTests`.
2. In `Package.swift`, remove the six lines that name `HappyAnalytics`:
   - in the `HappyKit` library's target list;
   - the `.target(name: "HappyAnalytics", …)` block and the three comment
     lines above it;
   - in the `HappyUI` dependencies;
   - in the `HappyApp` dependencies;
   - the `.testTarget(name: "HappyAnalyticsTests", …)` block.

   `project.yml` needs nothing: it links the `HappyKit` product.
3. Remove these lines. Each file also has an `import HappyAnalytics`.
   - `HappyApp/AppDelegate.swift`: `Analytics.shared.reportCrashes()`,
     `Analytics.shared.appBecameActive()`, and the background task around
     `Analytics.shared.appEnteredBackground { … }` (its comment, its
     `beginBackgroundTask` line and the call with its closure).
   - `HappyApp/CompositionRoot.swift`: `startAnalytics(…)` and its one call
     in `makeContext`.
   - `HappyUI/Navigation/AppCoordinator.swift`:
     `Analytics.shared.follow(context.account)`, and
     `Task { await Analytics.shared.accountsRestored() }` with its comment.
   - `HappyUI/Navigation/HappyScan.swift`: `Analytics.shared.scanFailed`,
     `Analytics.shared.relayPairingEnded`, `Analytics.shared.accountForComputerEnded`.
   - `HappyUI/Navigation/AccountSwitcher.swift` (`choose`) and
     `HappyUI/Agents/SettingsViewController.swift` (a profile's circle):
     `let switched = Analytics.shared.accountSwitch()` and `switched()`.
     In `AccountSwitcher.swift` also `Analytics.shared.accountSwitcherOpened()`
     in the menu's deferred items.
   - `HappyUI/Screens/AgentPairingScreens.swift`: `Analytics.shared.directPairingFailed`
     in `PairingFlow`. In `AgentPairingViewController`: the four
     `report { Analytics.shared.… }` calls, `report(_:)` and its `reported`
     flag.
   - `HappyUI/Screens/LegacyLink.swift`: `report()` with its
     `Analytics.shared.relayLinkChanged` and its two calls in
     `receive(status:)` and `receive(network:)`.
   - `HappyUI/Screens/OnboardingScreens.swift`: two `Analytics.shared.accountRestored()`
     and two `Analytics.shared.accountRestoreFailed`.
   - `HappyUI/Screens/ServerSignInScreen.swift`: `let report =
     Analytics.shared.serverSignIn(…)`, `report.completed(…)` with the
     `newMember` line before it, and `report.failed(error)`.
   - `HappyUI/Screens/CloudServersScreen.swift`: two
     `Analytics.shared.cloudSignInOffered` (in `first` and `signedOut`), two
     `Analytics.shared.cloudSignedIn` in `signedIn`, three
     `Analytics.shared.cloudSignInFailed`, two `Analytics.shared.cloudServerJoined`
     (the list's with its `accountSwitch()` and `switched()`), the
     `accountSwitch()` and `switched()` in `open`, and in
     `CloudCreateViewController.create` the three
     `Analytics.shared.cloudServerCreated` with the `asked` line.
   - `HappyUI/Screens/CloudOnboardingChatScreen.swift`: `report` (an
     `OnboardingChatReport`) with its calls, `met`, `onboardingStep`,
     `saysOwnStep`, `answers(_:)`, `followReport()` and `uncovering`,
     `used(_:on:)`, `vendor(_:)`, `finishesHere`, `handoffFinishes`, `joinWhy`,
     `joinProblem`, `ChatBubble.onLink` and every
     `Analytics.shared.chatControlUsed`; `onPlay` in
     `HappyUI/Onboarding/OnboardingChatAttachmentsView.swift` and
     `OnboardingYouTubeView.swift`.
   - `HappyUI/Onboarding/SetupStepHost.swift`: `attempts` and `attempt(…)`
     with each attempt's ends, `touched`, `finishedHere`,
     `onNotificationsAnswered` (and `NotificationConsentFollow.answered`),
     `sheet(_:)` and every `Analytics.shared` line.
   - `analyticsGate` in `HappyUI/Screens/QRScannerViewController.swift` and
     `ComputerSignInViewController.swift`.
   - `HappyUI/Screens/CloudEmailSignInScreen.swift`: `Analytics.shared.cloudSignInFailed`.
   - `HappyUI/Start/StartViewController.swift` (`StartMenu`) and
     `ConnectViewController.swift`: `Analytics.shared.onboardingWayChosen`,
     and the latter's `screenViewed(.accountAdd)` in `viewDidAppear`.
   - `HappyUI/Onboarding/OnboardingFlow.swift`: `Analytics.shared.onboardingRead`,
     two `Analytics.shared.gateShown`, `Analytics.shared.gateSkipped` and
     `Analytics.shared.onboardingCompleted` in `complete`.
   - `HappyUI/Onboarding/OnboardingInferenceViewController.swift`:
     `Analytics.shared.inferenceConnected`.
   - `HappyUI/Onboarding/OnboardingTeammatesViewController.swift` and
     `HappyUI/Agents/InvitesViewController.swift`: `Analytics.shared.inviteCreated`.
   - `HappyUI/Agents/Session.swift`: `Analytics.shared.permissionsRead` in `adopt`.
   - `HappyUI/Screens/SessionChangesScreen.swift` and
     `HappyUI/Agents/WorkspaceChangesViewController.swift`: `Analytics.shared.diffLoadFailed`.
   - `HappyUI/Screens/SessionListScreens.swift`: `Analytics.shared.refreshFlags`.
     `refreshFlags()`, its `didBecomeActiveNotification` observer
     and its call in `apply` then do nothing and can go too.
   - `HappyUI/Agents/ChatViewController.swift`: `Analytics.shared.conversationViewed`
     in `viewDidAppear`; `Analytics.shared.failureCardShown`
     with `reportFailures()`, `reportFailure(_:)`, its `didBecomeActiveNotification`
     observer, `ultra.onRowShown = …` and the `reportFailures()` call in
     `viewDidAppear`; `Analytics.shared.failureActionClicked`; `let sent =
     Analytics.shared.agentSend(…)` (three lines) and `sent()`;
     `Analytics.shared.fileLoadFailed()`.
   - `HappyUI/Chat/LegacyChatViewController.swift`: `Analytics.shared.sessionViewed()`.
   - `HappyUI/Agents/ArtifactViewController.swift`: `Analytics.shared.artifactViewed`
     and two `Analytics.shared.artifactLoadFailed`.
   - `HappyUI/Documents/DocumentViewController.swift` and
     `HappyUI/Todos/TodoListViewController.swift`: `Analytics.shared.artifactViewed`.
   - One `Analytics.shared.screenViewed` line in `viewDidAppear` of
     `HappyUI/Agents/AgentHomeViewController.swift`, `HappyUI/Screens/HomeScreens.swift`,
     `HappyUI/Feed/FeedViewController.swift`, `HappyUI/Artifacts/ArtifactsViewController.swift`,
     `HappyUI/Agents/MembersViewController.swift`, `HappyUI/Agents/TeamsViewController.swift`,
     `HappyUI/Agents/ComputeViewController.swift`, `HappyUI/Agents/ProvidersViewController.swift`,
     `HappyUI/Plugins/PluginScreens.swift`, `HappyUI/Vaults/VaultViewController.swift`
     and `HappyUI/Agents/InvitesViewController.swift`; in `SettingsViewController.swift`
     too. A `viewDidAppear` override left holding only `super` can go.
   - `HappyUI/Agents/SettingsAccountPages.swift`: `Analytics.shared.pushSetupFailed`.
   - `HappyUI/Agents/SettingsViewController.swift`: `analyticsRow()`, which
     holds `Analytics.shared.deviceOptOut`, `Analytics.shared.setDeviceOptOut`
     and the alert for a switch that couldn't be saved, and the
     `[analyticsRow()]` sections (the Privacy page keeps its policy row).
   - `HappyUI/Agents/SupportViewController.swift`: the `viewDidAppear`
     override with `Analytics.shared.paywallPresented()`.
   - `HappyUI/Offers/Offers.swift`: `Analytics.shared.paywallPresented()`
     in `ask`, `Analytics.shared.purchaseEnded`, `Analytics.shared.restoreEnded`.
   - `HappyUI/Browser/BrowserViewController.swift`: `Analytics.shared.browserLoadFailed`.
   - `HappyUI/Call/SessionCallTargets.swift`: `Analytics.shared.voiceSent`.

After that, `grep -rnE 'HappyAnalytics|AnalyticsEvent|Analytics\.shared|ConnectionWatch|AnalyticsBridge'`
over `Sources`, `Tests`, `App`, `Harness`, `project.yml` and `Package.swift`
finds nothing. Before it, outside the module and its tests, it finds the
lines in `Package.swift`, the `import HappyAnalytics` lines (one per file
above), and the `Analytics.shared` lines listed.

These neutral pieces stay behind and do nothing without the module. They
can stay or go:

- `HappyCore/Observing/Happenings.swift` (with `Problem` and
  `Happening.Start`) and what posts to it:
  `NewTask.make` (`newWorkStarted` and `newWorkMade`, and
  `NewTask.byVoice`, which `SessionCallTargets.draft` sets), `Conversation`
  (`errorShown`), `LegacySyncEngine`,
  `OutboxSender`, `CallSession.state`, `AgentConnections.apply` (and its
  `issue`), and `SessionStarter.start` (and `Run.failure`).
- The onboarding chat's `OnboardingChatRead.topic`, `OnboardingChatState.taken`
  and `failure`, and `OnboardingChat.cause(_:)`.
- The consent reads: `AccountController.analyticsOptOuts()` and
  `LocalStore.settingsSnapshot(at:)`.
- The switch's words: `Strings.SettingsAccount.analyticsNotSaved` and
  `Strings.SettingsAccount.analyticsFooter`, with their
  `native.settingsAccount.analyticsNotSaved` and
  `native.settingsAccount.analyticsFooter` keys in every language in
  `HappyCore/Localization/NativeTranslations.swift` (the footer is also on
  a relay account's own Privacy page, `SettingsAccountPages.swift`).
- `HappyCore/Settings/FeatureFlag.swift`, which holds the answers and,
  with nothing asking, reads every flag as off (the card hidden, Happy
  Cloud the build's default or the phone's override); and the retired
  `posthog.direct-connection-migration-note` key in `LocalSettings`, which
  deletes what older builds kept.
- What the screens hand over: `PairingStart` and `LegacyPairingResult`
  (HappyCore), `Failure`'s `kind`, `providerType`, `pool` and `createdAt`,
  `Snapshot.botAgentIds`, `ShownRows` with `AgentChatUltraList`'s
  `onScreen`, `onRowShown` and `rowVisibility`, the vendor
  `OnboardingProviderSheetViewController` hands its `added` callback, and
  `AccountController.addServer`'s `added`.

## Android (`packages/happy-android`)

- The Gradle module `:analytics` (`analytics/`) holds the whole client.
  `AnalyticsEvent` is the typed catalog. `AnalyticsSchema` is the
  allowlist, built from the same Kotlin enums. `AnalyticsClient` keeps the
  queue (500 events, 7 days), the `error_shown` throttle and the failure
  dedupe set in memory, and the install id in the `analytics` prefs, next to
  the Settings switch: the only two things analytics stores. What earlier
  builds kept (`noBackupFilesDir/analytics`, day counts, the per-account
  `feature-flags` prefs) is deleted at start. `Analytics` is the facade the
  app calls; the app maps its own reasons to the catalog's sets in
  `app/…/analytics/`.
- Identity: `AnalyticsAccount` (in the module) is the account an event
  belongs to, and `AnalyticsIdentity` makes its `happy_identity`,
  `account_kind`, `connection_hash` and `member_role` (`H()` is checked
  against the catalog's test vectors). `Analytics.record(event, account)`
  takes the action's own account; without one, the event is the account
  on screen as it is recorded (`AppGraph.analyticsAgent`). The app names
  its accounts in `AnalyticsAccounts`: a Happy Cloud server by its kept
  health `instanceId` (`AgentConnection.instanceId`), the person's
  `userId` there (`AgentConnection.userId`, from `GET /v0/authentication`)
  and `GET /v0/permissions`' `owner` (the running session's
  `permissions`, null until read); any other server as a team server,
  nothing of it sent; a paired computer by its Happy Agent's
  `instanceId`; a Happy relay account by its `anonId`, which is its
  registry entry's id (read without its key, so a switch under way never
  lends one account's to another). An id not in its catalog form is
  unknown, and the install ID stands in. A conversation's events go as
  its connection's; a sign-in's or pairing's as the server or computer
  (before it is kept, its kind with no ids); the Happy Cloud account's own
  sign-in as `happy_cloud` with no ids (it has none analytics may send); a
  server's onboarding and invites as that server, read as the action
  begins; `account_switched` as the account switched to.
- `screen_viewed`: a listener on each account's back stack
  (`ScreenViewsEffect`) tells the top page once as it arrives: a page is
  its back stack entry, so a rotation (entries keep their ids) or a return
  from the background tells nothing, and the client drops the same screen
  again within 5 seconds. Home, a conversation (the Chief of Staff or
  another bot by its `systemKey`, any other Happy Agent conversation and a
  new chat `task`, a Happy CLI chat `session`), Activity, Artifacts, an
  artifact (its type, left out when not listed), Add (`account_add`),
  Settings, Members, Teams, Computers, model providers, Plugins and a
  vault's folder. The account menu (`account_switcher`, each time it
  opens, never dropped as a repeat) and the invites sheet (`team_invites`)
  are no pages, so they tell as they show. Arrivals are kept only while
  analytics is on, and forgotten as it goes off. Android has no Handbook.
- Onboarding and accounts: **Scan QR code** or **Enter link manually** on the
  first screen (its ⋮), Open Happy on your computer and Your servers
  records `onboarding_way_chosen` with `scan_code`; **Sign in** and
  `login-first`'s four ways record `happy_cloud`. **Continue on mobile**,
  **Create from computer** and **Create from this phone** choose no way:
  they are `install_desktop.continue_on_phone`, `open` on `servers` and
  `servers.create`. `my_computer` is no longer sent. The app reads the surface as the person
  chooses, including `add_account` when adding another account.
  `onboarding_step_viewed` (`OnboardingSteps`): `ScreenViewsEffect`'s
  listener says which page is on top, and that page, while resumed, which
  step it shows now (`OnboardingStepShown`, keyed by its back stack entry),
  so a step is told once as it comes to the top: a re-render, a rotation
  or a return from the background tells nothing; another page over it and
  back, or the page changing step (or to none) and back, is a new arrival.
  `welcome` is the first screen, either one (Add's too), `install_desktop` Open
  Happy on your computer, `sign_in` the sign-in (`CloudRoute` signed out),
  `email` and `email_code` its email steps, `servers` Your servers once
  its list (or why it has none) shows, `create_server` Create your
  server, `waitlist` the waitlist page (the first server's Create in its
  place, a kept server's, or a server's sign-in that lands on it),
  `server_sign_in` a team server's sign-in screen (a Happy Cloud server's
  connecting, profile and ban are no step), `qr_sign_in` a computer's QR
  code signing this phone in (`PhoneSignInEntry`), `invite` an invite
  link's Join screen (`CloudInviteEntry`). `pair` is the scanner or the
  link prompt opened from Start, Add or Pair my computer, told as it
  opens; the page under it is arrived at again when it closes with
  nothing opened over the page (cancelled, or an error alert closed). `surface` is `signInSurface` as each arrival is told:
  `sign_in_again` for Happy Cloud's sign-in steps after its session ended
  and for a team server signed in to again
  (`ServerSignInFlow.began`). Happy Cloud's steps go as the account
  (`happy_cloud` with no ids), a team server's as `team_server`, a
  waitlist as that server's connection once it is kept, before that as
  Happy Cloud with no ids. Steps are kept only while analytics
  is on, and forgotten as it goes off. `sign_in_completed`: the Happy Cloud
  account's session (`CloudAccount`; `is_new_account` from the app's own
  first `GET /v1/servers` after it, Your servers' list, left out when none
  comes within 10 seconds; nothing is read for analytics; `sign_in_provider`
  the way it was made, `CloudLastSignIn.Method`, left out for a test
  account's password), a Happy relay
  account made or restored (`AnalyticsReasons.signingIn`), a team server
  (`ServerSignInFlow`, with `team_server_signed_in` for one release;
  new when it asked for a name), a computer's code (`PairingFlow`, with
  `mobile_pairing_completed`). `sign_in_failed` adds `happy_cloud` (the
  account's sign-in, with its `sign_in_provider`, `email` for sending the
  code too; and a Happy Cloud server's, with none). `sign_in_started`: a
  provider pressed (`CloudAccount.browserUrl`, Google's browser fallback
  continues the same attempt), Send code
  (`startEmail`, never a resend), a team server's page first opened
  (`ServerSignInFlow.browserUrl`). `sign_in_cancelled`: the browser's
  sign-in given up with no answer (`browserGivenUp`), Google's sheet
  dismissed, a team server's sign-in closed with its page out. A
  computer's QR code (`PhoneSignInRequest`) is Happy Cloud's with
  `sign_in_provider: qr_code`: `sign_in_completed` (no `is_new_account`)
  and `cloud_server_joined` (`sign_in`) when it added the server,
  `sign_in_failed` (`invalid_token`, `expired`, `denied`, `unreachable`),
  or `sign_in_cancelled` when left before the computer confirmed.
  `cloud_server_join_failed`: an invite refused as previewed or accepted,
  or its accept failing (`CloudInviteFlow`; a preview that couldn't be
  had sends nothing), and a Happy Cloud server's sign-in that would have
  added it failing (`ServerSignInFlow`, `invite_link` or `sign_in`).
  `permission_result`: the camera's prompt as the scanner opens
  (`qr_scan`), and the notifications prompt, Android 13 on, from the
  mobile app gate (`onboarding`) and home's own asks (`home`:
  `PushPermissionPromptEffect`, `PushRegistrationEffect`), through
  `rememberNotificationPermission` on the system callback. `app_opened`'s `notifications` is
  `not_asked` until the prompt was shown (`notificationsDecided`).
  `cloud_server_created`
  times `POST /v1/servers`; `cloud_server_joined` is a Happy Cloud server
  new to the phone (`invite_link`, or `sign_in` from Your servers: only
  when the sign-in added a connection, `AgentConnections.keepServer`),
  never one just created or signed in again. The onboarding gates
  (`OnboardingWalks`), kept only while analytics is on and dropped as it
  goes off (`Analytics.generation`, `Analytics.whenOff`): viewed once as
  each comes to the screen (leaving and coming back is a new arrival, a
  change while it stays shown isn't); `_blocked` apart from that, each
  time the gate on screen goes from letting the person pass to holding
  them; completed once per walk, when the server says a gate viewed open
  is done or skipped, timed from its latest arrival (the inference
  gate with the provider of the account it saved, none when it saved
  none); and `onboarding_completed` as `POST /v0/onboarding/complete`
  answers 200, on whichever path: `chief_of_staff` when the answer names
  a `landingAgentId`, else `home`; `organization` when this phone showed
  an organization's gate in the walk. `invite_created` from the invites sheet
  (`settings`) and the teammates gate (`onboarding`); `account_switched`
  when the person picks another account (`AppGraph.switchTo`: the account
  menu, Settings' accounts, Your servers), once it shows. A task is made
  only from a new chat, opened from home (or the tablet's sidebar, home
  there): `task_created` is `home`, or `voice` for a call's.
- The signup chat (`OnboardingChatMetrics`, kept with the chat's model),
  as Happy Cloud with no ids. One opening lasts until the person leaves
  the chat: a rotation, the background, a page over it and a new read tell
  nothing again. `surface` is read once as it opens, since the chat's own
  sign-in to its server would turn it into `add_account`. A prompt is known
  by the agent item it awaits, in memory only, and told as it is drawn with
  the page in front; a step that was over before its card showed (this
  phone is the mobile app) asks nothing, and neither does its automatic
  answer. The field offered on a stalled wait is a `text` prompt. An answer
  is told as its response, or the read that has it first, says the server
  took it, timed to the tap; one restored after the process died is told
  nothing, as its prompt is gone. The notifications card is answered by
  the phone once Android decided (`NotificationConsentPromptEffect`):
  allowed is `step_done`, denied `step_skipped`. `read`, `answer` and
  `complete` failures are told as their capsule or "Reconnecting…" shows
  (reads alone never say it), `connect` as a card says it is offline until
  the phone is signed in to the chat's server, `agent_stalled` as the
  stalled field is offered. Its cards' buttons are `chat.*` controls with
  `step` (`chatControl`); Try again is `retry`, and the AI card's Other
  `more`. What a card changes is a `config_*` on `step_interview`, or on
  the page or sheet it opened, whose `gate` is the card's step: the QR
  scanner (`computer_add`), the computer's approval (`pairing_confirm`),
  the AI providers (`provider_add`, `provider_custom`), the plugin pages,
  and a gate's own page (`payment_method_add`, `credit_purchase`,
  `settings_profile`). System back on those pages isn't told, as on any
  page. Closing a sheet or page over a step is never `onboarding_left`.
- `cloud_waitlist_notice_*`: Home's admission notice
  (`ui/home/HomeAnnouncements.kt`), shown once it is seen on screen,
  opened or closed from it, as Happy Cloud with no ids.
- Not on Android, so never sent: `onboarding_way_chosen`'s `team_server`
  and `self_hosted` (no first screen offers either: its ⋮'s Restore Happy
  CLI account is neither way), `onboarding_step_viewed`'s
  `setup`, `subscriptions`, `get_app`, `sandbox`, `connect_phone`,
  `notifications`, `done` and `profile` (`AnalyticsSchema.stepsNotSent`), `cloud_server_joined`'s
  `invite_code` (no typed codes), `task_created`'s `chat`,
  `chief_of_staff` and `sidebar`, an owner's `invite_created` (the phone
  never asks for one), `screen_viewed`'s `handbook`, and `vault` while
  vaults are hidden. `sign_in_completed`'s `sign_in_again` is a team
  server's sign-in again, or the Happy Cloud account's after its session
  ended.
- Events are posted to `https://us.i.posthog.com/batch/` with OkHttp in
  one batch every 30 seconds while the app is in front and once when it
  goes behind, never following a redirect. There is no PostHog SDK. A
  failed batch stays queued and is sent again later with the same
  `$insert_id`. Two errors in one area within 10 seconds, while the first
  is still queued, are one `error_shown`, whose `unknown` code gives way to
  a specific one.
- `message_sent` for a Happy Agent chat goes as the person sends, with the
  mode then, even if the message is only queued, and never again on a
  retry. A new chat whose task or bot can't be made is that
  `task_created`/`bot_created` failing, not also `error_shown`. A failure
  card's `chat_failure_shown`, and a failed Happy CLI send's `error_shown`,
  go once the card or row is seen: half of it on the screen, the page
  resumed, and no dialog or sheet over it. A failed row carries why it
  failed, and the client tells each row once per opt-in (the last 500 rows
  remembered, in memory, forgotten on an opt-out). A call's voice event goes only
  if analytics was on from the call's start to its end.
- Nothing is recorded until this phone's switch and every signed-in Happy
  account's `analyticsOptOut` have been read: the open account's setting as
  it is now, every other one from its own database. An account whose
  settings can't be read, or whose `analyticsOptOut` isn't a boolean,
  counts as opted out; one without the setting doesn't. A stored switch
  that can't be read is off.
- Sending stops when the Analytics switch (Settings › Privacy, this
  phone's own) is off, or when any signed-in Happy account has
  `analyticsOptOut` on (the Account screen's switch, the account's on
  every device). Both say so under them, with what is sent, in
  PRIVACY.md's words.
  Either switch turned off ends analytics at once, before the setting is
  written or read back: the requests on their way are cancelled, nothing
  made before is kept or sent, and the queue, the throttle, the dedupe set,
  the crash mark, the flags and the install id are deleted without waiting
  for those requests. It stays off until the setting reads as off or is
  turned back on. Every check also reads consent as it is at that moment.
  While the old install id can't be deleted, analytics stays off and
  turning either switch back on is refused, and said, so the stored
  setting stays off and a restart can't bring the old id back. If either
  switch can't be written down, its screen says so.
- PostHog's flags are asked for by `:analytics` alone, with the same
  install UUID as `distinct_id` and the same consent, each time the app
  comes to the front (the first screen included, before any account).
  The app reads two: the migration card's
  (`direct-connection-migration-note`) and a new install's first screen
  (`mobile-onboarding`, [the experiment](#mobile-onboarding-experiment);
  `mobile-welcome` is no longer read); Happy Cloud is always offered and
  reads no flag. The answer is kept in memory for the
  launch; the app's `FeatureFlags` only holds it, and without the module
  every flag reads as off: the card never shows. What a new install's first
  launch was told is kept on the phone for good (`WelcomeAssignment`).
- Crashes, native crashes, hangs and failed starts come from the system's
  `ApplicationExitInfo` at the next start. Only the reason, the importance,
  the status (a native crash's `signal`) and the version that crashed are
  read, never the trace or description. A process leaves its version with
  the system (`setProcessStateSummary`) only while analytics is on, so a
  run with analytics off is never reported.
- A JVM crash's signature (`CrashSignature`): while analytics is on, the
  analytics module's uncaught-exception handler, ahead of the platform's,
  writes the exception's class, its root cause's and up to five frames
  from the first outside the platform and the libraries (`java.`,
  `kotlin.`, `androidx.`, the boot classpath's `com.android.` and so on, but
  not the libraries bundled there such as Play Billing's
  `com.android.billingclient.`; when the crash has none, the innermost
  cause's own top frames) to `noBackupFilesDir/crash_signature`,
  with the process id. The next start reads and deletes it, and it goes
  with `app_crashed` only when the system's record of that same process
  says it crashed. Turning analytics off deletes it. Store builds are
  shrunk by R8, so the names and lines are R8's; the build's mapping
  (embedded in the AAB, so Play has it) turns them back.
- A debug build sends only to a capture endpoint on the same machine:
  `adb reverse tcp:8787 tcp:8787`, then
  `adb shell setprop debug.happy.analytics_host http://127.0.0.1:8787`.
  It never asks for the flag.
- Contract test: `analytics/src/test/kotlin/com/slopus/happy/analytics/AnalyticsCatalogTest.kt`.

### Removing analytics on Android

Everything that sends or asks PostHog is inside the module. Outside it,
app code calls `Analytics` and its typed events, and maps its own types in
`app/…/analytics/`. Paths are under `packages/happy-android`, and
`app/…` is `app/src/main/kotlin/com/slopus/happy`.

1. Delete `analytics/`, `app/…/analytics/` (`AnalyticsReasons.kt`,
   `ChatAddress.kt`, `AccountsOptedOut.kt`, `AnalyticsAccounts.kt`,
   `OnboardingWalks.kt`, `OnboardingSteps.kt`, `ScreenViews.kt`,
   `OnboardingChatMetrics.kt`),
   `app/src/test/kotlin/com/slopus/happy/analytics/` and
   `app/src/test/kotlin/com/slopus/happy/ui/conversation/FailureShownTest.kt`.
2. In `settings.gradle.kts`, remove `include(":analytics")` and its
   comment. In `app/build.gradle.kts`, remove
   `implementation(project(":analytics"))` and its comment.
3. Remove these lines, and each file's `import com.slopus.happy.analytics.…`
   lines.
   - `AppGraph.kt`: `analyticsTarget`, `analyticsSwitch`,
     `analyticsOptOuts()`, the `init` block that calls `startAnalytics`,
     `startAnalytics`, `analyticsAgent` and `analyticsConfiguration`
     (with the `NotificationManagerCompat` import); `analyticsAccount`,
     `signInSurface`, `cloudSignInReport`, `onboardingWalks` and
     `SWITCH_SETTLE_MILLIS`; `report = cloudSignInReport()` in the
     `CloudAccount`; the `surface = …` arguments to `PairingFlow` and
     `ServerSignInFlow`, and `startServerSignIn`'s `joinedVia` with its
     argument; and `switchTo`, each of its callers calling `open` instead
     (`ui/AccountSwitch.kt`, `ui/connection/AgentConnectionSettings.kt`,
     `ui/connection/CloudConnect.kt`).
   - `call/CallController.kt`: the `report` field, `val report =
     CallReport(Analytics.span())…` in `start` with its comment,
     `report.observe(state)`, the two `report` lines in `close`, and the
     `CallReport` class.
   - `connection/CloudAccount.kt`: the `report` parameter, `ended`,
     `signsInAgain` and `ended = true` in `expire`, `completed(attempt)`
     with its call, `val way = methods[attempt]` in `callback`, every
     `.also(::told)`, `.also { told(…) }` and `told(…)` call (with the
     `.also { … }` after the password sign-in), the three `told`
     functions, and the `CloudSignInReport` class.
   - `connection/CloudAccount.kt` also: the `report?.started`
     and `report?.cancelled` calls, and `startEmail`'s `resend` (with
     `resend = true` in `ui/connection/CloudConnect.kt`).
   - `connection/PhoneSignIn.kt`: `keepPhoneGrant` back to answering the
     id alone; `ui/connection/PhoneSignIn.kt`: `signInError`, the
     request's `surface`, `serverAccount`, `told` and `tell`
     with their calls, `start`'s first two new parameters, and the
     `OnboardingStepShown(…)` line.
   - `ui/connection/CloudInviteFlow.kt`: the `joinFailed` parameter with
     its calls, and `joinError`.
   - `ui/connect/QrScannerActivity.kt`: the `PermissionResult` line.
   - `push/PushPermission.kt`: the `PermissionResult` call and `surface`
     parameter, including the argument in `ui/gates/CloudOnboardingFlow.kt`.
   - `connection/PairingFlow.kt`: the `record` and `surface` parameters, the `mismatch`
     and `reported` fields, `mismatch = true` in `reject`, and `report()`
     with its call in `close`.
   - `connection/ServerSignInFlow.kt`: the `record`, `surface` and
     `joinedVia` parameters, `began`, `begun` and the `sign_in_started`
     in `browserUrl`, `joinFailedVia`, the `reported` and `newMember` fields with
     `newMember = true`, and the end of `close` from `if (reported) return`
     to its `record(…)` calls.
   - `conversation/Conversation.kt`: the `address`, `record` and
     `errorShown` parameters; the `errorShown(…)` line in the load; in the
     send loop, `var made` with its comment, `made = true`,
     `if (made) errorShown(…)` and `recordStarted(mode)`; the `try`/`catch`
     around `withRetries { api.createWork(task, choice) }` and
     `recordCreated(null, voice)`, with `ensureCreated`'s `voice`; in `queue`, the `newWork`, `steering` and
     `recordSent(…)` lines (it keeps `outgoing += send`); and
     `recordCreated`, `recordStarted`, `providerKind` and `recordSent`.
   - `sync/MessageSender.kt`: `recordSent(…)` with its call.
   - `ui/chat/ChatRoutes.kt`: the `onSendFailureShown = …` line.
   - `payments/Offers.kt`: `Analytics.record(…Presented…)` and its comment.
   - `payments/Subscription.kt`: the `.also { … }` on `restore`'s result,
     `val sheet` and the `when (update)` block in `bought`, the
     `paywall`/`paywallError` calls after `post(…)` (back to
     `if (!post(…)) unconfirmed = true`), and `paywall`, `paywallError`,
     `restoreError` and `storeError` (with the `BillingClient` import).
   - `ui/HappyApp.kt`, `ui/connect/ConnectFlows.kt`,
     `ui/onboarding/OnboardingRoutes.kt`: unwrap the three
     `AnalyticsReasons.signingIn(…) { … }` calls, keeping their blocks,
     and `createAccountForTerminal`'s `surface` (with its two callers'
     argument, one in `ui/connect/ConnectRoutes.kt`). `ui/HappyApp.kt`
     also: `ScreenViewsEffect(graph, nav)`. `ui/connect/ConnectFlows.kt`
     also: the three `OnboardingSteps.pairClosed()` calls (Cancelled back
     to `Unit`, with its comment; the `?: …` after the link prompt's
     `connectWithUrl`; and the one in the alert's `onDismiss`, with its
     comment).
   - `ui/home/AccountMenu.kt`: the `ScreenViewedOnce(…AccountSwitcher)`
     line.
   - `ui/start/StartRoutes.kt`: every `Analytics.record(…OnboardingWayChosen…)`
     and `Analytics.control(…)`, `startSurface`, `welcomeScan` (its callers
     back to `add.scanAny(nav)` and `add.enterAny(nav)`), `underLink`, and
     both `OnboardingStepShown(…)` calls. The same calls in
     `ui/connection/CloudAccounts.kt`.
   - `ui/connection/AgentConnectionRoutes.kt`: the
     `OnboardingStepShown(…)` call, with its comment.
   - `ui/connection/CloudConnect.kt`: the `joinedVia = …` argument in
     `joinCloudServer`; `CloudStepShown` and its calls; the invite's `OnboardingStepShown(…)`.
   - The signup chat. `ui/connection/OnboardingChatModel.kt`: the
     `metrics` parameter with its calls, `persistently`'s `what`, and
     `topic` (with `connection/CloudOnboardingChat.kt`'s).
     `ui/connection/OnboardingChatScreen.kt`: the `surface` and `metrics`
     parameters, the `DisposableEffect` and the `LaunchedEffect`s that call
     `metrics`, `chatControl` and `cardControl` with their calls (also in
     `ComputerHandoff.kt`, `OnboardingChatMedia.kt` and
     `OnboardingChatYouTube.kt`, there with `onPlay`, `played` and the
     player's `onStateChange`). `ui/connection/OnboardingChatSteps.kt` and
     `CloudSetupSteps.kt`: `troubleCause`, `answeredHere`, `imports`,
     `payment`, `close` and `followPayment`; the `Analytics`, `ScreenViews`
     and `OverlayShown` lines; and unwrap each `configuring(…) { … }`.
     `push/NotificationConsents.kt`: `answered` and `gave`.
     `ui/gates/ChatGatePage.kt` and `ui/connection/ComputerSignIn.kt`:
     `Analytics.control(…)` and `configuring`. `AiProviderSheet`'s
     `account`, `gate` and `told`.
   - `ui/connection/CloudFlowNetwork.kt`: `made`, with the lines that add
     to and read it and the `joinedVia = …` argument; unwrap
     `AnalyticsReasons.creatingCloudServer { … }` (both forms then call
     `account.create` alike); the `surface = …` argument.
   - `ui/connection/CloudInvites.kt`: `ScreenViewedOnce(…TeamInvites)` and
     the two `AnalyticsReasons.inviteCreated(…)` lines (the link's
     `TeamInvites.invite(…)` back to one expression).
   - `ui/gates/CloudOnboardingFlow.kt`: the `graph.onboardingWalks…` calls
     (`complete`'s `organization`, `bot` and `landsOn` with them, and
     `complete`'s and `land`'s `graph` and `lands`), `viewedGate` and its
     two `LaunchedEffect`s, and the `.also { AnalyticsReasons.inviteCreated(…) }`
     on the teammates gate's invite.
   - `ui/conversation/ConversationRoutes.kt`: `address = { ChatAddress.of(…) }`,
     `record = …` with its comment, `failureShown(…)` and the
     `onFailureShown = …` line.
   - `ui/conversation/ConversationRowViews.kt`:
     `Analytics.record(…ChatFailureActionClicked…)` in Retry's click.
   - `ui/connection/Privacy.kt`: in `PrivacyPage`, `analytics`,
     `analyticsNotSaved` with its comment, `analytics = analytics`,
     `onAnalytics = …` with its two comments, and the `HappyAlert` for
     `analyticsNotSaved`; in `PrivacyScreen`, the Analytics card with its
     footer (the Privacy Policy card can stay).
   - `ui/settings/SettingsRoutes.kt`: replace
     `scope.setAnalyticsOptOut(graph.settings, optOut) { … }` with
     `graph.settings.change { it.copy(analyticsOptOut = optOut) }`. The
     Account screen's Analytics switch stays: it is the account's setting,
     which the other Happy clients read.
   - Tests: `closingAPairingRecordsHowItEndedOnce` with `recorded` and
     `record = …` in `connection/AgentConnectionsTest.kt`;
     `closingASignInRecordsHowItEndedOnce` in
     `connection/TeamServerTest.kt` (with the `surface` arguments there
     and in `auth/AuthTest.kt`); in `conversation/ConversationTest.kt`,
     `recorded`, the `record = …` and `errorShown = …` lines in
     `conversation(…)`, and the tests `a message is counted once…` and
     `a refused new work is counted as the create that failed…`.

After that,

```
grep -rnE 'com\.slopus\.happy\.analytics|":analytics"|graph\.analyticsSwitch|val analyticsSwitch' packages/happy-android --exclude-dir=build
```

finds nothing. Before it, outside the module and the deleted folders, it
finds the 2 Gradle lines, the `import com.slopus.happy.analytics.…` lines
of the files above (and the lines naming `com.slopus.happy.analytics.…` in
full), those of `accounts/RnUpgradeTest.kt` and `ui/AppFlowTest.kt`, the
expected events in `AgentConnectionsTest`, and the 3 `analyticsSwitch`
lines in `AppGraph.kt` and `Privacy.kt`. It leaves out the
Account screen's test tag `"account.analyticsSwitch"`
(`ui/settings/AccountScreen.kt`) on purpose: that switch stays.

These neutral pieces stay behind and do nothing without the module. They
can stay or go:

- `connection.PairingStart` and how it reaches `PairingFlow`
  (`ConnectFlow.route`, `LocalAgentPairing`, `DeepLinkEffect`,
  `connectAgent`, `AppGraph.startAgentPairing`).
- `ConversationRow.Failure`'s `kind`, `providerType`, `pool` and
  `createdAt`; `Conversation.Outgoing`'s `voice` and `Conversation.queue`;
  `MessageSender`'s `thinking`; the `onFailureShown` hooks on
  `ConversationRowActions` and `ConversationScreenActions`; the
  `onSendFailureShown` hooks on
  `MessageCallbacks` and `ChatScreenActions`; `SendFailure`,
  `MessageSender.failure` and `ChatRow.User.failure`; and
  `Modifier.onSeen` (`ui/components/Seen.kt`).
- `Settings.analyticsOptOut(element)`, `HappyStore.effectiveSettingsOrThrow`
  and `strictDocument`, `SettingsRepository.document`, and the result
  `SettingsRepository.change` returns.
- `config/FeatureFlags.kt`, which holds the flag answers and, with nothing
  setting them, hides the migration card, and the deletion of the retired
  `feature-flags` prefs in `AppGraph`.
- `PrivacyScreen`'s `analytics` and `onAnalytics` parameters, its
  `PrivacyTags.ANALYTICS*` tags, and the `settings_analytics_not_saved`,
  `settings_analytics_not_turned_on` and `settings_privacy_analytics_*`
  strings in every language.
- `AgentSessions.running` and `AgentSession.connection`.

## Happy Cloud recovery

Compare the same platforms and app versions over time. Count `pending` to
see how often messages had to wait. It is a count of transitions, so it
cannot tell us how many messages are still waiting. The same send can appear
in several outcome rows. A client that stays offline or closes can miss
reporting the outcome. On mobile the timer lives in memory. The client can
still deliver the saved message after restarting, but it will skip any
duration it can no longer measure. A missing row does not establish zero
failures.

```sql
SELECT properties.os AS platform, properties.app_version AS version,
       event, properties.outcome AS outcome, properties.duration AS duration,
       properties.surface AS surface, count() AS observations
FROM events
WHERE event IN ('cloud_delivery_changed', 'cloud_recovery_completed', 'cloud_sync_failed')
  AND properties.account_kind = 'happy_cloud'
  AND timestamp >= now() - INTERVAL 7 DAY
GROUP BY platform, version, event, outcome, duration, surface
ORDER BY platform, version, event, outcome, duration, surface
```

## Mobile onboarding experiment

PostHog's multivariate flag `mobile-onboarding` compares two first screens in
both phone apps. Its variants are `computer-first` and `login-first`. PostHog
sets the split; the apps contain none, and fall back to `computer-first`.

| `welcome_variant` | First screen | Then |
| --- | --- | --- |
| `computer-first` (A) | Slides, **Continue** | Open Happy on your computer: **Scan QR code**, **Sign in** |
| `login-first` (B) | Slides, the four ways to sign in | Signing in moves on by itself. Scanning is in ⋯ |

What follows is the same in both: Your servers for an account that has one,
else Open Happy on your computer with **Continue on mobile**.

Only a new install takes part: one with nothing of analytics on the phone as
the first launch began, and nobody signed in. That launch waits up to 2
seconds behind the launch screen. The answer is then kept for good, so a
changed split never moves an install. No answer in time, an opt-out, a
missing flag and an unknown variant are kept for good too: they see
`computer-first`, and are outside the experiment.

The `welcome` step's `onboarding_step_viewed` carries `welcome_variant` for an
install that takes part. An arrival without it isn't part of either group.
It is left out when a link opens over the first screen before it is seen.

**The comparison starts when the split does.** The flag began at 100%
`computer-first`. Those installs carry `welcome_variant: computer-first` and
keep it, but nobody could have been given B beside them. Count only installs
whose first arrival is after the split was changed, and set `split_at` in the
query to that moment. Do the same after any later change of the split.
Development and preview builds can switch between the two by hand
(⋯ › First screen (test)); the query leaves them out.

Two measures, each a share of the new installs in a group within 24 hours of
their first arrival. The events that existed before are enough for the first:

- **Got a server open.** By scan: `mobile_pairing_completed`, and
  `cloud_server_joined` from Happy Desktop's QR. By sign-in:
  `cloud_server_joined`, which a server set up in the phone's chat also sends
  as it opens, and `cloud_server_created` with `ok` from the name form. The
  older ways count too: a restored Happy CLI account and a team server.
- **Connected a computer.** `mobile_pairing_completed`, a Happy Cloud
  `sign_in_completed` with `qr_code`, or the computer step of a server's setup
  done (`onboarding_gate_completed`, `gate: computer`). This is a lower bound.
  Nothing on the phone says that a server opened by signing in already has a
  computer, such as one Happy Desktop made while the person was on Open
  Happy on your computer. That group is counted under the first measure
  only, and it is likely larger in `login-first`, so don't read a gap in this
  measure alone as fewer computers.

```sql
WITH toDateTime('2027-01-01 00:00:00') AS split_at, -- when the split was last changed
exposed AS (
    SELECT distinct_id, properties.os AS platform,
           argMin(properties.welcome_variant, timestamp) AS variant,
           min(timestamp) AS shown_at
    FROM events
    WHERE event = 'onboarding_step_viewed'
      AND properties.step = 'welcome' AND properties.welcome_variant IN ('computer-first', 'login-first')
      AND properties.surface = 'first_launch'
      AND properties.os IN ('ios', 'android') AND properties.flavor = 'standard'
    GROUP BY distinct_id, properties.os
    HAVING min(timestamp) >= split_at AND min(timestamp) <= now() - INTERVAL 24 HOUR
), outcomes AS (
    SELECT distinct_id, properties.os AS platform, timestamp AS happened_at,
           event IN ('mobile_pairing_completed', 'cloud_server_joined')
             OR (event = 'cloud_server_created' AND properties.result = 'ok')
             OR (event = 'sign_in_completed' AND properties.method IN ('computer_code', 'team_server', 'happy_relay_restore')) AS opened,
           event = 'mobile_pairing_completed'
             OR (event = 'sign_in_completed' AND properties.sign_in_provider = 'qr_code')
             OR (event = 'onboarding_gate_completed' AND properties.gate = 'computer' AND properties.outcome = 'done') AS computer
    FROM events
    WHERE event IN ('mobile_pairing_completed', 'cloud_server_joined', 'cloud_server_created', 'sign_in_completed', 'onboarding_gate_completed')
      AND properties.os IN ('ios', 'android') AND properties.flavor = 'standard'
), per_install AS (
    SELECT e.platform AS platform, e.variant AS variant, e.distinct_id AS install,
           countIf(o.opened AND o.happened_at >= e.shown_at AND o.happened_at < e.shown_at + INTERVAL 24 HOUR) AS opens,
           countIf(o.computer AND o.happened_at >= e.shown_at AND o.happened_at < e.shown_at + INTERVAL 24 HOUR) AS computers
    FROM exposed AS e
    LEFT JOIN outcomes AS o ON o.distinct_id = e.distinct_id AND o.platform = e.platform
    GROUP BY e.platform, e.variant, e.distinct_id
)
SELECT platform, variant, count() AS installs,
       round(100.0 * countIf(opens > 0) / nullIf(installs, 0), 2) AS server_open_pct,
       round(100.0 * countIf(computers > 0) / nullIf(installs, 0), 2) AS computer_pct
FROM per_install
GROUP BY platform, variant
ORDER BY platform, variant
```

## Mobile welcome experiment

The experiment before [`mobile-onboarding`](#mobile-onboarding-experiment). Only
releases from before it read this flag; neither app does now. The screens
described here are those releases'.

PostHog's multivariate flag `mobile-welcome` gives each installation one of four
versions. Its variant keys are the `welcome_variant` values below. PostHog sets
who gets the flag and how the variants are split. The apps contain no split.

A first launch waits up to 2 seconds for the answer behind the plain launch screen
(`WAIT_MS`). The app keeps the last answer on the phone,
so later launches and Add use it at once, even offline. Each launch asks again,
and a changed answer applies from the next launch. To stop a version, move its
share to another variant or turn the flag off.

The toggle screen appears without `welcome_variant` when no variant applies.
This happens when the flag is off or missing, the variant is unknown to the build,
the answer is late or fails on a first launch, analytics is off, or the build
never asks. Those installs are outside the experiment. An install whose answer
came late joins it at the next launch if it is still signed out, so its first
measured entry isn't its first ever. Opting out deletes the kept answer.

Split the flag evenly, 25% each: `toggle`, `computer-first`,
`account-first-then-computer` and `login-first`. Changing the split moves some installs to another version, so start a new comparison after a
change.

Catalog version 16 adds `welcome_variant` to `onboarding_step_viewed` when the
assigned entry screen appears. The versions use the
following combinations.

| `welcome_variant` | First screen | After **Continue** |
| --- | --- | --- |
| `toggle` | Slides with the Self Hosted / Cloud toggle | The way chosen |
| `computer-first` | Slides, **Continue** and **Scan QR code** | Open Happy on your computer |
| `account-first-then-computer` | The same | Sign-in, then the computer |
| `login-first` | Slides, the ways to sign in and **Scan QR code** | No **Continue**: signing in opens the computer |

`toggle` against `computer-first` measures replacing the setup choices with a push to
the computer. `computer-first` against `account-first-then-computer` measures adding
an account step before it. `account-first-then-computer` against `login-first` measures
asking for the account on the first screen. An install outside the experiment also sees the toggle,
without a `welcome_variant`.

All four tag the `welcome` step, `login-first` too: its first screen is no `sign_in`
step. Later screens carry no second assignment: the
sign-in, the computer screen, the setup opened from it, a direct link that bypasses
the entry screen or a saved account that opens its servers. Ignore arrivals without a
variant when assigning groups. Keep each install in its first measured group
throughout. In `control_used`, `continue` and `welcome.scan_code` on `step_welcome`
are the two buttons under the slides, `skip` on `step_sign_in` continues without an account
and `install_desktop.continue_on_phone` is **Can’t access a computer?**.

Compare the share of installs that connect within 24 hours of first seeing their
entry screen. Count a pairing, Cloud server join or successful creation, Cloud
phone sign-in by QR, team server sign-in, or relay account recovery once per
install. A provider login by itself leaves the phone at the computer step. The
`account_sign_ins` column measures Happy account sign-ins separately. The
existing sign-in method `happy_cloud` identifies the account service. It says
nothing about the kind of connection chosen later. A phone signed in by Cloud
QR can contribute to both columns. Restrict entry events to the production
versions in the experiment when comparing releases. Standard Android builds can
include internal testers. Review each platform separately. Add is a separate
population and is excluded here.

```sql
WITH exposed AS (
    SELECT distinct_id, properties.os AS platform,
           argMin(properties.welcome_variant, timestamp) AS variant,
           min(timestamp) AS shown_at
    FROM events
    WHERE event = 'onboarding_step_viewed'
      AND properties.step = 'welcome' AND properties.welcome_variant IN ('toggle', 'computer-first', 'account-first-then-computer', 'login-first')
      AND properties.surface = 'first_launch'
      AND properties.os IN ('ios', 'android') AND properties.flavor = 'standard'
    GROUP BY distinct_id, properties.os
    HAVING min(timestamp) <= now() - INTERVAL 24 HOUR
), outcomes AS (
    SELECT distinct_id, properties.os AS platform, timestamp AS happened_at,
           event = 'sign_in_completed' AND properties.method = 'happy_cloud' AS account_login,
           event IN ('mobile_pairing_completed', 'cloud_server_joined')
             OR (event = 'cloud_server_created' AND properties.result = 'ok')
             OR (event = 'sign_in_completed' AND (properties.method IN ('computer_code', 'team_server', 'happy_relay_restore')
               OR (properties.method = 'happy_cloud' AND properties.sign_in_provider = 'qr_code'))) AS connected
    FROM events
    WHERE event IN ('mobile_pairing_completed', 'cloud_server_joined', 'cloud_server_created', 'sign_in_completed')
      AND properties.os IN ('ios', 'android') AND properties.flavor = 'standard'
), per_install AS (
    SELECT e.platform AS platform, e.variant AS variant, e.distinct_id AS install,
           countIf(o.account_login AND o.happened_at >= e.shown_at AND o.happened_at < e.shown_at + INTERVAL 24 HOUR) AS logins,
           countIf(o.connected AND o.happened_at >= e.shown_at AND o.happened_at < e.shown_at + INTERVAL 24 HOUR) AS connections
    FROM exposed AS e
    LEFT JOIN outcomes AS o ON o.distinct_id = e.distinct_id AND o.platform = e.platform
    GROUP BY e.platform, e.variant, e.distinct_id
)
SELECT platform, variant, count() AS installs, countIf(logins > 0) AS account_sign_ins,
       countIf(connections > 0) AS connected_installs,
       round(100.0 * connected_installs / nullIf(installs, 0), 2) AS connection_pct
FROM per_install
GROUP BY platform, variant
ORDER BY platform, variant
```

## Mobile rating click-through rate

Run this query in PostHog. Filter by `app_version` when comparing builds
that used store links with builds that ask “Enjoying Happy so far?”. A
missing row or null rate means there were no measurable impressions. The
standard flavor includes Android internal builds of the release app.
Use store reports separately for aggregate rating volume.

```sql
SELECT properties.os AS platform,
       countIf(event = 'rating_link_shown') AS impressions,
       countIf(event = 'rating_link_clicked') AS clicks,
       round(100.0 * countIf(event = 'rating_link_clicked') /
             nullIf(countIf(event = 'rating_link_shown'), 0), 2) AS ctr_pct
FROM events
WHERE event IN ('rating_link_shown', 'rating_link_clicked')
  AND properties.os IN ('ios', 'android')
  AND properties.flavor = 'standard'
  AND timestamp >= now() - INTERVAL 30 DAY
GROUP BY properties.os
```
