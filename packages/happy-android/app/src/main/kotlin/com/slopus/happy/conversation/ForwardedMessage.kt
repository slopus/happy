package com.slopus.happy.conversation

import androidx.compose.runtime.Immutable
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.messaging.EmbedMedia
import com.slopus.happy.messaging.ForwardedFrom
import com.slopus.happy.messaging.MessageEmbed
import com.slopus.happy.messaging.MessagingFile
import com.slopus.happy.messaging.MessagingFileKind
import com.slopus.happy.messaging.toJson
import com.slopus.happy.references.References
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.put

/**
 * What a person forwarded from Happy Messaging into an agent's conversation
 * (`metadata.forwarded`, happy-cluster's docs/messaging-replies-forwards.md):
 * whose words they are ([from]), the original's [text] as its author wrote it,
 * and how many of the message's first [blocks] hold it, its files included.
 * Those blocks are the agent's to read; what follows them is the sender's own.
 * [embeds] are the original's cards, artifacts and Spaces, their pictures this
 * conversation's own attachments; only shown, never acted on.
 */
@Immutable
data class ForwardedMessage(val from: ForwardedFrom, val text: String, val blocks: Int, val embeds: List<MessageEmbed> = emptyList()) {
    internal fun toJson(): JsonObject = buildJsonObject {
        put("from", from.toJson())
        put("text", text)
        put("blocks", blocks)
        if (embeds.isNotEmpty()) put("embeds", JsonArray(embeds.map { it.toJson() }))
    }

    companion object {
        fun parse(value: JsonElement?): ForwardedMessage? {
            val o = value.obj ?: return null
            return ForwardedMessage(
                ForwardedFrom.parse(o["from"]) ?: return null,
                o["text"].str.orEmpty(),
                (o["blocks"] as? JsonPrimitive)?.intOrNull?.coerceAtLeast(0) ?: return null,
                MessageEmbed.list(o["embeds"]),
            )
        }
    }
}

/** A messaging file as its tile and card read it. Its box is its stated size; a recording that states none takes its poster's, a photo its preview's. */
internal fun MessagingFile.mediaItem(): MediaItem = MediaItem(
    kind = when (kind) {
        MessagingFileKind.Photo -> "image"
        MessagingFileKind.Video -> "video"
        MessagingFileKind.Document -> "file"
    },
    name = name, mimeType = mime,
    width = (width ?: poster?.width ?: preview?.width)?.toDouble(),
    height = (height ?: poster?.height ?: preview?.height)?.toDouble(),
    thumbhash = preview?.thumbhash ?: poster?.thumbhash ?: thumbhash, size = size.toDouble(),
    seconds = durationMs?.div(1000.0),
    animated = animated, sticker = sticker, digest = digest.takeIf { sticker != null },
)

/** The attachment a file's [digest] is in the conversation that holds it: its ID there is the bare hex. */
internal fun attachmentOf(digest: String): String = digest.removePrefix("sha256:")

/**
 * What stands beside a message's words, as its row shows it: an artifact
 * under its live title where [references] read it (with its summary for the
 * card), a Space, and each Gen UI card. A card's pictures are read by their
 * messaging digest, or in an agent's conversation as the media [ref] makes of
 * them. A card naming a picture it didn't bring keeps only its fallback.
 */
internal fun shownEmbeds(key: String, embeds: List<MessageEmbed>, references: References?, ref: ((EmbedMedia) -> MediaRef)? = null): ConversationRow.Embeds? {
    if (embeds.isEmpty()) return null
    val artifacts = embeds.filterIsInstance<MessageEmbed.Artifact>().mapIndexed { index, embed ->
        val read = references?.artifacts?.get(embed.artifactId) as? References.Artifact.Active
        val summary = references?.summaries?.get(embed.artifactId)?.takeIf { embed.version == null || embed.version == it.latestVersion }
        ConversationRow.Artifact(
            "$key:artifact:$index", embed.artifactId, read?.title?.trim()?.ifEmpty { null } ?: embed.title,
            read?.type?.ifEmpty { null } ?: embed.artifactKind, embed.version ?: read?.latestVersion,
            shows = if (embed.version == null) "latest" else null, preview = summary,
        )
    }
    val spaces = embeds.filterIsInstance<MessageEmbed.Space>().map { com.slopus.happy.spaces.SpaceResult(it.spaceId, it.title, preview = false, number = null) }
    val cards = embeds.filterIsInstance<MessageEmbed.GenUi>().mapIndexed { index, embed ->
        val digests = embed.media.associate { "media/${it.index}" to it.digest }
        val refs = if (ref == null) emptyMap() else embed.media.associate { "media/${it.index}" to ref(it) }
        ConversationRow.EmbeddedCard("$key:genui:$index", com.slopus.happy.genui.GenUiMessage.document(embed.document, digests.keys), digests, refs)
    }
    if (artifacts.isEmpty() && spaces.isEmpty() && cards.isEmpty()) return null
    return ConversationRow.Embeds(artifacts, spaces, cards)
}
