package com.slopus.happy.messaging

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.bool
import com.slopus.happy.chat.long
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.connection.BodyProgress
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.conversation.AttachmentUploads
import com.slopus.happy.stickers.Sticker
import com.slopus.happy.stickers.StickerMark
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import java.io.File
import java.io.RandomAccessFile

internal const val MAX_MESSAGING_FILES = 10
/** The largest file a message may carry, as the server and desktop have it. */
internal const val MESSAGING_FILE_LIMIT = 500L * 1024 * 1024
/** The largest file a message read may name: what the server took before the limit came down from 1 GiB. */
private const val MESSAGING_FILE_READ_LIMIT = 1024L * 1024 * 1024
internal const val MESSAGING_PHOTO_LIMIT = 50L * 1024 * 1024

enum class MessagingFileKind { Photo, Video, Document }

@Immutable
data class MessagingVariant(val digest: String, val mime: String, val width: Int, val height: Int, val size: Long, val thumbhash: String?) {
    companion object {
        internal fun parse(value: JsonElement?): MessagingVariant? {
            val o = value.obj ?: return null
            return MessagingVariant(
                o["digest"].str ?: return null, o["mime"].str ?: return null,
                o["width"].positiveInt ?: return null, o["height"].positiveInt ?: return null,
                o["size"].long?.takeIf { it in 1..MESSAGING_FILE_READ_LIMIT } ?: return null, o["thumbhash"].str,
            )
        }
    }
}

/** Server-processed file metadata. [digest] can differ from the digest of the original, picked bytes. */
@Immutable
data class MessagingFile(
    val digest: String,
    val name: String,
    val mime: String,
    val size: Long,
    val kind: MessagingFileKind,
    val width: Int? = null,
    val height: Int? = null,
    val thumbhash: String? = null,
    val durationMs: Long? = null,
    val preview: MessagingVariant? = null,
    val poster: MessagingVariant? = null,
    val pages: Int? = null,
    val codec: String? = null,
    val hasAudio: Boolean? = null,
    val animated: Boolean = false,
    /** It was sent as a sticker (happy-cluster's docs/stickers.md §2). */
    val sticker: StickerMark? = null,
) {
    companion object {
        /** [sticker] as the message its member just sent carries it, before the server answers. */
        fun of(sticker: Sticker) = MessagingFile(
            sticker.image.digest, "sticker.webp", "image/webp", sticker.image.size, MessagingFileKind.Photo,
            sticker.image.width, sticker.image.height, sticker.image.thumbhash, animated = sticker.image.animated, sticker = sticker.mark,
        )

        fun parse(value: JsonElement?): MessagingFile? {
            val o = value.obj ?: return null
            val kind = when (o["kind"].str) {
                "photo" -> MessagingFileKind.Photo
                "video" -> MessagingFileKind.Video
                "document" -> MessagingFileKind.Document
                else -> return null
            }
            val media = (if (kind == MessagingFileKind.Photo) o["photo"] else o["video"]).obj
            return MessagingFile(
                o["digest"].str ?: return null, o["name"].str ?: return null, o["mime"].str ?: return null,
                o["size"].long?.takeIf { it in 0..MESSAGING_FILE_READ_LIMIT } ?: return null, kind,
                media?.get("width").positiveInt, media?.get("height").positiveInt, media?.get("thumbhash").str,
                media?.get("durationMs").long, MessagingVariant.parse(media?.get("preview")), MessagingVariant.parse(media?.get("poster")),
                o["document"].obj?.get("pages").positiveInt, media?.get("codec").str, media?.get("hasAudio").bool,
                animated = o["animated"].bool == true || media?.get("animated").bool == true, sticker = StickerMark.parse(o["sticker"]),
            )
        }
    }
}

private val JsonElement?.positiveInt: Int? get() = long?.takeIf { it in 1..Int.MAX_VALUE.toLong() }?.toInt()

internal enum class MessagingFileVariant(val wire: String) { Preview("preview"), Poster("poster") }

/** The existing authenticated file lane, shared by the upload, poster, and media readers. */
internal class MessagingFiles(private val client: AgentClient) {
    val uploads = MessagingFileUploads { path, bytes, headers ->
        ClusterMessaging.refusals {
            try {
                client.sendBytes("PUT", path, bytes, headers)
            } catch (e: AgentApiException) {
                if (e.status == 408 || e.status == 429) throw MessagingException(MessagingRefusal.Offline)
                throw e
            }
        }
    }

