package com.slopus.happy.browser

import android.os.SystemClock
import android.util.Base64
import android.util.Log
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.artifacts.ArtifactSource
import com.slopus.happy.connection.AgentConnectionException
import com.slopus.happy.connection.TransportSocket
import com.slopus.happy.connection.mayPass
import com.slopus.happy.links.ComputerRefusal
import com.slopus.happy.links.ComputerRefusedException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.launch
import kotlinx.coroutines.runInterruptible
import java.net.InetAddress
import java.net.ServerSocket
import java.net.URI
import java.security.SecureRandom
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger

/**
 * The in-app browser's proxy (iOS's `BrowserProxy`, docs/browser-proxy.md):
 * one authenticated listener on 127.0.0.1 that every in-app web page and
 * picture fetch goes through, so they use the computer's network and never
 * the phone's, except past the loopback of a network that carries only its
 * loopback ([BrowserDestinations]).
 *
 * Android's WebView takes one proxy for the whole app (`ProxyController`),
 * where WebKit takes one per page, so one listener serves every open
 * [Page], and a request reaches its page by its credentials. Where WebView
 * has profiles (`MULTI_PROFILE`), each page's WebView is in a profile of its
 * own, whose network context answers the 407 with that page's credentials
 * only, so pages are as separate as iOS's. Without profiles, WebViews share
 * one credential and a request reaches its page by its target: an artifact
 * page's synthetic origin is unique to that page, and anything else goes
 * through the newest page's workspace. A client that is not a WebView (the
 * picture fetcher's OkHttp) always authenticates as its own page.
 *
 * Chromium asks a proxy for plain `http` in absolute form (`GET http://host/p`)
 * and tunnels everything else with CONNECT; both are handled. Every local
 * connection serves one request and closes, so each is classified and
 * authorized on its own. The device token is added only here, only on the
 * workspace CONNECT or an artifact's own route, never in what a page sees.
 */
class BrowserProxy(parent: CoroutineScope) {
    /** What a page may reach, besides the web through its [BrowserNetwork]. */
    sealed interface Scope {
        val client: AgentClient

        /** A bundled HTML page on its own synthetic origin. */
        sealed interface Bundle : Scope { val authority: BrowserPolicy.Authority }

        /**
         * Like a sourceless HTML artifact, with a viewer's own live or preview API. A WebView
         * provider without MULTI_PROFILE (independent of Android OS version) cannot open one.
         * The shared fallback uses one proxy credential and the newest page's network, which
         * cannot guarantee separate viewer sessions. Document-start scripts are optional.
         */
        class Space(
            override val client: AgentClient,
            override val authority: BrowserPolicy.Authority,
            val page: com.slopus.happy.spaces.SpacePage,
        ) : Bundle

        /**
         * A bundled artifact on its synthetic origin: its files, its API, and the web through its source's network if it has one.
         * A vault's artifact entry gives [vault], its entry route: its files come from there, and it has no API.
         */
        class Artifact(
            override val client: AgentClient,
            val source: ArtifactSource,
            val version: Int,
            override val authority: BrowserPolicy.Authority,
            val vault: String? = null,
            val network: (suspend () -> BrowserNetwork)?,
        ) : Bundle

        /**
         * A web page of widget [id], [html] as it is drawn ([WidgetBridge]): its origin answers that page, the
         * widget's page API and nothing else, and nothing past its origin is reached at all.
         */
        class Widget(override val client: AgentClient, override val authority: BrowserPolicy.Authority, val id: String, val html: ByteArray) : Bundle

        /**
         * A live artifact at its URL ([authority] is the page's own origin, http or https): everything it asks for,
         * there or anywhere, goes through the artifact's own proxy ([BrowserNetwork.artifact]), whose daemon decides
         * what it may reach. Its `/api/…` is the site's own; nothing bridges it to the daemon.
         */
        class Live(override val client: AgentClient, val id: String, val authority: BrowserPolicy.Authority) : Scope {
            val network = BrowserNetwork.artifact(id)
        }

        /**
         * A web page: the web through [network], and no daemon or artifact API. A [computer] link's page goes through
         * whichever agent is on the computer now, so a network that stopped answering is asked for again, as one is when
         * its agent [moved].
         */
        class Web(override val client: AgentClient, val computer: Boolean = false, val moved: Flow<*>? = null, val network: suspend () -> BrowserNetwork) : Scope
    }

