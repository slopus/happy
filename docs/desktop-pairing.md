# Connect Happy on a phone

On your computer, get Happy Desktop at [happy.engineering](https://happy.engineering/) and choose **Link Mobile App** during setup. If you received an invitation by email, open its link on the phone to review it directly.

iOS has two first screens, compared by the [mobile onboarding experiment](product-analytics.md#mobile-onboarding-experiment), and one place to go after either. See [Server sign-in](../packages/happy-ios/docs/SERVER-SIGN-IN.md). The versions below are Android's, until it has the same.

The [mobile welcome experiment](product-analytics.md#mobile-welcome-experiment) uses a PostHog flag to choose the version for first launch and Add. Without an answer it shows `toggle`. The slides are the original four, shown once.

| Version | First screen | After **Continue** |
| --- | --- | --- |
| `toggle` | Slides with the original Self Hosted / Cloud toggle | The way chosen |
| `computer-first` | Slides, **Continue** and **Scan QR code** | Open Happy on your computer |
| `account-first-then-computer` | The same | Sign-in, then Open Happy on your computer |
| `login-first` | Slides, the ways to sign in, then **Scan QR code** | No **Continue**: signing in opens Open Happy on your computer |

In `computer-first` and `account-first-then-computer`, **Continue** is the primary button, an "or" between it and **Scan QR code**. The buttons keep the same place on each first screen and the computer screen. **Scan QR code** is secondary, for people who already have a code, and goes wherever the code leads.

**Open Happy on your computer** says where to download Happy and to follow setup until a QR code appears. **Scan QR code** is its primary button. **Can’t access a computer?** is a quiet text button under it that sets Happy up on the phone: sign-in if needed, then the onboarding that creates a server. This is the only route by which an account with no servers sets one up on the phone.

The sign-in in `account-first-then-computer` is optional. **Continue without an account** is a quiet text button that opens the computer screen and creates no session. After sign-in, an account with servers opens **Your servers**. An account with none opens the computer screen. If its servers can't be read, **Your servers** opens with a retry. A valid saved session skips the sign-in. Signing in by itself never creates, selects or joins a server.

In `login-first`, signing in leads where the account step does, and leaves the slides over **Continue** and **Scan QR code** under it. There is no **Continue without an account**: **Scan QR code** and the menu are the ways past it.

Under the slides' **⋯**, **Set up a server** opens the toggle, including Happy CLI recovery and server settings. The camera opens only after a tap.

## Scanner compatibility on iOS and Android

| Code | Expected route |
| --- | --- |
| `happy://direct?<bundle>` or `https://link.happy.page/#1/direct?<bundle>` | Pair with Happy Agent and check the emoji. No Cloud account is required. |
| `happy://terminal?<key>` | Confirm the Happy CLI terminal. On a new phone, Happy creates the account for that terminal. |
| `https://link.happy.page/#1/phone?<code>` | Sign this phone in to the Cloud account and server offered by the signed-in computer. Check the emoji before approving. |
| `https://link.happy.page/#1/sign-in?<key>` | Sign the computer in from the phone. Check the computer, emoji and intended Cloud server before approving. |
| `https://join.happy.engineering/#<token>`, `https://<server>.happybases.com/join#<token>`, `https://happybases.com/join#<token>` or `happy://cloud/join#<token>` | Show the invitation. Sign in as needed to join the server. |
| Retired `#1/signin?…` | Reject the old request. It cannot start either sign-in flow. |

The URL fragment stays out of requests to the link page. Never send full links to logs, crash reports, analytics or a store. A self-hosted team server's sign-in code is camera-only. Keep its origin and installation checks in place.

## Before rollout

Use a scratch Cloud server and a test account. Run these checks on both platforms with the candidate native desktop build.

1. Try each version with no accounts and then from Add. Swipe through all four slides and check that the actions stay in place. Check that no later screen repeats them after **Continue**, that the same version appears after relaunch and that the camera waits for a tap. From `computer-first`, check that **Set up a server** opens the full setup flow. Dismissing Add should leave the current account unchanged.
2. In `account-first-then-computer` and `login-first`, check provider and email success, cancellation, retry and an existing session. A new account should reach the computer screen without creating a server, and an account with servers should reach its list. In the first, continue without an account and go back. In every version, check that **Can’t access a computer?** sets up a server on the phone, signed in or not.
3. Try each row above through the in-app scanner. Check that a malformed or expired code and a look-alike domain cannot authorize access. Verify existing account recovery, team server and share links retain their routes.
4. Open an email invitation with Happy running and after quitting. Check the invitation appears directly. Try an expired invitation and reject a valid one. Neither should add a server.
5. Check both directions of Cloud pairing. Confirm the right server when several are available. Cancel on the phone, then leave the QR screen on desktop during a separate attempt. Neither action should silently install a session. Check that reusing an approved code fails.
6. On physical devices, try each current HTTPS code through the system camera. This path also needs the site's deployed Apple and Android associations. With no app installed, check the store prompt and verify that the store URL contains no fragment or secret. Install, then rescan the current code from desktop.
