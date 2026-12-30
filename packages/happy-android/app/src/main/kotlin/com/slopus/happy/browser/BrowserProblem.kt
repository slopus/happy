package com.slopus.happy.browser

import android.webkit.WebViewClient
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.connection.transientStatus
import com.slopus.happy.links.ComputerRefusal
import com.slopus.happy.links.ComputerRefusedException

/**
 * How the way to the computer stands, as the browser reads it (iOS's
 * `LinkState`, the cases it uses): the phone has no network, or the agent
 * connection is up.
 */
enum class BrowserLink {
    Online, NoNetwork;

    companion object {
        /** [status] of the agent connection, or no network when it isn't connected and the phone has none; null while neither says. */
        fun of(status: AgentLinkStatus?, network: Boolean): BrowserLink? = when {
            // A connected computer is proof of a network, whatever the phone's check of it says.
            status == AgentLinkStatus.Connected -> Online
            !network -> NoNetwork
            else -> null
        }
    }
}

/**
 * Why the browser shows its error page instead of the page (iOS's
 * `BrowserProblem`, 34aa464e1), worked out from what WebView, the agent
 * proxy and the agent connection each say. The classifiers return null
 * where nothing went wrong that a person needs to hear about: a load that
 * was cancelled or replaced by another.
 */
sealed interface BrowserProblem {
    /** The phone has no network at all. */
    data object NoNetwork : BrowserProblem
    /** The computer the page opens through isn't answering. */
    data object ComputerUnreachable : BrowserProblem
    /** There is no agent connection or route to open the page through. */
    data object Unavailable : BrowserProblem
    /** The app's own proxy isn't listening: it starts again by itself ([BrowserProxy]). */
    data object ProxyStopped : BrowserProblem
    /** A live artifact's page: the computer it was made on isn't there for it now, or it is no longer live (its proxy refused). */
    data object LiveUnavailable : BrowserProblem
    /** The computer couldn't find the site's address. */
    data object HostNotFound : BrowserProblem
    /** The server on the computer refused the connection or isn't answering. */
    data object ServerNotResponding : BrowserProblem
    /** The page took too long to answer. */
    data object TimedOut : BrowserProblem
    /** A secure connection couldn't be made. */
    data object Insecure : BrowserProblem
    /**
     * Android only: a plain-http page off localhost, which WebView refuses
     * before the proxy sees it (network_security_config; iOS allows it in
     * web content).
     */
    data object Cleartext : BrowserProblem
    /** The page answered with an error status and nothing to show; [reason] is the server's phrase, if it gave one. */
    data class Http(val status: Int, val reason: String? = null) : BrowserProblem
    /** The agent's compute went away (detached or offline): the page opens again by itself when it is back. */
    data object ComputeDisconnected : BrowserProblem
    /** A computer link its server refused to open; [said] is the server's words, if it gave any. */
    data class Computer(val refusal: ComputerRefusal, val said: String? = null) : BrowserProblem
    /** The page's renderer stopped again after being reloaded once. */
    data object Crashed : BrowserProblem
    /** A link to an app or scheme this phone has nothing to open with. */
    data class Unsupported(val scheme: String) : BrowserProblem
    /** Anything else, in WebView's own words. */
    data class Other(val description: String) : BrowserProblem

    /**
     * Whether an artifact's page waits this out and tries again, for as long
     * as it shows ([com.slopus.happy.connection.RetryPace]): the connection's
     * failures and passing statuses. The rest are answers, which asking again
     * won't change.
     */
    val waitsOut: Boolean get() = when (this) {
        NoNetwork, ComputerUnreachable, ProxyStopped, ServerNotResponding, TimedOut, HostNotFound, ComputeDisconnected -> true
        // 407 is the app's own proxy not knowing the page, not the page's answer.
        is Http -> transientStatus(status) || status == 407
        // Chromium's own words: a network that changed, a body cut short. Ours (an unsupported WebView) are an answer.
        is Other -> description.startsWith("net::") && FINAL.none { description.startsWith("net::$it") }
        Unavailable, LiveUnavailable, Insecure, Cleartext, Crashed, is Computer, is Unsupported -> false
    }

