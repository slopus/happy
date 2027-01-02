# Direct computers

The camera and deep-link entry point classify `happy://direct?` before the
existing terminal/device-link parser. `DirectPairingLink` validates the
canonical base64url JSON, version, token, port, display name and expiry.
Malformed direct codes never fall back to relay approval.

`DirectPairingService` implements the mobile connector contract in Happy
Agent's API.md: X25519 commit/reveal, four locally derived emoji, confirmation
on both screens, and constant-time daemon MAC validation. The QR name is
labelled unverified. No credentials are stored until the final proof checks.
The authenticated node name and avatar are fetched before the paired account
is activated when reachable; otherwise its initial name is “Happy Agent”.

After Emoji match the person is asked nothing more. The screen says it is
waiting for the computer (a current one asks nothing there; an older one's
own confirmation is waited for), and stays until the computer's home takes
its place: no success step, no Done. A pairing made just now also asks the
computer whether its setup is over (`SetupWait`, `GET /v0/onboarding`, read
for `completed` alone, three seconds at most before it opens). Only an
explicit `completed: false` holds the phone, on onboarding's notice over
home, Continue setup on your computer; it is asked again every few seconds
while that or home is on screen and the app is in front, and home opens by
itself on `true`. `true`, no such route, no flag and a refusal all clear the
mark for good, as does Open anyway; no answer leaves it as it was, and after
two in a row the wait gives way to home, whose header says what the link is
doing, until the computer answers again. The mark is the
connection's own (`AgentConnection.setup`), kept through a restart, set by
a fresh pairing only, and it ends with a revoked pairing. The phone never
completes onboarding there.

