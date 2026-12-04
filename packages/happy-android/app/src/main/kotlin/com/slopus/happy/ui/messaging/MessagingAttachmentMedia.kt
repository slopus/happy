package com.slopus.happy.ui.messaging

import android.content.Context
import android.content.Intent
import android.media.MediaDataSource
import android.text.format.Formatter
import android.util.LruCache
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import com.slopus.happy.R
import com.slopus.happy.artifacts.RangedSource
import com.slopus.happy.artifacts.formatDuration
import com.slopus.happy.conversation.MediaFiles
import com.slopus.happy.conversation.ViewerItem
import com.slopus.happy.messaging.MessagingFile
import com.slopus.happy.messaging.MessagingFileKind
import com.slopus.happy.messaging.MessagingFileVariant
import com.slopus.happy.messaging.MessagingFiles
import com.slopus.happy.ui.components.HappyDropdownMenu
import com.slopus.happy.ui.components.HappyMenuItem
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.MaterialSymbols
import com.slopus.happy.ui.components.RemoteImage
import com.slopus.happy.ui.components.rememberThumbHash
import com.slopus.happy.ui.conversation.PictureViewer
import com.slopus.happy.ui.conversation.ViewerSource
import com.slopus.happy.ui.conversation.viewerOrigin
import com.slopus.happy.ui.theme.HappyTheme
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

    fun key(message: String, index: Int, file: MessagingFile) = "messaging:$connection:$channel:$message:$index:${file.digest}"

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

/** Photos form a two-column grid; videos and files have their own rows. Media sizes come from the server. */
@Composable
internal fun MessagingAttachments(messageId: String, files: List<MessagingFile>, media: MessagingMediaAccess?, onError: (Int) -> Unit) {
    if (files.isEmpty()) return
    val all = remember(messageId, files, media) { files.mapIndexed { index, file -> MessagingMediaItem(media?.key(messageId, index, file) ?: "$messageId:$index", file) } }
    val viewerItems = remember(all) { all.filter { it.file.kind != MessagingFileKind.Document } }
    var showing by remember(all) { mutableStateOf<MessagingMediaItem?>(null) }
    Column(Modifier.fillMaxWidth().padding(top = 4.dp).testTag("channel.attachments.$messageId"), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        val photos = all.filter { it.file.kind == MessagingFileKind.Photo }
        photos.chunked(2).forEach { row ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                row.forEach { item -> MessagingThumbnail(item, media, Modifier.weight(1f)) { if (media != null) showing = item } }
            }
        }
        all.filter { it.file.kind != MessagingFileKind.Photo }.forEach { item ->
            if (item.file.kind == MessagingFileKind.Video) MessagingThumbnail(item, media, Modifier.widthIn(max = 380.dp).fillMaxWidth()) { if (media != null) showing = item }
            else MessagingDocument(item.file, media, onError)
        }
    }
    val selected = showing
    if (selected != null && media != null) {
        val source = remember(media, viewerItems) { media.viewer(viewerItems) }
        PictureViewer(viewerItems.map { it.viewerItem() }, viewerItems.indexOf(selected), source, onClose = { showing = null })
    }
}

@Composable
private fun MessagingThumbnail(item: MessagingMediaItem, media: MessagingMediaAccess?, modifier: Modifier, open: () -> Unit) {
    val colors = HappyTheme.colors
    val file = item.file
    val variant = if (file.kind == MessagingFileKind.Video) file.poster else file.preview
    val hash = rememberThumbHash(variant?.thumbhash ?: file.thumbhash)
    val width = variant?.width ?: file.width ?: 16
    val height = variant?.height ?: file.height ?: 9
    val aspect = (width.toFloat() / height).coerceIn(0.6f, 3f)
    val bytes by produceState<ByteArray?>(null, item.key, variant?.digest, media) {
        value = onMediaFailure(null) { media?.thumbnail(file) }
    }
    val radius = 12.dp
    Box(modifier.aspectRatio(aspect).viewerOrigin(item.key, radius).clip(RoundedCornerShape(radius)).background(colors.surfaceHigh)
        .clickable(enabled = media != null, onClick = open).testTag("channel.media.${file.kind.name.lowercase()}"), contentAlignment = Alignment.Center) {
        RemoteImage(bytes, file.name, Modifier.matchParentSize(), contentScale = ContentScale.Crop, placeholder = hash, cacheKey = "${item.key}:thumb:${variant?.digest.orEmpty()}")
        if (file.kind == MessagingFileKind.Video) {
            Box(Modifier.size(42.dp).background(Color.Black.copy(alpha = .58f), CircleShape), contentAlignment = Alignment.Center) {
                androidx.compose.material3.Icon(MaterialSymbols.PlayArrow, contentDescription = null, modifier = Modifier.size(20.dp), tint = Color.White)
            }
            file.durationMs?.let { duration ->
                Text(formatDuration(duration / 1000.0), color = Color.White, style = ChannelSpec.quiet,
                    modifier = Modifier.align(Alignment.BottomEnd).padding(8.dp).background(Color.Black.copy(alpha = .66f), CircleShape).padding(horizontal = 6.dp, vertical = 2.dp))
            }
        }
    }
}

/** Document card: name, byte size and optional page count; an anchored Open / Share menu. */
@Composable
private fun MessagingDocument(file: MessagingFile, media: MessagingMediaAccess?, onError: (Int) -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val colors = HappyTheme.colors
    var menu by remember { mutableStateOf(false) }
    var reading by remember { mutableStateOf(false) }
    fun handOff(share: Boolean) {
        menu = false
        if (media == null || reading) return
        reading = true
        scope.launch {
            try {
                val staged = media.stage(file, File(context.cacheDir, MediaFiles.DIRECTORY))
                handOffMessagingDocument(context, staged, file.mime, share)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                onError(R.string.messaging_error_failed)
            } finally {
                reading = false
            }
        }
    }
    Box {
        Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).clip(RoundedCornerShape(12.dp)).background(colors.surfaceHigh)
            .clickable(enabled = media != null && !reading) { menu = true }.padding(horizontal = 12.dp, vertical = 8.dp).testTag("channel.document"),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Icon(Ionicon.DocumentOutline, 24.dp, colors.textSecondary)
            Column(Modifier.weight(1f)) {
                Text(file.name, style = ChannelSpec.body, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                val size = Formatter.formatShortFileSize(context, file.size)
                val pages = file.pages?.let { pluralStringResource(R.plurals.messaging_attachment_pages, it, it) }
                Text(if (reading) stringResource(R.string.messaging_attachment_opening) else listOfNotNull(size, pages).joinToString(" · "), color = colors.textSecondary, style = ChannelSpec.quiet)
            }
        }
        HappyDropdownMenu(menu, onDismissRequest = { menu = false }) {
            HappyMenuItem(stringResource(R.string.messaging_attachment_open), { handOff(false) })
            HappyMenuItem(stringResource(R.string.messaging_attachment_share), { handOff(true) })
        }
    }
}

private fun handOffMessagingDocument(context: Context, file: File, type: String, share: Boolean) {
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.conversation.media", file)
    val command = if (share) Intent(Intent.ACTION_SEND).setType(type).putExtra(Intent.EXTRA_STREAM, uri)
        .also { it.clipData = android.content.ClipData.newUri(context.contentResolver, file.name, uri) }
    else Intent(Intent.ACTION_VIEW).setDataAndType(uri, type)
    command.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    context.startActivity((if (share) Intent.createChooser(command, null) else command).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
}
