package com.slopus.happy.references

import android.util.LruCache
import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.CloudWebLinks
import com.slopus.happy.agent.HappyShareLinks
import com.slopus.happy.chat.num
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.serialization.json.JsonObject
import java.util.concurrent.ConcurrentHashMap
import kotlin.coroutines.CoroutineContext

/**
 * What a Happy Cloud server read about one web link a person wrote
 * (`GET /v0/link-previews`, iOS `LinkPreview`, desktop's
 * `linkPreviewsStore.ts`): a page with its title, a picture the link points
 * straight at, or a recording's page with its poster.
 */
@Immutable
data class LinkPreview(
    /** The link as it was asked for. */
    val url: String,
    val kind: Kind,
    val siteName: String? = null,
    val title: String? = null,
    val description: String? = null,
    val image: Image? = null,
) {
    enum class Kind(val wire: String) { Page("page"), Image("image"), Video("video") }

    /** A picture the server keeps for a preview, named by the digest of its bytes; its pixel size keeps its box before they come. */
    @Immutable
    data class Image(
        /** `sha256:` and 64 hex digits. */
        val digest: String,
        val width: Double,
        val height: Double,
        /** Base64 ThumbHash drawn in that box until the picture lands. */
        val thumbhash: String,
    ) {
        /** Where the server serves its bytes. */
        val path: String get() = "/v0/link-previews/images/${AgentClient.escape(digest)}"
    }

    /** The name the card is headed with: the site's own, or its address's host without `www.`. */
    val site: String
        get() {
            siteName?.let { return it }
            val host = host(url)?.takeIf { it.isNotEmpty() } ?: return url
            return if (host.startsWith("www.")) host.removePrefix("www.") else host
        }

    companion object {
        /**
         * The server's answer as a card shows it; null for anything it can't:
         * a kind this build doesn't know, a picture link without its picture,
         * or a page with nothing to say.
         */
        fun read(url: String, value: JsonObject): LinkPreview? {
            val kind = Kind.entries.firstOrNull { it.wire == value["kind"].str } ?: return null
            val image = value["image"].obj?.let(::image)
            val site = text(value["siteName"].str)
            val title = text(value["title"].str)
            val description = text(value["description"].str)
            if (if (kind == Kind.Image) image == null else title == null && description == null && image == null) return null
            return LinkPreview(url, kind, site, title, description, image)
        }

        private fun image(value: JsonObject): Image? {
            val digest = value["digest"].str?.takeIf(::isDigest) ?: return null
            val width = value["width"].num?.takeIf { it > 0 } ?: return null
            val height = value["height"].num?.takeIf { it > 0 } ?: return null
            val thumbhash = value["thumbhash"].str ?: return null
            return Image(digest, width, height, thumbhash)
        }

        private fun isDigest(digest: String): Boolean {
            if (!digest.startsWith("sha256:")) return false
            val hex = digest.substring(7)
            return hex.length == 64 && hex.all { it in '0'..'9' || it in 'a'..'f' }
        }

        /** Runs of white space read as one space; nothing left is nothing. */
        fun text(value: String?): String? = value?.split(WHITE)?.filter { it.isNotEmpty() }?.joinToString(" ")?.ifEmpty { null }

        private val WHITE = Regex("\\s+")

        // Which link

        /**
         * The link a person's message shows a preview of (desktop's
         * `messageLinkPreviewUrl`): its first web link, written as a Markdown
         * link or out bare, never one in code. A share link or a Happy Cloud
         * server's web link is Happy's own address, which the conversation
         * opens itself, and is passed over.
         */
        fun url(text: String): String? {
            if (!text.contains("http://", ignoreCase = true) && !text.contains("https://", ignoreCase = true) && !text.contains("www.", ignoreCase = true)) return null
            for (chunk in prose(text)) {
                for (match in PATTERN.findAll(chunk)) {
                    val written = match.groups[1]?.value ?: trimmed(match.value)
                    val url = if (written.startsWith("www.", ignoreCase = true)) "http://$written" else written
                    if (!isWeb(url) || HappyShareLinks.parse(url) != null || CloudWebLinks.parse(url) != null) continue
                    return url
                }
            }
            return null
        }

        /** A Markdown link's destination (group 1), or an address written out bare. */
        private val PATTERN = Regex(
            "\\[[^\\]\\n]*\\]\\(<?((?:https?://)[^\\s<>)]+)>?(?:\\s+\"[^\"]*\")?\\)|(?<![\\w@/.])(?:https?://|www\\.)[^\\s<>]+",
            setOf(RegexOption.IGNORE_CASE),
        )

        /**
         * An address written out bare ends before a sentence's closing
         * punctuation, and before a closing bracket it didn't open (GFM's
         * extended autolinks).
         */
        private fun trimmed(url: String): String {
            var end = url.length
            while (end > 0) {
                val last = url[end - 1]
                val part = url.substring(0, end)
                if (last in "?!.,:*_~'\";") {
                    end--
                } else if (last == ')' && part.count { it == ')' } > part.count { it == '(' }) {
                    end--
                } else {
                    break
                }
            }
            return url.substring(0, end)
        }

        private val ORIGIN = Regex("^(?i:https?)://(?:[^/?#@\\s]*@)?(\\[[^\\]/]*\\]|[^/?#:\\s]*)")

        private fun host(url: String): String? = ORIGIN.find(url)?.groupValues?.get(1)

        /** Only an absolute web address with a host has something to read. */
        fun isWeb(url: String): Boolean = !host(url).isNullOrEmpty()

        /** [text] outside fenced code, each block with its code spans blanked. */
        private fun prose(text: String): List<String> = HappyReferences.textBlocks(text).map { (start, end) ->
            buildString(end - start) {
                var index = start
                while (index < end) {
                    when (text[index]) {
                        '\\' -> {
                            append(text, index, minOf(index + 2, end))
                            index += 2
                        }
                        '`' -> {
                            val after = HappyReferences.skipCodeSpan(text, index, end, open = false)
                            append(' ')
                            index = maxOf(after, index + 1)
                        }
                        else -> {
                            append(text[index])
                            index++
                        }
                    }
                }
            }
        }
    }
}

