# Full-screen steps on iOS

The rules for every platform are in [docs/full-screen-steps.md](../../../docs/full-screen-steps.md). This page maps them to the iOS code, lists where iOS doesn't follow them yet, and gives the order to fix that in.

## Which code draws which screen

| Screens | View controller | Layout (`Sources/HappyLayout`) | Template it should be |
|---|---|---|---|
| The intro, `computer-first` and `account-first-then-computer`'s welcome on first launch and Add (Close on Add only). The four slides and dots over a filled Continue, "or" and a glass Scan QR code, where the toggle's Start, "or" and Scan QR code are. ⋯ offers Set up a server, Restore Happy CLI account and Get help. | `StartViewController` (`.intro`) | `StartLayout` | Hero |
| `toggle`'s welcome on first launch and Add, also Set up a server under the intro's ⋯ (Self Hosted / Happy Cloud toggle, Start, or, Scan QR code) | `StartViewController` (`.setup`) | `StartLayout` | Hero |
| Desktop setup (two numbered steps, the first the download link; a filled Scan QR code, then the text button Can’t access a computer? under it; its TV is still, `StateSceneView.Play.still`; two fillers, the robot upper left at −12° and the sparkles lower right at +11°, as still, untouchable and hidden from accessibility, one size for the pair, 64 pt shrinking to 44 with the tighter room (about 52 on an iPhone SE), 12 pt clear of the bar, the link and Scan QR code and 6 of the art, each left out when its room can't hold 44) | `InstallDesktopViewController` | `InstallDesktopLayout` (on `StartLayout`; the steps one centred block, numbers and words in columns) | Hero |
| `login-first`'s welcome: the four slides, the providers, "or" and Scan QR code (Close on Add only). The same ⋯ menu as the intro. On a short phone the art shrinks and the slides rise beside ⋯, and every other onboarding screen's with them. | `CloudWelcomeViewController` (`isFirst`) | `CloudWelcomeLayout` | Hero |
| Sign-in before the computer: one still slide, the providers and the text button Continue without an account | `CloudWelcomeViewController` (`beforeComputer`) | `CloudWelcomeLayout` | Hero |
| Happy Cloud welcome | `CloudWelcomeViewController` | `CloudWelcomeLayout`, at the place all the onboarding screens share (`StartViewController.Reference.place`), + `CloudProviderButtonLayout` | Hero |
| Desktop migration | `DesktopMigrationViewController` | `MigrationScreenLayout` | Hero |
| Sign in with email, Check your email | `CloudEmailViewController`, `CloudEmailCodeViewController` | `CloudStageLayout` (centered) | Form |
| Sign in (test account) | `CloudTestSignInViewController` | `CloudStageLayout` (centered, `keepsActionRoom = false`) | Form |
| Reserve server handle | `CloudWaitlistViewController` | `CloudStageLayout` (`letter`) + `CloudWaitlistLayout` | Form, Letter variant |
| Create your server, Create your profile | `CloudCreateViewController`, `CloudProfileViewController` | `CloudStageLayout` (centered) | Form |
| Connecting, Invite, Server access | `CloudConnectingViewController`, `CloudInviteViewController`, `CloudServerAccessViewController` | `CloudStageLayout` (centered) | Status |
| Confirm on your computer (Happy Desktop's Cloud code for this phone) | `PhonePairingViewController` | `CloudStageLayout` (centered, hero-anchored) | Status |
| Sign in your computer, Finish on your computer (a computer's request, `SignInRequestLink`) | `ComputerSignInViewController` | `CloudStageLayout` (centered, hero-anchored) | Status |
| Your servers, every saved account's | `CloudGroupsViewController` | `CloudStageLayout` (`pinsActions`, compact header) + `CloudDirectoryLayout`, `CloudAccountSectionLayout` (a card an account; words wrap in full and grow to 1.6) | List |
| Your servers, one account's | `CloudServersViewController` | `CloudStageLayout` (`pinsActions`, compact header) | List |
| Onboarding: AI, Teammates | `Onboarding*ViewController` | `CloudStageLayout` (raised, `pinsActions`) | List (Teammates: Form) |
| Onboarding: Connect your tools (`plugins`; Android's `PluginsStep`: the wand and the title alone, no line; GitHub's card, dark on either theme with the code doodles behind its name over "Let your agents ship", desktop's three points and a white Connect, which stays, disabled, as a check and "Connected"; any other plugin the server needs as a row; then the other tools a card a group, a generated backdrop with its one drawing in the top trailing corner, a two-line pitch, a note and five logos, each opening its tool. The sixteen plugins the step names ship their logos in the app (`OnboardingToolLogos`, `plugin_logo_<id>.png`, happy-cluster's own), and the step's list is the app's own (`OnboardingGate.Plugins.shipped`), never the server's: GitHub's card and the three tool cards are there on the first frame and nothing the server says later adds, removes or moves one. Nothing waits for the catalog either: a logo opens its plugin's page by the app's own id, and Connect goes straight to GitHub's sign-in by the app's own word for it (`OnboardingGate.Plugins.githubSignIn`). The whole step scrolls (`scrollsHeader`) to the screen's edges, under the bar and the action, with only a fade at the foot, as home's dock's but a little more and from higher. While the gate is optional Skip is in the bar and stays there, connected or not, so ⋯ never takes its place (Kirill, 2026-12-15); the action at the bottom is Set up later, an opaque pill in the surface's colour, until a tool on the step is connected, then Continue, the main action's. `HostedOnboardingToolsShotsTests` renders it with `TEST_RUNNER_HAPPY_SHOTS_DIR`; with `TEST_RUNNER_HAPPY_SHOTS_SCREEN=1` it waits at each `<name>.png.ready` for `xcrun simctl io <udid> screenshot <name>.png`, the simulator's own picture, glass and all) | `OnboardingPluginsViewController`, `OnboardingToolCards.swift` | `CloudStageLayout` (raised, `pinsActions`, `scrollsHeader`) + `OnboardingToolsLayout`, `OnboardingGitHubCardLayout`, `OnboardingToolCardLayout` | List |
| Onboarding: Add a card (`paymentMethod`, owners; the 🪩, Skip for now in the bar; with the `card-bonus` promotion a selling page: its headline, reward and perks scrolling over a pinned Add card (`OnboardingPerksLayout`), else calm; Stripe's page in the app's browser, then on by itself once the card is on file) | `OnboardingCardViewController` | `CloudStageLayout` (raised, `pinsActions`) | Status (List with perks) |
| Onboarding: notifications, notices; Continue setup on your computer (`SetupWait`, a pairing's) | `OnboardingNotificationsViewController`, `OnboardingNoticeViewController` | `CloudStageLayout` (raised; the wait is `letter`, its still TV and title where Open Happy on your computer has them, `InstallDesktopViewController.Anchor`) | Status |
| Onboarding: Meet your Chief of Staff, the walk's last page for everyone (finishing sends `chiefIntro: true`, so the Chief of Staff's first prompt waits; the Chief of Staff's picture (its photo, else Happy Cloud's still default), Meet your Chief of Staff, one line, three icon points (`OnboardingPointsLayout`); Start spins (15 s at most) while `POST /v0/onboarding/chief/start` runs, then its conversation opens; a failure is a toast and Start again; shown over home on a later launch while `steps.chiefOfStaff.started` is false. Harness: `-gates profile:done`, `-chieffail`, `-chiefhang`, `-chiefstarted`) | `OnboardingChiefViewController` | `CloudStageLayout` (raised) + `OnboardingPointsLayout` | Status |
| Onboarding: Continue on your computer, Set up your computer while optional (`computerSignIn`, or `setup` with an optional handoff; "Sign in to **server** on your computer with this phone.", then two numbered steps to open Happy Desktop and scan the code; Scan QR code is desktop's drifting rainbow pill, `RoundButton.rainbow` over `RainbowFill`, still under Reduce Motion; Skip in the bar while optional) | `OnboardingComputerViewController` | `CloudStageLayout` (raised, `pinsActions`, `scrollsHeader`, its TV and title on the first screen's mark and title) + `NumberedStepsLayout` (Open Happy on your computer's steps block); on an iPhone SE the words scroll under the foot fade over the pinned Scan QR code | Status |
| Agent pairing (connecting, emoji, waiting, ended) | `AgentPairingScreens` | `AgentPairingLayout` with a `Hero` (on the gradient: Open Happy on your computer's still TV and title place, Link your computer in its type, the computer's name 4 under it, then the question, emoji, answers and status, scrolling when they don't fit; no bar title) | Status |

`CloudStageViewController` (in `Sources/HappyUI/Screens/CloudServersScreen.swift`) is the base class of every Cloud and onboarding step. It owns the scroll view, the art, title, body, actions and footnote, keyboard following (`keyboardWillChange`, interactive dismissal through the keyboard layout guide), the scroll fade (`placeFade`), toasts (`warn`), the shared pill width (`pill`) and the default ⋯ with Get help (only when the step has no right bar item of its own).

Onboarding's header is home's account switcher as the bar's title. The flow up to the server being created (Connect, Self Hosted pairing, Happy Cloud's sign-in, Your servers, Create your server, in the `CloudNavigationController` `AccountAdding` presents) is a modal with no header, ever, whatever the accounts: its own bar, Close or back and ⋯. Once the server is created, its walk's steps and its cover (`OnboardingCoverView`) show the switcher only while the phone has more than one account, the onboarded one among them (Kirill, 2026-12-15; `OnboardingHeader` in HappyCore, Android's `showsOnboardingHeader`). `OnboardingHeaderTitle` puts it on every step and follows the accounts as they change. Nothing lays out around it: a step without it keeps its ⋯ (Get help) or Skip and its frames.

What changes placement in `CloudStageLayout`:

- `header`: `.centered` (the block is placed by a reference step, `Metrics.referenceContent`), `.raised` (8 under the bar) or `.compact`.
- `pinsActions`: the actions stay put and only the content scrolls.
- `scrollsHeader` (with `pinsActions`, raised): the header scrolls with the content from the start, and the step runs to the screen's edges, under the bar and the actions, with only a fade at the foot along home's dock's curve, three quarters gone at the screen's foot, from a little over the action down (`CloudStageLayout.footFade`).
- `keepsActionRoom`: hidden actions keep their place.
- `steadyBody` / `steadyContentHeight`: what the block is centred by.
- The art never gives way to the keyboard: it stays over the title and scrolls up with it.
- `typingField` non-nil: `Metrics.keyboardAccessoryRoom` (48) is kept over the keyboard.

Shared pieces: `GrainGradientView` with `StartViewController.Colors.grain`, `TextStyles.startSlideTitle` / `startSlideBody` (`cloudStageBody`), `RoundButton`, `CloudField`, `StateSceneView`, `StartMenu.helpButton`, `WarningToastView`.

## Where iOS doesn't follow the rules yet

Measured in the simulator, light mode, on an iPhone 17 Pro and an iPhone SE (3rd generation), December 2026.

| # | Problem | Cause | Rule |
|---|---|---|---|
| 1 | A Form's primary floats far below its field (~135 pt on email) | `.centered` places the title by a reference step and bottom-anchors the actions above keyboard − 48 − 16 | §4.1 |
| 2 | The field→primary gap differs between adjacent steps (email ~135 pt, code ~37 pt) | Code has three actions in a bottom-anchored stack | §4.1, mistake 3 |
| 3 | The title jumps ~30 pt between email and code on an SE | A block that doesn't fit rises only as far as it must, per step | §2 |
| 4 | Scrolled text and art run under the status bar, back and ⋯ (waitlist with the keyboard up) | `placeFade` masks only `pinsActions` and raised steps; the art scrolls up with the words | §4.5 |
| 5 | Titles sit between ~140 and ~420 pt from the top across the flow | Five layouts, three header modes | §2 |
| 6 | The last action's bottom ranges ~751–802 pt | `StartLayout` keeps 48 over the safe area, `CloudStageLayout` 16 over max(safe area, 16) | §2 bottom line |
| 7 | Fixed 2026-12-12: desktop setup keeps the first screen's art and button lines, and both screens have two buttons in the same places | `InstallDesktopLayout` takes the art's and Start's places from `StartLayout`; taller words extend the scrolled content | §2 hero line |
| 8 | Fixed 2026-12-12: the first screen has the standard bar, clear over the gradient, with ⋯ (and Close where it is Connect's) as bar items | `StartViewController` no longer hides the bar; `StartLayout.more` and `close` are unused | §5 |
| 9 | On an SE the waitlist's button and footnote start below the fold | Ticket + 5 lines + sign-off + field + status + pill + footnote exceed 667 pt | §4.4 |
| 10 | The invalid-invite toast covers the art on an SE | Toasts sit over the content by design | §10 (acceptable for art only) |
| 11 | Status line room: 2 lines on Create, 1 on the waitlist, none on email and code | Each step picks its own | §3 |
| 12 | Title→body is 8 on the first screen, 12 on steps; art sizes 96/128/56 vs 128 in 136 | `StartLayout.Metrics` vs `CloudStageLayout.Metrics` | §3, §9 |
| 13 | Profile copy: "on **Acme**" (Cloud) vs "on **acme**" (onboarding) | Title vs handle | §8 |
| 14 | `StartLayout` and `InstallDesktopLayout` doc comments say a min width of 200; the code is 280 | Doc drift | — |

## Fix order

1. Scrolled content tucks under the bar on every step, as chat detail's messages do under its glass bar; never fade or mask the text (Kirill, 2026-12-06; fixes 4). Small.
2. A Form header mode in `CloudStageLayout`: a fixed form top line and the actions directly under the content. The keyboard lifts the block only as far as needed (fixes 1–3, and 9 with the art scrolling up with the words). Medium.
3. One bottom-line constant shared by `StartLayout`, `InstallDesktopLayout`, `MigrationScreenLayout` and `CloudStageLayout` (fixes 6). Small.
4. Done: install desktop keeps the first screen's hero line, and extra words scroll (fixed 7).
5. Done: the first screen's ⋯ is the bar's glass control (fixed 8).
6. Replace the flags with the templates (`.hero`, `.form`, `.list`, `.status`, plus the letter alignment); move the pairing screen to Status and retire `OnboardingLayout` (fixes 5, 11, 12). Medium to large.
7. Copy and doc fixes (13, 14). Trivial.

Each step comes with exact-frame tests in `Tests/HappyLayoutTests`. For each pair of adjacent steps, the tests check that the title top, back, ⋯ and primary frames are equal, with the keyboard down and up.

## Screenshots and recordings

The debug harness (`HappyChatHarness`) opens every step without a server:

```sh
# one step
xcrun simctl launch <udid> com.slopus.happy.chat-harness -screen cloud -cloudScreen <name>
#   start | connect (Add) | startComputer (server setup) | startInstall | startWelcome
#   welcome | email | code | test
#   waitlist | waitlistTyped | waitlistKeyboard | waitlistReserve | waitlistJoined
#   create | servers | serversMany | connecting | profile | invite
# Continue setup on your computer, a pairing's wait, alone
xcrun simctl launch <udid> com.slopus.happy.chat-harness -screen cloud -cloudScreen setupWait
# onboarding's steps over a stand-in server
xcrun simctl launch <udid> com.slopus.happy.chat-harness -screen cluster -gates <gate>
#   profile:required | inference | teammates | notifications
#   paymentMethod (Add a card; -claimedpromotion: no offer; -nopromotion: none; -paymentsdown: 503)
# Connect Agent's pairing screen, with nothing started
xcrun simctl launch <udid> com.slopus.happy.chat-harness -screen pairing -pairingStage <stage>
#   connecting | asking | pairing | failed | expired | rejected | used
```

Continue on your computer and the computer's approval render from
`HostedComputerSignInTests` with `TEST_RUNNER_HAPPY_SHOTS_DIR=<dir>` set for
`xcodebuild test`.

Build it with `xcodebuild -project Happy.xcodeproj -target HappyChatHarness -sdk iphonesimulator` after `xcodegen`. Turn the hardware keyboard off for the simulator (`DevicePreferences:<udid>:ConnectHardwareKeyboard` false in `com.apple.iphonesimulator.plist`) so the software keyboard shows. Capture with `xcrun simctl io <udid> screenshot` or `recordVideo`. A pass over every step on an iPhone 17 Pro and an iPhone SE takes about four minutes.
