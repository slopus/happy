# happy-android

Native Android client for Happy, in Kotlin. `packages/happy-ios` is the iOS counterpart; keep the two
architectures comparable (local store, delta sync, crypto layer).

The React Native app has been removed. References below to its implementation
are historical porting notes, not live source dependencies. Current native
code, checked-in compatibility fixtures, `happy-wire`, and CLI/agent producers
are authoritative. Translation catalogs now live as plain JSON in
`packages/happy-i18n/translations`; run
`node tools/translations/generate.mjs` with no TypeScript loader. The old
RN-based crypto/send/diff generators are retired; their checked-in fixtures
remain compatibility baselines. Version and voice agent configuration are
owned by `app/build.gradle.kts`, Firebase by `app/google-services.json`.
Preserve credential and push compatibility on upgrades.

## Scope

- **Latest protocol only.** `packages/happy-wire`, the CLI/agent producers,
  and the native clients' sync and encryption code are the source of truth.
  Do not port legacy protocol paths:
  sessions and machines without a `dataEncryptionKey` are skipped, not
  decrypted with the account secret.
- **Voice on a Happy CLI account** is the same call as an agent
  connection's (below), bound to the open Happy account instead
  (`CallController.startCli`, `LegacyCallTargets` over `AppGraph`'s
  `LegacyCallAccount`): the same hosted agent, prompt, four tools, sheets and
  one device-local `CallAllowance`. Its button is where the agent home has
  it, left of compose (`ComposeFab(onVoice)`, the tablet's
  `SidebarFootBar(onVoice)`), and nowhere else: no chat or composer has one.
  Settings' Voice row opens the agent connection's Voice page
  (`AgentVoiceRoute`). The directory is home's sessions (bots, tasks, then
  projects, each newest made first; no side chats, no stopped Happy CLI
  session; an unnamed one reads "New chat", as its row does); a session
  that isn't online is read, never sent to; reads are the chat screen's reduction (`ChatFeed`), sends the
  composer's sender marked `voice`, model and effort the composer's chips
  (refused only when the computer locks them). New tasks and named bots
  start through Happy Agent's spawn on compose's computer, else the only one
  that can. Nothing reads the server's old voice usage or token endpoints;
  the old relay voice (`VoiceEngine`) is gone. The pinned SDK source patch in
  `vendor/elevenlabs` fixes audio focus, teardown and call-local mute.
- **An agent connection's voice call** (`call/`, `ui/call/`), iOS's
  `HappyCore/Call` ported: its own hosted ElevenLabs agent, its system prompt sent from the phone
  (`CallPrompt`) and v3's four client tools (`CallTool`), no permission
  or question tool, hearing only new words and stopping errors from the last
  four conversations visited or messaged, and a read brings one up to date
  first or says it may be stale. Home's three-bar button sits immediately left of compose
  (`ComposeFab(onVoice)`); the call's bar (`CallFrame`, after Telegram-iOS's
  in-call status bar) slides down over the status bar and pushes the whole
  window, the top app bar first, down by its height, taking the top inset.
  The slide lays the screens out again each frame but never composes them
  again: `ProvideWindowLayout` keeps the window's height
  (`LocalWindowInfo.containerSize`), not the shrinking root's, so the static
  `LocalWindowLayout` stays put (`CallBarLayoutTest`).
  A full-screen dialog goes through `PageDialog` or `WindowDialog` so that it
  carries the bar.
  It ends when the app leaves the foreground or another account opens. For launch it connects to a public agent by its ID
  (`PublicAgentCallGrants`), a connection mechanism and not authentication;
  the ID comes from `HAPPY_CALL_AGENT_V3_ID`, `-Phappy.callAgentV3Id` or the
  ignored `local.properties` (`happy.callAgentV3Id`) into
  `BuildConfig.CALL_AGENT_ID`, and is never committed. Without it the tap says "Voice isn't set up for this
  connection yet". Each device gets 20 free connected minutes in any
  rolling 30 days, 2 hours a month with the subscription (`CallAllowance`,
  local). The app's own sheet (`CallSheet`, no vendor UI) is the welcome,
  once, on the first tap while the subscription is on sale, and, once the
  time is used, says when it is back with Start greyed out. It sells only
  what the store and RevenueCat say is on sale (`Offer.OnSale`), never a
  made-up price (`Preview` is a debug-only test screen). A `ModalBottomSheet` calls
  `SheetStatusIcons()` so the bar under its scrim keeps light icons.
  `navigate` to a conversation replaces one on top and goes over anything else
  (`openConversationInPlace`). See
  `docs/agent-voice-call.md` at the repository root. The `happy.call.*`
  intent extras (`CallFixtures`), `CallProbe` and `CallLiveDeviceCheck`
  are for debug builds only.
- **Offline first.** Everything the account has lives on the phone; the
  server is only asked for what changed since the last sync.
- **Tool outputs are hidden by default** once the chat UI exists.
- The port includes auth, offline/live sync, home and session management,
  chat/composer/tools, attachments, diffs/files, onboarding/connect, settings,
  push, tablet layouts, purchases and voice. Experimental and social surfaces
  remain excluded. Store validation needs the existing signing identity,
  EAS build number and public RevenueCat Google key.
- **Happy Protocol V2**: a Happy Agent connected straight to the phone
  over Tailcat, with no relay account. Each pairing is an **agent
  connection**, an account of its own beside relay Happy accounts, shown by
  the agent's own name and avatar (see "Happy Protocol V2" below). It is
  added with the same **"Add"** as a Happy account (scan, routed by the
  code); the pairing screen is titled "Link your computer", the agent's
  name under it. Never
  call these "computer" (relay "machine" wording is a separate, legacy
  concept and stays). Call the protocol Happy Protocol V2 in strings, docs
  and prose; never "direct" or "direct mode", except where the wire itself
  says it (`happy://direct?`, endpoints, JSON keys).
- **Naming on screen** (iOS's 64edb6a34): the two kinds of account are
  Happy Agent (an agent connection) and Happy CLI (a relay Happy account)
  wherever the person reads them; "legacy" is never shown. The words are
  `account_kind_*` in `strings_shell.xml`, iOS's own translations.
- **Naming in code:** current code has no prefix; old relay code that
  clashes is `Legacy*`; never `V2`, `New`, `Direct` or feature prefixes.
  `Legacy*` = used only by the legacy relay protocol or its UI. Shared
  components are main-app code with plain names, and legacy reuses them.
- **Excluded:** Stories, Stem Cells (and its spaces, sidebars,
  Prioritizing, Artifacts and Surfaces rows), and every experimental or social
  surface.
- `packages/happy-ios` is the reference for Steve's design decisions below;
  happy-app stays the reference for everything else.

## Rules

1. **UI is Jetpack Compose** (Material 3 is fine), with the theme and design
   tokens taken from happy-app (`sources/theme.ts`, `constants/Typography.ts`).
   Use the Android branch where theme.ts uses `Platform.select`. Strings are
   generated from shared JSON catalogs (see Localization); never edit
   `res/values*/strings.xml` by hand.
2. **Gradle with the Kotlin DSL and the version catalog**
   (`gradle/libs.versions.toml`). The wrapper is committed; there is no Gradle
   on PATH.
3. **Every component and screen has layout tests** that measure sizes and
   positions against the happy-app spec, and the composable's KDoc states
   that spec. They are Compose UI tests on the JVM through Robolectric (no
   device or emulator): see `app/src/test/.../ui`. Tests run on a
   411x891 dp, xxhdpi phone (`PHONE` in `LayoutTestSupport.kt`), so whole-dp
   values are whole pixels and comparisons are exact to a third of a dp.
   Put test tags on the outermost modifier of the measured box (before
   padding), and look nodes up with `useUnmergedTree = true` (`rule.node`).
   **Font scale:** text scales with the system font size, uncapped, as RN's
   does: sizes and line heights in sp (`happyTextStyle`), never dp. Icons,
   paddings and avatars stay in dp (`Icon` converts its size with `toSp()`,
   which undoes the non-linear curve). A box that holds text takes its RN
   height as `heightIn(min = …)`, so it is exact at 1.0 and grows instead of
   clipping; where RN keeps a fixed height and lets text overflow visibly
   (the header bar, Home's timestamp slot), keep the height and give the text
   `wrapContentHeight(unbounded = true)`. The only cap is the onboarding
   titles' 1.2. `ui/layout/FontScaleLayoutTest` checks screens at 2.0. Under
   Android 14's non-linear scaling Compose keeps each line height's ratio to
   its font, where RN converts the line height separately, so at large
   scales our lines run a few dp taller.
   **Tablet:** `ui/layout/WindowLayout.kt` answers responsive.ts and
   layout.ts through `LocalWindowLayout`. The two-pane tablet shell is
   Material's expanded class, width ≥ 840 (`TabletBreakpoint` reads
   `WidthClass.expandedMin`; happy-app's 768 is deliberately not used), so
   the Fold7's inner screen, 750 upright and 832 on its side, is one pane.
   Read it, not `LocalConfiguration`, for any `useIsTablet` branch.
   **Horizontal layout is one token set by Material width class**
   (`ContentTokens`, research/foldable-layout.md): compact (< 600) 16 margin
   and no cap, exactly the phone; medium (600–839, the Fold's inner screen)
   24 margin and a 640 measure; expanded 24 and 768 (the 800 column). Hold
   every content column with `Modifier.contentMaxWidth` (or
   `CenteredInputWidth`) *before* its own 16 inset, so cards, rows, message
   text and the bars' glyphs share one keyline per side. Top bars sit on the
   same column with 48 targets 4 in, so a 24 glyph's edge is on the keyline;
   never pad a bar control from the outside. Home's bar (both homes,
   `AgentTopBar(inset = HomeCardSpec.inset)`) is the one exception: Steve
   wants its account avatar on the left edge of the rows' avatars and marks
   inside the cards, and its last action's glyph on the rows' content end,
   so the whole bar comes a card's 16 further in (32 from the column's edge;
   48 targets kept). iOS's home doesn't do this; settings' bar stays on the
   column, as iOS's does. The compose FAB stays 16 from the column's edge,
   as iOS's dock does. Dialogs take
   `ContentTokens.dialogMaxWidth`, sheets `sheetMaxWidth`.
   **The window's unsafe sides**
   (iOS's b73b1accd): a phone on its side has the cutout on one side and
   may have the navigation bar on the other; `WindowLayout.safeLeft` and
   `safeRight` (system bars and cutout, never the keyboard) are the least
   room `contentMaxWidth` keeps there, so lists, cards and bars stay in
   the safe band while their grounds run edge to edge. Beside the tablet
   sidebar the main panel's sidebar side is safe.
   `ui/layout/FoldableLayoutTest` checks screens at 411, 750, 832 and 1280;
   `TabletShellTest` pins one pane at 750, 768 and 832 and the shell at 840.
   **The tablet split is happy-ios docs/IPAD.md's**, for Happy Agent and
   Happy CLI alike (`ui/tablet/TabletShell` around HappyApp's NavHost). The
   sidebar (30% of the window, held to 340–360) is the account's home
   itself under `LocalSidebarHome`, which gives it the sidebar's chrome: the
   bar holds the account and its name alone, agent home's search is a 36
   field at the top of the list with Cancel while open, and the foot has a
   48 settings circle and a 48 "New Tab" / "New session" pill
   (`SidebarFootBar`; settings alone with nothing to start). The sidebar
   never pushes: home opens through a `MainPanelOpener`, and the sidebar's
   (`MainPanel.opener`) makes what it opens the main panel's new root at
   once (`NavMotion.cutting`, no slide), or goes back to the root when it
   is already that (`MainPanelKey`: the route, the agent, the vault),
   which is also the row it selects. A new home action goes through `go`
   with its key, never `nav` directly. The main panel's screens keep their
   own back; wrap a screen's back in `BackOrSidebarToggle`, which is the
   sidebar's toggle on the panel's root (Hide Sidebar / Show Sidebar, kept
   in local settings' `zenMode`). **Panels resize** (`ui/layout/Panels.kt`,
   research/foldable-layout.md "Panels"): the sidebar and the conversation
   beside a task's content have a divider each (`PanelDividerHandle`, a 48
   target over the hairline; a drag, a double tap to reset, a slider to
   TalkBack), their widths kept apart in local settings and held to
   `PanelRules` in whatever window there is. Dragged, panels are only moved;
   they are laid out once the finger rests, so never lay out a transcript or
   a web page per frame of it. Content and its conversation side by side may
   have the sidebar's room (`MainPanel.pair`), which `zenMode` knows nothing
   of; its toggle brings it back. Nothing but the panels' edge goes on a
   vertical hinge (`LocalHinge`). Home's page with home in the sidebar is
   the empty panel, desktop's owl (`MainPanelPlaceholder`). Tablet tests use
   `w1280dp-h800dp-xhdpi`; without `ProvideWindowLayout` a composable lays
   out as an unlimited phone.
   **Moving between screens:** one motion, measured from One UI Settings on
   the Fold7 (`research/navigation-motion.md`). The one NavHost takes all six
   of `ui/NavMotion`'s transitions and `Modifier.backdrop(nav)`: the new page
   slides across the whole pane over the old one in 450 ms on
   cubic-bezier(0.22, 0.4, 0, 1), the old one moves 26% the other way and
   dims 20%, nothing fades. The dim is a black scrim over the page beneath
   (`PageDims`, which every destination wears by being a `page<Route>`, not a
   bare `composable`), never the page's alpha: a page at 0.8 alpha costs
   HWUI a full-window offscreen layer, 10 to 18 ms of GPU allocation on the
   first frame of every push on the Fold. Toolbar back, system back and a gesture's commit
   run the same pop. The predictive gesture is that pop held at the finger's
   progress, and it finishes or cancels on the curve from there. Mirrored in
   right-to-left; with animations off, none. Never leave a NavHost on
   navigation-compose's defaults (a 700 ms crossfade, and a scale on the
   gesture), and never give a destination its own transitions.
   **Switching accounts** is not a push (`ui/AccountSwitch.kt`, iOS's
   12a4c4bc9): from home's account menu a new stack's home dissolves in over
   the old one in 0.28 s (`Dissolve`, iOS's `rootCrossfade`); from
   Settings' accounts card or search the stack is kept, Settings stays on top
   where it was scrolled and home changes under it unseen (`HomeRoute` and
   `SettingsRoute` show whichever account is open). A Happy account and an
   agent connection have different pages, so a switch between kinds
   dissolves Settings' scrolling part, the bar steady; one of the same kind
   only changes the values. Signing out of or disconnecting the open account
   from Settings keeps Settings too. The screens follow
   `AppGraph.openAccount`, which changes once per switch (`whileSwitching`),
   never through "none": a switch never shows the first screen
   (`AccountSwitchTest`).
4. **The local store is SQLite through the framework API**
   (`SQLiteOpenHelper`, WAL, hand-written SQL in `data/`). Why not a library:
   the schema is a handful of tables whose rows are mostly JSON documents
   keyed by server ids, and the access paths are few and known (upsert a page,
   read by watermark, list newest first). Room would add annotation processing,
   generated code and a migration framework for no query we need; SQLDelight
   adds a build plugin. The framework API costs no dependency and no startup
   time, and `HappyStore` keeps it typed.

5. **Every screen has the standard top app bar** (`Header`, through
   `Screen`/`StackHeader` where it can), and its back button does what the
   system back does. Never hide it, or replace it with a custom or floating
   bar, without Steve's explicit OK. It is drawn by `components/TopBar`,
   Material's small top app bar to the pixel; Material's own `TopAppBar`
   reads the title's baseline while measuring, which on Compose UI 1.12
   crashed a retained page shown again (b/549552303), so don't use it. Steve made two exceptions: the
   first screen (`ui/start`): no bar, only a floating ⋮ over the
   full-window gradient; and the QR scanner: no bar, the camera full
   window with a floating close (✕) top left.
6. **System back works on every screen, predictive back included**
   (`enableOnBackInvokedCallback`). A `BackHandler` may close something open
   on the screen (a sheet, the focused dock) and then let back through; it
   never swallows back for good.

### Design decisions that override happy-app

Steve made these for the native apps. Where happy-app does otherwise, they
win:

- **Top app bar, back:** rules 5 and 6. happy-app's first-run Link Your
  Computer page swallows back; here back leaves the app as on any root.
- **Home's top bar:** the current account's avatar on the left opens a
  drop-down of the relay accounts and agent connections (avatar and
  name each, a check on the open one), then one "Add". The two kinds are
  "Happy CLI" (a relay account) and "Happy Agent" (an agent connection),
  never "legacy" (iOS 64edb6a34): one with no name of its own goes by
  its kind, and TalkBack hears the kind after each row's name
  (`ui/home/AccountMenu.kt`); picking one switches
  (`AppGraph.open`). Settings on the right. On a phone an agent
  connection's bar starts with the drawer's ☰, then the avatar, which is
  still the account menu and switches (Steve: the instance's picture
  stays), with nothing on the right (search is the list's first item, see
  "Agent home search"): Settings is the drawer's, whose
  header is the same menu (see "Phone drawer"). The legacy home and agent
  home share one bar (`AgentTopBar`, `BarTitle`): the account's name as
  the title. While the link is on its way (iOS 7aee3a9b8, Telegram's
  title) "Waiting for network…", "Connecting…" or "Updating…" stands in
  the name's place behind a 16 spinner, debounced by `LinkStateDebounce`
  and swapped with a 6 slide and fade over 250 ms; offline keeps the
  name, since home's list says why. No logo, filter menu
  (grouping is in Appearance) or "Sessions" title. Compose is a FAB at the
  bottom right of both homes (`ComposeFab`, a plus, as the tablet foot's
  pill is), and nowhere else: no chat or channel bar has one (Steve); home has no text input. One account is open at a
  time: a Happy account or an agent connection (`openAgentId`); each has
  its own back stack. **Connect** (the account menu's one add row, "+ Add" as iOS's, with
  nothing of Happy Cloud's beside it (Steve), and
  Settings' accounts card's Add, `LocalConnect`) goes where the rule below
  says, full screen with a ✕. The open account stays signed in. A
  Happy account added while one is open goes to that account's server.
  With an agent connection open, it uses the configured Happy CLI server.
- **One rule says where somebody with nothing open goes**
  (`OnboardingPlace.of`, iOS's file of the same name; nothing else decides
  it). Nobody signed in: this install's first screen. Every account's list
  read and every one empty: "Open Happy on your computer". Anything else,
  an unfinished server or a list that couldn't be read included: Your
  servers. A launch, the end of a sign-in, a sign-out, Add and
  `happy://cloud/servers` all use it.
- **Read first, decide once, move once.** `AppGraph.stand` reads every
  account's list at once within a limit (`LAND_MILLIS`, 3 s, behind the
  splash or the screen you are on; `SPIN_MILLIS`, 10 s, where a pressed
  button spins). `NavHostController.land` then puts that one screen in
  place of every onboarding screen on the stack, in one change of it, with
  the lists already in it (`AppGraph.landed`; never in the route). An
  answer after that changes what is in the screen, never which one it is.
  `Wait` keeps the button spinning, and the rest off, until the next
  screen has fully replaced this one; until then system Back, the page's
  arrow and its Close do nothing. A new way in goes through `land`,
  never `navigate` to one of these routes. `OnboardingMovesTest` runs the
  whole app and counts the stack's changes: exactly one each time.
- **A servers link or Add moves once or not at all** (`Landing`). A link the
  app was launched with is done once the launch has landed
  (`landAtLaunch`); signed out, it goes on to the sign-in. One that comes
  while the launch or a closing account reads has the lists read once more
  before the one move (`landForLink`). Anything newer
  ends a read under way, for good (`Landing.leave`): a page opened or left,
  another link, the scanner or its link prompt, a press that reads.
  A menu, sheet or dialog up over the screen holds the answer off too.
  While the open account closes and its place is read (`AppGraph.closes`)
  a link waits for the new stack, and Add does nothing.
- **A code for the server already open** changes no account, so no stack is
  replaced: whatever takes one goes to `HomeRoute` itself, over Add.
- **Nothing changes in either page while one replaces the other** (Kirill:
  no flicker). The page that leaves stays as it was: its art, spinner and
  keyboard's room (`LocalPageLeaving`); after an email code the keyboard
  goes with it. The page that comes is whole in its first frame: `LandingArt`
  reads its pictures before the move, within a short limit. The setup chat
  is one page from the moment its server is asked for (`OnboardingChatPage`
  with no server yet), with Back's room kept (`keepsBar`), so its dots
  never start over or move.
- **The first screen** (`Start`, `StartRoute`; `ConnectRoute` over an open
  account) is one of two, by PostHog's `mobile-onboarding` flag
  (`WelcomeAssignment`): `computer-first` (`IntroScreen`), four slides over
  Continue, or `login-first` (`LoginScreen`), the same slides over the
  four ways to sign in. The ⋮ of both holds Scan QR code, Enter link
  manually, Restore Happy CLI account and Get help, so people from before
  Happy accounts keep every way in. Only a new install asks, held up to
  2 s behind the splash. It is decided once and kept for good in
  `noBackupFilesDir`. No answer, an opt-out, an unknown variant and an
  older install are `computer-first`, outside the experiment, with no
  `welcome_variant` (`WelcomeAssignment.variant` is null). Fixtures pass
  `WelcomeAssignment.fixed(…)` and default to that. Debug and preview
  builds (`testsFirstScreen`), never release, show either by hand: "First
  screen (test)" in the ⋮ and "First screen (test A/B)" in Settings.
- **Your servers** (`Servers`, `ServersScreen`, `ServersRoute`) is under
  "Happy Cloud" below. Its Create from this phone, and Continue on mobile
  below, open `CloudSetupRoute`, a page of its own, and ask which account
  with several. The name form there is for an account the service gives no
  chat, or when the chat fails. Back from it, once it made a server, is
  Your servers with that server first (`serversUnder`), and never a
  sign-out. That page may still be a `ComputerRoute` (`becameServers`), so
  Create from computer never opens `launchSingleTop`.
- **No button moves between those screens.** Continue, Scan QR code and
  Create from computer have one frame, and each second action
  (`SecondaryWay`) another. `StartGroup` measures all their words, unseen,
  so a longer language widens them alike: new words for either row go in
  it. The sign-in's four pills (`LoginActions`) need more room and start
  higher. A screen never changes its buttons' words, look or place.
- **Nor do the art and the title.** `HeroLead` places them once for the
  first screens, every `HeroStep` and the sign-in: where `login-first`'s
  slides clear its buttons, measured off its own (`LoginActionsRoom`).
  `HeroFrame` gives a window's art and gaps, smaller on every screen alike
  where `login-first` needs it. Words only grow down from the title. Only
  words that would meet the buttons (large text, a note) rise, and past
  the window it scrolls (`HeroColumn`). No screen has a number of its own.
  Your servers has no art: its title is 8 under the bar, over its list.
- **No setup is chosen** on any of them (`ConnectFlow.scanAny`): no code
  asks "Switch setup?" (`ScanSwitch`), and the scanner takes every kind. A
  scanned or pasted terminal opens `TerminalRoute` with its `PairingStart`
  for explicit approval as a **new** Happy CLI account, even when a
  different account is open. Only Accept creates it. Desktop's code opens
  that one server after the emoji match, with none of these screens
  between. A server this phone has through an account keeps that account's
  sign-in and its one row (`keepPhoneGrant`, `AgentConnections.keepServer`).
  A tapped external link keeps the saved-account rules under “Deep links”
  below.
- Routes of earlier builds (`ServerSetupRoute`, `InstallDesktopRoute`,
  `InstallDesktopNeutralRoute`, `WelcomeSignInRoute`, `CloudCreateRoute`,
  `QuestBeforeRenameRoute`)
  only leave, so a saved back stack restores (`retired`).
- **"Open Happy on your computer"** (`Computer`, `InstallDesktopScreen`,
  `ComputerRoute`) has Scan QR code over Sign in, or signed in over
  Continue on mobile. Create from computer pushes it over Your
  servers, with Back. Where it is the first screen instead, its ⋮ has each
  account's Sign out. Continue on mobile reads the lists again: a server
  that wasn't there as the screen opened leads to Your servers, otherwise
  the setup chat makes one. **A server is made only by a tap.** The screen
  has two numbered steps and nothing else (`InstallSteps`): "1." and "2." in
  one column, each step's words starting on one line and wrapping under
  themselves, the block centred. "Download Happy on your computer from
  happy.engineering" (the row opens the site; it says which device, and
  breaks after "computer") and "Follow setup until you see the pairing QR
  code." No Paste link here: entering a link stays in the ⋮ and the
  scanner's ⋮. Its TV is still, never played on arrival or on a tap. Two more of
  Happy's scenes stand in the room the words leave, still and smaller than
  the TV (`InstallFillers`): the robot over the TV to the left, tilted 12
  back (beside the TV, a little higher, where there is no room over it), and
  the sparkles under the steps to the right, tilted 11 on. They take no
  room (nothing else moves for them), shrink to the room they have
  (62, or 48 on a short window, down to 44; 34 on the shortest) and are left out below that;
  they never play, can't be tapped and say nothing to a screen reader.
  The steps after it stand in its frame (`HeroStep`, Kirill's visual
  continuity): the pairing ("Link your computer" in its title type, the
  computer's name right under it, the guidance, the four emoji, They don't
  match and They match side by side on the bottom line, stacked with They match on top only
  where the words don't fit (`NeutralPair`), the same neutral
  pill, width and weight, neither a default: Kirill) and "Continue setup on your computer", Local and
  Cloud (the same still TV, not a monitor glyph; home's bar clear over it
  for the account menu; Open anyway or Continue on this phone where Scan
  QR code is). `HeroStep` keeps two buttons' room whatever a step has, so
  the first action falls at the same place on each of them, as the TV and the title's top do (`HeroLead`). The code is routed
  (`ConnectKind.Add`): `happy://terminal?` creates a Happy account and
  approves that terminal in one step (`AuthRepository.createAccount`'s
  `prepare`; a failed approval keeps no account; a code whose key isn't
  32 bytes of base64url is "Invalid authentication URL" before any account
  is made, `createAccountForTerminal`), `happy:///account?`
  says it needs a signed-in phone, `happy://direct?` pairs an agent. The
  other ways in are the self-hosted flow's. These screens' ⋮ (`StartMenu`)
  holds Enter link manually with the same routing. There is no
  "Create account" because only a terminal code makes a Happy CLI account.
  A pasted link uses the same table (`ConnectFlow.connectWithUrl` through
  `ScanRoute.of`), with a separate invalid URL message and the camera-only
  restriction for team server codes. Dialogs are Material 3
  (`HappyAlert`, `PromptModal`), not happy-app's iOS-style card, and only
  screens with a text field of their own move for the keyboard
  (`Screen(avoidKeyboard = true)`); the first screen never does. Palette: blue and violet
  over near-black (dark) or their tints over lavender white (light), no
  green or orange, text AA or better. The shader runs on Android 13+
  (`RuntimeShader`), at the display's rate (120 on the Fold) while resumed,
  in a layer of its own; onboarding's AI and Tools steps cap it at 30
  (`CloudSpec.LIST_SKY_RATE`, iOS's), and every `CloudFrame` holds it still
  while its scroll moves (`GrainClock`), as iOS's do.
  The sky and the Happy Cloud mark (`LiquidMetalMark`) are always the
  shaders' own pictures, grain and metal included, never a flat stand-in,
  and nothing fades in: a screen opens straight onto the live shader or
  onto its frame 0 (Kirill, every client). They hold frame 0 where
  `rememberShadersMove` says: animations removed, Battery Saver, a low-RAM
  phone, thermal status severe or worse. Before Android 13 `ShaderStills`
  draws that frame 0 once with OpenGL ES 2 from the same AGSL, and a screen's
  first frame waits for it (`StartWarmup` starts Start's ahead).
- **Worktree tabs:** a Happy CLI chat in the project layout has its
  checkout's chats as tabs under the header (`ui/session/WorktreeTabStrip`).
  A tab, `+`, archiving the open tab and a resume all switch the chat in
  place: the page stays, so nothing slides and the header, strip and
  composer stay where they are. The page keeps the chat it shows under
  `SHOWN_CHAT` on its back stack entry (`shownSessionId()`, which the
  tablet sidebar and session info read, not the route's id). The chat left
  stays on screen until the new one has rows, an empty or deleted state,
  or 300 ms have gone (`rememberShownChatState`), so a switch never blanks
  to the spinner. Each chat brings its own list and scroll, its draft from
  the first frame (the composer mirror) and none of the last tab's
  pictures.
- **Compose:** from home it opens an empty new chat; from a chat it
  replaces that chat with an empty one, animated, with Back going to home.
  The empty chat becomes the real session in place on the first send, with
  no route change (not happy-app's draft route then navigate). On a
  Happy account the empty chat is `SessionRoute("compose-chat:<uuid>")`
  (`ui/chat/ComposeChat.kt`, iOS's LegacyComposeStart): its composer
  writes the account's new-session draft; centred between the bar and the
  composer (`ui/chat/NewWorkPanel.kt`, iOS's NewWorkPanel/NewWorkLayout),
  at most 256 wide, sit the kind's picture (77, 0.6 of an empty state's), Session | Task (only once some computer of this account has a Happy Agent that makes a
  task: a Happy CLI-only account has a session alone to make, so
  no choice shows; Task is dimmed while no computer makes it; no Bot for
  now, Kirill), the computer
  (always, with an Online / Offline · 3d / Happy Agent offline chip on its
  corner, "Loading computers…" until they are in), then a session's folder
  and harness, or a bot's name (a refusal said inside the field), each a
  menu that leaves the keyboard up, the folders following the computer.
  Between the choice and the rows a line says what the kind is (a bot's
  and a task's are Happy Agent new work's words). Each row is two columns
  lined up across the rows: what it picks ("Machine", "Project",
  "Harness") and the pick, a project's path cut from its start so its
  folder shows. While the kind is a choice the block keeps its tallest
  kind's room (picture, longest line, three rows), so the choice holds
  still as it changes (Kirill). The block lays out where the
  tallest keyboard seen would leave it (`reservingKeyboard`), so the
  keyboard coming or going moves nothing. Bot and Task
  go to a computer whose Happy Agent makes them and answers
  (`MachineTarget`, `NewSessionServices.setKind`), moved off an offline
  one unless the person picked it. Short of room (the keyboard up, the
  composer grown) nothing closes
  or shrinks, unlike Happy Agent's new work: it stands 12 over the composer and runs up under the bar,
  picture first. The bar has no glass while a chat is being started
  (`GlassBarLayout(clear = true)`): only Back draws there, so the picture
  stays seen as it slides under it (Kirill). Nothing of it shows until the account's computers are
  known (stored, or the first sync's), so the choice never flashes in or out. Its first send starts the session, bot or task (Happy
  Agent's `target: {kind: "task"}`) with that text and images, and the
  screen then shows it. A send to a computer that doesn't answer, or
  before the computers are in, is refused in full before anything starts;
  a refused or failed start says why and keeps the text; leaving before
  the computer answers stops the start and the draft stays. On a tablet
  the sidebar's New session opens the same chat as the main panel's root. An
  agent connection's empty chat would ask Task or Bot and an
  optional name in the same place (a task alone for now, see "No making
  bots"); its first send makes that kind under that name (`POST /v0/tasks` or `/v0/bots`, once, the same ids on a
  retry) and only then sends, so a refusal keeps the text and says why.
  Left unsent, the next compose opens it as it was (`AgentSession.unsentWork`).
  Where health says `capabilities.taskDrafts` (happy-cluster docs/draft-tasks.md;
  desktop and iOS the same), new work is a **draft task** from the moment
  compose opens it: `POST /v0/tasks` with `draft: true` under the chat's own
  ids, at once, again on a resync until made (`Conversation`'s `draftTask`).
  It is private and its agent unstarted; its composer text is the agent's
  draft (`PUT /v0/agents/:id/draft`), so it is per task and comes back when
  the task is reopened. The bar reads its name with "Draft" for status. It
  sits in Recent with "Draft" after its title, can be pinned and moved like
  any task, and its held row's Discard draft archives it. Compose opens the
  empty draft already there (unnamed, nothing sent, unpinned:
  `AgentCatalog.emptyDraftAgent`) rather than making another. Its first
  message publishes it (`task.updated` with `draft: false`).
  `unsentWork` is then only a draft not yet made (offline).
- **Home suggestion cards** (Steve, Desktop and iOS the same): a server's
  cards, set in Desktop's server settings, where health says
  `capabilities.homeCards` (`AgentSession.homeCards`, `HomeCardsStore`):
  `GET /v0/home-cards` on every connect (an app start, a server switch, a
  reconnect) and on `home_cards.updated`, in memory only; a failed read is
  logged and shows none. A card is id, title, text, an icon and its
  action's label; its context and prompt never reach the phone. The icon
  is the card's `image` if it has one, else its `emoji`, else none: an
  image is one the agent uploaded, kept by the server at a path of its own
  (`/v0/home-cards/images/<digest>`, never an address elsewhere), read with
  the member's bearer through `AgentPicture` (kept by path and ThumbHash)
  over its ThumbHash, transparency kept, with no tile behind it. They stand on a task's new work (not a
  bot's choice or a private task) in the wand's and note's place
  (`HomeCardsRoom`): collapsed, "Hello again 👋" over the first card's pill
  (radius 28, one line each) with up to two narrower ones peeking 8 under
  it; tapped, every card as a list with its action as a full-width outlined
  pill, scrolling under the composer, a ✕ at its top closing it. An action
  is `POST /v0/home-cards/:id/start` under the composer's mode (the same
  task id on a retry) and the new task's chat opens in new work's place
  (`openConversationInPlace`); the server sends the card's context and
  prompt as hidden input, so the chat opens on the agent's reply. A refusal
  is an alert; new work stays. No cards: new work as it was.
- **Home cards:** the legacy home's rows sit in the agent home's inset
  cards (`HomeCardRow`: 16 in, radius 26, 24 between cards, hairlines
  inside). Day and section headings become gaps; a computer heads its
  cards only when there is more than one; the archive is one card under
  its toggle. Rows show no timestamp.
- **Legacy tasks** (iOS 36b11c5bf): a Happy Agent session with
  `metadata.task` is a task. Each computer's tasks follow its bots, in
  the person's `orderKey` (plain string order), then unjoined ones newest
  first. A task is named by the task, placed at `~/Tasks/<folder>`, wears
  its seed's face with no harness badge, and its folder is never a place
  for new work. Its machine alone ends it: Leave task (`leaveTask`, offered
  where `rpcMethods` lists it; also the swipe) and Archive task
  (`killSession`, only where `task.canArchive`); never a server archive or
  delete. Left or archived, it leaves every list at once and comes back
  only with the machine's refusal.
- **Fonts:** the system font for all text, the platform monospace
  (`FontFamily.Monospace`) for code. Not IBM Plex.
- **Home rows** have strict, precomputed heights, per row kind and font
  scale. Idle updates (time ago, presence, working) never change a height,
  and neither home nor chat scrolls by itself while nothing changed.
- **Settings cards** look the same everywhere and come from one component
  (`ItemGroup`).
- **Animated emoji never loop** (Kirill, for both apps). An animated emoji
  or sticker (the Lottie art in `res/raw`: state pictures, the boba,
  voice's mic) plays once when it appears, holds its last frame, and plays
  once more on a tap; with animations removed it holds still. Draw every one
  with `SceneAnimation` (or `StateAnimation`), never
  `LottieConstants.IterateForever`. A row icon that is an emoji sits on a
  tile like every other row's glyph, the tile's size (30) in the row's 32
  icon box and orange for the boba, at the row's top when the row grows
  (`SupportBobaCard`).
- **Settings search** (iOS's, `ui/settings/SettingsSearch.kt`), on both
  kinds of Settings: the bar's search button turns the bar into a field
  and hides the picture, name and cards; what is typed finds accounts by
  name, the page's rows (`SettingsEntry`, which the page draws too) and the
  rows of its own pages (`accountPageEntries` and the like, beside each
  page), in one card under the bar, or "Nothing found". A page's row opens
  that page with `reveal` in its route: it scrolls the row to the middle and
  flashes it (`ProvideRowReveal`, `Modifier.revealRow`). A new row on such
  a page goes in its `*PageEntries` too; `SettingsSearchTest` checks they
  agree. An agent's home search finds its Settings rows the same way, from
  `agentSettingsIndex()` (iOS's `SettingsIndex.computer`):
  `openAgentSettingsRow` opens the agent's Settings, Appearance or
  Notifications page with `reveal`, or Chief of Staff with the ask for name
  and avatar.
- **Settings › Notifications** is Steve's "Sharing is notifications": one
  row on every agent connection, after Data and Storage in the first card,
  a bell on a red tile (`AgentSharingTags.ROW`, which `CloudPushTags.ROW`
  names too). Its page (`AgentNotificationsPage`, `AgentSharing.kt`) has,
  on a server that keeps phones (`servesPush`), the push settings first ("Notifications from
  this server", Device permission, Enable on this device, with their
  footer; `CloudPushGroups`), then on every connection the two "Join other
  people's…" switches with theirs. `AgentSharingRoute` (with `reveal`),
  `CloudPushSettingsRoute` and the `sharing` link all open it. There is no
  Sharing row and no separate push row; Team is Members and Teams, on Cloud,
  with no header where it is empty. Search finds "Notifications" once, and
  the page's switches by their own titles (`AgentSettingsPlace.Notifications`).
- **Settings › Usage** (`ui/connection/AgentUsage.kt`, every agent
  connection; the last row of AGENTS) is desktop's
  HappyAgentUsageSettings and UsageActivityGrid. Read on opening and every
  minute while open: `GET /v0/usage` (`UsageAccount.parse`: plan windows
  and each model's day, week and month tokens) and, behind
  `DailyUsageSource` (`agent/UsageHistory.kt`), `GET
  /v0/usage/daily?days=371&tz=<zone>`, asked only where `GET /v0/health`
  says `capabilities.dailyUsage: true` (read once per page open, as iOS; the route and the flag ship together,
  so a false or missing flag, or no capabilities, asks nothing; a health
  that can't be read is read again at the next refresh). The live source
  answers null on any failure and, after a 404 or 501, never asks that
  connection again; a failed
  read keeps what was shown. The year grid (the later of `since` and
  today−364, through today) is weeks as columns, Monday on top, 10 cells
  on a 12 pitch, levels the quartiles of its own non-zero days
  (`activityLevels`), the link colour at 25/45/70/100%; tokens are input +
  output + cacheWrite. It scrolls sideways and opens on today; a tapped
  cell shows a callout (date with year, tokens, top three models, or "No
  usage"). Then services and their accounts, most history tokens first:
  each with its 30-day strip (only if it spent), week and session rows,
  "Updated …", and one line per model that spent. Nothing failed is ever
  put into words: no error text, and an account with no windows, no
  model tokens and no history is left out (`usageVendors`).
  `UsageFixtures` is the test and shot data (`UsageShots`).
  On a Happy Cloud server whose health says `capabilities.memberActivity`
  (desktop a33049c), Usage is the team's activity instead
  (`ui/connection/TeamActivity.kt`, `agent/MemberActivity.kt`), and the
  provider reads above don't start: `GET
  /v0/usage/members?days=70&tz=<zone>` now and every 10 s while open,
  each person named from `/v0/members`. People chips (Everyone first) for
  a reader with `usage.view_server`, Messages or Tokens, four numbers
  (today, this week, active days this month, last active or active this
  week), then last month and this one as calendars from Monday, shaded by
  the quartiles of the days shown; a tapped day says its amount under its
  month. Kept simple on purpose: no provider filter or shade key.
- **Settings › Inference on Happy Cloud** (`ui/connection/CloudProviders.kt`,
  `agent/CloudAccountUsage.kt`) is desktop's cloud accounts, **read only**:
  Team and Personal groups (Happy (free) is none), each a table per vendor
  with its pool's tightest window left, and every account by its own name
  (`CloudAccountUsage.accountName`, desktop's: "Claude Code Steve" is
  "Steve"), its plan and how it signs in, then each window's share left
  and when it resets, or Signed out / Paused. `GET
  /v0/account-usage/{connectionId}` for each connection whose credentials
  are listed, as the list loads and every minute. No reordering, moving,
  renaming or members' groups on the phone. Add stays.
  - **A plugin's providers** (`pluginProviders[]`, `PluginProvider`,
    `ui/connection/CloudPluginProviders.kt`), only for those with its
    `canManage`: one not added yet (no `modelIds`) is a row in Add's sheet
    after the families, by its name with the plugin's picture, opening its
    model checklist in the sheet (the plugin's note, Add provider once one
    is checked: `PUT /v0/cloud/providers/plugins/{id}` `{modelIds}`). Added
    ones are listed under Plugins with "N models"; a tap is Manage models
    in a sheet (Save, and Remove provider, which asks, then PUTs `[]`).
    `config.updated` and `plugins.changed` read the list again.
    `PluginProviderFixtures` (debug) is the shared fixture: the picker's
    groups and both plugins with their drawn pictures
    (`ModelPickerTest`'s `model-picker-groups`, `ProviderMarksShots`'
    `android-plugin-*`, `CloudProvidersFixturesActivity`).
  - **ChatGPT's plan is one button** (Steve), the app's own large
    `RoundButton`, inline where ChatGPT is chosen: in Settings it is
    ChatGPT's family page in Add's sheet (`ChatGptSignIn`, no pushed page of
    its own; `providers/add/openai` opens the sheet there), in onboarding the
    AI sheet's action. No device code, waiting page or pasted address on a
    phone, so the plan is offered only where codex's entry in `GET
    /v0/provider-clis` lists `browser` with a `loopback`
    (`CloudProviders.phoneSignIns`, `CloudCapabilities.withSignIns`); the
    sheet's choices are published only once that is read, and without it
    ChatGPT is its API key alone (Settings opens the key form, onboarding's
    sheet is the key form), with no button, gap or alert. Its tap binds a loopback on 127.0.0.1 at the first free port of
    codex's `signIn.loopback` in `GET /v0/provider-clis` (`CloudLoopback`,
    `LoopbackServer`), starts `{method: "browser", loopbackPort}` and opens
    the authorize URL in a Custom Tab (`FollowBrowserSignIn`). The listener
    answers only `GET <path>` with the URL's `state` (else 404 or 400),
    serves its own small page whose button is `happy://provider-sign-in/return`
    (MainActivity only comes to the front), closes, and forwards the address
    once to `POST /v0/provider-clis/codex/sign-in/callback`. `LoopbackService`,
    a short foreground service, keeps the app from being frozen while the
    browser has the screen. The button spins meanwhile, and nothing else is
    said on the page: a cancel (the app back in front without a callback,
    cancelled on the server) just puts the button back; a real failure (no
    loopback or free port, a refusal, failure, expiry) is the app's
    `HappyAlert` with OK (`ChatGptFailureAlert`). The callback address
    carries OpenAI's code: never logged or kept.
    `CloudProvidersFixturesActivity --ez cloudProviders.chatgpt true` runs
    it for real over an in-memory server.
- **Settings › Billing** (`ui/connection/AgentBilling.kt`, `agent/Payments.kt`,
  `agent/PaymentsSource.kt`) is desktop's Payments
  (HappyAgentPaymentsSettings) over happy-cluster's `/v0/payments`, **read
  only** (the user's call, for Play's Payments policy): the balance with
  what is available and held, pending top-ups, a read-only cap line with its
  meter, and the ledger with Show older (`GET /v0/payments/ledger`). No
  buying credit, no card, no Stripe portal, no cap editing, no Custom Tab,
  and no words pointing anywhere to buy: the phone sends only GETs. The row
  is the Server group's last, shown only while `GET /v0/payments` answers
  (`AgentSession.billingAvailable`, kept per connection, asked each time
  Settings shows, never on connect; any refusal, 403 included, hides it
  silently). The page reads again on `payments.updated`, `hello` and each
  resume after the first.
- **Cloud onboarding's card step** (`CardStep`, `agent/Promotion.kt`) is
  the one place the phone touches a card (Steve, 2026-12-15: every country,
  Play's billing-policy risk accepted): the owner's `paymentMethod` gate is
  required after skipping Connect AI, optional after connecting AI. The
  server supplies the requirement. Add card is `POST /v0/payments/setup` `{returnTo: "app"}` in
  a Custom Tab; a resume or `payments.updated` runs `POST /v0/payments/sync`
  and reads onboarding again, and the done gate moves on by itself. The
  bonus words come from `GET /v0/promotions/card-bonus` only while it is
  `available` (any error is no promotion); `503 payments_unavailable`
  offers retry, and Skip only on an optional card step. With the bonus available the step sells it (Steve): the 🪩
  (`StateArt.MirrorBall`, desktop's `mirror-ball.json` byte for byte), the
  promotion's `headline` as the title, the reward line, its `perks` (emoji,
  title, detail; up to 8) as a list, and a strong Add card; without one it
  is the calm Add a card. Skip for now is in the bar (`CloudFrame`'s
  `barAction`), as iOS's. Buying credit (`payment`) is still passed over.
- **Settings › System monitor** (`ui/monitor/SystemMonitorSettings.kt`;
  desktop ce24ec454) is the machine the agent runs on, live, in Server after
  Members (`SystemMonitorTags.ROW`), listed where health says
  `capabilities.systemMonitorSurfaces` or `hostSystemMonitor`
  (`AgentSession.systemMonitorAvailable`). It reads `GET
  /v0/system-monitor` where health says `hostSystemMonitor`, else through
  the first `system_monitor` Surface a local daemon's catalog lists (a
  cluster's holds none, so it never asks there), else says there is
  none to read yet (`SystemMonitorSource.of`); it never makes one. It polls
  at the snapshot's `intervalMs` only while on screen (`MonitorModel`). A
  system monitor has no page of its own any more.
- **Settings › Inference on a Happy Agent** (`ui/connection/ProviderAccounts.kt`,
  `agent/ProviderSignIn.kt`, `agent/ProviderAccounts.kt`; named as desktop's
  Settings › Inference, and iOS has the same pages and words; code keeps
  the `ProviderAccounts` names) is happy-agent API.md's "Provider
  sign-in": a row after Agents, only on a Happy Agent whose health says
  `capabilities.providerSignIn` (kept per connection, never probed). Happy
  Cloud's own Inference row (its AI providers) shows only on Cloud, so the
  two never meet. Nothing on these pages moves with state: only what a
  person typed or named may change a layout, and it is cut short, not
  wrapped.
  - The list is one Accounts card, a row per `codex`, `claude` and `grok`
    account of `GET /v0/config` carrying `credential`, every row two lines:
    vendor mark with a status dot, name and plan, chevron, and one line,
    the first that applies (`AccountStatus`): Needs sign-in, since a
    date where the error gives one (`signIn == "signed_out"` or a permanent
    `login.refreshError`); Couldn't refresh (a transient error; its tail is
    "expires in" in place of "last tried" when the login runs out within a
    day); else Used/Not used yet and refreshed, "System login" first for
    the machine's own. `lastUsedAt` and `login` come from `GET /v0/usage`;
    an older agent without them gets "Last checked" from usage's
    `refreshedAt`.
  - Accounts switched off are left out of the list altogether, with no
    way to show them (Steve); with every account off it is the empty
    state, "Every account on this Happy Agent is switched off." (desktop's). An account switched off stays on
    its page until it is left, so it can be switched back on there.
  - A row opens the account: Enabled (`PATCH /v0/config`), then Login,
    always the same five rows with "—" for what isn't known (Source, Last
    used, Last refresh, Token expires, Last refresh error), then Sign in
    again and Update token where `acceptsToken`.
  - Signing in again is one page whose steps share a fixed-height area
    and one action row (Cancel, Done, Try again or Close). A phone signs
    in with `device`, or Claude's `browser` page with its code pasted
    back; never Codex's or Grok's browser, which finishes on the computer.
    The page started's operation is followed through
    `provider_sign_in.updated` (the greater `version` wins) and read again
    on resume and each reconnect; leaving it unfinished cancels it.
  - The agent says nothing of who owns a team until it refuses (`403
    forbidden`), so that refusal is remembered for the session and the
    actions stay off with the reason. Codes and tokens are never kept,
    logged or sent to analytics.
  - Debug builds have `ui.connection.ProviderAccountsFixturesActivity`: the
    real client over `ProviderSignInDaemon`, the contract in memory (`--es
    providerAccounts.scene
    normal|success|failure|owner|missing|states|legacy|off`, `--es
    providerAccounts.account codex`, `--es providerAccounts.signIn codex`,
    `--es providerAccounts.token claude_work`).
- **Agent home search** looks and moves as iOS's
  (`HappyCore/Agents/Search.swift`, `SearchShown.swift`,
  `ui/connection/AgentSearch.kt`) and lists what desktop's ⌘K palette
  lists (happy-desktop `commandPaletteResults.ts`). On a phone it is home's
  first item, a pill over every section (`ui/connection/HomeSearch.kt`,
  `HomeSearchTest`; Steve: "Think of how telegram works", which is his OK
  for the bar moving away while it is open). Tapped, that pill itself
  travels up into the bar's row and gives up its end to a round X, its
  words sliding from the centre to its start; the bar's own controls and
  the list go up with it by the same distance while the results fade in
  over them, standing still. X, back, a pull or new work is the exact
  reverse. One progress drives it all (`HomeSearchTravel`), read only in
  layout and drawing, and turned round from wherever it is; the geometry is
  pure (`homeSearchFrame`). The list's own item draws the pill at rest, so
  it scrolls, stretches and passes under the glass as a row, and
  `HomeSearchOverlay` draws it from that very place while it is away: never
  both. The loading, empty and unavailable pages have it at the same place.
  Pinned notices (`HomeAnnouncementArea`) stay over it. Animations off, it
  only cross-fades. In the tablet's sidebar the field stays in the list,
  the results fade in over home (200 ms ease-out) on its own ground, and
  home never moves under them. Nothing typed shows the eight bots and tasks last active
  (`AgentSearch.recent`). A query is the node's one search (happy-agent
  API.md, "Search"): one flat card of at most 12 things found
  (`FOUND_LIMIT`), the phone's half fused with the daemon's, and quick
  actions and settings (local only), each under its heading, at most six,
  or "Nothing found" in a capsule. Each section stands where its best
  answer puts it, as desktop's do; what was found comes first once the
  daemon has answered with anything. It is the only search over vaults; a
  vault has none of its own.
  - The phone's half (`localSearch`), at keystroke speed, from what it
    holds: home's conversations (`agent:`), the vaults (`vault:`; on a
    local daemon every Surface with a page of its own, `surface:`, joined or
    not) (`AgentSearchSources`, read only while search is open), the kept artifact page (`artifact:`;
    a document `document:`, the daemon's key for it), and home's own pages
    (`home:`, phone only). Each kind is ranked by desktop's
    `AgentSearch.rank` (words in any order, a kind's name three below a
    title match, joined before not), then the kinds fused as the daemon
    fuses its providers: by place, then provider order; its best 12 go to
    the fusion.
  - The daemon's half: `POST /v0/search` with `{q, limit: 20}` and no
    `types`, as desktop asks (`search/Search.kt`), 120 ms after the typing
    rests, cancelled by the next keystroke, only where health says
    `capabilities.search`; offline or older, the phone's alone.
    `SearchFusion` is the shared RRF (k = 60) over `key`, the client
    package's vectors in `test/resources/search/` (from happy-agent
    c67719baf, client 0.0.158). A daemon's answer joins only the query it
    was for. What the phone has nowhere to open is left out before the
    fusion, as desktop's `remoteRow` leaves out what it can't open:
    projects and worktrees (they open nothing on the phone, as their home
    headings don't), anything archived, a conversation or message in no
    workspace, and skills, which don't parse. People (`type: "user"`, only
    `userId` and `name`) stand apart under People, after what was found, at
    most six in the daemon's order, and only on a Happy Cloud server
    (`AgentHomeActions.onOpenPerson`); each wears their face from the team
    directory (`TeamDirectory`, `GET /v0/users?ids=`, never a profile read
    per row) and opens their profile.
  - Where health says `capabilities.searchV2` (happy-cluster's §4,
    `ConversationFeatures.searchV2`), the ask names every `types` the phone
    reads (`SearchHit.TYPES + V2_TYPES`, never `page`), so tasks come as
    `task`. A task, a bot or an automaton fuses under its conversation
    (`SearchHit.fusionKey`, `agent:<agentId>`), one row with home's; one
    with no conversation, and an archived channel the reader isn't in, are
    left out. Each opens where it lives: a task, bot or automaton its
    conversation; a channel or DM its page (one not joined to read, with
    Join); a message its
    conversation on the message, lit, where `messageWindow` reads a window
    around one (`AgentHomeActions.onOpenMessage`).
  - Every found row is a title and desktop's meta under it (66 high): a
    conversation's kind (Bot, Task, Subtask) or, for a project's chat, its
    project and worktree; "Vault", or a local Surface's kind; an artifact's type; a todo's
    list (its artifact's title), "Done" first when done; a vault item's vault and path; an
    event's calendar and day; a message is its words, under its
    conversation, "Agent" when an agent wrote it, and its day. A content
    match's words take that line, on the phone's row too when both found
    it. The phone's own rows wear home's marks and open as home opens
    them; home's own pages draw as home draws them.
  - What it looks in (`ui/connection/SearchScopes.kt`, `search/SearchScope`):
    desktop's palette tabs, in its order and words, one row right under the
    open field that scrolls sideways: Everything, Channels, People, Agents,
    Artifacts. All above is Everything. A narrowed scope (`scopedResults`,
    desktop's `scopedSections`) is one card of its own kind: at most 50 of
    the phone's, then up to 50 more of the daemon's under them, so an answer
    moves nothing; no quick actions, settings, pages or Spaces. Nothing
    typed, it lists what the phone holds: every channel and DM joined, hidden
    ones too (`searchChannels`), the team, home's conversations and the
    automata, the kept artifacts. With `searchV2` the ask names only the
    scope's `types`; without, none, and `SearchScope.of` keeps what is the
    scope's: a message is its channel's (Channels) or its agent's (Agents).
    An answer is kept with the scope and the query it was asked for and
    shows for no other. Picking one keeps the query and the keyboard; closing
    search goes back to Everything. The row is drawn over the bar's glass and
    fades with the results (`searchResultsFade`). `SearchScopesTest` pins it,
    `SearchScopeShots` writes it.
  What a result opens leaves the search for coming back; new work, X, Cancel
  or back, and a pull down from the results' top end it.
  The Happy CLI home has no search, as on iOS.
- **Bot invitations** (happy-ios HappyGuest, docs/APP-CLIP.md; `guest/`,
  `ui/guest/`): `https://app.happy.engineering/bot/invite/<token>` opens a
  guest chat with someone's bot, signed in or out, over whatever is up. The
  manifest's autoVerify filter takes that path alone (production's overlay
  already takes the whole host). The guest names themselves once, joins, and
  chats as plain text with "Message as <name>"; ⋮ reports or leaves. Its
  transport is its own (no cookies, cache, redirects or owner credential),
  and its sessions live in their own Keystore-sealed store
  (`guest-sessions`, service `bot-guest`), off backups and transfers, never
  the accounts'. Expiry, revocation, a full invite and Leave wipe that
  invitation's session; one a day past expiry is pruned; with none left the
  item goes. A debug build reaches a local bridge with
  `adb shell setprop debug.happy.guest_api http://127.0.0.1:<port>`, never
  from the link. iOS Preview's demo host isn't taken.
- **QR codes:** every scanner in the app routes by one table,
  `ui/connect/ScanRoute.kt` (iOS's `ScanRoute`, Steve: "a global one ...
  able to scan both cloud and self hosted"): a computer's pairing code
  pairs, a team or self-hosted server's code signs in to it, a Happy Cloud
  invite (`https://<web>/join#…`, `happy://cloud/join#…`) opens its invite
  as the same link from anywhere does (signed in to Happy Cloud first if
  need be), a Happy CLI terminal or device code is approved where it
  belongs, and anything else says it isn't a Happy code. Only those last
  depend on where the scan started (`ConnectKind`). Happy Cloud's own
  scan and paste go through the app's one Add flow (`LocalAddFlow`). A
  code the screen can't use shows an error; nothing is silently ignored
  (`ScanRouteTest`, `ScanRouteTableTest`). Scanning works while signed in.

## Layout

```
crypto/   pure Kotlin/JVM, no Android: every primitive and key derivation of
          happy-app's encryption, byte for byte. BouncyCastle low-level
          classes (no JCA provider), so it behaves the same on every device.
analytics/ product analytics, its own Android library behind the `Analytics`
          facade (see "Analytics"); knows none of the app's types.
app/
  auth/     account auth (POST /v1/auth), credentials in expo-secure-store's format
  config/   server URL (survives logout), device-only settings (theme)
  data/     HappyDatabase (schema), HappyStore (typed access + change ticks)
  sync/     AccountSync (per-account owner), SyncEngine (delta sync), LiveUpdates,
            Presence, MessageSync (history), MessageSender (outbox), MessageMeta,
            RpcClient + SessionOps + MachineOps (ops.ts), SessionComposer (picks
            and drafts), HappyAgentGit, RigCapabilities, SyncApi + UpdateTypes
  net/      HappyHttp (OkHttp + kotlinx.serialization, X-Happy-Client header),
            SocketIoClient (the /v1/updates socket)
  ui/       theme, components (Item, ItemGroup, RoundButton, Header, ...), screens
            start/      the first screen, its ⋮ menu, GrainGradient (AGSL)
            onboarding/ restore, Link Your Computer, onboarding settings
            connect/    QR scanner and codes, connect flows, terminal screens, deep links
            troubleshoot/
  AppGraph  hand-wired object graph; owns the signed-in sync loop
  model/    typed views of the stored JSON: Settings (sync/settings.ts);
            settings/ has agentDefaults.ts, local settings, SettingsRepository
  text/     Resources.plural / pluralResource, PluralExactNumbers (generated)
benchmark/  on a device, against the bench build: StartupBenchmark (cold start) and the
          Baseline Profile generator (research/cold-start.md)
tools/translations/  generates string resources from shared JSON catalogs
```

## Localization

Shared UI text comes from the thirteen JSON catalogs in
`packages/happy-i18n/translations`, generated into
`res/values/strings.xml` and `res/values-{ru,pl,es,it,pt,ca,ja,b+zh+Hans,b+zh+Hant,de,ko,fr}/strings.xml`.
After the JSON catalogs change, regenerate and commit the output:

```
node tools/translations/generate.mjs
```

`TranslationResourcesTest` fails until you do.

**Every build checks the translations** (app/build.gradle.kts):

- `generate.mjs` refuses catalogs where a language misses or adds a key, a
  plural uses another language's rule (`plural-ru`, `plural-pl`,
  `plural-fr`, else `plural`) or misses one of its CLDR categories, or a template's
  placeholders differ from English's. It lists every problem and writes
  nothing.
- `checkTranslations` runs before `preBuild`. It fails on `Text("…")` or
  `contentDescription = "…"` with words in the literal (string templates
  don't count), hand-written plurals (`if (n == 1) "file" else "files"`,
  `== 1) stringResource(…)`, `else "s"`), and `Locale.US`/`ENGLISH`/`UK` in
  ui/. It also fails on languages that disagree between
  `res/xml/locales_config.xml` and the values-* folders, and on strings.xml
  generated from older catalogs. A line that must keep English (a brand,
  code, sample input, text for a model or a machine) ends with
  `// i18n-ignore: <reason>`.
- `assemble<Variant>` and `bundle<Variant>` depend on `lint<Variant>`. That
  lint checks only MissingTranslation, ExtraTranslation, MissingQuantity,
  ImpliedQuantity, PluralsCandidate, StringFormatMatches, StringFormatInvalid,
  StringFormatCount, SetTextI18n and HardcodedText, as errors;
  `-Phappy.lint=all` runs every check. It is up to date when nothing changed,
  else it takes a few minutes (4 on happy-arm under load). For a quick local
  loop `-x lintDebug` skips it; never for a build anyone else gets. A count
  followed by a noun is a `<plurals>`. Where a number isn't a count
  ("between 1 and 5"), reword the string so no word follows the number;
  for a shared catalog key, add it to `notPlurals` in generate.mjs.
- `androidResources.localeFilters` keeps only the thirteen languages, so
  dependencies' other translations don't ship.

**The app's language** is Android's per-app language
(`model/settings/LanguageController.kt`): System, the device's locales
resolved to one of the thirteen (`Languages.resolve`), unless the person picks
one in Settings > Language, which applies at once. On Android 13+ it is the
platform's `LocaleManager` setting, the same one as App info > Language
(fed by `locales_config.xml`). Before 13 it is kept in prefs. The activity
reads it again on create. It belongs to the device, not the account: a
sign-out keeps it, and an agent connection's Settings has the Language row
too (after Appearance and Server; iOS shows it on a Happy CLI account's
page alone). The device's own locales come from
`LocaleManager.systemLocales` on 13+, since the platform puts the per-app
language into `Resources.getSystem()` as well. The account's `preferredLanguage` is still written for
other clients, but it is never read back. `LanguageController.locale` (the
language with the device's region where the device speaks it) drives
`LocalizedContent` and is the process's default locale. Format dates,
numbers, currency and lists for people in it: `DateFormat.getBestDateTimePattern`,
`ofLocalizedTime`, `NumberFormat`, `CompactDecimalFormat`, `MeasureFormat`,
`Resources.list`/`listResource` (text/Translations.kt). Keep `Locale.ROOT`
for machine formats and comparisons.

**Wording for people is gender-neutral in every language**, for the person
using the app and for anyone else (teammates, invitees, `%1$s`): no
participles, past tenses, adjectives or pronouns that agree with a person's
gender. Rephrase with a noun, an impersonal or passive form, the name
instead of a pronoun, or (Russian) the polite plural. Never use slash or
parenthesis forms.

A string happy-app's catalogs don't have (iOS's words, Android's own) first
reuses a catalog key whose English and meaning match exactly
(`session_new_chat`, `common_back`, `settings_account_status`…). Otherwise it
goes in `res/values/strings_<area>.xml` (`strings_settings.xml`,
`strings_conversation.xml`, `strings_android.xml`…) **and** in every
language, `values-<locale>/strings_<area>.xml` under the same name, with the
same placeholders and each plural with that language's categories (one/few/
many/other in Russian and Polish, one/many/other in the Romance languages and
French, one/other in German, other alone in Japanese, Chinese and Korean). `AndroidStringsTranslatedTest` fails
while one is missing, stale or mismatched. Brand and product names and
literal examples (`Happy`, `Happy Cloud`, `Chief of Staff`, `deploy-api`) are
`translatable="false"`.

Where happy-app calls `t()`, use the catalog key; never re-type its English.
Where happy-app writes English inline instead (most of HomeDock, the machine
screen, info.tsx's activity rows, the agents and push-diagnostics settings,
useStartSessionFromDraft's errors), the port takes its words into
`strings_<area>.xml` (`strings_home.xml`, `strings_tablet.xml`,
`strings_push.xml`, `strings_chat.xml`…) and translates them like any other
Android string. No file is English-only.

Text decided outside composition is not English either: it is a typed
reason the screen resolves with `stringResource`. A conversation's errors and
alerts are a `Problem`, an agent turn's failure a `FailureReason`
(`ui/conversation/ProblemText.kt` words both), a scan's a `ScanFailure`,
a start refusal carries `StartRefusal.text`, and spawn, worktree, bot name
and changes errors are `Words` (`text/Words.kt`): `Words.Ours` for our
sentence, `Words.Said` for what the server, daemon or git said, shown as it
came, and `Words.Counted` for a plural. An exception the screen shows
carries its words as `Worded` (`RpcException`, `SendException`,
`SignedOutException`); screens say it with `Words.of(e, fallback)` or
`Resources.errorText(e)`. Where the app wrote an English fallback only
because the daemon or server said nothing (`Unknown error`, `Failed to
delete session`), leave the message null or empty so the screen's own
localized fallback says it. Raw agent, daemon and server messages are never
translated, but our wrapper around them is.

Everything a person sees is translated (Steve), tool titles (`chat/tools`,
`strings_tools.xml`), slash-command descriptions (`autocomplete`,
`strings_commands.xml`), effort levels and model descriptions included.
What stays an English Kotlin literal: brand and product names ("Claude
Code", "OpenAI Codex", "Happy Engineering"), what echoes code
(`grep(pattern: …)`, `Bash(cmd)`), raw agent, daemon and server messages,
text the agent or the voice model reads (a message's "Attached file:", the
call's tool results and context), reducer events, logs, HTTP status
phrases, the developer-only voice diagnostics and the connection report
copied for support. A count is never followed by an English noun chosen
with `== 1`; it is a `<plurals>`. The build's guard fails on `Text("…")`
and `contentDescription = "…"` with letters and on hand-written plurals;
a line that must keep one (a brand, code, sample input, words for a model)
ends with `// i18n-ignore: <reason>`. When happy-app moves a string into
its catalogs, switch to the key.

How a catalog entry becomes a resource:

- **Name**: the key path, camelCase to snake_case, dots to `_`
  (`settings.whatsNewSubtitle` → `settings_whats_new_subtitle`). If two keys
  come out alike, the later one keeps its dots as `__`
  (`settingsVoice.language.title` → `settings_voice__language__title`).
- **String**: `stringResource(R.string.common_cancel)`.
- **Function**: a format string whose arguments are the function's
  parameters in `_default.ts`'s annotation order, text as `%n$s` and numbers
  as `%n$d` (pass `Int`):
  `stringResource(R.string.settings_github_connected, login)`.
- **Function that picks words by a count**: `<plurals>`, rendered with
  `pluralResource(R.plurals.time_minutes_ago, count, count)` (or
  `resources.plural(…)`), never `pluralStringResource`: where a catalog
  spells out a number its Android plural category doesn't cover (Japanese
  `count === 1`, Portuguese 0), the generator adds a `<name>_n<number>`
  string, and only `plural` knows to use it. The count is also a format
  argument, in its place among the parameters.
- **Function that picks words by a boolean or a fixed set of strings**: one
  string per case, `<name>_true` / `<name>_false` or `<name>_<value>`
  (`settings.featureToggled({ feature, enabled })` →
  `settings_feature_toggled_true` / `_false`, each taking `feature` as
  `%1$s`; `settings.machineStatus({ name, status })` →
  `settings_machine_status_online` / `_offline`). Choose the resource in
  Kotlin; the chooser is not a format argument.

**A connection that failed blames the network, never a server** (Steve).
No words say Happy Cloud, a team server or a relay is down, unavailable or
not answering, for an unreachable host, a timeout or a 5xx alike.
`connection/NetworkDiagnosis.kt` works out why from the default network
(`NetworkSnapshot`: none is `Offline`; a captive portal or a network that
doesn't validate is `CaptivePortal`) and, where the exception was kept, how
the connection failed (`NetworkFailure.of`: DNS, TLS or refused on a
validated network is `Blocked`); the rest is `Unknown`. Screens say it
through `ui/connection/NetworkProblem.kt` (`networkProblem(unknown)` in
composition, `Context.currentNetworkProblem` outside), whose `unknown` is the
screen's own words for when nothing tells why, worded about the connection
too ("Happy couldn't connect…"). A Wi-Fi at its sign-in page offers
`openNetworkSignIn` where the screen has an action. Links redial when the
network validates as well as when it returns (`validations`,
`networkReturns`). Server access states (waitlisted, banned, sign-in ended)
and a person's own computer being offline are not network problems and keep
their words.

## Credentials and upgrades from the React Native build

The app reads and writes the account credentials in **exactly** the entry
happy-app uses, so installing this app over the React Native build (same
applicationId) keeps the user signed in, and going back to the RN build
does too. There is no second copy. `auth/ExpoSecureStore.kt` reimplements
expo-secure-store 55.0.9's Android storage (`SecureStoreModule.kt`,
`AESEncryptor.kt`, `HybridAESEncryptor.kt`):

- SharedPreferences file `SecureStore`, key `key_v1-auth_credentials`
  (default keychain service `key_v1`; the unprefixed key of older versions is
  read too).
- Value: JSON `{ct, iv, tlen, scheme: "aes", usesKeystoreSuffix: true,
  keystoreAlias: "key_v1", requireAuthentication: false}`, base64 without
  line breaks; plaintext is tokenStorage.ts's `{"token":…,"secret":…}`.
- AES-256-GCM key in AndroidKeyStore under
  `AES/GCM/NoPadding:key_v1:keystoreUnauthenticated` (no suffix for items
  with `usesKeystoreSuffix: false`). The hybrid RSA scheme (API < 23) is
  read-only, as in expo.
- By default a missing Keystore key or one that no longer opens the value
  deletes the entry, as expo does. `ExpoSecureStore.getItem(retry = true)`
  tries a read that throws past the envelope (a Keystore
  `ProviderException`, `IllegalStateException`, an IO error, …) three times
  in all, 100 and 250 ms apart, reading the item afresh each time; a
  malformed envelope or a key that doesn't open the value isn't tried
  again. Only the start's reconcile and the unlock screen's Retry ask for
  it; a healthy Keystore is asked exactly as without it.
- The account stores read with `keep`: an account item that is there but
  can't be read (`Stored.Unreadable`) is never deleted or written over, and
  its registry entry stays. When the reason is permanent, `AccountStore`
  remembers it by the sealed item's fingerprint (a hash, never the value)
  and doesn't ask the Keystore for it again until a Retry or until the item
  changes; a transient one is read again, once, on each later reconcile. A
  sign-in meanwhile
  goes to an item of its own. Removing the account clears the shared item
  if it is the one the entry was read from, else never brings that item
  back (`removedSharedItem`).
- An account that can't be read never takes over the app, and never stops
  adding or switching. In the account menu and Settings' accounts card it
  shows "Can't unlock" with the error mark; picked, its page
  (`UnlockAccountRoute`) opens instead of a switch (`AppGraph.requestUnlock`).
  When it was to open and nothing is open, another account that reads (or
  an agent connection) opens in its place, at start before the first frame;
  a later Keystore hiccup never moves someone off the account they have
  open. Removing the open agent connection opens the next usable one, else
  the first Happy account (one that can't be read shows its unlock state
  at once); the removed connection never stays selected. Only
  with nothing else usable does `StartRoute` show `UnlockFailed` (the
  account menu, Add account, Use Happy Cloud). The page and that screen
  offer, when a later read may work (the Keystore threw): Retry
  (`AppGraph.retryUnlock`). When none will (no key, the key doesn't open
  it, not an account): Restore with secret key, and Remove from this phone
  after a confirm. Reconciling never stops `AppGraph` or analytics from
  starting. A start where the React Native item is the account the person
  would open and can't be read (or whose server can't be trusted, once)
  sends `rn_import_failed` with the reason and the exception's platform
  classes (`RnUpgradeTest`, `UnlockFailedTest`).

If expo-secure-store is upgraded in happy-app, diff its Android sources
against this file. `ExpoSecureStoreTest` runs a copy of expo's read and write code
against ours in both directions.

**Keystore keys and preferences survive an upgrade only if the new APK has
the same applicationId and is signed with the same certificate as the Play
build.** A different certificate cannot install over it at all, and a
reinstall loses the Keystore key. Release and preview builds must be signed
with the existing EAS/Play signing key; no signing config is checked in
(see "Versions and signing").

The custom server URL is carried over, read-only: `RnServerConfigImporter`
reads `custom-server-url` from happy-app's unencrypted MMKV `server-config`
instance (`files/mmkv`) and never writes the React Native files. No file is
the default server; a value it can't trust (torn, checksum mismatch, not a
URL) asks the person to confirm rather than sending the token to a wrong host.

## Sync

`AppGraph.account` is the signed-in account's `AccountSync` (null when
signed out); it owns everything below and stops before sign-out clears the
store. All network, decryption, decoding and SQLite work runs on
`Dispatchers.IO`; the flows can be collected on the main thread.

**Delta sync** (`SyncEngine`). Settings: pending local changes are uploaded
with the version they were based on, merged over the server copy on
`version-mismatch`, then re-read. Machines and profile: read whole (no delta
endpoint; an empty machine list never wipes known machines). Sessions:
`/v2/sessions?changedSince=` from the stored watermark, paged by cursor; a
full listing on first sync and once a day catches deletions. Messages: see
history below. It runs on sign-in, on every socket connect, and when the app
returns to the foreground.

**Disk never on the main thread** (research/offline-first.md). A screen
waits for the disk with its loader, never with a frozen frame, and never
waits for the network when what it shows is on disk. `DiskThread.check()`
guards every `HappyStore` access and every agent connection file (catalog,
kept resources and conversations, pictures); tests turn on
`DiskThread.strict` (`OfflineFirstJourneyTest`), debug builds log
StrictMode's disk detection. The graph is built off the main thread
(`HappyApplication.graphReady`); MainActivity holds its first frame until
then, which costs nothing measured, since the graph is done before the
first traversal. That thread then starts reading the open home from disk
(`AppGraph.warmHome`), so on a release build the kept rows are in the
first frame (research/cold-start.md, `ColdStartTest`). An agent
connection keeps, beside its catalog, each opened
conversation's newest 100 runs (`KeptConversation`, iOS's
`conversation:<agentId>`), its vaults' (a local daemon's Surfaces') last read, and bots' and
projects' pictures; a chat shows its kept runs, then normally asks only
`messages?after=` the newest finished run's last message. A chat restored for
connection startup adopts the session's prefetched latest page instead. The journal
resumes from the kept cursor only while the in-memory stream last-heard time
is less than 30 seconds old (heartbeats count). A cold process or an older
stream opens without a cursor and reads a new home bootstrap.

**Connecting at process start** (`agent/StartupLink`). A process started for
the window (its importance foreground in `Application.onCreate`; not a push, a
broadcast or the file provider) reads which agent connection opens, its
credentials and the relay map on IO, and connects its main Tailcat client
then, beside the app graph instead of after it, the window and the
foreground. The session takes that transport through `AgentSessions`'
makeTransport (same credentials, once), so there is one transport and one main
client. Until taken it is closed when another account opens or the connection
is removed, signed out, ended or revoked. Anything that fails there leaves the
session to connect as before.

**Tailcat startup order.** `AgentSession.phase` is `Offline`, `P0Connecting`,
`P0Live` (hello), then `Verified` (home bootstrap landed and owner checked).
Open the stream first, then a restored visible chat's bootstrap and latest
messages, then `/v0/bootstrap/desktop`; the conversation adopts that chat read
once. Saved navigation supplies the chat ID before foreground startup. A
late navigation starts the chat immediately without cancelling the home read.
Only `Verified` starts outbox replay, Feed, the session-owned artifact catalog,
git watches, and open document work. Pictures use file clients (Happy Cloud: its shared connection). Bootstrap
`health` is shared by capability readers; missing health disables capabilities.
Bootstrap `config.node` updates identity when present. Neither needs a separate
startup health/config request. People come only from bootstrap teammates (or
the standalone profile), never per-author lookups.
Home's “Updating…” uses only the session's P0 phase and clears at Verified.
A chat's “Updating…” uses only its own history read; home bootstrap and P2
cannot keep it updating. Hello sets connection status to Connected; before
hello the header says “Connecting…”. Delivery and P2 still wait for Verified.
The header debounce keeps its existing behavior.
At Verified, intent delivery is allowed immediately. `AgentSession` then
awaits Feed connect/read, artifact catalog, and the first git watch in that
order before opening documents. Before each stage it waits for the open
chat's in-flight reads to finish. Delivery remains independent; there is no
transport scheduler or connection reservation. Existing git renewals continue
after startup.

**Cloud reconnects.** `LinkRetry` gives a Cloud outage one 75–125 ms retry.
Another failure uses the existing jittered backoff, including a succession
of greetings followed immediately by EOF. A second of verified uptime
rearms the quick attempt. A comment counts as activity. After 20 seconds
of silence on a verified Cloud link with a cursor, `JournalReader` races
one new SSE request on a separate connection against the outstanding read.
Any original bytes, including a late heartbeat, can win. Only a parsed
`hello` with a cursor can take over. Preserve its parser and any replay
frames in that same read. Both streams share the original 25 second limit.
A gap or rejected cursor still requires a verified owner snapshot. Close
the delivery gate at background and network changes before waiting for
transport cleanup. `JournalReaderTest` covers the timing and handoff.

**Store merges** (`HappyStore`). Writes merge instead of overwrite: each
versioned document (metadata, agentState, daemonState) keeps the higher
version, presence the newer `activeAt`, counters the maximum, so a slow page
cannot undo a live update. A write that changes nothing touches no row and
wakes no observer. `versions` counts changes per area (sessions, session
activity, machines, machine activity, account) and per session (messages,
outbox); `messageChanges(id)` and `outboxChanges(id)` are its per-chat views.
Records are stored decrypted (the sandbox and file-based encryption protect
them at rest, as MMKV does for happy-app); their data keys are stored wrapped.

**How big it gets, and logout.** happy-app keeps no messages on disk at all:
they live in memory for the run (its decrypt cache holds 1000) and are
fetched again on the next start. Here they stay in SQLite so a chat opens
offline and at once, and nothing prunes them: a session's rows go when the
session is deleted (`ON DELETE CASCADE`), and only chats that were opened
are stored, each from its newest page back as far as the reader scrolled
plus the five-page background budget. That is the bound, recorded rather
than enforced; a chat's rows are one contiguous run of seqs, so trimming
the middle would break paging. **No migrations:** the native app hasn't
shipped, so a database from any other schema version is dropped and created
again, and storage keys and preferences are renamed outright, without
fallbacks. The one exception is importing the React Native app's account:
its credential item and its MMKV `server-config` (below).

**Accounts** (`accounts/`, iOS's AccountController and AccountRegistry):
several Happy (relay) accounts and agent connections, switched from Home's
avatar menu. `AccountStore` keeps the registry (no secrets: id = the
account's anon id, server, added order, cached name and avatar, the open
id). The first account keeps the React Native credential item (`Shared`),
so an upgrade stays signed in; the rest have items of their own (`Own`,
keychain service `account`). The first reconcile that finds the shared
item reads React Native's server with `RnServerConfigImporter` (read-only;
an unreadable file marks the account unconfirmed and no request is sent
with its token). Each account has its own database, `account-<id>.db`;
`HappyStore.use` points the one store at the open account's. Switching
keeps every account signed in (`MultipleAccountsTest`).

Logout (`AppGraph.logout`) signs out the open account only:
the `beforeLogout` hooks first, while signed in (the push unregister); then
its database and credentials; the next account by added order opens. With
the last account also go local settings, the What's New marker, the
new-session draft (stored and in memory, `afterLogoutWipe`), picked-image
copies and the image loader's caches, and the UI language goes back to the
device's (it was the account's setting). The server choice stays
(`LogoutWipeTest`).

**Large sessions** (`perf/LargeDataTest`, `perf/ChatDisplayTimingTest`).
The reducer, ChatFeed and HomeListModel derive off the collecting thread
and stay linear. What still runs in ChatList's composition per snapshot was
measured at 5040 rows (JVM, median after warm-up): `groupChatRowsForDisplay`
1.3–2.6 ms, `chatListItems` 0.5–0.8 ms, `WorkGroupExpansion.observed`
0.2 ms. Below the 8 ms line, so it stays on the main thread; the guard fails
only at 50 ms, a quadratic rather than noise.

**Live updates** (`net/SocketIoClient`, `sync/LiveUpdates`). The
`/v1/updates` socket (apiSocket.ts) with `clientType: user-scoped`, the
token, `happyClient` and `appState` read at every connect; `app-state` is
sent on every connect and on foreground changes. Why our own client instead
of socket.io-client-java: Happy uses five packet types of Engine.IO 4 /
Socket.IO 5 over WebSocket; the library brings a second Engine.IO stack,
org.json and its own threading for that. OkHttp's WebSocket is already here,
and the wire format is tested directly (`SocketIoProtocolTest`). Reconnects
use socket.io-client's backoff (1 s to 5 s, jitter 0.5, forever); a
heartbeat watchdog drops links silent past `pingInterval + pingTimeout`. The
server keeps no recovery state, so every connect runs the delta sync and
catches up the open chats. `connectionStatus` (`ConnectionStatus`:
disconnected, connecting, connected, error) is what Home's header shows
(homeConnectionStatus.ts: shown unless connected).

Handled updates: `new-message` (next seq is appended; a gap fetches
`after_seq`; turn start/end messages set thinking), `new-session` (stored
from the update itself), `update-session` (metadata/agentState with their
versions, three-state `projectId`; control hand-off refetches messages),
`delete-session`, `new-machine` (carries its data key), `update-machine`,
`delete-machine`, `update-account` (profile fields, settings with version;
pending local settings stay on top), `new-project`/`update-project` (the
project catalog refetches, `ProjectServices`), `delete-project` (the catalog
and a resync). Artifacts, friends (`relationship-updated`) and feed updates
are ignored until those features exist; KV updates are ignored because KV is
unused by happy-app (nothing imports apiKv.ts). Not copied on purpose:
`update-session`'s account `seq` (here a session's `seq` is its message
counter, which history sync relies on), and the `session-event` ephemeral
(happy-app's browser-tab unread counter). Anything that cannot be applied alone (unknown session
or machine, a `new-session` body that does not decode) asks for the delta
sync instead of guessing.

**Presence** (`sync/Presence`, `account.presence`). `activity` and
`machine-activity` ephemerals and `usage` live in memory only, never in
SQLite. `sessions` / `machines` (`Map<id, SessionPresence | MachinePresence>`)
change only when something shown changes: online/offline, thinking, or an
offline row's last-seen time; heartbeats publish nothing. Stored rows seed
it and the newer `activeAt` wins; the server is the only authority on being
online. Home and Chat read status from here, not from the `active` columns.

**History** (`sync/MessageSync`, `account.messages`). A session's stored
messages are one contiguous seq run (`messages_oldest_seq..messages_seq`).
`messages(sessionId): Flow<List<MessageRecord>>` opens the chat: it fetches
the newest page (`before_seq`), catches up forward, then prefetches up to
five older pages per session per sign-in. `loadOlder(sessionId)` loads one
page on demand and returns whether the run moved back;
`paging(sessionId)` gives `isLoaded`, `hasMoreOlder`, `isLoadingOlder`. A
backward page that does not move the cursor ends history. `preload(sessionId)`
is Home's press-down (`HomeListCallbacks.onPressDown`, sync.ts
`preloadSession`): the newest page only, one session at a time (another
touch drops it), skipped for a chat that is open or already stored, never
retried, and no visit, read or older history. A plan-mode switch in that page
waits for the chat to open (`StoredSource.PRELOAD`/`OPENED`).

**Sending** (`sync/MessageSender`, `account.sender`). `send(sessionId, text,
meta)` builds the user record exactly as sync.ts `sendMessage` does (sentFrom
`android`, delivery meta, `appendSystemPrompt`, the mode fields, displayText;
`meta` is laid over it), seals it with the session key, writes it to the
`outbox` table and returns the localId; it throws `SendException` when
nothing was queued (session not synced, a permission mode the session's CLI
cannot parse). The mode and delivery meta are resolved as messageMeta.ts
does (`MessageMetaResolver`) from the composer mirror, agent defaults and
presence. A per-session loop POSTs everything queued to
`/v3/sessions/:id/messages` with backoff. `send(..., attachments = records)`
queues pre-built plaintext records (attachment `file` events) ahead of the
text, in order, sealed and retried the same way; rows go `QUEUED` → `SENDING` →
`SENT` (stored, waiting for its echo) and are deleted when the echo is
stored. `FAILED` (a 4xx the server will repeat, or still unsent 30 s into
the background) waits for `retry` or `discard`. Rows survive restarts; an
interrupted send is re-queued at start (the server dedupes on localId). The
POST answer never moves the message cursor; it asks for a catch-up. Chat
reads delivery state from `sender.outbox(sessionId)` / `store.outbox`. The
record is checked byte for byte against happy-app's own `sendMessage`
(`tools/testvectors/send.mjs` → `app/src/test/resources/happy-ts-send-vectors.json`).

**Ops** (`account.sessionOps`, `account.machineOps`). ops.ts over
`rpc-call` (params and result sealed with the session's or machine's data
key, 50 s ack timeout) and HTTP. Session: abort, allow/deny with mode,
allowed tools and decision, question answers, kill, archive, delete,
switch, goal action, avatar, bash and files. Happy Agent sessions are asked
only what they advertise (`RigCapabilities.kt`, rig.ts gates). Machine:
spawn (incl. Happy Agent's `happy-agent-spawn`), resume with the data-key
fallback, stop session/daemon, bash, delete, rename, Claude/Codex fork,
duplicate and rewind points, `forkAndSpawn`, side chats. Commands throw
`RpcException`; calls with a result type return the failure in it.
`account.git` is Happy Agent's native Git changes (happyAgentGit.ts).

**Composer** (`sync/SessionComposer`, `account.composer`). Each session's
draft and picks (`ComposerMirror`: storage.ts's mirror fields), stored in
the `composer` table. `setAgentModes(id, mapOf(field to value))` is ops.ts
`sessionSetAgentModes`: applied at once and pushed with `update-metadata`
(kept while in flight, then metadata wins). On a Happy Agent session the
picks and text are one stamped draft written per rigComposer.ts: typing
debounced 250 ms, picks and clears at once, one write in flight, adopt a
remote draft stamped the same or later, restore from disk and flush on
reconnect. `setText`, `clearDraft`, `mirrors` / `mirror(id)`.

### Recreation and process death

The manifest handles orientation, screen size and uiMode, so rotation,
folding and a dark/light switch don't recreate the activity. A font scale
or locale change does, and so does the system after process death.
`StateRestorationTest` covers both: the same graph for a recreation, a new
graph over the same database and keys for process death.

- Kept through both: the open screen (the nav back stack is saved), the
  chat's composer draft (the session composer's mirror is in the
  database), the chat list's scroll position, a compose chat's text (the
  new-session draft is stored) and the session it started
  (`rememberSaveable`), and an open composer or picker.
- Kept through a recreation only: Restore's QR request (a ViewModel), or
  its failure with Retry; a recreation never starts a new request.
- Lost, as in happy-app: pending chats (memory only), open alerts and
  confirmations, an in-flight Resume or Stop spinner, Restore's QR request
  after process death.

## Settings

`AppGraph.settings` (`SettingsRepository`) is the account's settings as
happy-app's `storage.settings` holds them: the stored server copy with
pending changes on top, parsed by `Settings.parse` (settingsParse: every
field of `SettingsSchema` with its default, unknown keys kept in `unknown`;
one field of the wrong type resets all known fields, as zod's `safeParse`
does). Read `settings.settings` (a `StateFlow<Settings>`); change with
`settings.change { it.copy(field = value) }`, which records the changed
top-level keys as pending and asks for a sync. Device-only preferences
(localSettings.ts) are `AppGraph.localSettings.values`, stored as one JSON
document in SharedPreferences.

What's New reads `res/raw/changelog.json`, a byte-for-byte copy of
happy-app's `sources/changelog/changelog.json`, with its images in
`res/drawable-nodpi/changelog_*`. When happy-app's changes, copy it over
(`ChangelogTest` fails until you do); a new image also needs an entry in
`Changelog.images`. `AppGraph.changelog` is the read marker Home's update
banner needs.

### Theme and what the platform draws

The theme setting (`localSettings.themePreference`) is the platform's
night mode too (`ui/theme/AppNightMode.kt`), so nothing platform-drawn
shows the system's theme under the app's (it used to flash white under a
dark app on a light phone):

- On API 31+, `UiModeManager.setApplicationNightMode`, which the system
  keeps for the package: the next start's splash and window are in the
  app's theme before any of our code runs. MainActivity handles uiMode, so
  a change repaints in place.
- MainActivity paints its window in the theme (`paintWindow`), before
  HappyApp's first frame and on every change.
- Every WebView is a `themedWebView`: the app's night mode for
  `prefers-color-scheme`, and the theme's colour until the page draws. The
  browser's WebView is see-through instead (WebView keeps the first
  background it is given) over the theme's colour, which turns white under
  a page that paints no background and asks for no dark one (`BARE_PAGE`).

A new WebView or window goes through these too. `AppNightModeTest` covers
dark on a light phone and light on a dark one. `tools/flashscan` records a
device and reports its brightest frames (`journey.sh`: a cold start and a
chat).

## Event sync and its proofs

An agent connection's sync follows happy-agent's API.md (events, bootstrap) and is modelled in
Lean in `proofs/` (see its README for the theorems). Change the model with the code.

- **Messages** (`conversation/MessageStream.kt`): happy-agent-client's `reduceMessageStream`
  and `messageStreamRereadDue`, ported exactly. Deltas are accepted by `seq` (`firstSeq..seq`),
  never by text: a hole keeps the copy, holds the delta and waits for a whole copy
  (`message.partial`, `message.updated`); `message.deleted` holds until the message's own
  `message.created`; a finished run's messages take nothing more. `Conversation` keeps one stream
  per message beside the copy shown, takes history as whole copies without `seq` (a finished
  run's settled), and reads history whole when a dirty copy is due: at once where health lacks
  `capabilities.messagePartials` (Happy Cloud sends partials without saying so), else after 7 s
  or when its run ends first.
- **Cursors** (`AgentCatalog.withHello`, `withBootstrap`, `apply`): ordered only within one
  unbroken stream. A fresh stream or a gap takes the hello's cursor, then the snapshot's, even
  when lower (after the cluster's cutover a quiet tenant's head is `00000000-0000-7000-8000-…`);
  an empty snapshot cursor keeps the stream's; within the stream events only move it forward.
  The Feed's unread cursor forgets itself on such a hello too.
- **Archiving** (API.md, "Archiving"): a task archives in two phases, its agent's cleanup run
  first. Meanwhile the task is `status: "archiving"` and its agent (or a subtask being archived)
  has `archivingAt`. Both read as archived (`JsonObject.isArchived()`, `WireAgent.archived`,
  `WireTask.archived`, `AgentInfo.archived`). They leave every list, the subtask tree, search and
  references at once, and stay out while the cleanup runs. An archive settles on the answer,
  whether it says `archiving` or `archived` (`ArchivingTest`).
- **A snapshot read mid-stream** (`withBootstrap(bootstrap, since)`) replays the events applied
  while it was read whose cursor is past its own, so it never undoes a newer change.
- `lake exe vectors` (in `proofs/`) writes `app/src/test/resources/sync/*.json`;
  `MessageStreamVectorsTest` and `CatalogCursorTest` replay them against the code, and
  `proofs/reference/replay.ts` against happy-agent-client itself.

## Build and test

- Use loopback TCP with OS-assigned ports for local test servers and clients,
  including helpers. Bind port 0 and pass the bound port to the client. Never
  use Unix-domain sockets or probe a free port and close it before binding.
- Keep scratch out of `/tmp`, which is often memory-backed. Use a fresh
  directory on workspace disk under ignored `.context/` or `build/` for each
  run. Pass `TMPDIR`, `TEMP` and `TMP` to children and clean up on exit.
  Gradle routes each test JVM's `java.io.tmpdir` and environment there. On a
  device use the isolated test app's own storage and clean it up.

Run agent Android builds, unit tests and device checks on Kirill's Mac Mini
over SSH, syncing the sources first. The commands below run there; CI keeps
its configured Linux runner.

```
cd packages/happy-android
./gradlew assembleDebug            # app/build/outputs/apk/debug/app-debug.apk
./gradlew testDebugUnitTest        # app unit + Robolectric layout tests
./gradlew :crypto:test             # crypto, incl. vectors from happy-app's TS
./gradlew :analytics:testDebugUnitTest  # analytics, incl. the shared catalog's contract
```

Build types map to happy-app's variants and application ids: `debug` →
`com.slopus.happy.dev`, `preview` → `com.slopus.happy.preview`, `release` →
`com.ex3ndr.happy`. One more never ships: `bench` → `com.slopus.happy.bench`,
the release code debug-signed beside the others, with a fixture account
(`src/bench`). Cold start is measured on it (research/cold-start.md).

**Cold start.** The system doesn't compile a debuggable app on install, so
after `adb install` of the dev build run
`adb shell cmd package compile -m verify -f com.slopus.happy.dev` (cold
start 516 → 302 ms on the Fold). A new content provider or androidx.startup
initializer runs before the first frame and fails `ColdStartTest` until it
is listed there; prefer starting it where it is first needed (Firebase's
provider and ProfileInstaller's initializer are removed for that). Work
nothing on the first screen shows waits for `LocalAfterStart` (push
registration, notification channels), and glass blurs
from the window's second frame (`FirstFrame`). Keep
`HappyApplication.onCreate` to the debug StrictMode and `StartupLink`'s start. The Baseline and
startup profiles (`app/src/main/generated/baselineProfiles`) come from
`benchmark/`'s generator; regenerate them after large UI changes, with only
the target device's serial:

```
ANDROID_SERIAL=<device> ./gradlew :app:generateBaselineProfile
ANDROID_SERIAL=<device> ./gradlew :benchmark:connectedBenchmarkBenchAndroidTest   # StartupBenchmark
```

### Versions and signing

- `versionName` is CalVer `YYYY.M.C`: the UTC year, the month without a
  leading zero, and a counter that starts at 1 each month (`2026.11.1`).
  Every variant carries the same one, and every build of it differs only
  by its versionCode. The checked-in default (`defaultVersionName` in
  `app/build.gradle.kts`) is the upcoming release. `C` moves only when a
  version is released publicly on Google Play or the App Store. Uploads to a
  test track, production builds included, don't move it. The next version
  is the highest `C` released on either platform this UTC month, plus one, else 1,
  and a month without a release restamps it to the new month.
- The build released publicly is tagged
  `native-android-<versionName>-build<versionCode>` when its rollout
  starts, never at upload. Tags of other
  schemes (`2.0.0`) don't count. Uploads get no tag; their upload record
  goes in the release report.
- `node scripts/native-version.cjs next android` prints the upcoming
  version from the tags; `check android` fails unless the default is it;
  `set android` writes it. Before any store build run `check android`, and
  if it fails, run `set android` and `set ios` and land both on `main` together.
- `HAPPY_VERSION_NAME` or `-Phappy.versionName` overrides the default. A
  signed release or preview build whose versionName isn't CalVer fails in
  `pre<Variant>Build`.
- `versionCode` is EAS's remote, auto-incremented build number
  (`eas.json` `appVersionSource: remote`). There is no counter in the repo:
  a store build passes the next number as `HAPPY_VERSION_CODE` or
  `-Phappy.versionCode`, above the last RN upload. Local builds get 1.
- Signing comes from the environment (`HAPPY_RELEASE_KEYSTORE`,
  `_KEYSTORE_PASSWORD`, `_KEY_ALIAS`, `_KEY_PASSWORD`, and the same with
  `HAPPY_PREVIEW_`) or a gitignored `keystore.properties`
  (`keystore.properties.example` lists the keys). Without them `release`
  builds unsigned and `preview` debug-signed, so `assembleRelease` works
  anywhere, CI included.
- Store builds: `/usr/bin/python3 -B scripts/mobile-release/mobile_release.py
  android --version-code N` from the repository root on a Happy Mac, with
  **Android signing (Play upload key)** and **Mobile build config (shared)**
  attached; N is Play's highest versionCode + 1. It maps those secrets to the
  variables below, decodes the keystore into a private folder deleted after
  Gradle, builds `:app:bundleRelease` with JDK 21 and the SDK that has the
  pinned NDK (`~/android-sdk` on the Macs), verifies the signer (`CN=Happy
  Android Upload, O=Happy, C=US`), versionCode and versionName, and prints
  `manifest.json` (see root `AGENTS.md`, "Building mobile releases").
- Every `release` and `preview` build, signed or not, needs the voice agent:
  `HAPPY_CALL_AGENT_V3_ID` (or `-Phappy.callAgentV3Id`, or `happy.callAgentV3Id`
  in `local.properties`), an ElevenLabs `agent_…` ID. Without it the build
  fails in `pre<Variant>Build` rather than ship a voice button that only says
  voice isn't set up. v2's old `HAPPY_CALL_AGENT_ID` is ignored. A build that
  ships nowhere (CI, a local `assembleRelease` to check R8) sets
  `HAPPY_RELEASE_WITHOUT_CALL_AGENT=1` instead. Debug, bench and tests never
  need it.
- PostHog's public project key comes from `EXPO_PUBLIC_POSTHOG_API_KEY` or
  `-Phappy.postHogKey`, as happy-app's and Happy Desktop's do; nothing is
  checked in. A build without it reads every feature flag as off and sends
  no events. Flags (`config/FeatureFlags.kt`): asked by the `:analytics`
  module alone, `POST /flags/?v=2` with the install id as the distinct id,
  each foreground, only from a build that sends analytics to PostHog and
  only while analytics may go; the answer is held in memory, and a failed
  ask keeps the last one. Events: see "Analytics".
- A signed release or preview build without an explicit versionCode fails in
  `pre<Variant>Build`, before R8, rather than at the Play console.
- Shipping goes through the `release` skill like every other release.
- Release and preview bundles request native debug symbols at `FULL`; inspect
  their `BUNDLE-METADATA` before upload and follow the release skill's "Debug symbols" rules.
- There is no Android CI: run `assembleDebug assembleRelease
  testDebugUnitTest :crypto:test` locally, in one invocation (`:app:bundleRelease`
  too for a store build: it shares R8 with `assembleRelease`). Without signing secrets or a voice
  agent, set `HAPPY_RELEASE_WITHOUT_CALL_AGENT=1`.

The JDK toolchain (21) is provisioned by the foojay resolver if the machine
only has a JRE. In the agent sandbox Gradle needs network and local sockets:
run it with full access and keep caches in the workspace, e.g.
`GRADLE_USER_HOME=$PWD/../../.context/gradle-home ./gradlew …`.

Builds and unit tests also run on x86_64 Linux (core; not happy-arm, which
Robolectric doesn't run on). It needs JDK 21, an SDK with platform 37 and
build-tools 36, the NDK from `libs.versions.toml`, and rustup's three Android
targets with `cargo-ndk` for the calls core and the widget core. Device checks stay on a phone or
the Macs. `tools/warm/build.sh` resets a clone of `main` under
`~/.cache/happy-android` to `origin/main` and runs the release flow's builds
and tests in one Gradle invocation on a warm `GRADLE_USER_HOME` there
(`gradle-home`, with the machine's own `gradle.properties`); its header says
how to schedule it. Build any other checkout with
`GRADLE_USER_HOME=$HOME/.cache/happy-android/gradle-home` to share its
dependencies and build cache. `buildCallsCore` and `buildWidgetCore` go through the build
cache, so a checkout of a commit already built skips the Rust. Unit tests run in
`happy.testForks` JVMs (default a quarter of the cores, at most four; a build
box sets more). `HAPPY_GRADLE_CACHE_URL` adds a shared HTTP build cache
(`settings.gradle.kts`), written to only with `HAPPY_GRADLE_CACHE_PUSH=1`.

Crypto vectors (`crypto/src/test/resources/happy-ts-vectors.json`) and send
vectors (`app/src/test/resources/happy-ts-send-vectors.json`) are preserved
compatibility baselines captured from the former client. Their React Native
generators are retired. Historical source inputs remain in Git; protocol
changes must explicitly update these baselines against current producers.

## Analytics

The `:analytics` module (`analytics/`) sends the events
`docs/analytics-catalog.json` lists for Android (the contract shared with
Happy Desktop and happy-ios; never edit the copy, ask for a change to the
shared one). It knows none of the app's types: the app calls the
`Analytics` facade (`start` once in `AppGraph`, then `record`, `errorShown`,
`failureShown`) with the typed events, and maps its own reasons to the
catalog's sets in `app/…/analytics/` (`AnalyticsReasons`, `ChatAddress`,
`AnalyticsAccounts`, `OnboardingWalks`, `OnboardingSteps`, `ScreenViews`,
`accountsOptedOut`). Deleting the module, that folder and the call sites
removes analytics; `docs/product-analytics.md` lists every line.

No PostHog SDK: it would add the device's name, screen and time zone.
`AnalyticsEvent` is the typed catalog (closed enums only; no text, id, name,
path or message has a field; a model goes as its `ModelFamily`, never its
id), `AnalyticsSchema` the send boundary's allowlist, which drops unknown
events and properties and any event holding a value outside its set;
`AnalyticsCatalogTest` holds both, and the family rule, to the JSON.
Versions are numbers only (`AnalyticsSchema.version` cuts a `-`/`+`
suffix). `AnalyticsClient` adds the common properties and PostHog's own
(`distinct_id`, a random install id, never an account's; `$insert_id`;
`$lib`; `$process_person_profile: false`; `$ip: null`;
`$geoip_disable: true`), keeps events in memory (500, 7 days) and posts
`/batch/` (`PostHog`, timestamps in whole seconds, no redirect followed,
an https host or a loopback one only) every 30 s in the foreground and as
the app goes behind. A failed batch goes again with the same `$insert_id`;
what a process held when it died is lost.

Every event names its account (catalog v7): `happy_identity`,
`account_kind`, `connection_hash`, `member_role`, made by
`AnalyticsIdentity` from an `AnalyticsAccount` with the catalog's `H()`
(SHA-256 hex, first 32; `AnalyticsCatalogTest` checks the test vectors
and `identity.attribution_fixture`).
The account is the action's own (`Analytics.record(event, account)`),
else the one on screen as it is recorded (`AppGraph.analyticsAgent`),
else none. `AnalyticsAccounts` names them: a Happy Cloud server by its
health `instanceId` and the person's `userId` there (never `CloudServer.id`,
`CloudMe.id` or a local connection id), its role from `/v0/permissions`;
any other server is `team_server` with nothing of it; a paired computer by
its Happy Agent's `instanceId`; a Happy relay account by its `anonId` (its
registry entry's id). An id not in its catalog form is unknown, and the
install id stands in; a role goes only with a server. Flows that make an
account follow the catalog's `identity.flow_accounts`.

Nothing on the phone but the install id (and the switch) in `analytics`
prefs: the queue, `error_shown`'s throttle and the failure cards seen live
in memory. `Retired` deletes what earlier builds kept
(`noBackupFilesDir/analytics`, the day counts), and `AppGraph` the old
per-account `feature-flags` prefs. `app_crashed` reads only the reason,
importance, status (a native crash's signal) and the crashed version of the
system's last `ApplicationExitInfo`;
a process leaves its version with the system
(`setProcessStateSummary`) only while analytics is on, so a run with
analytics off is never reported, and the trace is never read. A JVM
crash's class names and frames (`CrashSignature`, catalog v6) come from the
module's own uncaught-exception handler, chained ahead of the platform's: it
writes them to `noBackupFilesDir/crash_signature` only while analytics is
on, the next start reads and deletes the file, and they go only with that
same process's crash. Frames start at the first outside the platform and
the libraries; in a store build they are R8's names and lines, retraced
with the build's mapping. Turning analytics off deletes the file.

Fewer events and more privacy: an event is only what no other event
answers. Nothing is counted on the phone (no aggregates: no count of
accounts, servers or anything else rides on an event), and no view,
navigation, picker change, stop, approval or todo is sent but the catalog's
`screen_viewed`: the fixed list of pages, once as each arrives
(`ScreenViewsEffect`, a back stack entry once; the invites sheet once as
it shows, the account menu each time it opens), never on a re-render, a
rotation or a return, and the same screen again within 5 s is dropped
(`ScreenRepeats`; never the account menu); and `onboarding_step_viewed`
for the getting-in steps, once per arrival (`OnboardingStepShown` on each
step's page, keyed by its entry and step, and the same listener's top
page: `OnboardingSteps`; the scanner and link prompt from Start, Add and
Pair my computer are `pair` as they open). Only the assigned welcome on
first launch or Add carries `welcome_variant`, once per arrival, always on
`welcome`, and only for an install in the experiment. A link over it before
it was seen, a saved account in its place, and every other step omit it. Model and effort ride on
`message_sent`. Each event goes once its step worked (or failed, for the
`*_failed`/`_error` ones). The "fires" rules are `AnalyticsRules.kt`:
`error_shown`'s throttle, `chat_failure_shown`'s fresh-and-unseen check,
`agent_connection_lost`'s incidents, `app_opened`'s cold and warm opens.
`message_sent` goes as the person sends (queued only, too), with the mode
then, and never again on a retry; a create that fails is only its
`task_created`/`bot_created`, not also the send's `error_shown`. A failure
card's `chat_failure_shown` and a failed Happy CLI send's `error_shown`
(`Analytics.errorSeen`, with the `SendFailure` its row carries, once per
row and opt-in) go once the card or row is seen (`Modifier.onSeen`: half on screen, the page
resumed, no overlay up, as a `PageDialog` leaves the page resumed). A call
is reported only if analytics was on from its start to its end
(`Analytics.span`). What the app keeps for analytics alone (onboarding
walks, screen arrivals) is kept only while analytics is on, under its
generation (`Analytics.generation`), and dropped as it goes off
(`Analytics.whenOff`); an action's account is read as it begins.

Only release and preview builds with a key send, never debug, bench, a test
harness, an instrumented run or Robolectric (`AnalyticsTarget`). Consent is
this phone's switch (Settings › Privacy › Analytics, `AnalyticsSwitch`; a
stored value that can't be read is off) and every Happy account signed in
here allowing it (the Account screen's switch, the account's on every
device; `accountsOptedOut`: the open account's setting as it is
now, the others from their own databases; settings that can't be read, or
an `analyticsOptOut` that isn't a boolean, are opted out, a missing one is
not). Nothing is recorded until both are read. Analytics is on in one
generation at a time: either switch turned off calls `Analytics.revoke()`
at once, outside every flow, which ends the generation, cancels the
requests on their way, and deletes the queue, the throttle, the cards seen,
the crash mark, the flags and the install id on the client's lane without
waiting for them. Every record, error, exposure, incident, open, flag
answer and send checks the generation it was made in, and consent as it
is then. It stays off until the setting reads as off or is turned back on
(`Analytics.allow()`); on again starts a new install id. While the old
install id can't be deleted, analytics stays off and `allow()` refuses
either switch going back on, which then isn't written down, so a restart
can't bring that id back. PostHog's `/flags` is asked only by the module, with the install id,
under the same consent; `FeatureFlags` holds the answer in memory for the
migration card, and `WelcomeAssignment` keeps what a new install's first
launch was told, for good. If either switch can't be written down, its screen says
so. Each account's switch on the Account screen toggles from its switch
only, not its title, like the app's other switch rows.

To see the payloads, a debug build sends to a local endpoint only:
`adb reverse tcp:8787 tcp:8787` to a listener, then
`adb shell setprop debug.happy.analytics_host http://127.0.0.1:8787` and a
cold start.

## Full-screen steps

Before changing a full-screen step (`StartFrame`, `InstallDesktopScreen`,
`CloudFrame` and every Happy Cloud and onboarding step drawn with it), read
[docs/full-screen-steps.md](../../docs/full-screen-steps.md): the four
templates, anchor lines, spacing, keyboard, chrome and button rules, shared
with iOS and desktop. iOS's mapping and known gaps are in
`packages/happy-ios/docs/FULL-SCREEN-STEPS.md`. On Android every number of
those rules is in `CloudSpec` (`CloudScreens.kt`), and a step names its
template and nothing else: `CloudFrame(template = StepTemplate.Form | Letter |
List | Status)`, or `HeroStep`/`HeroColumn` for a Hero. Never add a layout flag
for one screen, a second pill, field or bar control, or a size of a step's own.
What typing can fix is said in the form's `StatusLine`; an action that failed
is a toast (`CloudNotice`). `OnboardingAlignShots` (`HAPPY_SHOTS_DIR`) draws
every step and the chat with their bounds, at two sizes, both themes and large
text. Attach screenshots of the step and its
neighbours, keyboard down and up, on a large and a small phone.

## Onboarding and connect

Entry points other screens call (all in `ui/onboarding` and `ui/connect`):

- **Home, no computer linked** (`resolveHomeEmptyState` = link):
  `OnboardingLinkComputer(graph, onSettings = { nav.navigate(OnboardingSettingsRoute) })`.
  **Every computer offline**: `LinkComputerChecklist(graph, computers = choices.map { it.name },
  onTroubleshoot = { nav.navigate(TroubleshootRoute) }, onShowArchived = …)`.
- **Troubleshoot's machine rows**: `onboardingRoutes(graph, nav, onOpenMachine = { id -> … })`
  in HappyApp; pass the machine screen's navigation.
- **Settings › "Scan QR code to authenticate" / "Enter URL manually"**
  (wired in `settingsRoutes`): `val connect = rememberTerminalConnect(graph)`;
  the scan row calls `connect.scan()` and shows `loading = connect.isLoading`;
  the URL row shows `EnterTerminalUrlPrompt(connect, onDismiss = …)` while open.
- **Settings › Account › Link New Device**: `val link = rememberAccountLink(graph)`;
  the row calls `link.scan()`, subtitle `common_scanning` and disabled while
  `link.isLoading`. Both flows show their own alerts while composed.
- **Deep links**: MainActivity offers every launching and new intent to
  `DeepLinks.offer(intent)`; `DeepLinkEffect(nav, signedIn, onOpenSession)`
  in HappyApp opens them once signed in. `onOpenSession` is the chat's.

### Migration card

The Happy CLI home leads with `ui/migration`'s card (iOS ea1a0902f) only
while PostHog's `direct-connection-migration-note` is on for the account
(`AppGraph.migrationNote`), no agent connection is paired, and its × wasn't
pressed. Its screen's Scan QR code is `rememberMigrationScan`, not Add: a
direct code pairs, and a Happy server code first says it isn't direct, then
Link anyway approves it for the open account as Settings' scan does, never
creating an account.

### QR codes

Deliberately not happy-app's (expo-camera's `launchScanner`, which is
Google Code Scanner on Android): we scan in our own screen, so it works
without Play services. Everything goes through the `QrScanner` interface
(one call, decoded text out; `LocalQrScanner`, `rememberQrScanner()`), so
the flows are tested with a fake.

- `CameraQrScanner` starts `QrScannerActivity` for a result
  (`QrScannerActivity.Contract`). A phone without a camera returns
  `Failed` at once, and the flows ask for the link instead.
- The activity asks for CAMERA when it opens (the manifest declares it,
  and `android.hardware.camera` as not required). Refused, the screen says
  so (`modals_camera_permissions_required_to_scan_qr`) with Open Settings;
  returning with it granted starts the camera.
- CameraX (`camera-camera2`, `camera-lifecycle`, `camera-compose`'s
  `CameraXViewfinder`): a preview plus an `ImageAnalysis` (~720p, latest
  frame only) whose `QrAnalyzer` feeds the Y plane to ZXing (`QrDecoder`,
  QR only, inverted codes too). The first decoded text finishes the
  activity, with a confirm haptic.
- `QrScannerScreen`, always dark: Steve's exception to rule 5, no header;
  the camera fills the window under transparent system bars, a floating ✕
  top right (= back), a scrim with a centred square viewfinder, a hint
  under it, and a torch toggle when the camera has a flash. Close and
  system back return `Cancelled`. Add's scan (`ScanRequest`) also has a ⋮
  top left with Enter link manually and Get help. The scanner inside server
  setup also offers Restore Happy CLI account and Happy CLI server. A pick
  other than Get help returns `ScanResult.Chose`.
- As iOS's ff88dfcd6: the preview and analysis follow the display's
  rotation (a display listener, since the activity handles rotation and a
  180° turn reports no configuration change), and a camera whose nearest
  focus is farther than a 30 mm code filling the viewfinder is zoomed
  until it is in focus, at most 3x (`ScanFocus`, Camera2's minimum focus
  distance and field of view).
- `QrDecoderTest` decodes ZXing-encoded luminance frames; `QrScannerTest`
  covers the result contract, the refused permission and the layout.

The restore screen draws its code with ZXing's encoder (`zxing-core`, no
Android or camera parts), in QRCode.tsx's rounded style; `QrCodeTest`
decodes the drawn pixels back to the link.

### Desktop QR links

The production `link.happy.page` App Link, scanner and paste all accept
`https://link.happy.page/#1/direct?<bundle>` through the same verifier as
`happy://direct?`, and `#1/phone?<code>`: a computer signed in to Happy
Cloud and set up, signing this phone in to the same account and server
(`PhoneCode`, exactly 43 characters of canonical base64url; hc-accounts
`PHONE_PAIRING.md`), and `#1/sign-in?<publicKey>`: a computer asking this
phone to sign it in (`ComputerCode`, below). The old `#1/signin?` code is
refused (`ScanProblem.Retired`, "This code is from an older version of
Happy…"; as a system link it opens nothing).

**Signing a computer in** (`connection/ComputerSignIn.kt`,
`ui/connection/ComputerSignIn.kt`; the contract is shared with iOS,
desktop, the relay and hc-accounts `DEVICE_GRANTS.md`): the code is the
computer's Ed25519 key, exactly 43 characters of canonical base64url (32
bytes). `ComputerSignInRequest` makes a claim secret in memory, claims at
the accounts service (`/v2/auth/sign-in-request/claim` with its hex
SHA-256), and checks the answer before showing anything: the same key, an
id that is the key's SHA-256, the signature over
`happy-sign-in-request:v1\n` and the document (BouncyCastle Ed25519 through
`Sodium`), a version 1 document. Anything else cancels. The screen (the
pairing's `HeroStep` frame) shows the computer's name, platform, the four
emoji (SHA-256 of the emoji context, the key and the document, each of the
first four bytes mod 64 into `SIGN_IN_EMOJI`) and the server it joins, with
They don't match (cancel) and They match side by side, the pairing's own
`NeutralPair`. They match asks the API's
`/v1/device-grants` with the server's access token (refreshed once on a
401), posts the sealed result to the relay and shows "Finish on your
computer". The server is onboarding's; for a code scanned anywhere else, the
one whose onboarding chat is open, else the open Happy Cloud server. Where
that is known to be unsure (`computerServerId`: several chats open, or one
whose server isn't signed in to here) nothing is assumed and They match waits
for a pick. The screen's server line lists the servers whenever there are several,
by saved sign-in; ones that would read the same add their server's address, or on
one server the member's name kept with its people (`signInNames`). Accounts that
still read the same (`signInOffers`): only the open one is offered, marked; none
open, none is, and the person opens theirs and scans again. With no server,
it says so without claiming. Every refusal is said
(`ComputerIssue`); 429 and 503 are asked again after `Retry-After` three
times. Only the build's hosts are asked; nothing is logged or sent to
analytics. `ComputerSignInTest` and `ComputerFlowTest` hold it.

`PhoneSignInRequest` holds the code and a fresh random secret in memory on
an empty route (`PhoneSignInRoute`), never saved or printed. It asks only
the build's Happy Cloud API (`PhoneSignInApi`, POSTs, redirects off):
`claim` with the secret's SHA-256 hex, then `redeem` with the secret every
2 s until the code's `expiresAt`; a network blip is asked again, a 400 is
the invalid code, 404/409/410 "This code has expired or was already used",
403 that the computer's sign-in has ended (final). Cancel, Back and the
page going unredeemed `cancel` it, best effort. The screen
(`PhoneSignInScreen`, one `CloudFrame`, pinned and raised) is the TV,
"Confirm on your computer", "Check that your computer shows the same four
emoji.", the server's four emoji as given (not the pairing table), and
Cancel alone: no Approve, no Done. The computer confirms; redeem's token
set becomes the phone's connection to `<serverName>.BASE` (audience
checked, refreshed at the API's `/token`, `GET /v0/server/access` Active
and `/v0/authentication`'s member, `keepPhoneGrant`) and opens by itself
(`AppGraph.openSignedIn`), with no sign-in, profile or Done. The same
member's connection already here, signed in, opens as it is and the new
grant is revoked; nothing of another member's is touched. `PhoneFlowTest`
runs it cold and warm, from the first screen's scanner, Cancel, an expired
code, a server already here and the AI handoff; `PhoneLinksTest` and
`ScannerPathsTest` read it through every scanner and paste.

A pairing or sign-in link the system replays from Recents
(`FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY`) is not offered again.

Enter link manually takes a pasted pairing or sign-in link as
`PromptInputType.SecretLink`: shown as pasted, since a person must see what
they pasted, on the password keyboard, and never in saved state
(`PromptSecretLinkTest`). `SecureText` stays dots.

### Deep links

`happy://` links route as expo-router routes them for happy-app (the host
is the first path segment; Happy Agent's own hosts and instance-locked links
are not app paths, see "Team servers behind SSO"), and so do `https://app.happy.engineering/<path>`
links. Every app path maps to its Compose route (`parseDeepLink` in
`ui/connect/DeepLinks.kt`): `terminal?<key>` opens the confirm screen,
`/terminal/connect` explains that the web link needs a browser,
`/session/<id>` goes to `onOpenSession`, and `/session/<id>/info|changes|
file?path=<btoa>|message/<mid>`, `/machine/<id>`, `/new`, `/settings/*`,
`/server`, `/restore[/manual]`, `/troubleshoot`, `/changelog` and
`/onboarding/settings` open their screens. Paths with no Android screen
(excluded features, `session/recent`, the files browser) open Home. The
release build adds app.config.js's production intent filter for
`https://app.happy.engineering` (`src/release/AndroidManifest.xml`), with
`autoVerify`. The site's `assetlinks.json` (happy-app's
`public/.well-known/assetlinks.json`) already lists `com.ex3ndr.happy` with
one fingerprint, presumably Play's app-signing key that the React Native app
verifies with, so a Play-distributed build should verify as it does; a build
signed with only the upload key won't. A Happy Cloud invite is no app path:
`https://join.happy.engineering/#<token>` and
`https://<HAPPY_CLOUD_WEB>/join#<token>`, which every build's main manifest
claims, and `happy://cloud/join#<token>` open its invite screen, signed in
or out (`CloudInviteLink.of`; see "Happy Cloud, the one exception"), and
`happy://cloud/servers` opens Happy Cloud's servers the same way. Signed out, only the screens that need
no account (server, restore, troubleshoot, changelog, onboarding settings)
open; other links are dropped rather than pushed onto empty signed-in screens.
A terminal link is never dropped: with an agent connection open, or none,
the Happy CLI account it goes to opens first (`AccountRegistry.forTerminal`:
the one open last, kept as `lastHappyId`, else the newest added) and its
stack shows the confirm screen; with no Happy CLI account on the phone the
confirm screen says a new one is made, and Accept makes it, as Add does.
The confirm screen names the account ("Account" in Connection Details).
A malformed terminal public key opens the invalid-link message and cannot
trigger an account switch or offer approval.

### Team servers behind SSO (edge SSO)

A Happy Agent server behind an HTTPS load balancer that enforces SSO is an
`AgentConnection` with `server` (its origin) and `AgentConnectionCredentials.oauth`
instead of a device token. The contract is shared with iOS and desktop; don't
change its wire behaviour on Android alone.

- **Adding one: by QR code only** (§8, Steve's decision; `connection/ServerInvite.kt`).
  A phone never takes a typed or pasted server address: there is no address
  field or menu item. Desktop shows `happy://<instanceId>/server?url=<percent-encoded
  base URL>`, no secret in it; any of the app's scanners reads it
  (`HappyCode.Server`, by shape, so a malformed one is refused as one).
  `ServerInvite.parse` takes the grammar exactly (normalized `https:` base URL,
  nothing else in the link, at most 4,096 characters) and repairs nothing.
  Pasted into "Enter link manually", from the OS, or in a conversation it does
  nothing (it isn't a `HappyUrls` link). A connection already on that
  `instanceId` just opens; otherwise a base URL under a path prefix stops with
  "…can't connect to yet" (the transport is origin-only), and an origin starts
  the sign-in below. After the token exchange, health's `instanceId` must equal
  the code's (`ServerSignInFlow.verify`; a new member's health behind the
  profile gate is checked after the name); a mismatch, or none, drops the
  credential and reads "This code doesn't match the server it points to."
- **Happy Cloud, the one exception** (accounts split, contract v1;
  `connection/HappyCloud.kt`, `connection/CloudAccount.kt`,
  `cloudflow/CloudFlow.kt`, `ui/connection/CloudConnect.kt`,
  `CloudScreens.kt`): the accounts service
  is its own origin, `BuildConfig.HAPPY_CLOUD_ACCOUNTS`
  (`https://auth.happy.engineering`; `HAPPY_CLOUD_ACCOUNTS` or
  `-Phappy.cloudAccounts` points a build elsewhere), and only signs the
  person in, for a five-minute identity token. Everything else is the
  cluster's API, `BuildConfig.HAPPY_CLOUD_API` (`https://api.BASE`;
  `HAPPY_CLOUD_API` or `-Phappy.cloudApi`): the account's session, its
  servers, invites, server tokens and every Happy Cloud refresh and revoke.
  Servers live under
  one domain, `BuildConfig.HAPPY_CLOUD_BASE` (`happy-clusters.com`; `HAPPY_CLOUD_BASE` or
  `-Phappy.cloudBase`): the server named `acme` is `https://acme.BASE`.
  Every build has it and always offers its ways in (the first screen's
  or the computer screen's, and so Add's; Steve and Kirill): no build default, PostHog
  flag, first-screen taps or Settings switch hides it, and the prefs older
  builds kept that in (`happy-cloud`) are deleted at start. Invite links
  are claimed by every build (their filter is on `MainActivity` in the main
  manifest; no alias, and nothing enables or disables a component, whose
  state would outlive an update), and one opens on its invite
  (`DeepLinkEffect`'s `cloudInvites` is whether the build has Happy
  Cloud).
  Its sign-in (`CloudRoute`, `CloudWelcome`) is a full-screen page (no
  dialog): the Happy Cloud slide, still, with no dots and no second slide,
  under a clear bar with back and a ⋮ holding Get help alone
  (`StartMore`), then `login-first`'s four buttons (`LoginActions`) in
  Android's order, Google first (iOS keeps Apple first; Steve kept it):
  Continue with Google, Sign in with Apple, Sign in with GitHub, Continue
  with email (`CloudProviderButtons`; placed as iOS 1229277c1's
  CloudWelcomeLayout). They are the first screen's button group, the same
  on `login-first`'s first screen: 50 tall pills, 12 apart, 17/22, one
  width (280, or what the widest label needs), the last 24 above the
  bottom inset. The art and title are where every first screen has them
  (`HeroLead`). No last sign-in row (no Forget), only "Last used" on its
  pill. None is filled (Kirill: no way in is put over the others, Apple's
  included): all four are a second action's see-through surface with no
  line, dimmed when pressed. Each has
  a 20 mark 12 before its words (GitHub's and an envelope in the ink,
  Google's G in its own four colours, never recoloured), laid from the
  start so the marks make one column and the words start at one x, the
  widest line centred. Apple's logo is Apple's own file
  (`cloud_mark_apple.xml`: the left-aligned Small logo from Apple Design
  Resources' Logo-Sign-in-with-Apple.dmg, its path unaltered, drawn as
  tall as the button in the button's ink, which is Apple's White or Black
  file). Never
  redraw it. From the press until the attempt ends the one pressed spins
  in its mark's 20, in its ink, its words still, and all four, email's
  included, are disabled: through the browser (`InBrowser`), Google's
  sheet and finishing (`Finishing`). Cancelled or failed, they are back:
  the Auth Tab's cancel, no browser, and a resume still `InBrowser` (a
  closed Custom Tab says nothing; its redirect and the Auth Tab's result
  both come before the resume) give it up (`CloudAccount.browserGivenUp`,
  `CloudBrowserReturn`). A spinner left behind is a bug. Apple and
  GitHub open the **account** sign-in in an Auth Tab (androidx.browser,
  ephemeral; a Custom Tab where there is none): PKCE against the accounts
  origin's `/authorize` and `/token`, `client_id` `happy`, `scope=openid`
  and no `resource` (identity only), nothing discovered, and
  `provider=apple` or `github` (`CloudProvider`), which skips the page's
  chooser. The code comes back as an `id_token` (`ServerAuthClient.identity`)
  whose `aud` must name `happy` (unverified; the cluster verifies it), and
  `POST /v1/session {id_token}` at the API trades it for the account's
  session, its access token's `aud` checked to be the API's; a 401 there
  (`invalid_token`) is a failed sign-in. Apple has no native
  sign-in on Android. Google's is native (`connection/GoogleSignIn.kt`,
  `CloudAccount.signInWithGoogle`): Credential Manager's
  `GetSignInWithGoogleOption` for the accounts service's web client
  (`BuildConfig.GOOGLE_SERVER_CLIENT_ID`, one public ID for every variant;
  `HAPPY_CLOUD_GOOGLE_CLIENT_ID` or `-Phappy.cloudGoogleClientId` points a
  build elsewhere) with a fresh random nonce, then `POST /v2/auth/native`
  `{provider: "google", idToken, nonce}` (the raw nonce) for an identity
  token, then the same session as the browser's; a 401 there is the ID
  token refused, never a pass ending. Closing the sheet says nothing; no
  Google account or Play services on the phone (`NoCredentialException`
  and the like) opens Google's web sign-in (`provider=google`) in the Auth
  Tab instead. Google knows each variant by package and signing SHA-1,
  registered as Android clients in project happy-coder-9fe36: a build
  signed with another key (any machine's own debug keystore) gets no Google
  sign-in from the sheet. "Continue with email" signs in with no browser (WorkOS Magic Auth behind the accounts service):
  the address (`CloudEmailRoute`, `POST /v2/auth/email/start`), then the
  6-digit code mailed to it (`CloudEmailCodeRoute`, `POST
  /v2/auth/email/verify`, checked as its sixth digit comes; the field
  carries the one-time-code autofill hint), for the same session as the
  password sign-in below (`CloudAccount.startEmail`/`verifyEmail`,
  `EmailSignIn`). The code field is the only thing to fill. Its autofill
  hint is the one-time code's (`ContentType.SmsOtpCode`, the platform's
  `AUTOFILL_HINT_SMS_OTP`), and whatever arrives in it whole by the
  system's own means (the keyboard's clipboard suggestion, a long-press
  Paste, autofill) is read for its code: the first run of exactly six
  digits in what arrived, over whatever was typed (`CloudEmail.entered`,
  `pastedCode`), checked as a sixth digit typed is. So "Your code is
  493021" pasted there works. **The app never reads the clipboard itself
  and has no Paste button**: a read would have Android tell the person, and
  a button for it is a permission to ask for. There is no "Open email app"
  either, and the manifest asks to see no mail app (`CloudEmailTest`
  holds both). At the bottom of the step, in this order: Verify, Resend
  code (which waits 60 s after each code), Change email (which goes back).
  `invalid_email`, `invalid_code` and `unavailable` read in our words;
  `unsupported_provider` and `429 rate_limited` show the service's own
  `error`, and a 429 holds Send code, Verify and Resend for its
  `Retry-After` (else `retryAfter`, else 60 s), counting down in m:ss.
  **What an email step is told never moves it**: why it was refused, a
  wait, a failed resend are a `Toast` over the top of the screen
  (`ui/components/Toast.kt`, `CloudFrame`'s `notice`: a warning-coloured
  ground under regular text, a close button, a polite live region, no
  timer), there until it is closed or the person types or presses again; a
  resend's "We sent you a new code." is the same toast on the plain
  surface. The step under it is where it is with nothing said. Use `Toast`
  for any screen's "that didn't work, try again"; never add a line of red
  text to a layout for it. The
  account's session (an hour's access token, a rotating refresh token good
  for 30 days) is held in memory only, never stored, and only ever sent to
  the API. Its access token is refreshed at the API's `/token`
  (`refresh_token` grant, `client_id` `happy`, `resource` the API) two
  minutes before it runs out and once on a 401, one refresh at a time; one
  that couldn't be asked (offline, a 5xx, a 429) keeps the session. A
  refresh refused (`400 invalid_grant`, any 4xx but 429), a second 401, or
  the 30 days up signs the account out, and the + opens on the welcome
  saying the sign-in has ended (`CloudAccountState.SignedOut`
  `expired`). The phone keeps no session, only the last sign-in's label
  (`CloudLastSignIn`, prefs `happy-cloud-last-sign-in`: the email from
  `GET /v1/me` and the way, Apple, Google, GitHub or email): the welcome
  marks that way's pill "Last used" and the email step starts with the
  email; the next sign-in replaces both (no Forget: Steve).
  **From signed in to a server opened is one state machine, the model
  every client shares** (`packages/happy-cloud-flow`: its README, Lean
  model and `vectors/cloud_flow.json`). `cloudflow/CloudFlow.kt` ports its
  `step(flow, event) -> (flow, effects)` line for line, nothing of Android
  in it; `CloudFlowVectorsTest` replays every vector (read from the
  model's folder, a test resource dir in `app/build.gradle.kts`; never
  copy it). **Never change `step` alone**: the model first, then every
  client. On the phone the flow is one page over Your servers or the
  computer's screen, `CloudSetupRoute` (`Setup`, in `CloudConnect.kt`),
  begun by a tap alone (`beginSetup`) with the account and the list it
  already has: its back stack entry's `CloudFlowDriver` holds the flow (so
  it outlives a rotation; a page restored in another process has none and
  leaves), gives `step` every tap, Back and answer, and runs its effects
  through `CloudFlowNetwork` (`AppCloudFlowNetwork`; a fake in tests).
  Each ticketed effect is answered once, within 30 s (a throw or a timeout
  is `failed`; a new member's time on their profile isn't counted), and
  `step` drops an answer no screen waits for, so a late one does nothing.
  Nothing else routes the flow: no flags beside it, no navigation from a
  network callback. Rare races (an answer around another account's
  sign-in, a page over the flow's) are accepted, not guarded. The flow
  never removes a saved connection and never signs the account out: where
  `step` says list or signed out, the page leaves for the one under it. A
  session that ended on the way is said there in a toast.
  **The waitlist is per server** (Kirill): `GET /v1/servers`'s
  `server_waitlist` (missing is false) picks the name form, Reserve
  server handle or plain Create your server, with no app update. Reserve's is the waitlist page (`CloudWaitlistScreen`, a
  `CloudFrame` `Letter`: the ticket and the title on the hero line, the button
  on the bottom line, 16 over the keyboard while that is up): the ticket stub,
  Kirill's note in one paragraph (the beta; then reserve and he emails the
  address, in bold, when it is their turn, or holds the handle till then),
  his sign-off 8 under it ("[picture] Kirill, Happy co-founder", nothing
  else), and 32 under that the handle's field with its name check 8 under
  it. Its bar has no back and no ⋮: one ✕ at the start does what back does. Reserve and join waitlist is Create: `POST /v1/servers` with
  the handle, then the flow's `ask` on the page itself: it spins, and
  once the server answers waitlisted and is kept (`keep`) the page turns
  joined in place, as iOS's and desktop's, nothing moving: "You’re on the
  waitlist!", the same note, the field read-only, its handle and `@` faded
  (55%), "Secured" and a green check at its end, nothing under it; then, in
  room kept empty while asking (`CloudFrame` `after`, `afterSeen`), "Don’t want to wait
  your turn? Just message me :D" 24 under the status's room and 10 under it
  one centred glass row: Email me (a `mailto:` `ACTION_SENDTO` to
  `CloudWaitlistSpec.EMAIL`, its subject "Let me in: @name" and opening
  line prefilled in the URI, `cloudWaitlistMailto`), X and Discord, 44 tall, at least 24 over the
  button; on a short screen the words rise, then scroll. In the button's very place, Set up Happy on my
  machine (`ComputerRoute`, over the page; its back returns here, still
  signed in). It is asked again
  at once and every 5 s while resumed (`PollWhileShown`, the flow's `tick`);
  let in, the server opens into onboarding. Once kept, both the joined page
  and background checks share the saved server grant so a refresh cannot
  strand the other on a spent token.
  A name to give is Create your profile on the same page; a Happy Cloud
  server signed in to outside the flow (an invite's, Sign in again:
  `ServerSignInRoute`) that answers waitlisted draws the joined page too.
  Banned is `CloudAccessScreen`; a failed connect, `CloudConnectingScreen`
  with Try again (the flow's `retry`). Create your server's Create is on
  for any valid name, the availability check only turning it off for a
  taken or reserved one; tapped, the form stays, spinning, its field off
  and the keyboard down, through making, asking and signing in to the
  server (`createFormShows`, iOS's 0e742d98e), and takes the keyboard back
  when refused. A server made but not reached is Connecting's Try again,
  never the form again, which could make a second server.
  A create refused because the account already has a server while the
  waitlist is on is `409 {"code":"limit","error":...}`
  (`CloudException.Reason.Limit`, `CloudException.error`): the service's
  sentence in the page's toast; any other failure says the join didn't go
  through. A server opened later from Your servers that is still
  waitlisted is the same page, joined. **A
  waitlisted server is kept, signed in** (the flow's `keep`, or
  `ServerSignInFlow.keepWaitlisted`; both
  `AgentConnections.keepServer(admission = Waitlisted)`, no `userId` yet;
  its `access` is saved with it, so it outlives a restart), so it is ready
  the moment it lets the member in: the sign-in that follows takes that
  connection over. It is **never the open account** (`openAgentId`,
  `computeOpenAccount`, `open`, `usableAccount` skip it; an open one put on
  the waitlist gives way to the next): with nothing else the app opens
  where the first launch's rule says. Home's account menu lists it under the accounts, above Add, as
  `@name` over "Waitlist", never ticked (`AccountMenu.waitlisted`); its row
  opens the page over home with a ✕ (`LocalCloudWaitlist`,
  `CloudWaitlistRoute(closes = true)`). The page asks again at once, every
  5 s while resumed (`AgentConnections.recheckAccess`); let in, it closes
  and the server opens, through its onboarding; its own sign-in ended, it
  closes into that server's sign-in again, never signing the account out. Launch and each resume
  quietly check every kept waitlisted server too, without opening it.
  Admission leaves an inline notice only while Home is the current screen:
  “@name Happy Cloud server is ready for you!” / “You're off the waitlist. Tap to finish setting it up.”
  The three `cloud_waitlist_notice_*` events use Happy Cloud install attribution
  with no event properties: shown once per visible card on each Home visit,
  opened on tap, and dismissed only with ×.
  The flat card matches Home's row fill and pushes the list down. The welcome's
  liquid-metal cloud plays at twice a row mark's size. Dismissal with its plain
  × (48 dp target) is remembered on this
  device; opening onboarding clears it too. The handle was reserved, so
  a new member continues at Profile, not the handle form. With a
  usable connection already on the phone it offers no setup (no Set up
  Happy on my machine; the message row stays where it is). The page's words are
  `cloud_account_waitlist_*` (a server's own waitlist screen keeps
  `cloud_waitlist_*`).
  **Your servers** (`ServersScreen`, iOS's `ServersViewController`,
  `CloudServersSpec`, `ServerDirectorySpec`): no art, the title 8 under the
  bar and "Open any server your account is on." 6 under it, left out while
  every list is empty. The bar has the ⋮ at its end, and a ✕ over an open
  account: Enter link manually, Add account and Get help. Then one card an
  account (`GET /v1/servers`, all read at once): its name, its email and a
  ⋮ with Sign out, then its rows with hairlines between; cards 20 apart.
  Its servers in one order: an unfinished setup chat (its action
  Continue), its private one, those on this phone, the rest. Each is titled
  by its `displayName` over `@name`, the name on two lines, the handle on
  as many as it needs (names may start alike, a handle is never another
  server's), with its picture (the ThumbHash first, then the bytes from
  its `url`, which `CloudAccount.image` fetches under the account's session
  only from the API; none, the placeholder its bare name picks) and a
  chevron. **The whole row is one tap all the way in** (Steve: never Join,
  then Open): a new sign-in there as this account (joining it when it
  isn't on the phone), its token, its access (the waitlist), then its
  home. A name, a waitlist, a ban or a failure is the server's own screen
  on `CloudSetupRoute`. In the rows' place, one account's list can be
  loading, empty ("No servers yet"), failed (why, and Try Again) or signed
  out (Sign in again); a failed one is never called empty. A failed list is
  asked again quietly once, and while every list is empty they are all read
  again every 5 s and on coming back (`ServersModel`); an answer changes
  the cards in place. Under the list, held where every first screen has
  its two buttons: Create from computer (`ComputerRoute`) and Create
  from this phone (the setup chat; from this device on a tablet, `createFromHere`).
  "From", since the server runs on neither. They never change. `CloudDirectoryTest`'s
  pictures `HAPPY_SHOTS_DIR` writes. The accounts alone, to pick one for an
  invite or a server's sign-in, are `CloudAccounts`.
  There is no join with a code: an invite is a private link, in exactly four
  forms: a server's own `https://<name>.WEB/join#<token>` (Steve, 2026-12-13:
  the link people are sent from now on), `https://join.happy.engineering/#<token>`, the older
  `https://WEB/join#<token>` (`HAPPY_CLOUD_WEB`, happybases.com), which keeps
  working, and `happy://cloud/join#<token>` (the web join
  page's "Open in Happy"), the token 43 characters of base64url and only
  ever the fragment (`CloudInviteLink.of`, `CloudInvite`). One grammar on
  every client (invite contract v2 §5): scheme and host in any case, the
  raw path exactly `/` on join.happy.engineering and exactly `/join`
  elsewhere (no `/join/`, nothing percent-encoded), a query
  ignored (links get decorated: `?utm_source=`), the token never read from
  one. At that address a fragment that is missing, misshapen or doubled is
  an invite all the same, shown as "Invalid invitation" with nothing asked;
  user info, a port, another host or another path is no invite at all.
  Every build claims `https://join.happy.engineering` path `/` (its
  `assetlinks.json` must list the build), `/join` on the web host, and
  `/join` on every `<name>.WEB` (in the server share-link filter; an invite,
  never a share link, since `CloudInviteLink.of` is asked first) as
  `autoVerify` app links, on
  `MainActivity` in the main manifest, and on the web host that path only (`/` is the
  server picker); it verifies once
  `https://WEB/.well-known/assetlinks.json` lists the build's package and
  signing certificate, and until then the browser's join page takes it and
  hands over by the scheme. Android 11 and older verify an app's links all
  or nothing, so that file must be live before a store build with this
  filter ships, or those phones lose app.happy.engineering's verification
  too. An installed app never sends an invite to a browser: the only
  browser is a provider's sign-in. In the app, `DeepLink.CloudServerInvite`
  hands the link to `CloudInvites` (in memory only, never a route or saved
  state; it never prints, and the token goes nowhere but the two API calls)
  and opens `CloudInviteRoute`, the one invite screen: a second link
  replaces what it shows, over any sign-in the first had started.
  `happy://cloud/servers` (exactly that: the scheme and host in any case,
  a query or fragment ignored, `isCloudServersLink`) is where the web join
  page sends someone who joined there (`DeepLink.CloudServers`,
  `Landing.servers`): signed in, it reads the lists now and goes where the
  first launch's rule says; signed out, the sign-in over the first screen,
  or `login-first`'s first screen itself. An invite screen on the stack
  goes with it, and its consent too; a newer link replaces an older one.
  **An invite met inside the app goes the same way, never to a browser**
  (v2 §4): every way the app opens a link asks `DeepLinks.offerCloudInvite`
  first and stops there when it is one: `LinkOpener`'s tap and both of its
  menu's browsers, on an agent connection and a Happy account alike (so
  chats, guest content, documents); `openOutside`, `openCustomTab` and
  onboarding's `openUrl`; and `browserRoute`, the one place a `BrowserRoute`
  is made, which makes none for an invite, since a route is saved with the
  back stack (never construct `BrowserRoute` directly: use `browserRoute`
  or `NavController.openBrowser`). A page's own navigation to one is never
  loaded, in any frame (`cloudInviteNavigation` in each WebView client's
  `shouldOverrideUrlLoading`, and `BrowserState.load`), and opens the
  invite screen where the person followed it in the page itself (a tap, a
  redirect on the way to a page, a window it opens). So the token reaches
  no web view URL, route, page history or other app. The in-app browser
  has no address bar. `CloudInviteInAppTest` holds all of it, by behaviour
  and by reading the sources for a new unguarded way.
  `CloudInviteFlow` is the state machine all clients share
  (iOS, desktop). A link at the address with no usable token is "Invalid
  invitation" with nothing asked.
  Otherwise it previews (`POST /v1/invites/preview` at the API, no session;
  read up to 8 MiB, since it carries two pictures inline that may each be
  2 MiB before base64) and offers the server, who invited, the role and
  when the invite runs out ("This invite expires …", a date and time as
  the locale writes them) before any sign-in, with
  Join, or "Sign in to join" signed out. Nothing is accepted without that
  press. Join accepts (`POST /v1/invites/accept`, the session), and that
  is the end of the invite (`CloudInviteStep.Joined`: nothing asks the
  service again). The server is then added **as the account that
  accepted, never found by its address** (v2 §1, `joinCloudServer`): a
  server token of that account's own (`CloudAccount.serverToken`, pinned
  to the sign-in that accepted) through `ServerSignInFlow.startWith` with
  nothing named to replace, so `AgentConnections.addServer` reuses a
  connection only when it is that member's on that server; another
  member's connection to the same server, or a signed-out one, is neither
  opened in its place nor touched (`TeamServerTest`'s two people on one
  server). A failure there is the server sign-in screen's Try again, which
  asks for the token and adds again, never the accept (v2 §6).
  **The consent of "Sign in to join" is narrow** (v2 §2). The press notes
  the sign-ins begun so far (`CloudAccount.signInMark`; each sign-in takes
  a number as it begins, by any way in, and its session keeps it across
  refreshes: `CloudAccount.signIn`) and opens the Cloud sign-in step. Only
  a sign-in begun after the press and landing while that step is still up
  is accepted for, as that account (`acceptInvite(invite, signIn)`); one
  begun earlier or elsewhere accepts nothing however late it lands, and
  spends nothing. Cancelling one provider and trying another without
  leaving the step is the same consent. It ends at once, before any
  animation, when the step is left, the invite closes or a newer link takes
  the screen: `CloudInviteHolder` (the invite entry's ViewModel) is told
  of every change to the back stack by `CloudInviteWatch`, a
  `NavController.OnDestinationChangedListener` put on the navigation at the
  app's root (in `DeepLinkEffect`), which runs inside `navigate` and
  `popBackStack` themselves, is there again whenever the activity is made
  anew, and does not depend on the invite screen being on top or composed.
  Never tie the consent to the invite screen's lifecycle or composition:
  resume comes after the animation. In that listener ask the back stack by
  destination id, not by route type: `getBackStackEntry<T>()` reads
  `currentBackStack`, which a listener sees one step behind. The step
  closes itself as its sign-in lands (`Cloud` pops to `CloudInviteRoute`);
  told the step is gone before it saw the sign-in, the flow accepts for it
  all the same, once. A result for an invite no longer on screen does
  nothing (v2 §3): its flow's scope is cancelled as it leaves the stack.
  **An accept is one account's from start to end**: every request under the
  account's session is pinned to the sign-in it started under, and after a
  401 it refreshes and is sent again only as that same sign-in; should the
  account have signed out, or another signed in, it is `SignInRequired`
  with nothing more sent and whoever is in now left alone
  (`CloudAccount.authorized`, `renew`). A 401 on the accept, or the account
  changed under it, is the offer again, to be pressed again. A preview or
  an accept that couldn't be asked offers Try again for
  that same step, and why (out of reach, the sign-in over) is a `Toast`
  over the top of the screen, which moves nothing, until it is closed or
  the button is pressed again (`CloudInviteFlow.failureClosed`). That is
  for what only failed this time. Where an invite ended is the screen's
  own content, in its place under the details, in the text's colour: no
  red, no pill, no toast. An invite that can't be used is titled by why
  (`CloudInviteRefusal`: "Invalid invitation", "Invitation expired",
  "Invitation revoked", "Invitation used up", "Invitation already
  accepted", the words of every client and the web page), with the
  service's own sentence for it under the details (the `error` of its 410;
  the app's own words only where nothing was asked or none came) and OK as
  its one way out; another address's ("Use your invited email") keeps the
  app's sentence, which names the address, and offers "Sign in
  with another email", which signs the account out and signs in again.
  Your servers loads its list again each time its page is back on top
  (the flow's `tick`), so a server joined in the browser is there on
  return. Back on Your servers, or on a first name form, signs the
  account out, so the welcome can use another (desktop's). Joining
  or creating signs in with no browser: `POST /v1/servers/:id/token` under the account's session
  (`CloudAccount.serverToken`; the flow's `ask`, an invite's `ServerSignInFlow.startWith`) gives the server's
  access and refresh tokens, its `aud` checked as any; then as the sign-in
  below (checked with the server, a name if new, kept). That server token is
  the long-lived session: refreshed at the API's `/token` with the
  `refresh_token` grant, `resource` the server, and no account session, so a
  server stays signed in without the account. Signing in
  again on a cloud server does the same while the account is signed in; signed
  out of it (the session is in memory only, so after every restart), the flow
  waits on the account (`ServerSignInState.AccountRequired`,
  `ServerSignInFlow.awaitAccount`): the account's welcome opens over the
  server's screen by itself, and once signed in it pops back there
  (`OnceSignedIn`) and the server's token is asked for as above; back from
  the welcome without signing in, the server's screen goes too. **A Happy
  Cloud server never goes through `/v0/authentication` discovery or a
  browser sign-in of its own** (`ServerSignInFlow.start` refuses one): what
  it advertises there is a legacy method the accounts service answers with
  "Update Happy". Every way in (scan, invite, sign in again, a waitlist let
  in) goes through `AppGraph.startServerSignIn`. Each server is its own connection; one already here
  just opens. The addresses are the app's own, never typed or pasted, so no
  code and no `instanceId` check them.
  **A server may hold its members out (waitlist).** Before the check, every
  Happy Cloud sign-in asks the server `GET /v0/server/access` with its
  bearer (`ServerAuthClient.access`, `ServerAccess`): `200
  {"access":"active"|"waitlisted"|"banned"}`; a 401 refreshes once and asks
  again; `403 forbidden` is not a member (Denied); a 404 (a server from
  before the route) is active; an `access` the app doesn't know is the
  waitlist. Active goes on as above. Waitlisted or banned is
  `ServerSignInState.Restricted` (`CloudAccessScreen`: "You're on the
  waitlist" over the tickets scene, or "This server is unavailable" over
  the closed lock; Back to servers; Get help in the ⋮), the grant held and
  nothing kept; a waitlist asks again every 5 s while shown and at once on each
  resume (`PollWhileShown`, `ServerSignInFlow.recheck`) and goes on by
  itself once active. Any other route of a kept server may refuse with
  `403 {"code":"server_waitlisted"|"server_banned"}` (websocket upgrades
  too): `AgentClient` tells the connection (`AgentConnection.access`) and
  fails the request (`ServerWaitlisted`/`ServerBanned`), **never a
  sign-out: the tokens stay**. Banned, home is then the same words
  (`AgentRestrictedHome`, the account menu still there) and any page over
  it closes; waitlisted, the connection stops being the open one (above).
  Every Happy Cloud screen (Connect, welcome, Your servers, and the
  server sign-in, which reads "Connecting to @name…") is full screen on the
  first screen's Grain Gradient (`StartSpec` palettes, onboarding's 28/34
  title, a scene above it) each in one of the
  templates above (`CloudScreens.kt`, `CloudFrame`); servers are cards on it.
  A new member, whose profile has no name yet (`userId: null`, or the
  profile gate on a server already kept, `ServerSignInFlow.onboard`), gets
  Create your profile (`CloudProfileScreen`): their
  picture, as large as a scene, round in its place, the placeholder the server's own
  (`HappyCloud.serverName`, as its connection wears it; never the name),
  with a camera badge; it and
  "Add photo" (then "Change photo") open Settings › Profile's picker and
  crop (`rememberProfilePhotoPicker`, `ProfilePhoto.prepare`), the JPEG kept
  in `NeedsName.photo`. The field starts from `GET /v0/profile`'s name (on
  Happy Cloud, the account's: Android's web sign-in learns none from Apple
  or GitHub itself), the cursor after it, with the keyboard up. Continue PATCHes the name, with
  the suggested email if there is one, then PUTs the picture
  (`ServerAuthClient.savePhoto`), spinning through both, each refreshed once
  on a 401. A name that fails says so in plain words, never the server's; a
  picture that fails still lands, with a toast to add it later
  (`ServerSignInState.Done.photoFailed`).
  Then the server's onboarding (`ui/gates/CloudOnboardingFlow.kt`,
  `OnboardingPlan`). **It is one state machine**
  (`onboarding/OnboardingFlow.kt`, shared rules and vectors in
  `docs/onboarding-flow.md`, `OnboardingFlowTest` replaying random walks): `step(flow, event) ->
  (flow, effects)`, with nothing of Android in it, run by the session's
  `OnboardingDriver`, which feeds it every read, tap and answer (each
  complete answered once, within 10 s). The cover over home, opening and
  taking down the walk and where the server lands the person are all its
  screen; `CloudOnboardingEffect` only makes the stack
  match it. A walk under way is kept per sign-in
  (`CloudOnboardingMarks.walking`, from `OnboardingFlow.walks`: set while a
  step or its completion shows, cleared once it lands or a read leaves
  nothing to walk), and a launch into one opens with `resumed`, so the
  cover (the grain gradient) is over home from its first frame until the
  step is up or the server says nothing is left, 6 s at most while nothing
  is read (Steve, iOS's 176784697; `CloudOnboardingLaunchTest`). Never add a flag beside it or navigate from a callback. A
  step on screen is the server's word that the person can do it
  (`canComplete`): no step checks permissions of its own before it
  offers what it asks. The walk follows desktop's order and words,
  but for what a phone doesn't do: no server creation, profile and photo one step (the
  retired `avatar` and `adminBot` gates dropped), `computer` and the
  payment gates passed over, and the phone's own step Turn on
  notifications, passed over too while it doesn't block once the
  notification permission is decided (`withNotificationsDecided`,
  `notificationsDecided`; shown off, it opens on Open settings). The
  computer step is never added for someone who already has a desktop
  (`CloudOnboarding.hasDesktop`: `desktopHandoff.desktop`, else the
  computer gate's `own`). As on iOS, onboarding steps have no Back or Save
  and exit button. System back closes the walk onto the server's home, even
  while a step blocks; a step that blocks comes back when the
  server is opened again or the app returns to the foreground. AI, tools,
  the card and Invite your team are Lists, notifications, the notices
  and the Chief of Staff's intro Statuses (`StepTemplate`), whose art and title
  are on the hero line; a List scrolls
  whole, its header too, under the clear bar and its actions, with a fade at
  the foot only (`footFade`). A Form's button is right under its field, and the keyboard
  moves the block once, only as far as puts the button 16 over it; every other
  template's is on the bottom line, 16 over the safe area, and goes up alone
  until the field needs the room
  (`OnboardingKeyboardTest`). Invite your team's
  Send invite is always on (no address: the field shakes 8 and takes focus),
  its field asks for no keyboard suggestions (`NoSuggestions`), and its Skip
  is in the bar, as every optional step's (`StepBarAction`). The computer step is titled Set up your desktop while AI is
  already linked (Steve, 2026-12-14). The bar starts with home's own bar, not a
  progress bar (iOS's 176784697, Kirill: switch servers mid-walk;
  `OnboardingAccountBar`): home's account button and the server's name,
  where and as home has them (no glass; on a phone after the drawer's ☰,
  so they are on home's pixels and a switch moves nothing), steady across
  steps, opening home's menu (switch, Add). This header is shown only on
  the server's walk (and its cover), and there only while the phone has
  more than one account, the one being onboarded counted; with a single
  account no screen has it (Kirill, 2026-12-15). One rule decides it,
  `showsOnboardingHeader`; nothing else may. Where shown it is opaque,
  home's surface and ink up under the status bar, and stays over the cover
  too (the cover leaves the bar's room). The steps before the server
  exists (Connect, Pair my computer, Happy Cloud's sign-in, Your servers,
  Create server) never show it, whatever the accounts (Kirill, 2026-12-15,
  as iOS's modal): each keeps its own clear bar, back or ✕ (Connect's ✕
  at the top left), and the ⋮. Without the header the walk's steps keep
  their own clear bar too (`CloudBar`, the walk's one over every step):
  Get help's ⋮ or Skip, no account button and no ☰. A step scrolls to the
  screen's top either way, under the clear bar (Kirill, 2026-12-15) or the
  opaque header. Every step has a ⋮ at the top right, Get help
  where it has nothing else there (`CloudStepBar`, `GetHelpMenu`), the
  walk's steps in its one bar, after Add a card's Skip (Kirill, 2026-12-15). The drawer over the walk is its
  header, "Nothing here so far…" (`onboarding.drawerEmpty`, left-aligned,
  vertically centred) and Logout in Settings' place (Kirill;
  `AgentDrawer(onLogout)`, Settings' confirm and removal). The AI step is desktop's
  (`ui/gates/CloudAiProviders.kt`, CloudOnboardingProviderRows and
  ProviderDialog): ChatGPT, Claude, xAI, Amazon Bedrock, Custom endpoint,
  as `capabilities` offers them (Bedrock and Custom for providers.manage
  only), each with its accounts counted from `GET /v0/cloud/providers`'
  credentials (a custom endpoint from `/v0/config`'s providers with a
  `protocol`), opening that provider's own bottom sheet:
  Connect with, its steps, then "<Provider> connected" with Add another
  and Done. During onboarding the sheet has no save line (Kirill): a
  credential goes to the team where the person may add for it, else their
  own, and the connected view says which. "Connect with" is tight, its
  segments one width at the sheet's start (`SegmentedTabs(equal = true)`).
  The sheet keeps one height, its tallest state's (each way,
  Bedrock's two kinds of key, connected), measured
  once over a host with nothing behind it (`StableHeight`), its actions at
  its foot, 16 over the keyboard. The step's one action (iOS's, Steve
  2026-12-14) is Continue, off until something is connected; Skip is in the bar while the
  gate is optional.
  `CloudOnboardingFixturesActivity --es ai chatgpt=2,claude=1` shows it.
  The tools step (`PluginsStep`) scrolls whole, as every List, to the screen's edges: under the bar, the header or
  the clear one, and under its action, which floats over it; at its
  end the last card rests 16 over the action. It is the title alone, no body line, over
  GitHub's card (`ui/gates/GitHubCard.kt`: its name beside its logo and why one would connect it under
  ("Let your agents ship"; the card says Connect once, on its button), then desktop's three points, on a
  dark ground of its own with the code doodles behind, on either theme),
  then any other plugin the server needs as a row, then the other tools by
  group one gap under, a card each (`ToolCard`, `ToolJob`): a flat
  generated backdrop as wide as the card
  (`drawable-nodpi/onboarding_tools_*.jpg`, 1280 by 704: no glow, one
  small drawing in the top end corner and a few faint line doodles behind
  it, the lower half empty), fading into the card's own dark ground. The
  drawing's safe corner is in shares of the card's width, so it is the
  same on every phone (`ToolsSpec.ART_SAFE_*`: 0.80 to 0.96 across, 0.03
  to 0.20 down; a new backdrop is cropped to keep it, and
  `everyBackdropKeepsItsDrawingInTheSafeCorner` checks), and the words
  start under it (`ART_ROOM`): why one would want those tools on two
  lines, always two (its string says where the line turns; the text
  shrinks before it takes a third), a line of subtext under it, then the
  group's logos alone, five across (`TOOLS_PER_SECTION`), no names under
  them (a screen reader hears them), each opening its tool. `ToolJob`'s
  ids are happy-cluster's plugin ids (`search_console`, `app_store`…).
  The logos of every plugin the step names are in the app
  (`ui/gates/ToolLogos.kt`'s `BUNDLED_TOOLS`,
  `drawable-nodpi/plugin_logo_<id>.png`, happy-cluster's own at 224), so
  the step's first frame has them with no catalog and no fetch (Kirill):
  `ToolLogo` draws the app's wherever it has one, the server's for any
  other plugin. Before the catalog answers, and where it can't be read,
  the cards are the app's own lists (`toolSections`), their logos opening
  nothing yet; the catalog arriving moves nothing. A plugin added to the
  step is added to `BUNDLED_TOOLS` with its logo
  (`everyToolTheStepNamesHasItsLogoInTheApp` checks).
  The last card counts the catalog in tens (`libraryCount`). Only the card's Connect is a button, and does what
  a row's Set up does; connected, the pill stays where it is, disabled, and says
  "Connected" after a check; nothing moves. Its one action is Continue,
  greyed out until a tool on the step is connected (`toolConnected`), or while
  a required one isn't; Skip is in the bar while the gate is optional. The fixture shows it with
  `--es gates tools --es connected github`, and with `--es catalog
  loading` as its first frame has it. A joiner, or
  anyone who walked a step, ends where `POST /v0/onboarding/complete`
  lands them (`landOn: "chief"`, `landingAgentId`): their own Chief of
  Staff conversation, owner or member; `home` (an older server) is home.
  The phone completes with `chiefIntro: true`, so the server starts no
  first turn (Steve, 2026-12-16: one started inside the completion went to
  a provider not yet usable); where it answers `chiefStarted: false` the
  walk's last page is the Chief of Staff's intro (`Screen.Intro`,
  `ChiefIntroStep`, the same on every app, Steve): its own default avatar
  played once and muted from `raw/chief_of_staff.mp4` over the still
  `chief_of_staff` (`ChiefOfStaffAvatar`, `MediaPlayer`; the still alone
  with animations off), "Meet
  your Chief of Staff" (never the bot's name, anywhere on the page),
  "Your personal agent.", three glyph-and-line points in a
  compact left-aligned block, no paragraphs, and Start, which posts
  `/v0/onboarding/chief/start` (`OnboardingDriver.startChief`) and lands in
  the `agentId` it answers; a failure or 20 s without an answer stops the
  spinner and stays on the page with its error. It
  comes back over home on any later open or read while onboarding is
  finished and `steps.chiefOfStaff.started` is false (absent: true);
  back closes it until the server is opened again. The choice, sign-in, servers, onboarding and scanner stay
  upright on a phone (`PortraitOnPhone`); a tablet turns.
  Besides Apple and GitHub, one sign-in is hidden: the welcome's slide art pressed ten
  times within four seconds (`CloudWelcome`) reveal a test account's login
  and password, for people and agents testing without Apple or GitHub.
  Nothing of it is composed before then. It posts `POST /v2/auth/password`
  (`CloudAccount.signInWithPassword`) for an identity token and the same
  session, then goes on
  as after the browser; a wrong login or password, or a lockout, shows under
  the fields. The password stays in that composition only: never saved with
  the screen, stored or logged. Test accounts exist only when an operator
  creates one. Join a server's ⋮ has "Sign out of Happy Cloud", which
  revokes the account's session at the API (`POST /revoke`, best effort)
  and forgets it; servers on the phone stay signed in. Removing a cloud
  server (`removeAgentConnection`) first revokes its session at the API
  (`POST /revoke`, its refresh token and `client_id`, no account session;
  `CloudAccount.revoke`, best effort, not waited on), only for a credential
  the API issued (`CloudAccount.issued`). A cloud server's credential from
  an earlier build, refreshed at the accounts service, which no longer
  does, is ended at launch (`AgentConnections.endSessions`, contract C9):
  its home asks for signing in again. Any token endpoint's 5xx or 429 is
  `Unreachable` (`ServerAuthClient.token`) and keeps the grant; only other
  4xx end a session. Happy Cloud out of reach reads "Happy Cloud couldn't
  be reached…" (`cloud_unreachable`), never a server address's words. A cloud server's
  Settings has Members and Teams (`CloudMembers.kt`, `CloudTeams.kt`,
  `CloudInvites.kt`; `agent/AgentMembers.kt`, `ServerTeams.kt`,
  `ServerInvites.kt`), desktop's design in Material. Roles
  are gone for teams (happy-cluster docs/teams.md): `GET /v0/members` gives
  each person's direct custom teams and owner flag, named from `GET
  /v0/teams`, their faces from the team directory and then `GET /v0/users?ids=`
  (members carry none), read apart so they never hold the list back.
  Members is one minimal card by name (case aside, those not signed in yet
  last): a 32 face, the name ("(you)" after the reader's) and, under it,
  their teams ("Design, Ops"), "Owner · …" for an owner, or "Owner" /
  "Member" in none (`memberStanding`). A server from before teams sends
  `role` alone, named from `GET /v0/roles` (a built-in one in the app's
  words where roles can't be read). They are read again on every connect,
  `member.*`, `team.*`, `role.*` and `profile.updated`, since a member's name is
  their profile's (there is no `member.added`); Leave server is `POST
  /v0/members/leave`, confirmed, then the server is removed here too, and
  its last owner gets `409 last_owner`. No account pass is needed. Invites
  are never in the list: with `members.manage` the bar has a person-add
  button, badged with the pending count, opening a full-height bottom sheet
  (`CloudInvitesSheet`): an email and Send invite, the custom teams the
  reader holds every permission of as chips (none: Members), Create link
  (`POST /v0/invites` with `teams`; a link is shown once, to copy or share),
  one notice, then Pending (Resend for email a minute after it last went,
  `POST /v0/invites/:id/resend`; Revoke, confirmed, `DELETE
  /v0/invites/:id`, confirmed against the invite as asked) and Past, read
  again on `invite.*`, `member.*`, `team.removed` and, since nothing says
  an invite was accepted or ran out, every 10 s while the sheet is open.
  A read overtaken by a newer read or change never lands.
  Owner invites and the member sheet (a person's teams, owner flag,
  removal) are desktop's alone. Teams lists Owners, Members (both "Built
  in"), then the custom teams; a team's page (`GET /v0/teams/:id`) lists
  who is in it, "Directly" or "Through …". Every team has ⋮ Edit, greyed
  without `teams.manage`: its picture (`PUT`/`DELETE /v0/teams/:id/image`;
  no built-in icons) and, on a custom one, its name (`editTeam`). With
  `teams.manage` a custom team also has Delete team (`PATCH` / `DELETE` with `If-Match` the
  version shown when asked; a stale one is read again and said), Add people (a sheet,
  `PUT /v0/teams/:id/people/:accountId` each) and Remove on a direct
  member, and Teams has New team (named in a prompt); Owners and Members
  keep their names and people for everyone. Refusals read in desktop's words by `code`
  (`TeamRefusal`). Permissions and nested teams are edited
  on desktop only. A
  member with a `userId` opens their profile (`MemberProfile.kt`,
  `agent/MemberProfiles.kt`; cluster `GET /v0/users/:id/profile`, Happy
  Cloud only): the agent page's header and tiles with their picture round,
  job title and their teams and owner flag (from `/v0/members`; the
  profile's `teamRole` until that is read), Usage (tasks, active tasks, active days of the
  last 30, and last active, their tasks', only where the server has no
  `presence`: it would contradict "last seen"), Tokens per window (input plus output, which
  already hold cache and reasoning, summed over providers and models) and
  Recent activity, their latest ten tasks, each opening its conversation. The
  API lists servers without a role now (`CloudServer.role` is
  optional; the picker shows a role only where one is listed).
  What a cloud server's teams grant gates what shows (`agent/AgentPermissions.kt`):
  `GET /v0/permissions`'s `granted` (beside the caller's `owner` and
  `teams`, which gate nothing: owners are granted everything), read on every
  connect, `team.*`, `role.*` and `member.updated`
  event (`AgentSession.permissions`), and nothing granted until it is read
  or when reading fails; any other server gates nothing. Without
  `content.write` there is no compose, voice call, todo or document
  editing, adding or moving calendar events, or vault changes, and a chat
  says it can't send messages in the composer's place; settings' asks of
  the Chief of Staff need `bots.manage` (its chat, each member's own,
  needs `content.write` like any other). A
  vault's `access` (`none` locks it: its name, and nothing asked;
  `read` hides every change) comes with the snapshot; no vault is special
  for its `policyVault`, which nothing here reads on Happy Cloud. It is
  read again on `vault.settings.updated`. A `403 forbidden`
  reads "You don't have permission to do that." (`Problem.Forbidden`,
  `IntentRefusal.FORBIDDEN`), never the server's words. Mobile edits no
  access rules, and of teams only their names and direct people (above). Where the copy used
  to say "team" for the whole server, it says "server" (docs/teams.md §10);
  a wire value that says `team` for it (a secret's owner, a provider
  connection's scope) is still sent, and `server` is read as the same.
  People read a cloud server's address as `@name`, like a username, until
  Happy Cloud has its own domain (`HappyCloud.handle`: the picker, create,
  join, the server sign-in screen, the account menu); the URL is used as
  before, only not shown. Connection diagnostics keep the real host.
- **Sign-in** (`connection/ServerSignInFlow.kt`, `ServerAuth.kt`): `GET
  /v0/authentication` lists the methods, then OAuth authorization code + PKCE
  S256 in a Custom Tab (never a WebView), with RFC 8707 `resource` on
  authorize, exchange and refresh. The redirect URI is **`happy://oauth/callback`**
  on every flavor (`ServerSignInFlow.REDIRECT_URI`); the manifest's `happy`
  scheme filter carries it, and MainActivity hands it to the flow before
  `DeepLinks`. `authenticated` with no `userId` asks for a name (`PATCH
  /v0/profile`) before the server is kept. A malformed callback (any app can
  send the redirect URI) is ignored, never thrown.
- **Binding the sign-in** (API.md, Steve-approved): a method whose `tokenUrl`
  or `refreshUrl` isn't on `authorizationUrl`'s origin (parsed scheme, host,
  port) is refused before the browser (`OAuthMethod.oneSite`, "…would send your
  sign-in to a different site…"). The attempt (`PendingOAuth`) keeps the origin
  and the method as found; the credential keeps `refreshUrl`, `client_id`,
  `resource`; nothing is re-read from the server. After the exchange and every
  refresh the access token's JWT `aud` (string or array, signature not
  checked) must name the server: same origin, path `/` with a trailing slash
  added (`ServerAuthClient.audienceIs`); otherwise it is dropped unused ("This
  sign-in is for a different server."). Token requests never follow redirects.
- **One member per connection** (as iOS: origin + `userId`): the `userId` is
  kept with the credential and on the `AgentConnection`. The same member
  signing in again renews their connection; another member gets a new one,
  and the connection they signed in again on is wiped (credentials, entry,
  caches: `AgentSessions` deletes the caches of any connection that goes, open
  or not, and sweeps orphans at start) and theirs opens. The server is asked
  who it is first and the new credential saved next; only then is the list
  replaced in one write and the old member's let go, so a cancelled or failed
  sign-in leaves the old connection whole. Each sign-in has a generation
  (`AgentConnections.grant`): a refresh of an older one that lands after a
  sign-in is dropped and its refusal hands back the new token instead of an
  auth failure; requests sign out only the generation they were made under
  (`signedOut(…, grant)`), checked and written under one hold of the lock.
- **Storage**: credentials are sealed by an AES-256-GCM Android Keystore key
  (non-exportable, no user authentication, StrongBox when the phone has one,
  else the TEE: `AndroidKeyStoreKeys`) in app-private preferences, which
  `data_extraction_rules.xml` / `backup_rules.xml` keep out of cloud backup and
  device transfer (`CredentialStorageTest`). A team server whose key is gone
  (restored or moved) reads as signed out.
- **Tokens**: the refresh token lives with the credentials (Keystore,
  `ExpoSecureStore`); access tokens are in memory only (`AgentConnections.bearer`,
  refreshed 60 s before expiry, one refresh at a time per connection, rotation
  persisted). A refresh belongs to no caller: everyone who needs the token
  shares the one under way, and one who leaves leaves at once while it goes
  on to keep the rotation. It has a connection of its own and 45 s in all, so
  one kept from before the phone slept never holds it up (`CloudRecoveryTest`). The refresh token goes only to the `refreshUrl` and `client_id`
  recorded at sign-in. Credentials go only in `Authorization`, on SSE and
  WebSockets too; no OkHttp client here follows redirects.
- **Sign in again** (`SignInRule`): any 3xx but 304, any 401, or a 403 that
  isn't Happy JSON (`application/json` with string `error` and `code`). A
  Happy-JSON 401 first asks `GET /v0/authentication` with the same bearer
  (`AgentClient.recover`); an edge's 401 stands. `AgentConnection.signInRequired`
  stops the account's links at once (`AgentSession`) and home shows "Sign in
  again", which reopens the flow replacing the same connection (and checks
  the `instanceId` it had). Paired agents
  keep 401 = Revoked.
- **Tunnels**: over HTTPS, the in-app browser prefers the WebSocket twin of a
  CONNECT route (`<route>/websocket`, `WebSocketTunnel`) when health reports
  `capabilities.webSocketTunnels`; otherwise CONNECT once, and an edge's refusal
  turns tunnels off for that client with a note (`browser_tunnels_blocked`).
- **No device management.** There are no Android Enterprise managed
  configurations (Steve's decision). Tailcat, the hosted relay and pairing by
  code are switched on the server (`happy.toml`); the app only hides what the
  agent reports as off. Analytics is always the person's own choice. A pairing
  the agent refuses with `unsupported` (or an older daemon's 404) reads "Phone
  pairing is turned off on this agent." (`AgentConnectionException.Reason.Disabled`).
- **Instance-locked links** (§7, `agent/HappyUrls.kt`, `ui/connection/HappyLinks.kt`):
  `HappyUrls` ports happy-agent-client's `happyLinks.ts` grammar case for case
  (`HappyUrlsTest`) plus the external form `happy://<instanceId>/<internal URL
  without happy://>`. Health's `instanceId` is kept on each `AgentConnection`.
  From outside (`DeepLinks`), only an external link opens, and only on the
  connection with that `instanceId` (switching to it first, through
  `DeepLink.OnConnection`, since each account has its own back stack); none
  matching says "This link belongs to a Happy server you're not connected to."
  and never falls back. Internal Happy links and `happy-file://` from outside,
  and malformed ones, open nothing. Inside an artifact a Happy link means that
  connection; `openOutside` never hands a Happy URL to the system. A bare
  `happy://` URL in chat (not a Markdown link) isn't a link, as on desktop.
- **Happy Cloud web app links** (Steve, 2026-12-13; `agent/CloudWebLinks.kt`):
  on Happy Cloud every link is a plain, non-anonymous link into the server's
  web app, `https://<name>.WEB/<the Happy URL without happy://>`
  (`happy://artifacts/<id>?version=2` on `acme` is
  `https://acme.happybases.com/artifacts/<id>?version=2`), mechanical both
  ways, no instance id, the rest exactly `HappyUrls`' grammar (`/`, `/auth`,
  `/v0`, `/assets` and an instance's external form are not links). Every copy
  and share for a Happy Cloud connection writes one (`shareLink` in
  `ui/connection/HappyLinks.kt`, the one place that picks the form; no `as`).
  It parses into a `HappyUrl` locked to its server by name (`server`), which
  reads, resolves and shimmers as a share link does (`AgentSession.isHere`),
  and opens only on this person's connection to that server
  (`HappyLinks.cloudConnectionFor`, `DeepLink.OnCloudServer`); none says it is
  a Happy Cloud server they haven't joined or signed in to here, with Happy
  Cloud to go there, and never opens elsewhere. Chat Markdown, the in-app
  browser (from any page but that web app's own), the scanner and paste
  (`ScanRoute.Open`) all take it. Every build claims `*.WEB` on the share
  paths (`/artifacts/`, `/agents/`, `/workspaces/`, `/projects/`, `/quests/`,
  `/surfaces/`, `/users/`, `/spaces/`, `/channels/` (a channel message's link); not `/settings/`, whose pages the
  phone lacks open in a Custom Tab, which a claimed path would send straight
  back to the app) with `autoVerify`; a
  wildcard host verifies against the bare domain's
  `https://WEB/.well-known/assetlinks.json`, the file `/join` needs too.
- **Share links** (desktop 5a4c075c, `agent/HappyShareLinks.kt`): what leaves
  a Happy Agent (local) connection is `https://link.happy.page/#1/<instanceId>/<rest>[?as=…|version=…|lines=…]`,
  carrying the instance link; the grammar is link.happy.page's own, ported
  exactly with the page's vectors (`HappyShareLinksTest`), and anything else is
  refused whole. Every copy on such a connection writes one, named by kind ("Copy link to task / bot
  / subtask / subagent / conversation / artifact", `share_link_copy_*`): the
  agent page's bar (`as` from `AgentKind`), the artifact viewer's bar, a held
  artifact row, and a bundled artifact page's share menu. No `instanceId`, no
  copy. Tapped anywhere in the app (chat, artifacts, documents, the in-app
  browser), a share link goes to `HappyLinks` as the instance link it carries,
  so the same instance match and "not connected" apply; it has no browser
  menu. From outside, production's overlay (`src/release/AndroidManifest.xml`)
  claims `https://link.happy.page` path `/` with `autoVerify` (the payload is
  the fragment, which no filter can match), and `DeepLinks` opens what parses
  as a share link; anything else there opens nothing. The host's
  `assetlinks.json` (slopus/happy-link, `link.happy.page/src/wellKnown.ts`)
  names `com.ex3ndr.happy` with the Play app-signing fingerprint
  app.happy.engineering uses. Debug and preview leave share links to the
  browser (`AppLinksManifestTest`).
- **Links in messages and documents** (Kirill's rules, the same on desktop
  and iOS): nothing shown or copied carries a private scheme, and a link keeps
  the address it was written with. A Happy link written as Markdown, a share
  link or a `happy://` one (agents write `[](https://link.happy.page/…)`),
  reads as the current name of what it names, whatever its label (labels go
  stale on a rename): `HappyReferences.markdown` writes the name over the
  label, a person as "@name" (drawn in the strong face, opening nothing). What
  isn't found, archived, malformed or another server's reads as desktop's
  placeholder ("an unavailable agent", by kind; `?as` is ignored), never the
  label: a share link stays a link, so a tap goes to `HappyLinks` and says
  "not connected", and a `happy://` one is words. As on desktop, a deleted
  artifact is its last title as words, a file link its path, a settings link
  "Settings"; a button keeps its words. A bare link is its address (a bare
  share link opens in the app; a bare `happy://` isn't a link). What a drawn
  link opens is read from its address (`HappyReferences.target`,
  `References.resolve`, `ReferenceOpener`), and a link to a conversation at
  work (`ReferenceReader.busy`, home's `running`) shimmers under
  `LocalBusyLinks`, as desktop's `data-busy` reference does (`shimmerBoxes`
  sweeps each line of the link over the drawn words, faded into the bubble's
  colour under `LocalLinkGround`). A tag (`<happy-agent id/>`) reads the same,
  as a link to the Happy URL it names. Copied text is exactly what was
  written; only tags read as their names (`HappyReferences.plain`). The
  person's own bubble reads the same as an agent's. An artifact's Markdown
  document may name its links (Kirill): there `markdown(labels = true)` keeps
  a labelled Happy link as written, resolving or not, still opening and
  shimmering by its address; `[](…)` still reads as the name. Bold and italic are
  parsed again inside (`addSpans`), so `**[](url)**` is one bold link.
- **Computers and repositories in messages** (Happy Cloud only):
  `happy://computers/<id>` and `happy://repositories/<id>` are references of
  kinds `computer` and `repository`, with no version, file or other suffix.
  No capability gates them: an `@` always offers them there, and never on a
  local daemon, which is not asked for either. An app from before them (Play's
  2026.12.7 and older) shows such a link as "an unavailable reference", its
  label lost. The lists (`Computers.mentions`, `Repositories.mentions`,
  `GET /v0/computers` and `/v0/repositories`) are `OnDemandList`s: read by the
  first `@` or the first message that names one, then again on their events,
  on access changes, and by an ask that finds them 30 s old. A refusal or an
  absent route is an empty list. Until read, a link is the word "computer" or
  "repository"; then its name now, or "an unavailable computer", the same for
  hidden and deleted: never the label, which would name a hidden one. Opening
  a computer is its page in Settings › Compute (`CloudComputerRoute`); a
  repository, which the phone has no page for, is the web app's
  Settings › Repositories, as `happy://settings/repositories`. Neither opens
  anything off Happy Cloud.
- **Settings links and buttons** (API.md "Happy links", `ui/connection/SettingsLinks.kt`):
  `happy://settings/<page>` is a closed list of pages (`HappyUrls.SETTINGS_PAGES`).
  The Markdown parser splits a link's title from its destination; a well-formed
  Happy link titled exactly `button` is lifted out of its paragraph, header or
  list into a `MarkdownBlock.Buttons` after it, drawn as full-width RoundButtons
  stacked in order. A malformed or blank-labelled settings link, and a
  malformed button, are their label as inert text. Pages open as iOS maps them:
  general → Settings, account → Profile, sharing, voice, servers → Happy Cloud's
  servers (Settings elsewhere), usage → Usage; members, teams (`roles`), policies (`policy`), compute (`computes`),
  secrets and devices → their pages on Happy Cloud; plugins (`mcp`), system-monitor and administration (the Server page) → theirs where this
  server and person have them, else as a page the phone lacks, or Settings off Happy Cloud; payments → Billing, or
  Settings for who may not see it (`openBilling`). `?setting=<id>` on any page but the providers' flows names one
  setting there: for general and sharing the page that holds it scrolls to its row and flashes it
  (`ProvideRowReveal`); any other ID just opens the page. Every other page opens `https://<name>.HAPPY_CLOUD_WEB/settings/<page>` (a plain path, never `#/`) in a Custom Tab
  on a Happy Cloud server and is inert anywhere else. A conversation's rows
  are parsed for their connection (`AgentSession.settingsPages`, through
  `ConversationRowBuilder.hasPage` and `LiveText`): a settings link to a page
  it lacks is its words, inline, and a button its words in its place. Buttons
  elsewhere ask `LinkOpener.opens` and show their words when nothing opens.
  Unlocked `happy://settings…` from outside is still happy-app's path
  (`DeepLinks`); only the instance form opens a settings link.

## Push

What happy-app does with expo-notifications, without Expo:

- **Token.** FCM token → Expo push token, exactly as expo-notifications
  55's getExpoPushTokenAsync: `POST https://exp.host/--/api/v2/push/getExpoPushToken`,
  only `content-type: application/json`, body
  `{type:"fcm",deviceId,development:false,appId,deviceToken,projectId}` in
  that key order (`ExpoPushTokenClient`). `deviceId` is expo's
  InstallationId, read from the same no-backup file (and legacy places), so
  an upgrade from the React Native build keeps its device id. The project
  id is app.config.js's `extra.eas.projectId`. happy-server only knows Expo
  tokens and sends through Expo, so this exchange is not optional.
- **Registration** (`PushRegistrar`, pushRegistration.ts): register with
  `POST /v1/push-tokens`, remember it, drop the previously registered token
  if it changed; all happy-server calls retry like apiPush.ts's `backoff`.
  `PushRegistrationEffect` in HappyApp runs it on sign-in and every return
  to the foreground. It shows the POST_NOTIFICATIONS prompt only while the
  system would still show it, never opens settings by itself, and forgets
  the registration on sign-out. `HappyMessagingService.onNewToken`
  re-registers a rotated FCM token.
- **Showing.** Expo relays a push as an FCM data message (`title`,
  `message`, `body` = the data as JSON, `channelId`); `presentPush` shows it
  on its channel, silent while the app is in the foreground. Channels are
  `_layout.tsx`'s: `default` (max) and `messages` (high, what happy-server
  uses), vibration 0/250/250/250, light #FF231F7C.
- **Tapping** opens MainActivity with `ACTION_OPEN_PUSH` and the session id
  from notificationRouting.ts's rules (a `/session/<id>` url, else
  `sessionId`); `DeepLinks.offer` turns it into `DeepLink.Session`, which
  `DeepLinkEffect` hands to `onOpenSession` (the chat's).
- **Happy Cloud link pushes** carry exactly `kind: "happy.cloud.link.v1"`,
  `notificationId` and `url` in data, plus the visible title and body.
  Only `https://happybases.com/servers/<name>` or
  `happy://cloud/servers/<name>` opens, through `DeepLinks`: a kept server
  opens (its waitlist checks immediately), otherwise Your servers opens.
  The existing chat push formats are unchanged. A kept waitlisted server
  registers if the device allows notifications, even without a profile id;
  the server authorizes registration using the saved sign-in's bearer.
- **Background sends** (sync.ts's watchdog notifications,
  `push/BackgroundSendNotifications.kt`): MessageSender's watchdog fails
  rows unsent 30 s into the background; this observer of the store's
  outbox and `AppGraph.isForeground` schedules "Message not sent" with an
  inexact AlarmManager alarm (`BackgroundSendReceiver`) when the app leaves
  with unsent rows, cancels it on return or once they are sent, and posts
  "Message failed" when rows fail with `MessageSender.BACKGROUND_FAILURE`.
  Both go on the `default` channel and open the app.
- **Settings › Account's push rows** use `rememberPushRegistration(graph)`,
  Settings' `PushRegistration` over the same registrar and permission
  (pushRegistration.ts's getPushPermissionInfo,
  requestPushPermissionOrOpenSettings, getCurrentExpoPushToken,
  syncCurrentPushToken, removePushToken).

**Firebase is optional at build time.** There is no google-services
plugin: `app/build.gradle.kts` reads `app/google-services.json` and
generates the plugin's resources for the client matching each variant's
application id. Without a file or a matching client the app builds and runs
and push reports unsupported (no prompt, nothing registered). Firebase
doesn't start with the process: the manifest removes FirebaseInitProvider,
and `push/FirebaseStart.kt` starts it where push needs it, off the main
thread from registration (after the first frame) and in
`HappyMessagingService.onCreate` for a push that wakes a killed process
(`FirebaseStartTest`). Anything new that touches FirebaseMessaging calls
`FirebaseStart.ensure` first. Pushes arrive only if:

- the file has clients for `com.ex3ndr.happy`, `com.slopus.happy.preview`
  and `com.slopus.happy.dev` (happy-app's has all three);
- the Expo project above has that Firebase project's FCM V1 service
  account key (happy-app's Android pushes already depend on it; a
  different Firebase project needs its key uploaded to Expo);
- the device has Play services (otherwise unsupported, as FCM has no
  token there).

**An agent connection's own pushes** (`CloudPush*`, apart from the Happy
account's above): the FCM token goes to Happy's relay for a
`HappyPushToken[…]` (`HappyPushRelay`), which is registered with the server
(`PUT /v0/cloud/push/registrations/:id`, `CloudPushApi`). `cloudPushAccount`
says which connections register: a Happy Cloud server always, any other
server or paired Happy Agent only while its health says
`capabilities.pushRegistrations` (kept on the connection). A push names an
installation and a member, and is shown and opened only on a connection
that is both (`cloudPushConnection`, the same rule as iOS's): a sign-in is
its member and never `standalone`; a pairing is the member its daemon names
(`profile.userId`), on a standalone daemon the literal `standalone`, and
nobody at all until a bootstrap has said which (`memberRead`), so it then
registers nothing and matches nothing. Where more than one connection
matches, Happy Cloud's wins, then the open one, then the first.

An alert's words never show a Happy tag (`pushWords`): a
`<happy-artifact/>`, `<happy-user>` or other reference reads as its name,
from the matching running session's `ReferenceReader` (waiting at most
`PUSH_NAMES_MS` for names it hasn't read), else as its kind ("artifact").

An agent's alert carries its instance, member and agent in its extras, so
it can be taken away once the person writes in that chat
(`clearCloudPushes`, over `NotificationManager.activeNotifications`):
on a data-only `happy.cloud.push.clear.v1` push (the same five fields, a
fresh `notificationId`; never shown, no credential check, since it only
removes this member's own alerts), on the stream's private
`push.notification.cleared` (`{agentId, notificationIds}`; the ids also
find alerts shown before they carried their chat, by tag), and at once on
any send from this phone (`Conversation`'s `sent`). The relay sends a
push with an empty title and body as FCM data with no `title` or
`message` keys, which reaches `onMessageReceived` in front and behind.

After unpair the daemon holds no registration for this phone. Forgetting a
connection unregisters first (`beforeRemoval`), because a daemon keeps a
phone it was never told to forget. A registration sent is never cancelled
(the daemon gives every one a new version, and a removal naming an older
one removes nothing). One whose answer never came all the same (a timeout,
a dead process) leaves the binding marked `unanswered`, written before the
request: its farewell then registers once more first, the only way to hear
the row's version, and removes with that (`putFirst`; a pairing's record
keeps the relay token for it until it has the version). A farewell the daemon did not answer stays in the
encrypted ledger: a pairing's with that pairing's own route to its daemon
(`CloudPushFarewellRoute`, with that relay token the only capabilities the
ledger ever holds, and only until delivered), asked again at launch, on foreground, when the
network returns and on a backing-off timer, until the daemon answers or
the registration would have expired; a sign-in's without any credential,
until the same member signs in again.

Who is asked for the permission, and when (one ask each, never two):
a Happy account at every foreground while the system would still show its
prompt (`PushRegistrationEffect`); a Happy Cloud server from its
onboarding's notifications gate; a paired Happy Agent or a server of one's own
that registers, once, when its home is on screen and the system was never
asked (`PushPermissionPromptEffect`, `asksForPushPermission`; iOS asks at
the same moment), and a yes registers at once. After any answer only
Settings › Notifications asks. Before Android 13 there is no permission to
ask for: the phone registers as soon as it is connected.

## Time zone and language

happy-ios docs/SERVER-SIGN-IN.md "Time zone and language", ported. A
computer whose health says `capabilities.userEnvironment` is told this
phone's environment (happy-agent API.md, "User environment") by
`PUT /v0/environment`, so its agents know the person's time zone,
languages, clock, first weekday and calendar.

- `deviceId` is expo's InstallationId, the same one the push exchanges
  send, from one shared instance (`AppGraph.installationId`). `deviceKind`
  is `tablet` at a smallest width of 600dp and `phone` otherwise.
- `hourCycle` follows the system clock setting (`h23` or `h12`). A field
  the API can't take is left out, because one bad field refuses the whole
  report (`UserEnvironment.of`).
- The open connection's computer is told when it is opened, when the app
  comes back to the foreground, and on `ACTION_TIMEZONE_CHANGED` and
  `ACTION_LOCALE_CHANGED` (`UserEnvironmentRuntime`). It is told only when
  the report differs from what that computer was last told. A failed
  report goes again at the next trigger, and a 404 stops the reports.
- Sends name the device only once the computer takes reports, because an
  older one refuses the whole send (`UserEnvironmentReports.sendingDeviceId`).

## Last active device and location

Everything here is behind health's `capabilities.userLocation`
(`ConversationFeatures.userLocation`): without it nothing is sent or shown.

- Viewer heartbeats that say `active` name `deviceId`, the environment
  report's own (`sendingDeviceId`), which makes this the person's last
  active device.
- **Settings › Location** (`ui/connection/LocationSettings.kt`), after
  Privacy. "Share device location" is this phone's, per server, off until
  turned on, and the only place the system's prompt comes from. "Show my
  location on my profile" is the server's `profileLocation`.
- **Only the lightest reading** (Steve: "do not request bg location tracking
  only the most light one"): `ACCESS_COARSE_LOCATION` alone, never the fine
  or background permission, a location service, geofence, subscription or
  timer. `DeviceLocationTest` reads the merged manifest for it.
  `AndroidDeviceLocation` takes one reading from the system's
  LocationManager (network, then on Android 12+ fused and GPS), never Google
  Play services, and sends nothing without an accuracy.
- `LocationSharing` reads as the switch is turned on and as the app comes to
  the front if the last report is over 15 minutes old, for the open server.
  Turned off, or the permission gone (a one-time grant's end included), the
  server gets `DELETE /v0/environment/location`, kept on disk and asked again
  until answered; a permission given back turns nothing on. A 404 to a report
  is a server that doesn't know the phone: its environment is told again
  first.
- A profile's **Time and location** (`PersonEnvironmentRows.kt`) shows only
  what is known, says how a place is known, and coordinates only on one's
  own. Never log or count a location.

## Purchases

No RevenueCat SDK: Play Billing plus RevenueCat's REST API with the public
Google key (`EXPO_PUBLIC_REVENUE_CAT_GOOGLE` or `-Phappy.revenueCatGoogleKey`;
empty means nothing is sold and nothing calls RevenueCat). The legacy SDK and
its paywall dialog are gone; their old caches (`purchases` preferences, the
SDK's own) stay on disk, unread.

- `AppGraph.subscription` (`Subscription`) is the one purchase-state owner:
  the customer (the install's own anonymous id, kept on the phone; no Happy
  account, sign-in or analytics id ever touches it), `pro`, what is on sale (`offer`:
  the current offering's monthly package only), buy, the launch/foreground
  sweep of unfinished purchases and Restore. `pro` comes from the last
  RevenueCat answer (`ProPass`, cached 24 h), never from the offering, and
  honours any product granting `pro` (older annual or lifetime too).
- A purchase belongs to whoever it was bought for: Play's
  `obfuscatedAccountId` is the customer id itself, so every phone on the
  Google account reads it. At launch and foreground an active subscription
  naming a customer makes it the install's (`adopt`, no restore). Only a
  user's Restore moves one to another customer (`restored`), except the one
  restore a new version makes of a subscription that names no one
  (`migrate`, once, only without `pro`).
- `AppGraph.offers` (`Offers`) is the one offer presenter, drawn by the one
  `OfferHost` in `HappyApp`: voice's welcome and used-up sheets. One sheet
  at a time; `ask` answers Start (the welcome's only), Pro
  or Dismissed. Support Happy is a pushed page, not a sheet (`SupportRoute`,
  `SupportScreen`; a Happy account's Support us and an agent connection's
  boba row, which is that page's only Support us): "Pledge <price>/month"
  over Subscribe, always there and greyed out while nothing is on sale,
  then Restore Purchases and Manage subscriptions as quiet links.
- Grants are client-side. The server checks no subscription, and no call
  asks the relay server for voice time.
- Debug builds treat About's Support row as Pro, as RN does; that grants no
  voice.

See `docs/agent-voice-call.md` at the repository root for the month rule,
grace and identity.

## Voice

Every call, an agent connection's or a Happy CLI account's, is
`AppGraph.calls` (`call/`, `ui/call/`); see the scope above and
`docs/agent-voice-call.md`.

`vendor/elevenlabs/UPSTREAM.md` records the pinned MIT source archive and the
audio lifecycle patch. LiveKit owns audio focus and device routing; call mute
never changes global microphone mute. Room cleanup completes logically before
stop returns, and LiveKit's audio thread releases OS focus asynchronously.
Verify focus, recording and communication mode on a device after changes.
`testDebugUnitTest` includes the SDK's lifecycle tests as well as app tests.

## New files in diffs

A new file is drawn as the file, as desktop draws a created one: syntax
colour and line numbers, no `+` markers, tint or `@@` bars
(`DiffFileBody.listing`), under a NEW +N header. A Write's card and screen
name the file in their title bar, so NEW +N ends that bar
(`NewFileBadge`) and there is no second header. Whether a file is new comes
from what the caller knows (git status, a `file_diff` or Codex `add`, a
Write) and is passed in. It is never read off the rows: an empty file that
gained lines is all additions too, and git calls it modified.

## Attachments and images

- **Transfer** (`attachments/`): apiAttachments.ts over OkHttp. Local
  storage is PUT/GET back to the server with the bearer token (only when
  the URL is the server's); S3 is a presigned multipart POST (policy
  fields, then `file`) and a presigned GET with no Happy headers. Every
  failure is an `AttachmentDiagnosticError` whose message and diagnostic
  went through attachmentDiagnostics.ts's redaction, so they can be logged.
- **Crypto**: blobs are `encryptBlob` (secretbox, nonce || box) under the
  session's blob key, `deriveKey(dataKey, "Happy Blobs", ["session"])`
  (`SessionBlobKeys`, from the stored wrapped data key).
- **Sending**: the composer's images are normalized at pick time (upright,
  long edge ≤ 3072, JPEG 0.92, `<stem>.jpg`, ≤ 10 MB − 40 so the encrypted
  blob fits), uploaded on send (`prepareAttachmentSend`: flavor and rig
  policy, then upload; a failed image is counted, not fatal), and handed to
  `ChatActions.send(..., attachments = fileEventRecords(uploaded))`, which
  queues sync.ts's `file` session events ahead of the text.
- **Picking**: the add button and the conversation's [+] open the
  attachment sheet (`ui/attach/`), Telegram's ChatAttachAlert ported with
  its numbers (`research/attachment-menu.md`, pinned by `AttachSpecTest`):
  a gallery of recent photos and videos read from MediaStore
  (`attachments/MediaGallery`, so the app asks READ_MEDIA_IMAGES/VIDEO as
  the sheet opens; Android 14's partial access lists what was chosen and
  offers Manage), numbered multi-select, a caption that is the draft, and a
  File tab (Browse through the system picker, the system photo picker as
  files, Paste, and the files sent from here before, `RecentFiles`). A
  cell's picture opens the preview, whose top-right check picks the one in
  view and whose foot holds the caption, Send and the photo's Crop and Draw
  (`ui/photoedit/`, Telegram's crop and brushes, `AttachEdits`: the edited
  JPEG is what the grid shows and what goes); its check picks, through the cell's 48 dp top-right corner
  (Telegram's `checkFrame` is the 42 corner). No Telegram blue: the checks,
  the confirm pill and the selected tab take the composer's send colours
  (`AttachColors`: text filled, the surface on it). The
  caption bar's Send sends the picks with the caption at once (gallery
  photos as their thumbnails, read after). The header's far end holds the
  confirm pill (a check and the count): it sends nothing. The picks are
  copied into the cache (`AttachmentStaging`: photos normalized as below,
  the rest as they are, three at a time), put in the composer with the
  draft, and the sheet goes and the composer takes the keyboard (iOS does
  the same). The caption bar is drawn as the chat's composer (its glass
  pill, corners, type, placeholder and send circle, without + and the
  model chips); it grows to five lines, then scrolls; the in-sheet camera's tile stops at the foot bar's top, so it
  never covers the caption over the keyboard. A photo the camera takes lands
  at the grid's head picked, the first opens the preview, and Back returns
  to the camera with its shots in a strip and their count by the shutter,
  as Telegram-Android's camera does; there is no Use Photo. The camera keeps one zoom
  request in flight (`PhotoZoomRequests`, a pinch's latest queued) and
  never ramps the ratio per frame, and Samsung captures without zero
  shutter lag (`photoCaptureMode`): there a ZSL session's preview froze
  once a zoom crossed onto another lens (an S22 at 2x). What a chat offers is `AttachAccepts`:
  a Happy Agent conversation takes photos, videos and files (as the
  agent's attachments, below; to a computer before happy-agent
  v2026.11.6-preview.4, pictures inline and the rest written into the
  agent's workspace first, `conversation/WorkspaceUploads`, as iOS does); a relay session takes
  pictures only, since happy-cli reads only images from `file` events,
  unless a rig v1 policy lists more. No thumbhash on Android, as on
  happy-app native.
- **Showing**: `file` tool rows render `FileMessageView`, which downloads
  and decrypts on demand through `AttachmentTransfers` (50-entry LRU of
  decrypted blobs, one download per ref).
- **Happy Agent attachments** (happy-agent API.md "Attachments", the same
  on Happy Cloud; iOS sends them alike): a message's pictures and files go
  as `file` blocks naming uploads, never their bytes.
  `conversation/AttachmentUploads` hashes each file first; up to 8 MiB it
  goes in one `PUT …/attachments/:sha256`, a larger one asks where its
  upload stands (`Content-Range: bytes */size`) and sends the first missing
  range 8 MiB at a time. A broken connection or a `5xx` waits, asks again and
  goes on from `received`; five failures in a row without a range taken fail
  the send, whose Retry resumes it (the digest and attachment ID stay on the
  `OutgoingFile`). A file uploaded before is asked after (`bytes */size`) on
  every try and sent again where it is gone, since an unsent upload expires
  after 24 h; a send refused `attachment_not_found` does that once more under
  the same message ID. Past the request limit (`400`) the upload is deleted
  and sent again once; `409 hash_mismatch` fails. A `404` on a send's first
  upload is a computer without the route (`AttachmentRoute`, per connection,
  forgotten after 10 minutes as on iOS): its sends go the old way. The sender's bytes are kept in the
  connection's `MediaLibrary` under `attachment/<agentId>/<sha256>`, so it
  never downloads its own. A message's `file` blocks are `MediaRef`s with
  `attachment` set (`Block.File.ref`): pictures and recordings flow under its
  words as tool media do (thumbhash first, read a range at a time from
  `…/attachments/:sha256`, in the viewer and the agent page), other files are
  cards. A `404` there is a file no longer available: the tile's failed glyph.

### Conversation media and the viewer

An agent connection's conversation lays pictures out with
`conversation/MediaFlow` (iOS's `MediaFlow` and `MediaLayout`): pictures
flow together, recordings follow each at its own box (≤ 380 × 320, never
enlarged), and a person's message shows at most four photos, the fourth
reading "+N". A recording's tile is its first frame, or its thumbhash
first, under a play circle with its length in a pill. The frame and length come from
`artifacts/VideoProbe` over a `RangedSource` on the tool-call media route
with `Range`, held per screen by `ConversationMediaStore`.

One viewer, `ui/conversation/PictureViewer` (iOS's `PictureViewController`),
serves the conversation and artifacts (`ArtifactViewer` is an adapter). It
pages through every picture and recording of the conversation, oldest
first (`ConversationViewing.entries`). A picture rests at its own size,
fitted to the safe area and never enlarged (`PictureViewing.fitted`).
Which gesture wins is `PictureViewing.decide`: zoomed pans, a whole picture
pages across and is dragged away up or down. A recording plays in its page
(`VideoPage`). The position reads "N of M" for TalkBack only, as iOS has it
for VoiceOver (`message.mediaPosition` in happy-app's catalogs).

Every file can be had as a file, from one action set on both platforms
(`MediaExportAction.offered`, iOS's the same, in the same order: Share…,
Save to Gallery, Save to Downloads, Copy Image for a picture, Copy Text for
a text file by type or name). It is reached from one control,
`MediaExportButton` (the share glyph, "Share and save"): the viewer's top
left, `FileScreen`'s bar (a computer's file, a relay session's, a
presented file shown in the app), a vault file's bar, an artifact's bar for
a document, a 3D model or a file the phone can't show, and every row of
the artifact's Files sheet (More → Files, `ArtifactFilesSheet`, desktop's
`ArtifactFileList`: every file of the version on screen); a file card in a chat or a channel has it at its end,
and a hold on a card or a tile opens the same menu. Save to Gallery and Save
to Downloads copy into shared storage under a Happy folder through
MediaStore (before Android 10 the storage permission, asked on the first
save, `WRITE_EXTERNAL_STORAGE` up to SDK 28); Copy Image puts a content URI
of the file provider on the clipboard, Copy Text the words. Every one reads
the whole file first (`FileExport.stage`: the computer's media and
attachment routes, a channel's file, an artifact's or vault's file, a
computer's file), never a preview.

A picture opens out of its thumbnail and closes back into it, as
Telegram's PhotoViewer does. A thumbnail that opens the viewer carries
`Modifier.viewerOrigin(key, radius)`, keyed as the viewer keys the item
(a chat tile by its cache key, an artifact file by
`ArtifactMedia.resourceId`). It says where it is on the screen in
`ViewerOrigins.Shared` and draws nothing while it is `hidden`. The viewer
lays the picture out at rest and scales, moves and clips it there
(`PictureViewing.flight`), so it starts from Coil's memory copy of the
thumbnail (`rememberMemoryImage`). It hides the thumbnail only once its
dialog window has focus. It closes into the thumbnail if that is on the
screen, by tap, back or a drag, and otherwise fades. Then it waits for the
thumbnail to draw again (`ViewerOrigins.drawn`) before it goes, so there
is no hole. A recording neither flies nor hides its tile.

A file's own screen (`ui/files/FileScreen`: a workspace file, or a relay
session's) shows desktop FilePreview's pictures and recordings itself, by
extension (`isPicturePath`, `isVideoPath`), not as "Binary File". A picture
rests fitted to the rest of the screen, never enlarged, and zooms in place
(`PageZoom`, as a viewer page); a tap opens the viewer. A recording plays in
`VideoPage` without the viewer's motion, on its first frame until played.
Both are read whole: the agent's `file` route has no ranges to stream.

A tap on a kept recording's play button plays it as soon as its first
playable range is on the phone (iOS 42121e99e, `VideoOpening`). The
retriever reads the header through the same ranged source the player
reads. Until then the play glyph is a small spinner (`MediaRingState.Starting`:
0.7 of a circle, a fifth of the disc across, turning every 0.8 s), and the
rest of the file reads on behind. A second tap while it spins gives up.
This applies to the chat's tiles and the agent page's grid.

### 3D models

A 3D model (desktop's 28 extensions, `ModelFormats`: glTF/GLB, STL, OBJ,
PLY, FBX, 3MF, USD/USDZ, STEP/IGES/BREP and the rest, up to 100 MB) opens
in `ui/files/ModelViewer` wherever a file shows: `FileScreen`, a vault
file, a chat's or channel's attachment, an artifact whose entry is one.
It is desktop's viewer itself, not a port: a WebView on the app's asset
origin (`WebViewAssetLoader`, nothing from the network, no file access,
no navigation) runs three.js and desktop's own `modelScene.ts`, copied
verbatim into `app/src/main/modelviewer/src` with `page.ts` as the
bridge (`HappyModelHost.postMessage` up; `happyModel.open/look/reset`
down; the bytes served from memory at `/model/model`). CAD reads through
occt-import-js in a worker, which is most of the ~10 MB of assets; a
native renderer (Filament) reads only glTF. After changing anything in
`src`, or to take a newer desktop `modelScene.ts`, run `npm ci && npm
run build` there and commit `app/src/main/assets/modelviewer`; keep the
desktop files unedited. Under it is desktop's tool bar, 48 high: Surface,
Lighting and Background pickers, turntable, circling lights, Reset view;
the stats ("5,040 triangles") join the bar at 480 wide, and on a phone sit
on a surface pill at the frame's top start. Without a WebView (Robolectric)
it says the file could not be opened. Debug `ReferencesFixturesActivity`
with `fixture.scene model` (and `model.file` for a file in the app's
external files folder) opens one.

### Conversation turns

Each run of a Happy Agent conversation is a turn, drawn as desktop draws it
(iOS 7f6355041). A tool call is one line in plain words:
`ui/conversation/ToolWords` ports desktop's `toolVerb` / `humanizeToolName`
/ `toolGlyph`, so it reads "Shell ls", "Edit x.ts +3 −1" or "Explored a.ts",
in the present tense while the call runs. `ui/chat/ToolView` is not used
here. Once a run has `endedAt`, `Conversation.derive` adds a
`ConversationRow.TurnEnd` ("Completed in 12s", light 12/16 italics).
`conversation/TurnFold` then folds the turn behind a `Trace` row ("View traces · N tools"). Folded,
the turn keeps the person's words, the answer, file edits, media, artifacts
and failures. `Conversation.toggleTurn` opens or folds it, and
`FoldHold` in ConversationScreen keeps the trace row where it was on screen.
Words are in `strings_turns.xml`.

**Always use bubbles** (an Appearance switch kept on the phone,
`AlwaysBubblesSetting`, on unless turned off, as iOS's; off draws the chat
on the plain page). `ui/conversation/AgentBubbles.kt` draws the agent's
words, and cards that are its reply, in another person's bubble
(`PeerSpec`), and its work (tool lines and sections, traces, thinking,
notes) in quieter bubbles of their own: flat, outlined, greyer
(`AgentBubbleSpec`, iOS `QuietBubbleLayout`; change both together), as wide
as what they say but for a live section. Words and work each make their own
runs. `AgentBubbles.of` moves how the turn ended to the foot of its answer's
bubble, at the start of the time's line, for display only: the state keeps
its `TurnEnd` row. The page is the channels' wallpaper. A question, a
failure and a message that can't be shown are in the words' bubble too, so
everything the agent says starts at one edge, the composer's. Words stop
36 short of the far side (`PeerSpec.opposite`), as the reader's own do;
work, cards and attachments may reach the composer's other edge
(`PeerSpec.far`), so a running call's line is as wide as the composer. In the Chief of Staff's own
conversation its face (28, round) is beside the last of its bubbles, which
all start after its lane (48 in); a column under 380 wide has neither
(`AgentBubbleSpec.faceWidth`, iOS `AgentReplyLayout.faceWidth`; change both
together). No other agent's face shows.
A finished activity's card (`ConversationRow.GenUi.activity`, the `python`
call's) and an artifact's (`ConversationRow.Artifact`) are cards of their own
in no bubble, never a card in a card, with no time (`AgentCardLane`, iOS
`AgentCardLayout`); any other Gen UI card stays in the words' bubble.
Pictures, recordings and files an agent shows are in no bubble either
(`AttachmentLane`, iOS `attachments`): they stand on the wallpaper under their
call's line, which keeps a quiet bubble of its own.

**Tables in the agent's bubbles** are cards of their own (`TableCard`, iOS
`MarkdownLayout.tableCard`): each parts the message's bubble (`WordsStack`),
8 from what is over and under it, starting at the bubbles' edge. One too wide
scrolls whole across the pane, edge to edge, so that row takes the pane's
width and finds the content column in it (`WindowLayout.contentColumn`). The
foot is in the last bubble, alone there under a table that ends the answer.
A quoted table, and every table elsewhere, stays a bordered grid (`TableBlock`).

**No copy buttons**: no message, code block, quote or turn end has one.
A hold offers Copy and Select.

**Group tool calls** (desktop's tool sections, an agent connection's
Appearance switch kept on the phone, `ToolCallsGroupedSetting`, on unless
turned off; off draws every call as its own row exactly as before).
`conversation/ToolSections` turns each run of one-line calls between two
of the agent's other rows into one `ConversationRow.Section`, keyed by its
first call, after `TurnFold`; a call with media or an artifact keeps its
row and breaks the run. Live (a call running, or the agent working with
nothing after it), the line is the latest call; ended, "Read 3 · Explore
2 · Edit · 3m 12s" (`ToolWords.kind`, at most four kinds then "+N more",
the kinds cut before the duration, no duration under a second); a run of
one call stays that call's line. A section seen ending stays ended
(`Conversation.sectionsEnded`); a turn's end ends all of its sections, so
a stopped turn never spins. `ToolSectionRow` draws it as `ToolLine`'s 32
in every state, all textSecondary (failures and edit counts too), and a
new call or the summary replaces the line letter by letter
(`ArrivalSpec`, desktop's ArrivingText: each character drawn from the
text's own layout, only alpha, rise and scale moving). Under the switch a
file edit folds with its turn, a turn watched to its end keeps its rows
with "Hide traces" above how it ended (`TurnFold`'s quiet, desktop's
settling turn) so nothing above moves, View traces shows every call of
the turn as its own row, and a question answered before the chat showed
it is one grey line (`AnsweredLine`); one that settled on screen stays its
card. `ToolSectionsFixturesActivity` (debug) runs it over a scripted
computer.

A tap on a tool line opens the call (`ToolCallRoute`, `ToolCallScreen`;
iOS ToolDetailViewController, 1575b41b8). It is titled with the line's
subject, under a header card (kind, tool name, status pill), then what the
call did from its `presentation`: a command in the terminal panel
(`CommandView`), an edit as each file's diff drawn from the hunks as sent
(`ToolPatch` builds a patch for DiffFilesList; each file opens alone with
`file` set), a look around as its steps, a search with its sources. A call
without one is read from its vendor's arguments (`conversation/ToolCalls`:
`ToolKind`, `ToolPlan`, `ToolSubagent`, `ToolMessage`) and otherwise shown
as fields (`ToolValue`: priority keys first, long strings as blocks,
nested past depth 2 as JSON). Then the review, if the call crossed it, and
the raw JSON, folded. The chat's copy may lack the raw data (history read
with `omitToolData`) or have it cut at 32 KB (`ToolData`); `ToolCallModel`
then reads that run once more whole (`ToolCallReader`). Words are in
`strings_tool_detail.xml`. The agent page's "Changes" row opens the
workspace's own Git changes (`WorkspaceChangesRoute`, `WorkspaceGit` over
`/v0/workspaces/:id/git`, `file-revision` and `file`); five files or fewer
open whole.

A person's message shows whole; only a ludicrous paste, past seventy
lines of its own text whatever the screen, folds the same way (`UserFold`
in ProseViews; iOS c52fd2842, 3928f0f21). `Prose.cut` counts the laid-out
lines, so the cut is decided while composing and not after measuring. Code
and tables count their own lines. The bubble shows the lines up to the
seventieth line's foot, then "Show full". If that line is inside code, the
cut falls at seventy lines of text height. A tap on the bubble calls `Conversation.toggleMessage`
and flips `ConversationRow.User.opened`. `FoldHold` keeps the row above the
message in place, so the bubble opens downward.

A `user` message whose `metadata.senderAgentId` is the agent's own was
written by nobody: a goal's continuation, a message the agent scheduled for
itself, a pipeline run's result. It is never the person's bubble
(`ConversationRow.SelfNote`, `SelfNoteViews`; desktop #156). It is one
quiet line, its `senderAgentExplanation` or "Message to itself", whose
words open under it on a tap. With `metadata.pipelineRun` it is a card
drawn from that alone: the run's state glyph and colour, the pipeline's
name over its version and how it ended, the cluster's `summary` as sent
(never parsed, nor the sentence). A tap opens `PipelineRunRoute`, which is
when the run is read. A run's result still `pending` isn't drawn: the
cluster may withdraw it. The kept history keeps both fields (version 3).

A code block or quote has no copy button. `proseSpans` marks inline code with `INLINE_CODE`. A long
press on that code selects the whole span, both in place (`SelectionStart`)
and in the lift's Select (`LiftSelection`).

A held message lifts over the chat (MessageLift). Only the header and the
transcript blur (`liftBackdrop`). The veil stops at the composer's top
(`liftClear` sets `MessageLift.clear`), so the input stays sharp and
undimmed. The lifted message and its menu keep 10 above the composer. The
light veil is white at 0.6, so the chat reads frosted white, not grey; the
dark veil is black at 0.6. A card's shadow (8% black, 12 blur) and the
menu's 4 elevation part white from white without shading the composer.

A finished agent conversation makes no sound, as on iOS: only desktop has the
completion chime and its setting (`happy-desktop.completionSound`). Don't port
it. Sounds here are a person's message (`HumanSound`) and a dropped call
(`CallDropSound`).

The composers' primary button is one button that changes its glyph
(`PrimaryGlyph`, iOS `AgentInputPrimaryGlyphMotion`). The glyph going away
shrinks to 0.5 and fades while the new one grows in, over 0.2 s; Reduce
Motion keeps only the fade. The relay chat's fill changes over the same
0.2 s. A stop that fails shakes the button in both chats (Shaker.tsx). The
Happy Agent field's placeholder is iOS's "Type a message ..."
(`session_input_placeholder`).

Composer pictures come and go as on iOS 8eed293c9 (`PictureStripMotion`):
one added grows from 0.2 and fades in, one taken out shrinks to 0.2 and fades
where it was while the rest slide, over 0.4 s on the (0.38, 0.7, 0.125, 1)
curve. Both strips use it (the Happy Agent composer's and `AttachmentStrip`).
A lazy row never redraws an item it is taking out, so `PictureStripFrame`
draws the leaving picture itself, under the row at its last place. The strip
records a picture as leaving during composition, so it shows in the same
frame the row drops it. The picker hands over its own list, which it changes
in place, so the strip keeps a copy to compare against. The last picture
keeps the strip open until it has gone. Pictures already there when the
composer is made arrive without animating.

On a phone held upright, the attach sheet grows out of the + and goes back
into it (`AttachMorph`, iOS `morphIn`/`morphOut` from 8eed293c9 and da11ed4af).
The composer marks its + with `Modifier.attachButton(rememberAttachButton {
glyph })` and passes it to `AttachSheet`. When the morph takes the +, it hides
the button and draws the glyph on the morph, and gives the button back only
once the sheet has gone. The sheet is clipped to a rounded rect that runs from
the button to the sheet: the centre on one spring, the size on another, and
the corners over 0.2 s. The page and the sheet's ground fade in over 0.2 s,
and the glyph fades out over 0.15 s. On the way back the page fades out over
0.12 s, the glyph returns over 0.22 s, and the ground goes last, so the +
alone lands on the button. iOS gives its springs as damping plus duration;
these use the same damping ratio, at the stiffness that settles in that
duration. Tablets, landscape and Reduce Motion slide the sheet up as before.

A Happy Agent picture on its way to the computer wears Telegram's ring in the
bubble (`UploadRing`, iOS 5ac4296c2). The tile is dimmed, with a dark disc
and a white arc for the share written; the arc turns while it fills. Its cross
takes that picture out (`Conversation.removePicture`, iOS `removeAttachment`):
the write in flight stops and the rest goes again under the same id, and a
message left empty is taken back. The share comes from the request body as the
transport writes it. `BodyProgress` in the coroutine context gets each chunk:
an attachment's own upload reports its bytes, and an inline send's
`UploadRanges` finds where each picture's base64 sits in the body, so
`UploadBoard` can hold a share per picture. Before any bytes go, the arc is
short and turning. Once the computer takes the message, every ring fills and
then shrinks away. The photos are movable content: a message of pictures alone
comes back captioned "Attached images.", and moves into a bubble without its
rings starting over.

Presented chat media is kept on the phone for good (`media/`, iOS
ba7b68346, after Telegram's MediaBox). Each agent connection has a
`MediaLibrary` beside its kept catalog (`<connection>.media/` in no-backup
storage), and it goes when the connection does. A file is kept under the
SHA-256 of its ID (`tool/<agentId>/<toolCallId>/<index>`). While it arrives
it is a `.part` file with holes plus a `.part.meta` record of the ranges held,
so a download resumes after a relaunch. `MediaDownloads` reads one file a
range at a time over the media route with `Range`: 1 MiB chunks for a whole
file, and a player's range first (256 KiB). At most two automatic downloads
run at once; a tap or a player goes past them. Three failures in a row, or
one 4xx, mark the file failed until the next tap. `KeptMedia` connects a
conversation to its library: photos and small files read themselves as they
show (`MediaAutoDownload`, Data and Storage), and anything else waits for a
tap on its ring. Tiles draw `DownloadStatus`: the ring (`MediaRing`, the
same component as the upload ring) shows an arrow, progress or retry, and a
recording's ring is its play button. A size badge in the top-left corner
shows a recording's length over "1.2 / 8.4 MB". A recording streams through
the library (`MediaStream`), so what was played is kept. Clear Media
empties the library. `rememberKeptMedia` builds a `KeptMedia` for a chat and
for its agent page, whose shared grid reads and rings the same way. A file
card's chip is `FileStatusChip`: a blue ring with the arrow or progress
until the file is here, then its glyph, with the size or "1.2 / 8.4 MB" in
the detail line; the chip's tap reads or pauses, and the card's tap opens.
An artifact's own files go through the same library under
`artifact/<artifactId>/<version>/<path>` (a numbered version never changes),
with no automatic rules: opening it reads it. Gallery and document tiles
draw `MediaStatus`. Happy accounts keep attachments in a library of their
own (`legacy-media/<publicId>/`, removed on sign-out): plaintext once
secretbox has checked the MAC, and a sent picture is kept at upload, so the
sender never downloads it. A legacy download is one request with progress
from the body; it can't pause.

### Chat components

Chat onboarding is deferred. Future widgets belong in Settings, top-level
MCP-app-like tools, or a general Card/Button/Text/Column UI system. Historical
widget and quick reply tool calls use generic tool rows; durable questions
and permission options remain supported.

### Context meter and usage ring

Under an agent connection's composer, `ui/conversation/ContextMeter` draws
desktop's ContextMeter as iOS does (083c30df4). It is a 64 × 4 bar in a
20 dp row under the pill, its end under send (`ComposerViewport`'s
`meter` slot; the one-row composer has none). A tap shows "42% 84k/200k"
for 4 s, and a hold shows it while held. The bar is coloured only near
compaction. `conversation/ContextGauge.derive` reads it from
`ConversationState.context` (the bootstrap's `context`, then each
`agent.context.updated`, applied without deriving rows) against the
window in `ModeCatalog.windows`. Before the first measurement it shows
the selected model's window. There is none while history is read or
before new work is made.

The model chip wears desktop's usage ring while the selected account
runs low (`AccountUsage.warning`: the week before the session, under 25 %
low, under 10 % or blocked critical) and reads the warning out.
`AgentSession.usage` (`AgentUsageSource`) reads `GET /v0/usage` while a
chat shows, and again on `provider.usage.*`, `config.updated` and each
reconnect. It keeps following for 30 s after the last chat goes. Words
are in `strings_context_meter.xml`.

On Happy Cloud the same source also reads each connection's
`/v0/account-usage` (`AccountUsage.cloud`, desktop's
`happyAgentComposerModelCloudProject`): a provider's week and session are
its pool's, each resetting with the next counted account, and
`AccountUsage.accounts` lists the accounts it routes through. The model
list's heading always shows a pool's week left (desktop's dial), and the
accounts panel lists each account under the windows, "Steve · Max" with
its week left, or Signed out / Paused. Picking one account to pin a chat
to is not offered on the phone.

A heading never says a name twice (desktop's `accountLabelOf` and
`omitSoleAccountName`): each connection carries its pool (`CloudPool`,
Team or Personal for Happy Cloud's own, else the connection's name) and
goes under the family it serves (`ModeCatalog.family`: Claude, OpenAI),
so Claude Code's connection reads "Claude", and "Claude  Team" only
beside another Claude pool; the accounts panel lists the pools by those
names. A computer's account is left off its heading when it is called
what its service is (`headingAccount`). The list's notice stands on the
panel's text margin, as its headings and windows do, not under a check.

### One-row composer

The chat's composer is one row when the full card with one line would
leave the transcript under 120 dp between the bar's foot and the card
(iOS ac81745ac, `ChatScreenLayout.compactBelow`). That is a phone held
sideways with the keyboard up. It is also one row wherever the card
can't fit at all. The decision comes from the card with one line, never
from the card as it is, so typing and going to one row can't undo it.
It is read where the keyboard rests (`keyboardPadding`), not mid-drag.
The row is [+], the field (two lines, then it scrolls, with the expand
button), the chips and send. The buttons stay at the row's foot as the
field grows. Android keeps the chips in the row rather than behind iOS's
options button: a sideways phone has the width for them.

### Full-screen editor

Past the lines the card shows (eight, or the one row's two, measured at
the field's width without the button), the composer offers Telegram's
expand as iOS does (efea2b139): send's size, centred over send, as far
from the card's top as send is from its foot, and the words wrap clear of
it. In the one row it stands at the field's end. It fades in over 0.1 s.
It opens `ui/conversation/ComposerEditor` over the chat: the same draft,
caret where it was, from the top inset to the keyboard, with the collapse
button 8 in from the top end. Collapse or Back hands the caret back, and
the composer takes focus before the editor fades out so the keyboard
stays up. If the keyboard was put away first, it stays away. It is drawn
in the chat's own window, not a dialog, so the keyboard never drops as
focus moves between the two fields. While it is up, the chat under it is
out of TalkBack's tree. Compose text has no exclusion paths, so every
line keeps clear of the collapse button, not only the first two.

### Pasting a picture

The agent composer's field carries a content receiver
(`Modifier.contentReceiver`), so a copied picture offers Paste in the
field's own text menu and attaches as a waiting picture, as iOS's
`AgentInputTextView` does. A keyboard's inserted image takes the same way.
The picture is what was meant: its name or address, often copied with it
as text, is dropped. Copied text alone pastes as words. Pictures go
through `ImagePicker.receive`, so they get the same room check and
normalization as the photo picker.

### Model and effort chips

The composer's label slot holds two chips, as iOS does (e2238fdc4,
083c30df4): the model (bold) and its effort (`ConversationModelChips`).
When both don't fit, only the model gives way: its name is cut and the
effort keeps its width (iOS `AgentInputCardLayout.middle`).
Each opens its own list (`ui/conversation/ModelPicker`), in Android's
menu card instead of iOS glass. The list's trailing edge sits on the
chip's, 10 dp above it, and it opens scrolled to the checked line.
`conversation/ModelMenus` builds the model list from `ModeCatalog`'s
providers: one section per `group` the server sends (`/v0/config`'s
providers, `/v0/cloud/providers`' connections), titled with the group's
name, subscriptions first, then API keys, then plugins, in the catalog's
order within each; a provider without a group is its own section after
them, under its own name. Nothing is titled from a provider's type or
id. A section's accounts are its providers by their names; its heading
names the account it lists only when it has two or more, then its
readings and a chevron. No heading draws a picture, a plugin's group's
included (Steve): the plugin's picture is for Add's row, its model
checklist and Settings' Plugins list. On
Happy Cloud the picker keeps the team's own endpoints and the config
providers of a `plugin` group beside the connections
(`ModeCatalog.withConnections`), and reads again on `plugins.changed`
too. A hidden account or
model is left out unless it is the selection. A switched-off account is
listed dimmed, and its section opens on an account that works. A
selection that is gone, off or hidden gets a notice. The chevron
stacks that service's accounts over the list in place (same trailing edge
and bottom), each with its week reading and the selected one's windows.
Switching account keeps the model list up; any other pick closes it. A
touch outside, or Back, closes the accounts first.

A pick of another model runs at that model's default effort. The same
model keeps its effort, and an account switch keeps it when the model
runs it (`ModeCatalog.pick`, desktop's
`happyAgentSelectionModelUpdate`). Opening the model list asks
`POST /v0/usage/refresh` for the accounts it lists, then reads three
times 2 s apart (`AgentUsageSource.refresh`). `config.updated` and each
reconnect read `/v0/config` again (`Conversation.rereadCatalog`), so a
model hidden on the computer leaves the list while it is open. Words are
in `strings_model_picker.xml`.

Speed is desktop's Speed control. Its menu is the daemon's own
(`serviceTierOptions`, API.md `GET /v0/config`): the provider reference's
menu over the model definition's, as eligibility is per account. The effort
list ends with it under a Speed heading only when it has two choices or
more (`ModelMenus.offersSpeed`). Each choice shows the daemon's label and
sends its `id` unchanged as `mode.serviceTier` (`null` for the default
route, `"priority"`, `"ultrafast"`…). The client never makes a menu up from
a model's `serviceTiers`: an older daemon without the field gets none. On
Happy Cloud each connection's models take their menu from that connection's
`serviceTiers` in `GET /v0/cloud/providers` (`ModelChoice.servedAt`, read
with the catalog, so it never arrives late): Regular, then its tiers, in the
configuration's words or the server's own (`ServiceTierOption.label`); a
model it leaves out runs at Regular only, so no Speed. A server without the
field keeps the model's own menu. In the full model list a model whose
account offers Ultrafast wears a bolt after its name (Material Icons'
`Bolt`, `MaterialSymbols.Bolt`, read out as the tier's label); Fast, which
every GPT model has, gets none, and the chips never show one.
The effort chip reads "High · Fast" on any choice but the default. The
speed rides the mode like effort: the draft, each message, and the model
memory a new chat starts from (`ModelPreferences.startMode` restores a
remembered tier only while the account's menu still has it). A model or
account whose menu lacks the tier drops it (`ModeCatalog.pick`), and so
does a configuration change that takes it away (`reconcileTier` in
`Conversation.rereadCatalog`).

### Image loading

One Coil 3 `ImageLoader` (`ui/components/RemoteImage.kt`) for every
picture that isn't bundled: profile pictures by URL (`Avatar` with an
http(s) `imageUri`), markdown images (`MarkdownImage`), and attachment
thumbnails and file messages (decrypted bytes, keyed by ref). Coil because
it is Compose-first and coroutine-based, sizes decodes to the view,
brings the memory and disk caches expo-image gives happy-app, and plugs
into our OkHttp; Glide is View-first with an annotation processor, and a
hand-rolled loader would re-implement caching and downsampling. The
loader uses its own OkHttp client without Happy headers (these URLs are
third-party). Tests swap it through `LocalImageLoader` with coil-test's
`FakeImageLoaderEngine`.

A picture with a thumbhash shows it from its first frame (iOS 5ebfc1c0b).
`rememberThumbHash` decodes in place as the view is composed, from one
process-wide `ThumbHashCache` (256 kept, least recently used out, a hash
that isn't one kept as nothing). The decoder works its cosines out per
row and column. The picture dissolves in over it in 0.2 s
(`HappyImageLoader.FADE_MS`, iOS `ImageFade`). One from the memory cache,
or any under Reduce Motion, replaces it at once.

**The order pictures are read in** (`media/PictureQueue`, iOS's): a
connection's avatars, icons, stickers, document and chat pictures wait in one
queue, `AgentSession.pictureQueue`. Six are read at once, at most two of them
for pictures not on screen, and on Happy Cloud, whose reads share one HTTP/2
connection, 16 and six (`PictureQueue.reading`, as iOS measured); the visible go first, then in the order asked, by
where each is when a place frees. One read is shared per picture, a waiting one
nobody wants is dropped, and one under way that nobody wants gives its place
only to a visible one. What is kept in memory or on disk never waits. A
composable that reads one makes a `rememberPicturePlace()`, reads inside
`withContext(place)` and wears `Modifier.picturePlace(place)` until the bytes
are here; a read with no place counts as visible. A chat's kept picture waits
there a piece at a time (`KeptMedia`), its automatic download last. Recordings
stay out of it, a plugin guide's too (`AgentPictures.file`), as do Feed and
artifact covers, which have `FeedCovers`' own three at a time.

### Avatars

Anything without a picture wears happy-ios's shader placeholder
(`ui/components/avatar/`): `AvatarPlaceholder.index(seed)` (FNV-1a then
the Murmur3 finalizer, mod 200) picks one of 200 bundled WebP stills, and
`AvatarShader` carries the same row's parameters for the AGSL port of
happy-ios's Metal shader, so one seed looks the same on both phones. The
stills, their NOTICE and the MIT license of @craftedstudios/shaders are
copied from happy-ios, and `AvatarShaderTable.kt` is generated from its
Swift table, by `node tools/avatars/generate.mjs`; tests pin both
byte-for-byte to happy-ios, so change them there and regenerate. Keep the
NOTICE and license in `assets/avatar-placeholders/`.

Placeholders move only with Settings › Appearance › Animated Avatars on
(device-local, off by default), on Android 13+ (`RuntimeShader`), while
their screen is resumed, animations aren't removed and power save is off;
at most 32 at once on one shared Choreographer clock (`LiveAvatarClock`)
at `AvatarShader.FRAMES_PER_SECOND` (20), each at `AvatarShader.speed`
for its size (2× at 48 dp and under, 1.5× above), as happy-ios. Settings'
picture, its accounts card, settings search and the account menu's button
move only for an account without a picture or thumbhash of its own
(`AvatarPlaceholder.liveSeed`); the menu's rows stay still. Seeds follow
happy-ios: an agent connection is
`agent:<address>`, a Happy Cloud server its bare name (`acme`,
`HappyCloud.serverName`), a bot or task its own id, a project or quest its id. Agent
home's project folders read the wire's `avatar`: `kind: "image"` is
`/v0/projects/:id/avatar` over its thumbhash, `"home"` the home glyph,
anything else the placeholder (happy-ios still looks for a `url` the wire
doesn't carry).

Tasks, Happy Spaces and channels may wear an icon of their own (happy-cluster
API.md "Pictures of tasks, Spaces and channels", health's
`capabilities.entityAvatars`, `AgentSession.entityAvatarsAvailable`): the
wire's `avatar`, `{kind: "image", thumbhash, source}` or null, read from
`/v0/tasks|spaces|messaging/channels/:id/avatar` through `AgentPicture` over
its ThumbHash (`EntityIcon`). A task's replaces its owner's face on home and
in Activity; a Space's its layers tile in Artifacts' Spaces and on its opened
row; a channel's its # or lock on home. Without one they look as before.
Change icon… and Remove icon (`strings_entity_icons.xml`, desktop's words in
every language; the system photo picker's square JPEG) sit in a task's held
row (`TaskIconActions`, not a draft's), a Space's ⋮ for its managers
(`SpaceMenu`) and a channel's held row for its admins and the server's owners
(`ChannelMenu`); an artifact's ⋮ says Change icon… and Remove icon too. Nothing
changes before the server answers: a task's `{task, membership}` and a
channel's `{channel}` go to their stores at once, a Space's list is read
again (`spaces.changed` says nothing more), and `task.updated`'s
`changes.avatar` merges as any other change. A refusal says the server's
reason (an alert naming the task or Space; home's messaging notice for a
channel).

**Edit** (`entity_icon_edit`) is one entry everywhere a named or pictured thing
is shown, and opens one picker (`EntityIconPicker`, mostly through
`rememberEntityAvatarEdits`) for its name and its picture. It is greyed, never
hidden, for whoever may not change it: the server's `canEdit`/`canRename`, else
the phone's own guess. On the Quests page a quest whose task isn't on this
phone guesses by its owner. A
thing whose picture can't change opens the picker without Upload and Remove
(`onUpload` null). Where it stands:
- Home's held entries: conversations and channels in their own rows' menus, and
  `HomeLayout.tileActions` for a tile, which has no row; a Space (open or
  shared), automaton, artifact or vault through
  `HomeLayout.entryActions` (`EntryEdits`). A Space's row says neither whether
  it is the person's nor its version, so it is read as it is held
  (`SpaceEdits`). A split's hold is the pair's, and has none.
- Open screens: a Space's window (`space.edit`), a vault's ⋮ (and its held row
  in Files), an artifact's ⋮, a channel's details, a conversation's details
  (`AgentPageState.editable`; without a sidebar row it is named and pictured by
  its bot, task or automaton), a computer's page (name only, `PATCH
  /v0/computers/:id`) and a team's page.
- A Space is always called by its own title: a rename makes no version, so a
  version keeps the title it was made with. A `spaces.changed` has `/v0/shares`
  read again too.
- A Happy Cloud vault is renamed without a version, a local daemon's with one
  (`AgentSession.renameVault`).
- `task.created` leaves out `canEdit` and `canArchive`: `AgentCatalog` keeps
  what it held, else gives both for the person's own task; a new bot's event
  that says neither has the bot read again.

### Gen UI

A `gen_ui` artifact is drawn natively from its version's
`.genui/render.json` (the render document the computer compiles), never from
its entry. The contract is happy-agent `docs/genui` (RENDER.md,
`render/catalog.json`, `theme.json`); `tools/genui/sync.sh <happy-agent>`
copies its compiled examples into the debug fixtures and its conformance
cases into `app/src/test/resources/genui/conformance`. `genui/GenUi.kt`
parses (never fails: unknown primitives drop, unknown values default, a
`genuiRender` other than 1 keeps only its fallback, an action this build
can't run is `Action.Unsupported` and its button stays, disabled).
`ui/genui/GenUiView` draws the 16 primitives; `GenUiHost` says which
actions run (`supports`) and reads pictures (`cached`/`load`).

Height is a pure function of document, width and text size (RENDER.md
"Measuring"): images reserve their box from the document, a `switch` picks
by its own width at 560 dp with both branches composed and one measured (no
subcomposition, so intrinsics work), a `scroll` measures every card and only
moves them when scrolled, a chosen button never gains a glyph. Choices live
in a `GenUiState` the host keeps per version. `GenUiMeasuringTest` runs the
spec's `measuring.json`; `GenUiLazyListTest` checks first-frame height and
that scrolling 100 blocks measures each once. `GenUiPlannedLayoutTest`
holds every fixture's height at six widths and two text sizes against
`test/resources/genui/planned.txt` (delete it to record a deliberate
change). As iOS: a row with `fixed` text is a `KeyRow` (Row's own measure,
then it stacks its children at the start, 2 apart, when the fixed text
would leave a sibling under its widest piece), and an identifier breaks
after its `_`s only in a column narrower than it (`IdentifierText`).
Debug builds have "Gen UI fixtures", `GenUiGymActivity` (shots, `tools/genui/shoot.sh`) and
`GenUiArtifactGymActivity` (a fixture through the real artifact screen).

**Artifacts are never drawn in a chat** (Steve): a tool's artifact, of any
type and whatever `display` its version asks for (`inline_expanded`,
`inline_compact`, `side`), is only its card (`ConversationRow.Artifact`),
which opens it on its own screen, alone: no call line over it, the
create or update call a plain step of the turn's work that folds with
the rest (Steve). The card is the Feed's shape (`ArtifactCard`): a 16:9
picture across its top (`ArtifactSlot`), there from the first frame so
the row never moves, holding the cover, own picture or still once
`ReferenceReader` has read the artifact (`References.summaries`, read
again on a new version), else the kind's glyph on its tile colour; the
title and kind under it, no chevron. Only a `gen_ui` tool result
(`ConversationRow.GenUi`, `GenUiMessageBlock`), which is not an artifact,
draws in the chat.

Actions (SPEC.md rule 7): `genui/GenUiActions.enabled` is the pure rule per
host (origin agent, `/v0/health` `capabilities.artifactSecretActions` and
`plugins`, missing = false), checked by `GenUiActionsTest` against
`actions.json`; never probe a route to find out. A `secret` prefill is
validated closed (a value anywhere makes it no action). Its form is
`ui/genui/GenUiSecretSheet` over `SecretDraft` (every field editable; a
stored name opens change mode, blank keeps, removed is `null`, `ifMatch` the
version) and saves only through `POST
/v0/artifacts/:id/versions/:n/actions` with a retry id; values stay in the
sheet's memory. `plugin` opens `NavHostController.openPlugin` where the
session's `pluginsAvailable` is true. An in-chat tool-call card may open
the page where the server also offers `artifactActionResults`; it never
submits an action. `cluster_secret` (Happy Cloud
connections, `AgentClient.cloud`) is `GenUiClusterSecretSheet` over
`ClusterSecretDraft`: owners from `GET /v0/permissions`, the type's fields,
prefilled public metadata it doesn't show (ports, methods) sent as it came.
With `secret.id` it changes that secret: words and values only, its public
metadata (where values go, their names) read-only, so a blank value is a
kept `null` and `version` stands for `If-Match`. Same route, `grant: true`;
a 400 or 403 shows the server's `error`. Making one, Whose is one Team | Personal switch, always
shown; an owner the role can't add (`secrets.own`, `secrets.manage`) is
greyed out with a note saying why. When the version's
`secret-request.json` says `"change": "owner"` (no file is the ordinary
terms), a named secret opens owner-only: no field, Save says "Move to
server" or "Make personal", and the body is `{version, owner}` alone.
Settings › Secrets (`ui/connection/CloudMetadata`) offers the same move on
a row where the role lets it (`CloudSecretMoves`), confirms, and `PATCH`es
`/v0/cluster/secrets/:id` with `owner` and `If-Match`; a refusal shows the
server's `error`.

Action results are enabled by health's `capabilities.artifactActionResults`.
The artifact version supplies no results. The card joins the origin agent's
loaded chat messages (`metadata.genUiAction`, including its pending message)
on artifact ID, version and element; the greatest `at` wins. An unknown
outcome clears an older mark and leaves the message's ordinary text alone.
Only a local refusal or an in-flight submission without a loaded chat can
mark an element without a message. The standalone page observes that same
chat while it is held; it doesn't open the chat or fetch its messages.

A plugin tap opens its page; an active installation there triggers the
submission, never a mark by itself. Cluster-secret Save submits the same
way, with `messageId`; on capable servers it does not write `GenUiState`'s
saved-secret mark. The optimistic outgoing row isn't sent by the chat:
the server delivers it under the supplied ID. A 200/201 answer's `action`
may update the pending row under that ID, but isn't mirrored elsewhere.
Without that ID the row goes. A refusal removes the row and marks the
element failed; `409 not_set_up` removes the row and leaves the plugin tap
armed. An unreachable server or a 5xx is retried under the same IDs.

`handbook_apply` (an old `request_handbook_review` card's approval) stays on
the wire, but handbook edits take effect by themselves: it reads as
`Action.HandbookApply`, which no host runs, and `GenUiView` draws every
document without it (`GenUiActions.withoutHandbookApproval`): the button and
the footer it empties go, a press keeps what it wraps. The rest of the card
stays readable. A form of kind `handbook_apply` in the tray likewise offers
only its other buttons (Dismiss), never the one that applies.

A recorded inline card, a `request_secret` call's `gen_ui` presentation
(`ConversationRow.GenUi.recorded`), is named by its call
(`GenUiCard.ToolCall`): where health reports `inlineSecretActions`, its
`cluster_secret` opens the same sheet and saves, as its `plugin` reports,
through `POST /v0/agents/:agentId/tool-calls/:callId/actions`, and its
results join on `toolCall` and element (`changeOwner: true` opens it
owner-only). Any other inline card keeps that button disabled. A card's
pictures are the presentation's `images` (`GenUiPicture`): `media/<n>` is
read from `GET /v0/agents/:agentId/tool-calls/:callId/media/<n>`, its
thumbhash and size the placeholder; a document naming a file the call
didn't show falls back to its text. `open` and Markdown links open `https`
outside and a Happy link (`GenUiMessage.happyLink`, `HappyUrls.parse`) in
the app; anything else is no action.
Successful buttons show a check (the plugin's default glyph is a link),
failures an x; a done button still opens its action. Known outcomes in
chat are rendered as a compact result line.

Forms (happy-cluster docs/genui/FORMS.md): the `input` primitive
(`Element.Input`, drawn by `ui/genui/GenUiInput`) and the `submit` action
live in `gen_ui` tool calls only, never artifacts (`GenUiActions` disables
`submit` there). The call's `form` (`Block.ToolCall.form`, kept on the phone,
`ConversationRow.GenUi.form`) is the truth and arrives with
`message.updated`; a host without one (`GenUiHost.form` null) or a server
without health's `capabilities.forms` draws the inputs read-only and
`submit` disabled. Edits are local (`GenUiState.form`, a `FormDraft`);
`genui/GenUiForms` checks fields, builds the POST's `values` (every input,
never a submit's fixed `values`; a `submitOnPick` select is its own
element) and reads 200/409/422. `GenUiFormApi` sends under one ID across
retries. Submitted shows the recorded values and marks the pressed
element with a check that its button reserved room for, so the card never
changes height; expired, cancelled and a failed send add a note under the
card. The person's answer message (`metadata.genUiForm`) is one "Form
answered" line that opens to its words. Gyms: `-e genui.form
open|submitted|expired|cancelled|none` and `-e genui.reply 200|409|422|fail`
on `GenUiGymActivity`; `-e genui.only form` on `GenUiChatGymActivity`
submits through an in-memory computer.

Cost: `bench/GenUiBenchmark` (androidTest, a `-Phappy.debuggable=false`
chatbench build as research/telegram-chat.md runs it) flings the chat gym
against plain rows in ABBA rounds (`genui_scroll`; `-e window F` compares a
lazy cache window instead) and splits each fixture's composing frame into
animation (composition), layout and draw with main-thread CPU
(`genui_first_frame`; `-e strip icons|text` attributes it). A block's first
frame is per-element Compose work (composition and text measure), not text
length or glyphs. Charts record into a layer per size and glyphs are decoded
once per density, so neither is redone as rows enter or a list scrolls.

### GenUI Forms

Every "ask a human" (agent questions, permission and sandbox prompts,
joining a private computer, handbook reviews, secret requests) becomes one
form (happy-cluster `docs/genui-forms.md`, contract v1.2). `forms/` holds the model (`FormRequest`, read leniently
by `FormWire`), `FormSource`, the one seam to the server, with
`HttpFormSource` for its routes and `form.*` events, and `FormLook`: only
`origin == "system" && security` gets the security glyph (a small shield
or key in the top label); no origin words are shown anywhere (Steve), so
that glyph is the whole anti-impersonation mark. The
`topLabel` is shown verbatim, in the chat list too (styled by
`summary.security` alone), and a record's verb is the form's `outcome`,
never guessed from a button. `ui/forms/FormViews.kt` draws the tray over
the composer (`ConversationScreen(formTray = …)`) the way Steve asked
(2026-12-19, "too loud"): one calm card at a time in neutral surface colours,
no red frame, pill or stack. The top label carries security, critical and
urgent in words, with only a small glyph (muted red for system security);
"2 of 4" with ‹ › and a swipe pages between forms; an answered form gives way
to the next, and the tray goes with the last. The card shares the composer's edges
(`ConversationComposerSpec.inset`) and corners (`cardShape`); it caps at
55% of the chat less the keyboard, its middle scrolling and its buttons
pinned. A foot shows the time left in plain figures, red only in its last
10 s. A ```diff fence folds behind "Show changes". The transcript keeps
one line per settled form (`ConversationRow.FormRecord`, `FormRecordRow`);
home shows the label in textSecondary and a neutral count
(`AgentFeedRow.Conversation.forms`, through `AgentFeed.withForms`).
Live, `AgentSession.genuiForms` (`HttpFormSource`) is followed only while
bootstrap health says `capabilities.genuiForms: true` (not
`capabilities.forms`, the older Gen UI forms): each (re)connect reads
`/v0/forms/pending` and every chat `watch`ed (the open ones,
`/v0/agents/:id/forms?status=all`), `form.*` events keep both current, the
greater `version` winning (`FormMerge`), and answers carry the
`X-Happy-Device-*` headers. Only then does `ConversationEntry` pass the tray
and run `FormRows`: a call with `formRef`, or one a form names by
`toolCallId`, shows its record line in place of its card, Ask row or docked
question, the record preferring the tray's copy of the form (live status,
who answered) over the block's projection. Off, every chat is exactly as
before. Debug builds: `FormsFixturesActivity` (`--es forms.scene chat|list`,
`--es forms.theme dark`, `--es forms.only join|handbook|question|secret|readonly`,
`--ei forms.page 1`, `--ez forms.resolved true`, `--ez forms.live true` for
the legacy join card swapped by `FormRows`, `--ez forms.off true` for the
same chat without the capability); `FormTrayTest`, `FormWiringTest`.

### Mermaid

`ui/components/MermaidView.kt` renders ```` ```mermaid ```` blocks the way
happy-app's native MermaidRenderer does: a WebView loading mermaid@11 from
jsdelivr, its height posted back through a `ReactNativeWebView` JS
interface (200 until reported, capped at 600). Where there is no WebView
(Robolectric, devices without a provider) `LocalMermaidWebView` is false and
MarkdownView's code block shows instead; layout tests see the code block
unless they provide `true`.

## Happy Protocol V2

A Happy Agent connected straight to the phone (an agent connection;
"Add" in the UI, never "computer"). The source of truth is happy-agent's
`API.md`, "Mobile connector" (pairing, credentials, the QR code); iOS's port
is `packages/happy-ios`. The wire keeps its own names
(`happy://direct?`, `/v0/mobile-connector/…`).

- **Pairing crypto** (`crypto/PairingCrypto.kt`): X25519, the
  length-prefixed transcript, HKDF-SHA-256 keys, HMAC confirmations and the
  333-emoji table (`resources/pairing/emoji.txt`, copied from API.md).
  `PairingCryptoTest` pins API.md's vectors and the table's SHA-256.
- **Link, handshake, identity** (`app/…/connection/`):
  `PairingLink` validates the code (a malformed `happy://direct?`
  never falls back to relay approval); `PairingService` commits,
  reveals, returns the emoji and on confirm waits for the agent and
  checks its MAC before anything is kept; `PairingFlow` is the one state
  machine over it (Connecting, Compare, Confirming, Paired, Failed), and a
  pairing is one "They match" on each device: once both confirmed and the
  connection is kept, the flow opens it itself (`open`, `AppGraph.openPaired`):
  only the pairing on screen does, never one closed or replaced meanwhile.
  While it opens the Paired page has nothing to press and Back, the bar's
  and the system's, does nothing, so nobody lands on the screen the code was
  scanned from. Never add a Done or Connect to that path. An open that is
  refused or takes over 10 s stops the spinner (`Paired.opening` false):
  only then is there a Done, which tries again (`reopen`). `AgentIdentity` reads health
  (protocol 27 or later) and `config.node`; `AgentConnections` keeps each
  connection's credentials Keystore-encrypted, apart from relay credentials.
- **A computer still being set up.** `PairingFlow` keeps its connection as
  freshly paired (`AgentConnection.awaitsSetup`, kept with it, so a relaunch
  waits too; no other way of keeping a connection sets it). The session
  reads the computer's own word: the bootstrap's `onboarding.completed`,
  else `GET /v0/onboarding` (`AgentSession.setupCompleted`, `checkSetup`).
  Only an explicit `false` waits: home is `AgentSetupWaitHome`, "Continue
  setup on your computer" (iOS's words, in "Open Happy on your computer"'s
  frame and TV: `HeroStep`), asked again while it shows and on
  each resume (`PollWhileShown`; no event says it), and home takes its place
  by itself on `true`. `true`, no flag, a flag that isn't a boolean or a 404
  (an older computer) end the wait for good; a failed ask changes nothing.
  Until the computer has said anything the page only says it is connecting.
  Open anyway always ends the wait. Removed, update required and signed out
  come first (home says those), and the bar shows the link's status as
  home's does. This is not Happy Cloud's onboarding (`OnboardingFlow`): no
  gates, no walk, and the phone never posts `complete`.
- **A Happy Cloud server whose setup goes on at a computer.** Right after
  the AI and plugins steps the walk has the phone's own step, Continue on
  your computer (`OnboardingGate.Kind.ContinueOnComputer`, added where the
  answer is read, `CloudOnboarding.withComputerStep`, never sent to the
  server, so the flow and its vectors are untouched): the install screen's
  steps and a third, tap Scan QR code, which signs the computer in to this
  server (above). With no AI provider linked it has no Skip; with one,
  Skip for now is kept on the phone (`CloudOnboardingMarks.computerStep`).
  The AI step has no way to it (iOS's, Steve 2026-12-14): its one action,
  Skip or Continue, sits alone where every step's last action does; once
  skipped with nothing linked, the walk reaches it. Once the computer is signed in the walk goes on, or, with no AI linked,
  the same `awaitsSetup` is set on the server's connection, unless its
  onboarding already says `finished` (`AgentSession.awaitComputerSetup`),
  and the walk is taken off the stack untouched. Home is then "Continue setup on your
  computer", saying to open Happy Cloud there with the same account and
  server (`cloud_setup_wait_body`). The word is then the server's
  onboarding (`finished`, read by its `OnboardingDriver` on every hello and
  refresh event, and while the page shows): false waits, true opens home by
  itself; a failed read changes nothing; a server without gates never
  waits. Meanwhile the phone's own walk is not attached (no steps, no
  cover) and the driver's `complete` is refused, so the waiting phone posts
  no `complete` and skips nothing. The page's way out reads "Continue on
  this phone" (iOS's): it ends the wait for good and the phone's own
  onboarding takes over where it was. The walk is put away once the server says finished. The wait is kept with the
  connection, so a relaunch waits too.
- **Transport** (`TailcatTransport`): tailcat-kotlin, with iOS's `IdleFlows`
  per client: four newest idle TCP connections, kept for 50 s and watched
  for peer data or EOF. Only exact, self-delimited HTTP/1.1 answers without
  `Connection: close` return their connection. A stale kept GET retries
  once fresh before considering a tunnel reset; mutations never retry.
  A reused head write has 5 s. Reset/close empties the client's pool;
  resume drops idle connections and rejects returns from before that drop.
  Every connect asks the event stream first, then warms two ordinary main
  connections alongside bootstrap. SSE and raw browser sockets stay outside
  this pool; HTTPS still closes every answer. Each request says its `RequestCategory`, which
  picks its client in the connection's `TailcatClients` (iOS's, same names):
  one shared main client for `Realtime` (the event stream) and `Query`
  (the default), and up to three for `File` (uploads, messages with
  images, recordings, artifact files, and the in-app browser's
  sockets) and `Picture` (avatars, icons, chats' pictures, previews). Each client is made on first use with a node key of its own,
  fresh on every connect: the agent and the DERP relay tell clients apart by
  node key, and a relay keeps one connection per key. A file goes to the
  file client with the fewest requests in flight; another is made only while
  every one is busy. A query has 35 s, a file 15 min (any one read or write
  still 35 s), a picture 5 min and given up on after 30 s with nothing. A failure resets only the client it happened on, so a broken
  file client never drops the event stream; a stack out of connections
  (`RESOURCE_LIMIT`) is busy, not gone, and is kept. A new call site that
  moves bytes passes `RequestCategory.File`, or `Picture` where it reads one to draw (`TailcatClientsTest` pins the
  existing ones). `HttpsTransport` gives each Happy Cloud team account its own
  `CloudHttp` pool. The event stream, ordinary `/v0/` query GETs, picture GETs and text
  sends with stable IDs share HTTP/2 with HTTP/1.1 fallback. Redirects,
  cookies, caches and automatic send retries are disabled. The outbox owns
  retries. A fresh probe retires the old pool without killing active calls.
  So does a call given up on unanswered after 5 s (`CloudHttp.finish`), and
  every return from the background (`HttpsTransport.resumed`): a shared
  connection that died with nothing said while the phone slept looks healthy
  to OkHttp, whose idle clock stands still in sleep and which suspects a
  connection only for its own timeouts, and every retry went down it until
  the app was restarted. A healthy event stream keeps its connection
  through both (`CloudRecoveryTest`).
  Files, progress bodies, other mutations and non-Cloud HTTPS keep individual
  TLS sockets. `reset(category)` closes only that category's exchanges.
  `AgentEndpointTransport` passes the category on. A session
  kept through the background (`AppGraph.setForeground` →
  `AgentSessions.backgrounded`) resumes its transport before its link next
  runs, open then or later (`Transport.resumed`, iOS's): every client is
  woken (`TailcatClient.wake`), which checks rather than assumes anything
  broke. The relay is pinged and replaced only if it doesn't answer within
  two seconds, every direct path is probed and one that stopped answering
  dropped, and an expired session rekeys; clients, requests under way and
  live sessions stay. Tailcat's reads block their thread (`runInterruptible`),
  so `AgentSession` runs its link in a coroutine of its own: on the thread
  collecting foreground and sign-in, a blocked read would keep a background
  from stopping it. tailcat-kotlin watches no network itself, so a network
  that returns gets the same check on every kept client
  (`Transport.networkChanged`, from `AgentSession.networkReturned`). A
  relay can also go dead with nothing said (a NAT rebinding, a handoff on
  the same interface): a request with nothing back over its client for 3 s,
  and the event stream silent for 20 s (its heartbeat is every 15 s), get
  the same check on that client, at most once every 5 s
  (`TailcatClients`' `Lease.watch`, iOS's 5a960ac2e). A request's flow given up
  on before its answer is whole, and an event stream let go of, are reset
  (`TailcatConnection.abort`), so the computer stops sending; a FIN would
  have it send the rest, taken in and discarded (iOS's 934460ea4). A
  default network that moves to another one with no loss between (Wi-Fi to
  cellular, `NetworkChange.Moved` from `defaultNetwork().changes()`, iOS's
  4760daf0c) is different: what was open went out the old way and can hang
  there silently, so a running link resets its shared main client,
  says connecting and reconnects, using its cursor only within the 30-second window
  (`AgentSession.networkMoved`); the rest get the check. It uses
  tailcat-kotlin's default DERP map (`https://tailcat.dev/derpmap.json`),
  cached in `noBackupFilesDir/tailcat/derpmap.json` (`FileDerpMapCache`):
  with no network and no cached map, connecting fails.
- **tailcat-kotlin** has no published artifact. `tools/tailcat/build.sh`
  builds its pinned commit's JVM jar (the same sources as its Android
  variant) into `vendor/maven`, which `settings.gradle.kts` reads for the
  `io.tailcat` group only; the catalog pins the version. When it is
  published, switch the catalog and delete both. `tools/tailcat/patches`
  would hold fixes not yet in tailcat-kotlin, applied on top of the commit
  (the version's `-p<n>`). `0001` traces direct-path discovery (STUN, the
  endpoints each side advertises by class and port, pings and pongs) into the
  startup trace HappyTiming logs; it changes no behaviour. `0002` sends STUN
  binding requests the way Tailscale's STUN servers (every DERP's) require,
  with SOFTWARE `tailnode` and a FINGERPRINT; they drop a bare request, so
  without it the phone never learns its public endpoint and direct never
  validates behind NAT. The pinned commit has
  tailcat-swift's recovery fixes to its 7cad775 except SACK (rejoin on a
  restarted computer's `meow\x03`, 15 s unanswered and 5 s owed-data
  rejoins, resend of what each flow owes after a rejoin or a relay
  replaced) and its transport (window scaling, full receive queues, NewReno,
  paced DERP sends).
- **Live check:** `LivePairingTest` pairs with a real Happy Agent
  when `HAPPY_PAIRING_LINK` holds a fresh code, writes the emoji for the
  person confirming in Happy Agent, then reads health and config with the
  new device token over a new tunnel. Remove the test device in Happy Agent
  afterwards.

### In-app browser and links

iOS's `docs/browser-proxy.md` is the contract; `browser/` ports it
(policy, relay, tunnel, `BrowserProxy`, the artifact API pool) and
`ui/browser/` holds the WebView and the link layer.

- **The app costs a page nothing.** No view of ours sits between a WebView
  and its touches or frames. There is no pull to reload: a page that never
  scrolls (a map, a page's own sheet) lost every downward drag to
  `SwipeRefreshLayout`, which reloaded it instead. A screen holding a page
  (`BrowserScreen`, an artifact's or a vault app's page) takes
  `PlaceScaffold(solid = true)`: a plain bar, the page never recorded into
  glass, whose capture and blur passes redrew with each of the page's
  frames. Reload is the bar's button.

- **Where links go** (`ui/browser/Links.kt`, `LinkOpener`). HappyApp
  provides one per open account (`ProvideLinks`, which also replaces
  `LocalUriHandler`). With an agent connection open, a tap on a web link
  pushes `BrowserRoute`: the in-app browser through the agent, the local
  host workspace's network; a conversation narrows that to its agent's own
  network, the one its commands run in (`agentNetwork`: `GET
  /v0/workspaces/:ws/agents/:id/proxy` names it, then every tunnel is
  `CONNECT /v0/networks/:networkId/proxy`, on a computer and on Happy Cloud
  alike; a paired computer that names none has its workspace's proxy, a
  server signed in to nothing). Other schemes go to the system. On a Happy (relay) account a
  tap does exactly what it did before (the system handler). A long press
  on a link gives a haptic and a bottom sheet: Open in Happy browser
  (through the agent; on a relay account a Custom Tab on the phone's
  network), Open in external browser, Copy link, Share. Text with links
  takes `webLinkGestures` (every MarkdownView: chat in both modes, tool
  plans, artifact and Surface documents, questions, What's New; and the
  link texts of What's New's summaries, Troubleshoot, onboarding and the
  bot face credit; a `LinkAnnotation.Clickable` carries its address as its
  tag); a row that opens a page takes `rememberLinkMenu(url)` as its
  `onLongClick` (About's rows). The gesture is taken in the initial pointer
  pass, so the link's own click, a bubble's copy menu and text selection
  never also fire; a drag past the touch slop lets go and scrolls
  (`LinksTest`, which covers each site).
- **Live artifacts** (`ArtifactShow.Live`, `ArtifactLoader.livePage`) open
  the URL of the version shown, a pinned version its own, http or https, with
  `BrowserProxy.Scope.Live`: every tunnel, to the page's origin or any other
  host, is `CONNECT /v0/artifacts/:id/proxy` (`BrowserNetwork.artifact`), in
  the network the artifact was made on, where the daemon checks each
  destination against its URL (happy-agent API.md, "Live URLs"). No workspace
  is looked up and nothing falls back to another network. There is no data
  bridge: the page's `/api/…` is the site's own. Its WebView has a profile of
  its own (below), as every page does. A refusal of the route itself (404,
  501; a 503 is away for now and tried again) is `BrowserException.Kind.LiveUnavailable` (`browser_proxy_live_unavailable`),
  shown as "This Page's Computer Isn't Available"; a refusal inside the open
  tunnel is what it was. Over HTTPS the route is its WebSocket twin, as every
  tunnel's is (`BrowserTunnel.outer`).
- **Remote only.** Every WebView request goes through `ProxyController`'s
  override to the loopback `BrowserProxy`, with no bypass rules, applied
  before the first load; a WebView without `PROXY_OVERRIDE` shows
  "unsupported" and loads nothing. There is no direct fallback, but the proxy
  itself dials past the loopback of a network that carries only that (below).
- **Loopback-only networks** (`BrowserDestinations`, iOS's docs/browser-proxy.md):
  the agent's network lookup may say `destinations: "loopback"` (Happy
  Cloud). Then only `localhost`, `*.localhost`, `127.0.0.0/8` and `::1`, by
  the host as written and never resolved, go through its tunnels; the proxy
  dials the rest from the phone over plain TCP (`BrowserDirect`), the page's
  TLS end to end and nothing of the agent's with it. Absent, every
  destination is tunnelled as before. A nested CONNECT refused
  `403 destination_not_allowed` past the loopback teaches the page the same
  (`Page.dial`); one to a loopback port (a reserved one, `3128`) stays a 403
  and is never dialed. The trade-off: a page's public requests leave from
  the phone's network, so a page can reach the phone's LAN, where through
  the tunnel it could only reach the computer's loopback.
- **Android limits and what we do:**
  - The proxy override is process-wide, not per WebView as WKWebView's.
    While a browser page is open, every WebView of the app (Mermaid's too)
    goes through the proxy. With `MULTI_PROFILE` each page's WebView gets
    a profile of its own (`WebViewProfiles`): its own cookies, storage and
    network context, which answers the 407 with that page's credential
    alone, so the proxy routes by credential and pages can't reach each
    other's origins or workspaces. The profile is deleted with the page
    (iOS's nonpersistent store). Verified on WebView 124: Chromium's proxy
    auth cache is per profile; two WebViews in one profile with different
    credentials send the first one's for both. Without `MULTI_PROFILE`, pages share the
    default profile and one credential, and the proxy routes by target
    (an artifact's synthetic origin to its page, the rest through the
    newest page's workspace).
  - `shouldInterceptRequest` can't see POST bodies or carry WebSockets,
    so nothing is intercepted there: the proxy speaks HTTP CONNECT and
    absolute-form HTTP below WebView, so bodies, WebSockets, SSE, TLS,
    cookies and redirects are the page's own, untouched.
  - Cleartext: `network_security_config` allows http only for the
    synthetic artifact origin, localhost and 127.0.0.1; WebView refuses any
    other plain-http page (`ERR_CLEARTEXT_NOT_PERMITTED`) before the proxy
    sees it. iOS allows them in web content only; Android has no
    WebView-only switch, and a base-config allowance would also open
    cleartext to the app's native clients.
    A live artifact at plain http off localhost hits the same refusal.
  - The listener binds 127.0.0.1 by address: Android's
    `getLoopbackAddress()` is `::1`, which WebView's `127.0.0.1` rule
    can't reach.
- **Pooling** (`BrowserConnectionPool`, `BrowserResponseBody`): artifact
  `/api/*` requests lease keep-alive connections per page (6 idle, 5 s),
  returned only after an exact, self-delimited answer. Plain http through
  a network keeps its tunnel for as long as WebView keeps its connection
  to the proxy and asks the same host (`PageConnection`, `relayKeeping`):
  on Happy Cloud each tunnel is a session the person has eight of, so one
  Vite page load is 3 tunnels, not 9. A kept tunnel the dev server let go
  of while idle is replaced and the request sent again. Upgrades, chunked
  or oversized uploads and `Connection: close` still close after one
  answer. `BrowserProxyTest` runs OkHttp through the
  proxy against a byte-level fake daemon; `BrowserWebViewDeviceTest`
  (androidTest, an emulator) does the same with real WebViews: two artifact
  pages in their own profiles at once, the computer's localhost, and the
  cleartext refusal.
- **Compute disconnected** (`BrowserCompute`, iOS's docs/browser-proxy.md):
  on Happy Cloud a chat's page follows its agent's `compute`
  (`browserAgentCompute`: read, then `agent.updated`, read again after a
  `hello`; only once it said online or offline, since a computer's own
  agents say `type: "none"`). Detached or offline sets `page` to null, so
  the WebView and the proxy page go, and shows Compute Disconnected;
  online bumps `attempt` at the same address. Tunnel refusals close it
  first: `409 no_compute` or `503 compute_offline`/`runner_unavailable`/
  `draining` (JSON code) on the lookup, the network route or the nested
  CONNECT, and an open twin closed `1001 no_compute`/`compute_offline`
  (`BrowserRelay.duplex` throws it once both sides closed). `1000 idle`,
  `1008`, `429` and `502 proxy_target_unavailable` are not the compute.
  A closed page probes a tunnel (`computeAnswers`) every 3 s doubling to
  30 s while the compute last said it was there: a compute back within
  its grace sends no news. A page reopened so whose server isn't
  responding yet (a dev server still starting) loads again after 2, 4, 8
  and 15 s (`BrowserState.reopenRetryMillis`), then leaves Try Again; an
  ordinary load never retries by itself, but an artifact's does (next).
- **An artifact's page never ends for its connection**
  (`BrowserView(persistent = true)`: bundled, app, live and a vault's app).
  What `BrowserProblem.waitsOut` (no network, timeouts, the app's own proxy
  stopped, 408, 429 and 5xx but 501 and 505) shows `ConnectionWait`, never
  the error page: loading first, then "Waiting for network…" or
  "Connecting…". `KeepsTrying` tries again after 1, 2, 4, 8, then every 12 s
  (`RetryPace`), one at a time and with no last try, only while the page is
  started: stopped, a load with nothing to show is dropped; started again,
  or with the link back, it is tried at once and the pace starts over. A
  load says it is connecting after 4 s unanswered, and makes way for another
  after 30, 60, then every 120 s. Every third failure in a row opens the
  page's proxy again under a new WebView (`BrowserState.reopens`), unless the
  page has shown, whose history and storage would go. A page that shows is never
  covered or reloaded for a lost connection. Answers (deleted, no access,
  sign in, unsupported, no longer live) show as before. The reads before the
  page (type, version, files, a document's text) wait the same way
  (`untilAnswered`, `whileStarted`, `ArtifactUi.Waiting`).
  Dev-server pages and Spaces keep their own retries.
- **The proxy outlives its listener.** One the system took away under open
  pages is opened again on its port, or another while that is taken, which
  the override then follows (`WebViewProxyOverride.follow`). Tunnels are
  turned off for a server (`AgentClient.blockTunnels`) only by an edge's own
  answer, never by a dropped connection, a 429 or a passing 5xx: turned off, they stay off until the
  app restarts.
- **App mode** (`<meta name="happy-page-mode" content="app">`, the
  contract shared with desktop and iOS, as agents read it in
  happy-agent's docs/DESIGN.md §1.8). `artifacts/ArtifactPageMode` reads the entry's first
  64 KB before any WebView is made (`ArtifactUi.Page.app`), so nothing
  jumps. Opened, `ArtifactAppPage` is a
  `PageDialog` edge to edge into the cutout, the bars hidden with
  `BEHAVIOR_DEFAULT` (SHOW_TRANSIENT_BARS_BY_SWIPE turns the edge back
  gesture off while they are hidden) and shown again on close; back always
  closes it, as does the × (`AppCloseButton`: 32 at 8 in from the safe
  corner `<meta name="happy-app-close">` names, `top-start` by default and
  start/end flipping right to left, 35% after 3 s, woken by a touch within
  64). Swiped in, the bars go again after 3 s. With `none` there is no ×
  until a pull down from the top 24 shows it
  top-start for 3 s; the system takes a top-edge pull a move or two in, so
  it needs only 8 of drag. `BrowserAppMode` is the page's side: no zoom,
  scroll, pull to reload, selection or long press,
  `data-happy-page-mode="app"`, `data-happy-app-close`, the host sheet at
  document start, `--happy-app-inset-*` (the safe area, plus 48 on the ×'s
  edge), `--happy-app-close-x/y/width/height` (its 48 box in CSS px, 0 for
  `none`), and `window.happyApp.close()`, which posts to a
  `WebMessageListener` allowed only for the page's own synthetic origin and
  main frame (`BrowserAppMode.accepts`).
  Android centres no page, so app implies full width with nothing to do.
  `ArtifactAppDeviceTest` runs a canvas game through the real proxy on an
  emulator. The WebView matches its parent: wrapping its content, it gave
  every page `100vh`/`dvh` of 0.

### Vaults

A vault is a versioned folder tree, and on Happy Cloud an ordinary sidebar
item and tab (`vault:<id>`), like a task or an artifact. The product is
task_221's vaults-design.md; iOS's port is `packages/happy-ios`. `vaults/` is the wire
and state, `ui/vaults/` the screens. Strings are `strings_vaults.xml` in
every locale, not happy-i18n.

**No Surfaces on Happy Cloud (2026-12-26).** A cluster connection
(`AgentClient.cloud`) has no "Surface", in words, requests or events. One
model, two wires, chosen by `client.cloud`:

- **Happy Cloud**: `GET /v0/vaults` where health says `capabilities.vaultsApi`
  (the older `vaults` means they were Surfaces, and shows none: there is no
  fallback). `AgentCatalog.vaults`, read after every snapshot and again on any
  `vault.*` event that is not about what is in one
  (`AgentCatalog.vaultCatalogEvent`). A bootstrap's `surfaces` and every
  `surface.*` event are ignored, and `/v0/surfaces` is never asked
  (`CloudVaultsTest`). No join, leave, members or shared chat: seeing a vault
  is its `access`. One gone (404) and one not theirs (403) are both "Not
  available".
- **A local daemon** (paired): vaults are still its vault Surfaces
  (happy-agent API.md, "Vault Surfaces"), with everything Surfaces do there:
  `Surfaces.kt`, `ui/surfaces/`, joining, leaving, the shared chat, documents
  and lists of the older kind. That code is for local connections alone; keep
  it as it is and add nothing to it. Chat and system monitor Surfaces stay
  retired there (`SurfaceType.shown`, `SurfaceNotAvailable`).
- **Both** read `AgentSession.vaultList` (`VaultList`, `Vault`), rename with
  `renameVault`, open with `openVault`, and take `VaultClient.base` for a
  vault's own routes.
- **Links.** `happy://vaults/<id>[/files/<path>]` and the older
  `happy://surfaces/<id>…` are both read, always; IDs didn't change.
  `happy://vaults/` is written into what others read only where the server
  says `vaultLinks`. A web address (the server's, link.happy.page's) always
  carries `surfaces/<id>` (`HappyLink.shared`), the only form apps already out
  open. On a cluster an old `surfaces/<id>` is, in order, a channel or DM the
  person is in, a vault, the artifact a document or list became, else "Not
  available" (`vaultPlace`).
- **Access lost and gained** (cluster only). A cluster sends no event for a
  vault that stopped being the person's, so the list is read again on
  `policies.changed`, `member.updated`, `team.*`, `role.*` and every resumed
  `hello`, once for a burst (`Stale.VAULTS`). `AgentSession.vaultAccess` takes
  each answer. A vault gone from it (or `access: none`) loses its kept folders,
  staged files (`VaultDownloads.staged`) and link previews, and its open
  folders empty (`VaultEvent.AccessLost`); every page in it goes through
  `VaultHeld` and says "Not available". Never take it out of the sidebar's
  layout: its place waits. A waiting rename is kept as failed (`IntentHeld`,
  `Intent.held`) and so are its uploads (`Task.lost`), shown under "Not
  available", each theirs to drop; both go by themselves once it is back.
- **What an earlier build kept** of a cluster is read into this
  (`AgentCatalog.surfacesToVaults`): its vault Surfaces, a rename still
  waiting (kind `surface`), a sidebar's `surface:<id>`, a folder's
  `surfaceId`, a feed's seen `surface:<id>`. Never write those names anew,
  but the feed's, which the server still takes.

- **Items** (`VaultItem`): the wire's folders (`/folders`,
  `vault.folder.*`) and files (`/files`, `vault.file.*`, plain or
  artifact) are one shape here, told apart by `kind`. `VaultClient` picks
  the route from it, and events say which they are about
  (`VaultEvent.Updated.folder`).
- **Folders** (`VaultListing`, `VaultFolderFeed`): a folder is read whole,
  500 items a page, and sorted on the phone (`VaultSort`: folders first,
  then name with a SECONDARY `Collator`, updated or size), so a change never
  waits on a page. An event that follows the held `version`
  (`previousVersion`) is laid over the item (`VaultItem.changed`). A gap in
  the chain, a restore or a move here reads the item again. An item that
  left is remembered with its version, so an older page can't bring it back.
  `hello` reads everything again. An item the phone's own request returned
  goes to the folders at once (`Vaults.known`). There are no refresh
  controls.
- **Changes** carry `If-Match`, and a `409` with the current `folder` or
  `file` is tried once more against it (`VaultActions.change`).
- **Uploads** (`VaultUploads`): uploads are scoped to the session and run one
  at a time, so they survive leaving the screen. Each is sent in pieces sized
  to take about 3 s (256 KiB–16 MiB, starting at 1 MiB, under Tailcat's 35 s
  write deadline). After a failure or a `409` an upload resumes from the
  daemon's `received`. When the taken name (`409 name_taken`'s `item`)
  belongs to a file of the same kind, the person chooses Replace (a new
  version) or Keep both ("name 2.ext"). A file named "*.artifact" (any
  case) becomes an artifact, and a ".zip" is always a plain file. An
  artifact's new version is a whole ".artifact" file. A refused one shows
  the daemon's own reason on its row, with no retry. Each task keeps one
  `operationId` (for `POST /files/:id/versions`) and one new-file `id` on
  every try, so a lost answer makes no second version or file; a retry after
  a placement was sent asks it again before sending any bytes (`placedAgain`),
  and a `200` with `version: null` is success. A Restore version tap keeps its
  own `operationId` through its `If-Match` retry. Uploads live in memory, so
  they don't resume after the process dies.
- **Happy Cloud's vaults have no apps** (Steve: "Remove artifacts from
  vaults"). An artifact already in one is a file like any other:
  `VaultClient.here` reads every item, event and kept folder's entry as
  `VaultItem.plain` (`zipped`), so nothing past it sees an artifact. It has
  its whole name (`VaultClient.shown`), no label or live page, and is
  renamed, moved, deleted, restored and downloaded as `name.artifact.zip`,
  but offers no new version and no Restore version. Uploading a
  "*.artifact" is a file's upload the server refuses, for good
  (`VaultPlainArtifactsTest`). The rest of this section's apps are a local
  daemon's.
- **Apps**: people call an artifact an app, in every string. Its stored name
  keeps the ".artifact" suffix (API calls, and the `.artifact` file a download
  or share writes from `/versions/:n/zip`), but no screen shows it:
  `VaultItem.shownName` and `VaultNames.shown`/`shownPath` drop it everywhere
  a name or path is drawn. An app is told apart by its one icon
  (`AppsOutline`) and its live preview. Rename edits the name without the
  suffix and adds it back (`newName`), and a folder or plain file can't be
  named "*.artifact" (`vaults_name_reserved`, under its own title,
  `vaults_name_refused`). A share (`vaultShare`) sends the `.artifact` file
  titled with the bare name (`EXTRA_TITLE` and the `ClipData` label).
- **Previews** (`VaultPreview.kind`): pictures and video go to
  `PictureViewer`, with video over a `RangedSource`. PDFs go to
  `PdfRenderer`. Text up to 2 MB, and Markdown, go to `FileScreen`.
  HTML apps run live through `BrowserProxy` with
  `Scope.Artifact(vault = …)`: every path is a file of that version
  (`/versions/:n/artifact/*`), and there is no `/api`. Anything else gets
  share, open in another app, or Save to.
- **Retention presets** (`VaultRetentionPreset`) are the same on every
  client: Time Machine (the default), Keep everything, Last 10 versions,
  Custom. A preset sets only the four version fields, and the Trash keeps its
  own duration.
- Tests: `vaults/*Test` (listing, events, uploads against a fake daemon,
  routes, presets) and `ui/vaults/VaultLayoutTest`.

### Viewers

Who else is on a conversation, a vault or an artifact, in its header (happy-agent
API.md, "Viewers"; the same contract happy-cluster serves). `viewers/` is
the wire and state, `ui/viewers/` the slot; words are
`strings_viewers.xml` in every locale.

- **Store** (`Viewers`, one per `AgentSession`): one owner coroutine takes
  every change in order (views, the hello's `streamId`, the stream's end,
  frames, answers), so nothing shown comes from a stream or a send that is
  over. One PUT at a time per stream: the computer may still apply a call
  that was given up, so the next waits for the answer, and only a new
  stream or its end cancels the one out (the computer ends the old
  stream's views itself). A screen holds its target while resumed
  (`ViewersSlot` does it with `repeatOnLifecycle(RESUMED)`), so background,
  lock and leaving all unview it; a target this stream was already sent
  stays viewed 600 ms after its last screen leaves, so a 450 ms push to
  another screen of it (a vault's folders) never leaves it. One not sent
  yet just goes, and a new stream keeps none.
  What is viewed (newest first, at most 8) goes to `PUT
  /v0/viewers/streams/:streamId` 300 ms after the last change (trailing),
  again 15 s after each send (from the send, not its answer), 3 s after a
  failed one, and `[]` once nothing is and the stream may still hold
  something: any non-empty send counts until an answered `[]` or a new
  stream, so a lost answer still gets cleared. Each answer replaces the
  lists; a target left for good loses its list. `viewers.updated` frames
  (routed beside the document frames, never to the journal) that come after
  it land on top in arrival order; one that overtook it is healed by the
  next heartbeat. Answers and
  frames are read entry by entry, so a target type this build doesn't know
  drops alone. A 404 (standalone, older) hides the slot and asks nothing
  more until a hello with another `streamId`.
- **Presence is said here.** Where health has `capabilities.viewersPresence`
  (`Viewers.hearsPresence`, at each bootstrap) each send also says `active:
  true` and `deviceKind` (`phone` or `tablet`; never `desktop`, the one kind
  that holds pushes back), and the heartbeat goes on, targets or none, on
  every screen while the app is in front. Going to the background says
  `active: false` with no targets at once (`AgentSessions.leaving`, before
  the foreground turns false and the link goes), waiting at most 1 s for a
  send still out. A server without the flag refuses the fields, so it hears
  of targets alone. See Presence and status.
- **Tiers** (`ViewerTier`): Here, Recent (gone at most 10 minutes) and
  Seen; the slot redraws at the next badge minute or tier change
  (`ViewerTier.nextChange`), never on a fixed tick.
- **Slot** (`ViewersSpec`): 104 wide whenever viewers are served, the same
  with 0 or 50 people, so the title never moves; four faces 18 apart at its
  end, then `+N`. Here wears a ring in the person's colour that breathes on
  the RenderThread (`RenderThreadBreath`, `viewer_ring_breathe.xml`) and a
  green dot, pops in on a spring and fades its ring as they go; faces move
  by translation alone. Recent shows its minutes, Seen is smaller and grey.
  A tap lists everyone: "here now", "4 minutes ago", "Nov 12". In a
  document the slot is the one indicator once served (as on iOS): its list
  marks who is editing in their cursor's colour, and adds editors the
  viewers don't name (older clients). Right to left it mirrors; at large
  text the minutes grow past their cell over the faces. `+N` is always
  drawn over the faces.
- **Where:** the chat's bar (`ConversationScreen(viewers)`) and a
  vault's beside its menu (`ViewerTarget.vault`; a local daemon's Surface,
  `surface`), and a document's, todo list's or calendar's (`ViewerTarget.artifact`).
- **Fixture:** debug builds have `ui.viewers.ViewersFixturesActivity`: the
  real store and slot over an in-memory computer (`--es viewers.screen
  chat|todo --es viewers.scene tiers|none|ten|live`). `LiveViewersTest`
  runs two people's sessions against a real team-mode daemon when
  `HAPPY_VIEWERS_ENV` names the JSON happy-agent's live fixture writes.

### Presence and status

Whether a person is online or when they last were, and the emoji and line
they set (happy-cluster's `presence` and `status` on `GET /v0/users?ids=`,
`GET /v0/users/:id/profile` and the caller's own profile). `presence/` is
the wire and state, `ui/presence/` the words and the editor; strings are
`strings_presence.xml` in every locale. Each shows only where health has
`capabilities.presence` or `capabilities.userStatus`.

- **Store** (`PeopleNow`, one per `AgentSession`): a page `follow`s the
  person it shows while resumed (`rememberPersonNow`). They are read then,
  again on `profile.updated` for them and on a hello that resumed nothing or
  has a gap. `presence.updated` is applied as it comes, and stands over the
  answer of a read that was out. Presence is the person's own, never who has
  a chat open (Viewers).
- **Words** (`LastSeen`, `presenceWords`): "online"; "last seen just now"
  under a minute, "5 minutes ago" under an hour, then "at 3:42 PM",
  "yesterday at 3:42 PM", "Dec 12" (with its year in another year) by the
  reader's days, clock and language; never seen says nothing. Said again when
  they change (`LastSeen.nextChange`), never on a tick.
- **Where:** a one-to-one DM's bar has the status's emoji after the name
  (never cut with it) and in its line the presence, then the status's words;
  the link while it isn't live, then typing, take the line over, and the
  Viewers slot isn't drawn there (the target is still held). Group DMs and
  channels keep their own line. A member's profile says both under the title.
- **The reader's own status** is a row of Settings › Profile
  (`AgentProfileScreen(onStatus)`) opening `StatusEditor`: an emoji, a line
  of at most 100 characters and the composer panel's `EmojiPane`. It shows at
  once and is put back when refused (`AgentProfileSource.setStatus`).

### Client tools

Agents acting in the person's own app: see what is on screen, open a link,
switch tab, add to a draft, open a web page. The contract is happy-cluster's
`docs/client-tools.md`; change it there first. `clienttools/` is the wire,
store and registry, `ui/clienttools/` the screens' side, the prompt and
Settings' page; words are `strings_client_tools.xml` in every locale. The
voice call's `CallTool`s are another feature.

- **A new tool is one entry** in `ClientToolRegistry.tools`: name,
  description, schema and reader (`ClientToolInput`), effect, confirmation,
  time limit, its words (`label`, `ask`, `note`, `details`) and `run`, over
  what `ClientToolsScreen` can do. Every tool needs its `ask`: an unattended
  run is asked about whatever it calls. No tool sends a message, approves a
  permission, answers a question, reads a secret or changes a setting. Schemas
  hold no `$ref`s, `unevaluated…` or look-arounds: one refuses the whole
  registration.
- **Store** (`ClientTools`, one per `AgentSession`): one owner coroutine,
  as `Viewers`. It registers after every hello, 250 ms after what is offered
  changes, and every 60 s; nothing without `capabilities.clientTools`. One
  the server refused (any 4xx: 400, 404, 409) waits for the next of those, as
  the same body is refused again; a network error or a 5xx is sent again
  after 1 s, doubling to 30 s.
- **Which app a request came from:** `AgentClient` says
  `X-Happy-Client-Id`, the `clientId` registered, with every request once
  health has said `capabilities.clientTools` (`Link.clientId`, given by
  `AgentSession.client` and shared by `onboardingClient`). It is added as a
  request goes out and never kept, so a message queued before a restart
  carries the new process's. One sent before the client is registered is
  known by its `deviceId`, which sends name from the bootstrap on
  (`UserEnvironmentReports.takes`), not from the first report. Nothing else
  sets it; `deviceId` in bodies and
  a form answer's `X-Happy-Device-Id` are other things.
- **When there are tools:** while a stack is on screen to act on
  (`ClientToolsEffect`): the activity started, the connection usable and its
  onboarding not over home. Else the list is empty. Behind another app or
  locked, the live link itself is closed (`AppGraph.setForeground`), so the
  registration ends with its stream. The effect hears the lifecycle itself,
  as a stopped activity composes nothing. `active` is resumed.
- **A call acts the moment its frame is read**: no answer from the server
  is waited for first, and nothing is put between the two. `AgentSession.follow`
  reads the stream apart from handling it, so a frame isn't behind a snapshot
  or the events before it; `ClientTools.Stream.frame` starts the call there,
  one step to the main thread, where it acts. Then the result is posted, the
  only post there is without `confirm`. With it, the prompt is up at once and
  on Allow (or a standing Always allow) `running` goes beside the act: its
  answer is never waited for and it isn't sent again, but a 409 to it is a
  cancel. `confirmMs` and `timeoutMs` run from the arrival, on a clock that
  counts sleep; past them nothing is started and nothing said.
- **Once per call ID**: `ClientToolLedger` holds the IDs this process has seen,
  cancelled ones too, with their answers, so a listed or repeated call is
  ignored, or answered the same again once it has ended. What a call has left
  to say outlives the stream: opening a web page puts the app behind the
  browser.
- **A suspended app's old stream runs nothing.** The app may be frozen with
  calls unread in it, long over by the time it wakes. `AppGraph.setForeground`
  says so on the main thread before it can be frozen (`ClientTools.suspended`):
  from then on calls from a `ClientTools.Stream` made before, or from a
  registration answered before, are dropped unseen. The return always opens a
  new stream, whose registration lists what is still open. Cancels count
  whenever they are read.
- **Actions wait on what changes, never on a timer**: `AppClientToolsScreen.shown`
  looks at once and then as the page on top, its conversation or the
  catalog changes. Overlays are put away without their exit animation.
  `create_draft` says `shown: false` when the text is saved for a conversation
  whose page hasn't shown it within 6 s: completed, as the draft exists, but
  the agent must not say it is on screen.
- **Asked** when the call says `confirm` or the tool is always confirmed.
  Always allow (`ClientToolAllowances`, on this phone, per connection and
  tool) passes over it for attended runs alone, so an unattended run's prompt
  doesn't offer it and `ClientTools.decide` takes no such answer there.
- **Prompt** (`ClientToolPromptDialog`): the app's words for the question;
  the conversation's title and the arguments in boxes, whole. Its buttons
  take no tap for the first 500 ms. It isn't a `TrackOverlay`, as a link from
  outside puts those away, which would answer Don't allow for the person.
- **Fixture:** `AutomataAppActivity --es app.tool open_web_page --es
  app.arguments '{"url":"https://example.com"}'` has the in-memory server
  call a tool (`ClientToolsAppServer`); answers are logged as
  `ClientToolsFixture`. `ClientToolsFlowTest` runs the whole app over it.
- **Against a real server:** `LiveAppActivity` (debug) runs the whole app
  over a happy-cluster on the computer, such as its `scripts/onboarding-gym`,
  through `adb reverse`; `--ez live.drop true` cuts its connections, and
  `--ez live.keep true` reopens it as the same phone. Its KDoc has the
  command.

### Documents, todo lists and calendars are artifacts

(A Happy Cloud server also has documents and todo lists that are not: see
"Documents, todo lists and quests that are tasks".)

happy-agent API.md, "Collaborative artifacts" (desktop 52d4dab55): a
`rich_document`, `todo` or `calendar` artifact (`CollaborativeType`;
`document` stays the uploaded file, "File") opens in its live editor, not
the viewer. `ArtifactEntry` decides by the route's type, else the
catalog's, else one `GET /v0/artifacts/:id` (a link names no type); a
file a link opened is always the viewer's. The editors are the ones the
Surfaces had (`ui/artifacts/CollaborativeArtifacts.kt`, `DocumentScreen`,
`TodoListContent`, `CalendarScreen`), their content read and written under
`/v0/artifacts/:id/todos|document|calendar` with the same bodies. Their
code and what the phone kept still call the ID `surfaceId`, as the wire
repeats it equal to `artifactId` (desktop's stores do the same). The title
is the catalog's (`ArtifactCatalogFeed`). The bar holds the viewers
(`ViewerTarget.artifact`) and `ArtifactMenu`: the editor's own items
(Deleted Todos, History), Rename (`PATCH /v0/artifacts/:id` `{title}`, a
new minor version), Change icon… and Remove icon where health says
`capabilities.artifactImages` or `entityAvatars` (`PUT`/`DELETE .../image`, the profile
picker's square JPEG as base64), Copy link to artifact, and Delete. Every
change names the version read (`If-Match`), once more over a `409`'s
`currentVersion`, and the answer goes to the catalog at once
(`ArtifactCatalogFeed.known`). Any other artifact's viewer has the
picture items alone in its ⋮. The Artifacts page's + (for a person who
may write) offers New document, New todo list and New calendar: a name,
then `POST /v0/artifacts` with a client id, and the new one opens. A row
shows the artifact's picture where it has no cover; kinds are desktop's
names (Markdown, Document, Todo list, Calendar, File). The Feed's entries
about them are `artifact` entries: a new todo's words are read from
`/v0/artifacts/:id/todos/:todoId`. There is nothing else: no Documents or
TODOs place, no other pages or create paths for them, no fallback for
an older daemon (desktop f911c0a44). Search finds them as artifacts (a
document under `document:<id>`, the daemon's key), and a daemon's
document, todo or calendar event opens its artifact. A
`happy://surfaces/<id>` that names no vault, channel or DM (on a local
daemon, no Surface) opens `ArtifactRoute(id)` (`vaultPlace`,
`openSurface`): they kept their IDs.

### Activity: Highlights and All

happy-agent API.md, "Feed", Highlights (desktop dbc3d4a, 691b4cc): one bar
row, Activity's mark and name, then Highlights | All where health says
`capabilities.feedHighlights`. Highlights (the default; a pick is kept per
connection) is `GET /v0/feed?highlights=true`, live entries placed by their
`highlight`, read anew on `feed.highlights.updated`; All is every entry on
the team. Covered or summarised artifacts are posts in both. The badge
(home's row, the drawer) is `highlightsUnread` alone, never the whole count.
Opening Activity reads it (`FeedLibrary.enter`: `POST /v0/feed/read-all`
with an empty body, through the outbox); entries open as they reached the
screen keep the dot until it is left (`leave`). There is no Team, Following,
peek or Mark All Read. Without `feedHighlights` (a local happy-agent)
Activity is All alone, with no switch and no badge.

### Feedback to the Happy team

"Send feedback" (the outlined megaphone, `Octicon.Megaphone`) opens one sheet, desktop's card (`feedback.*` strings), in
every mode: Happy Cloud, a paired or team Happy Agent, Happy CLI and signed out.

- **The report** (`feedback/`): `POST https://api.happy-clusters.com/v0/feedback` whatever the app is connected to, with
  `Content-Type: application/json` and nothing that says who sent it. The intake refuses a report whole for one unknown
  or bad field, so `FeedbackReport` holds exactly its fields and `FeedbackContext.checked` sends what wouldn't pass as
  null. `serverId` is health's `instanceId`, never the server's UUID; it and `serverName` are Happy Cloud's alone. Never
  put a chat's words, a title, a file's path, a name, an email or an account in it, in a log or in analytics.
- **The id** (`FeedbackStore`, one per app): the same trimmed text sent again is the same report, context and id
  included, because the first may have been stored; any other text is a new one. Nothing is sent again by itself: the
  intake allows 20 requests in 10 minutes from one address.
- **The thank-you** shows desktop's crow eating a worm (`StateArt.Reported`): once, then its last frame, not a button;
  with animations removed, that frame alone. The form reads it ahead (`WarmScenes`).
- **The draft** is a file in `noBackupFilesDir` with the last attempt in it, so it outlives the sheet and the process. It
  goes with the last Happy CLI account's sign-out, as the rest of this phone's state does.
- **The open page** (`ui/feedback/FeedbackPlaces.kt`) goes as its `happy://` link. A new page a link can name joins that
  list. Happy CLI's pages have no link; a member's profile is left out, as its link names a person.
- **Where it opens from** (`LocalFeedback`; without one, as in most layout tests, no way to it is drawn): the phone drawer
  over Settings (over Logout in onboarding); the tablet sidebar's foot, in one capsule with settings, where "New Tab" is
  its + alone if its words don't fit; on a tablet a chat's header (`FeedbackHeaderButton`), on a phone that chat's
  details (`detailsFeedback`); Settings › About; the signed-out screens' ⋮, over Get help.
- **Try it** against a stand-in, never the real intake: in a debug build `adb shell setprop debug.happy.feedback_host
  http://127.0.0.1:<port>` with `adb reverse` (loopback only), set before anything is sent.

### Phone drawer

Steve, on both phones: below the tablet split an agent connection has a
Material modal navigation drawer from the start edge
(`ui/connection/AgentDrawer.kt`, hosted by `TabletShell(drawer)` around
the stack, always in the tree so the stack keeps its place). Its header is
the open account's picture and name, which opens the account menu
(`AccountMenuDropdown`: switch, Add, Happy Cloud); then Home, Activity
(its unread count), Artifacts, Plugins and Pipelines where the connection
has them (`AgentDrawerItems`), and Settings at the foot. Every item and the
header's switcher is Material's 56 pill, fully round (`AgentDrawerSpec.itemShape`;
a card's 26 on it left flat sides, Kirill: "squished"), full width, which
the header lights as one when pressed. The item for the
stack's root is lit; anything opened from home lights Home. A pick is the stack's new root over
home at once (`MainPanel.drawerOpener`, the sidebar's `showRoot`), Home
pops to home alone (`showHome`), and the drawer closes. Such a root's back
is the drawer's ☰ (`BackOrSidebarToggle`, `DrawerButton`); system back
goes to home. Home's bar is the drawer's ☰ (`DrawerButton`, Steve: "it
should also have hamburger menu"), the account's avatar, which is the
account menu and switches as the drawer's header does
(`AccountMenuButton`; Steve wants the instance's picture kept), the
name and search; home lists the shared
bot, bots, tasks, then Projects (`AgentFeed.withoutPlaces`): the
projects, their conversations, worktrees and theirs, as the tablet's
sidebar and desktop's sidebar draw them, and none with desktop's Hide
projects (the user: legacy, but consistent with desktop). The drawer has
no Sessions place. Every home of an agent connection
starts so (`AgentHomeLeading`), the signed-out one and a Happy Cloud
server's waitlist or ban included (Steve: "no hamburger menu ... it should
be there"); their drawer has Home, the accounts and Settings, no places
(a session ended has none, a server holding its member out serves none). The drawer
opens from home's ☰, a root's ☰, and by a swipe on any screen of the
stack (Steve: "swipe should work as well on any screen"), pushed ones
included, but Happy Cloud's onboarding, a gate. The swipe is Material's
own drawer drag, which takes a horizontal drag that starts anywhere over
the screen: one that starts inside the system's back-gesture inset at the
window's edge is the system's (predictive) back, as on every Android app,
so nothing is excluded from that gesture (no
`systemGestureExclusion`); a scroller under the finger keeps its own
drag. `AgentPhoneDrawerTest` swipes it open over a screen pushed on home.
The
tablet's sidebar is home as before, its places card in the drawer's
order. Happy CLI accounts have no drawer.

### Home's sections

Steve: every section of an agent connection's home keeps its title on a
phone, as desktop's sidebar does (`HomeSectionTitle`, `AgentFeedSection.titled`:
all but the places card). A title (`HomeSectionSpec`: 15 semibold, 36 high)
has a 28 + at its end where it has
one (`HomeSectionAdds`): Bots asks the Chief of Staff for a new bot (desktop's
Cloud `botCreate` words in its composer, wherever a Chief of Staff is listed
and the person has `bots.manage`), Recent is New Tab, Channels makes or
browses channels (a search glyph named Browse where the person may only
join), Direct messages starts one. Projects and Spaces have none. Channels
and Direct messages are listed empty too, so a home with nothing else is
no empty page: their + is the way in.
A held bot row whose bot says `canRename` (docs/sidebar-folders-mentions-presence.md
§7) offers Rename bot, Change picture and Remove picture
(`ui/bots/BotRowActions`); a name that can't be saved keeps the prompt open
saying why, and a picked picture goes to the bot it was picked for
(`rememberPhotoPickerFor` keeps the target across recreation). Bot Settings
takes its name and picture from `canRename` and its instructions from
`editable`.

### New Tab

Every "New thread" entry is "New Tab" (`agent_search_new_task`), and plain
compose (`openNewTab`) opens it: a list that only picks what comes next and
goes there (Steve, 2026-12-26: "it is a list where it picks and navigates to
next screen, no inputs on this screen"; the same on iOS, not on desktop).
`ui/conversation/NewTab.kt` draws it and `NewTabRoutes.kt` has its routes. No
field, composer, checkmark or keyboard, nothing remembered, and opening it
makes no draft and asks the server for nothing. Rows: Thread, Channel and DM,
then Document and Todo list where the server has them (below), then nine
places (Spaces, Plugins, Automations, Widgets, Artifacts on its own tab,
Activity, the `AgentFeedRoute`, Handbook, Memory, Files), and Quests before
Handbook where the server shows them.

A row (`NewTabRow`) is edge to edge, at least 56 and growing with the font: a
32 picture 16 in, 12 on the name (16/21) over one truncated line of what it is
(13/18), a quiet chevron, and a hairline from where the words start. What the
connection lacks stays, dimmed and untappable. The pictures are the app's own
state animations, untinted (`NewTabAnimation`, as on desktop and iOS), once as
the page shows and again on a tap, a still with animations off. The list rests
at the header's foot, scrolls on under it, and from a medium window holds to
the content column (`contentMaxWidth`).

- Thread pushes new work (`ConversationRoute(keyboard = true)`), the plain
  empty conversation with its picture and note, home cards or private panel.
  The keyboard comes up as it opens, once, unless home cards show
  (`ConversationScreen(opensKeyboard)`).
  Short of room (a small screen, the keyboard up) nothing of it runs under the
  bar or the composer (`NewWorkRoom`, `newWorkPlaces`): the room Shared keeps
  empty for Private is given up, then the picture shrinks from 128 to 48, then
  it goes, and only then are the last words cut. A room under a row and its
  margin (56) shows none of it. With room for all, it is centred as ever.
- Document and Todo list make one with a tap, one however fast
  (`rememberContentCreation`, home's too), and open it in the list's place,
  its title to type. Refused, the list stays and says so, and a retry asks
  under the same IDs, so a lost answer never makes two. The rows are the kinds
  the server offers that the app knows, in its order (`ContentTasks.offer`),
  dimmed for someone who may not write.
- Channel and DM push their pickers (`NewTabFinderScreen`): a search field,
  "New channel" or "New group DM" (the existing `CreateChannelRoute` and
  `NewDirectMessageRoute`), Recent, and for DMs the people there is none with
  yet; no bots or agents. "Create #name" makes a public channel. One open or
  make at a time (`NewTabPickHolder` over `PageWork`): its row spins, a
  refusal is a toast, and a retry of a name keeps its mutation ID.

Back from new work or a picker is the list. Somewhere to stay (a channel, a
DM, a place, a home card's task) takes the list's place with everything over
it (`openFromNewTab`, `openChannelInPlace`, `openConversationInPlace`), so
Back goes to where compose was opened. Beside the tablet's sidebar the list is
the panel's root and wears its toggle; what takes its place wears it too
(`MainPanel` hands the mark on), and a thread or picker over it has Back. A thread keeps its own page as its
first message goes, so nothing on it restarts mid-send: the list under it is
marked instead (`passOnBack`), and `goBack`, which the header, the system's
Back, its gesture and a call all use, takes both off the stack.

What says more than "compose" skips the list, straight to new work with the
keyboard down (`composeConversation`): search's "New task with a picture" and
an agent's draft (client tools). An unsent draft reopened from Recent is its
own conversation, never the list. A Happy CLI empty chat also opens with the
keyboard down.

`NewTabLayoutTest` checks the pages (`NewTabSample` is them) and
`NewTabFlowTest` the flows and Back through the whole app; `NewTabShots` (with
`HAPPY_SHOTS_DIR`) draws them. `NewTabFixturesActivity` takes
`--es newTab.page list|thread|channel|dm`, `--ez newTab.private true` (the
pill) and `--ez newTab.cards true` (home cards).

A draft task with no title of its own is called "New Tab" wherever it is
listed or titled (home's rows, the agent page, search, the bar), italic in
the secondary colour, a placeholder never stored as its title
(`ui/connection/DraftTitle.kt`); its real title then shows upright in the
same line, which italic leaves the same height, so nothing moves.

### Hide subtasks

`sidebar.hideSubtasks` (§11), a user setting on only when explicitly `true`,
its switch behind `capabilities.hideSubtasksSetting` (`AgentSession.hideSubtasksAvailable`).
On, `AgentFeed.derive(hideSubtasks = true)` draws no subtask rows;
a parent with one at work still shows as delegating. Settings › Appearance
has the switch (`AgentPagesTags.HIDE_SUBTASKS`), written with `setSetting`.

### Inbox

The person's Activity inbox (happy-cluster's §12, iOS `InboxViewController`),
behind `capabilities.inbox` (`ConversationFeatures.inbox`) on Happy Cloud:
the Inbox place first among home's (the drawer's on a phone), its unread
beside it, and its page. `inbox/Inbox.kt` is the entry and `InboxStore`, read
on every reconnect and on each `inbox.updated` (a count only, so the held
pages are read again, at most 20); an `inbox.created` joins at once and
stays across a read that started before it; the bootstrap's `inboxUnread`
is the count until the first read. Marking read shows at once; the asks go
in order, one mutation ID for an entry's tries (three), and a "read all" is
never retried (it would read what came since). What the person may see
changing (`InboxStore.sightChanged`: a task left, a channel's
membership, a policy) reads it again; where the event names the place, its
entries go at once, and a read sent before the change is let go, so a lost
channel's excerpt never comes back. A read that fails is tried again, ever
more slowly, until one is taken; an older page that fails waits for Show
older. The page
(`ui/inbox/`) is New (unread) and Earlier, each a card, older pages read at
the list's end, ✓✓ for Mark all as read. A tap reads the entry and opens it:
a channel's or conversation's message, lit where `messageWindow` says so. A
`folder_shared` entry, left from when the server had folders, is no entry
(`InboxEntry.parse` knows no such kind). Tests: `InboxTest`, `InboxLayoutTest`.

### Recent, and no folders or pins

Steve took folders and pin groups off (the server sends `taskPins` empty and
refuses pin writes), so the phone has neither: no folder or group rows,
titles or menus, no Pin or Unpin on a task, and nothing reads `taskPins`,
`folders`, `task_pins.updated` or the folder events. Don't bring them back
from git history. Home is the places, Channels, Direct messages, Bots, then
Recent over every task the person is in, then projects. On Happy Cloud
(`AgentFeed.derive(recent = true)`) Recent is ordered by
`max(agent.lastActivityAt, membership.returnedAt)`, newest first, then task
ID; elsewhere (a Happy Agent) by the list's `orderKey`. A Space stays in the
places card while open (`OpenSpace`), and automata have no home section
(desktop's sidebar has none either): search finds them (`searchV2`'s
`automaton`, and the phone's own from `GET /v0/automata`). What was shared
with the person joins Recent (see "Sharing Spaces and automata"). A held draft task's preview menu ends with Discard draft.
Words are `strings_pins.xml` (Recent, a message's Pin and Unpin, Draft,
Discard draft) in every locale. Tests: `AgentFeedTest`, `ConversationReadsTest`.
Where health says `capabilities.sidebarLayout`, the sidebar layout below
replaces this order; the old pins stay gone.

### Widget scripts

A widget may carry a `script` (`{code, ui?}`, `WidgetScript`) that
runs on the phone and draws the card: the server's `render` at once, then
the script's; a script without `ui` may come without a `render`, an empty
card until it draws, or "This can't be shown here yet" where it never does.
The shared Rust core runs it, on a thread of its own: `packages/happy-widget-core`,
a copy of happy-cluster's `clients/widget-core`, never edited here. `buildWidgetCore`
builds its libraries whenever the copy changes, and store builds refuse to go
without them (`-Phappy.widgetCore=skip` is for development builds). A copy whose
interface changed needs `widget-core/bindings.sh`, which regenerates the committed
bindings in `widget-core/kotlin`; the build says so.
`WidgetScripts`, one per `AgentSession`, keeps one run per widget version for
every place showing it: started when first on screen, paused while none is or
the app is behind, closed on a new version, a delete or the session's end.
`WidgetCard` alone draws it, in the sidebar the script's own sidebar render
where the card hides nodes there. A `tool` action runs only as `widget.tap`, and only
once the script has drawn. An error keeps the last render.

The app holds no Python: every widget names the preamble its server runs before
a script by SHA-256 (`Widget.preamble`), which `WidgetTexts` asks that
server for once (`GET /v0/widgets/preambles/<hash>`, one at a time, backing
off, the widgets read again on a 404), checks against the hash and keeps beside
the connection's cache, the last four. Until it is there the server's card or
the empty one stands. A deploy changes the hash under the same `version` and
announces nothing; a running script is never restarted for it. An older server
names none, and none of its scripts start. Tests use
`FakeInterpreter`; `WidgetsFixturesActivity` runs the real core over the copy's
`preamble.py`, an asset of debug builds alone, and logs its times.

### Widget files, animated pictures and web pages

happy-cluster's docs/widgets.md (Files and caching, Web pages) and
docs/genui/RENDER.md (Animated pictures, Web pages) are the contract.

- **Files** (`WidgetFiles`): `images` and `pages` alike are kept on disk by
  their SHA-256, for the whole connection, whichever widget, position or
  version names them. One held is never asked for; 128 MiB, the least recently
  shown let go first. A script gets the server's `script.files` as sent, keyed
  by the `src` its code or `ui` shows each with.
- **Animated pictures** (`GenUiAnimated.kt`): an image's `animate` plays its
  frames over the still (`AnimatedImageDrawable`, Android 9 up; an APNG or an
  older phone keeps the still). "First shown" is per digest for the process
  (`AnimatedPictures`). A touch down plays it once and is not taken, so a tap
  still opens the viewer, which always plays. The frame it rests on after is
  `LastFrame`'s, taken from the file, since the system's decoder only goes
  forward. Animations removed: nothing plays.
- **Web pages** (`Element.Html`, `WidgetPage`): untrusted. Each runs in a
  WebView and a profile of its own on an origin under
  `WebViewProxyOverride.WIDGET_ORIGINS`, which only `BrowserProxy` answers
  (`Scope.Widget`): itself at `/`, under this app's own policy
  (`WidgetBridge`), and `/api/v1/…` as the widget's page API, the token added
  there. The policy's sandbox leaves the document an origin that is nobody's
  (`null`), so storage fails and no frame it makes is within its reach.
  Everything else is refused, and no `BrowserNetwork` is ever opened for it.
  **One known way out:** `<link rel=dns-prefetch>` and `preconnect` still make
  the phone look their host up, so a page can put a little data in a name. No
  policy, header, request interception or WebView setting stops it: seen with
  a packet capture on WebView 133, where only the override for every host
  stopped `preconnect`, and nothing `dns-prefetch`.
  The proxy override takes those origins alone, so pages on home leave other
  WebViews the phone's network. No storage, cookies, cache, windows,
  dialogs, downloads or WebRTC, and no JavaScript interface: never add one. A
  tapped link goes where an `open` action would. Where the phone's
  WebView lacks a feature this needs (`WidgetPageView.supported`), while it
  loads and where it can't, its title stands in the same box.
- **A page that started is never unloaded for being out of sight** (Steve's
  rule, desktop the same). `WidgetPages`, one per `AgentSession`, owns the
  running WebViews; a card's `PageSlot` only borrows one, by widget, digest,
  the card's `spot` (the Widgets page, the sidebar, a chat's row) and which of
  the card's pages it is. With no card to show it, it waits in `PageParking`,
  a view in the same window past its edge, moved there without being detached
  from the window, which would blank it. No timer and no limit: it ends when
  its widget is deleted, its file is replaced or the session closes. `HoldsWidgetPages`
  at the app's root gives it the activity's window; one made anew takes the
  pages over, and between two they hold the application's context. Paused only
  with the whole app. A card carried over home is a picture (`LocalPageStills`): its
  page stays in the row, a still of it shows. A renderer the system took is loaded again in place,
  when next seen. A theme change reaches a running page, drawn anew only
  where its WebView doesn't take it up. Tests: `WidgetPagesTest`; on a device,
  `WidgetsFixturesActivity` with `widgets.state`.
- **Base styles** (`Widget.pageStyle`): a `WidgetTexts` of
  `/v0/widgets/page-styles/<hash>`, put before the file. The app ships none.
  A drawn page is not loaded again for a new hash; one that can't be read yet
  has the newest held stand in.

`WidgetsFixturesActivity` (debug) draws the four example widgets every client
shares, on the Widgets page or on home, over a server on the phone's loopback
that logs each request; screenshots show these alone. Its `checks` are for
tests: each way to play, a page that tries every way out, a script that fails.

### Sidebar layout (spaces, pinned widgets, drag and drop)

Steve's new sidebar (happy-cluster docs/sidebar-layout.md; desktop's
`sidebar-layout` the reference), behind health's `capabilities.sidebarLayout`
(`AgentSession.sidebarLayoutAvailable`, kept). Without it home is exactly as
above. With it, home and the phone's drawer draw the server's layout.

- **Data** (`sidebar/`): `SidebarLayout` parses `GET /v0/sidebar` and
  applies each `SidebarOp` at once as desktop's `apply` does. The layout is
  kept with the chosen space under `sidebar-layout`, so it draws offline.
  `SidebarLayoutStore` reads on every HELLO and on a newer
  `sidebar.updated`, and never takes an older revision. Writes go in order,
  one at a time, each with one `mutationId` across its tries. A network
  failure is tried again until it is taken. A 4xx drops the op, reads
  again and says so (`failed`). New spaces and widgets carry `local-` ids
  until the server names them, and are still drawn under that first ID after
  (`State.madeAs`), so their rows stay the same rows. A pin joins the end of
  its widget, and a widget made here goes last (`afterWidgetId` its last one;
  left out the server says last too, null means first). One thing the person
  did is one change of one or more ops (`Change`): refused in part, the rest
  is let go too, with the widget it made. The last item out of a widget takes
  the widget along. An avatars widget holds anything but a split or a folder,
  three at most (`SidebarWidget.admits`, the server's `not_a_list` and
  `too_many_avatars`), and the first large avatar goes into an empty one
  rather than a second. Limits: 16 widgets, 96 pinned, 3 avatars.
- **Blocks** (`ui/connection/HomeLayoutModel.kt`): the feed's rows become
  item keys (`nav:activity` is Inbox, else Feed; bots, tasks, channels and
  DMs are listed, and a subtask folds under its task's block; a shared Space
  or automaton is `space:` or `automaton:`, its hold adding where it stands
  to Share…, and opening it is an open). Listed items
  the space hasn't placed show at the top of Recent. Hidden items show
  nowhere, and Plugins stays in the places card.
- **Screen** (`HomeLayout`, `HomeLayoutViews.kt`): the space strip is
  "Name ⌄" (Rename, Add pinned list, Add pinned icons, Add large bot
  avatars, Delete space, which
  never deletes the last space), one dot per space, and + (New space, New
  bot, channel actions). A horizontal swipe changes space when there is
  one beside it, so the drawer's own swipe still works. List widgets are
  cards of rows (a `widget:` entry's live card stands among them on its own, a
  cards' gap from each neighbour: `LayoutGap.within`, which `HomeLanding`
  reckons with too), icons widgets a grid of 4 tiles, avatars widgets desktop's
  large grid of 3 (each a bot's 44 avatar, or any other entry's mark as
  large, over its name, 12 medium, its name shimmering while it works); every
  tile is its own small card, tiles 6 apart and a grid 6 from what is before
  and after it (`HomeLayoutSpec`, `HomeTiles`). Every line fills the whole
  width, a short one's tiles sharing it, icons and large avatars alike (Steve,
  2026-12-29). A tile glides to its place and width when the grid changes. A
  large avatar's name is cut for that width at once, never anew on the way; only
  its middle glides, with the picture's. An empty widget is a hint card whose ✕
  removes it, except an empty avatars widget, which is nothing at all (no card, no
  gap) as on desktop until something is pinned into it.
- **Pins and removal:** a row's or tile's held menu (and the chat preview's)
  starts with Pin / Pin as icon, or Unpin, then Pin as large avatar where the
  space's avatars have room (or it has none), then Remove from sidebar.
  A swipe left on an entry is the same Remove (`SwipeToArchive`). Without
  this layout a task's swipe leaves it on Happy Cloud, and archives it on a
  person's own Happy Agent where they may (`canArchive`), else leaves it:
  that agent never cleans up a task everyone has left (`ArchiveTarget`).
  Removing only hides the item (`entries/remove`), never leaves the task,
  and shows "Removed from sidebar · Undo" for 5 s. Opening a hidden or
  unplaced item sends `entries/open`.
- **Drag** (Steve; iOS's SidebarLandingLayout, SidebarCarryPose and
  SidebarArranger): hold, then move, carries a row or tile. The list is
  measured once as it lifts (`HomeListContent`, every row's height reckoned,
  on screen or not) and the finger is read against that alone
  (`HomeLanding.Aim`). Near the pins nothing moves until the drop: a grey line
  says where it lands, and once the finger rests (within 10 dp for 0.14 s,
  `HomeLanding.Rests`; never while the list scrolls under it) the other forms
  it can take come out at the line's end, and stay while it moves among the
  rows (small icon, large avatar, a small icon with "+" that starts an icons widget
  at the line, only where some icons widget has items, it isn't alone in one,
  and the space has room; none for a split or folder), picked by moving right
  along the line and never by drifting in. A new widget never splits a list.
  A grid takes it between its tiles. Its own grid, and the recents for one of
  them, part for it. Down among the recents it is unpinned. The middle 40% of
  a folder's row takes it in, which stays closed; the outer 30% are before and
  after it. A widget goes whole by the small bar over it (`HomeLanding.handle`,
  held 180 ms, only where there are others). `homeLayoutLanded` says what a
  drop makes of the cards and which `HomeLayoutChange` it is.
- **Its picture** (`HomeCarryPose`, `HomeCarry.kt`) keeps one shape on its
  way: it shrinks once, off its own place, and takes the form of what is under
  it only when the finger rests, or at once on a form offered (Steve found one
  that changed at every place jarring). It goes from one to the next without a
  cut or paling: a critically damped spring, rate 28, that keeps its speed. It
  is made while the finger still holds (`HomeLayout.hold`), so lifting costs
  little. What it left is an empty place with no ground of its own: the card
  is drawn whole behind its rows (`HomeLayout.grounds`), or the place would
  cover the rows that glide past it. The row there takes no press's light
  meanwhile (`Unlit`), which would flash as it comes back. Let go, it follows its
  place in the list every frame, is down in about 0.35 s, and hands over in one
  frame to a row that is drawn exactly as it is. The dropped order holds until the store's agrees (`homeLayoutAgrees`,
  4 s at most), so a late answer moves nothing. Never tell the list to scroll
  where it would hold still by itself: `requestScrollToItem` to another place
  drops every row's glide (`HomeLayout.put`). A gesture the system takes away
  comes as a consumed lift, and puts it back.
  `HomeCarryTest` plays a finger over the real home and reads every frame,
  where each row stands and whether it is seen;
  run it after any change to home's list. The rest is pure:
  `HomeLandingTest`, `HomeCarryPoseTest`.
- **Split tabs:** an entry `split:<id>` with its two items in the read's
  `splits` (`SidebarSplit`), made on desktop, which shows them side by side.
  The phone never does: `AgentFeedRow.Split` is one 48 row in two equal
  halves (`SplitRow`: mark, 15/20 name, dot, a hairline between), and a tap
  on a half opens that entry as its own row would. It stands in list widgets
  and the recents alone (Steve, 2026-12-21): icons and avatars refuse one
  (`SidebarWidget.admits`), its hold offers no Pin as icon, and one the
  server still sent among icons is its leading item's plain tile. Subtasks under the two aren't drawn. A hold on either half
  is the split's: Separate tabs first (`DELETE splits/{id}`, only where
  health says `capabilities.sidebarSplits`,
  `AgentSession.sidebarSplitsAvailable`), then pins and Remove, which hides
  both. It is carried as one. With only one of the two in the feed, that
  row stands alone. A split can't be made here; Undo of a removed one is
  the only `POST splits` (the halves come back equal).
- **Tab folders** (Steve, 2026-12-25; happy-cluster docs/sidebar-layout.md,
  "Folders"; `/v0/sidebar/folders`), only where health says
  `capabilities.sidebarFolders` (`AgentSession.sidebarFoldersAvailable`,
  `HomeLayout.folders`): an entry `folder:<id>` with its items in the read's
  `folders` (`SidebarFolder`), the server's and not one member's: its
  unguessable ID is its link, and everyone who has it sees the same items in
  the same order (`sidebar.updated` refetches). It stands in list widgets and
  the recents alone, as a split does (`SidebarItem.isGroup`), and holds no
  split or folder. `AgentFeedRow.TabFolder` is one row (`TabFolderRow`): its
  mark its own picture (`SidebarFolder.icon`, the read's `avatar`), else the
  first item's (`ownPicture`: a bot's avatar, a task's,
  channel's or Space's own icon), else `folder-outline`/`folder-open-outline`;
  its name, the count while closed, and a chevron. A tap opens or closes it
  (the phone's own, kept with the layout as `expanded`); open, its items are
  drawn under it a level in (`HomeLayoutSection.nested`), and they stand
  nowhere else in the space. Its hold: Rename folder, Pin or Unpin, Ungroup (`DELETE`), Remove from sidebar. Any other
  entry's hold adds Add to folder (the space's folders, then New folder, a
  prompt) and, in a folder, Remove from folder; Recent's + offers New task
  and New folder. Carrying: a folder takes its open items along and lands only
  where a split may; an entry let go on the middle of a folder's row goes in
  last (`items/move`), among an open folder's items there (`afterItem`), and
  anywhere else an item leaves its folder (`entries/move`). `happy://folders/<id>` and
  `link.happy.page/#1/<instance>/folders/<id>` (`HappyLink.Folder`) open home
  with the folder open, joining it (`entries/open`) where the space shown
  hasn't it. Every change is laid over the server's last answer
  (`SidebarOp.CreateFolder`…`DeleteFolder`). The chat picker reads a folder
  as its items. Where health also says `capabilities.sidebarFolderShares`
  (`AgentSession.sidebarFolderSharesAvailable`, with `capabilities.shares`),
  the folder's hold offers Share… after Rename (Steve, 2026-12-25: "allow
  share and pick a user to share with"): Share folder, the people sheet
  ("Shared with people" below). A folder's link is offered nowhere, though
  one still opens. While another member has it too (`SidebarFolder.shared`)
  its row wears small people before the count (`SharedGlyph`).
  A folder shared with the person comes in as its share's `Shared` row under
  the same key, which `withFolders` folds into the folder's row: New, and
  "Shared by <name>", until it is first opened (`folderSeen`, `POST
  /v0/shares/seen`). Where health says `capabilities.sidebarFolderAvatars`
  (`AgentSession.sidebarFolderAvatarsAvailable`), the hold's Rename folder is
  Edit instead (`editFolder`, the picker every entity has):
  the name goes as a rename does, the picture by
  `PUT|DELETE /v0/sidebar/folders/{id}/avatar`
  (`SidebarLayoutStore.setFolderAvatar`), whose answer is the whole sidebar;
  greyed until the server has named a folder made here. Add to folder shows
  each folder's mark by its name (`AlertButton.leading`), and a folder link's
  card its name and picture, the sidebar's own, live, else read once
  (`readFolder`). Tests: `TabFoldersTest`, `TabFoldersLayoutTest`.
- **Fixture:** debug `ui.connection.SidebarFixturesActivity` runs the
  real store over `SidebarFixtureServer` (in memory, the server's
  refusals included), with extras `sidebar.space`, `sidebar.empty`,
  `sidebar.raise` (an item the server adds), `sidebar.offline` and
  `sidebar.latency`. It logs the server's layout after each write under the
  tag `sidebar-fixture`. Words are `strings_sidebar_layout.xml`, and the
  tests are `SidebarLayoutTest`, `HomeCarryTest` and `SplitTabsLayoutTest`. `sidebar.split`
  shows split tabs in the pinned list and the recents, `sidebar.folders` a
  tab folder pinned (open) and one in the recents, shared by Ada and new; its
  Share… posts to the fixture server's `/v0/shares` (`members`, `sharedOut`,
  `shareIn`).

### Handbook, Memory and Files

Three team pages, each a place on home and the drawer, a sidebar item
(`nav:handbook`, `nav:memory`, `nav:files`; the keys aren't gated) and a
"Go to" row on New Tab, as Widgets and Artifacts are. `AgentFeedRow`
`Handbook`, `Memory` and `Files` are `homePage` rows (`teamPage`), opened
through `HomeRowOpeners.onOpenTeamPage` / `LocalTeamPageOpener` and
`agentPlaceRoute`; on a tablet each is its own `MainPanelKey`.

- **When shown.** Handbook: health's `capabilities.handbook`
  (`AgentSession.handbookAvailable`, kept). Memory has no health flag (it is
  the `memory` feature plugin): it shows where the handbook does and the
  feature isn't known off; a `403 feature_not_installed` from its routes
  notes it off (`features.note`). Files: `capabilities.vaults`.
- **Data.** `handbook/Handbook.kt` reads `GET /v0/handbook` and
  `/v0/handbook/{id}` (a page agents don't follow the latest text of,
  `HandbookItem.behind`, reads that by `?seq=draftSeq`); `memory/Memory.kt` reads `GET /v0/memory/graph`
  and `/v0/memory/entities/{id}`. `ui/knowledge/KnowledgeSource.kt`'s
  `rememberLive` shows the kept copy first, reads on HELLO and on its event
  (`handbook.*`, `memory.changed`), and keeps what it shows through a
  network failure; 403/404/501 is "not available". Labels are the server's:
  `crm/billing_contact` is "Billing contact" (`Memory.labelOf`, a
  predicate's hint label first).
- **Handbook** (`ui/handbook/`): search, then loose pages, each top-level
  category (its subfolders' pages in it), the reader's private folder last,
  each an `ItemGroup`. Badges are pills. Read-only. An edit takes effect by
  itself, so nothing here says draft or offers to apply; only a page still
  `pending`, or with a `publishError` (a size limit), has one quiet line that
  agents don't follow its latest text yet, and why.
- **Memory** (`ui/memory/`): Graph and Table. `MemoryLayout` is a
  deterministic force layout (classes held apart, turned to run down a
  phone); classes take home's tile tones by their rank in the graph
  (`MemoryColors.learn`), so the largest seven never share one. Names are
  placed selection first, then classes, and never cross. The table has one
  column per field, links as chips. An entity's page is its Gen UI card
  (only HTTPS opens), its links and its history.
- **Files** (`ui/vaults/FilesScreen.kt`): every vault the reader
  sees; a row opens the vault (`openVault`).
- **Fixtures.** `KnowledgeFixturesActivity` (debug):
  `--es knowledge.open handbook|page|behind|memory|table|entity|files`,
  `--ez knowledge.offline true`, `--ez knowledge.memoryOff true`.
  Tests: `HandbookTest`, `MemoryTest`, `KnowledgeScreensTest`; `HandbookShots`
  (with `HAPPY_SHOTS_DIR`) writes the Handbook's pictures.

### Sidebar visits (unified visit)

Steve, 2026-12-25: whatever the person opens, from any way in, tells the
server once, and the server adds it where it is missing ("nothing ignored":
every kind is a real sidebar item). `SidebarVisitsEffect` (in `HappyApp`,
beside `PipelinesOffEffect`) watches the app's one back stack and, for each
page entering it (once per `NavBackStackEntry.id`; coming back is no visit),
sends `POST /v0/sidebar/entries/open {item, mutationId}` with **no** `spaceId`
(`SidebarLayoutStore.visited`, `SidebarOp.VisitItem`): every space of the
person's shows it on top of its recents where it stands nowhere or was taken
out. It is the one place; never add a per-tap or per-screen open call.

- **Keys** (`SidebarVisits.itemOf`): a conversation is `bot:`/`task:` (home's
  row), `automaton:` (a shared row or `AgentKinds`), else `agent:<id>`, which
  the server turns into a root conversation's own item; `channel:` (channels
  and DMs), `space:`, `widget:` (Widgets opened on one), `artifact:<id>`, `vault:<id>` (any page of a vault),
  and the pages `nav:activity` (the Feed), `nav:inbox`, `nav:artifacts`,
  `nav:spaces` (Artifacts opened on Spaces), `nav:automations`, `nav:files`,
  `nav:handbook`, `nav:memory`, `nav:pipelines`, `nav:plugins`,
  `nav:quests` (flag `quests`), `nav:widgets`. Settings and Happy Agent's sessions send nothing.
- Visits wait (10 s) for `sidebarLayoutAvailable`, so a push or link that
  opens the app is still visited. Locally a visit lays the item over every
  space at once; a refused one shows no failure.
- **Drawing the newer kinds.** `sidebarEntryRows` makes the rows of placed
  `artifact:` (the artifacts catalog, else `GET /v0/artifacts/:id` through
  `ReferenceReader.readEntries`; `AgentFeedRow.Artifact`, its avatar or kind's
  glyph), `vault:` (`AgentSession.vaultList`; `AgentFeedRow.Vault`; one
  sent or kept as `surface:<id>` is the same item, `SidebarItem.read`) and
  `agent:` (the catalog's title, else `GET /v0/agents/:id`;
  `AgentFeedRow.AgentEntry`, home's mark where home lists it) entries; one
  whose data isn't here is not drawn. `nav:spaces` is
  `AgentFeedRow.SpacesCatalog`. All of them hold with the layout's menu (pin,
  pin as icon, remove, split) and open through `onOpenTeamPage` /
  `agentPlaceRoute`, a conversation through `onOpenConversation`.
- **Activity and Inbox** (the rule on every client): `nav:activity` is the
  Feed and `nav:inbox` the inbox (`AgentFeedRow.Inbox`).
- **Only what the server places** (Steve, "Close this gaps"): the new sidebar
  draws nothing outside the layout; Inbox, Plugins and Spaces stand where the
  server places `nav:inbox`, `nav:plugins` and `nav:spaces` (it places them by
  default, with every vault as `vault:<id>`). Only bots, tasks and
  channels the server keeps in the recents on its own show before their
  placement arrives. The Quests page is the entry `nav:quests` (flag
  `quests`), one row or tile as any other page's, with no quest under it.
  Happy Agent's projects stay under the recents. The drawer and the old
  sidebar are unchanged.
- **Pages within pages** are visited as their page: a pipeline, run or node
  `nav:pipelines`, a plugin's pages `nav:plugins`, a handbook page
  `nav:handbook`, a memory entity `nav:memory`, a vault's or document's or
  todo list's history, trash or version `artifact:<id>`. Settings pages (a
  channel's, a bot's, a conversation's details) are no visit. The one switch
  the stack doesn't see, Artifacts' Recent/Spaces chips, visits
  `nav:artifacts` / `nav:spaces` itself (`ArtifactsScreen.onPicked`).

### Documents, todo lists and quests that are tasks

Steve, 2026-12-27: "creating a doc === create a task. Moreover task can
transform itself to a document or todo. But only once", and "it is either
private or shared for now remove all sharing". On a Happy Cloud server a
document or todo list is an ordinary task with content (happy-cluster's
docs/documents.md), and so is a quest (below). Its ID is its agent's; its name, picture, owner, privacy,
menu, row, link, mentions and pushes are the task's, and nothing of them is
written a second time. The task and its agent say so in
`about: { kind, id, format }`. The `rich_document` and `todo` artifacts stay
untouched, and neither's ID is ever asked on the other's routes.

- **Kinds.** `ContentKind` is the one list of what this app can show and in
  which `format`; `ContentLook` how each looks and its page. Never compare with
  a kind elsewhere. An unknown kind or format is the plain task it is, never an
  error and never dropped. Another kind is an entry in both and its own
  module; there is no generic content layer, and don't build one (Steve).
- **When shown.** Each kind by its own flag in `GET /v0/config`'s
  `featureFlags` (`ContentKind.flag`): `documents` for documents and todo
  lists, `quests` for quests, `task_artifacts` for artifacts, and none needs another
  (`ContentTasks.offer`, `ContentTasks.shows`). `taskContentKinds` lists what
  New Tab makes, in its order; a kind whose `ContentLook` has no art or
  description (a quest) is never offered there. Off, a task with content is a
  plain conversation. No list, no rows.
- **Mark.** Without a picture of its own, a task with content wears its kind's
  New Tab picture, bare (`ContentMark`; Steve, 2026-12-28): a document the
  memo, a todo list the checkmark, the Telegram stickers Steve supplied
  (`app/src/main/scenes/PROVENANCE.md`). It plays once as its row appears and
  holds its last frame; that frame as a still (`ContentLook.still`) stands in
  until the animation is read and with animations off. Nothing follows the
  row's title to say its kind; a task with a picture of its own has the kind's
  glyph at its corner (`ContentBadge`). A quest has no picture of its kind: it
  wears its own, else the placeholder its ID picks.
- **Page.** `ContentPageEntry`, in the conversation's own route, shows the
  conversation alone, or the content with it in the right sidebar
  (`ContentWithSidebar`: beside where `PanelRules.fits`, a rule of the room
  there is and not of the device, else over it, back returns). Folded while the
  person writes in the content, that stays in front and the conversation is
  beside it again unfolded (`ContentSidebar.fit`). The chat is one place in the composition, so a task that gets
  content while on screen turns in place, once, its sidebar open and its unsent
  words kept. A message link, a prefill or a reply opens the sidebar. An agent
  this phone hasn't met is read first (`meetContent`).
- **Name.** Null until it has one; "Untitled document" / "Untitled list" is a
  placeholder, never sent. An untouched title saves nothing. The name the
  server gives it shows live without touching the keyboard, and what the
  person typed wins (`TitleField`). The title has all
  the bar's free room (`ViewersRoom`): as viewers' faces come, where a whole
  `ViewersSlot` has them, only its end shortens; while it is edited they wait.
  Every other bar keeps the fixed slot.
- **Drafts.** One from New Tab is its creator's until its first title, content
  or message, by the server. `createContent` returns to the empty draft of the
  same kind; New task never does. Opening one writes nothing: the editor's own
  first line waits for the first real change (`DocumentEditor.startLine`).
- **Writing.** The task's `canEdit` and the person's role (`ContentTask.writes`);
  a 403 from a content route turns it off too. Someone who only reads has no
  fields, ticks, drag or cursor, and "View only", live.
- **Editors.** The artifacts' own (`DocumentScreen`, `TodoListContent`), their
  routes and frames chosen by `DocumentHome` / `TodoHome`. A todo list lies on
  the channels' wallpaper ("Let's use same bg as in chats"), still under the
  list, its cards filled (`LocalCardGround`); documents and the old artifacts
  keep the plain page.
- **Loss.** Made private, a policy, or gone: `ContentTasks` settles it by
  asking for the agent, and only an answer that it isn't theirs is a loss.
  Then the content, conversation, unsent work and alerts leave the phone at
  once, and nothing under way writes them back (`forgetTask`, `goneChats`).
  `ContentEffects` closes its pages and says so. Keep the tests for it.
- **Refused edits** (403 or 404) stop, and `UnsavedEditsAlert` says so with
  the words to copy.
- **Tests.** `FakeContentServer` answers as happy-cluster does;
  `ContentScreensTest`, `ContentTasksTest`, `ContentCatalogTest` and
  `NewTabFlowTest` run over it. `ContentLiveTest` runs two members' phones on
  a real local happy-cluster, and is skipped without `HAPPY_LIVE_CLUSTER`.

### Artifacts that tasks hold

Steve, 2026-12-30: "allow tasks to turn themselves into artifacts similar to
todo and documents". A task whose content is an artifact
(`ContentKind.Artifact`, flag `task_artifacts`, off by default) holds it: the
section above is all true of it, agents alone make it, and it is never in the
catalog, the Feed, search or `happy://artifacts` links. Its link is the task's.

- **Source.** Agents' and artifacts' IDs share one alphabet and an artifact's
  can be chosen, so an ID never says which one is meant. `ArtifactSource`
  (`Catalog` or `Task`) does: every read, page request, Gen UI action and
  result goes by its `route`, and everything kept, staged or remembered by its
  `key` or `fileKey`. Never build an artifact's path or key from a bare ID, and
  never take `artifactId` in a version's body for whose it is (a task's has the
  agent's ID there). A Gen UI result names exactly one of `artifactId`,
  `taskArtifactId` and `toolCall`; one that names more is dropped.
- **Page.** `ArtifactContent` draws the catalog's viewer (`ArtifactScreen`)
  under the task's bar (`ArtifactChrome`): History and Files in its menu, no
  Share, Delete or picture of the artifact's own, and no browser buttons. An
  HTML app fills the page under that bar (`ArtifactAppInPlace`), as the way
  back and to the conversation is there. A linked file has `TaskArtifactFileRoute`.
- **Message buttons.** A Gen UI version's `message` button sends its words
  through the task's own `Conversation`, as a card in that chat does, so
  offline, retry and the draft are the chat's; the sidebar opens at the
  newest message, and the words go once that conversation was read (before, it
  would send the server's default model for the agent's own) (`ContentPlaces.converse`, `ConversationPlace.sent`). Off for
  who may not write, on a linked file's page and in the catalog, which has no
  conversation.
- **Who wrote it.** An agent of another task may, which this task's readers
  may not see: the server says its ID alone (`source`, `updatedSource` and
  `botId` are null). Never read or ask for that agent. A card's origin is the
  task's own agent (`readGenUi`), where its results and computer links go.
  History names no author; were it to, one that can't be named is "An agent".
- **Live.** `TaskArtifact` follows `taskArtifact.updated` and reads again on
  each connection: a newer version takes the shown one's place once it is read,
  with no Refresh; one picked in History stays, under its banner.
- **Unknown type.** Known only once read, so the page gives way to the
  conversation (`ContentTasks.plain`) until the artifact changes.
- **Loss.** Its files are its readers' alone (`no-store`): they are never put in
  the `MediaLibrary`, and what a card chose and what was staged go with the task.
  A page's streams end with a `closed` frame or without one: neither says why,
  so neither closes the page here. The task's loss does (section above).
- **A real server's answers** and events are in `src/test/resources/task-artifacts`,
  as recorded: `RealServerTest` and `GenUiRealServerTest` read them with the
  app's own code. A fake server says what they say: what a card was compiled
  to is served and never in a version's `files`.
- **Tests.** `TaskArtifactTest`, `ContentScreensTest`, and on a device
  `TaskArtifactDeviceTest`.

### Happy Cloud quests (prototype)

Steve, 2026-12-25, named quests on 2026-12-29 (they were "projects"), tasks
with a shared chat since 2026-12-30 (happy-cluster docs/quests.md). A quest is
a task whose content is a quest (`ContentKind.Quest`): its ID is its agent's,
and its name, picture, owner, privacy, chat, tab, link and row are the task's.
Everything in the section above holds for it; only what is its own is here. The
code is `Quest*` (`quests/`, `ui/quests/`). Happy Agent's projects are another
thing and keep the word: `projects/`, `AgentCatalog.projects`,
`AgentFeedSection.Projects`, folders on home, `happy://projects/<id>`, and
Settings' Hide projects, which is theirs alone.

- **When shown.** Only on a Happy Cloud server whose `featureFlags` hold
  `quests` (`questsOffered`), whatever `documents` says. Off: no page, no entry
  to it, links inert, and a quest is its plain conversation.
  `QuestsStore.shown` says so (a kept list counts until the config is read).
- **Its tab** (`QuestContent`): the page, bar, menu and sidebar of every task
  with content, its picture (72), name (22 semibold) and owner ("Owned by …",
  nothing without one) centred, nothing else. It has **no routes of its own**:
  never ask for, or subscribe to, content of a quest. Its menu has no Past
  entry (`ContentLook.past` is null). New Tab never offers to make one; agents do.
- **The list.** `QuestsStore` (`AgentSession.quests`, null off Happy Cloud)
  reads `GET /v0/quests` when the flag turns on, on HELLO and on
  `quests.changed`, with or without a `questId`, keeps it as the `quests`
  resource, and drops it when the flag goes off. The order is the server's
  (newest first). `ownerUserId` may be null, and unknown fields are ignored. A
  quest without `taskId` (a server from before they were tasks) is listed and
  opens nothing.
- **Events in any order.** `task.updated`, `agent.updated` and
  `quests.changed` each turn an open chat into its quest alone: a quest that
  comes onto the list has its agent read where the phone holds it as an
  ordinary one, and one that leaves it is asked for (`ContentTasks.unlisted`),
  so one made private closes whichever says so.
- **No list of quests on home** (Steve, 2026-12-30): neither the old home nor
  the new sidebar has a section of them.
  - **Quests page** (`QuestsRoute`, `QuestsScreen`): every quest in one card
    (`CardRow`): avatar (`QuestMark`), name, its owner's name. A row opens the
    quest's conversation route, the same tab as its sidebar row, a link or
    search, also for someone who isn't in it. Its hold is Edit, for whoever may
    edit the task. Loading, a failed first read with Retry
    (`QuestsStore.failed`), and "No quests yet". No create, search or order. It
    leaves the stack where the server shows none (`QuestsOffEffect`).
  - **Ways to it.** `AgentFeedRow.Quests` is one of home's places
    (`teamPage`): `nav:quests` in the new sidebar, the phone's drawer, the old
    home's places card, New Tab's Go to (no row at all without the flag, where
    the others are dimmed) and search.
  - **In the sidebar** a quest is its task, `task:<taskId>`, an ordinary
    conversation row. The item `quest:<id>` is gone: one still in a kept layout
    is dropped, and so are the pages older builds saved (`QuestRoute`,
    `QuestBeforeRenameRoute`, `retired`). Never rename those two.
- **Rename and icon** are the task's (`rememberTaskIconActions`): its
  `canEdit`, `PATCH /v0/tasks/:id` and the task's avatar routes. There are no
  quest routes for either.
- **Search.** The server answers `type: "task"` with `about` and `avatar`
  (`SearchHit.Task.content`); there is no `quest` type, and a cloud server is
  never asked for `project`. The phone's own search finds the listed quests
  (`AgentFeed.questList`) under their conversation's key `agent:<id>`, so the
  two fuse. Either draws the quest's avatar and name with "Quest" under it, and
  opens its tab. The Quests page is found as `home:quests`.
- **Links.** Share gives `happy://agents/<id>`. `happy://quests/<id>` and
  `/quests/<id>` open that agent's conversation, and read as the quest's name
  (`References.quests`); without the flag they are inert.
- **Tests.** `QuestsTest`, `QuestRouteTest`, `QuestsLayoutTest`, and
  `ContentScreensTest`'s "A quest" over `FakeContentServer`.

### Sharing Spaces and automata

Behind health's `capabilities.shares` (`ConversationFeatures.shares`,
`AgentSession.sharesAvailable`). `shares/Shares.kt` is the wire and
`SharesStore`: `GET /v0/shares`, read on every connect, on `sidebar.updated` and
when home resumes; `GET /v0/automata`, mapped by `agentId`, read on connect
and on any `automaton.*` but `automaton.canvas`, and kept on the phone. It is
the only list of automata (see "An automaton's chat and canvas"). Mobile never reads `GET /v0/sidebar`. Opening a
shared item (`SharesStore.seen`) clears its New at once, and `POST
/v0/shares/seen` goes once, with one mutation ID, only when the item was new. The
viewers stream naming the item clears it on the server too.
`AgentFeed.derive(shared)` puts an `AgentFeedRow.Shared` in Recent by its `at`
(on Happy Cloud among the tasks by activity, elsewhere before them). A new
row is 66 high, with "Shared by <name>" and a New pill; once opened it is a
plain 48 row (`SharedRowLayoutTest`). Its hold offers Share… (only where the
entry's `canShare` is true) and Share link (the Android sharesheet,
`shareLink`). Share… (`ui/shares/ShareDialog`) is a searchable multi-select
of the server's members, with an optional message, that posts `POST
/v0/shares`. Each refusal (403, 404, 400, 409, other) has its own words. Share…
also appears in the Spaces catalog's ⋮ (`Space.canShare`), in the Space
window's top-end controls (`SpacePresence`), and in an automaton's
conversation bar (`AutomatonBarActions`). Each place hides it when
`canShare` is missing. While a Space or automaton is on screen, the viewers
stream names `{type:"space"}` or `{type:"automaton"}`
(`ViewerTarget.space`/`automaton`). The Space window shows the same
`ViewersSlot`. Search finds open and shared Spaces and the automata locally
(`AgentSearchSources.spaces`/`automata`), drawn and opened as the daemon's
results are. Words are `strings_shares.xml` in every locale.

### Share anything (Steve, 2026-12-22)

Everything with a link is shared through **one share sheet** (`ui/shares/ShareSheet.kt`,
`LocalShareSheet`, one per account stack from `HappyApp`; Steve, 2026-12-23: "share and then
opens modal with ability to copy link or to send to a chat", the same on iOS and desktop). A
bar's Share button, or a single **Share** row in a hold or More (no submenu), puts up the
bottom sheet (`ShareSheetHost`/`ShareSheetModal`; a Space's window puts up its own): the title
"Share <name>" (`share_sheet_title`), a row of two actions, **Copy link** (copied; it reads
"Copied" for a moment; the link is never shown) and **Share** (the system's chooser,
`shareLinkSheet`), then the chat picker's search and list (`ChatPickerBody`, the one
`ChatPickerScreen` draws). An artifact row's More offers Copy link alone only outside an account's
stack. A file's own bytes to another app are "Share file" (`share_sheet_share_file`: a held
picture or video, a vault entry), kept apart from Share.

**The chats come from one place**, `rememberShareChats` (`ui/shares/SendTo.kt`), on the sheet's
own session, whatever opened it: what a Share passes is only its `Shareable` (link, title, role),
so no entry point can leave the list empty (desktop's bot rows once did). It is
`rememberChatPickerContent` (`subtasks = true`) over the person's channels, DMs and people, and
the bots, tasks, automata and subtasks their role writes to (`CONTENT_WRITE`), recent first. One
pick, no note: the sheet goes and `[Title](link)` (`ShareSheet.message`) goes at the **end** of the
chat's draft, after a space or a newline (`MessagingTextDrafts.after`), never in its place, and
the chat opens (`sendLinkTo`) with the caret after it and the keyboard up. Nothing is sent. A
channel's or a person's DM (opened or made with `openDm`) uses `MessagingSource.drafts.append`
then `compose` (which focuses its composer); an agent's uses `AgentSession.sharedLinks.append`,
which `SharedWords` hands to `Conversation.appendToDraft` as the chat opens (held on disk until
the agent has it). Nothing
calls `POST /v0/shares`; Spaces and automata (`rememberShareLauncher`/`ShareTarget`) open the
same sheet. The link is `shareLink`: on a Happy Cloud server its web app link
(`https://<server>.happybases.com/<path>`, `CloudWebLinks`), elsewhere link.happy.page; a
settings page is its own `happy://settings/<page>`, which has no share form.

Where it is offered: the agent page's bar (task, bot, subtask, subagent, session, `as=`), every
conversation's hold on home, a channel's or DM's details bar (`surfaces/<channelId>`), a
person's profile, the artifact viewer's and artifact rows' menus (collaborative ones too), a
vault's bar (and a local daemon's Surfaces': `LocalPageShare` read by
`PlaceScaffold` and `StackHeader`), a vault entry's menu (`surfaces/<vault>/files/<path>`),
a workspace file's bar, every message's hold in conversations and channels (a picture's,
video's or file's link is its message's), Spaces and automata as before, and the settings pages
with a link (general, account, sharing, voice, members, instructions, computes, secrets, policy,
providers; `SettingsPageShare`). Screens the link grammar has no URL for (home's tabs: inbox,
feed, automations, widgets, pipelines, plugins, handbook, memory) have no Share.

The share links also carry `spaces/<id>`, `agents|channels/<id>/messages/<id>` and
`surfaces/<id>/files/<path>` (`HappyShareLinks`, `ShareAnythingLinksTest`, the same payloads as
desktop's and link.happy.page's), and `HappyUrls` reads `happy://surfaces/<id>/files/<path>`
(`HappyLink.SurfaceFile`; `vaults/…`, `HappyLink.VaultFile`), opened by `VaultPathRoute`, which finds the entry folder by folder.
A `surfaces/<id>` link naming a channel or DM the person is in opens the channel, and reads as
its name (`ReferenceReader`'s `channels`); a `users/<id>` link opens the profile.

**Shared with people** (Steve, 2026-12-30: "make folder sharing not forwarding but turning folder
into a shared folder", "same with private docs"). `ShareWay.of` (`shares/ShareWay.kt`) decides
what Share does, wherever it is pressed (`ShareSheet.way`, `ShareSheet.ways` as it changes,
`rememberShareWay`): a tab folder (`HappyLink.Folder`, `capabilities.sidebarFolderShares`) and a
private document its owner published (`AgentCatalog.privateDocument`,
`capabilities.privateDocumentShares`) open the **people sheet**; a private document that can't be
shared so (no capability, not the reader's, a draft, archived) offers no Share at all; everything
else keeps the sheet above. `SharePeopleSheet` (`ui/shares/SharePeople.kt`), "Share folder" or
"Share document": the members, searched, who has it first (`GET /v0/shares/people`, only with
`capabilities.sharePeople`), Remove where the server allows it (`DELETE /v0/shares/people`, a
document's owner), a check on those picked, and Share (`POST /v0/shares`, `folder:<id>` or
`task:<id>`, `PeopleItem`). No draft, DM, message or link. The document's says that people added
read and edit it and its whole conversation, and direct its agent, which acts for the owner. Neither a folder nor a private document has a Copy link
(the content page's menu has Share in its place, the agent page's bar no link button). A document
others have (`sharedWith` of its task) wears people in place of its header's lock and at its home
row's end. The private task card (self-destruct, Delete) is its owner's alone. Tests:
`ShareWayTest`, `SharePeopleSheetTest`.

**Preview cards** (`ui/shares/HappyLinkCard.kt`): a person's message (conversation, channel,
DM) that shares a Happy link (`HappyReferences.firstLink`: Markdown or bare, not a mention or a
tag, not in code) closes its bubble with the link's card, the artifact card's box: its picture
(artifact cover, face) or its kind's glyph, its live name, its kind and what else is known
(members, role, "Working", the vault). It is filled at once from what the phone holds
(`LinkPreviews.of` over the references, vaults, channels, team), and what is missing is read
in the background through the reference reader (kept per connection) or, for a Space, `GET
/v0/spaces/:id` (kept while the app runs). Another server's link, or one the reader may not
see, is a neutral "No access" card. A tap opens it through `HappyLinks`.

**Server previews** (`capabilities.happyLinkPreviews`, `ConversationFeatures.happyLinkPreviews`):
agent and channel message pages (and a send's or edit's answer) carry `linkPreviews` entries with
`kind: "happy"` (`shares/HappyPreviews.kt`: `HappyPreview` = type, access, title, subtitle,
agentRole, status, image `{url,digest,width,height,thumbhash}`, snippet), read onto
`Message.linkPreviews`/`ChannelMessage.linkPreviews` by URL as written, and handed to the card
through the row (`ConversationRow.User.preview`, and `ConversationRow.Text.link`/`preview`: an
agent's message closes its last words with its first Happy link's card too). A message that came by
an event carries none: the card asks `GET /v0/link-previews?url=` once (`AgentSession.happyPreviews`,
per connection, never shared across accounts). The server's title and subtitle are said as given;
`access: false` is the "No access" card; `image.url` is an authenticated `/v0/…` route read through
`AgentPictures` over its ThumbHash. Until the server's preview is in, and on a server without the
capability, the phone's own fill (`LinkPreviews.of`) stands in. Tests: `HappyPreviewsTest`.

Debug fixtures: `ui.shares.ShareUiFixturesActivity --es case <name>` (every case of the cross-platform review, one set of data: server Acme), and
`ui.shares.ShareFixturesActivity --es fixture.scene cards`. In the first, `50-modal-bot` and `51-modal-task` put the sheet up over a bot's and a task's page. Words are
`strings_share_sheet.xml` in every locale. Tests: `ShareAnythingLinksTest`, `LinkPreviewsTest`.

### An automaton's chat and canvas

An automaton's conversation is its root agent's, shown reduced. The
conversation route decides it from the agent ID alone (`AutomatonLookup`,
`rememberAutomatonChat`), so no way in has to say so. An agent the catalog
knows the owner of is ordinary at once, and an automaton on the kept list is
one at once. Other evidence is kept in `AgentKinds`, so it works offline too: a
share or a search result naming an automaton, a search result's or an inbox
entry's task or bot, and every ordinary chat opened before. An inbox entry's
`automatonId` is its root agent's owner, so the agent's own record first says
whether it is a subtask. A chat nothing knows shows only the bar and a spinner
(`deciding`) until the list, asked for as it opened, answers. **It never falls
back to the whole agent**: offline, after a failed read or after 8 s
(`stalled`) the load-failed page offers Retry, which asks again. A list read
before the chat opened can't make it ordinary.

- **Chat:** `TranscriptDisplay.AutomatonReplies` keeps people's messages, each
  `automaton_reply` as text and each `gen_ui` card, signed
  (`ConversationRow.Signature`) where the automaton's run begins. With Always
  use bubbles they are in the words' bubbles, the signature starting where
  those do; the canvas stays on the plain page. No model
  chips, no Stop, and the title opens nothing. A send needs no model: the
  server runs the automaton's own, so `mode` is left out where none is known
  (`CloudSend.automaton` in the outbox). Any other chat still needs one.
  A channel message is forwarded here as to any agent, `mode` left out too, and
  a sticker is sent so. Of its agent's tools `send_sticker` shows too, as the
  sticker, under the signature.
  Thinking follows
  `replyPending`, and the person's own send until the automaton's `version`
  changes.
- **Canvas:** `automata/` reads and follows it (`AutomatonCanvasSource`),
  `ui/automata/` draws it. One `graphicsLayer` holds every widget, so a pan or
  a pinch composes nothing. A completed or missing activity's card, and every
  arrow to it, isn't shown. `CanvasWebView` scales touches back to the page.
- **Fixture:** debug `ui.automata.AutomataFixturesActivity`, `--es
  automata.scene automations|chat|canvas|toggle|agent`, `--el automata.cold
  <ms>` for a late list. `AutomataAppActivity` is the whole app over
  `AutomataAppServer`, a Happy Cloud server in memory with no model set up, for
  every way in: search, a share, the inbox, a `happy://` link, a notification
  and a tablet; its KDoc lists the extras (offline, a failing or late list).
- Words are `strings_automata.xml` in every locale. Tests:
  `AutomatonLookupTest`, `AutomataTest`, `AutomatonTranscriptTest`,
  `AutomatonScreenTest`.

### Read receipts

Steve's read receipts v2 (happy-cluster docs/sidebar-folders-mentions-presence.md
§5), behind health's `capabilities.readReceipts`. They replace v1's "Seen by"
line, which is gone (no `ReadBoard`, `SeenRow` or `ConversationRow.Seen`; don't
bring it back). `conversationReads` still says a read carries how far it got,
which is what moves the reader's receipt.

- **The server computes every state.** `ReceiptBoard` (`conversation/Receipts.kt`)
  asks `…/receipts?messageIds=` (100 at a time) for the reader's own committed
  messages on screen (`ConversationTranscript`'s `onOwnShown`), and nothing here
  compares positions. It asks when followed, for new ones as they show, on a
  reconnect, `receipts.updated` naming the conversation and `receipts.reset`, and
  at most every 2 s on `conversation.seen` / `messaging.seen.updated` or when one
  of the reader's messages leaves the queue for a run (`rememberReceipts`). Events
  only say when to ask; one left out of an answer reads sent.
- **Ticks** (`deliveryOf`): sent one check, `agent` two in the meta ink, `people`
  two in the accent (`MessageDelivery.Read`: the bubble's indicator, white on a
  filled bubble, `DeliverySpec.readOnMedia` over media). Only on the reader's own
  messages; receipts off here (`enabled` false) shows one check.
- **Who read it:** a held own message's Info (`receiptsInfo`, only while
  `enabled`) opens `ReadBySheet`, asking `…/messages/{id}/reads` each time it
  opens and again as the state moves: "Read by agent", "Read by Ann · 2:14 PM"
  (no time where `at` is null), "+N more", "Not read yet".
- **Switches:** the conversation's Read receipts (`PUT …/receipts`) on the agent
  page (`ReceiptsCard`) and in a channel's or DM's settings, only where
  `canChange`, shown at once and put back if refused; the person's Send read
  receipts (`receipts.send`) in Appearance and Settings' search.
- **Server** (`ui/connection/ServerSettings.kt`): the owner's settings for the
  whole server, desktop's Settings › Administration. A row after Appearance,
  and in Settings' search, only for the server's owner (`permissions.owner`;
  anyone else's `PATCH /v0/config` is `403`) where the server keeps receipts.
  Its Read receipts section, in desktop's words: the switch
  (`receipts.enabled`), Keep read times (`receipts.readTimesDays`: Don't keep,
  7, 30, 90 days, 1 year) and Read times in conversations up to
  (`receipts.smallGroupMaxMembers`: 10 to 1,000 members), a value set elsewhere
  listed after the choices. Read from `GET /v0/config` (`settings` over
  `operatorSettings` over the default); each change is one key of `PATCH`'s
  `settings`, shown at once and put back where refused. The session keeps the
  page's `ServerReceiptsEditor` (on the main thread), so leaving the page
  never drops a change: reads and changes go one at a time in the order
  asked, a refusal is followed by a read, and the page re-reads on
  `config.updated` and reconnects while it shows. iOS places it the same.

Words are in `strings_conversation_social.xml` in every locale. Tests:
`ReceiptBoardTest`, `ReadReceiptsTest`, `DeliveryMarkTest`, `ServerSettingsTest`.

### Stickers

happy-cluster's docs/stickers.md, behind health's `capabilities.stickers`
(`AgentSession.stickersAvailable`, kept for a start with no network). Without it `LocalStickers` is null: no smiley,
panel, offers or View pack. The first three also need `available` of
`GET /v0/stickers` (`StickersStore.available`), the server's word on whether the
member has any to send: false when the server's owners turned them off (§8), and
never worked out from the lists. It is live, kept on the phone for the next
start, and none kept is no smiley until the first read; an open panel closes as
Back closes it (`ComposerPanelHost`'s `offered`). View pack is the capability's
alone. What carries a `sticker` field draws as one either
way (`LocalStickerArt`), from its message's own file where the picture's route
answers 404. Capabilities are read on connecting, so the smiley outlives the
flag until then; a send meanwhile is a 404, said as `stickers.gone`. The app
picks, sends and shows; making, adding and ordering are the Chief of Staff's
tools, and the switches the owners' tools, so there is no control for any of them here (Steve). Don't add one.

- **Wire** (`stickers/Stickers.kt`): a file, a channel attachment or a `media`
  presentation's item with `sticker` (`StickerMark`) and `animated` (`true` or
  absent). A send is `content: [{type: "sticker", stickerId}]` with no `text`
  (`Conversation.sendSticker`, through the outbox); a channel's is `stickerId`
  alone (`ChannelFeed.sendSticker`). Neither touches the draft or its files.
  `sticker_changed` is sent once more by itself; `sticker_not_found` says so
  and reads the picker again.
- **Replies and forwards**: `replyToId` may stand beside `stickerId`, so with a
  reply waiting a sticker is sent as it and closes the bar. A forward is main's
  own, and the sticker stays one: its field is kept with a waiting forward
  (`MessageJson`) and goes into `mediaItem()`. Alone it says whose it was in the
  pill over it; over a comment to an agent it stands in that bubble
  (`OriginalSticker`). No sticker goes with a forward (`sticker_alone`): with one
  waiting there are no offers, and the panel is emoji alone (`sends`).
- **Reads** (`StickersStore`): `GET /v0/stickers` on connect,
  `stickers.updated` and `stickers.recents.updated`; a failed one changes
  nothing. Pictures by digest are kept in memory and on disk (`StickerImages`).
- **Drawing** (`StickerArt`, `ui/stickers/StickerView.kt`): the outline and
  shadow follow the alpha, worked out once per picture off the main thread. They
  are only ever those of the frame drawn: neither shows while one plays. It
  plays once when first seen, holds its last frame, and again on a tap; still
  until tapped with animations removed; its first frame below Android 9.
- **Rows** (`StickerMessage.kt`): 180 on the longest side from the stated
  shape, no bubble, never in an album, the viewer or shared media. An agent's
  has no tool line, and with Always use bubbles no bubble either: it stands
  where they start (`StickerLane`), parts the runs around it, and leaves how
  the turn ended its own row. A held one has View pack where it names a pack, and no Copy,
  Select or Edit (`LiftSource.lift(words = false)`).
- **Panel** (`ComposerPanel.kt`, `StickerPanel.kt`): `KeyboardLift` carries it as
  a second keyboard as tall as the last one on this shape of window
  (`KeyboardHeights`: its size and whether the hinge is half open, kept on the
  phone; never `reserve`, the tallest), so swapping them moves nothing. Where the
  coming keyboard is of another height, the composer goes there along the
  keyboard's own motion (`toPanel`, `toKeyboard`) and is held until that begins:
  no timer moves it. A height counts once the keyboard stood there for 0.5 s
  (`KeyboardMotion.RESTS_MS`): beside a hardware one it closes in jumps, untold.
  The last tap on the smiley decides (`unanswered`).
  `PanelSwapTest` drives it frame by frame with a keyboard that answers late.
  It opens on Stickers until a tab is chosen; what a waiting forward shows is no
  choice. The smiley stays right after [+], still while the card grows
  (`ComposerGrowth`), and fades into `MaterialSymbols.Keyboard`, our own drawing
  and iOS's.
  The emoji are `assets/emoji/emoji.txt`, written by `tools/emoji/generate.py`.
- **Offers** (`StickerOffers.kt`): a draft of exactly one emoji.
- **Words**: `stickers.*` in happy-i18n. Quotes, the reply and forward bars and the
  chat picker read its first emoji and the word ("✨ Sticker"; "🎉 Sticker" with
  none), never the description, which is the accessibility label.

`StickerFixturesActivity` (`--es scenario chat`, `channel` or `pack`; `--ez forwards
true`, `--ez forward true`, `--el switched 6000`, `--ez frames true` to log the composer's moves) shows it over a server in memory. Tests: `StickersTest`, `StickersStoreTest`, `KeyboardHeightsTest`, `PanelSwapTest`, `StickerArtTest`,
`StickerRefusalTest`, `ChannelRepliesTest`, `StickerLayoutTest`, `SentStickerPlaceTest`;
`StickerShots` with `HAPPY_SHOTS_DIR`.

The transcript is drawn lower through `Modifier.drawnLower`, not a
`graphicsLayer` block: that block could stop being run, and left the list low,
its newest row behind the composer (`SentStickerPlaceTest`).

### Plugins

A Happy Cloud server's plugins (happy-cluster API.md, "Plugins"; desktop's
plugin pages). `plugins/` is the wire and state, `ui/plugins/` the pages;
words are `strings_plugins.xml` in every locale.

- **Where:** home's Plugins row under Artifacts (`AgentFeedRow.Plugins`,
  `MainPanelKey.PLUGINS` on the tablet), shown while
  `AgentSession.pluginsAvailable`: health's `capabilities.plugins`, kept per
  connection so the row doesn't come and go, and for servers deployed before
  the flag a marked fallback probe of `GET /v0/plugins` (404/501: none).
  Happy Agent hosts don't advertise it and show no row. The same flag adds
  Plugins to the agent's Settings, last in Agents after Usage (desktop's
  place for it, after its Secrets; `PluginsTags.ROW`), opening the same
  page over Settings, so the drawer lights Settings there and Plugins when
  it was picked from the drawer. Desktop has it in Settings only; phones and
  tablets keep the row too (Steve).
- **Wire:** `PluginsBackend` (`ClusterPlugins`) reads the catalog and the
  installations (`canManage` from that answer, else `mcp.manage`);
  `PluginsSource` reads again on `plugins.changed`, team or role changes, each
  reconnect, after every write and when a page resumes (back from a sign-in
  in the browser). Refusals are a typed `PluginRefusal`; refused setup fields
  show under their field in the server's words.
- **The store** (Steve's Plugin Store; happy-cluster's Plugin Store
  contract: `plugin.store`, `plugin.install`, default tools' `groups`).
  Desktop leads; the phone is Google Play's shape, not desktop's layout.
  `ui/plugins/StoreParts.kt` holds `StoreSpec`, the `Squircle` icon (a
  superellipse, the plugin's own picture, no outline) and the pills.
  **Listing** (`PluginsScreen`, on the flat surface): a 48 search pill,
  Discover / Installed / Made by your team chips, featured cards where
  `store.featured`, no Installed shelf: Discover (featured, shelves, search) lists only plugins not yet installed, a needs-setup one counting as installed, and says so when nothing is left; one shelf per
  `category` in its `order`, rows by name, then plugins without a store
  page. A row: 56 squircle, name over tagline (or its state once
  installed), one pill: **Install** (installs at once for whoever may),
  **Configure** (the attention tint; opens setup), **Open**. The button is
  `PluginsSnapshot.installOf`: the server's `install`, else read from the
  installations. **Page** (`PluginScreen`): 80 squircle beside name,
  tagline and maker; the "One step left" banner while it needs setup; the
  facts strip from typed data only (actions, pricing kind with its note,
  setup, made by, then `facts[]`; never a price, no sign-in count); the
  one 48 button and its note; phone previews only (`platform: phone`) in
  one row 296 high, no switch; What agents can do (tool groups, each
  opening onto its tools' human titles); About (Markdown); Information;
  for a manager of a multi-instance plugin, its installations with
  Install again. A plugin with `store: null` shows its description and
  tools there instead. **Setup** (`PluginSetupScreen`, `PluginSetupRoute`,
  a full-screen page with ✕ and Save/Done): (1) how it signs in, a card
  per method with its `summary` and Recommended, only when there is a
  choice; (2) Connect in a Custom Tab, or the fields; the method's
  `setupGuide` under the form, its `![alt](name)` resolved to the guide's
  assets (a video is its poster with play, opened in the phone's player
  through the media FileProvider); no guide, no link; (3) a switch per
  tool group from `default-tools`' `groups`, saved as `PUT {groups}`.
  Open goes to setup for a manager, else to the installation's page
  (`PluginInstallationScreen`: sign-ins, disconnect, remove).
  Store words are `strings_plugins.xml`, every locale.
- **Endpoint fields** (`EndpointPicker.kt`): a setup field of `kind:
  "endpoint"` is a box that opens a sheet of the server's endpoint secrets and
  tunnel routes (`GET /v0/plugins/endpoint-options`), in setup and on the
  installation's page. Its value is the secret's ID, which is never shown or
  typed. `EndpointsSource` follows the secrets' and tunnels' events and reads
  again each time the sheet opens. The one it is connected through comes
  picked, and plain text fields come prefilled, when it is set up again with
  the same method (`SetupFields`); neither is an edit by itself. Saving
  replaces the whole setup, so it sends all the form shows and waits until
  what is saved has been read. A server without the route gets
  the text field. What the server says of the whole form (a tunnel offline,
  `502 provider_unavailable`) stands over the fields. Adding an endpoint is done in Happy Desktop, which the
  sheet says.
- **Policies:** each installation the reader may see has a Policies row
  after what agents can do (`PoliciesItem`), and on its own page after the
  sign-ins, on a Happy Cloud server only: policies never come before the
  tools (Steve). See "Policies" below. A feature plugin has none.
- **Plugins made on the server** (`customPlugins`, `CustomPlugin`) are listed
  under Made by your team, after the catalog's. There is nothing to install:
  the page says what one is, whose, and opens the policies on its
  `installationId`. Its ID may be a catalog plugin's, so its page key is
  `custom:<installationId>`.
- **Feature plugins** (happy-cluster API.md, "Feature plugins"): a catalog
  entry of `kind: "feature"` (`Plugin.feature`) is one of the app's own
  features, the person's own in every team. Anyone may install it (no
  `canManage`, `PluginsSnapshot.mayInstall`), once, with nothing to set up:
  its page has Install, or Uninstall (confirmed) and a note that uninstalling
  keeps the data. Its installation (ID = the plugin's) opens no page. The
  catalog's `installed` stands in for an installations list a member is
  refused. Installing or uninstalling tells `FeaturesSource` at once
  (`noteFeature`); `features.updated` from the server follows.
- **Fixture:** debug builds have `ui.plugins.PluginsFixturesActivity`: the
  real pages over an in-memory server holding `StoreFixtures`' store (the
  mockups' plugins, every picture drawn) (`--ez plugins.member true` for a
  member). `StoreShots` writes the store's screenshots when
  `HAPPY_SHOTS_DIR` is set.

### Policies

A Happy Cloud server's policies (happy-cluster API.md, "Policies"), to read
and look into, never to change here. `policies/Policies.kt` is the wire,
`ui/policies/` the pages, `strings_policies.xml` the words. (`PolicyDocuments`
is something else: the instructions and the security policy's text.)

- **A policy is a category, a description and an opaque `document`.** Only
  the server knows what the JSON means. Never model, filter, evaluate or
  reorder it here: a server gets new kinds of policy without a new app.
  `PoliciesTest` holds an unknown document to the character. The Deny and Off
  marks are the `mode` and `enabled` beside it. Category names and order come
  from `/v0/policies/schema`; one it doesn't name shows by its ID, last.
- **Descriptions first, JSON when asked:** a policy's page has Show JSON,
  closed each time it opens; no list ever shows it.
- **Pages:** Settings › Policies (the Server group, after Teams;
  `happy://settings/policy`), one policy's, a plugin installation's (its
  tools, searched, then what applies; what applies alone where there are no
  tools to list) and a tool's (the server's `outcomes`,
  then the policies). What applies and what happens is only ever the answer
  of `GET /v0/policies/applicable`, and isn't kept on the phone.
- **Reading** is `rememberLive` over `KnowledgeSource`: again on
  `policies.changed` and each connect, so there is no refresh button.
  A plugin that can't list its tools (`502 provider_unavailable`) isn't a
  missing tool: the page says so and asks again every 15 seconds
  (`rememberLive`'s `passing`).
- **The server's words as sent:** outcome labels and messages, a denied one
  with no `policyIds` included, and why a policy is ignored (two lines in the
  list, whole on its page; open one from the list, as the server answers 404
  for its ID). "Allowed" is about policies only, never that a plugin works.
- **Older servers:** no `example` in the schema's kinds means no documents and
  no `applicable`. There is then no Show JSON and no tool check, and an
  installation's policies are the server's `?kind=plugin&id=` listing.
- `PolicyScreensTest` pins the pages over `PolicyServer` and a real server's
  answers (`SampleServer`, `test/resources/policies`), and writes their
  pictures with `HAPPY_SHOTS_DIR`.

### Bots on Happy Cloud

Every Happy Cloud bot is personal (happy-cluster's `kind` is always
`personal`, and nothing here reads it): the team's definition, which each
member talks to in a conversation of their own, the Chief of Staff's too.
`agent/Bots.kt` reads what may be changed (`botCanRename` for the name
and picture, `botEditable` for the instructions) and edits one
(`BotEditForm`, `BotEditor`).

- **Where:** every bot, the Chief of Staff among them, is in the Bots
  section in catalog order, each `agent` the caller's own conversation;
  the places card holds only places (Activity, Artifacts, Plugins,
  Pipelines). Editing follows the bot's own `canRename` (name, picture)
  and `editable` (instructions), never `isAdmin` or `systemKey`, and no
  field stands in for an absent one: the server says no for an admin bot,
  and for a member without `bots.manage`.
- **No making bots, anywhere, for now** (Kirill): every agent connection,
  local Happy Agent and Happy Cloud alike (`AgentSession.makesBots` is
  false), makes new work a task: no Task | Bot choice, and a kept or
  asked-for Bot choice becomes a task (`NewWork.bots`). Happy Cloud refuses
  a person's `POST /v0/bots` anyway (its admin bot makes bots). A Happy
  account's empty chat offers Session | Task and `/new` no Session | Bot.
  The bot-making code under them (`/v0/bots`, the spawn's bot target,
  `BotKindHeader`, `NewWorkPanel`'s choice) stays for when it comes back.
- **Settings:** a bot that is `editable` or `canRename` has a Bot Settings
  row on its agent page, Save in the bar for either; a field the bot doesn't
  allow is read only
  (`ui/bots/BotSettingsRoute`): its picture (`PUT`/`DELETE
  /v0/bots/:id/avatar`, at once), name and multiline instructions, Save in
  the bar (`PATCH /v0/bots/:id` with only what changed, `If-Match`, once
  more over a `409`'s newer version). The page waits for `GET /v0/bots/:id`,
  whose instructions the catalog's copy may lack; a field not touched
  follows `bot.updated`, one being typed keeps what was typed. Back with
  unsaved changes asks first. A bot that allows neither (the Chief of
  Staff) has no row and no edit affordances.
- **Fixture:** debug builds have `ui.bots.BotsFixturesActivity`
  (`--es bots.scene owner|member|page|edit`).

### Pipelines

A Happy Cloud server's pipelines, read only (happy-cluster API.md,
"Pipelines"; desktop's pipeline pages and `pipelineRead.ts`, which the
readers follow). `pipelines/` is the wire and state, `ui/pipelines/` the
pages; words are `strings_pipelines.xml` in every locale.

- **Where:** home's Pipelines row under Plugins (`AgentFeedRow.Pipelines`,
  `MainPanelKey.PIPELINES` on the tablet), shown only while health says
  `capabilities.pipelines` (a `CapabilityAvailability` kept per connection
  so the row doesn't come and go) and the person hasn't uninstalled them
  (`AgentSession.pipelinesAvailable`). Nothing is probed: without the flag
  there is no row and no request.
- **Uninstalled** (happy-cluster API.md, "Feature plugins";
  `agent/Features.kt`): Pipelines is a feature plugin (see Plugins), the
  person's own in every team they are in. `FeaturesSource` keeps
  `GET /v0/features` (`available` per feature), read on every `hello`
  (coming back to the foreground starts the link, so that is one too) where
  health says `capabilities.features`, and once it does. `features.updated`
  replaces the list with its payload's, live, and a read on its way
  meanwhile is dropped. Without the flag, or on 404/501, every feature is
  available; so is a feature not listed or a list not known yet. While
  Pipelines is unavailable (`pipelinesTurnedOff`): no home row (so no tablet
  or search entry), a run's card in a chat opens nothing, and
  `PipelinesOffEffect` takes every pipeline page off the stack, with what
  was opened over them, back to the page under the first (the empty panel
  on a tablet). A route answering `403 feature_not_installed` marks it
  unavailable here at once (`ClusterPipelines`' `turnedOff`), and its read
  never answers (`PipelinesTurnedOff` in `attempt`), so the leaving page
  shows no error. There is no switch in Settings.
- **Wire:** `PipelinesBackend` (`ClusterPipelines`). Readers are tolerant
  as desktop's: what isn't the shape is left out, a name the server leaves
  out is the ID, `trigger.agentId` may be null. `GET /v0/pipeline-runs`
  answering 404 means the server doesn't list runs across pipelines; the
  page says so and doesn't ask again.
- **Following:** `PipelinesSource` reads the pipelines again on
  `pipeline.updated` and `pipeline.run.updated`, the newest page of runs on
  `pipeline.run.updated`, both on `hello` and on Retry. Events are hints.
  Older pages read stay under a fresh newest page (`pipelineRunsMerge`). A
  failed read keeps what showed and says it may be out of date.
  `PipelineRunSource` reads one run again on `pipeline.run.updated` and
  `pipeline.node.updated` naming it, its parent or a child (an event without
  `runId` counts), and on `hello`; the version's graph once; its parent and
  children until they end; its pipeline's name once (`GET /v0/pipelines/:id`,
  404 for an archived one: the opening page's name or the ID).
  `PipelineNodeLogSource` reads only what came after (`after`, 500 a page, ten
  pages a read) on `pipeline.node.log` for its run and node; `changed`
  entries replace their copy (`pipelineLogMerge`); 404 is a node with no log
  yet. Abort is `POST …/abort` behind a confirmation, only while queued or
  running; the run reads aborted only once the next read says so, and a
  refusal shows the server's words. `PipelineSource` reads one pipeline
  (`GET /v0/pipelines/:id`, its head's definition with it) and its versions
  on `pipeline.updated`, the newest page of its runs on
  `pipeline.run.updated`, both on `hello`; an event naming another pipeline
  is left alone. A 404 is an archived pipeline: its runs still read.
  `PipelineVersionSource` reads one version once (versions never change).
  `RunPages` is the runs paging both list sources share.
- **Definition:** `readDefinition` reads the whole of it (`PipelineDefinition.kt`):
  types in the schema subset (`PipelineSchema`, with the JSON Schema kept for
  Show JSON Schema), concurrency, `triggers.agents`, the permission ceiling
  and each node's, compute, timeout, join, model, effort, source and
  instructions. A node, edge or type it can't read refuses the version,
  rather than half drawing it; the pipeline still reads.
- **Page:** the pipelines by name (head version, Disabled, last run's state
  and when), then every run newest first: state glyph and word, pipeline
  (a child's ↳, an archived pipeline's quiet), version, who started it (the
  agent by home's name, a child by its parent's pipeline and node), when,
  and how long it took or has taken, ticking each second while a run is
  live. Older runs page in from the button under them. A run row opens the
  run (`PipelineRunRoute`): its state, who started it, when, its group,
  Abort; why it failed, right under that; the parent run; the nodes in graph order (longest path from the
  root, ties in definition order: `pipelineNodeOrder`), each with its state,
  newest status line or kind, and duration, a skipped node or one never
  reached dimmed (why it failed is the failure code in words, desktop's
  `pipelineFailureTitle`, then the node, the code and the message's last
  line); child runs; usage; computers; input and result as JSON. A node opens
  `PipelineNodeRoute`: its state, status, child run, failure (a traceback in
  monospace), then its log as a CI log in a lazy list (`m:ss` gutter; output
  monospace, stderr red; commands with exit code and duration, folded unless
  running, failed or watched; tool calls; agent messages as Markdown; status
  lines; each row's time on its first baseline), then usage, output, input,
  status history and computers. While the node runs and the log's end is on
  screen the page follows what arrives; the reader scrolling the end away
  stops it, scrolling back starts it (`followLogEnd`). A pipeline's row, and
  the Pipeline row of a run, open `PipelineRoute`: its description, Enabled
  or Disabled, current version, concurrency in words (mode, group key,
  batching), then `DefinitionGroups`: the nodes in graph order (kind, where
  success and failure lead, Root), input and output field by field (name,
  TypeScript-like type, Required or Optional), who may start it, the
  ceiling's permissions and each node's, "nothing granted" said plainly;
  then versions newest first and its runs as the list draws them. A version
  opens `PipelineVersionRoute` (the same groups for that version), a node
  `PipelineVersionNodeRoute`: model, where it sits, types, permissions,
  computers, limits, and its source, instructions or child pipeline.
- **Fixture:** debug builds have `ui.pipelines.PipelinesFixturesActivity`:
  the real pages over an in-memory server with every run readable (a running
  deploy waiting on a child test run whose log grows, a failed one with a
  traceback and an agent triage node, an agent pipeline with usage), changing
  with the events a server sends; Abort works. `--ez pipelines.open true`
  opens the list, `--es pipelines.run r-failed` a run and with
  `--es pipelines.node build` its node; `--es pipelines.pipeline p-deploy` a
  pipeline, with `--ei pipelines.version 2` a version, and with
  `--es pipelines.node triage` that version's node; `--ez pipelines.chat
  true` a chat told how its runs ended (`pipelines.chat.before` draws the
  agent's own messages as before they were told apart). Home has Plugins
  too, with Pipelines as a feature plugin for a member; its row follows it,
  and `am start -f 0x20000000 … --es pipelines.feature off|on` is another app
  uninstalling or installing it (`plugins.changed` and `features.updated`;
  with `--ez pipelines.feature.quiet true` no event, so the next read is
  refused 403).

### Happy Messaging: a message sent with AI

`ChannelMessage.viaAgent` (and `ForwardedFrom.viaAgent`) marks a message a
person's agent wrote and sent as them. "with AI" always shows: before the
time in every bubble, consecutive ones, photos and stickers included
(`peerTime`), and after the author's name on a forward, a quote and the chat
picker (`markedWithAi`). Never move it behind a tap. One sent as the reader
isn't unread, and doesn't move their read position
(`MessagingSource`).

### Happy Messaging: a channel's and a DM's page

`ui/messaging/ChannelScreen` is the agent chat's page (`ConversationScreen`)
with people in it. It has no bar, list or composer of its own: keep it that
way.

- **Bar**: `ConversationBar` (`ui/conversation/ConversationBar.kt`), the one
  bar both pages call, on the same glass (`GlassBarLayout`). The title is
  "# name" (a DM: its people's names) and it and the status line are one
  button that opens the details (people, topic, settings); the one action, a
  people glyph at the bar's end, opens them too. The status
  line is the channel's topic, else its member count; a group DM's member
  count; a DM with one person their role, else "Direct message". No faces in
  the bar, no divider.
- **Page**: the transcript runs under the bar and the dock; the dock (the
  agent composer, `ChannelComposerDock`) floats on glass and rides the
  keyboard, and is there while the messages load, so nothing moves when they
  come. Opened on unread messages, the unread pill is put a third of the way
  down with `requestScrollToItem` during composition, once the messages are
  read and before their rows are first laid out (`ChannelTranscript`); never
  place it from an effect after a layout.
- **The sound of a person's message** (`messaging/HumanSound.kt`):
  `res/raw/human.wav`, rendered by `app/src/main/sounds/render_human.py`
  from the recipe every platform shares (run it again rather than edit the
  file; `HumanSoundTest.theFileIsTheRecipe` compares them). In the app
  `HumanSoundWatch` decides (someone else's, where the reader is told of
  it, not the conversation on the screen, not a replay, once in 2 s) and it
  plays only in the foreground, in the normal ringer mode, with Appearance's
  Message sound on (`MessageSoundSetting`, this phone's). In the background
  the push is heard instead, on the `humans` notification channel, which
  has this sound.
- **Bubbles between people** (`ui/chat/PeerBubble.kt`, `PeerSpec`): the
  numbers are the desktop's and iOS's too, so change them on every platform
  together. Telegram's groups without the tails.
  - *Ink*: the words stand evenly in the bubble by their ink in the
    pixels, not by their boxes; `BubbleInkTest` measures it (L, R, T, B)
    and fails outside the spec. The first line's capitals are 11.6 under
    the top and the last baseline 12 over the foot; the ink starts 11 to
    12.3 in and the time's or the mark's ends 12 short of the end. A time
    on the words' line stands on their baseline (`TrailingLine.baseline`,
    `BubbleFoot`'s `foot`); on its own line its baseline is 16 under theirs
    (`PeerSpec.timeLine`). A name's line is dropped 2 (`nameDrop`) so its
    capitals are where the words' would be.
  - *Colours*: a name is `PersonColors.of(authorUserId)` (FNV-1a over the
    ID's UTF-8, mod 7; vectors in `aPersonsNameColourIsTheSameOnEveryPlatform`).
    The reader's own bubble is `OwnPeerBubble` (#006EE6, white on it) in
    channels, DMs and agent chats alike; the agent chat keeps its own
    geometry and ignores the bubble colour setting.
  - *Pictures and recordings never move anything*: a tile's box is what
    the message says of it and nothing read later (`MediaFlow`, the agent
    chat's own rule): its stated size (a recording's poster's or a photo's
    preview's where it states none, `MessagingMediaAccess.ref`), else its
    thumbhash's shape, else the fallback (4:3 for a photo, 380 by 214 for
    a recording). The thumbhash is drawn at once and the picture or the
    poster dissolves in over it; a recording's length is the message's own
    (`MediaItem.seconds`). A message's files are uploaded before it is
    sent, so what is being sent already has the server's metadata and its
    box is the one the server's copy takes. A recording is never posted
    without a poster (`MessagingAttachmentDraft`: a frame of it, upright,
    or a plain one of its shape; the fallback box is 16:9, as the
    server's API.md has it). A send the server still refuses for one
    (`409 poster_required`, `MessagingRefusal.PosterRequired`) uploads the
    poster for the recordings it named and sends once more
    (`ChannelFeed.deliver`, `MessagingSource.mendPosters`); refused again,
    the message stays, failed, and the page says why
    (`PosterRequiredTest`). `MediaStabilityTest` holds the bytes
    back and reads every row's and tile's bounds each frame until they
    come: the most anything may move is 0.
  - *Sides*: where names and faces show (a channel, a group DM) another
    person's bubble starts 48 in, after the face's lane (12, the 28 face,
    8); in a DM with one person (`Person.named` false) theirs starts 12 in
    (the composer's edge) and nobody has a name or a face. The reader's own ends 12 in
    (`PeerSpec.far`) in every conversation: every own bubble, picture and
    file ends on that one line, and no face lane is kept at that side
    (`theReadersOwnEndOnOneLineInEveryConversationWhateverTheyHold`
    measures each, right to left too).
  - *Width*: everyone's stops 36 short of the side across from its own
    (`PeerSpec.opposite`, iOS `messagingOpposite`; change both together),
    never past 480, and no wider than the longest line and the padding: a wrapped paragraph is laid out
    again at its longest line's width (`Prose.tightened`, which keeps the
    first layout if a word would move) and a list is as wide as it draws,
    so a bubble never fills its share with the words short of its end.
    The time takes no room from the words: they break as they would
    alone, and `BubbleFoot` puts it on their last line where that line,
    12 (`PeerSpec.timeGap`) and the time fit the widest bubble, else
    on a line of its own under them. `ProseKind.Peer`
    lays the words out for that; since a share of the column can't be
    turned back into the column to the pixel, the row itself reports the
    column to the typesetter (`ProseKind.reportsColumn`).
  - *Box*: desktop's (its main eaa46ad): 16 on a 24 line
    (`PeerSpec.text`, not the agent chat's 25), 11 above and below
    together (`peerPadding` splits it in whole pixels, the larger half on
    top) and 11 at the sides, and none of a paragraph's own margins
    (`BubbleFoot`'s `trimTop` and `trimBottom`): one line is 35 high, every
    further line 24 more (two are 59), a time on its own line 16 more, a
    name 20 more (55). `BubbleInkTest` holds 35 and 55.
  - *Corners*: 16; inside a run the corners facing a neighbour of the run
    are 6 on the author's side only (`PeerSpec.shape`). Alone, 16 all round.
  - *Depth*: no outline; the shape again 1 lower in black at 8% (35% in
    the dark) (`peerDepth`).
  - *Gaps*: 2 inside a run, 8 between runs, 16 around a day's or the
    unread pill. Every row has its gap above it and none under, so none is
    counted twice. A run breaks on another author, five minutes, a new day
    or the unread pill (`channelRows`).
  - *Name and face*: another person's name is inside the first bubble of
    their run (13/18 semibold in their own colour, `PersonColors`: FNV-1a
    of the user ID's UTF-8 modulo seven, a light and a dark seven), never
    above it; their face (28) is in the lane beside the run's last bubble,
    foot to foot.
  - *Time*: in every bubble, 11, at its bottom end, 11 in and 7 up; on the
    last line where it fits, which keeps room for it (`BubbleFoot`), else
    on a line of its own; "(edited)" before it. The reader's own bubbles
    are filled (`OwnPeerBubble`: #006EE6 in both themes, words white, time
    and mark white at 75%, drawn through `OnFillColors`); everyone else's
    are white, #2C2C2E in the dark (`peerBubblePalette`). A deleted message
    is one line.
  - *Reactions*: the last thing in the bubble, for everyone from its leading
    content edge (`BubbleReactions`, `BubbleReactionSpec`): 26 high pills, no
    outline, 4 apart, 6 under the words, 11 over the foot, wrapped at the
    bubble's widest; the time, and an agent's foot, on their last line where
    it fits, else under it. A person's row carries them
    (`ConversationRow.User.reactions`, `withReactions`); the agent's come as a
    `ReactionBar` row that `AgentBubbles.of` moves into the last of the
    message's words' bubbles. Only a message with no bubble (a sticker,
    pictures alone, the agent's words on the plain page, its work) keeps the
    bar under it. `ReactionShots` (with `HAPPY_SHOTS_DIR`) draws them all.
  - *Agent chats*: every person's bubble there is this one, through the
    same code and not a copy of its numbers (`peopleRows` in
    `ConversationScreen.kt` gives every `ConversationRow.User` its
    `Person`, and `UserRow` draws it as a channel's): the reader's own
    ends 12 in, filled, its time and mark inside it; another member's
    starts 48 in with their name in their colour and their face in the
    lane. Consecutive messages of one author are a run (2 between them, 8
    before a run); an answer between ends it. Pictures sent with no words
    are the bubble (`PeerMediaBubble`). Only the ground differs: the page
    is plain (white in the light), so another member's bubble keeps the
    gray preset's fill there, with the same shape and depth
    (`ConversationRowActions.wallpaper`). `BubbleParityTest` shows the
    same messages in a channel and in an agent chat and holds every
    bubble's, time's, mark's, name's and face's bounds equal.
- **Service messages** (`ServiceMessage`, `ConversationRow.Service`,
  `ServiceRow`): a message with `kind: "service"` is the server's own
  (someone joined, someone left), never posted by a client. A known type
  with a known person (`member.joined`, `member.left`) is said the phone's
  way with their name now; an unknown type, a generic one (author
  `system`) or an unknown person is the message's `text`. The name in a
  joining or leaving is semibold and a link that opens the person
  (`ChannelScreenActions.onOpenPerson`, the member profile home's people
  open, Happy Cloud only; plain where there is none); the rest of the line
  is plain. One centred
  13/18 italic line in textSecondary, 8 over it: no bubble, name or face,
  and it ends the run before it. A hold offers Copy, and Delete to a
  channel's admin; never Edit or Mark unread. It is never unread
  (`MessagingSource.arrived`) and never heard (`HumanSoundWatch`).
- **People open their profile**: in a channel or DM, another person's
  name in their bubble (`PeerBubble.onOpen`, `PeerName`, the name bar over
  a picture), their face, an @mention (`channelMarkdown` gives it
  `happy://users/<id>`; `proseSpans` makes it a link, drawn as before) and
  a joining or leaving's name all open the member profile through
  `ChannelScreenActions.onOpenPerson`, Happy Cloud only. Mentions reach it
  through `LocalPersonOpener` (`webLinkGestures`), never the URI handler.
  Without it they are only words, as before.
- **Separators** (`ui/conversation/SeparatorPill.kt`, `SeparatorSpec`): a
  day's pill where its messages begin ("Today", "Yesterday", the weekday
  within a week, else the month and day, with the year when it isn't this
  one; `DayLabels`), and the unread pill ("Unread messages" in #006EE6,
  #6CB4FF in the dark, no line). A pill is 24 high, fully rounded, 12/16
  semibold, 10 at the sides, white at 80% (black at 40% in the dark); its
  row is 48 (16 over it, 8 under). The day at the top sticks 8 under the
  bar while its messages scroll (`StickyDay`, an overlay read from the
  list's layout): it takes over from its own pill exactly where that one
  reaches the line (which is then not drawn, `LocalStuckDay`), and the next
  day's pill pushes it out. Never move it from an effect.
- **Wallpaper** (`ChannelWallpaper.kt`): one tile,
  `drawable/messaging_wallpaper_light` or `_dark` by the app's theme,
  repeated over the whole page under the bar, the messages and the dock, and
  fixed while they scroll; the bar's glass draws it as its backdrop, and the
  glass tints with `ChannelWallpaperSpec.ground`, which must be the tile's
  own ground colour. The tile is the one every platform uses (320dp,
  seamless line doodles, vectors made from the design's SVG): ground
  `#EEF0F3` and ink `#DCE0E8` in light, `#181818` and `#272727` in dark;
  change it on every platform together. An agent chat has it with Always
  use bubbles on, and none with it off.
- **Attachments are the agent chat's.** A channel has no tile, viewer,
  player or file card of its own, and must not grow one.
  `MessagingMediaAccess` is the boundary: it turns a message's files into
  `MediaRef`s and reads their bytes on the authenticated file lane; from
  there `ChannelTranscript` uses the conversation's own
  `ConversationMediaStore`, `PictureViewerHost` (zoom, paging through the
  channel's pictures and recordings, dismissal, Share), the viewer's video
  page, and `MediaOpener` with `MediaPreview` (a file opens in the app
  where it reads as text, else in whatever on the phone opens it; a
  message's menu shares it). Tiles show the server's preview or poster;
  the viewer reads the file itself. Files are rows inside the bubble over
  its words. Pictures and recordings with words go under the bubble as the
  agent chat's do. With no words they are the bubble (`PeerMediaBubble`):
  edge to edge, clipped to the bubble's own run corners, tiles square and
  unlined (`LocalMediaBare`), the time in a dark pill 6 in from the bottom
  end, a recording's length at its top start, and on the first of another
  person's run their name in a bar over the picture, square where they meet.
- **References are the agent chat's too.** A message's Happy tags and
  links (`<happy-artifact/>`, `<happy-user>`, happy:// and share links)
  read and open as in a chat: `ChannelPage` reads them through the
  session's `ReferenceReader` and opens them with `ReferenceOpener`;
  `channelRows` takes `ChannelReferences`, so rows show names, never raw
  tags. The first artifact a message names (`HappyReferences.firstArtifact`:
  a tag, a Markdown Happy link or a bare share link) closes its bubble as
  desktop's artifact link preview does (`ArtifactLinkCard`, the same in an
  agent chat's user rows): up to 340 wide, 8 in, a 40 square of its cover
  or glyph, then its title on one line over its summary on two, on the
  text's 6% ground at radius 10; a tap opens the artifact. `fixture.scene
  channel` in debug `ReferencesFixturesActivity` shows it.
- **@happy agents** (happy-cluster docs/channel-agents.md): every member has
  their own agent per channel or DM, woken by their own `@happy`. Its
  messages (`kind: "agent"`, `ChannelMessage.agent`; `authorUserId` is the
  owner) are never the owner's bubble (`writtenBy`): they are another's,
  signed "Happy" in Happy's one colour with "for <owner>" after it
  (`PeerBubble.note`) and Happy's face (`ChiefOfStaffMark`), named and faced
  even in a DM, and a run of their own. Embeds
  (`ConversationRow.Embeds`): artifacts and Spaces close the bubble as the
  artifact link card does (`SpaceLinkCard`), Gen UI goes under it on the
  bubble's ground, display-only (`EmbeddedGenUiCard`: nothing acts, its
  `media/<n>` read by digest through `MessagingMediaAccess.digest`). The
  literal `@happy` is a mention chip in every message (`HappyAgent.SUMMONS`,
  the server's rule), and `@` offers Happy ("Your agent") first, which
  writes `@happy ` and never a mention. "Happy (for Ann) is thinking…"
  takes the status line after typing (`MessagingSource.working`: snapshots'
  `agentsWorking`, `messaging.agent_working` between). The reader's own agent
  (`ownAgents`, `GET …/agent`) opens from the details page's first row and a
  hold on its messages. An own agent's reply is unread and heard by its
  owner. Every new field is optional on the wire. `fixture.scene` in debug
  `ChannelAgentsFixturesActivity` shows it all.
- **@channel** (health's `capabilities.channelMentions`): in a channel, never
  a DM, and not while editing, `@` offers `@channel` ("Notify everyone in
  this channel") after Happy (`Suggestion.Channel`). Picking it writes the
  plain `@channel `; a send carries `mentionsChannel: true` only when it was
  picked and the words still hold it (`channelMentionsEveryone`); the server
  never reads the text, and an edit keeps the flag. A message's
  `mentionsChannel` mentions every member but its author
  (`ChannelMessage.mentioning`, for the local mention count and sound), and
  `@channel` is a chip, the reader's own where it mentions them.
- **Replies** (happy-cluster docs/messaging-replies-forwards.md): a reply
  (`replyToId`) is one quoted line at the bubble's top in the quoted author's
  colour that brings the original on screen (`ReplyQuoteLine`,
  `ChannelFeed.goTo`). The original is the history's own copy, else
  `ChannelView.referenced`: the `referencedMessages` of every page, answer and
  event, by ID. Only quotes read that map; never put it in `messages`, paging
  or unread. An update of a message in it is laid in before `receive` leaves
  out what the history doesn't hold. Reply in the menu (where health has
  `capabilities.channelReplies` and the reader is a member) puts `ReplyBar`
  over the composer; which message is answered is kept with the channel's
  draft (`MessagingTextDrafts.replies`, on disk too) and goes when it is
  sent, closed or its original is deleted. `409 reply_deleted`, `empty` and
  `service_message` leave the message unsent with its words and no reply, so
  sending again works.
- **Forwards**: `forwardedFrom` is said at the bubble's top (`ForwardedLine`)
  and is never editable: a bot's or automaton's `agent.name`, else "Happy (for
  Ann)", else the person (`forwardedName`, which the bar uses too). Forward in
  the menu (`capabilities.channelForwards`) opens the one share sheet
  (`Shareable.forward`): what it does differently is its `ShareChoice` alone,
  `AppendLink` or `Attach`. The chat chosen opens with the message over its
  composer (`forwardTo`, `PendingForward`, `AttachedBar`); the chat on top
  already just gets it. While the sheet is up the message waits on disk
  (`MessagingSource.PICKING`), so it comes back after process death. Nothing
  is sent before Send, which posts what was typed first, as an ordinary
  message, then the forward (`OutgoingMessage.afterId`): the forward never
  goes before its comment, and a retry repeats neither. The bar is kept with
  the chat's draft (`MessagingTextDrafts.forwards`, on disk too); a reply and
  a forward take each other's place. `409 deleted`, `empty` and
  `service_message`, and `404` (the message or the chat it goes to), say so
  and drop the forward (`ChannelFeed.forwardGone`); `409 unfinished` leaves it to send again. Until it is posted its files are read
  from where the original is (`ChannelView.forwardedFileSource`,
  `forwardedFile`). A picture sent alone has no bubble to hold: its tile's
  menu has Reply and Forward too (`ConversationRowActions.tileMenu`). Neither
  capability gates what is shown. A message that came by a forward may hold
  100,000 characters and more than `MAX_MESSAGING_FILES` files: that limit is
  only the composer's.
- **Forwards of agents' messages** (`capabilities.agentMessageForwards`): the
  source is typed (`ForwardSource.Channel` or `Agent`), sent as `forward:
  {agentId, messageId}`; a draft kept without one is a channel's. Forward is
  on every message in `ConversationState.forwardable`, whoever wrote it, never
  the last of a run still going. What it carries until the server says is
  `AgentForwards`, which follows the server's rules exactly: change both
  together. A picture, file or card has no words to hold, so its own hold
  offers its message's menu (`cardMenu`, `CardHold`). `AgentForwardsTest` pins
  what is carried, `ForwardFlowTest` the whole flow over `ShareTeam`, and
  writes its pictures with `HAPPY_SHOTS_DIR`.
- **Replies in agents' conversations** (`capabilities.agentReplies`): the
  same bar and quote in every bot's, task's, subtask's and automaton's chat
  the reader can write in. All this phone knows of `metadata.replyTo` is
  `RepliedMessage`: a snapshot, so the quote reads the same with the original
  held, unread or gone, and the first `blocks` of the message are never shown
  (`Message.framing`; `quotedBlocks` alone hides nothing, a channel's mention
  of Happy sets it too, and only stands in for a reply it can't read). The one waiting is kept whole with the
  chat's draft (`MessagingTextDrafts.answers`), made by
  `AgentForwards.answered` until the server's comes; it goes as `replyToId`,
  never with a forward. A skill goes with it, a command leaves it waiting,
  and an open question doesn't take its words. Reply is on every message in
  `ConversationState.answerable`: those that can be forwarded, and one with
  something to show that already holds a tool call, though the call still
  runs (its words are final by then). `409 reply_deleted`, `service_message`
  and `empty` leave the message unsent, answering nothing, and what a forward
  is refused for good with leaves its words so: `CloudSend.refused`, on disk,
  keeps such a message from holding up those after it, as any other failed one
  does. `unfinished` keeps the reply to send again. A forward the agent's
  folder has no room for (`ClusterMessaging.NO_ROOM`) says the server's own
  words and stays whole, to send again. A tap on the quote goes to the original
  (`goTo(quietly)`), and does nothing when it is gone.
- **Swipe to reply** (`ReplySwipe`, in `ConversationTranscript`, so in every
  chat at once): a message dragged toward the start side does what its menu's
  Reply does (`swipeReply`, null where Reply isn't offered). It begins 0.4 cm
  along and three times as far sideways as up or down, answers from 50 dp,
  stops at 80 and ticks each time it passes 50 (Telegram's numbers, none of
  its code). The list hears it: until it begins, after what is under the
  finger, so code, tables and scrubbers keep their drag and the list its
  scroll; from then on before them, so nothing scrolls, taps or lifts. The
  other way is the drawer's or back's, and the window's edges the system's:
  never exclude its gestures here. The drag goes by the message's ID, and
  Reply is asked for again as the finger lets go. Right to left it is
  mirrored, as the drawer and the swipe back are. `ReplySwipeTest`.
- **The chat picker** (`ui/picker/`) answers one `ChatDestination` from the
  person's own sidebar and knows nothing of what goes there: its owner gives it
  a title and `ChatPickerKinds` (channels and DMs, or bots and tasks too).
  `ChatPickerScreen` is what another app's share picks from; the share sheet
  draws the same `ChatPickerBody`. `chatPickerContent` orders it as `homeLayoutSections` draws the
  shown space, a split as its two items; the order is held still while it is
  up. Its rows are home's search rows (`AgentSearchEntryRow`) with home's marks.
  A chat's last line is `JoinedChannel.preview`: the joined list's
  `lastMessage`, kept current by the events, unknown on an older server or once
  the channel moved on without saying to what.
- `ChatPickerTest` pins the picker, `ChatPickerShots` writes it.
- **Forwards to agents** (`capabilities.agentForwards`): with it, and a role
  that writes, the share sheet lists agents for a forward too. The chat chosen opens with the same `AttachedBar` over
  the agent's composer (`AttachedShown`); it waits in the same drafts under
  `MessagingSource.agentDraft`. Send is one `POST /v0/agents/{id}/send` with
  `forward` and the typed words as its comment, never a command, an answer or
  the New Tab's. It lives in the outbox with its message (`CloudSend.forward`).
  The sent message is drawn from `metadata.forwarded` (`ForwardedMessage`):
  its first `blocks` are the agent's to read and never shown, and its `embeds`
  are drawn display-only, their pictures the conversation's own attachments
  (`shownEmbeds`). With no comment
  the row is the original's alone; with one, the original stands over it as a
  quote (`ConversationRow.Original`, `ForwardedOriginal`). `409 deleted` sends
  nothing: the words go back to an empty composer, or stay as a failed message
  without the forward. `AgentForwardTest` and `ConversationTest` pin it.
- **Shares from other apps** (`share/`, `ui/share/`): one `SEND` and
  `SEND_MULTIPLE` filter for `*/*` on `.MainActivity`, and no other exported
  component. What arrives is another app's word for it, so `SharedAddresses`
  reads only `content://` and never an authority of this app's own;
  `SharedReader` copies into `cacheDir/shares/<id>` at once, off the main
  thread and in no screen's scope (the grant goes with the sharing app), holds
  each file to its limit as the bytes come, makes its name safe, and goes by
  the bytes for its type. Never log or count a share's words, names or
  addresses. `SharedInbox` holds one share until `ShareEffect` has a connection
  whose home may show, through signing in and setting up; MainActivity gives it
  a new intent once (not from Recents, not again on rotation) and only the
  share's ID outlives the process. `SharePage` is the chat picker over the open
  account's chats; the chat chosen opens with everything in its own composer
  and **nothing is sent before Send**. Behind the open account's picture is
  every other this phone has (`ShareServers`): servers, paired computers, Happy
  CLI accounts, and those that can't be used now, which say why (`unusable`; a
  computer that gives no answer is `AgentSessions.unreachable`, and a server is
  never said to be down). On a Happy CLI account (`CliSharePage`) it lists the
  sessions home does outside the archive, newest activity first, in home's own
  row (`FlatSessionPickRow`, no swipe or menu). A session takes what
  `AttachAccepts.relay` says, as its attachment sheet does; each file it doesn't
  is named with the reason (`forSession`, `NotTaken`), and one it takes nothing
  of leaves the share in the picker. The words go over its draft
  (`SessionComposer.prepend`). On every kind of account the words are stored
  first and the share is taken after (`SharedInbox.place`, in no page's scope,
  one chat at a time): a write that fails is said and leaves the share in the
  picker. Sessions are not offered in the system's sheet: a
  shortcut has no link that opens one. What
  didn't come along is always said (`ShareAlerts`), and Back goes to the app it
  came from. `ShareTargets` offers the chats the person has sent to in the
  system's sheet, only the open account's; `ShareTargetsEffect` takes them back
  when the chat or the account goes. The ID in a share only picks a chat the
  account has. `ShareTeam` (tests) is a whole server in memory for it, and `ShareCliFlowTest` puts it beside the in-memory relay. Words
  shared to an agent wait on disk (`AgentSession.sharedWords`) until its draft
  has them (`Conversation.putInDraft`; `prefill` still saves nothing). Files in
  an agent's composer are the page's, as picked ones are: leaving the chat lets
  go of them. Copies older than two days are swept at each new share and once
  after the first screen is up (`SharedInbox.sweep`).
- The bar stands on the composer's own glass, so a chat's wallpaper never
  shows through its words.
- `RepliesLayoutTest` and `ChannelRepliesTest` pin replies and forwards;
  `RepliesShots` writes them.
- `MessagingLayoutTest` pins the rest, the bar against the agent chat's
  included; `MessagingShots` (with `HAPPY_SHOTS_DIR`) writes the pages and
  an agent chat to hold them against.

## Autocomplete

`@` file mentions and `/` commands in the chat composer. Logic is in
`autocomplete/` (plain Kotlin, unit-tested against happy-app's own test
cases): `findActiveWord`/`applySuggestion`, `searchCommands` (session
metadata's slash commands and skills, minus `IGNORED_COMMANDS`), and
`FileSearchCache` (`rg --files --follow` over Sync's session ripgrep RPC,
kept 5 minutes). Ranking is `Fuse.kt`, a port of the Fuse.js 7.1 subset
happy-app uses; `FuseTest` holds scores produced by fuse.js itself, so
regenerate them from fuse.js if the options change rather than editing
them by hand. The UI is `ui/autocomplete/`: ChatRoute provides
`LocalSuggestionSource`, ChatScreen passes `ComposerSuggestions` into
ChatComposer's `overlay` slot and the shared `ComposerCursor` into its
`cursor` parameter (the composer reports the selection, places the cursor
after an insert, and offers hardware keys to `cursor.onKey` first: arrows,
Enter/Tab and Escape drive the list while it shows).

Happy Agent chats reuse the same list and cursor for the agent's own slash
commands (desktop d04fbfef, 4078fd44, aa8a2529). The catalog is
`ConversationState.commands`: the bootstrap's and every focused agent
response's `slashCommands`, replaced whole by `agent.slash_commands.updated`,
and kept offline with the conversation. `conversation/SlashCommands.kt` holds
desktop's rules: the list shows only while the whole draft is `/` plus a word
some command begins, commands before skills; a submitted `/name args` with an
offered name runs instead of sending. `ui/conversation/ConversationCommands`
is the `SuggestionSource`, through three hooks the CLI source leaves at their
defaults: `query` (the whole draft, not the word at the cursor), `pick` (a
command runs at once and the draft clears) and `draft` (a skill becomes
`/name ` for its arguments). `Conversation.runCommand` invokes a command with
`POST /slash-commands/:name` and the composer's mode (404 and 409 are
`Problem.CommandGone`/`CommandBusy`); a skill is a user message `/name args`
carrying one `read_skill` tool_call_request, as desktop sends it. The command's
words never go out as a message otherwise.

A new chat, before it has an agent, offers the computer's global skills in the
same list (`ConversationApi.skills`: `GET /v0/skills` 100 a page, read again
from the start on 409, enabled and ready ones only; 404/501 offer none). They
are read as the new chat starts and again on `skills.updated` or a reconnect.
A first message that is `/skill args` with an offered name (`Conversation.send`)
goes as a skill does in a chat: `/name args` asking for `read_skill`, sent as
the task or bot's first message once it is made. The new agent's catalog (its
bootstrap) decides: without that name, or with attachments, the words go as
plain text. A failure leaves the message failed with Retry, as a first send's
does. Other commands wait for an agent.

Happy Agent chats, new work included, mention teammates from the same list
(desktop's happyAgentMentionPlaces.ts): an `@` word at the cursor offers the
bootstrap's `teammates` (`session.team`, kept offline; Happy Agent in team
mode and Happy Cloud send it, standalone doesn't, so nobody is offered there),
the reader left out, those whose name holds the word, five at most
(`searchPeople`). A pick writes `[Name](happy://users/<id>)` (`mentionMarkdown`),
which is what is sent and saved; in a task's chat the computer brings the
person in (API.md "Mentioning from a message"). Debug
builds' `ViewersFixturesActivity` chat offers its people.

**Chips.** Every labelled Happy link in a draft shows as a chip, in the card and the full-screen
editor of agent chats and channels alike (`composerMentions`, desktop's composerDraftParse): "@Name"
("#name" for a channel) in the strong face on a message mention's tint, 6 round, 3 past its words.
It is read from the Markdown, however the link is addressed (`happy://`, link.happy.page, a Happy
Cloud server's web link, which is what Share writes), so old, synced and pasted drafts have them
too; the Markdown itself is what is saved and sent. A link locked to a server is one only on that
server (`LocalLinksHere`, provided by both chat routes from `AgentSession.isHere`); another
server's, an ordinary web link, one with no words, a picture and code stay as written.
`ComposerMentions` is an `OutputTransformation`, so the caret steps over a chip, a delete into it
takes it whole, keyboard or IME, and undo brings it back; `composerChips` draws the grounds behind
the words from the field's layout. Tests: `ComposerChipsTest`, `ComposerChipsLayoutTest`.

`@` and `#` are one list in every composer (`autocomplete/Mentions`, over
`searchMentions` and `searchChannels` in `autocomplete/SuggestionPlaces.kt`):
an agent chat's, new work's, a channel's or DM's differ only in their people,
the chat itself (never offered) and a channel's leading `@happy` and
`@channel` rows. `@` offers people, the chat's own first (in an agent chat
those who wrote there; in a channel or DM its members) and then anyone on the
server, five together; then, five of each, the reader's tasks, bots, project
chats, automata, artifacts (the catalog), Spaces (the joined ones, read as
Spaces' own list reads them) and vaults (a local daemon's Surfaces), each written as its
`happy://users|agents|artifacts|spaces|vaults` link (a vault `surfaces/` without `vaultLinks`) (Steve: "just like in
tasks"). Last, on a Happy Cloud server, come five
computers (system and status beside the name) and five repositories (host and
path), written `happy://computers|repositories/<id>`; see "Computers and
repositories in messages" under In-app browser and links. The list follows what loads while it shows (`SuggestionSource.updates`):
a composer opened from launch or a push, before the places are derived, fills
in as they come. `#` (at the start or after a space; a space closes it, so `# Heading`
stays Markdown) offers every channel the reader can open (`searchChannels`):
their own, then every public one on the server, which the first `#` reads
(`MessagingSource.readPublic`, `GET …/channels/browse`, once while the app
runs, into `browsed`), never a DM or an archived one, five at most, written
`[name](happy://channels/<id>)`. Both read `AgentSession.mentionPlaces`
(`MentionSource`) through `LocalMentionPlaces`. The field shows a
person, agent, artifact, Space or vault link as "@Name" and a channel link as "#name", one
token each (`composerMentions`). Only the channel's members go into a
message's `mentions`, which the server holds to them (`channelDraftMessage`):
a member's link is sent as "@Name" with their ID, anyone else's stays its
link in the words, so sending or editing it is never refused. `happy://channels/<id>` is a reference of kind `channel`
(`HappyReferenceKind.Channel`, distinct from `…/messages/<id>`): a message
shows it as a "#name" chip in the mention's face with the live name
(`References.channels`, which a link to an unknown channel fills by reading
the public ones) that opens the channel, and one the reader can't see as
"#label", inert. A Space link reads as the Space's title now where the reader joined it
(`References.spaces`). In a message, agent chat or channel alike, every
Happy reference link the reader's references resolve (a person, task, bot,
chat, automaton, artifact, Space, vault or channel) is a mention chip
(Steve): `HappyReferences.markdown` titles it `"mention"` (`MENTION_TITLE`,
never in an artifact's document, where labels stand), the Markdown parser
reads that as `SpanStyle.Mention`, and the row draws it in the mention's
semibold and tint, with no underline, opening what it names. A share or web
link, a file link, an agent the reader may not see and anything unavailable
keep their own look; an artifact keeps its card too. In the reader's own
filled bubble a chip is tinted with the bubble's white ink instead
(`inkMentions`, `SpanStyle.InkMention`). `MentionChipShots` and
`MessagingShots`' `channel-chip` show each kind. `MessagingShots`' `channel-at`, `channel-places`,
`channel-hash` and `channel-chip` show it, the places derived from a loaded
connection and arriving after the picker opens.