    /**
     * One open page. [webView] pages are WebViews, which need the app-wide
     * proxy override; an [isolated] page answers the proxy with its own
     * [username] and [password] (a fetcher, or a WebView in a profile of its
     * own) and reaches only what its scope allows. The others share
     * [webUsername] and are told apart by their targets.
     */
    inner class Page internal constructor(val scope: Scope, internal val webView: Boolean, internal val isolated: Boolean) {
        val username = token()
        val password = token()
        internal val authorization = basic(username, password)
        /** Why tunnels to each host were refused, for the screen to say. */
        val refusals = BrowserRefusals()
        private var resolved: Deferred<BrowserNetwork>? = null
        private val following = (scope as? Scope.Web)?.moved?.let { moved -> scopeJob.launch { moved.collect { synchronized(this@Page) { resolved = null } } } }

        /** Keep-alive connections for this page's artifact API, closed with the page. */
        internal val pool = BrowserConnectionPool(
            { scope.client.socket() },
            // Counts while the phone sleeps, as `nanoTime` doesn't: a connection from before is not fresh after it.
            now = SystemClock::elapsedRealtime,
        )

        /** The network the page reaches the web through, asked once; asked again after a failure. */
        internal suspend fun network(): BrowserNetwork {
            val running = synchronized(this) {
                resolved?.takeUnless { it.isCompleted && it.getCompletionExceptionOrNull() != null } ?: scopeJob.async {
                    when (scope) {
                        // A Space has no source agent. Resolve it like a sourceless HTML artifact.
                        is Scope.Space -> scope.client.browserNetwork()
                        is Scope.Artifact -> scope.network?.invoke() ?: throw BrowserException(BrowserException.Kind.Unavailable)
                        is Scope.Live -> scope.network
                        is Scope.Widget -> throw BrowserException(BrowserException.Kind.Forbidden)
                        is Scope.Web -> scope.network()
                    }
                }.also { resolved = it }
            }
            return try {
                running.await()
            } catch (e: CancellationException) {
                throw e
            } catch (e: BrowserException) {
                throw e
            } catch (e: ComputerRefusedException) {
                throw e
            } catch (_: Exception) {
                throw BrowserException(BrowserException.Kind.Unavailable)
            }
        }

        /** [network] again, in place of [stale]. */
        private suspend fun renewed(stale: BrowserNetwork): BrowserNetwork {
            synchronized(this) { if (resolved?.let { it.isCompleted && it.getCompletionExceptionOrNull() == null && it.getCompleted() === stale } == true) resolved = null }
            return network()
        }

        /** A tunnel to [authority] through [network]; a computer link's through the network it is on now, where that one is gone. */
        private suspend fun tunnel(network: BrowserNetwork, authority: BrowserPolicy.Authority): TransportSocket = try {
            BrowserTunnel.open(scope.client, network, authority)
        } catch (e: BrowserException) {
            if ((scope as? Scope.Web)?.computer != true || !e.networkGone) throw e
            try {
                BrowserTunnel.open(scope.client, renewed(network), authority)
            } catch (e: BrowserException) {
                // It follows no agent's compute: only trying again finds another way to it.
                throw if (e.networkGone) ComputerRefusedException(ComputerRefusal.Changed) else e
            }
        }

        private val BrowserException.networkGone: Boolean
            get() = kind == BrowserException.Kind.ComputeGone || kind == BrowserException.Kind.Upstream && status in setOf(403, 404, 409)

        /**
         * The network refused a destination past its loopback
         * (`403 destination_not_allowed`) though its lookup didn't say so:
         * from now on the phone dials everything past it.
         */
        @Volatile private var refusedOutside = false

        /** A stream to [authority]: through [network]'s tunnel, or from the phone where it carries only its loopback. */
        internal suspend fun dial(network: BrowserNetwork, authority: BrowserPolicy.Authority): TransportSocket {
            val destinations = if (refusedOutside) BrowserDestinations.Loopback else network.destinations
            if (!destinations.tunnels(authority)) return BrowserDirect.open(authority)
            return try {
                tunnel(network, authority)
            } catch (e: BrowserException) {
                // A loopback port it refuses (a reserved one) is never dialed from the phone.
                if (e.kind != BrowserException.Kind.OutsideNetwork || BrowserDestinations.isLoopback(authority)) throw e
                refusedOutside = true
                BrowserDirect.open(authority)
            }
        }

        fun close() {
            following?.cancel()
            remove(this)
            pool.stop()
        }
    }

