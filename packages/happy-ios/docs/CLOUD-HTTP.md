# Happy Cloud API connections

Each `AgentHTTPTransport` for a validated Happy Cloud team origin owns a lazy,
ephemeral `URLSession`. The system negotiates HTTP/2 and can discover HTTP/3
through DNS or Alt-Svc. HTTP/1.1 remains available. A pool does not promise a
particular protocol or that two concurrent cold starts use one connection.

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

The foreground race can open its challenger inside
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
