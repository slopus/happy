package com.slopus.happy.messaging

import android.content.Context
import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.attachments.safeAttachmentName
import com.slopus.happy.attachments.AttachmentPreview
import com.slopus.happy.conversation.AttachmentUploads
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import java.io.ByteArrayOutputStream
import java.io.File

@Immutable
internal data class MessagingDraftFile(
    val id: String,
    val name: String? = null,
    val fraction: Float? = null,
    val uploaded: MessagingFile? = null,
    val failure: MessagingRefusal? = null,
    val preview: AttachmentPreview? = null,
)

/** Connection-owned, like the other long uploads: no activity, page, or foreground stream owns these jobs. */
internal class MessagingAttachmentDraft(
    private val channel: String,
    private val uploads: MessagingFileUploads,
    private val scope: CoroutineScope,
    private val permits: Semaphore,
) {
    private data class Local(val directory: File, val uri: Uri, val context: Context, val staged: AttachmentPreview? = null) {
        val file = staged?.let { Uri.parse(it.uri).path?.let(::File) } ?: File(directory, "picked")
        var name: String? = null
        var mime = "application/octet-stream"
        var digest: String? = null
        var job: Job? = null
    }

    private val state = MutableStateFlow<List<MessagingDraftFile>>(emptyList())
    val items = state.asStateFlow()
    private val locals = HashMap<String, Local>()
    /** The posters of the last recordings picked here, by digest: a message the server refuses for one sends it again. */
    private val posters = LinkedHashMap<String, ByteArray>()

    @Synchronized
    fun poster(digest: String): ByteArray? = posters[digest]

    @Synchronized
    private fun keepPoster(digest: String, jpeg: ByteArray) {
        posters.remove(digest)
        posters[digest] = jpeg
        while (posters.size > POSTERS_KEPT) posters.remove(posters.keys.first())
    }

    @Synchronized
    fun add(context: Context, uris: List<Uri>, staged: List<AttachmentPreview> = emptyList()) {
        val accepted = (staged.map { Uri.parse(it.uri) to it } + uris.map { it to null }).take(MAX_MESSAGING_FILES - state.value.size)
        for ((uri, preview) in accepted) {
            val id = preview?.id ?: AgentClient.newId()
            val local = Local(File(context.cacheDir, "messaging-uploads/$id"), uri, context.applicationContext, preview)
            locals[id] = local
            state.update { it + MessagingDraftFile(id, name = preview?.name, preview = preview) }
            start(id, local)
        }
    }

    @Synchronized
    fun retry(id: String) {
        val local = locals[id] ?: return
        if (state.value.none { it.id == id && it.failure != null }) return
        change(id) { it.copy(failure = null, fraction = null) }
        start(id, local)
    }

    @Synchronized
    fun remove(id: String) {
        state.update { entries -> entries.filterNot { it.id == id } }
        val local = locals.remove(id) ?: return
        val job = local.job
        if (job == null) clean(local) else {
            job.invokeOnCompletion { clean(local) }
            job.cancel()
        }
    }

    /** `null` means a pick is still transferring or needs attention. */
    @Synchronized
    fun takeReady(): List<MessagingFile>? {
        val current = state.value
        val uploaded = current.map { it.uploaded ?: return null }
        current.forEach { remove(it.id) }
        return uploaded
    }

    @Synchronized
    fun clear() {
        state.value.forEach { remove(it.id) }
    }

    private fun clean(local: Local) {
        local.directory.deleteRecursively()
        if (local.staged != null) {
            local.file.delete()
            local.file.parentFile?.delete() // attachment staging gives each pick its own directory
        }
    }

    private fun change(id: String, transform: (MessagingDraftFile) -> MessagingDraftFile) {
        state.update { entries -> entries.map { if (it.id == id) transform(it) else it } }
    }

    private fun start(id: String, local: Local) {
        val prior = local.job
        local.job = scope.launch(start = CoroutineStart.LAZY) {
            try {
                prior?.join()
                permits.withPermit {
                    if (local.digest == null) stage(id, local)
                    val digest = checkNotNull(local.digest)
                    val size = local.file.length().coerceAtLeast(1)
                    var file = uploads.upload(channel, local.file, digest, checkNotNull(local.name), local.mime) { sent ->
                        change(id) { it.copy(fraction = (sent.toFloat() / size).coerceIn(0f, 1f)) }
                    }
                    if (file.kind == MessagingFileKind.Video) {
                        // The server takes no recording without its poster: a frame of it, upright, or a plain one
                        // of its shape where no frame can be read. A failed poster PUT fails the pick, which can be retried.
                        val poster = videoPoster(local.file) ?: plainPoster(local.file)
                        keepPoster(digest, poster)
                        if (file.poster == null) file = uploads.poster(channel, digest, poster)
                    }
                    change(id) { it.copy(uploaded = file, fraction = 1f) }
                }
            } catch (e: CancellationException) {
                clean(local)
                throw e
            } catch (e: MessagingException) {
                change(id) { it.copy(failure = e.refusal) }
            } catch (_: Exception) {
                change(id) { it.copy(failure = MessagingRefusal.Failed) }
            }
        }.also(Job::start)
    }

    private suspend fun stage(id: String, local: Local) {
        val resolver = local.context.contentResolver
        local.mime = local.staged?.mimeType ?: resolver.getType(local.uri) ?: "application/octet-stream"
        val name = local.staged?.name ?: resolver.query(local.uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
            if (it.moveToFirst()) it.getString(0) else null
        } ?: local.uri.lastPathSegment.orEmpty()
        local.name = safeAttachmentName(name)
        change(id) { it.copy(name = local.name) }
        val photo = local.mime.startsWith("image/")
        val max = if (photo) MESSAGING_PHOTO_LIMIT else MESSAGING_FILE_LIMIT
        if (local.staged != null) {
            check(local.file.isFile)
            if (local.file.length() > max) throw MessagingException(MessagingRefusal.FileTooLarge(max, photo))
            local.digest = "sha256:${AttachmentUploads.digest(local.file)}"
            return
        }
        val coroutine = currentCoroutineContext()
        try {
            local.directory.mkdirs()
            val source = checkNotNull(resolver.openInputStream(local.uri))
            source.use { input ->
                local.file.outputStream().use { output ->
                    val buffer = ByteArray(256 * 1024)
                    var total = 0L
                    while (true) {
                        coroutine.ensureActive()
                        val count = input.read(buffer)
                        if (count < 0) break
                        total += count
                        if (total > max) throw MessagingException(MessagingRefusal.FileTooLarge(max, photo))
                        output.write(buffer, 0, count)
                    }
                }
            }
        } catch (e: Exception) {
            local.file.delete()
            throw e
        }
        local.digest = "sha256:${AttachmentUploads.digest(local.file)}"
        change(id) { row ->
            row.copy(preview = AttachmentPreview(id, Uri.fromFile(local.file).toString(), 0, 0, local.mime, local.file.length(), checkNotNull(local.name)))
        }
    }

    /** A dark frame of [file]'s upright shape (16:9 where it states none), for a recording no frame can be read from. */
    private fun plainPoster(file: File): ByteArray {
        val (width, height) = runCatching {
            val reader = MediaMetadataRetriever()
            try {
                reader.setDataSource(file.absolutePath)
                posterSize(
                    reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull(),
                    reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull(),
                    reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull(),
                )
            } finally {
                reader.release()
            }
        }.getOrElse { posterSize(null, null, null) }
        return plainPoster(width to height)
    }

    private companion object {
        const val POSTERS_KEPT = 8
    }

    private fun videoPoster(file: File): ByteArray? = runCatching {
        val reader = MediaMetadataRetriever()
        try {
            reader.setDataSource(file.absolutePath)
            val (targetW, targetH) = posterSize(
                reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull(),
                reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull(),
                reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull(),
            )
            val bitmap = if (Build.VERSION.SDK_INT >= 27) {
                reader.getScaledFrameAtTime(-1L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, targetW, targetH)
            } else {
                reader.getFrameAtTime(-1L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)?.let { frame ->
                    Bitmap.createScaledBitmap(frame, targetW, targetH, true).also { if (it != frame) frame.recycle() }
                }
            } ?: return@runCatching null
            try {
                ByteArrayOutputStream().use { out ->
                    if (bitmap.compress(Bitmap.CompressFormat.JPEG, 85, out) && out.size() in 1..(5 * 1024 * 1024)) out.toByteArray() else null
                }
            } finally {
                bitmap.recycle()
            }
        } finally {
            reader.release()
        }
    }.getOrNull()
}