    private val scopeJob = CoroutineScope(parent.coroutineContext + SupervisorJob(parent.coroutineContext[Job]) + Dispatchers.IO)
    private val pages = CopyOnWriteArrayList<Page>()
    @Volatile private var server: ServerSocket? = null
    private var accepting: Job? = null
    private val jobs = AtomicInteger(0)

    /** What every WebView answers the proxy's challenge with. */
    val webUsername = token()
    val webPassword = token()
    private val webAuthorization = basic(webUsername, webPassword)

    /**
     * Opens [scope] for a page, starting the listener if needed: a WebView
     * that shares the web credentials, one [isolated] in its own profile, or
     * ([webView] false) a fetcher, which always has its own.
     */
    @Synchronized
    fun open(scope: Scope, webView: Boolean = true, isolated: Boolean = !webView): Page {
        require(scope !is Scope.Space && scope !is Scope.Widget || isolated)
        val page = Page(scope, webView, isolated)
        if (server == null) start()
        pages += page
        return page
    }

    /** The listener's port, once a page is open. */
    val port: Int get() = server?.localPort ?: throw BrowserException(BrowserException.Kind.Unavailable)

    /** Whether any WebView page is open, which is when WebView's proxy override is wanted. */
    val hasWebPages: Boolean get() = pages.any { it.webView }

    @Synchronized
    private fun remove(page: Page) {
        pages -= page
        if (pages.isEmpty()) stop()
    }

    private fun start() {
        // IPv4 by name: Android's getLoopbackAddress() is ::1, and WebView's proxy rule is 127.0.0.1.
        val socket = ServerSocket(0, 50, LOOPBACK)
        server = socket
        accepting = scopeJob.launch {
            var listener = socket
            var failures = 0
            while (isActive) {
                val connection = try {
                    runInterruptible { listener.accept() }
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    // Closed by [stop], or failed under open pages, which would find nobody listening from then on.
                    if (server !== listener) break
                    if (++failures > 1 || listener.isClosed) listener = listenAgain(listener) ?: break
                    // Out of descriptors, say: a moment, never a spin.
                    if (failures > 1) delay(ACCEPT_RETRY_MILLIS)
                    continue
                }
                failures = 0
                if (jobs.get() >= MAX_CONNECTIONS) {
                    runCatching { connection.close() }
                    continue
                }
                jobs.incrementAndGet()
                launch {
                    val local = PageConnection(LocalSocket(connection), this)
                    try {
                        serve(local)
                    } catch (_: Exception) {
                        // A cancelled tab or connection ends only its own stream.
                    } finally {
                        local.close()
                        jobs.decrementAndGet()
                    }
                }
            }
        }
    }

    /**
     * A new listener for [failed], on its port, which WebView's override and
     * the fetchers name, or any other while that is taken; [failed] itself
     * when neither can be had yet, and null once the last page has gone.
     */
    @Synchronized
    private fun listenAgain(failed: ServerSocket): ServerSocket? {
        if (server !== failed) return null
        val port = failed.localPort
        runCatching { failed.close() }
        val next = runCatching { ServerSocket(port, 50, LOOPBACK) }.recoverCatching { ServerSocket(0, 50, LOOPBACK) }.getOrNull() ?: return failed
        Log.w(TAG, "Browser proxy listens again")
        server = next
        return next
    }

    /** Takes the listener away as the system might, for tests. */
    internal fun dropListener() {
        server?.close()
    }

    private fun stop() {
        runCatching { server?.close() }
        server = null
        accepting?.cancel()
        accepting = null
    }

    /** Closes the listener and every connection; for the app's end. */
    fun shutdown() {
        pages.forEach { it.pool.stop() }
        pages.clear()
        stop()
        scopeJob.cancel()
    }

    private fun authenticate(head: HttpHead): Page? {
        val given = head.value("Proxy-Authorization") ?: return null
        pages.firstOrNull { it.isolated && it.authorization == given }?.let { return it }
        // A shared WebView's own page is found by its target; this is just any open one.
        return if (given == webAuthorization) pages.lastOrNull { it.webView && !it.isolated } else null
    }

