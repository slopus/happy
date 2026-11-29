# Handoff: Happy Cloud connect and onboarding, mobile 1:1 with desktop

The requirements below were dictated by the product owner. No code has been
changed for this work yet; this file is the whole handoff.

Repos: `happy` (iOS `packages/happy-ios`, Android `packages/happy-android`,
shared copy `packages/happy-i18n`), `happy-desktop`. Follow each repo's
AGENTS.md (happy-desktop: read `master-plans/` first; never change the
Electron host/main process without double confirmation from a human; no new
tests unless asked. happy-ios: layout rules and its own test rules).

## First: get current

- Rebase on the latest `origin/main` of both repos before anything else.
- On main, **Bootstrap a server was renamed**. Use the new name everywhere,
  on both phones too; do not reintroduce "Bootstrap".
- On main there are **recently merged prompts and Gen UI for this
  onboarding**. Find them and build on them rather than on anything described
  here.
- Desktop main (from 2026-11-29) already has: the Welcome chooser (Local
  Happy / Happy Cloud · Beta) on preview, nightly and dev builds, its Cloud
  card going straight to sign-in, and invite links finished inside the app.

## Requirements

### 1. The Local / Cloud fork

- **Desktop:** offer the fork only during first-time onboarding (the Welcome
  chooser). The sidebar's **+** never shows the fork; it goes straight to
  Happy Cloud (the account's servers, or sign-in). Check main already does
  this; fix it if not.
- **Mobile (iOS and Android):** offer the fork **every time** the person adds
  something.
  - The account dropdown keeps a **single "+ Connect"** item. It replaces
    today's separate "Add" and "Connect to Happy Cloud".
  - **Adding from Settings** (the list of accounts, not the dropdown) opens the
    **same fork screen**.
  - Fork screen: Happy Cloud is the main, filled button. Below it, still large
    but outlined, is the Local Happy / personal computer option. Use the
    names and copy of desktop's Welcome chooser
    (`happy-desktop-app/sources/onboarding/happyAgentWelcomeChoice.ts`).
  - Local option: open the existing "Open Happy on your computer" screen, then
    the scanner (iOS `InstallDesktopViewController`, Android
    `InstallDesktopScreen`).
  - The scanner gets a short explanation **at the top**: pair the phone during
    local onboarding on the computer, or in Settings › Mobile access.

### 2. Signing in

- **Never store the Happy Cloud account's login or session** where it could be
  used to sign in to servers. That is a security rule; today it is memory-only
  on every client and must stay that way. So there is no list of signed-in
  accounts.
- **Do** remember a label per device: the last email and the last sign-in
  method (Apple / Google / GitHub / email). Show a "Last used" badge on that
  method, show the email under it, and prefill the email field. Add a "Forget"
  control (computers can be shared). Choosing a remembered email always starts
  a real sign-in.
  - Email: read `GET /v1/me` on the accounts API right after sign-in. The API
    already returns it.
  - Method: the phones know it locally. Desktop knows it only for email-code
    sign-in, because browser sign-in goes through the chooser at
    `auth.happy.engineering`. Getting the method there needs that service to
    report it, or native provider buttons on desktop; report back which.
  - On desktop, reading `/v1/me` and keeping the label is a main-process
    change (`happy-desktop-electron/sources/main/happyCloud.ts`), so it needs
    a human's double confirmation first.

### 3. Your servers (after sign-in)

- Two groups: **In this app** (Open) and **You can join** (Join). Header:
  signed in as {email}. "Use another account" signs the session out and goes
  back to sign-in; servers already joined stay.
- **Open** on a server already in the app signs in to it again as the
  current account, never with an older saved sign-in. Desktop's invite flow
  already does this (main, commit d70a8fa); do the same here on every
  client.
- **Mobile:** no server creation. Show the Create button **disabled**, with
  *"New server setup currently only works on desktop."* under it. Why:
  creating one means setting up compute, which a phone can't do. An account
  with no servers stays on this screen and says to open an invite link from
  the team; it does not jump to the create page.
- **Mobile's main path is joining**: accept an invite or Join a listed server.
  The server then opens and its setup runs.
- After joining, Your Joy gets a new hidden message. **Do not build this
  yet.**

### 4. Server onboarding: mobile matches desktop 1:1

Make iOS and Android match desktop's cloud onboarding exactly: step order,
titles, copy and behaviour, using the latest prompts and Gen UI on main. Keep
the phones' progress bar as it is; the product owner likes it.

The only differences allowed on mobile:

- No server creation (above).
- **Profile and photo are one step**, as desktop's "Create your profile"
  takes the name and the photo together. The phones must not have a separate
  photo screen.
- **Adding a computer is skipped on mobile.** Pass the step over and never
  block on it. Today a required computer step strands phones on an "Update
  Happy" screen.
- **No payment collection on mobile for now.** Remove the payment steps.
  Before touching desktop's payment steps, ask the product owner whether
  desktop loses them too.
- Remove the phones' Chief of Staff name step ("adminBot"). The cluster no
  longer sends it and desktop removed it.
- The phone's "mobile app" step stays "Turn on notifications", since the app
  is already installed.

### 5. What opens when onboarding ends

- **Creating a server (desktop):** the Chief of Staff conversation opens
  **last**, after every step is done. Nothing opens it earlier.
- **Joining, as a member or even an admin, on any client:** after the steps,
  just open **Your Joy**. The Chief of Staff is not opened.

### 6. Phone orientation

On phones, lock the fork, sign-in, servers and onboarding screens, and the
scanner, to portrait so rotating doesn't flip them. Tablets keep rotating. The
camera screen already does this
(`CameraViewController.supportedInterfaceOrientations`).

## The linear flows wanted

### Joining a server (phone; desktop is the same from Sign in on)

| # | Screen | Actions |
|---|---|---|
| 1 | Fork (from + Connect, or Settings › Accounts › Add) | **Happy Cloud** · Local Happy |
| 2 | Sign in, with the last email and method remembered | Apple · Google · GitHub · Continue with email |
| 3 | Your servers | Open · Join · Create (disabled, desktop-only note) · Use another account |
| 4 | Create your profile: name and photo | Continue |
| 5 | Admins only, while the server's setup is unfinished: Connect your AI, Connect your tools, Invite your team | Continue · Skip |
| 6 | Turn on notifications | Turn On Notifications · Skip |
| 7 | Your Joy opens | — |

An invite link starts at step 4, after its own accept screen.

### Creating a server (desktop only)

| # | Screen | Actions |
|---|---|---|
| 1 | Welcome chooser (first run only; the sidebar's + skips it) | **Connect to Happy Cloud** · Setup Local Happy |
| 2 | Sign in, with the last email and method remembered | Browser · Continue with email |
| 3 | Your servers | Open · Join · **Create your own** · Use another account |
| 4 | Create the server (use the new name from main): picture, `@name`, availability checked as you type | Create · Back |
| 5 | Create your profile: name and photo | Continue |
| 6 | Connect your AI | Continue · Skip |
| 7 | Connect your tools | Continue · Skip |
| 8 | Add a computer | Connect this Mac · Add another (copy command) · Continue · Skip |
| 9 | Invite your team | Invite · Copy link · Continue · Skip |
| 10 | Get the mobile app | Continue · Skip |
| 11 | Chief of Staff conversation opens | — |

The server decides which steps are required. Skip shows only on optional
steps.

## Where things are (as read on 2026-11-29; re-check after rebasing)

- Desktop connect flow:
  `happy-desktop-electron/sources/renderer/desktopCloudConnectStore.ts` and
  `happy-desktop-ui/src/CloudConnectScreen.tsx`. The server rows' Open and
  Join buttons are around line 838.
- Desktop onboarding: `happy-desktop-app/sources/components/AppCloudOnboarding.tsx`,
  `happy-desktop-ui/src/CloudOnboardingScreen.tsx` (titles and copy), and
  `happy-desktop-state/src/happyAgent/happyAgentOnboarding*.ts`.
- Desktop account and main process:
  `happy-desktop-electron/sources/main/happyCloud.ts` and
  `shared/happyCloud.ts`.
- Onboarding steps on the cluster: `happy-cluster/crates/hc-core/src/onboarding.rs`.
  Per-person steps: profile, avatar, computer, mobileApp. Owner-only steps:
  inference, plugins, teammates, paymentMethod, payment.
- iOS:
  - `Sources/HappyUI/Navigation/AccountSwitcher.swift` (dropdown: Add, Connect
    to Happy Cloud) and `AccountAdding.swift`;
  - `Sources/HappyUI/Agents/SettingsIndex.swift` (Settings' Add Account);
  - `Sources/HappyUI/Screens/CloudServersScreen.swift` (welcome, sign-in,
    servers, create);
  - `Sources/HappyUI/Onboarding/OnboardingFlow.swift` and
    `Sources/HappyCore/Agents/Onboarding.swift`, `OnboardingPlan.swift`;
  - `Sources/HappyUI/Screens/QRScannerViewController.swift`;
  - `App/Info-*.plist`: phones currently allow landscape.
- Android:
  - `ui/gates/CloudOnboardingFlow.kt`, `onboarding/CloudOnboarding.kt`;
  - `ui/start/StartScreen.kt`, `InstallDesktopScreen.kt`;
  - `res/values/strings_cloud.xml`;
  - `AndroidManifest.xml`: no orientation lock today.
