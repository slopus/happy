# Happy Cloud API connections

Each `AgentHTTPTransport` for a validated Happy Cloud team origin owns a lazy,
ephemeral `URLSession`. For HTTPS on port 443, the app sets
`assumesHTTP3Capable` on requests to validated Cloud team hosts and the
account API, including token refresh. Apple can race QUIC on the first
connection before it learns about HTTP/3 from DNS or Alt-Svc. HTTP/2 and
HTTP/1.1 remain available when UDP is blocked. The hint leaves TLS early
data disabled in the pool. Other servers keep normal protocol discovery.

| Request | Transport |
| --- | --- |
| Cloud query GETs under `/v0/`, including desktop bootstrap | Account pool |
| Cloud query POST to `/v0/agents/:id/send` with a body | Account pool |
| Cloud `GET /v0/events/stream` through `stream` | Account pool, incremental delivery |
| File transfers, progress callbacks, inline images, other mutations | Existing raw transport |
| Browser, proxy, CONNECT, upgraded streams, non-Cloud origins and Tailcat | Existing raw transport |

`AgentClient` gives a message its stable ID before sending. The pool starts
one task per attempt, never follows redirects and never retries a failed
write on a different transport. HTTP has no exactly-once delivery guarantee.
`SignedInTransport` still owns explicit refresh and replay after a refusal,
and the outbox owns retries after a lost acknowledgement. Keep other mutations
on their existing paths until their retry contracts have been checked.

The session has no credential store, URL cache or cookies. It uses system TLS
trust. Only the account's explicit bearer and approved API headers accompany a
request. The regular and event responses preserve status, lowercased headers
and decoded body bytes, including error bodies needed by sign-in. URLSession
handles compression and transfer framing. The response header budget is 32 KiB
measured after Foundation parses the fields. History bodies have no fixed cap.
Large uploads and progress continue to use the existing limits and deadlines.

The 35-second deadline covers a whole query or the initial event response
head. The event reader receives each data callback as it arrives and keeps its
own heartbeat watchdog. Cancelling one reader cancels its task. A category
reset retires the session for new work and cancels only the affected tasks.
Other active requests finish in the old session. Resume leaves live requests
alone. Closing the transport cancels every generation and prevents new work.

The missed-heartbeat check opens its challenger inside
`CloudHTTPPool.$freshConnection.withValue(true)`. Only a stream honors this
flag. It installs a new session for the probe and subsequent requests so a
stalled multiplexed connection cannot hold both readers. The previous session
finishes outstanding tasks, including the original event reader, until the
race cancels the loser. Ordinary stream opens continue to reuse the pool.

## Timing

Wrap the call in `HTTPTransportTiming.$observe.withValue` and filter on
`route` (`bootstrap`, `send`, `stream`, `other`). Task-local values propagate
to child tasks. A callback can run on a delegate queue, so keep the handler
short, thread-safe and independent of the lifetime of the transport.

A stream reports elapsed time through receipt of headers right away. Its final
report follows termination. Queries report once at completion. Where available,
Apple's final transaction metrics supply the negotiated protocol, connection
reuse, TLS handshake time and time from task start to first response byte.
Missing fields remain nil. A reused connection normally has no new TLS interval.
Never include request targets, headers, credentials or response content in the
observations. Existing account byte counters use the common HTTP framing estimate
and decoded body lengths. Connection opens come from transaction metrics, as
URLSession does not report when an idle pooled socket closes.

## Reconnect behavior

A signed-in Happy Cloud engine can resume the journal for the account it
already verified. All API pods share that journal. A new `streamId` and an
absent `daemonId` are expected. The app sends the last committed cursor and
checks for an explicit resume, no gap, and an exact cursor match. A gap,
a refused or inconsistent resume, or a different journal requires another
home read and owner verification. Other servers still require the same daemon.

Cloud sends heartbeat comments every 15 seconds. They keep the 30-second
resume window current without advancing the cursor. After 20 seconds without
bytes, a live foreground engine races one new stream. If the probe stalls,
the original reader can still hear late heartbeats. Its 32-second silence
watchdog ends a genuinely silent connection. A foreground return has its own
five-second race. The initial Cloud opening deadline is 20 seconds through
the first event, including sign-in and connection setup.

## On-device diagnosis

In Console, include info messages and filter on subsystem `app.happy` and
category `CloudRecovery`. No additional analytics events are sent. Protocol
names come from a closed list. Unknown measurements use `unknown` or `-1`.

- `credential` times retrieving the bearer for the stream, including waiting
  on a refresh when needed. A refusal may trigger another HTTP attempt.
- `route` records transport timings for stream, bootstrap and send. A stream's
  `final=false` sample measures receipt of headers. Prefer `final=true` for
  TLS, connection reuse and the negotiated protocol. Do not count both as opens.
- `fresh`, `resumed`, `gap` and `repair` time an opening through the engine's
  handling of the greeting. `held` means the original reader proved liveness
  on foreground return. `openingFailed` covers attempts ending before then.
- `ready` measures the first usable home in a run. `recovered` spans subsequent
  interruptions including reconnect backoff. Both require live, loaded,
  no pending home sync and permission to send. A silent-reader handoff which
  keeps the app usable does not produce an interruption sample.

These stages overlap. The greeting precedes delivery of replayed events.
Usable home does not imply every chat has rendered or all replay has arrived.
Compare distributions with the backend `hc_reconnect_stage_seconds` histogram
for the same interval. The samples carry no identifiers to join individual
requests. A client/server timing difference alone cannot isolate an edge delay.

## Verification

`CloudHTTPPoolTests` uses an in-memory `URLProtocol` with no network access.
It covers route selection, actual bootstrap and send calls, response failures,
stream lifetimes, deadlines and cancellation. For protocol validation on a
simulator, `try AgentHTTPTransport(cloudOrigin:)` accepts a canonical HTTPS
fixture origin. Its certificate must be trusted by the simulator. Check a
second query and a send while the stream is open, including their protocol and
reuse fields. Test a flushed compressed hello before EOF and a redirect to a
second listener that must receive no request. A fake protocol cannot establish
wire-level reuse or QUIC support.
