package com.slopus.happy.browser

/**
 * What a widget's web page finds at its own origin (happy-cluster's RENDER.md,
 * Web pages): itself at [PAGE], under a policy of this app's own whatever its
 * file says, and the page API of HTML artifacts, answered by the widget's.
 */
internal object WidgetBridge {
    const val PAGE = "/"
    /** The page API, which the page asks at its own origin and the server has under the widget. */
    private const val API = "/api/v1/"

    /**
     * The page's own origin, what it carries itself, and nothing else. The
     * sandbox lets it open no dialog and download nothing, and has no
     * `allow-same-origin`: the page's document is of an origin that is
     * nobody's, so it has no storage of any kind, and none of the empty frames
     * it makes is within its reach, where it would find WebRTC as the browser
     * made it, before [START] takes it away. Popups are only for a tapped
     * `target=_blank`, which the WebView, having no windows, asks the app about.
     */
    private const val POLICY = "default-src 'none'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' data: blob:; " +
        "style-src 'self' 'unsafe-inline' data: blob:; img-src 'self' data: blob:; font-src data: blob:; media-src data: blob:; " +
        "connect-src 'self' data: blob:; worker-src blob:; frame-src 'none'; object-src 'none'; form-action 'none'; base-uri 'self'; " +
        "sandbox allow-scripts allow-popups"

    /** Runs before any script of the page's, in each of its frames. WebRTC goes round any proxy, and no policy of this WebView's stops it. */
    const val START = "for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection']) delete window[name]"

    /** The file under the server's base [styles], as every client draws it. */
    fun html(styles: String, file: ByteArray): ByteArray = "<!doctype html><style>$styles</style>".toByteArray() + file

    /** The answer that is the page. */
    fun page(request: HttpHead, html: ByteArray): ByteArray {
        val method = request.line.substringBefore(' ')
        if (method != "GET" && method != "HEAD" || request.value("upgrade") != null) throw BrowserException(BrowserException.Kind.Forbidden)
        val head = HttpHead(
            "HTTP/1.1 200 OK",
            listOf(
                "Content-Type" to "text/html; charset=utf-8", "Content-Length" to "${html.size}", "Cache-Control" to "no-store",
                "Content-Security-Policy" to POLICY, "X-Content-Type-Options" to "nosniff", "X-DNS-Prefetch-Control" to "off",
                "Referrer-Policy" to "no-referrer", "Connection" to "close", "Proxy-Connection" to "close",
            ),
        )
        return if (method == "HEAD") head.bytes else head.bytes + html
    }

    /** The page's own document says `null` for its origin, and a plain load says nothing; no other may ask. Only that page has this route's credential. */
    fun checkOrigin(request: HttpHead) {
        if (request.value("Origin").let { it != null && it != "null" }) throw BrowserException(BrowserException.Kind.Forbidden)
    }

    /** What lets that document read [answer]. */
    fun shared(answer: HttpHead): HttpHead = HttpHead(answer.line, answer.fields + SHARED)

    private val SHARED = listOf("Access-Control-Allow-Origin" to "null", "Access-Control-Expose-Headers" to "ETag", "Vary" to "Origin")
    private val NAMES = Regex("[A-Za-z0-9, -]*")

    /** The answer to what the browser asks before a write; null for any other request. What headers it may send, [SpaceBridge.request] still picks from. */
    fun preflight(request: HttpHead, id: String): ByteArray? {
        val (method, target) = request.line.split(' ')
        if (method != "OPTIONS") return null
        path(target, id)
        val headers = request.value("Access-Control-Request-Headers").orEmpty().takeIf(NAMES::matches) ?: throw BrowserException(BrowserException.Kind.Forbidden)
        return shared(
            HttpHead(
                "HTTP/1.1 204 No Content",
                listOf(
                    "Access-Control-Allow-Methods" to "GET, HEAD, POST, PUT, PATCH, DELETE", "Access-Control-Allow-Headers" to headers,
                    "Access-Control-Max-Age" to "600", "Connection" to "close", "Proxy-Connection" to "close",
                ),
            ),
        ).bytes
    }

    /** Where the server answers the page's [target]; refused for anything but the page API. */
    fun path(target: String, id: String): String {
        val path = BrowserPolicy.bundlePath(target)
        if (!BrowserPolicy.validId(id) || !path.startsWith(API) || path.length == API.length) throw BrowserException(BrowserException.Kind.Forbidden)
        return "/v0/widgets/$id$target"
    }
}
