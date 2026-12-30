package com.slopus.happy.shares

import androidx.compose.runtime.Immutable
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.bool
import com.slopus.happy.chat.long
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.serialization.json.JsonElement

/**
 * The server's preview of one of its own Happy links (happy-cluster's `linkPreviews` entry with
 * `kind: "happy"`, and the body of `GET /v0/link-previews?url=`), keyed by the [url] as the message
 * wrote it. [access] false: missing or not the reader's to see, every other field null.
 */
@Immutable
data class HappyPreview(
    val url: String,
    /** agent, message, channel, vault (surface before vaults had their own), vaultFile, user, artifact, space, workspace, project, quest, file or settings. */
    val type: String,
    val access: Boolean,
    val title: String? = null,
    /** The line under the title, ready made: "Task · Working", "Channel · 14 members", "File in Files". */
    val subtitle: String? = null,
    /** task, bot, subtask or automaton, for an agent. */
    val agentRole: String? = null,
    /** working or idle. */
    val status: String? = null,
    val image: Image? = null,
    /** A message link's words, one line. */
    val snippet: String? = null,
) {
    /** An authenticated route on the server ([url], `/v0/…`), read with the member's own credentials, over its [thumbhash]. */
    @Immutable
    data class Image(
        val url: String, val digest: String? = null, val width: Long? = null, val height: Long? = null, val thumbhash: String? = null,
        /** The entity's icon, art or emoji (`avatar`), drawn on its tile; an emoji is drawn as text, its [url] never read. */
        val icon: com.slopus.happy.agent.EntityIcon? = null,
    )

    companion object {
        /** One entry; null for a web page's or anything not a Happy link's preview. */
        fun parse(value: JsonElement?): HappyPreview? {
            val o = value.obj ?: return null
            if (o["kind"].str != "happy") return null
            val url = o["url"].str ?: return null
            val happy = o["happy"].obj ?: return null
            val access = happy["access"].bool ?: false
            val image = happy["image"].obj?.let { i ->
                val icon = com.slopus.happy.agent.EntityIcon.of(i["url"].str.orEmpty(), i["avatar"])?.takeIf { it.look != null }
                // An emoji's has no bytes to read, and may have no url.
                (i["url"].str ?: "".takeIf { icon?.look is com.slopus.happy.agent.EntityIconLook.Emoji })?.let { Image(it, i["digest"].str, i["width"].long, i["height"].long, i["thumbhash"].str, icon) }
            }
            return HappyPreview(
                url, happy["type"].str ?: return null, access,
                happy["title"].str, happy["subtitle"].str, happy["agentRole"].str, happy["status"].str, image, happy["snippet"].str,
            )
        }

        /** A message's `linkPreviews`, the Happy links' alone, by their URL. */
        fun parseAll(value: JsonElement?): Map<String, HappyPreview> =
            value.arr.orEmpty().mapNotNull(::parse).associateBy { it.url }
    }
}

/**
 * The previews one connection's server gave of its links (never shared across accounts): those its
 * message pages carried, and those read one at a time (`GET /v0/link-previews?url=`) for a message
 * that came by an event, which carries none. Each URL is asked once at a time; one that couldn't be
 * read is asked again the next time a card wants it.
 */
class HappyPreviews(private val fetch: suspend (url: String) -> HappyPreview?) {
    private val state = MutableStateFlow<Map<String, HappyPreview>>(emptyMap())
    val known: StateFlow<Map<String, HappyPreview>> = state.asStateFlow()
    private val asking = HashMap<String, CompletableDeferred<HappyPreview?>>()

    fun keep(previews: Collection<HappyPreview>) {
        if (previews.isEmpty()) return
        state.update { known -> known + previews.associateBy { it.url } }
    }

    /** Drops what is kept of links into [vaults], whose access changed. */
    fun forgetVaults(vaults: Collection<String>) {
        if (vaults.isEmpty()) return
        val paths = vaults.flatMap { listOf("vaults/$it", "surfaces/$it") }
        state.update { known -> known.filterKeys { url -> paths.none { path -> Regex("[/]" + Regex.escape(path) + "([/?#]|$)").containsMatchIn(url) } } }
    }

    suspend fun read(url: String): HappyPreview? {
        state.value[url]?.let { return it }
        val (waiting, mine) = synchronized(asking) {
            asking[url]?.let { it to false } ?: CompletableDeferred<HappyPreview?>().also { asking[url] = it }.let { it to true }
        }
        if (!mine) return waiting.await()
        val read = try {
            fetch(url)?.copy(url = url)
        } catch (e: CancellationException) {
            synchronized(asking) { asking.remove(url) }
            waiting.complete(null)
            throw e
        } catch (_: Exception) {
            null
        }
        read?.let { keep(listOf(it)) }
        synchronized(asking) { asking.remove(url) }
        waiting.complete(read)
        return read
    }
}