    companion object {
        /** Chromium's failures that are about the page or its address, not the way to it. */
        private val FINAL = listOf("ERR_TOO_MANY_REDIRECTS", "ERR_BLOCKED_BY", "ERR_INVALID_URL", "ERR_INVALID_REDIRECT", "ERR_UNSAFE", "ERR_DISALLOWED_URL_SCHEME", "ERR_ACCESS_DENIED", "ERR_FILE_")

        /**
         * A main-frame load that failed (`onReceivedError`): WebView's
         * [code] (`WebViewClient.ERROR_*`) and [description] (Chromium's
         * `net::ERR_*`). [refusal] is what the agent proxy last said for the
         * page's host, if it refused the tunnel.
         */
        fun navigation(code: Int, description: String, url: String?, refusal: BrowserProxyRefusal?, link: BrowserLink?): BrowserProblem? {
            val net = description.substringAfter("net::", "")
            if (isCancellation(net)) return null
            // The daemon itself refused the live artifact's route: whatever the phone thinks of its network, the computer answered.
            if (refusal?.problem == LiveUnavailable) return LiveUnavailable
            if (refusal?.problem == ComputeDisconnected) return ComputeDisconnected
            if (link == BrowserLink.NoNetwork) return NoNetwork
            if (net == "ERR_CLEARTEXT_NOT_PERMITTED") return Cleartext
            if (net.startsWith("ERR_CERT_") || net.startsWith("ERR_SSL_")) return Insecure
            if (code == WebViewClient.ERROR_UNSUPPORTED_SCHEME || net == "ERR_UNKNOWN_URL_SCHEME") {
                return Unsupported(url?.substringBefore(':', "")?.takeIf { it.isNotEmpty() && ':' in url }.orEmpty())
            }
            // What the proxy said wins over WebView's code, which reports a refused tunnel under the TLS one.
            refusal?.let { return it.problem }
            if (code == WebViewClient.ERROR_FAILED_SSL_HANDSHAKE) return Insecure
            return when {
                net == "ERR_INTERNET_DISCONNECTED" -> NoNetwork
                // The loopback proxy itself is gone: nothing is there to open the page through.
                net == "ERR_PROXY_CONNECTION_FAILED" -> ProxyStopped
                // A tunnel the proxy refused without saying why it was kept: the way to the computer failed.
                net == "ERR_TUNNEL_CONNECTION_FAILED" -> ComputerUnreachable
                code == WebViewClient.ERROR_HOST_LOOKUP || net == "ERR_NAME_NOT_RESOLVED" -> HostNotFound
                code == WebViewClient.ERROR_TIMEOUT || net == "ERR_TIMED_OUT" || net == "ERR_CONNECTION_TIMED_OUT" -> TimedOut
                code == WebViewClient.ERROR_CONNECT || net == "ERR_CONNECTION_REFUSED" || net == "ERR_CONNECTION_RESET" ||
                    net == "ERR_CONNECTION_CLOSED" || net == "ERR_EMPTY_RESPONSE" || net == "ERR_INVALID_RESPONSE" -> ServerNotResponding
                else -> Other(description)
            }
        }

        /**
         * The main frame's error status (`onReceivedHttpError`). An error
         * status with a body is the page's own error page and shows; one
         * without has nothing to show. The agent proxy's own 502, 503 and
         * 504 (`X-Happy-Proxy-Error`) mean the server behind it isn't
         * answering, whatever its body says.
         */
        fun response(status: Int, proxyError: String?, hasBody: Boolean, link: BrowserLink?, reason: String? = null): BrowserProblem? {
            if (status < 400) return null
            if (proxyError != null) {
                BrowserProxyRefusal(status, proxyError).problem.takeIf { it == LiveUnavailable || it == ComputeDisconnected }?.let { return it }
                if (proxyError == BrowserProxyRefusal.ACCESS_REFUSED) return Unavailable
                if (link == BrowserLink.NoNetwork) return NoNetwork
                // The proxy's own answer says which side failed (docs/browser-proxy.md: a failed tunnel to the computer is Can't Reach).
                BrowserProxyRefusal(status, proxyError).problem.takeIf { it != Unavailable }?.let { return it }
                if (status in 502..504) return ServerNotResponding
            }
            return if (hasBody && proxyError == null) null else Http(status, reason?.takeIf { it.isNotBlank() })
        }

        /** Opening the page failed before WebView had it: finding the workspace, or starting the proxy. */
        fun opening(error: Throwable, link: BrowserLink?): BrowserProblem = when {
            link == BrowserLink.NoNetwork -> NoNetwork
            error is ComputerRefusedException -> Computer(error.refusal, error.said)
            error is BrowserException && error.kind == BrowserException.Kind.LiveUnavailable -> LiveUnavailable
            error is BrowserException && error.kind == BrowserException.Kind.ComputeGone -> ComputeDisconnected
            error is BrowserException || error is com.slopus.happy.agent.AgentApiException -> Unavailable
            else -> ComputerUnreachable
        }

        /** Chromium's words for a load that was stopped or replaced, never an error to show. */
        private fun isCancellation(net: String) = net == "ERR_ABORTED" || net == "ERR_BLOCKED_BY_CLIENT"
    }
}