`AgentHTTPTransport` (still also named `TailcatHTTPTransport`) keeps several
Tailcat clients for each instance (`TailcatClients`), picked by each
request's `RequestCategory`: one for
`.realtime` (the event stream), one for `.query` (ordinary API calls, the
default) and up to eight for `.file` (pictures and avatars, attachments,
messages with images, tool-call media, artifact files, and the in-app
browser's streams). Each is made on first use with a node key of its own,
fresh on every connect: the computer and the DERP relay tell clients apart by
node key, and a relay keeps one connection per key. A file request goes to
the file client with the fewest requests in flight, and another is made only
while every one is busy. A query has 35 seconds, a file 15 minutes. A
failure resets only the client it happened on, so a broken file client never
drops the event stream; the event stream's silence watchdog resets only
`.realtime`. Every client's tunnel reports to the same `ConnectionMetrics`.
Over HTTPS (a computer with a public URL) there are no clients; each flow is
its own TLS connection, still tagged with its category, so a reset closes
only that category's, and the deadlines are the same. `AgentEndpointTransport`
passes the category on to whichever transport it has picked.
Each request opens a fresh TCP stream, mapping the logical `server.tailcat`
authority to `openTCP(port:)`. Responses support content length, chunking
and EOF, with bounded bodies, metadata and request deadlines. Cancellation
closes the request stream; instance teardown closes every client.

Direct credentials use the existing `AccountKeychainBackend` under their own
`happy-ios:direct-device` service. They contain the secret Tailcat address,
port, device ID and device token. They are readable after the phone's first
unlock and never leave it (`AfterFirstUnlockThisDeviceOnly`), so Siri can
reach the computer while the phone is locked; a pairing stored before that is
rewritten once at launch. `direct-accounts.json` contains only cached
identity, avatar, selection and revocation state. Keychain enumeration recovers
entries after metadata corruption; Keychain access errors preserve them.
The legacy registry and RN-compatible shared item keep their current format.

A launch into the foreground connects the open pairing before anything
else (`StartupLink`, from `application(_:didFinishLaunchingWithOptions:)`):
it reads `direct-accounts.json`'s open account and its Keychain item off the
main thread and connects its main Tailcat client, beside the scene, the
account's restore and home. That account's engine takes the transport
(`AgentConnections.syncEngine(for:)`), so there is one transport and one main
client. Until then it is let go when another account opens (a Happy
account included), the pairing is removed, revoked or signed out, or the app
leaves the foreground; an engine that asked before it was read makes its own.

`DirectAccounts` connects each stored instance independently on launch and
foreground. It checks health and refreshes `config.node` then and every ten
minutes after (in the last minute of the ten, with traffic already moving:
`RadioWake`), using `GET /v0/node/avatar` with `If-None-Match` even when
ThumbHash is unchanged. Each check has a transport of its own, closed after
it, so its Tailcat clients don't sit on the radio between checks; an open
account's own event stream says whether its computer is there.
Transient failures reconnect with 1–30 second backoff. Background cancels and
awaits the loops; 401/403 marks the device revoked and prevents retries across
relaunch. An engine kept through a suspension is resumed before its stream
asks for anything (`AgentTransport.resumed`): each Tailcat client is woken
(`TailcatClient.wake`), which checks rather than assumes anything broke. The
relay is pinged and replaced only if it doesn't answer within two seconds,
every direct path is probed and one that stopped answering dropped, a dead
socket rebound, and a session past WireGuard's 180 seconds rekeyed at once
instead of at the next 30-second idle mark. The clients wake together, and
the engine waits for them five seconds at most: a client whose relay iOS
reclaimed wakes only once a new relay connection is up. Every pairing's
identity check starts at once on coming back, the open account's first, and
the open engine is resumed before any other is paused. Disconnecting takes the agent off the list and out of the open
slot at once (`AgentConnections.forget`): its identity loop and engine can
no longer publish or save anything of it, so nothing waits for them.
`finishRemoval` then erases the credentials and cached identity, gives the
engine up to 10 s to close its database (one stuck on the network doesn't
hold the rest back), and deletes the folder off the main thread.

Device tokens cannot access connector management routes. Disconnect therefore
forgets this phone's credentials locally; desktop device management handles
server-side revocation. There is no invented phone revocation endpoint.

The combined home switcher lists both account kinds. A single account keeps
the app logo; multiple accounts show the current avatar. Selecting a direct
computer stops the legacy active session. Its `DirectSyncEngine` owns the
account's desktop snapshot, events, conversation checkpoints and durable
message outbox. Direct accounts never create a LocalStore, HappyAPI,
socket.io connection or relay SyncEngine.

The direct composer accepts videos and documents up to 500 MiB per file and
pictures up to 50 MiB. Picker copies become queue-owned files under the
account's Application Support directory before the draft clears. They go as
the conversation's attachments, read from the queued copy one 8 MiB chunk at
a time. A computer without attachments gets supported images up to 5 MiB
(29 MiB total) with `/send` as image blocks; larger images and other files,
up to 50 MiB, use the existing authenticated workspace file PUT over Tailcat. The
agent response supplies the execution workspace ID, which is persisted
before the first upload. Stable message paths, create-only writes and
SHA-256 matching make a lost acknowledgement safe to retry. Per-file upload
progress is saved before the message is sent with relative file paths.
The API prepends the required top-level caption to the optional rich blocks;
image blocks use `mimeType`, and image-only sends supply a short caption.

A send the computer refuses (a 4xx) shows "Not sent. Tap to retry." and holds
the conversation's later sends in the outbox behind it. Its retry goes with
the mode the composer shows now, not the refused one (`Conversation.retry`,
`SyncEngine.retryMessage(_:mode:)`): a refusal is usually about the mode, a
provider switched off or a model gone, and the same mode again was refused
at once, so the tap seemed to do nothing and the later sends waited for good.

An upload can take up to 15 minutes and writes its request body in cancellable
chunks. Acknowledging the outbox row retains local copies: an older cached
conversation may still need them after a crash. Only a successful serialized
conversation checkpoint containing the daemon's echoed message removes its
copies. A newer conversation instance owns that resource's cache; SQLite
checks ownership in the same actor operation as the write, so a late flush
from an older screen cannot restore deleted attachment references. Skipping
an older screen's cache write still requires its send to reach the durable
account outbox before the composer clears. Forgetting the account removes
its entire offline directory.

Tests pin the API's independent cryptographic vectors and emoji table hash,
wire routing, HTTP framing, handshake outcomes, identity/ETag updates,
Keychain isolation/removal, mixed selection/restoration, revocation and measured
UIKit layouts. Native interoperability and release evidence are recorded in
the release report rather than inferred from these unit tests.