/**
 * One connection's link previews (iOS `LinkPreviewCache`, desktop's
 * `linkPreviewsStoreCreate`): one cache keyed by link, which every
 * conversation on it reads. A link already asked about is not asked again;
 * one whose read failed is asked once more, five minutes on, and never after
 * that. The oldest settled links are forgotten past [LIMIT]. Not thread-safe:
 * [LinkPreviewReader] holds it under its lock.
 */
class LinkPreviewCache {
    sealed interface State {
        data object Loading : State
        data class Ready(val preview: LinkPreview) : State
        /** Nothing to show, or the server couldn't say: no card. */
        data object None : State
    }

    private class Failure(val at: Long, val retried: Boolean)

    private val held = LinkedHashMap<String, State>()
    private val failures = HashMap<String, Failure>()

    val states: Map<String, State> get() = held

    /** The links with a card. */
    var ready: Map<String, LinkPreview> = emptyMap()
        private set

    /** Whether [url] is to be read now; marked loading if so. */
    fun ask(url: String, now: Long = System.currentTimeMillis()): Boolean {
        if (!LinkPreview.isWeb(url)) return false
        val state = held[url]
        if (state != null) {
            val failure = failures[url]
            if (state != State.None || failure == null || failure.retried || now - failure.at < RETRY_AFTER_MS) return false
        }
        put(url, State.Loading)
        return true
    }