/**
 * What the agent proxy answered instead of opening a tunnel to a page's
 * host ([BrowserFailure]), kept so the screen can say why: WebView only
 * reports `ERR_TUNNEL_CONNECTION_FAILED`.
 */
data class BrowserProxyRefusal(val status: Int, val code: String) {
    val problem: BrowserProblem get() = when (code) {
        "browser_proxy_upstream_transport", "browser_proxy_socket_transport", "browser_proxy_upstream_capacity" -> BrowserProblem.ComputerUnreachable
        "browser_proxy_upstream_timeout" -> BrowserProblem.TimedOut
        "browser_proxy_upstream_response_invalid" -> BrowserProblem.ServerNotResponding
        "browser_proxy_upstream_refused" if status in 502..504 -> BrowserProblem.ServerNotResponding
        // Asked too often: a passing refusal, as a page's own 429 is.
        "browser_proxy_upstream_refused" if status == 429 -> BrowserProblem.Http(status)
        "browser_proxy_live_unavailable" -> BrowserProblem.LiveUnavailable
        COMPUTE_GONE -> BrowserProblem.ComputeDisconnected
        else -> ComputerRefusal.entries.firstOrNull { "browser_proxy_${it.code}" == code }?.let { BrowserProblem.Computer(it) } ?: BrowserProblem.Unavailable
    }

    companion object {
        /** The code of a tunnel refused because the agent's compute is gone. */
        const val COMPUTE_GONE = "browser_proxy_compute_gone"
        /** The code of a request the computer refused this phone or its sign-in: signing in or pairing again is the way on. */
        const val ACCESS_REFUSED = "browser_proxy_access_refused"
    }
}

/**
 * A page's proxy refusals by host, newest kept (iOS's `BrowserRefusals`),
 * read by the screen when WebView says a load failed. Written from the
 * proxy's connections, read on the main thread.
 */
class BrowserRefusals {
    private val byAuthority = HashMap<String, BrowserProxyRefusal>()
    @Volatile private var computeGone: (() -> Unit)? = null

    fun record(refusal: BrowserProxyRefusal, authority: BrowserPolicy.Authority) {
        synchronized(this) { byAuthority[authority.text] = refusal }
        if (refusal.code == BrowserProxyRefusal.COMPUTE_GONE) computeGone?.invoke()
    }

    /** Told (on the proxy's thread) whenever a tunnel of the page's, its own or a subresource's, is refused because the agent's compute is gone. */
    fun onComputeGone(handler: (() -> Unit)?) {
        computeGone = handler
    }

    /** The last refusal for [url]'s host, if any since it was last cleared. */
    @Synchronized
    fun last(url: String): BrowserProxyRefusal? = BrowserPolicy.Authority.of(url)?.let { byAuthority[it.text] }

    /** Forgets what was refused, before a new load of the page. */
    @Synchronized
    fun clear() = byAuthority.clear()
}
