# Connect Happy on a phone

On your computer, get Happy Desktop at [happy.engineering](https://happy.engineering/) and choose **Link Mobile App** during setup. If you received an invitation by email, open its link on the phone to review it directly.

The [mobile welcome experiment](product-analytics.md#mobile-welcome-experiment) uses a PostHog flag to choose the version for first launch and Add. Without an answer it shows A. Each version shows the original four-slide gallery with the same artwork, text, page dots and swipe behavior. The controls below the gallery and in the menu vary.

| Version | Controls | How to reach the scanner |
| --- | --- | --- |
| A · Classic | Existing setup choices | Choose **Scan QR code** or follow the current setup. |
| B · QR first | Website instructions and one **Scan QR code** button | Tap the button. |
| C · Visible skip | Sign-in providers and **Continue without an account** | Sign in or press the button to reach the QR screen. |
| D · Skip in menu | Sign-in providers and a three-dot menu | Sign in or choose **⋯ → Continue without an account** to reach the QR screen. |
| E · Account required | Sign-in providers with no skip option | Sign in to reach the QR screen. |

C, D and E offer the same sign-in providers to new and returning users. A valid Happy session already satisfies this step. Continuing without an account creates no session. Authentication alone never creates, selects or joins a server. The session stays in memory, so a restart before connecting may require another sign-in.

All three lead to the same QR screen as B. The QR code or invitation identifies the destination. On the QR screen, **⋯ → Set up a server** opens the existing choices, including Happy CLI recovery and server settings. Back returns to the gallery. The camera opens only after a tap.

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

1. Try each version with no accounts and then from Add. Swipe through all four slides and check that the actions stay in place. Check that the same version appears after relaunch, the camera waits for a tap and cancel returns to the same screen. From the single-button screen, check that the server setup menu opens A's full setup flow. Dismissing Add should leave the current account unchanged.
2. In C through E, check provider and email success, cancellation, retry and an existing session. A new sign-in should reach the QR screen without opening or creating a server. In C and D, skip and go back. In E, try an Agent or CLI link before sign-in. Check that pairing needs authentication first and still needs its normal approval afterward.
3. Try each row above through the in-app scanner. Check that a malformed or expired code and a look-alike domain cannot authorize access. Verify existing account recovery, team server and share links retain their routes.
4. Open an email invitation with Happy running and after quitting. Check the invitation appears directly. Try an expired invitation and reject a valid one. Neither should add a server.
5. Check both directions of Cloud pairing. Confirm the right server when several are available. Cancel on the phone, then leave the QR screen on desktop during a separate attempt. Neither action should silently install a session. Check that reusing an approved code fails.
6. On physical devices, try each current HTTPS code through the system camera. This path also needs the site's deployed Apple and Android associations. With no app installed, check the store prompt and verify that the store URL contains no fragment or secret. Install, then rescan the current code from desktop.