    /** The page that owns [authority]: an artifact or live page's own origin, else [fallback]. */
    private fun owner(authority: BrowserPolicy.Authority, fallback: Page): Page {
        if (fallback.isolated) return fallback
        return pages.lastOrNull { page ->
            !page.isolated &&
            when (val scope = page.scope) {
                is Scope.Bundle -> scope.authority == authority
                is Scope.Live -> scope.authority == authority
                is Scope.Web -> false
            }
        } ?: fallback
    }

    private suspend fun serve(local: PageConnection) {
        var started = false
        var refused: Pair<Page, BrowserPolicy.Authority>? = null
        // Plain http's tunnel, kept while the page's connection asks the same host again.
        var kept: Pair<BrowserPolicy.Authority, TransportSocket>? = null
        try {
            var (head, rest) = BrowserRelay.head(local)
            val page = authenticate(head)
            if (page == null) {
                local.write(PROXY_AUTH_REQUIRED)
                return
            }
            while (true) {
                val parts = head.line.split(' ')
                if (parts.size != 3 || parts[2] != "HTTP/1.1" || !parts[0].all { it in 'A'..'Z' }) throw BrowserException(BrowserException.Kind.Malformed)
                if (parts[0] == "CONNECT") {
                    val authority = BrowserPolicy.Authority.parse(parts[1]) ?: throw BrowserException(BrowserException.Kind.Forbidden)
                    val owner = owner(authority, page)
                    refused = owner to authority
                    when (val scope = owner.scope) {
                        is Scope.Bundle if scope.authority == authority -> {
                            local.write(ESTABLISHED)
                            // CONNECT cannot already carry an HTTP request.
                            if (rest.isNotEmpty()) throw BrowserException(BrowserException.Kind.Malformed)
                            val (inner, body) = BrowserRelay.head(local)
                            bundle(local, owner.pool, scope, inner, body) { started = true }
                        }
                        else -> {
                            val network = owner.network()
                            val remote = upstream { owner.dial(network, authority) }
                            try {
                                local.write(ESTABLISHED)
                                started = true
                                if (rest.isNotEmpty()) remote.write(rest)
                                BrowserRelay.duplex(local, remote)
                            } finally {
                                remote.close()
                            }
                        }
                    }
                    return
                }
                // Absolute form: Chromium's plain http through a proxy.
                val uri = runCatching { URI(parts[1]) }.getOrNull()
                if (uri?.scheme?.lowercase() != "http") throw BrowserException(BrowserException.Kind.Malformed)
                val authority = BrowserPolicy.Authority.of(parts[1]) ?: throw BrowserException(BrowserException.Kind.Forbidden)
                val target = (uri.rawPath?.takeIf { it.isNotEmpty() } ?: "/") + (uri.rawQuery?.let { "?$it" } ?: "")
                val inner = HttpHead("${parts[0]} $target HTTP/1.1", head.without("proxy-authorization", "proxy-connection").fields)
                val owner = owner(authority, page)
                when (val scope = owner.scope) {
                    is Scope.Bundle if scope.authority == authority -> {
                        bundle(local, owner.pool, scope, inner, rest) { started = true }
                        return
                    }
                    else -> {
                        val reused = kept?.takeIf { it.first == authority }?.second
                        if (reused == null) {
                            kept?.second?.close()
                            kept = null
                        }
                        val network = owner.network()
                        val (remote, next) = forward(local, reused, { owner.dial(network, authority) }, inner, rest) { started = true }
                        kept = remote?.let { authority to it }
                        // Another request on the page's connection, which may go on the same tunnel.
                        remote ?: return
                        val following = try {
                            BrowserRelay.head(local, next)
                        } catch (e: BrowserException) {
                            return
                        }
                        head = following.first
                        rest = following.second
                        started = false
                    }
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            val failure = BrowserFailure.of(e)
            Log.w(TAG, "Browser proxy failure: ${failure.code}, status ${failure.status}")
            // Never append another HTTP response to a started one or an opaque tunnel.
            if (!started) {
                refused?.let { (owner, authority) -> owner.refusals.record(BrowserProxyRefusal(failure.status, failure.code), authority) }
                runCatching { local.write(failure.bytes) }
            } else if (e is BrowserException && e.kind == BrowserException.Kind.ComputeGone) {
                // An open tunnel (a dev server's socket) closed for the compute: told, never answered.
                refused?.let { (owner, authority) -> owner.refusals.record(BrowserProxyRefusal(failure.status, failure.code), authority) }
            }
        } finally {
            kept?.second?.close()
        }
    }

    /**
     * One request to an artifact's own route, its answer relayed as it
     * comes (SSE included) with the page's sandbox made same-origin. An
     * upgrade stays open both ways.
     *
     * An API request (`/api/…`, not an upgrade) leases a keep-alive
     * connection from the page's [pool]: exactly one framed request per
     * lease, never pipelined and never retried (a failed write may already
     * have reached the daemon), and the lease goes back only once its
     * answer ended exactly where its framing says. Everything else gets a
     * connection of its own that closes after the answer.
     */
    private suspend fun bundle(
        local: TransportSocket,
        pool: BrowserConnectionPool,
        scope: Scope.Bundle,
        head: HttpHead,
        initial: ByteArray,
        onStarted: () -> Unit,
    ) {
        if (scope is Scope.Widget) {
            WidgetBridge.checkOrigin(head)
            val own = if (head.line.split(' ').getOrNull(1) == WidgetBridge.PAGE) WidgetBridge.page(head, scope.html) else WidgetBridge.preflight(head, scope.id)
            if (own != null) {
                onStarted()
                local.write(own)
                return
            }
        } else {
            BrowserPolicy.checkArtifactOrigin(head, scope.authority)
        }
        val (request, body) = BrowserRelay.requestBody(head, initial, local)
        val parts = request.line.split(' ')
        val method = parts.firstOrNull().orEmpty()
        val api = (scope as? Scope.Artifact)?.vault == null && parts.getOrNull(1)?.startsWith("/api/") == true && request.value("upgrade") == null
        // Checked before a connection is taken: a refused path costs nothing upstream.
        fun translate(token: String, host: String): HttpHead = when (scope) {
            is Scope.Artifact -> request.artifactRequest(scope.source, scope.version, token, keepAlive = api, authority = host, vault = scope.vault)
            is Scope.Space -> SpaceBridge.request(request, scope.page, token, host, api)
            is Scope.Widget -> SpaceBridge.request(request, token, host, api) { WidgetBridge.path(it, scope.id) }
        }
        fun HttpHead.answer() = when (scope) {
            is Scope.Artifact -> artifactResponse()
            is Scope.Space -> SpaceBridge.response(this)
            is Scope.Widget -> WidgetBridge.shared(SpaceBridge.response(this))
        }
        translate("-", "-")
        val lease = upstream { pool.take(reusing = api) }
        var reusable = false
        // Once: a lease back in the pool may already be the next request's.
        var released = false
        fun release(keep: Boolean) {
            if (released) return
            released = true
            pool.release(lease, keep)
        }
        try {
            val translated = translate(lease.token, lease.socket.authority)
            val remote = lease.socket
            upstream {
                remote.write(translated.bytes)
                if (body.isNotEmpty()) remote.write(body)
            }
            var (response, bytes) = upstream { BrowserRelay.head(remote) }
            var interim = 0
            while ((response.status ?: 0) in 100..199 && response.status != 101) {
                if (++interim > 8) throw BrowserUpstreamException(BrowserException(BrowserException.Kind.Malformed))
                onStarted()
                local.write(if (scope !is Scope.Artifact) SpaceBridge.response(response).bytes else response.bytes)
                val next = upstream { BrowserRelay.head(remote, bytes) }
                response = next.first
                bytes = next.second
            }
            if (response.status == 101) {
                onStarted()
                local.write(response.answer().bytes)
                if (bytes.isNotEmpty()) local.write(bytes)
                BrowserRelay.duplex(local, remote)
                return
            }
            val framing = upstream { BrowserResponseBody(response, method) }
            onStarted()
            local.write(response.answer().bytes)
            // Back in the pool before the page has the answer's last byte: its next request may come at once.
            val complete = relay(remote, local, framing, bytes) { done -> release(api && done) }
            reusable = api && complete
        } finally {
            release(reusable)
        }
    }

    /**
     * The rest of an answer to the page, as it comes and by its framing,
     * while watching the page's side: a page that goes away stops the
     * upstream (an EventSource with nothing to send), and nothing it sends
     * after its request reaches the daemon. True when the answer ended
     * exactly where its framing said, so the upstream may carry another.
     * [answered] hears that, once the upstream has given its whole answer
     * and before the page has the last of it.
     */
    internal suspend fun relay(
        remote: TransportSocket,
        local: TransportSocket,
        framing: BrowserResponseBody,
        initial: ByteArray,
        answered: (reusable: Boolean) -> Unit,
    ): Boolean = coroutineScope {
        val done = CompletableDeferred<Boolean>()
        val relay = launch {
            try {
                upstream { framing.append(initial) }
                if (framing.finished) answered(framing.reusable)
                if (initial.isNotEmpty()) local.write(initial)
                while (!framing.finished) {
                    val data = upstream { remote.read(65536) }
                    if (data.isEmpty()) {
                        upstream { framing.end() }
                        done.complete(false)
                        return@launch
                    }
                    upstream { framing.append(data) }
                    if (framing.finished) answered(framing.reusable)
                    local.write(data)
                }
                done.complete(framing.reusable)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                done.completeExceptionally(e)
            }
        }
        val watch = launch {
            try {
                local.read(1)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
            }
            done.complete(false)
        }
        val reuse = try {
            done.await()
        } finally {
            local.close()
            relay.cancel()
            watch.cancel()
        }
        // The pool owns the upstream lease. It may already have been returned
        // by answered() and taken by the next request when this page closes.
        // bundle() releases an unfinished lease in its finally block.
        reuse
    }

    /**
     * A plain-http request, sent to the target in origin form, its answer
     * relayed unchanged but for its connection fields. Chromium keeps its
     * connection to a proxy for the next request, so a framed answer leaves
     * the tunnel open for it: on Happy Cloud every tunnel is a session the
     * person has only a few of. [reused] is such a tunnel; one the target
     * closed while it sat idle is replaced by a fresh one from [open] when
     * nothing of the answer came yet. Returns the tunnel when it may carry
     * another request, with whatever of that request already arrived;
     * a null tunnel was closed.
     */
    private suspend fun forward(
        local: PageConnection,
        reused: TransportSocket?,
        open: suspend () -> TransportSocket,
        head: HttpHead,
        initial: ByteArray,
        onStarted: () -> Unit,
    ): Pair<TransportSocket?, ByteArray> {
        val upgrade = head.value("upgrade") != null
        val length = head.value("content-length")?.takeIf { it.isNotEmpty() && it.all(Char::isDigit) }?.toLongOrNull()
        val framed = head.value("transfer-encoding") == null && (length ?: 0L) <= BrowserRelay.BODY_LIMIT
        val closes = upgrade || !framed || head.fields.any { it.first.equals("connection", true) && it.second.lowercase().split(',').any { v -> v.trim() == "close" } }
        val request = head.without("connection", "keep-alive", "proxy-connection", "proxy-authorization", "x-happy-proxy-route")
        if (closes) {
            reused?.close()
            closing(local, upstream { open() }, request.copy(fields = request.fields + ("Connection" to if (upgrade) "Upgrade" else "close")), initial, onStarted)
            return null to ByteArray(0)
        }
        // A framed body is read whole first (the artifact API's bound), so a
        // request on a tunnel the target let go of can be sent again.
        val (sent, body) = BrowserRelay.requestBody(request, initial, local)
        val bytes = sent.copy(fields = sent.fields + ("Connection" to "keep-alive")).bytes + body
        var remote = reused ?: upstream { open() }
        var answer = try {
            remote.write(bytes)
            targetHead(remote)
        } catch (e: CancellationException) {
            remote.close()
            throw e
        } catch (e: Exception) {
            remote.close()
            if (reused == null) throw BrowserUpstreamException(e)
            remote = upstream { open() }
            try {
                upstream { remote.write(bytes) }
                upstream { targetHead(remote) }
            } catch (e: Exception) {
                remote.close()
                throw e
            }
        }
        try {
            val method = head.line.substringBefore(' ')
            var interim = 0
            while ((answer.first.status ?: 0) in 100..199) {
                if (answer.first.status == 101 || ++interim > 8) throw BrowserUpstreamException(BrowserException(BrowserException.Kind.Malformed))
                onStarted()
                local.write(answer.first.bytes)
                answer = upstream { BrowserRelay.head(remote, answer.second) }
            }
            val (response, rest) = answer
            val framing = upstream { BrowserResponseBody(response, method) }
            onStarted()
            local.write((if (framing.permitsReuse) HttpHead(response.line, response.without("connection", "keep-alive", "proxy-connection").fields) else response.closedResponse()).bytes)
            val next = relayKeeping(remote, local, framing, rest)
            if (next == null || !framing.reusable) {
                remote.close()
                return null to ByteArray(0)
            }
            return remote to next
        } catch (e: Throwable) {
            remote.close()
            throw e
        }
    }

    /** A request whose connection ends with its answer: an upgrade, a body of no or too great a length, or a page that said close. */
    private suspend fun closing(local: TransportSocket, remote: TransportSocket, request: HttpHead, initial: ByteArray, onStarted: () -> Unit) {
        try {
            remote.write(request.bytes)
            if (initial.isNotEmpty()) remote.write(initial)
            coroutineScope {
                // The rest of a request body follows as the page sends it.
                val sending = launch {
                    try {
                        BrowserRelay.pipe(local, remote)
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: Exception) {
                    }
                }
                val (response, bytes) = upstream { targetHead(remote) }
                onStarted()
                local.write(response.closedResponse().bytes)
                if (bytes.isNotEmpty()) local.write(bytes)
                if (response.status == 101) {
                    sending.cancel()
                    BrowserRelay.duplex(local, remote)
                } else {
                    BrowserRelay.pipe(remote, local)
                    sending.cancel()
                }
            }
        } finally {
            remote.close()
        }
    }

    /**
     * [relay] for a page connection that stays open: the answer goes to
     * the page by its framing, and a page that goes away stops it (an
     * EventSource with nothing to send). Returns what the page sent after
     * its request, the start of its next one, once the answer ended where
     * its framing said; null when either side ended first.
     */
    private suspend fun relayKeeping(remote: TransportSocket, local: PageConnection, framing: BrowserResponseBody, initial: ByteArray): ByteArray? = coroutineScope {
        val done = CompletableDeferred<Boolean>()
        val relay = launch {
            try {
                upstream { framing.append(initial) }
                if (initial.isNotEmpty()) local.write(initial)
                while (!framing.finished) {
                    val data = upstream { remote.read(65536) }
                    if (data.isEmpty()) {
                        upstream { framing.end() }
                        done.complete(false)
                        return@launch
                    }
                    upstream { framing.append(data) }
                    local.write(data)
                }
                done.complete(true)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                done.completeExceptionally(e)
            }
        }
        // Chromium never pipelines: input before the answer ends is the page going away.
        val watch = launch { if (!local.input()) done.complete(false) }
        val complete = try {
            done.await()
        } finally {
            relay.cancel()
            watch.cancel()
        }
        if (complete) ByteArray(0) else null
    }

    /**
     * The target's answer to a request on an open tunnel. A tunnel that
     * ends before one (Happy Cloud's twin to a port nothing listens on
     * opens, then ends) is a server that didn't answer, not the computer.
     */
    private suspend fun targetHead(remote: TransportSocket): Pair<HttpHead, ByteArray> = try {
        BrowserRelay.head(remote)
    } catch (e: BrowserException) {
        throw if (e.kind == BrowserException.Kind.Unavailable) BrowserException(BrowserException.Kind.Malformed) else e
    }

    private suspend fun <T> upstream(block: suspend () -> T): T = try {
        block()
    } catch (e: CancellationException) {
        throw e
    } catch (e: BrowserUpstreamException) {
        throw e
    } catch (e: Exception) {
        throw BrowserUpstreamException(e)
    }

    companion object {
        private const val TAG = "BrowserProxy"
        const val MAX_CONNECTIONS = 64
        private const val ACCEPT_RETRY_MILLIS = 100L

        /** Where the listener is, and what WebView's proxy rule and the fetcher name. */
        val LOOPBACK: InetAddress = InetAddress.getByAddress("127.0.0.1", byteArrayOf(127, 0, 0, 1))
        private val ESTABLISHED = "HTTP/1.1 200 Connection Established\r\n\r\n".toByteArray()
        private val PROXY_AUTH_REQUIRED =
            "HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm=\"Happy\"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray()
        private val random = SecureRandom()

        private fun token(): String = ByteArray(16).also(random::nextBytes).joinToString("") { "%02x".format(it) }

        internal fun basic(user: String, password: String) =
            "Basic " + Base64.encodeToString("$user:$password".toByteArray(), Base64.NO_WRAP)
    }
}

/** The upstream (the computer, or the target behind it) failed, as opposed to the request. */
class BrowserUpstreamException(cause: Throwable) : Exception(cause)

/**
 * iOS's `BrowserFailure`: a safe, stable answer for a failure the proxy made
 * itself. Never a URL, token, header or upstream body; daemon answers
 * (400, 409, 413 included) pass through untouched and never come here.
 */
data class BrowserFailure(val status: Int, val reason: String, val code: String) {
    val bytes: ByteArray get() {
        val body = """{"code":"$code","error":"$reason"}""".toByteArray()
        return ("HTTP/1.1 $status $reason\r\nContent-Type: application/json\r\nX-Happy-Proxy-Error: $code\r\n" +
            "Content-Length: ${body.size}\r\nConnection: close\r\nProxy-Connection: close\r\n\r\n").toByteArray() + body
    }

    companion object {
        private fun failure(status: Int, reason: String, code: String) = BrowserFailure(status, reason, "browser_proxy_$code")

        /** Tailcat ran out of connections somewhere under [error] (the transport wraps it). */
        private fun atCapacity(error: Throwable?): Boolean = generateSequence(error) { it.cause }.take(8)
            .any { it is io.tailcat.stack.TailcatTransportException && it.reason == io.tailcat.stack.TailcatTransportException.Reason.RESOURCE_LIMIT }

        /** The computer's own no to this phone or its sign-in, not a connection that failed. */
        private fun refused(error: Throwable?): Boolean = error is AgentConnectionException && !error.mayPass()

        fun of(error: Throwable): BrowserFailure {
            generateSequence(error) { it.cause }.take(8).firstNotNullOfOrNull { it as? ComputerRefusedException }?.let {
                return failure(503, "Service Unavailable", it.refusal.code)
            }
            if (error is BrowserUpstreamException) {
                // Coroutines' stack trace recovery (assertions on, as in tests) may wrap it in a copy of itself.
                val cause = generateSequence(error.cause) { it.cause }.firstOrNull { it !is BrowserUpstreamException }
                return when {
                    cause is BrowserException && cause.kind == BrowserException.Kind.Timeout -> failure(504, "Gateway Timeout", "upstream_timeout")
                    cause is BrowserException && cause.kind == BrowserException.Kind.LiveUnavailable -> failure(503, "Service Unavailable", "live_unavailable")
                    cause is BrowserException && cause.kind == BrowserException.Kind.ComputeGone -> failure(503, "Service Unavailable", "compute_gone")
                    cause is BrowserException && cause.kind == BrowserException.Kind.Forbidden -> failure(403, "Forbidden", "forbidden")
                    cause is BrowserException && (cause.kind == BrowserException.Kind.Malformed || cause.kind == BrowserException.Kind.TooLarge) ->
                        failure(502, "Bad Gateway", "upstream_response_invalid")
                    cause is BrowserException && (cause.kind == BrowserException.Kind.Upstream || cause.kind == BrowserException.Kind.OutsideNetwork) && cause.status in 400..599 ->
                        failure(cause.status, "Upstream Refused", "upstream_refused")
                    refused(cause) -> failure(403, "Forbidden", "access_refused")
                    atCapacity(cause) -> failure(503, "Service Unavailable", "upstream_capacity")
                    else -> failure(502, "Bad Gateway", "upstream_transport")
                }
            }
            if (atCapacity(error)) return failure(503, "Service Unavailable", "upstream_capacity")
            if (error is BrowserException) {
                return when (error.kind) {
                    BrowserException.Kind.Forbidden -> failure(403, "Forbidden", "forbidden")
                    BrowserException.Kind.Malformed -> failure(400, "Bad Request", "request_invalid")
                    BrowserException.Kind.TooLarge -> failure(413, "Content Too Large", "request_too_large")
                    BrowserException.Kind.Unavailable -> failure(503, "Service Unavailable", "route_unavailable")
                    BrowserException.Kind.LiveUnavailable -> failure(503, "Service Unavailable", "live_unavailable")
                    BrowserException.Kind.ComputeGone -> failure(503, "Service Unavailable", "compute_gone")
                    BrowserException.Kind.Timeout -> failure(408, "Request Timeout", "request_timeout")
                    BrowserException.Kind.Upstream, BrowserException.Kind.OutsideNetwork ->
                        if (error.status in 400..599) failure(error.status, "Upstream Refused", "upstream_refused") else failure(502, "Bad Gateway", "upstream_transport")
                }
            }
            if (refused(error)) return failure(403, "Forbidden", "access_refused")
            if (error is AgentConnectionException) return failure(502, "Bad Gateway", "upstream_transport")
            if (error is java.io.IOException) return failure(502, "Bad Gateway", "socket_transport")
            return failure(500, "Internal Server Error", "internal")
        }
    }
}
