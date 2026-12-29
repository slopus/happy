# Connect Happy on a phone

On your computer, get Happy Desktop at [happy.engineering](https://happy.engineering/) and choose **Link Mobile App** during setup. If you received an invitation by email, open its link on the phone to review it directly.

On a phone with nothing open, one rule says where to go. Nobody signed in: the first screen. Signed in, with no servers: Open Happy on your computer. Otherwise: Your servers.

The first screen is one of two, chosen by the [mobile onboarding experiment](product-analytics.md#mobile-onboarding-experiment). Both have the same four slides, and **⋯** with **Scan QR code**, **Enter link manually**, **Restore Happy CLI account** and **Get help**.

| Version | Under the slides | Next |
| --- | --- | --- |
| `computer-first` | **Continue** | Open Happy on your computer |
| `login-first` | The ways to sign in | Where the rule says |

**Open Happy on your computer** says where to download Happy and to follow setup until the pairing QR code appears. **Scan QR code** is its primary button. The one under it is **Sign in**, or, signed in, **Continue on mobile**, which sets a server up in a chat on the phone. **Your servers** offers the same two ways to one more: **Create from computer** and **Create from this phone**. Signing in by itself never creates, selects or joins a server. The camera opens only after a tap.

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

1. Try each version with no accounts and then from Add (**⋯** › **First screen (test)** in a development or preview build switches). Swipe through all four slides and check that the buttons stay in place and that no later screen repeats the slides. Dismissing Add should leave the current account unchanged.
2. In each version, check provider and email success, cancellation and retry. An account with no servers should reach Open Happy on your computer without one being made, and an account with servers should reach its list, each in one move with nothing flashing between. Relaunch signed in to each and check the same screen comes straight up. Check **Continue on mobile** and **Create from this phone**.
3. Try each row above through the in-app scanner. Check that a malformed or expired code and a look-alike domain cannot authorize access. Verify existing account recovery, team server and share links retain their routes.
4. Open an email invitation with Happy running and after quitting. Check the invitation appears directly. Try an expired invitation and reject a valid one. Neither should add a server.
5. Check both directions of Cloud pairing. Confirm the right server when several are available. Cancel on the phone, then leave the QR screen on desktop during a separate attempt. Neither action should silently install a session. Check that reusing an approved code fails.
6. On physical devices, try each current HTTPS code through the system camera. This path also needs the site's deployed Apple and Android associations. With no app installed, check the store prompt and verify that the store URL contains no fragment or secret. Install, then rescan the current code from desktop.