    /** What reading [url] came to: its preview, null for nothing to show, or [failed]. Returns whether the cards changed. */
    fun settle(url: String, preview: LinkPreview?, failed: Boolean = false, now: Long = System.currentTimeMillis()): Boolean {
        if (held[url] != State.Loading) return false
        if (failed) failures[url] = Failure(now, failures[url] != null) else failures.remove(url)
        val before = ready.size
        put(url, preview?.let(State::Ready) ?: State.None)
        return preview != null || ready.size != before
    }

    private fun put(url: String, state: State) {
        // Moved to the newest end.
        held.remove(url)
        held[url] = state
        var cards = ready
        cards = if (state is State.Ready) cards + (url to state.preview) else if (url in cards) cards - url else cards
        if (held.size > LIMIT) {
            val iterator = held.entries.iterator()
            while (held.size > LIMIT && iterator.hasNext()) {
                val (key, value) = iterator.next()
                if (value == State.Loading) continue
                iterator.remove()
                failures.remove(key)
                if (key in cards) cards = cards - key
            }
        }
        ready = cards
    }

    companion object {
        /** How long a failed link waits before it may be asked about once more. */
        const val RETRY_AFTER_MS = 5 * 60 * 1000L
        /** Links held before the oldest settled ones are forgotten. */
        const val LIMIT = 1_000
    }
}

/**
 * A Happy Cloud connection's link previews, read once each through [read]
 * (`GET /v0/link-previews?url=`), and their pictures through [readPicture]
 * (`/v0/link-previews/images/:digest`), the last few kept in memory so a
 * card scrolled back draws at once. Only links of messages near the screen
 * are asked ([ask]); a failure is no card, quietly. A paired computer keeps
 * none: its session has no reader.
 */
class LinkPreviewReader(
    private val scope: CoroutineScope,
    private val read: suspend (url: String) -> JsonObject,
    private val readPicture: suspend (path: String) -> ByteArray,
    private val io: CoroutineContext = Dispatchers.IO,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    private val cache = LinkPreviewCache()
    private val readyState = MutableStateFlow<Map<String, LinkPreview>>(emptyMap())

    /** The links with a card, as references read them. */
    val ready: StateFlow<Map<String, LinkPreview>> = readyState

    private val kept = object : LruCache<String, ByteArray>(MEMORY_BYTES) {
        override fun sizeOf(key: String, value: ByteArray) = value.size
    }
    private val reading = ConcurrentHashMap<String, CompletableDeferred<ByteArray?>>()
    private val gate = Semaphore(3)

    /** Reads [urls] not yet read, each once. Any thread. */
    fun ask(urls: Collection<String>) {
        val now = clock()
        val wanted = synchronized(cache) { urls.distinct().filter { cache.ask(it, now) } }
        for (url in wanted) {
            scope.launch(io) {
                val (preview, failed) = try {
                    LinkPreview.read(url, read(url)) to false
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    null to true
                }
                synchronized(cache) {
                    if (cache.settle(url, preview, failed, clock())) readyState.value = cache.ready
                }
            }
        }
    }

    /** [image]'s bytes kept in memory: drawn from the first frame. */
    fun kept(image: LinkPreview.Image): ByteArray? = kept.get(image.digest)

    /** [image]'s bytes, read once however many cards ask; null when they can't be had, asked again when the card shows again. */
    suspend fun picture(image: LinkPreview.Image): ByteArray? {
        val key = image.digest
        kept.get(key)?.let { return it }
        val mine = CompletableDeferred<ByteArray?>()
        reading.putIfAbsent(key, mine)?.let { return it.await() }
        val bytes = try {
            gate.withPermit { readPicture(image.path) }
        } catch (e: CancellationException) {
            mine.complete(null)
            reading.remove(key)
            throw e
        } catch (_: Exception) {
            null
        }
        bytes?.let { kept.put(key, it) }
        mine.complete(bytes)
        reading.remove(key)
        return bytes
    }

    companion object {
        const val MEMORY_BYTES = 8 * 1024 * 1024
    }
}
