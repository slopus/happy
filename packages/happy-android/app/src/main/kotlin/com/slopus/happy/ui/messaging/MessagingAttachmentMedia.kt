package com.slopus.happy.ui.messaging

import android.text.format.Formatter
import android.util.LruCache
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import com.slopus.happy.R
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.conversation.AgentForwards
import com.slopus.happy.conversation.ConversationApi
import com.slopus.happy.conversation.MediaRef
import com.slopus.happy.conversation.mediaItem
import com.slopus.happy.messaging.ForwardSource
import com.slopus.happy.messaging.MessagingFile
import com.slopus.happy.messaging.MessagingFileKind
import com.slopus.happy.messaging.MessagingFileVariant
import com.slopus.happy.media.PictureQueue
import com.slopus.happy.messaging.MessagingFiles
import com.slopus.happy.ui.conversation.VideoPoster
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * A channel's files as the agent chat's media: where Happy Messaging's
 * attachments become [MediaRef]s, and their bytes are read for the agent
 * chat's own tiles, viewer, player and file cards
 * ([com.slopus.happy.ui.conversation.ConversationMediaStore]). Nothing here
 * draws or opens anything. Requests stay on the authenticated file lane,
 * so no image loader, player or share receiver ever sees a bearer token.
 */
@Stable
internal class MessagingMediaAccess(
    private val channel: String,
    private val connection: String,
    /** The connection's, in which previews and posters wait their turn; null reads them at once. */
    private val queue: PictureQueue? = null,
    /** The channel's file lane: a file by its digest, whole, one of its variants, or a range of it. */
    private val read: suspend (digest: String, variant: MessagingFileVariant?, range: LongRange?) -> TransportResponse,
) {
    constructor(client: MessagingFiles, channel: String, connection: String) :
        this(channel, connection, null, { digest, variant, range -> client.download(channel, digest, variant, range) })

    private val thumbnails = object : LruCache<String, ByteArray>(12 * 1024 * 1024) {
        override fun sizeOf(key: String, value: ByteArray): Int = value.size
    }

    val namespace get() = "$connection/$channel"

    /** [file] of message [message], the [index]th it carries, as the agent chat's media. */
    fun ref(message: String, index: Int, file: MessagingFile, namespace: String = this.namespace): MediaRef = Companion.ref(namespace, message, index, file)

    /** A recording's tile: the poster the server made, its size and length as it stated them. */
    suspend fun poster(file: MessagingFile): VideoPoster = withContext(Dispatchers.IO) {
        val frame = onMediaFailure<android.graphics.Bitmap?>(null) {
            thumbnail(file)?.let { android.graphics.BitmapFactory.decodeByteArray(it, 0, it.size) }
        }
        VideoPoster(frame, file.width?.toFloat(), file.height?.toFloat(), file.durationMs?.div(1000.0))
    }

    /** A tile's picture: the server's preview of a photo (the photo itself where it made none), a recording's poster. */
    suspend fun thumbnail(file: MessagingFile): ByteArray? {
        val variant = when {
            file.kind == MessagingFileKind.Video && file.poster != null -> MessagingFileVariant.Poster
            file.kind == MessagingFileKind.Photo && file.preview != null -> MessagingFileVariant.Preview
            file.kind == MessagingFileKind.Photo -> null
            else -> return null
        }
        val key = "${file.digest}:${variant?.wire.orEmpty()}"
        return thumbnails.get(key) ?: queued(key) { read(file.digest, variant, null).body.also { thumbnails.put(key, it) } }
    }

    /** The file itself, whole: what the viewer shows and a file card opens. */
    suspend fun whole(file: MessagingFile): ByteArray = read(file.digest, null, null).body

    /** A file of the channel by [digest] alone, whole: a Gen UI card's picture an agent posted (its `media/<n>`). */
    suspend fun digest(digest: String): ByteArray = thumbnails.get(digest) ?: queued(digest) { read(digest, null, null).body.also { thumbnails.put(digest, it) } }

    private suspend fun queued(key: String, fetch: suspend () -> ByteArray): ByteArray = queue?.read("messaging/$namespace/$key", fetch) ?: fetch()

    /** A range of the file: what the player and a share read. */
    suspend fun range(file: MessagingFile, range: LongRange): TransportResponse = read(file.digest, null, range)

    companion object {
        fun ref(namespace: String, message: String, index: Int, file: MessagingFile): MediaRef = MediaRef(
            "messaging/$namespace/$message/${file.digest}", index,
            file.mediaItem(),
        )
    }
}

/** File [digest] of a forward that waits or is on its way, read from where its original is: a channel's file lane, or the agent's conversation. */
internal suspend fun AgentSession.forwardedFile(files: MessagingFiles, source: ForwardSource, digest: String, variant: MessagingFileVariant?, range: LongRange?): TransportResponse = when (source) {
    is ForwardSource.Channel -> files.download(source.channelId, digest, variant, range)
    is ForwardSource.Agent -> {
        val ref = AgentForwards.ref(source, digest)
        client.send(
            "GET", ConversationApi.mediaPath(source.agentId, ref),
            // A picture of the agent's is read whole.
            headers = range?.takeIf { ref.imageBlob == null }?.let { mapOf("Range" to "bytes=${it.first}-${it.last}") }.orEmpty(),
            category = ref.category,
        )
    }
}

private suspend fun <T> onMediaFailure(fallback: T, block: suspend () -> T): T = try {
    block()
} catch (e: CancellationException) {
    throw e
} catch (_: Exception) {
    fallback
}

/** A file card's second line: its size, and its pages where the server counted them. */
@Composable
internal fun channelFileDetail(file: MessagingFile): String {
    val size = Formatter.formatShortFileSize(LocalContext.current, file.size)
    val pages = file.pages?.let { pluralStringResource(R.plurals.messaging_attachment_pages, it, it) }
    return listOfNotNull(size, pages).joinToString(" · ")
}
