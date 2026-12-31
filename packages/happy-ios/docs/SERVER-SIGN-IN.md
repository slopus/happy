# Team servers behind SSO

A team runs Happy Agent on its own server, behind an HTTPS load balancer
that may enforce the organization's single sign-on. The app adds such a
server only by scanning the code Happy Desktop shows, and signs in with
the server's own OAuth method. It never takes a typed or pasted address.
The one exception is Happy Cloud, whose address is compiled into the app
(below). It
doesn't need Tailcat, Happy Cloud, WorkOS or the hosted relay. The daemon
side is specified in happy-agent's `API.md` ("Signing in with the
authorization code flow") and the edge SSO contract shared by iOS, Android
and desktop.

The code is in `Sources/HappyCore/ServerSignIn/`. The screen is
`Screens/ServerSignInScreen.swift`, opened by a scanned server code (any of
the app's scanners) and by "Sign In Again" in Settings. It shows the server
but doesn't let it be edited. There is no managed
app configuration: Tailcat, the hosted relay and phone pairing are the
server's to turn on or off (`happy.toml`), and analytics is the person's
choice. The phone pairs only from a code the computer shows, which it
doesn't show while pairing is off there; a code scanned anyway is refused
by the server with `unsupported`, and the app says "Phone pairing is
turned off on this server." (`PairingError.turnedOff`).

## Redirect URI (allow-list exactly this)

**`happy://oauth/callback`**: the same for every Happy app and flavor
(iOS, Android, desktop; production, preview, dev), per edge SSO contract
v2. Allow-list it in the organization's identity provider for the public
OAuth client named by `[feature.team.jwt] client_id`.

Every iOS variant already registers the `happy` scheme
(`CFBundleURLTypes`). `ASWebAuthenticationSession` takes the redirect
itself (`callback: .customScheme("happy")`), and `AppCoordinator.open`
ignores any stray `happy://oauth/callback` so Happy link handling never
sees it (`OAuthRedirect.isCallback`). The exact string goes out as
`redirect_uri` on both the authorization and token requests, with no query
and no fragment. When several flavors share a phone, the wrong one may
receive a redirect; its state check refuses it. Universal links are not
used.

## The server code

Happy Desktop shows `happy://<instanceId>/server?url=<percent-encoded base
URL>` (edge SSO contract v5 §8), for example
`happy://k3x9q2m7p0a4b8c1d5e6f7g2/server?url=https%3A%2F%2Fhappy.acme.example%2F`.
It carries no token, code or secret. `ServerLink` (HappyWire) parses it:

- `instanceId` matches `^[a-z][a-z0-9]{23}$`;
- `url` is percent-decoded as UTF-8, any valid escape in either case. The
  result must already be a normalized https base URL, as
  `new URL(u).href === u` would have it: no userinfo, query or fragment, a
  lowercase host, no default port, a path ending in `/`. A path prefix is
  allowed;
- nothing else: no other parameter, no fragment, no `/` after `server`, at
  most 4,096 characters. Anything else is malformed ("Can't Use This
  Code") and never repaired.

It isn't a Happy link: `HappyLink` refuses it, and in a conversation or a
document it is inert text. What happens to one (`HappyScan`):

1. Only a code from the app's own scanner is acted on. One opened from
   another app or a browser, or pasted, says "A server code works only
   when you scan it" and adds nothing.
2. A connected server already reporting that `instanceId`
   (`InstanceLinkRoute.connection`) is shown, and nothing is added.
3. A base URL with a path other than `/` stops here: "This server is set
   up under a web address path, which Happy on iPhone can't connect to
   yet." The transports address a server by origin; prefixes are a
   follow-up.
4. Otherwise the sign-in screen opens on the code's origin, and the
   sign-in below runs. After it, `GET /v0/health` with the new token must
   report the code's `instanceId` (the edge blocks health without one).
   Another installation's, or none, discards the credential and shows
   "This code doesn't match the server it points to."
   (`ServerSignInError.wrongServer`).

"Sign In Again" checks the `instanceId` the connection last reported the
same way; a connection from an older daemon that never reported one isn't
checked.

## Happy Cloud

Happy Cloud has one accounts service, `https://auth.happy.engineering/`,
which only signs people in: it turns a sign-in with Apple, Google, GitHub
or an emailed code into a five-minute OpenID Connect identity token. The
cluster's API, `https://api.<base>/`, trades that for the account's
session and does everything else: the servers, invites and every token
after sign-in. The servers are team servers at `https://<name>.<base>/`.
All three are compiled into the app (`HappyCloud.accounts`,
`HappyCloud.api`, `HappyCloud.base`,
`Sources/HappyCore/ServerSignIn/HappyCloud.swift`) and can't be edited.
The contract shared with Android, desktop and the backend is the accounts
split contract (v1, frozen 2026-11-15).

- **Where.** With no server and no Happy CLI account open, one function
  (`OnboardingPlace`) says where someone belongs, from each signed-in
  account's list of servers, and `Landing` takes them there: at launch, at
  the end of a sign-in, from the switcher's Add and Settings, on a
  sign-out and for a link.
  - Nobody signed in: the **first screen**, one of two (the
    [experiment](../../../docs/product-analytics.md#mobile-onboarding-experiment)).
    `computer-first` is the slides over Continue (`StartViewController`),
    which opens Open Happy on your computer. `login-first` is the slides over
    the four ways to sign in (`CloudWelcomeViewController`, `isFirst`), with
    no Continue: signing in moves on by itself. Add, signed out, skips the
    slides of the first.
  - Every list read, and all empty: **Open Happy on your computer**
    (`ConnectViewController`, `ConnectLayout`). Where to get Happy and what
    to do there, over Scan QR code and Continue on mobile, which makes a
    server in the setup chat. Signed out its second button is Sign in. The
    button is settled as the screen is made.
  - Anything else, an unread list too: **Your servers**
    (`ServersViewController`, `ServersLayout`). The cards, over Create from
    computer, which pushes Open Happy on your computer, and Create from this
    phone, the setup chat. Neither ever changes.

  `Landing` reads every list first, decides once and then moves once, to a
  screen that is its stack's root and already filled in. What was tapped
  spins until the new screen has taken over. A list gets 10 s where a button
  spins and 3 s where nothing does (a launch, which keeps its launch
  screen, Add and links). One that isn't read by then is Your servers with
  Try Again on its card. An answer after that changes the card, never the
  screen. A servers link already waiting when a root's lists are read is
  answered by them. One that comes while they are being read (a server just
  joined in the browser, say) has them read once more before the root is in,
  and never a third time: one that comes during that second read waits and
  opens over the new root, as any later one does. That one moves nothing if,
  by the time they are read, a screen or sheet is over the one it was opened
  on, or a newer link has come.
  Add is held to the same. While a new root is being decided (the open server
  signed out of), a link waits for it and Add does nothing
  (`AppContext.isRootPending`).
  `HostedLandingTests` reads every frame of each way.

  The first button has one place on the slides, Open Happy on your computer
  and Your servers, as do the second and the art and title, the sign-in's
  too (`StartViewController.Reference`), so nothing jumps between them. The
  sign-in's four buttons start higher.
- **⋯.** Either first screen has Scan QR code, Enter link, Restore Happy CLI
  account and Get help. Open Happy on your computer has the last three and,
  as the root, each account's name with its Sign out. Your servers has Enter
  link, for someone invited, Add account and Get help; each card has its
  account's Sign out. Development and preview builds add First screen
  (test), which switches between the two first screens.
- **Scanning.** Whatever the camera reads goes where the code leads
  (`HappyScan`), signed in or not. Desktop's phone code signs the phone in
  to that one server, once its emoji are approved on the computer, and opens
  it with no screen between; it is attached to no account. Where that server
  is the one open already, Add closes over it (`CloudScreens.open`).
- **Routing.** On the first screen, Connect, Your servers and a sign-in over them
  nobody has chosen where their agents run (`OnboardingScan.isNeutral`), so
  a scan or link needs no setup-switch prompt. Steps of a chosen setup still
  ask before switching. CLI and device handoffs require explicit
  confirmation. A scan adds a new CLI account while an opened terminal link
  follows the existing account rules.
  A Cloud invite opens its preview before sign-in or joining. Desktop's
  phone code requires confirmation on the computer. A team-server code
  works only through the camera, never a pasted or opened link.
- **Screens.** Every one is a full-screen page on the first screen's grain
  gradient, under the standard bar with Back. With no account yet it's
  pushed on the first screen; otherwise it's presented full screen with a
  Close button.
- **The sign-in screen** (`CloudWelcomeViewController`,
  `CloudWelcomeLayout`): one picture, the Happy Cloud mark, where the slides
  are, over the ways to sign in, a column 280 wide, 50
  tall, 12 apart. One form, from Connect, an invite or a session that
  ended (a top toast says so). The last sign-in is a "Last used" badge on
  its way's button and the address filled in on the email step; there is
  no Forget, the next sign-in replaces it. On an iPad, both columns stay
  280 and centred, portrait and landscape.
- **Sign in** (`CloudSignInViewController`, `CloudAccount`): "Sign in or
  create your Happy Cloud account.", with four buttons, all native to the
  app (Apple, Google, GitHub, then email); there is no other way and no
  chooser page. Every way ends in an identity token from the accounts
  service, `{ id_token, expires_in }`, whose `aud` must be the app's client,
  `happy` (read, not verified: the API verifies it), or it is dropped
  before it goes anywhere. `POST https://api.<base>/v1/session`
  `{ id_token }` trades it for the account's session (below); a 401 there
  (`invalid_token`: expired, already used) is a failed sign-in, said as the
  API words it.
  - *Sign in with Apple* (`CloudApple`): the Apple logo and "Sign in
    with Apple" filled black (white in dark mode) like Start, Apple's
    own logo files; the other three are Scan QR code's regular glass, all
    in Start's label face (`CloudProviderButton`).
    `ASAuthorizationAppleIDProvider` asking for the name and email, its
    `nonce` the SHA-256 of a fresh random one. `POST /v2/auth/native` gets
    `provider` `apple`, the identity token, the raw nonce, the
    authorization code and, when Apple gives it (the first time only), the
    person's full name. Every variant requests
    `com.apple.developer.applesignin` with `Default`. The production App ID
    (`com.ex3ndr.happy`) needs Sign in with Apple enabled. Before uploading,
    verify the production distribution profile authorizes the entitlement
    and the signed app carries it; a working Preview build only verifies
    its own App ID and signature.
  - *Sign in with GitHub*: authorization code + PKCE S256 at
    `auth.happy.engineering/authorize`, `client_id` `happy`, the usual
    redirect, `scope=openid` and no `resource`, and `provider=github`, which
    makes the accounts service skip its own chooser and redirect straight
    to GitHub (`provider=apple` would do the same for Apple; an unknown
    name shows the chooser). It opens in `ASWebAuthenticationSession`, the
    app's own sheet, with `prefersEphemeralWebBrowserSession = true`: no
    Safari cookie comes in, so after Back returns to sign-in Continue can
    pick another GitHub account, and iOS asks no "wants to use … to sign
    in" first; passwords and passkeys still fill. The code goes to the
    accounts service's `/token`, which answers the identity token.
  - *Continue with email* (`CloudEmailViewController`,
    `CloudEmailCodeViewController`, `Screens/CloudEmailSignInScreen.swift`):
    a one-time code by email (WorkOS Magic Auth behind the accounts
    service), with no browser, a glass button 12 under GitHub's, as wide.
    Two steps, each on the gradient like the rest:
    1. *Sign in with email*: the address (`.emailAddress`), then Send code,
       `POST /v2/auth/email/start` `{ email }`, answered `202 {}`.
    2. *Check your email*: "Enter the 6-digit code we sent to …", and one
       field: a plain `UITextField` with `.oneTimeCode` and the number
       pad, so iOS offers a code from Messages or Apple Mail over the
       keyboard, and the field's own edit menu pastes one read anywhere
       else (Gmail's app, say). The app has no Paste button of its own
       and never reads the pasteboard, so iOS asks no "Allow Paste".
       However text gets in, the field then holds the code in it and
       nothing else (`EmailCode.entered`): the first run of exactly six
       digits ("Your code is 493021" pasted is `493021`), else the
       text's digits when they are six in all (`123 456`); a key at a
       time, its digits, six at most. Text arriving whole with no code in
       it ("See you at 9", a phone number) is refused whole, so digits cut
       out of something else are never checked. The sixth digit checks
       the code at once: `POST /v2/auth/email/verify` `{ email, code }`
       answers the same identity token as `/v2/auth/native`, traded for
       the session the same way, then Your servers in the place of the
       sign-in and both steps, as after every sign-in.

       Under the field, in the order they are likely to be wanted:
       **Verify**; **Resend code**, which waits 60 s after each code
       sent, its title counting down ("Resend code in 0:42"), and whose
       countdown starting again is what says a new code went (VoiceOver
       is told "We sent a new code."); then **Change email**, the way
       out, back to the address, kept. The same order as Android's.

    **What went wrong is a toast**, on both steps (`CloudStageViewController.warn`,
    `WarningToastView`, `WarningToastLayout`): an amber card over the top
    of the step, under the bar and inside the safe area, in regular text
    (not red, not bold), with a close button. It lies over the step and
    moves nothing on it, and no room is kept for it: the step is laid out
    the same with and without one. A newer one takes the place of the one
    showing; it goes at its close button, when the person acts again (a
    key, the primary button) and when the step leaves the screen, never
    on a timer; VoiceOver is told its words, and at a larger text size it
    grows by as many lines as they need.

    Refusals are `{ code, error }`, said in that toast: `400
    invalid_email`, `400 invalid_code` and `502 unavailable` in the
    service's words (ours when it gives none); a wrong code is cleared.
    `400 unsupported_provider` (email sign-in not set up) reads "Email
    sign-in isn’t available yet. Sign in with Apple or GitHub."
    (`Strings.CloudEmail.failure`). `429 rate_limited` says its `error` and
    makes the button that asked wait `retryAfter` seconds (else the
    `Retry-After` header's, else a minute), counting down in its title:
    Send code, Verify or Resend code (`CloudAccountError.rateLimited`).
  - *A test account* (`CloudTestSignIn`), for testing every surface without
    Apple or GitHub: ten taps on the welcome's Happy mark within four
    seconds open Sign in with a login and password form, which isn't there
    otherwise. `POST /v2/auth/password` with `{ login, password }` answers
    the same identity token; 401 `invalid_credentials` and 429 `locked`
    (`retryAfter` seconds) are said under it. The password is only in its
    secure field and that request, cleared once signed in. Wherever the
    welcome shows, the switch off too, so a test account's server signs in
    again with it. Operators make these accounts;
    see the cloud's TESTAUTH.md.
  - `CloudDirectory` registers the session with `/v1/me` before opening
    the picker. The API deployment and directory ID identify one Keychain
    item. It holds the rotating refresh token and display profile with
    AfterFirstUnlockThisDeviceOnly protection.
    API access tokens stay in memory. No credential URL is restored.
  - `CloudAccount` refreshes at the API's `/token` on restore, foreground,
    a minute before expiry, or once on a 401. Concurrent calls share the
    exchange and Keychain write. The resource is the API origin plus `/`.
    Network errors, rate limits and server outages retry without discarding
    the grant. An invalid grant requires a new sign-in under that account
    only. A session revision fences writes after replacement or removal.
  - Cloud server credentials carry the directory membership (account and
    server IDs). Each gets its own local connection ID and therefore its
    own Keychain item, store and navigation. QR and earlier server-only
    connections remain independent.
- **The connect flow** (`CloudFlow`, `CloudFlowDriver`): from the
  sign-in finishing to a server opened, or held on the waitlist, the
  screens are one state machine's, the model every Happy client shares
  (`packages/happy-cloud-flow`).
  - `CloudFlow.step(flow, event) → (flow, effects)` (HappyCore, pure
    Swift) is the model ported line for line. `CloudFlowVectorsTests`
    replays every trace of `vectors/cloud_flow.json` against it.
  - `CloudFlowDriver` (HappyUI, one for the app, `CloudScreens.driver`)
    owns the `Flow`: taps and answers go in through `send`, it runs the
    effects, answers each ticketed one with its work's answer or `failed`
    after 30 seconds (signing in has no limit of its own: it may wait on
    Create your profile, whose requests are limited), and maps
    `flow.screen` to the navigation stack. Tickets are never reused, so an
    answer for a screen the person left, or the second of an answer and
    its time limit, changes nothing. The screens draw what they are told
    and send taps; none navigates or reads, makes, asks or keeps a
    server. Back is the navigation's own pop, told to the model once the
    screen has gone (an edge swipe let go of halfway is no Back); a stack
    swapped whole (a new home, a link) takes the flow off screen and signs
    nobody out.

  | `flow.screen` | on the stack |
  | --- | --- |
  | `signedOut` | the sign-in, or Connect once the last account signs out |
  | `loading` | the sign-in still spinning where it was made, else Your servers |
  | `loadFailed`, `list` | Your servers |
  | `naming`, `creating` | Reserve server handle (`CloudWaitlistViewController`) or Create your server (`CloudCreateViewController`), as the list's `server_waitlist` says, over Your servers when the account has a server |
  | `connecting`, `entering`, `keeping`, `failed` | Connecting (`CloudConnectingViewController`), over Your servers; a handle just reserved keeps its form, spinning, until the server is kept |
  | `reserved` | You're on the waitlist (`CloudWaitlistViewController`, joined) |
  | `banned` | This server is unavailable (`CloudServerAccessViewController`) |

  The effects: `load` is `GET /v1/servers`, whose one answer is the list,
  `server_waitlist` (missing: false) and the account (`CloudHome`).
  `create` is `POST /v1/servers` (200 and 201 are the same server). `ask`
  is a token for the server and its own answer (`CloudAccount.admission`);
  a kept server is asked through its kept connection
  (`AgentConnections.access`), and its own sign-in ending answers
  `failed`, never `expired`: nobody is signed out, and the switcher's row
  says "Sign in again", which opens Happy Cloud's sign-in. `enter` signs
  in with the token that let the account in, Create your profile first
  where the server wants one, and saves the connection. `keep` saves a
  waitlisted server with the token it answered to, before "You're on the
  waitlist" shows. Nothing in the flow removes a saved connection.

  Outside the model: the sign-in itself (`CloudScreens.signedIn` tells the
  flow when one finishes), invites (a taken invite hands its server to the
  flow, which opens it from the list as a tap does:
  `CloudFlowDriver.join`), the scanner, the name check while typing
  (`CloudScreens.check`, which sends `sessionEnded` when it finds the
  session ended), and Set up Happy on my machine over the waitlist.
  The model is every client's, so what this app does differently is in how
  the driver uses it, never in the model:
  - A flow starts from a tap on Your servers, with the list that card read,
    or on Continue on mobile (`begin(from:entry:home:server:lists:)`). The
    model makes a chat by itself when a fresh sign-in's list is empty; here
    nothing is made until that tap. Continue on mobile reads the lists again
    first: a server that has appeared since is Your servers instead.
  - Back from a flow's first screen is the screen it began on, still signed
    in (`left(_:)`); from Continue on mobile, once a server was made, Your
    servers. The model signs out where the list holds only unfinished
    chats. The unfinished server is on its card at once, first, and a tap
    goes on with its chat.
- **Your servers** (`ServersViewController`). One card an account
  (`CloudAccountSection`, `CloudAccountSectionLayout`). Each independently
  reads `GET /v1/servers` through its account session, checks
  the returned directory ID and ignores results after sign-out or replacement.
  Server rows and pictures belong to that card. Two memberships of the
  same server remain distinct. A temporary failure offers a retry, and an
  expired grant offers sign-in. The other cards remain usable. After a
  sign-in, the list it read is there as the screen comes in.

  A card is its account's handle and email with its ⋯ (Sign out),
  then its servers, or why they aren't here: loading, a failure with Try
  Again, Sign in again, or No servers yet once the list was read and is
  empty. When every list was read and is empty the line about opening a
  server is gone.

  Create from this phone goes on as the account's settings say: with the
  onboarding chat on (`onboarding_chat`), straight to the chat, whose agent
  names the server at the end, also for an account that has servers; else,
  or when the chat can't be made, Create your server; on the waitlist, the
  handle's form. With several accounts, its menu asks which. Reading the list never creates a chat or server.

  The list is read again on return to the foreground. While every card is
  empty it is read every five seconds too, so someone who restarted Happy
  during Desktop setup sees their first server appear. Only explicit
  sign-out ends a saved session.

  An onboarding chat can save a server connection for its setup cards
  before the person opens the server. With no active or preferred selection,
  automatic fallback leaves directory memberships for the picker. A chosen
  server still reopens. During required Cloud setup, ⋯ → Your servers opens
  it even with a single local connection. Closing it keeps the same
  step and makes no change to the server's requirements.

  A server is one connection an account. Desktop's phone code for a server
  this phone already joined through an account, as the same member, goes on
  with that connection (`AgentConnections.addServer`) rather than listing it
  twice. While its sign-in works its grant stays, because a session paired by
  code can't approve a computer's sign-in, and the scanned session is revoked.
  Once its sign-in has ended, it takes the scanned one. The other way round, a server opened from an account's card after a
  scan is a connection of its own.
- **Create your server** (`CloudCreateViewController`): a name under
  `.<base>`, checked as it's typed with `GET /v1/servers/availability`
  ("@acme is available", "is taken.", "is reserved.", in a line kept
  whether or not it says anything); Create, enabled once the name is
  free, tells the flow the name: `POST /v1/servers`, then straight into
  it. Connecting takes the form's place over Your servers, which now
  lists the server, so Back never returns to a step that is done. Back
  works while the name is on its way, and the server made late connects
  to nothing. A server made whose sign-in fails (offline, Back on Create
  your profile) says why on Connecting, with Try Again and Back to
  servers, never Create again, whose name is taken now.
- **Invite links** (`CloudInviteLink`, `CloudInviteViewController`). An
  invite is a private link in one of four forms, and all open in the app
  and finish there, with no browser but a provider's own sign-in sheet:
  - `https://<name>.happybases.com/join#<token>`, the link people are
    sent now: a universal link on the server's own web app host, under
    `applinks:*.happybases.com` (whose site association lists `/join`
    beside the Happy link paths), the token only ever the fragment. It is
    an invite and nothing else: never a share link (`CloudWebLink` reads
    no `/join`) and never a page in the app's browser.
  - `https://join.happy.engineering/#<token>`, sent before it: a
    universal link on a host of its own (`HappyCloud.join`), its path `/`
    or none. Every variant claims `applinks:join.happy.engineering`.
  - `https://happybases.com/join#<token>`, sent before both, still
    taken: a universal link. Every variant claims
    `applinks:happybases.com` (the
    web host, `HappyCloud.web`); the host's
    `/.well-known/apple-app-site-association` lists the apps for `/join`
    only, so its other pages (the server picker at `/`) stay the
    browser's, and until that file is deployed the https form opens
    Safari. An entitlement can't narrow a domain to a path, so the app
    takes `/join` alone and ignores anything else that arrives.
  - `happy://cloud/join#<token>`, what the web page's Open in Happy
    opens; it needs no association file.
- **Server links** (`CloudWebLink`). A Happy Cloud server's links are
  plain addresses in its web app, `https://<name>.happybases.com/<rest>`
  for `happy://<rest>` (`/artifacts/<id>?version=2`, `/agents/<id>`,
  `/agents/<id>/files/<path>#L42-L50`, `/settings/<page>`…), with no
  instance ID: Copy Link on a cloud server makes one; a Happy Agent
  installation keeps link.happy.page. Every variant claims
  `applinks:*.happybases.com`; each server host's site association lists
  the Happy link paths only. One opens, from outside the app, the
  scanner, Enter link manually, a message or the app's browser, only on the
  connection signed in to the server it names (`InstanceLinkRoute`),
  never another; a waitlisted one shows its waitlist, and a server not
  on this phone says so and offers Happy Cloud's sign-in. The grammar is
  `HappyLink`'s, read exactly: a query it doesn't know, a port, another
  spelling, and the link is none.

  Beside them, **`happy://cloud/servers`** (`CloudLink.servers`): what
  the web's join page opens once someone has joined in a phone's
  browser. It opens Your servers (`AppCoordinator.open`,
  `AccountAdding.connectToCloud`), asked for as it opens, so the one just
  joined is among them; signed out, the sign-in, and then Your servers. Like an invite it opens
  whatever the Happy Cloud switch says, and takes the place of a Cloud
  flow already up. It is read as an invite link is (scheme and host in
  any case, nothing else in the authority, the path exactly `/servers`);
  a query or a fragment is ignored. Only the `happy://` form.

  The token is 43 of `A-Za-z0-9_-` and only ever the fragment: it is
  never logged or printed (`CloudInvite` describes itself as
  `CloudInvite(…)`), never put in a query, and sent only in the bodies of
  the API's two invite calls. One grammar, the same on every Happy
  client, read off the link as written (`CloudInviteLink.init(_:)`):
  - the scheme and the host in any case, and nothing else in the
    authority: userinfo or a port (even an empty one) makes it another
    link, as does another host (`<name>.happybases.com`, a server's web
    app);
  - the path exactly `/join`: `/join/`, `/Join` and a percent-encoded
    spelling are other pages;
  - a query is ignored (links pick up `?utm_source=…` on their way); a
    token in one is never read;
  - at that address without a token that could be one (no fragment, a
    misshapen one, two `#`) the link is an invite link that doesn't work:
    it opens the invite's screen as "Invalid invitation", and nothing is
    asked of the network.

  The debug stand-in `-HappyCloudWeb` moves the https form with the web
  host.

  An invite link **met inside the app** opens the same screen by the same
  in-memory way (`openCloudInvite`, then `AppCoordinator`), never a
  browser: a link tapped in a message or a document (`openHappyLink`),
  anything a screen would open in the app's browser (`openBrowser`), and
  any navigation of a page already in it (a tap, a redirect, a script, a
  new window: `BrowserViewController`'s policy stops the load before it
  starts; a frame's load of one just stops). So the token is in no web
  view's address or history and in no other app.

  The screen, the same order on every client:

  ```
  link ─ no token that could be one ──────────▶ refused (invalid), no request
   ▼
  loading ── 410 ──▶ refused                    one way out, no Join
   │    └── network, 5xx ──▶ failed ── Try Again ──▶ loading
   ▼ 200
  offered ─ signed in:  Join            ─ tap ─▶ joining
          └ signed out: Sign in to join ─ tap ─▶ the welcome, pushed over the invite
  the welcome ── signed in ──▶ joining            (the tap was the consent)
              └─ Back ──▶ offered, signed out
  joining ── 200 ──▶ Connecting, in the invite's place for good
          ├─ 403 email_mismatch ──▶ Use your invited email
          │        └ Sign in with another email ─▶ the account signed out ─▶ the welcome
          ├─ 410 ──▶ refused
          ├─ 401 ──▶ offered, signed out, saying the sign-in ended
          └─ network, 5xx ──▶ failed ── Try Again ──▶ joining
  ```

  - The invite is shown **before any sign-in**: `POST /v1/invites/preview`
    `{ token }` needs no session and gets none (`CloudAccount.preview`),
    and answers the server (its picture, name and `@name`), who invited
    the person, the role's name and `expiresAt`: "You’ll join as Member.
    This invite expires Dec 5, 2026 at 3:36 AM." The pictures come inline
    as `data:` URLs; nothing on the phone caps the answer's size.
  - **Nothing is taken without a tap** on Join or Sign in to join:
    opening a link never joins, and what the preview names never stands
    in for the tap (it is unauthenticated and says nothing about the
    account). `POST /v1/invites/accept` `{ token }` goes under the
    account's session.
  - **Sign in to join** pushes the welcome over the invite, and the
    consent that tap gives is **that sign-in's alone**
    (`CloudScreens.PendingJoin`: the invite, what it offered, and the
    welcome pushed for it). A sign-in finished on that welcome, or on a
    step pushed over it (email's address and code; cancelling one
    provider and choosing another), takes the invite at once: a new
    invite screen, joining, takes the place of the invite and every
    sign-in step (`CloudScreens.signedIn`), showing what was offered
    without asking for it again. The consent ends at once when the
    person goes Back to the invite, closes it, another link arrives, or
    the account changes. A sign-in begun anywhere else, or before the
    tap, that finishes meanwhile (a code still being checked in a flow
    this link replaced) neither takes the invite nor uses the consent
    up: one whose step has left the screen signs nobody in at all, and
    its session is let go.
  - **Whose server.** Once the accept answers, the invite's screen is
    over: Connecting takes its place, asks for the server's token for
    the account that accepted (`POST /v1/servers/:id/token`) and adds
    the server as the member that token names. A connection already on
    the phone is used again only when it is to that server *as that
    member* (`AgentConnections.addServer` matches the server and the
    member's id); another person's saved session for the same server,
    or a signed-out one, is never opened in its place.
  - **Try Again repeats only what failed.** On the invite's screen that
    is the preview or the accept. After the accept, a failure to get the
    token or reach the server is tried again on Connecting, which never
    accepts: an invite good for one use is not taken twice.
  - **A late answer does nothing.** An answer for an invite the person
    has left (closed, or another link in its place) or from an account
    that has since changed shows nothing: no server opens, the newer
    invite isn't dismissed, nobody is signed out, no error is said
    (`CloudScreens.isCurrent`: still in the stack on screen, in the flow
    now going; a newer flow makes the older one's screens stale as it
    begins, `CloudScreens.flow`). Connecting left behind that way still
    keeps the server it was adding, without opening it.
  - A **refused** invite keeps the screen. Its title says why, in the
    words every Happy client uses: "Invalid invitation", "Invitation
    expired", "Invitation revoked", "Invitation used up", "Invitation
    already accepted". A toast shows the API's own
    sentence (the 410's `error`, `CloudInviteRefusal.message`), and the
    app's only when there was none to take (a link without a token asks
    nothing). The refusal state and its next action remain after the
    toast is dismissed. Its one button is Show My Servers, which puts the list in
    the invite's place with the flow's Close (`CloudScreens.replace`),
    or Close while the account is signed out. One for another email
    reads "Use your invited email" with the hinted address, and Sign in
    with another email clears the picker selection and opens the welcome over
    the invite, as Sign in to join does.
  - **What can be tried again is a toast** (`warn`, the email steps'
    toast above): the API out of reach or a 5xx, over Try Again, and
    "Your Happy Cloud sign-in has ended. Sign in again." over the offer
    as it was, signed out. The status line under it keeps what is known
    of the invite (its role and end), or nothing. The toast takes no
    room and goes at the next tap on the button, at its close button and
    when the screen is left.
  - A second link takes the place of the invite on screen
    (`AppCoordinator.open`, `AccountAdding.connectToCloud`).
  - Every state is one layout (`CloudInviteLayout`): the title and the
    button only change their words, and the status line keeps the room of
    the longest it can say. The title stays on one line: one too long
    for the column ("Invitation already accepted", on a phone) is drawn a
    point or more smaller rather than wrapped
    (`CloudInviteLayout.titleSize`).
- **Connecting** (after Bootstrap or an invite; Join on the list does the
  same in place) asks the API for the server's own tokens,
  `POST /v1/servers/:id/token` under the session: no browser. The access
  token's `aud` must be `https://<name>.<base>/`, built from the listed
  name and the app's own base, never from the listed `url`. Its refresh
  token is the lasting session, kept as any server's below and refreshed
  at `https://api.<base>/token` (`refresh_token` grant, `client_id`
  `happy`, `resource` the server) without the account. The access token's
  `aud` may also name the cluster (`[https://<name>.<base>/,
  https://<base>/]`); it is enough that one entry names the server. Then,
  as after any sign-in, the server is asked who signed in, its
  installation is recorded, and the connection is added. The session's
  token goes only to the API.
- **The waitlist.** With that token, before anything is signed in, the
  server is asked whether the account may use it:
  `GET https://<name>.<base>/v0/server/access` answers `{ access:
  "active" | "waitlisted" | "banned" }` (`CloudAccount.admission`,
  `CloudServer.Access.ask`). A `401` gets a new token from the API and
  asks once more; a `404` is a server from before the waitlist, active;
  `403 forbidden` (not a member) is an error; a word the app doesn't know
  is waitlisted. Active connects as above. A waitlisted server is on its
  reservation, joined (`CloudWaitlistViewController`), kept on the phone
  and asked again as the screen appears, every 5 seconds while it is on
  top, and at once when the app comes back; banned shows "This server is
  unavailable" (`CloudServerAccessViewController`), with only Back to
  servers, and ⋯ with Get help. Once signed in, any route of the server (the event stream too) may answer
  `403 { code: "server_waitlisted" | "server_banned" }`:
  `SignedInTransport` tells `AgentConnections.refusals` and passes the
  refusal on as an ordinary error, nothing refreshed or signed out, and
  the app shows the banned screen over that server's home
  (`AppCoordinator.showServerAccess`). `CloudServerAccessTests`,
  `SignedInTransportTests.testHappyCloudsWaitlistIsToldNotSignedOut`,
  `AgentConnectionsTests.testAWaitlistedServerIsHeldUntilItSaysActive`,
  `CloudScreensTests.testAWaitlistedServerShowsItsScreenUntilItIsLetIn`,
  `CloudFlowDriverTests`.
- **Your name.** A member the server has no profile for yet
  (`GET /v0/authentication` with `userId: null`) is asked "What's your
  name?" before the connection is added. The field is prefilled with the
  name Apple gave this sign-in (only on an Apple ID's first authorization;
  in memory only), else the server's suggestion, which is
  `GET /v0/profile`'s `name` while the profile is unsaved. What they give
  is saved with `PATCH /v0/profile`. The server then opens without
  popping back to Connecting first. If they cancel, Connecting says the
  server still needs a name, and Try Again asks it again.
  The app never makes a name
  up. A connected cloud server whose onboarding still says the member's
  `profile` step isn't done (`Onboarding.needsName`) asks the same over
  home, once a launch, with Not Now. A name in the profile alone decides
  nothing.
- **Fullscreen design** (`CloudFullscreenViewController`, `CloudStageViewController`).
  - Errors and warnings use the shared `WarningToastView` overlay just
    below the top safe area, including the navigation bar. They reserve
    no inline space and never move the form, buttons, or scroll position.
    VoiceOver announces the toast. Only the card intercepts touches; the
    bar and the rest of the screen remain usable. Close, accessibility
    escape, the next attempt, or leaving the step clears the toast.
    Dismissing it does not unlock a required step or remove Retry.
  - Neutral helper text may be inline. The Your servers title and account
    are near the top without a hero; rows use the remaining scroll space.
  - A step that types (email, code, test account, Bootstrap, Join with an
    invite, Your name) is pushed with its keyboard (`KeyboardPush`): the
    push and the keyboard start together, and the step follows the
    keyboard from its will-change notification on its own duration and
    curve, in one animation, as the chat's composer does; while a finger
    drags the keyboard down it follows the layout guide. Between two
    steps that type (Send code, Change email, I have an invite) the
    keyboard stays up and only changes kind; back to one that doesn't, it
    goes down with the pop. While typing, the form reserves room for the
    QuickType/AutoFill strip instead of moving when it changes height.
    The scroll viewport follows the actual keyboard so fields and actions
    remain reachable on short screens.
  - A step done for good is replaced, never pushed over or popped through
    (`CloudScreens.replace`): signed in by any way, Join a server takes
    the place of the welcome and every sign-in step, wearing the flow's
    Close; a server made or joined, Connecting takes Bootstrap's or the
    invite's.
  - `HostedCloudSignInMotionTests` reads every display frame of each of
    these from the presentation layers, the keyboard's top included.
- **Sign-in methods.** Apple and Google natively, GitHub in the app's own
  sheet, straight to GitHub, and a code by email typed in the app.
- **Happy accounts** is available in the account switcher, on the welcome
  and in the server picker. Leaving a picker or choosing another account
  ends only that connect attempt. Explicit Sign out removes this account's
  connections and revokes the session at the API (`POST /revoke`, best
  effort).
- **Removing a cloud server** drops it on the phone and revokes its
  session at the API: `POST https://api.<base>/revoke` (RFC 7009) with its
  refresh token and `client_id`, best effort
  (`AgentConnections.revokeIfCloud`). Only a grant the API issued goes
  there.
- **Servers an earlier build joined.** Their refresh tokens came from the
  accounts service, which refreshes nothing since the split. At launch
  (`AgentConnections.restore`) a cloud server whose grant doesn't refresh
  at `https://api.<base>/token` ends like any ended session (below), with
  nothing sent: home shows "Signed out of @name" with Sign In, which
  opens Happy Cloud. Nothing stored is rewritten. An earlier build itself
  is told by the accounts service to update: `410 update_required` on
  `/v1/auth/*`.
- **No scanned code.** The scan-only rule exists so that no one can send a
  person's sign-in to a server by a link or a pasted address. Cloud
  addresses come from the app's base, so the rule doesn't apply to them,
  and only to them: `HappyScan` still refuses every other server not
  scanned.
- **Installation.** There is no code to compare with. After the tokens
  come, health's `instanceId` is read and kept on the connection as
  reported (`ServerSignInFlow.Installation.recorded`); a server reporting
  none still signs in. "Sign In Again" then checks the one kept, as for
  any server.
- The connection is named after the server until `/v0/config` names it.
- **The Chief of Staff.** There is no provider step after creating or
  joining: the server's Chief of Staff writes first, as a bot's unread
  message (it asks what to call it and offers provider setup), and the
  app opens nothing for it. It is known by `systemKey: "chief_of_staff"`
  alone, never its name. On a cloud server it can be renamed (its
  detail's pencil), and it is never archivable (`Row.canArchive`), even if
  the server says otherwise; its detail has an Agents row, Settings'
  Agents. The server's `409 system_bot_protected` and `409
  last_admin_bot` read plainly (`Strings.botRefusal`). A cloud session
  reads `GET /v0/onboarding` (`Onboarding`: `server`, `member`,
  `steps.chiefOfStaff`) and reads it again on `config.updated`,
  `provider.*` and `profile.*` (`Session.watchOnboarding`). A computer's
  Happy bot is as before: not renamed here, and onboarding not read.
- **Teams.** A cloud server's people are in teams (happy-cluster
  docs/teams.md); roles are gone. A cloud session reads `GET
  /v0/permissions` (`Permissions`: `owner`, `teams`, `granted`) at once,
  on `team.*`, `member.*` (and a server before teams' `role.*`), on a
  resync and on every reconnect. Only `granted` decides, never the owner
  flag or a team's name: `Session.gate` (`RoleGate`) is `.open` on a computer
  and, on a cloud server, allows nothing until read and keeps what was
  read if a read fails, so no control is shown only to be refused.
  Without `content.write`: no composer (a line says why), compose,
  microphone, call, new work, rename, Todo or document edits, new lists,
  or proposal answers. The Chief of Staff's composer, its rename and the
  agent's asks also need `bots.manage`. The permission table's `403 forbidden`
  ("This needs the <id> permission.") reads "You don’t have permission to
  do that." (`Strings.refusal`); a computer's own `403` keeps its words.
- **Vault access.** A cloud session reads the vaults' `access`
  from the engine's vault list (`SyncEngine.vaultLists`,
  `Session.vaultAccess`, `VaultAccess`); a vault
  not yet read is read-only. `none`: a lock on its row, and opening it
  says so with nothing asked of the server. Writing needs `write` and
  `content.write`; else no add, rename, move, delete, new version,
  restore, pin or retention. No vault is
  special: the server's `policyVault` isn't read. The phone never
  reads or edits `accessPolicy` or teams.
- **Profiles.** Someone's profile says whether they are an owner and
  lists the custom teams they are in, by name, nested ones included
  (`TeamStanding`, flattened as `hc_core::team::effective` does), from
  `GET /v0/members` and `GET /v0/teams`, read as it opens. A server from
  before teams has its roles as teams (`GET /v0/roles`). Nothing edits
  teams on the phone.
- **Display.** A cloud server's address is never shown: it reads like a
  username, `@acme` (`HappyCloud.handle`), in the picker, the create field
  (an `@` in front, no domain), the availability and join messages, the
  sign-in screen and Settings. The domain isn't final; the URL is used
  internally as before.
- Same-origin and audience binding apply unchanged: a server's token must
  name its address.
- **Signing in from Happy Desktop** (`PhonePairingLink`, `PhonePairing`,
  `PhonePairingViewController`; contract: happy-cluster's
  `crates/hc-accounts/PHONE_PAIRING.md`, v1.1). Happy Desktop, signed in
  to Happy Cloud and set up, shows
  `https://link.happy.page/#1/phone?<code>`, the code 43 characters of
  canonical unpadded base64url (32 bytes); anything else is refused here
  as a code that can't be used. The scanner, Enter link manually and a
  universal link (cold or warm, `AppCoordinator`; a newer one replaces
  the step on screen, which cancels) all take it. The link is a
  capability, never a URL to open: nothing is fetched from its host, it
  carries no server, and neither it nor a token is logged
  (`description` redacted).
  - Every request is a POST to Happy Cloud's API (`HappyCloud.api`),
    never the link's host or a server, with no credential. Each scan
    makes a 32-byte secret, kept in memory only: `claim` sends the code
    and the secret's lowercase hex SHA-256 and gets four emoji, shown as
    sent, and `expiresAt`. The step says "Confirm on your computer"; its
    only action is Cancel (which posts `cancel`).
  - `redeem` with the secret every 2 s until `expiresAt`: 202 waits; 429
    and 5xx back off from 3 s, doubling; 410 (expired, cancelled — Desktop
    said they don't match or started over), 404 and 403 are final, and
    the step says so with Close. 200 is a fresh token set for the same
    account and server: installed as that Cloud server's native sign-in
    (`client_id` happy, resource and audience `<name>.<base>/`, refreshed
    at the API's `/token`), the member read from the server, and the
    server opened at once: no sign-in, profile or Done of the phone's
    own. A session here as the same member takes the new one in place;
    another member's is never replaced (`AgentConnections.addServer`).
  - The production app alone claims `applinks:link.happy.page`; its site
    association has to list `#1/phone?*` for the Camera to open the app.
  - Happy Desktop's old request for this phone to approve its sign-in
    (`#1/signin?`, `/v0/desktop-signin/*`) is gone from the app: its code
    only says it is no longer used, read no further and sent nowhere.
  - Tests: `PhonePairingTests`, `ScanRouteTests`, `HostedQRScannerTests`
    (signed in and out; expired, cancelled, used; under a sheet; confirmed
    on the computer, the server opened and another member's session
    kept), `HostedCloudEntryTests` (cold and warm links),
    `StartUITests` (the scanner and manual entry).
- **Signing a computer in from the phone** (`SignInRequestLink`,
  `ComputerSignIn`, `ComputerSignInViewController`). Happy Desktop shows
  `https://link.happy.page/#1/sign-in?<publicKey>` (43 characters, an
  Ed25519 key) with four emoji. From the scanner, Enter link or a cold
  or warm universal link, the phone approves it for the Happy Cloud
  server on screen (none: it says so and claims nothing). It claims the
  request at the relay (`HappyCloud.accounts`,
  `/v2/auth/sign-in-request/claim`, with the SHA-256 of a secret kept in
  memory), verifies the key, the ID, the signature over
  `happy-sign-in-request:v1\n` ‖ document and the document (v 1), and
  cancels anything that doesn't verify. It shows the computer's name and
  platform and the four emoji derived on the phone. They match asks the
  cluster (`HappyCloud.api`, `POST /v1/device-grants`) with the server's
  own access token, refreshed once after a 401, and passes the sealed
  grant to the relay's `/result` unchanged; then Finish on your computer.
  They don't match, Cancel and any failure after the claim cancel the
  request. 429 and 503 are asked again after `Retry-After` or 1, 2, 4 s.
  Every error code has its own words (403 `ineligible`: this phone's
  sign-in came from another device; 400 "already approved": another
  device signed it in). Nothing is logged; only `sign_in_failed`
  (`happy_cloud`) goes to analytics, by kind. Desktop's
  `desktop-cloud-qr-signin` flag gates Desktop only: the phone always
  takes the code. Tests: `ComputerSignInTests`, `ScanRouteTests`,
  `HostedComputerSignInTests`.
- **Continue on your computer** (`Onboarding.computerStep`,
  `OnboardingComputerViewController`), a step of a Cloud server's
  onboarding made on the phone, right after its AI and Tools steps:
  download Happy from happy.engineering, follow its setup to the QR code,
  Scan QR code, which runs the approval above for that server and goes
  on with the walk (no Done). With no AI provider linked it is required
  and has no Skip for now (Connect your AI no longer offers "Set up AI on
  your computer", Steve, 2026-12-14); once the computer is signed in the phone passes over
  AI, which is set up on the computer, and keeps that per server
  (`OnboardingCache.computerSignedIn`). With AI linked it is optional,
  titled Set up your computer (Steve, 2026-12-15), and Skip for now goes on. It replaced handing the server's setup to the computer
  (Continue setup on your computer with Continue on this phone): a
  server is never held for its computer now, and a mark an older build
  left is cleared when it opens (`SetupWait` is a pairing's alone).
  Someone who already has a desktop never sees it (`Onboarding.hasDesktop`):
  the server says Happy Desktop is signed in to it for them
  (`desktopHandoff.desktop`), or, from a server that doesn't say, the
  computer gate says one of their own computers runs work (`data.own`).
  Their AI and the rest are set up there, as the server's gates say.

## Sign-in

A fresh install needs nothing else first: no paired computer, Happy
account or Happy Cloud sign-in. Connect's Scan QR code opens the scanner,
and a server code scanned there signs in and lands on the server's home.

1. The server comes from a scanned code, Happy Cloud's picker, or the
   connection signing in again.
2. `GET /v0/authentication` (`ServerDiscovery`) runs without a token and
   doesn't follow redirects. A redirect (3xx but not 304), a 401 or a non-JSON 403 here means the
   load balancer didn't let discovery through, and the screen says so.
   Methods of a type the app doesn't know, or with insecure URLs, are left
   out. This runs as the sign-in screen opens, which then shows the
   server's host and, beside it, the host the person will sign in at
   ("Sign In At"). The method discovered then is the one used.
3. The method must be bound to its authorization server (below), and the
   attempt freezes it: the token URL, refresh URL, client ID, resource and
   the server URL from the code are kept in memory
   (`OAuthSignInRequest`) and never read from the server again, at the
   callback or at any refresh.
4. `ASWebAuthenticationSession` opens `authorizationUrl` with
   `response_type=code`, `client_id`, `redirect_uri`, `state`, an S256 PKCE
   challenge, `scope`, and `resource` (RFC 8707) when discovery gives one.
   The session isn't ephemeral, so the organization's SSO cookie in Safari
   is reused.
5. The code goes to `tokenUrl` as a form (`OAuthTokenClient`, through
   `NoRedirectURLSessionTransport`, which refuses redirects), with
   `resource` when present. The access token must name this server
   (below).
6. `GET /v0/authentication` with the new token confirms
   `authenticated: true`, and health is checked against the code's
   `instanceId` (above). When `userId` is null, the server hasn't met this
   person yet: the app asks for a name and saves it with
   `PATCH /v0/profile` before keeping the account. Otherwise the team-mode
   profile gate would answer 401 to everything.
7. `AccountController.addServer` keeps it as an agent connection
   (`AgentConnection.server` is the origin) and opens it.

## Binding a sign-in

API.md ("Binding a sign-in", edge SSO contract) closes two ways a
malicious server, such as one a scanned code points to, could take a
sign-in:

- **Same origin.** It could advertise the real identity provider's page
  with its own token URL, and so receive the code and the PKCE verifier.
  Before the browser opens, `OAuthMethod.isBoundToItsAuthorizationServer`
  requires `tokenUrl`, and `refreshUrl` when there is one, to have the
  origin of `authorizationUrl`. Origins are compared parsed
  (`OAuthOrigin`: lowercased scheme and host, the port or the scheme's
  default), never as string prefixes. A host spelled in Unicode on one
  side and punycode on the other doesn't match, which refuses rather than
  guesses. Otherwise: "This server's sign-in settings would send your
  sign-in to a different site, so they can't be used."
  (`OAuthError.crossOrigin`).
- **Audience.** It could copy the real deployment's method, so the person
  signs in for real and the app hands it a genuine token. After the code
  exchange and after every refresh, the access token's JWT payload is
  decoded (the signature isn't checked; the server does that) and its
  `aud`, a string or an array, must hold an absolute URL with the server
  URL's origin and path, a missing trailing `/` added (`OAuthAudience`).
  The server URL is the code's base URL, kept in the grant as `audience`.
  A token that doesn't match, or isn't a JWT, is dropped with its refresh
  token before either is stored or sent: "This sign-in is for a different
  server." (`OAuthError.wrongAudience`), and a refresh that gets one ends
  the sign-in. Deployments must set `[feature.team.jwt] audience` to their
  public base URL. A grant saved before this was added takes its
  connection's server as its audience.
- Token requests never follow redirects
  (`NoRedirectURLSessionTransport`: `willPerformHTTPRedirection` answers
  nil).

## Credentials

- The access token lives in memory only (`ServerAuthorization`).
- The grant lives in the Keychain inside the account's
  `happy-ios:direct-device` item (`AgentConnectionCredentials.signIn`). It
  holds the refresh token, the refresh URL, the client ID and the resource
  recorded at sign-in. The item is device-only and app-private:
  - `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`: readable after the
    first unlock since boot, so a refresh works in the background. A
    ThisDeviceOnly item is never migrated to another device: it isn't in
    an unencrypted backup, and an encrypted backup restores it only onto
    the same phone. Quick Start and iCloud restores to a new phone leave
    it behind, and the person signs in again there;
  - `kSecAttrSynchronizable` false: never in iCloud Keychain;
  - no `kSecAttrAccessGroup`, and no `keychain-access-groups`
    entitlement in any target, so it is in the app's own default group
    (team ID + bundle ID);
  - no `SecAccessControl`: no biometry or passcode prompt.

  An item an earlier build wrote with looser protection is rewritten this
  way (`SecItemUpdate` of the data and `kSecAttrAccessible`) the next time
  the grant is saved. Paired computers' items keep
  `kSecAttrAccessibleWhenUnlocked`. `ServerTokenKeychainTests` checks the
  attributes. A
  refresh token goes only to that recorded URL with that client and
  resource, never to a URL a daemon advertises later.
- A refresh happens 60 seconds before `expires_in` runs out and after a
  401, and concurrent requests share one refresh. A rotated refresh token
  replaces the old one; when the answer has none, the old one stays.
- The bearer travels only in `Authorization`. That covers JSON requests,
  the SSE stream, WebSocket upgrades and the artifact proxy. It is never in
  a query string, a cookie or a subprotocol. The daemon transport is raw
  HTTP/1.1 over verified TLS and never follows redirects. A signed-in
  server's origin never changes: `AgentEndpoint` ignores the daemon's
  advertised `publicUrl` for it.

### "Sign in again"

This should almost never happen. `SignInRequired.check` decides, and
`SignedInTransport` applies it to every response, stream head, tunnel
refusal and WebSocket upgrade:

- a `401` with Happy's JSON first asks `GET /v0/authentication` with the
  same token (contract v2):
  - not authenticated: refresh once and repeat;
  - authenticated as a known user: transient, repeat once;
  - authenticated with `userId: null`: the team profile gate. It is not a
    sign-out: callers see `403 {"code":"profile_required"}`, the server's
    own answer for it, and home asks the name (`Onboarding.needsName`);
- a `403 {"code":"profile_required"}` is an ordinary refusal: the account
  stays connected (`AgentIdentity`) and home asks the name;
- any redirect (`3xx` other than `304 Not Modified`), a `401` or a `403`
  that isn't Happy's JSON (`Content-Type: application/json` plus an object
  whose `error` and `code` are strings) came from the edge. On a
  self-hosted server it needs signing in at once. On Happy Cloud the edge
  never signs out: the token is refreshed once and the request repeated,
  and if the edge still answers, callers see `503 {"code":"unavailable"}`;
- on Happy Cloud, a second Happy `401` after a refresh is also
  `unavailable`. Only the authorization server refusing the refresh token
  ends a Happy Cloud session;
- the rest, or a refresh the authorization server refuses (a 4xx other
  than 429), sets `ServerAuthorization.state = .needsSignIn`. A refresh
  that fails on the network, or that the token endpoint answers with a
  5xx or a 429 (an edge's rate limit or challenge, HTML or JSON), keeps
  the grant (`OAuthError.network`).

A 403 with Happy's JSON is an ordinary permission error.

When a session ends (`AgentConnections.sessionEnded`), nothing of that
server is kept or shown:

- its refresh token is dropped from the Keychain, its engine stopped, and
  its folder (`OfflineFile`: the database, drafts, downloads and
  attachments) removed; `syncEngine(for:)` gives none until it signs in
  again. Other servers are untouched. A launch that finds a session an
  earlier build saw end erases it the same way;
- home (`AgentHomeViewController.followSignIn`) closes whatever was open on
  it and shows only "Signed out of …" with a Sign In button
  (`ServerSignedOutView`): no list, search, composer or toolbar. Signing in
  again replaces the home, which syncs from scratch.

`HostedSignedOutTests` and `AgentConnectionsTests.testAnEndedSessionErasesThatServerOnly`
check both.

## Tunnels without CONNECT

Previews (the in-app browser's workspace proxy) need a tunnel.
`AgentTransport.proxyTunnel` picks one, and for an HTTPS server
(`ProxyTunnels.swift`) the choice is remembered per origin:

- `capabilities.webSocketTunnels` from health: `GET <route>/websocket`,
  upgraded with the bearer in `Authorization` (`WebSocketTunnel`). Binary
  messages carry the CONNECT tunnel's bytes. Messages are at most 1 MiB
  (writes are split at 256 KiB), a zero-length message is a half-close, a
  text message is a protocol error, and a refusal is the same HTTP error
  its CONNECT twin would give.
- without it, CONNECT. A refusal that isn't Happy's JSON, or a connection
  dropped without an answer, marks the origin `blocked` until the app
  restarts. The browser then shows "Previews Aren't Available: This
  server's network doesn't allow previews" instead of retrying.
- Tailcat transports keep CONNECT to the daemon itself.

## Keepalive and resume

- SSE `/v0/events/stream`: the daemon sends a heartbeat every 15 s. The
  stream is dead after 40 s with no bytes (`AgentClient.silence`) and
  reconnects with `Last-Event-ID`. For a signed-in server the backoff is
  0.1 s doubling to 10 s. `hello.gap` reconciles REST snapshots.
- WebSocket tunnels: the app pings every 20 s and answers the daemon's
  pings. A tunnel is dead after 45 s with nothing inbound. Tunnels can't be
  resumed: WebKit opens a new one.

## Time zone and language

A computer whose health says `capabilities.userEnvironment` is told this
phone's environment (happy-agent API.md, "User environment"), so its
agents know the person's time zone, languages, clock, first weekday and
calendar.

- `PUT /v0/environment` with `deviceId`, the installation's id
  (`ExpoInstallationID`, the push exchange's, lowercased), and
  `deviceKind` `phone` or `tablet`. A field iOS can't name in the API's
  terms is left out, because one bad field refuses the whole report
  (`UserEnvironment.current`).
- Sent when an engine starts, when the app comes back to the foreground
  (`AgentConnections.resume`), and when the time zone or locale changes.
  It is sent only when it differs from what that computer was last told.
  A failed report goes again at the next start, and a 404 stops the
  reports.
- Sends name the device (`deviceId`) only once the computer takes
  reports. An older one refuses the whole send otherwise
  (`UserEnvironmentReports.sendingDeviceId`).
- A computer without the capability is asked for its health again at
  each start, so one updated while the app runs starts getting reports.

## Instance links

A Happy link that leaves the app names the installation it came from:
`happy://<instanceId>/<internal link without "happy://">`, such as
`happy://k3x9q2m7p0a4b8c1d5e6f7g2/artifacts/abc123?version=2` (edge SSO
contract §7). `HappyLink` (HappyWire) reads and writes the grammar,
ported from happy-agent-client's `happyLinks.ts`.

- Each connection's `instanceId` comes from `GET /v0/health` in the
  identity loop (`AgentIdentity`) and is kept on its `AgentConnection`. An
  older daemon reports none.
- A link from outside (`AppCoordinator.open`) goes through
  `InstanceLinkRoute`: it opens only on the connection with that exact
  `instanceId` (the one in use first, if several), switching to it, and
  shows the artifact or conversation it names; anything else it names
  shows that connection's home. An unknown installation says "This link
  belongs to a Happy server you're not connected to." and never falls back
  to another server. A link naming no installation isn't opened from
  outside. The app's own `happy://` routes (`direct`, `terminal`, `oauth`,
  and the server code) aren't instance links. An instance link to a
  settings page opens that page as below.
- **Settings links** (`happy://settings/<page>`, API.md "Settings
  links"): a closed list of pages (`HappyLink.SettingsPage`), the
  desktop's by its IDs (`computes`, `roles`, `policy` and `mcp` are older names of
  `compute`, `teams`, `policies` and `plugins`). In an
  agent's message one is drawn as a link and opens where
  `SettingsLinkPlace` says: `general` Settings, `account` Profile, `voice`
  the Voice page, `usage` Usage, `servers` Happy Cloud's servers (Settings off
  Happy Cloud). `providers` opens the native Inference list (the AI providers) on Cloud.
  Its `add` chooser offers the server's ChatGPT sign-in, a Claude setup
  token when enabled (Claude's only way in: no browser sign-in, whatever
  the server says), and OpenAI, Anthropic and Grok API keys;
  a Google Gemini key only while `capabilities.geminiApiKey` is `true`
  (missing means off). A Gemini key already saved stays listed either way and
  is removed there (`DELETE /v0/cloud/providers/:id/credentials/:credentialId`);
  other accounts are managed on desktop.
  `providers/add/api-key?vendor=openai|anthropic|grok` opens the
  secure key form (without a vendor, the chooser). Every add link accepts `to=private|team`, subject to
  the member's permissions. Bedrock setup remains on desktop.
  On Cloud `members`, `teams`, `policies`, `compute`, `secrets` and
  `devices` open their pages. `plugins`, `system-monitor` and `administration` (the Server
  page) open where this server and person have them, else as a page the app
  hasn't, or Settings off Cloud; `payments` opens Billing, or Settings for
  who may not see it (`BillingViewController.open`).
  `?setting=<id>` on any page but the providers' flows names one setting
  there. Settings scrolls to a `general` one's row, or opens the page under it
  that has it, and flashes it (`SettingsLinkPlace.settingRows`); any other ID
  just opens the page.
  Every other page opens
  `https://<name>.happybases.com/settings/<page>` (a plain path, never
  after a `#`) in Safari over the app (`SFSafariViewController`: the app
  claims that address, so the system's open would bring it back) on a
  Happy Cloud server, and nothing elsewhere. Opening one only
  navigates. A malformed or blank-labelled settings link is its words.
- **Buttons.** A well-formed Happy link titled exactly `button` is lifted
  out of its paragraph, header or list item into `MarkdownBlock.buttons`
  under it, drawn as full-width normal RoundButtons, 8 apart. One whose
  link opens nothing here is its label as words; a malformed one asking
  to be a button is too. The Markdown parser reads a link's title apart
  from its destination (`LegacyMarkdown.link`).
- **Entity links in a conversation** (`[](happy://agents/…)` or a
  link.happy.page share link, found by `HappyMarkdownLinks` as
  happy-agent-client's `parseHappyLinks` finds them) read as the live name
  of what they name, whatever words they were written with (those go stale
  on a rename); a person as "@" and their name. What nothing here names
  (gone, archived, another server's) reads as the placeholder ("an
  unavailable agent"), never the words. A bare share link shows its
  address. `HappyReferences.markdown` puts the name in the link's words and
  leaves its address exactly as written: where a link goes is read from
  that address as it is drawn (`ChatLinks.kind`), and copying gives the
  message as written. One that resolves on the conversation's server opens
  in the app: an agent or workspace the bots and tasks hold its
  conversation, an artifact its viewer, a vault (or a Happy Agent's Surface) its screen
  (`SurfaceScreens`), and a link to a conversation at work carries the
  sidebar's shimmer (`ChatSheen`, desktop's `sheen`). An unresolved share
  link stays tappable and goes through instance-link routing ("not
  connected"); an unresolved `happy://` link is plain words. As on desktop,
  a file link shows its path and a settings link "Settings" when written
  without words. A `<happy-KIND/>` tag reads the same way. An artifact's
  Markdown document is the exception: a link written with words keeps
  them, resolved or not (`keepingLabels`), and still opens and shimmers
  where it resolves; only an empty `[]` reads as the name or placeholder.
  Links and code inside bold or italic keep that style. The bots, tasks
  and a Happy Agent's Surfaces come from the account's bootstrap, a
  cluster's vaults from `GET /v0/vaults` (`SyncEngine` →
  `Store.externalDirectory`).
- **Vaults on a cluster** (`Vaults`, `VaultItemsTests`). Each vault is its
  own sidebar item (`vault:<id>`) and screen, and the Files page lists every
  one the person may read. The list is `GET /v0/vaults`, kept in checkpoint
  `vaults` and asked for only where health says `vaultsApi`; without it
  there are none. `AgentClient.cluster` picks the routes: a Happy Agent keeps
  its vaults under `/v0/surfaces/vault/`, and a cluster is never asked for
  `/v0/surfaces`, nor its `surface.*` events heard. The layout may still name
  a vault `surface:<id>`: read as `vault:<id>`, as are a copy and changes
  kept from before (`SidebarArrangement.namingVaults`). `happy://vaults/<id>`
  and `happy://surfaces/<id>` both open one; the first is written only where
  health says `vaultLinks`, and web and share links keep `surfaces/<id>`.
  The engine alone reads the list: at each connect and once for a burst of
  `Vaults.moved` events (a vault's own, `policies.changed`, `member.updated`,
  `team.*`), as nothing says a vault was lost. A lost one leaves home, Files,
  search and mentions, its open screens say it isn't there and its kept
  folders go (`VaultLibrary.access`); an upload to it stays, failed. No
  sidebar removal is sent, so it is back in its place when access returns.
  A rename is `PATCH /v0/vaults/:id`; a name changed elsewhere shows, an
  open vault's title included.
  Vaults have no apps: a `<name>.artifact` made before is a file by its whole
  name (`VaultEntry.Kind.bundle`), renamed, moved, deleted, restored and saved
  as its zip, never opened as a page nor given a version, and the server's
  refusal of a new one shows as any failed upload's. A Happy Agent's stay apps.
- **File links** (`happy://agents/<id>/files/<path>#L<n>`) are read when
  tapped (`AgentClient.linkedFile`: the agent's workspace, then
  `GET /v0/workspaces/:id/file`), then shown read-only by
  `WorkspaceFileViewController` at the line; a picture is fitted to the
  screen and zooms, and a recording plays in the system's player
  (`FileViewer.mediaKind`). A 403 says politely that the
  person has no access. A file that isn't there, or a server without
  workspace files yet (404, 501), turns the link into its label as words
  for as long as the conversation is open.
- Copy Link, in the bar of an artifact and of a conversation's detail,
  writes the instance form, and isn't offered when the daemon reports no
  `instanceId`.

## Tests

`Tests/HappyCoreTests/ServerSignInTests.swift`: the authorization URL and
PKCE, the code and refresh forms, rotation, discovery filtering, the
needs-sign-in rule, URL normalization, the server code's `instanceId`
checked after sign-in, the same-origin rule, the audience check at the
exchange and at refresh, refresh-and-retry, a single shared refresh, the WebSocket handshake and
framing, and tunnel classification.

`scripts/edge-sso-mock/server.mjs` plays the load balancer, the identity
provider and the daemon in one Node process: HTTPS (certificates
from `certs.sh`) and plain HTTP on separate assigned loopback ports. Without a valid
bearer everything but discovery is a `302` to the IdP, CONNECT is a `405`
HTML page, and `/control/expire`, `/control/revoke` and `/control/restore`
expire every access token, end the SSO session, or let it sign in again.
Access tokens are unsigned JWTs for the assigned HTTPS origin;
`/control/audience?aud=…` mints them for another server and
`/control/split` advertises a token URL on another site (`/control/bind`
undoes it).
It accepts only `happy://oauth/callback`, PKCE S256 and the `resource`.

`ServerSignInTests` also covers Happy Cloud's account sign-ins: Apple's,
a test account's, and email's two requests with every refusal and the
`429` wait from the body or the header. `CloudEmailScreensTests`
(HappyUIKitTests) covers email's steps: the welcome's button, Send code,
the code field, Resend code's and a `429`'s countdowns, Change email, and
the servers after the right code; Verify, Resend code and Change email in
that order with nothing else on the step; an error as a toast that moves
nothing, grows for more words, and goes at its close button, the next key
and on leaving; and text arriving whole in the field (inserted as the
edit menu's Paste and the keyboard's suggestion insert it, and pasted
from the pasteboard) read for its code. `EmailCodeTests` holds which text
has a code and what the field holds after an edit;
`WarningToastLayoutTests` the toast's frames on a phone, a tablet, a
phone held sideways and at a larger text size.

Invite links: `CloudInviteTests` (in `ServerSignInTests.swift`) holds the
grammar (the two forms, a query ignored, the invalid ones, every link
that isn't an invite), the preview's and the accept's requests, each
refusal with the API's sentence, and a preview with two large pictures.
`CloudScreensTests` holds the screen's order: shown before any sign-in,
Sign in to join then joining with no second tap, Back to the invite, the
mismatch, the 401 and a failure said in the toast with nothing moved, Try
Again, an invalid link asking nothing, each refusal's title over the
API's sentence in the role's colour; and whose server, whose consent
and which invite: two people on one server (the second never gets the
first's session), Try Again after the accept never accepting again, only
the sign-in the tap opened taking the invite, a sign-in that isn't the
consent's going to the servers, and a late answer for a replaced invite
(or a Connecting left behind) doing nothing. `CloudInviteInAppLinkTests`
holds a link a screen opens, and one the app's browser is sent to, going
to the invite and never loading. `HostedCloudEntryTests` opens both
forms through the coordinator in the App Store variant, then one from
inside the app, follows Show My Servers from a
refused invite that is the sheet's first screen to a list that keeps the
sheet's Close, and opens `happy://cloud/servers` signed out (the sign-in)
and signed in (the servers, asked for each time). `CloudInviteTests` holds
that link's grammar too (`testTheServersLink`).

`scripts/cloud-email-mock/server.mjs` plays the accounts service's email
routes (`/v2/auth/email/*`, identity tokens; `/v1/auth/*` answers `410
update_required`) and the API's session, `/token`, `/revoke`, servers
list and the two invite calls over plain HTTP on an assigned loopback port (a fixed code,
`123456`; special addresses for each refusal; a `429` after three codes a
minute or three wrong codes; an invite token's first letters pick a
refusal). `scripts/cloud-email-mock/run-device-test.sh` (on a Mac) starts it
and runs `CloudEmailSignInUITests` on a fresh simulator in the chat harness, whose `-cloudAccounts <origin>` sends the
welcome's sign-ins and the API's calls there, then exports the
screenshots. Its second test opens an invite (`-cloudScreen invite
-cloudName happy://cloud/join#<token>`), signs in by email with the code
copied in another app and pasted with the field's own edit menu, and ends
on Connecting. On a
phone whose UI automation can't be turned on, the harness's own
`-cloudScreen email -cloudName <address> -cloudSend -cloudCode <code>`
fills the address, taps Send code and types the code through the same
screens and requests, for `devicectl` screenshots; `-cloudScreen code
-cloudCode <code>` types one straight into the code step (a wrong one
shows the toast).

`Tests/HappyWireTests/ServerLinkTests.swift`: the server code's grammar,
formatting, and every malformed form. `ScanRouteTests` routes it from any
scan.

- `EdgeMockInteropTests` runs the real code flow, rotation, an edge
  refusal and a WebSocket tunnel against it. Run
  `scripts/run-mock-test.sh edge-sso-mock swift test --filter EdgeMockInteropTests`.
- `scripts/edge-sso-mock/run-ui-test.sh` (on a Mac) runs
  `ServerSignInUITests` in a new simulator that trusts the
  mock's CA. The
  simulator has no camera, so each launch hands the scanner its code with
  `HAPPY_SIMULATED_SCAN` (debug builds only). A code under a path prefix is
  refused before any request, the code opened as a link is refused, a
  method whose token URL is another site is refused before the browser, a
  token for another server is dropped after it, a code
  naming another installation is refused after sign-in, then the right
  code (lowercase escapes), scanned from the first screen, signs in through
  ASWebAuthenticationSession, the name prompt answers the profile gate,
  home loads, a kill and relaunch comes back signed in from the Keychain's
  refresh token (the mock counts a refresh and no new code), expired tokens
  refresh, an ended SSO session shows "Sign in again", signing in again
  connects, the mock's own instance link opens its artifact, another
  installation's or an instance-less link is refused, and scanning the
  code again from Settings shows the server and adds nothing.
- `testDiscoveryAnsweredByTheEdgeOnADevice` runs on a phone with
  `TEST_RUNNER_HAPPY_EDGE_DEVICE=1`: a scanned code for a plain website answering
  `/v0/authentication` is refused with the administrator's fix.
