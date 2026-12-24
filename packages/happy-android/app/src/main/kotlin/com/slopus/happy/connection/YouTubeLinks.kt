package com.slopus.happy.connection

import java.net.URI
import java.net.URLDecoder

/**
 * YouTube read from a video's address, as every Happy client reads it (onboarding-chat-v2 spec, section 6): the server
 * never says which videos are YouTube's, and a YouTube address is only ever played in YouTube's own player.
 *
 * - Hosts, over https, in any case and on the default port or `:443`: `youtube.com` bare or with `www.`, `m.` or
 *   `music.`; `youtu.be` and `www.youtu.be`; `youtube-nocookie.com` (and the `www.` its own embeds use). The host is
 *   the address's own: `youtube.com@evil.example` is evil.example's.
 * - Paths: `/watch?v=ID` (other parameters too), `/shorts/ID`, `/embed/ID`, `/live/ID`, and `youtu.be/ID`, a
 *   trailing `/` allowed.
 * - ID: exactly 11 of `[A-Za-z0-9_-]`.
 * - Start: `t=` or `start=`, in the query or the fragment, as `90`, `90s`, `1m30s` or `1h2m3s`; zero or unreadable is none.
 */
object YouTubeLinks {
    private val ID = Regex("[A-Za-z0-9_-]{11}")
    private val TIME = Regex("""(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?""")
    private val SITE = setOf("youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com")
    private val SHORT = setOf("youtu.be", "www.youtu.be")
    private val NOCOOKIE = setOf("youtube-nocookie.com", "www.youtube-nocookie.com")
    private val PATHS = setOf("shorts", "embed", "live")

    /** The video [url] names on YouTube; null for any other address, and for a YouTube one with no video (a channel). */
    fun video(url: String): ChatAttachment.YouTube? {
        val uri = parse(url) ?: return null
        val host = uri.host.lowercase()
        val segments = uri.rawPath.orEmpty().split('/').filter { it.isNotEmpty() }
        val query = parameters(uri.rawQuery)
        val id = when {
            host in SHORT -> segments.singleOrNull()
            segments.firstOrNull() == "watch" && segments.size == 1 -> query["v"]
            segments.size == 2 && segments[0] in PATHS -> segments[1]
            else -> null
        }?.takeIf(ID::matches) ?: return null
        val fragment = parameters(uri.rawFragment)
        val start = listOf(query["t"], query["start"], fragment["t"], fragment["start"]).firstNotNullOfOrNull { it?.let(::seconds) }
        return ChatAttachment.YouTube(id, start)
    }

    /** Whether [url] is on one of YouTube's hosts at all: one with no video is a link, never a recording to play. */
    fun isYouTube(url: String): Boolean = parse(url) != null

    /** [url] as an https address on one of YouTube's hosts, else null. */
    private fun parse(url: String): URI? {
        val uri = runCatching { URI(url.trim()) }.getOrNull() ?: return null
        if (!uri.scheme.equals("https", ignoreCase = true)) return null
        if (uri.port != -1 && uri.port != 443) return null
        val host = uri.host?.lowercase() ?: return null
        return uri.takeIf { host in SITE || host in SHORT || host in NOCOOKIE }
    }

    /** `a=1&b=2` (or a fragment of the same) by name, the first of each. */
    private fun parameters(raw: String?): Map<String, String> {
        if (raw.isNullOrEmpty()) return emptyMap()
        val found = LinkedHashMap<String, String>()
        raw.split('&').forEach { pair ->
            val name = pair.substringBefore('=')
            val value = pair.substringAfter('=', "")
            val decoded = runCatching { URLDecoder.decode(value, "UTF-8") }.getOrNull() ?: return@forEach
            found.putIfAbsent(name, decoded)
        }
        return found
    }

    /** `90`, `90s`, `1m30s`, `1h2m3s` in whole seconds; null for zero or anything else. */
    internal fun seconds(text: String): Int? {
        if (text.isEmpty()) return null
        val match = TIME.matchEntire(text.lowercase()) ?: return null
        val (hours, minutes, rest) = match.destructured
        if (hours.isEmpty() && minutes.isEmpty() && rest.isEmpty()) return null
        val total = (hours.toLongOrNull() ?: 0) * 3600 + (minutes.toLongOrNull() ?: 0) * 60 + (rest.toLongOrNull() ?: 0)
        return total.takeIf { it in 1..Int.MAX_VALUE }?.toInt()
    }
}
