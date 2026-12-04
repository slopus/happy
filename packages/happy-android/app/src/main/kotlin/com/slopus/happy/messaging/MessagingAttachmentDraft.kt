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
)

/** Connection-owned, like the other long uploads: no activity, page, or foreground stream owns these jobs. */
internal class MessagingAttachmentDraft(
    private val channel: String,
    private val uploads: MessagingFileUploads,
    private val scope: CoroutineScope,
    private val permits: Semaphore,
) {
    private data class Local(val directory: File, val uri: Uri, val cameraFile: File?, val context: Context) {
        val file = File(directory, "picked")
        var name: String? = null
        var mime = "application/octet-stream"
        var digest: String? = null
        var job: Job? = null
    }

    private val state = MutableStateFlow<List<MessagingDraftFile>>(emptyList())
    val items = state.asStateFlow()
    private val locals = HashMap<String, Local>()

    @Synchronized
    fun add(context: Context, uris: List<Uri>, cameraFile: File? = null) {
        val accepted = uris.take(MAX_MESSAGING_FILES - state.value.size)
        if (accepted.isEmpty()) {
            cameraFile?.delete()
            return
        }
        for (uri in accepted) {
            val id = AgentClient.newId()
            val local = Local(File(context.cacheDir, "messaging-uploads/$id"), uri, cameraFile, context.applicationContext)
            locals[id] = local
            state.update { it + MessagingDraftFile(id) }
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
        local.cameraFile?.delete()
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
                    if (file.kind == MessagingFileKind.Video && file.poster == null) {
                        // Unreadable frames don't stop an otherwise valid video. A failed poster PUT can be retried.
                        videoPoster(local.file)?.let { file = uploads.poster(channel, digest, it) }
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
        local.mime = if (local.cameraFile != null) "image/jpeg" else resolver.getType(local.uri) ?: "application/octet-stream"
        val name = local.cameraFile?.name ?: resolver.query(local.uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
            if (it.moveToFirst()) it.getString(0) else null
        } ?: local.uri.lastPathSegment.orEmpty()
        local.name = safeAttachmentName(name)
        change(id) { it.copy(name = local.name) }
        val max = if (local.mime.startsWith("image/")) MESSAGING_PHOTO_LIMIT else MESSAGING_FILE_LIMIT
        val coroutine = currentCoroutineContext()
        try {
            local.directory.mkdirs()
            val source = local.cameraFile?.inputStream() ?: checkNotNull(resolver.openInputStream(local.uri))
            source.use { input ->
                local.file.outputStream().use { output ->
                    val buffer = ByteArray(256 * 1024)
                    var total = 0L
                    while (true) {
                        coroutine.ensureActive()
                        val count = input.read(buffer)
                        if (count < 0) break
                        total += count
                        if (total > max) throw MessagingException(MessagingRefusal.FileTooLarge(max))
                        output.write(buffer, 0, count)
                    }
                }
            }
        } catch (e: Exception) {
            local.file.delete()
            throw e
        }
        local.digest = "sha256:${AttachmentUploads.digest(local.file)}"
        local.cameraFile?.delete()
    }

    private fun videoPoster(file: File): ByteArray? = runCatching {
        val reader = MediaMetadataRetriever()
        try {
            reader.setDataSource(file.absolutePath)
            val w = reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 960
            val h = reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 540
            val angle = reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
            val (width, height) = if (angle % 180 == 0) w to h else h to w
            val scale = minOf(1.0, 960.0 / maxOf(width, height, 1))
            val targetW = (width * scale).toInt().coerceAtLeast(1)
            val targetH = (height * scale).toInt().coerceAtLeast(1)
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