    suspend fun download(channel: String, digest: String, variant: MessagingFileVariant? = null, range: LongRange? = null): TransportResponse {
        val selection = variant?.let { "?variant=${it.wire}" }.orEmpty()
        val path = "${ClusterMessaging.channelPath(channel)}/files/${AgentClient.escape(digest)}$selection"
        return ClusterMessaging.refusals {
            client.send("GET", path, headers = range?.let { mapOf("Range" to "bytes=${it.first}-${it.last}") }.orEmpty(),
                // A preview or a poster is a picture the server made to be drawn; the file itself may be anything.
                category = if (variant != null) RequestCategory.Picture else RequestCategory.File)
        }
    }
}

/** Uploads immutable staged bytes, always under their original SHA-256. A probe resumes without resending chunks. */
internal class MessagingFileUploads(
    private val request: suspend (path: String, bytes: ByteArray, headers: Map<String, String>) -> TransportResponse,
) {
    suspend fun upload(channel: String, file: File, digest: String, name: String, mime: String, progress: (Long) -> Unit): MessagingFile {
        val length = file.length()
        require(length in 0..MESSAGING_FILE_LIMIT)
        val path = "${uploadPath(channel, digest)}?name=${AgentClient.escape(name)}"
        val headers = mapOf("Content-Type" to mime)
        var held: List<LongRange>? = null
        var consecutiveFailures = 0
        while (true) {
            val before = held
            val start = before?.let { AttachmentUploads.firstMissing(it, length) }
            val answer = try {
                when {
                    length == 0L -> request(path, ByteArray(0), headers)
                    before == null || start == null -> request(path, ByteArray(0), headers + ("Content-Range" to "bytes */$length"))
                    else -> {
                        val end = minOf(start + AttachmentUploads.CHUNK, AttachmentUploads.nextHeld(before, start, length))
                        val bytes = RandomAccessFile(file, "r").use { input ->
                            check(input.length() == length)
                            ByteArray((end - start).toInt()).also { input.seek(start); input.readFully(it) }
                        }
                        val received = before.totalBytes()
                        withContext(BodyProgress { _, written -> progress((received + written).coerceAtMost(length)) }) {
                            request(path, bytes, headers + ("Content-Range" to "bytes $start-${end - 1}/$length"))
                        }
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: MessagingException) {
                if (e.refusal != MessagingRefusal.Offline || ++consecutiveFailures >= AttachmentUploads.MAX_FAILURES) throw e
                delay(1_000L * consecutiveFailures)
                held = null
                continue
            }
            val body = Json.parseToJsonElement(answer.text).obj ?: throw invalid()
            if (answer.status == 200) return (MessagingFile.parse(body["file"]) ?: throw invalid()).also { progress(length) }
            val upload = body["upload"].obj ?: throw invalid()
            if (answer.status != 202 || upload["digest"].str != digest || upload["total"].long != length) throw invalid()
            val ranges = upload["received"].arr?.map { entry ->
                val pair = entry.arr ?: throw invalid()
                val first = pair.getOrNull(0).long ?: throw invalid()
                val last = pair.getOrNull(1).long ?: throw invalid()
                if (pair.size != 2 || first < 0 || last < first || last >= length) throw invalid()
                first..last
            } ?: throw invalid()
            if (length == 0L || AttachmentUploads.firstMissing(ranges, length) == null ||
                start != null && AttachmentUploads.firstMissing(ranges, length) == start) throw invalid()
            if (start != null) consecutiveFailures = 0
            held = ranges
            progress(ranges.totalBytes().coerceAtMost(length))
        }
    }

    suspend fun poster(channel: String, digest: String, jpeg: ByteArray): MessagingFile =
        MessagingFile.parse(Json.parseToJsonElement(request("${uploadPath(channel, digest)}/poster", jpeg, mapOf("Content-Type" to "image/jpeg")).text).obj?.get("file"))
            ?: throw invalid()

    private fun uploadPath(channel: String, digest: String) = "${ClusterMessaging.channelPath(channel)}/uploads/${AgentClient.escape(digest)}"
    private fun List<LongRange>.totalBytes() = sumOf { it.last - it.first + 1 }
    private fun invalid() = MessagingException(MessagingRefusal.Failed)
}
