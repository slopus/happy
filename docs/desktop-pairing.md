# Connect Happy on a phone

On first launch or when adding an account, tap **Scan QR code** and point the camera at the code on your computer. If you received an invitation by email, open its link on the phone instead. Happy reads the code or link to decide which connection to open. You don't need to pick a server type first.

For setup from scratch, choose **⋯ → Set up a server**. This opens the existing Self Hosted and Happy Cloud choices, with Happy CLI recovery and server settings in that screen's menu. Back returns to the gallery with its single **Scan QR code** button.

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

1. Start with no accounts, then repeat from Add. Check that the camera waits for a tap, cancel returns to the same screen, and the server setup menu opens the full setup flow. Dismissing Add should leave the current account unchanged.
2. Try each row above through the in-app scanner. Check that a malformed or expired code and a look-alike domain cannot authorize access. Verify existing account recovery, team server and share links retain their routes.
3. Open an email invitation with Happy running and after quitting. Check the invitation appears directly. Try an expired invitation and reject a valid one. Neither should add a server.
4. Check both directions of Cloud pairing. Confirm the right server when several are available. Cancel on the phone, then leave the QR screen on desktop during a separate attempt. Neither action should silently install a session. Check that reusing an approved code fails.
5. On physical devices, try each current HTTPS code through the system camera. This path also needs the site's deployed Apple and Android associations. With no app installed, check the store prompt and verify that the store URL contains no fragment or secret. Install, then rescan the current code from desktop.
