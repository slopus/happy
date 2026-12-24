# Pair a phone with Happy Desktop

Choose Local or Happy Cloud on desktop. Either choice shows one QR with a secondary way to continue on the computer alone. Scan with the phone camera or Happy's scanner. After installing from the store, scan the code on the desktop again. If it expired, use the current code.

## Scanner compatibility on iOS and Android

| Code | Expected route |
| --- | --- |
| Legacy account or terminal code | Keep the existing account recovery or terminal authorization flow, including its sign-in requirements. |
| `happy://direct?<bundle>` or `https://link.happy.page/#1/direct?<bundle>` | Use the same direct pairing and emoji check. No Cloud account is required. |
| `https://link.happy.page/#1/signin?<requestId>.<qrSecret>` | Sign in on the phone if needed, then show the computer, account and server for approval. Only approval authorizes a new desktop session on that server. |

The fragment stays out of requests to `link.happy.page`. The phone sends the Cloud proof in a POST body to the selected Happy Cloud server. Never send full links to logs, crash reports, analytics or a store. The desktop keeps a separate redemption secret out of the QR.

## Before rollout

Use a scratch Cloud server and a test account. Run these checks on both platforms with the candidate native desktop build.

1. Try each row above through the in-app scanner. Check that malformed proofs, expired codes and a look-alike domain cannot start a sign-in. Verify existing relay, team server and share links retain their routes.
2. Try both HTTPS codes through the system camera with Happy open and after quitting. On Local, confirm the matching emoji and finish setup. Verify that skipping phone setup works on both desktop paths.
3. Scan a Cloud code while signed out. Sign in on the phone, join or select the intended server and verify the desktop stays signed out until approval. Check that the account and server shown at approval match the ones on desktop. Repeat with a signed-in phone that has more than one server.
4. Cancel on the phone. Leave the QR screen on desktop during a separate attempt. Neither action should silently install a session. Verify that using the same approved code twice fails and that signing out on desktop leaves the phone connected.
5. With no app installed, verify that the camera opens the right store prompt. Check that the store URL contains no fragment or secret. Install, then rescan from desktop. Use physical devices for this step so the installed app's domain association is exercised.
