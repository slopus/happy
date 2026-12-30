# Full-screen steps on iOS

The rules for every platform are in [docs/full-screen-steps.md](../../../docs/full-screen-steps.md). This page maps them to the iOS code, lists where iOS doesn't follow them yet, and gives the order to fix that in.

## Which code draws which screen

| Screens | View controller | Layout (`Sources/HappyLayout`) | Template it should be |
|---|---|---|---|
| The slides, a signed-out first launch (`computer-first`): the four slides and dots over a filled Continue. The room of a second button is kept under it, empty. | `StartViewController` | `StartLayout` | Hero |
| Open Happy on your computer: after the slides, signed in with no server, over Your servers, and Add (Close on Add only). Two numbered steps, the first the download link, over a filled Scan QR code and a glass Sign in (Continue on mobile once signed in). Its TV is still, `StateSceneView.Play.still`; two fillers, the robot upper left at −12° and the sparkles lower right at +11°, as still, untouchable and hidden from accessibility, one size for the pair, 64 pt shrinking to 44 with the tighter room, 12 pt clear of the bar, the link and Scan QR code and 6 of the art, each left out when its room can't hold 44 | `ConnectViewController` | `ConnectLayout` (on `StartLayout`; the steps one centred block, numbers and words in columns) | Hero |
| Sign in: the Happy Cloud mark over Apple, Google, GitHub and email. The first screen itself in `login-first`, with the four slides in the mark's place | `CloudWelcomeViewController` | `CloudWelcomeLayout`, at the place all the onboarding screens share (`StartViewController.Reference`), + `CloudProviderButtonLayout` | Hero |
| Desktop migration | `DesktopMigrationViewController` | `MigrationScreenLayout` | Hero |
| Sign in with email, Check your email | `CloudEmailViewController`, `CloudEmailCodeViewController` | `CloudStageLayout` (`form`) | Form |
| Sign in (test account) | `CloudTestSignInViewController` | `CloudStageLayout` (`form`, `keepsActionRoom = false`) | Form |
| Reserve server handle | `CloudWaitlistViewController` | `CloudStageLayout` (`letter`) + `CloudWaitlistLayout` | Form, Letter variant |
| Create your server, Create your profile | `CloudCreateViewController`, `CloudProfileViewController` | `CloudStageLayout` (`form`) | Form |
| Connecting, Invite, Server access | `CloudConnectingViewController`, `CloudInviteViewController`, `CloudServerAccessViewController` | `CloudStageLayout` (centered) | Status |
| Confirm on your computer (Happy Desktop's Cloud code for this phone) | `PhonePairingViewController` | `CloudStageLayout` (centered, hero-anchored) | Status |
| Sign in your computer, Finish on your computer (a computer's request, `SignInRequestLink`) | `ComputerSignInViewController` | `CloudStageLayout` (centered, hero-anchored) | Status |
| Your servers: a card an account over a filled Create from computer and a glass Create from this phone, pinned where Connect's two buttons are. What scrolls fades under the bar and over the buttons | `ServersViewController`, `CloudAccountSection` | `ServersLayout` + `CloudAccountSectionLayout` (words wrap in full and grow to 1.6) | List |
| Onboarding: AI, Teammates | `Onboarding*ViewController` | `CloudStageLayout` (raised, `pinsActions`) | List |
| Onboarding: Connect your tools (`plugins`; Android's `PluginsStep`: the wand and the title alone, no line; GitHub's card, dark on either theme with the code doodles behind its name over "Let your agents ship", desktop's three points and a white Connect, which stays, disabled, as a check and "Connected"; any other plugin the server needs as a row; then the other tools a card a group, a generated backdrop with its one drawing in the top trailing corner, a two-line pitch, a note and five logos, each opening its tool. The sixteen plugins the step names ship their logos in the app (`OnboardingToolLogos`, `plugin_logo_<id>.png`, happy-cluster's own), and the step's list is the app's own (`OnboardingGate.Plugins.shipped`), never the server's: GitHub's card and the three tool cards are there on the first frame and nothing the server says later adds, removes or moves one. Nothing waits for the catalog either: a logo opens its plugin's page by the app's own id, and Connect goes straight to GitHub's sign-in by the app's own word for it (`OnboardingGate.Plugins.githubSignIn`). The whole step scrolls (`scrollsHeader`) to the screen's edges, under the bar and the action, with only a fade at the foot, as home's dock's but a little more and from higher. While the gate is optional Skip is in the bar and stays there, connected or not, so ⋯ never takes its place (Kirill, 2026-12-15); the action at the bottom is Set up later, an opaque pill in the surface's colour, until a tool on the step is connected, then Continue, the main action's. `HostedOnboardingToolsShotsTests` renders it with `TEST_RUNNER_HAPPY_SHOTS_DIR`; with `TEST_RUNNER_HAPPY_SHOTS_SCREEN=1` it waits at each `<name>.png.ready` for `xcrun simctl io <udid> screenshot <name>.png`, the simulator's own picture, glass and all) | `OnboardingPluginsViewController`, `OnboardingToolCards.swift` | `CloudStageLayout` (raised, `pinsActions`, `scrollsHeader`) + `OnboardingToolsLayout`, `OnboardingGitHubCardLayout`, `OnboardingToolCardLayout` | List |
| Onboarding: Add a card (`paymentMethod`, owners; the 🪩, Skip for now in the bar; with the `card-bonus` promotion a selling page: its headline, reward and perks scrolling over a pinned Add card (`OnboardingPerksLayout`), else calm; Stripe's page in the app's browser, then on by itself once the card is on file) | `OnboardingCardViewController` | `CloudStageLayout` (raised, `pinsActions`) | Status (List with perks) |
| Onboarding: notifications, notices; Continue setup on your computer (`SetupWait`, a pairing's) | `OnboardingNotificationsViewController`, `OnboardingNoticeViewController` | `CloudStageLayout` (raised; the wait is `letter`, its still TV and title where Connect has them, `StartViewController.Reference`) | Status |
| Onboarding: Meet your Chief of Staff, the walk's last page for everyone (finishing sends `chiefIntro: true`, so the Chief of Staff's first prompt waits; the Chief of Staff's picture (its photo, else Happy Cloud's still default), Meet your Chief of Staff, one line, three icon points (`OnboardingPointsLayout`); Start spins (15 s at most) while `POST /v0/onboarding/chief/start` runs, then its conversation opens; a failure is a toast and Start again; shown over home on a later launch while `steps.chiefOfStaff.started` is false. Harness: `-gates profile:done`, `-chieffail`, `-chiefhang`, `-chiefstarted`) | `OnboardingChiefViewController` | `CloudStageLayout` (raised) + `OnboardingPointsLayout` | Status |
| Onboarding: Continue on your computer, Set up your computer while optional (`computerSignIn`, or `setup` with an optional handoff; "Sign in to **server** on your computer with this phone.", then two numbered steps to open Happy Desktop and scan the code; Scan QR code is desktop's drifting rainbow pill, `RoundButton.rainbow` over `RainbowFill`, still under Reduce Motion; Skip in the bar while optional) | `OnboardingComputerViewController` | `CloudStageLayout` (raised, `pinsActions`, `scrollsHeader`, its TV and title on the first screen's mark and title) + `NumberedStepsLayout` (Open Happy on your computer's steps block); on an iPhone SE the words scroll under the foot fade over the pinned Scan QR code | Status |
| Agent pairing (connecting, emoji, waiting, ended) | `AgentPairingScreens` | `AgentPairingLayout` (always on a `Hero`: Open Happy on your computer's still TV and title place, Link your computer in its type, the computer's name 12 under it, the question 4 under that, the emoji 32 under it and one status line 8 under them; the two answers on the bottom line, the whole scrolling when it doesn't fit; no bar title) | Status |

`CloudStageViewController` (in `Sources/HappyUI/Screens/CloudServersScreen.swift`) is the base class of every Cloud and onboarding step. It owns the scroll view, the art, title, body, actions and footnote, keyboard following (`keyboardWillChange`, interactive dismissal through the keyboard layout guide), the scroll fade (`placeFade`), toasts (`warn`), the shared pill width (`pill`) and the default ⋯ with Get help (only when the step has no right bar item of its own).

Onboarding's header is home's account switcher as the bar's title. The flow up to the server being created (Connect, pairing, the sign-in, Your servers, Create your server, in the `CloudNavigationController` `AccountAdding` presents) is a modal with no header, ever, whatever the accounts: its own bar, Close or back and ⋯. Once the server is created, its walk's steps and its cover (`OnboardingCoverView`) show the switcher only while the phone has more than one account, the onboarded one among them (Kirill, 2026-12-15; `OnboardingHeader` in HappyCore, Android's `showsOnboardingHeader`). `OnboardingHeaderTitle` puts it on every step and follows the accounts as they change. Nothing lays out around it: a step without it keeps its ⋯ (Get help) or Skip and its frames.

A Hero stays on the hero line (`StartLayout.hero`) while its words end 16 or more over its buttons. Where they don't, it rises only as far as it must, never past the bar (`StartLayout.rise`: Connect, migration; `StartLayout` itself for the slides and the sign-in), and only then scrolls. In a window under 600 tall every Hero's art is 56, 16 over its title. A phone's Status steps are on the same line.

What changes placement in `CloudStageLayout`:

- `header`: `.centered` (the block is placed by a reference step, `Metrics.referenceContent`), `.raised` (8 under the bar), `.form` (the art and title on the hero line, the actions right under the field; the keyboard scrolls the block once, just far enough to show the primary) or `.letter` (the waitlist: its primary on the bottom line, Kirill, 2026-12-06).
- `CloudStageLayout.bottomLine`: where the last action of every step ends, `StartLayout`'s, Connect's, migration's and pairing's too.
- `CloudStageViewController.fieldRoom`: a Form's field, 8, and one status line, said or not, so every Form's primary is equally far under its field.
- `pairsAnswers`: the secondary and the primary are two answers where neither leads (Sign in your computer's They don't match, They match): equal pills on the bottom row, the primary last, or the primary over the other where their words don't fit (`CloudStageLayout.halves`).
- `RoundButton.titles`: every title a button takes on its step. Its pill is as wide as the longest (`pillWidth`), 280 at least, so a new one never resizes it.
- `pinsActions`: the actions stay put and only the content scrolls, its end 16 over them (`Metrics.pinnedGap`; Your servers too).
- `captionSize`: a line under the art (Set server avatar, Add photo). Its words' foot is 24 over the title (`Metrics.captionTitleGap`): the title keeps its line and the picture reaches up.
- `scrollsHeader` (with `pinsActions`, raised): the header scrolls with the content from the start, and the step runs to the screen's edges, under the bar and the actions, with only a fade at the foot along home's dock's curve, three quarters gone at the screen's foot, from a little over the action down (`CloudStageLayout.footFade`).
- `keepsActionRoom`: hidden actions keep their place.
- `steadyBody` / `steadyContentHeight`: what the block is centred by.
- The art never gives way to the keyboard: it stays over the title and scrolls up with it.
- `typingField` non-nil: `Metrics.keyboardAccessoryRoom` (48) is kept over the keyboard.

Shared pieces: `GrainGradientView` with `StartViewController.Colors.grain`, `TextStyles.startSlideTitle` / `startSlideBody` (`cloudStageBody`), `RoundButton`, `CloudField`, `StateSceneView`, `StartMenu.helpButton`, `WarningToastView`.

## Cards on a step

Every card has the chat's card's corners (`SetupStepCardLayout.Metrics.radius`, 20): an account on Your servers, a provider's or plugin's row, GitHub's and the tools' cards, the card step's perks. Fields and the amounts beside them have 18, the provider sheet's own fields 14. Rows of a list are 12 apart, cards 16, and a list starts 24 under the line over it.

## Where iOS doesn't follow the rules yet

| # | Problem | Cause | Rule |
|---|---|---|---|
| 1 | On an iPhone SE desktop migration's Scan QR code starts below the fold, its art risen to the bar; the page scrolls to it | Its words exceed 667 pt | §4.4 |
| 2 | The invalid-invite toast covers the art on an SE | Toasts sit over the content by design | §11 (acceptable for art only) |
| 3 | Profile copy: "on **Acme**" (Cloud) vs "on **acme**" (onboarding) | Title vs handle | §8 |

The layout tests in `Tests/HappyLayoutTests` keep the rest: `testFormsShareTheirLines` checks that adjacent Forms share their title, field and primary, and the `StartLayout`, `ConnectLayout`, `MigrationScreenLayout`, `CloudStageLayout` and `AgentPairingLayout` tests their one bottom line.

## Screenshots and recordings

`OnboardingGalleryUITests` (scheme `HappyChatUI`) opens every step and every state of the onboarding chat, and writes a picture and the frames it drew. It runs only with a folder to write to:

```sh
TEST_RUNNER_HAPPY_SHOTS_DIR=<existing dir> TEST_RUNNER_HAPPY_SHOTS_NAME=se \
  xcodebuild test-without-building -xctestrun <HappyChatUI….xctestrun> \
  -destination 'platform=iOS Simulator,id=<udid>' \
  -only-testing:HappyChatUITests/OnboardingGalleryUITests/testPictures
# testMotion: every display frame of a batch arriving, an answer sent, a card
# changing state and a returning chat opening
# TEST_RUNNER_HAPPY_SHOTS_ONLY=step-email,chat-card   those surfaces alone
# TEST_RUNNER_HAPPY_SHOTS_LOOKS=light,dark,large      those looks alone
```


The debug harness (`HappyChatHarness`) opens every step without a server:

```sh
# one step
xcrun simctl launch <udid> com.slopus.happy.chat-harness -screen cloud -cloudScreen <name>
#   start | connect
#   welcome | email | code | test
#   waitlist | waitlistTyped | waitlistKeyboard | waitlistReserve | waitlistJoined
#   create | servers | serversKinds | serversMany | empty | chat | chatFromList | connecting | profile | invite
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
