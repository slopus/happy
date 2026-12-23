package com.slopus.happy.conversation

import androidx.compose.runtime.Immutable
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.messaging.ForwardedFrom
import com.slopus.happy.messaging.MessagingFile
import com.slopus.happy.messaging.MessagingFileKind
import com.slopus.happy.messaging.toJson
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
 */
@Immutable
data class ForwardedMessage(val from: ForwardedFrom, val text: String, val blocks: Int) {
    internal fun toJson(): JsonObject = buildJsonObject { put("from", from.toJson()); put("text", text); put("blocks", blocks) }

    companion object {
        fun parse(value: JsonElement?): ForwardedMessage? {
            val o = value.obj ?: return null
            return ForwardedMessage(
                ForwardedFrom.parse(o["from"]) ?: return null,
                o["text"].str.orEmpty(),
                (o["blocks"] as? JsonPrimitive)?.intOrNull?.coerceAtLeast(0) ?: return null,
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
