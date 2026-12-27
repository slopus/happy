package com.slopus.happy.stickers

import androidx.compose.runtime.Immutable
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.bool
import com.slopus.happy.chat.long
import com.slopus.happy.chat.num
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray

// Stickers as the server sends them (happy-cluster's docs/stickers.md §2 and §4).

/**
 * What makes a file a sticker: a message's `file` block, an attachment of a
 * channel message or an item a tool presented carries it as `sticker`.
 * [stickerId] and [packId] are absent on a one-off, and [packId] on one from
 * another member's own pack.
 */
@Immutable
@Serializable
data class StickerMark(
    val description: String,
    val emoji: List<String> = emptyList(),
    val stickerId: String? = null,
    val packId: String? = null,
) {
    fun json(): JsonObject = buildJsonObject {
        put("description", description)
        putJsonArray("emoji") { emoji.forEach { add(JsonPrimitive(it)) } }
        stickerId?.let { put("stickerId", it) }
        packId?.let { put("packId", it) }
    }

    companion object {
        /** Null for anything that is no sticker's: the file is then the picture it always was. */
        fun parse(value: JsonElement?): StickerMark? {
            val o = value.obj ?: return null
            return StickerMark(
                description = o["description"].str ?: return null,
                emoji = o["emoji"].arr.orEmpty().mapNotNull { emoji -> emoji.str?.takeIf { it.isNotEmpty() } },
                stickerId = o["stickerId"].str?.takeIf { it.isNotEmpty() },
                packId = o["packId"].str?.takeIf { it.isNotEmpty() },
            )
        }
    }
}

/** A sticker's picture: its bytes at [url], immutable under [digest]; measured by the server. */
@Immutable
@Serializable
data class StickerImage(
    val digest: String,
    val url: String,
    val width: Int,
    val height: Int,
    val thumbhash: String? = null,
    val size: Long = 0,
    val animated: Boolean = false,
) {
    companion object {
        fun path(digest: String) = "${StickersStore.PATH}/images/$digest"

        fun parse(value: JsonElement?): StickerImage? {
            val o = value.obj ?: return null
            val digest = o["digest"].str?.takeIf { it.isNotEmpty() } ?: return null
            return StickerImage(
                digest = digest,
                // Only a path on this server: never a picture from elsewhere.
                url = o["url"].str?.takeIf { it.startsWith("/") && !it.startsWith("//") } ?: path(digest),
                width = o["width"].num?.toInt()?.takeIf { it > 0 } ?: return null,
                height = o["height"].num?.toInt()?.takeIf { it > 0 } ?: return null,
                thumbhash = o["thumbhash"].str?.takeIf { it.isNotEmpty() },
                size = o["size"].long ?: 0,
                animated = o["animated"].bool == true,
            )
        }
    }
}

/** One sticker a person may send. */
@Immutable
@Serializable
data class Sticker(
    val id: String,
    val packId: String? = null,
    val emoji: List<String> = emptyList(),
    val description: String,
    val image: StickerImage,
) {
    /** What its message will carry, for the row drawn before the server answers. */
    val mark: StickerMark get() = StickerMark(description, emoji, id)

    companion object {
        /** Null for one without an ID or a picture. */
        fun parse(value: JsonElement?): Sticker? {
            val o = value.obj ?: return null
            return Sticker(
                id = o["id"].str?.takeIf { it.isNotEmpty() } ?: return null,
                packId = o["packId"].str?.takeIf { it.isNotEmpty() },
                emoji = o["emoji"].arr.orEmpty().mapNotNull { emoji -> emoji.str?.takeIf { it.isNotEmpty() } },
                description = o["description"].str.orEmpty(),
                image = StickerImage.parse(o["image"]) ?: return null,
            )
        }

        fun parseAll(value: JsonElement?): List<Sticker> = value.arr.orEmpty().mapNotNull(::parse).distinctBy { it.id }
    }
}

/** A titled, ordered list of stickers: the member's own (`personal`) or a published one (`catalog`). */
@Immutable
data class StickerPack(
    val id: String,
    val kind: String,
    val title: String,
    val authorName: String?,
    val stickers: List<Sticker>,
) {
    val personal: Boolean get() = kind == PERSONAL

    companion object {
        const val PERSONAL = "personal"

        fun parse(value: JsonElement?): StickerPack? {
            val o = value.obj ?: return null
            return StickerPack(
                id = o["id"].str?.takeIf { it.isNotEmpty() } ?: return null,
                kind = o["kind"].str.orEmpty(),
                title = o["title"].str.orEmpty(),
                authorName = o["authorName"].str?.trim()?.takeIf { it.isNotEmpty() },
                stickers = Sticker.parseAll(o["stickers"]),
            )
        }
    }
}