/** A dark JPEG [size] pixels: the poster of a recording no frame can be read from. */
internal fun plainPoster(size: Pair<Int, Int>): ByteArray {
    val bitmap = Bitmap.createBitmap(size.first, size.second, Bitmap.Config.ARGB_8888)
    try {
        bitmap.eraseColor(0xFF1C1C1E.toInt())
        return ByteArrayOutputStream().also { bitmap.compress(Bitmap.CompressFormat.JPEG, 85, it) }.toByteArray()
    } finally {
        bitmap.recycle()
    }
}

/**
 * A poster's pixels for a recording [width] by [height] as stored, turned
 * [rotation] degrees when played: upright (a phone's portrait recording is
 * stored on its side), its longer side 960 at most; 960 by 540 where no size
 * is stated.
 */
internal fun posterSize(width: Int?, height: Int?, rotation: Int?): Pair<Int, Int> {
    val w = width?.takeIf { it > 0 } ?: 960
    val h = height?.takeIf { it > 0 } ?: 540
    val (uprightW, uprightH) = if ((rotation ?: 0) % 180 == 0) w to h else h to w
    val scale = minOf(1.0, 960.0 / maxOf(uprightW, uprightH, 1))
    return (uprightW * scale).toInt().coerceAtLeast(1) to (uprightH * scale).toInt().coerceAtLeast(1)
}
