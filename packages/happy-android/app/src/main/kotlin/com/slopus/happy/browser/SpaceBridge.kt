package com.slopus.happy.browser

import com.slopus.happy.spaces.Space
import com.slopus.happy.spaces.SpacePage

/** Authenticated routes on a Space's own artifact origin. Grants and management stay native. */
internal object SpaceBridge {
    private val methods = setOf("GET", "HEAD", "POST", "PUT", "PATCH", "DELETE")
    private val allowed = setOf("content-type", "if-match", "if-none-match", "range", "last-event-id", "accept", "content-length")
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

    fun request(head: HttpHead, page: SpacePage, token: String, host: String, pooled: Boolean): HttpHead =
        request(head, token, host, pooled) { path(it, page) }

    /** A page's request as the server's own, its target by [path]: only the fields the API reads, and the person's token. */
    fun request(head: HttpHead, token: String, host: String, pooled: Boolean, path: (target: String) -> String): HttpHead {
        val (method, target) = head.line.split(' ')
        if (head.value("upgrade") != null || method !in methods || (method !in setOf("GET", "HEAD") && !target.startsWith("/api/v1/"))) deny()
        if (token.any { it == '\r' || it == '\n' }) deny()
        val fields = head.fields.filter { (name, _) -> name.lowercase() in allowed }
        return HttpHead("$method ${path(target)} HTTP/1.1", fields + listOf(
            "Host" to host, "Authorization" to "Bearer $token", "Connection" to if (pooled) "keep-alive" else "close",
        ))
    }

    fun response(head: HttpHead): HttpHead {
        val status = head.status ?: deny()
        if (status == 101 || (status in 300..399 && status != 304)) deny()
        // Match HTML artifact sandboxing, including any additional server directives. A Space
        // response must never set a server cookie, expose credentials, or be cached across viewers.
        val fields = head.fields.filter { (name, _) ->
            name.lowercase() in setOf("content-type", "content-security-policy", "content-length", "content-encoding", "content-range",
                "accept-ranges", "etag", "transfer-encoding", "x-content-type-options", "last-modified", "content-disposition",
                "permissions-policy", "referrer-policy")
        }
        return HttpHead(head.line, fields + ("Cache-Control" to "private, no-store")).artifactResponse()
    }
}
