package com.slopus.happy.ui.messaging

import android.content.Context
import android.content.Intent
import android.media.MediaDataSource
import android.text.format.Formatter
import android.util.LruCache
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.core.content.FileProvider
import com.slopus.happy.R
import com.slopus.happy.artifacts.RangedSource
import com.slopus.happy.conversation.MediaFiles
import com.slopus.happy.conversation.ViewerItem
import com.slopus.happy.messaging.MessagingFile
import com.slopus.happy.messaging.MessagingFileKind
import com.slopus.happy.messaging.MessagingFileVariant
import com.slopus.happy.messaging.MessagingFiles
import com.slopus.happy.ui.conversation.ViewerSource
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import java.io.File

@Immutable
internal data class MessagingMediaItem(val key: String, val file: MessagingFile) {
    fun viewerItem() = ViewerItem(key, file.name, file.kind == MessagingFileKind.Video, file.width?.toFloat(), file.height?.toFloat(), file.thumbhash ?: file.poster?.thumbhash)
}

/** Keeps file requests authenticated without exposing bearer tokens to an image loader, player or share receiver. */
@Stable
internal class MessagingMediaAccess(private val client: MessagingFiles, private val channel: String, private val connection: String) {
    private val thumbnails = object : LruCache<String, ByteArray>(12 * 1024 * 1024) {
        override fun sizeOf(key: String, value: ByteArray): Int = value.size
    }

    val namespace get() = "$connection/$channel"

    suspend fun poster(file: MessagingFile): com.slopus.happy.ui.conversation.VideoPoster = withContext(Dispatchers.IO) {
        val frame = onMediaFailure<android.graphics.Bitmap?>(null) {
            thumbnail(file)?.let { android.graphics.BitmapFactory.decodeByteArray(it, 0, it.size) }
        }
        com.slopus.happy.ui.conversation.VideoPoster(frame, file.width?.toFloat(), file.height?.toFloat(), file.durationMs?.div(1000.0))
    }

    suspend fun thumbnail(file: MessagingFile): ByteArray? {
        val variant = when {
            file.kind == MessagingFileKind.Video && file.poster != null -> MessagingFileVariant.Poster
            file.kind == MessagingFileKind.Photo && file.preview != null -> MessagingFileVariant.Preview
            file.kind == MessagingFileKind.Photo -> null
            else -> return null
        }
        val key = "${file.digest}:${variant?.wire.orEmpty()}"
        return thumbnails.get(key) ?: client.download(channel, file.digest, variant).body.also { thumbnails.put(key, it) }
    }

    fun viewer(items: List<MessagingMediaItem>) = object : ViewerSource {
        override suspend fun bytes(key: String): ByteArray? = items.firstOrNull { it.key == key }?.file?.let {
            onMediaFailure(null) { client.download(channel, it.digest).body }
        }

        override fun video(key: String): MediaDataSource? = items.firstOrNull { it.key == key }?.file?.let { file ->
            RangedSource(file.size) { start, end -> runBlocking(Dispatchers.IO) { client.download(channel, file.digest, range = start..end) } }
        }

        override val shares = true

        override suspend fun shareable(key: String, directory: File): File? = items.firstOrNull { it.key == key }?.file?.let {
            stage(it, directory)
        }
    }

    /** Write to the app's existing FileProvider area a range at a time, keeping a 1 GiB file off the heap. */
    suspend fun stage(file: MessagingFile, directory: File): File = withContext(Dispatchers.IO) {
        val parent = File(directory, "messaging").apply { mkdirs() }
        val temp = File.createTempFile("file-", ".part", parent)
        try {
            val path = File(File(parent, temp.nameWithoutExtension).apply { mkdirs() }, MediaFiles.safeName(file.name, file.mime))
            if (file.size == 0L) client.download(channel, file.digest)
            temp.outputStream().use { output ->
                var position = 0L
                while (position < file.size) {
                    val end = minOf(position + 4L * 1024 * 1024, file.size) - 1
                    val answer = client.download(channel, file.digest, range = position..end)
                    check(answer.body.size.toLong() == end - position + 1 && (answer.status == 206 || position == 0L && end + 1 == file.size && answer.status == 200))
                    output.write(answer.body)
                    position = end + 1
                }
            }
            check(temp.renameTo(path))
            path
        } finally {
            temp.delete()
        }
    }
}

private suspend fun <T> onMediaFailure(fallback: T, block: suspend () -> T): T = try {
    block()
} catch (e: CancellationException) {
    throw e
} catch (_: Exception) {
    fallback
}

@Composable
internal fun channelFileDetail(file: MessagingFile): String {
    val size = Formatter.formatShortFileSize(LocalContext.current, file.size)
    val pages = file.pages?.let { pluralStringResource(R.plurals.messaging_attachment_pages, it, it) }
    return listOfNotNull(size, pages).joinToString(" · ")
}

@Composable
internal fun rememberChannelFileOpening(media: MessagingMediaAccess?, onError: (Int) -> Unit): ChannelFileOpening {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val error by androidx.compose.runtime.rememberUpdatedState(onError)
    return remember(context, scope, media) { ChannelFileOpening(context, scope, media) { error(it) } }
}

/** The message's shared document card opens the file; its message menu can share it. */
internal class ChannelFileOpening(
    private val context: Context,
    private val scope: kotlinx.coroutines.CoroutineScope,
    private val media: MessagingMediaAccess?,
    private val onError: (Int) -> Unit,
) {
    private val reading = androidx.compose.runtime.mutableStateMapOf<String, Boolean>()

    fun state(file: MessagingFile): com.slopus.happy.ui.conversation.MediaOpening? =
        if (reading[file.digest] == true) com.slopus.happy.ui.conversation.MediaOpening.Reading else null

    fun open(file: MessagingFile) = handOff(file, share = false)
    fun share(file: MessagingFile) = handOff(file, share = true)

    private fun handOff(file: MessagingFile, share: Boolean) {
        if (media == null || reading[file.digest] == true) return
        reading[file.digest] = true
        scope.launch {
            try {
                val staged = media.stage(file, File(context.cacheDir, MediaFiles.DIRECTORY))
                val uri = FileProvider.getUriForFile(context, "${context.packageName}.conversation.media", staged)
                val command = if (share) Intent(Intent.ACTION_SEND).setType(file.mime).putExtra(Intent.EXTRA_STREAM, uri)
                    .also { it.clipData = android.content.ClipData.newUri(context.contentResolver, file.name, uri) }
                else Intent(Intent.ACTION_VIEW).setDataAndType(uri, file.mime)
                command.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                context.startActivity((if (share) Intent.createChooser(command, null) else command).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                onError(R.string.messaging_error_failed)
            } finally {
                reading.remove(file.digest)
            }
        }
    }
}