/**
 * What the picker shows: the member's packs in their order, and what they
 * and the server used last. [available] is the server's word on whether the
 * member has any to send; it is never worked out from the lists.
 */
@Immutable
data class StickerLibrary(
    val packs: List<StickerPack> = emptyList(),
    val recent: List<Sticker> = emptyList(),
    val serverRecent: List<Sticker> = emptyList(),
    val available: Boolean = false,
) {
    /** The member has no pack of their own yet. */
    val ownless: Boolean get() = packs.none { it.personal }

    val isEmpty: Boolean get() = recent.isEmpty() && serverRecent.isEmpty() && packs.all { it.stickers.isEmpty() }

    /** Each sticker once: the packs' in order, then recent ones of no pack here. */
    private val all: List<Pair<Sticker, String>> by lazy {
        (packs.flatMap { pack -> pack.stickers.map { it to pack.title } } + (recent + serverRecent).map { it to "" }).distinctBy { it.first.id }
    }

    /**
     * What [query] finds (§6): stickers standing for any emoji in it, or,
     * where it holds none a sticker stands for, those whose description or
     * pack's title has every one of its words. Blank finds nothing.
     */
    fun search(query: String): List<Sticker> {
        val asked = query.trim()
        if (asked.isEmpty()) return emptyList()
        val wanted = StickerEmoji.of(asked)
        if (wanted.isNotEmpty()) {
            val found = all.filter { (sticker) -> sticker.emoji.any { StickerEmoji.plain(it) in wanted } }
            if (found.isNotEmpty()) return found.map { it.first }
        }
        val words = asked.lowercase().split(whitespace)
        return all.filter { (sticker, title) ->
            val text = "${sticker.description} $title".lowercase()
            words.all { it in text }
        }.map { it.first }
    }

    /** Stickers to offer for [draft] when it is exactly one emoji; none otherwise. The member's recent ones come first. */
    fun forDraft(draft: String): List<Sticker> {
        val words = draft.trim()
        if (words.isEmpty() || words.length > StickerEmoji.LONGEST) return emptyList()
        val emoji = StickerEmoji.plain(words)
        val used = recent.withIndex().associate { it.value.id to it.index }
        return all.map { it.first }
            .filter { sticker -> sticker.emoji.any { StickerEmoji.plain(it) == emoji } }
            .sortedBy { used[it.id] ?: Int.MAX_VALUE }
    }

    /** [sticker] used by the member now: first of their recent ones, until the server says. */
    fun used(sticker: Sticker): StickerLibrary = copy(recent = (listOf(sticker) + recent.filter { it.id != sticker.id }).take(MAX_RECENT))

    companion object {
        const val MAX_RECENT = 50
        private val whitespace = Regex("\\s+")

        fun parse(body: JsonObject) = StickerLibrary(
            packs = body["packs"].arr.orEmpty().mapNotNull(StickerPack::parse).distinctBy { it.id },
            recent = Sticker.parseAll(body["recent"]),
            serverRecent = Sticker.parseAll(body["serverRecent"]),
            available = body["available"].bool == true,
        )
    }
}

/** Emoji told apart as people see them: 👍🏽 and 👍, ❤️ and ❤ are one. */
object StickerEmoji {
    /** The longest a single emoji is, in UTF-16 units, with room to spare: a longer draft is words. */
    const val LONGEST = 40

    /** [emoji] without its skin tones and presentation selectors. */
    fun plain(emoji: String): String = buildString {
        var i = 0
        while (i < emoji.length) {
            val point = emoji.codePointAt(i)
            i += Character.charCount(point)
            if (point != 0xFE0F && point !in 0x1F3FB..0x1F3FF) appendCodePoint(point)
        }
    }

    /** The pieces of [text] that read as emoji, plain. */
    fun of(text: String): Set<String> {
        val pieces = java.text.BreakIterator.getCharacterInstance(java.util.Locale.ROOT)
        pieces.setText(text)
        val found = LinkedHashSet<String>()
        var start = pieces.first()
        var end = pieces.next()
        while (end != java.text.BreakIterator.DONE) {
            val piece = plain(text.substring(start, end))
            if (piece.isNotEmpty() && piece.codePointAt(0).let { it > 0x7F && !Character.isLetter(it) && !Character.isWhitespace(it) }) found += piece
            start = end
            end = pieces.next()
        }
        return found
    }
}

/** How big a sticker stands: its longest side [longest], in its own shape; a square where its size isn't stated. */
fun stickerSize(width: Double?, height: Double?, longest: Float): Pair<Float, Float> {
    if (width == null || height == null || width <= 0 || height <= 0) return longest to longest
    val scale = longest / maxOf(width, height).toFloat()
    // A sliver still takes a finger.
    return (width.toFloat() * scale).coerceAtLeast(longest / 8) to (height.toFloat() * scale).coerceAtLeast(longest / 8)
}
