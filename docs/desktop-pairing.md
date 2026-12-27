# Connect Happy on a phone

On your computer, get Happy Desktop at [happy.engineering](https://happy.engineering/) and choose **Link Mobile App** during setup. For the CLI, run `npx happy` in a terminal and choose **Mobile App** when prompted. If you received an invitation by email, open its link on the phone to review it directly.

The [mobile welcome experiment](product-analytics.md#mobile-welcome-experiment) has two versions on first launch and when adding an account. Both recognize the same links and codes.

- **A · Classic** keeps the existing gallery, setup choices and scan action.
- **B · QR first** keeps the gallery and shows one **Scan QR code** button. Point the camera at the code on your computer. Happy uses the code to choose the connection. For setup from scratch, choose **⋯ → Set up a server**. The existing choices, Happy CLI recovery and server settings remain available there. Back returns to the single button.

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

1. Try each version with no accounts and then from Add. Check that the same version appears after relaunch, the camera waits for a tap and cancel returns to the same screen. In B, check that the server setup menu opens A's full setup flow. Dismissing Add should leave the current account unchanged.
2. Try each row above through the in-app scanner. Check that a malformed or expired code and a look-alike domain cannot authorize access. Verify existing account recovery, team server and share links retain their routes.
3. Open an email invitation with Happy running and after quitting. Check the invitation appears directly. Try an expired invitation and reject a valid one. Neither should add a server.
4. Check both directions of Cloud pairing. Confirm the right server when several are available. Cancel on the phone, then leave the QR screen on desktop during a separate attempt. Neither action should silently install a session. Check that reusing an approved code fails.
5. On physical devices, try each current HTTPS code through the system camera. This path also needs the site's deployed Apple and Android associations. With no app installed, check the store prompt and verify that the store URL contains no fragment or secret. Install, then rescan the current code from desktop.
