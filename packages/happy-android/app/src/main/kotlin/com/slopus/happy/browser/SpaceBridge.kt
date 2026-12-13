package com.slopus.happy.browser

import com.slopus.happy.spaces.Space
import com.slopus.happy.spaces.SpacePage

/**
 * The only routes a Space's isolated profile can reach. The document keeps
 * the server's opaque sandbox, so its fetches use Origin: null and CORS.
 * Membership, publishing, sharing, and memory grants stay in the native app.
 */
internal object SpaceBridge {
    private val methods = setOf("GET", "HEAD", "POST", "PUT", "PATCH", "DELETE")
    private val allowed = setOf("content-type", "if-match", "if-none-match", "range", "last-event-id", "accept")
    private val cors = listOf(
        "Access-Control-Allow-Origin" to "null",
        "Access-Control-Allow-Methods" to methods.joinToString(", "),
        "Access-Control-Allow-Headers" to allowed.joinToString(", "),
        "Access-Control-Expose-Headers" to "ETag, Content-Range, Accept-Ranges",
    )
    private fun deny(): Nothing = throw BrowserException(BrowserException.Kind.Forbidden)

    fun path(target: String, page: SpacePage): String {
        val id = page.space.id
        if (!Space.validId(id) || page.number < 1) deny()
        val raw = BrowserPolicy.bundlePath(target)
        val base = "/v0/spaces/$id"
        if (raw.startsWith("/api/v1/") && raw.length > 8) {
            return page.dataPath + target
        }
        val file = raw.drop(1).split('/').joinToString("/") { BrowserPolicy.percentDecode(it) ?: deny() }
        if (file !in page.files || file.substringBefore('/') in setOf("api", "memory-access")) deny()
        return "$base/versions/${page.number}/files$target"
    }

    /** Returns a local answer to a CORS preflight, without a socket or credentials. */
    fun check(head: HttpHead, page: SpacePage): HttpHead? {
        val parts = head.line.split(' ')
        if (parts.size != 3 || parts[2] != "HTTP/1.1" || head.value("upgrade") != null) deny()
        if (head.fields.any { it.first.equals("origin", true) && it.second != "null" }) deny()
        path(parts[1], page)
        val preflight = parts[0] == "OPTIONS"
        val method = if (preflight) head.value("access-control-request-method") else parts[0]
        if (method !in methods || (method !in setOf("GET", "HEAD") && !parts[1].startsWith("/api/v1/"))) deny()
        if (!preflight) return null
        val asked = head.value("access-control-request-headers")?.split(',').orEmpty()
        if (asked.any { it.trim().lowercase() !in allowed }) deny()
        return HttpHead("HTTP/1.1 204 No Content", cors + ("Connection" to "close"))
    }

    fun request(head: HttpHead, page: SpacePage, token: String, host: String, pooled: Boolean): HttpHead {
        val (method, target) = head.line.split(' ')
        if (token.any { it == '\r' || it == '\n' }) deny()
        val fields = head.fields.filter { (name, _) -> name.lowercase() in allowed || name.equals("content-length", true) }
        return HttpHead("$method ${path(target, page)} HTTP/1.1", fields + listOf(
            "Host" to host, "Authorization" to "Bearer $token", "Connection" to if (pooled) "keep-alive" else "close",
        ))
    }

    fun response(head: HttpHead): HttpHead {
        val status = head.status ?: deny()
        if (status == 101 || (status in 300..399 && status != 304)) deny()
        val fields = head.fields.filter { (name, _) ->
            name.lowercase() in setOf("content-type", "content-security-policy", "content-length", "content-encoding", "content-range",
                "accept-ranges", "etag", "transfer-encoding", "x-content-type-options", "last-modified")
        }
        // Every document keeps an opaque origin, including errors or replies without a server sandbox.
        return HttpHead(head.line, fields + cors + listOf(
            "Content-Security-Policy" to "sandbox allow-scripts; webrtc 'block'; frame-src 'none'; worker-src 'none'; object-src 'none'",
            "Permissions-Policy" to "camera=(), microphone=(), geolocation=(), display-capture=()",
            "Cache-Control" to "no-store", "Referrer-Policy" to "no-referrer", "Connection" to "close",
        ))
    }
}
