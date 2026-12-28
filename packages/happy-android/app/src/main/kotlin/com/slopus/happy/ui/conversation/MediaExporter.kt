package com.slopus.happy.ui.conversation

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.webkit.MimeTypeMap
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.foundation.layout.size
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.core.content.FileProvider
import com.slopus.happy.R
import com.slopus.happy.conversation.MediaExportAction
import com.slopus.happy.conversation.MediaFiles
import com.slopus.happy.ui.components.HappyDropdownMenu
import com.slopus.happy.ui.components.HappyMenuItem
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.MenuSpec
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

/**
 * Does a [MediaExportAction] with a whole file: [run]'s `stage` writes it
 * under the cache's media directory ([MediaFiles], the one the file
 * provider hands out), from the original bytes, never a thumbnail. Share
 * hands it to the share sheet; Save to Gallery and Save to Downloads copy
 * it into the phone's shared storage under a Happy folder (MediaStore,
 * which asks for nothing from Android 10; before that the storage
 * permission, asked for on the first save); Copy Image puts it on the
 * clipboard as a content URI other apps paste as a picture. A toast says
 * how a save or copy went (Android 13 and later say a copy themselves).
 */
@Stable
class MediaExporter internal constructor(
    private val context: Context,
    private val scope: CoroutineScope,
    private val text: MediaExportText,
    private val mayWrite: suspend () -> Boolean,
) {
    /** The key whose file is being read for an action, for its spinner; null when none is. */
    var working: String? by mutableStateOf(null)
        private set
    private var job: Job? = null

    /** Stages [key]'s file with [stage] and does [action] with it; a second action while one reads replaces it. */
    fun run(action: MediaExportAction, key: String, stage: suspend () -> File?) {
        job?.cancel()
        working = key
        job = scope.launch {
            try {
                val file = stage() ?: return@launch say(text.failed)
                when (action) {
                    MediaExportAction.Share -> share(file)
                    MediaExportAction.SaveToGallery, MediaExportAction.SaveToDownloads ->
                        if (!mayWrite()) say(text.denied)
                        else say(if (save(file, action)) (if (action == MediaExportAction.SaveToGallery) text.savedGallery else text.savedDownloads) else text.failed)
                    MediaExportAction.CopyImage -> {
                        copy(file)
                        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) say(text.copied)
                    }
                    MediaExportAction.CopyText -> {
                        copyText(file)
                        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) say(text.copiedText)
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // The reason never carries the file's own content.
                say(text.failed)
            } finally {
                if (working == key) working = null
            }
        }
    }

    private fun uri(file: File): Uri = FileProvider.getUriForFile(context, "${context.packageName}.conversation.media", file)

    private fun share(file: File) {
        val uri = uri(file)
        val send = Intent(Intent.ACTION_SEND).setType(mimeType(file)).putExtra(Intent.EXTRA_STREAM, uri)
            .also { it.clipData = ClipData.newUri(context.contentResolver, file.name, uri) }
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        context.startActivity(Intent.createChooser(send, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    private fun copy(file: File) {
        val clipboard = context.getSystemService(ClipboardManager::class.java) ?: error("No clipboard")
        clipboard.setPrimaryClip(ClipData.newUri(context.contentResolver, file.name, uri(file)))
    }

    /** [file]'s words on the clipboard, read as UTF-8. */
    private suspend fun copyText(file: File) {
        val words = withContext(Dispatchers.IO) { file.readText() }
        val clipboard = context.getSystemService(ClipboardManager::class.java) ?: error("No clipboard")
        clipboard.setPrimaryClip(ClipData.newPlainText(file.name, words))
    }

    /** [file] copied into shared storage under [MediaExportAction.folder]; false when it couldn't be. */
    private suspend fun save(file: File, action: MediaExportAction): Boolean = withContext(Dispatchers.IO) {
        val type = mimeType(file)
        val folder = MediaExportAction.folder(action, type)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val collection = when {
                action == MediaExportAction.SaveToDownloads -> MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                type.startsWith("video/") -> MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                else -> MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
            }
            val values = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, file.name)
                put(MediaStore.MediaColumns.MIME_TYPE, type)
                put(MediaStore.MediaColumns.RELATIVE_PATH, folder)
                put(MediaStore.MediaColumns.IS_PENDING, 1)
            }
            val resolver = context.contentResolver
            val target = resolver.insert(collection, values) ?: return@withContext false
            try {
                resolver.openOutputStream(target)?.use { out -> file.inputStream().use { it.copyTo(out) } } ?: error("Not writable")
                resolver.update(target, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
                true
            } catch (e: Exception) {
                resolver.delete(target, null, null)
                if (e is CancellationException) throw e
                false
            }
        } else {
            @Suppress("DEPRECATION")
            val directory = File(Environment.getExternalStoragePublicDirectory(folder.substringBefore('/')), MediaExportAction.APP_FOLDER)
            if (!directory.isDirectory && !directory.mkdirs()) return@withContext false
            val target = unused(directory, file.name)
            file.copyTo(target)
            MediaScannerConnection.scanFile(context, arrayOf(target.path), arrayOf(type), null)
            true
        }
    }

    private fun say(message: String) {
        Toast.makeText(context, message, Toast.LENGTH_SHORT).show()
    }

    companion object {
        /** [file]'s type, from its extension ([MediaFiles] always writes one). */
        fun mimeType(file: File): String =
            MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.extension.lowercase()) ?: "application/octet-stream"

        /** [name] in [directory], or "name (2).ext" and on where it is taken. */
        internal fun unused(directory: File, name: String): File {
            var candidate = File(directory, name)
            var number = 2
            val stem = name.substringBeforeLast('.', name)
            val extension = name.substringAfterLast('.', "").let { if (it.isEmpty()) "" else ".$it" }
            while (candidate.exists()) candidate = File(directory, "$stem (${number++})$extension")
            return candidate
        }
    }
}

internal data class MediaExportText(
    val savedGallery: String,
    val savedDownloads: String,
    val copied: String,
    val copiedText: String,
    val failed: String,
    val denied: String,
)

/** The exporter this screen uses; what it reads stops when the screen goes. */
@Composable
fun rememberMediaExporter(): MediaExporter {
    val context = LocalContext.current
    val resources = LocalResources.current
    val scope = rememberCoroutineScope()
    // Before Android 10 a save to shared storage needs the storage permission, asked for once it is wanted.
    val asking = remember { arrayOfNulls<CompletableDeferred<Boolean>>(1) }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        asking[0]?.complete(granted)
        asking[0] = null
    }
    return remember(context, scope) {
        MediaExporter(
            context = context,
            scope = scope,
            text = MediaExportText(
                savedGallery = resources.getString(R.string.media_export_saved_gallery),
                savedDownloads = resources.getString(R.string.media_export_saved_downloads),
                copied = resources.getString(R.string.media_export_copied),
                copiedText = resources.getString(R.string.media_export_copied_text),
                failed = resources.getString(R.string.media_export_failed),
                denied = resources.getString(R.string.media_export_denied),
            ),
            mayWrite = {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ||
                    context.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED
                ) {
                    true
                } else {
                    val answer = CompletableDeferred<Boolean>()
                    asking[0] = answer
                    permission.launch(Manifest.permission.WRITE_EXTERNAL_STORAGE)
                    answer.await()
                }
            },
        )
    }
}

object MediaExportTags {
    const val MENU = "mediaExport.menu"
    const val BUTTON = "mediaExport.button"
    fun item(action: MediaExportAction) = "mediaExport.${action.name}"
}

/**
 * The actions [offered] for one item, as a drop-down from what it is
 * anchored in: Share, Save to Gallery, Save to Downloads, Copy Image. A
 * pick closes it and runs the action on [exporter] with [stage].
 */
@Composable
fun MediaExportMenu(
    expanded: Boolean,
    onDismiss: () -> Unit,
    offered: List<MediaExportAction>,
    exporter: MediaExporter,
    key: String,
    /** What its message offers, first. */
    before: List<com.slopus.happy.ui.chat.CopyMenuAction> = emptyList(),
    stage: suspend () -> File?,
) {
    val colors = HappyTheme.colors
    HappyDropdownMenu(expanded = expanded, onDismissRequest = onDismiss, modifier = Modifier.testTag(MediaExportTags.MENU)) {
        for (action in before) {
            HappyMenuItem(action.label, { onDismiss(); action.onClick() }, Modifier.testTag(action.tag), leading = { Icon(action.icon, MenuSpec.icon, colors.text) })
        }
        for (action in offered) {
            val (label, icon) = when (action) {
                // The file itself, apart from the Share menu's link.
                MediaExportAction.Share -> stringResource(R.string.share_sheet_share_file) to Ionicon.Share
                MediaExportAction.SaveToGallery -> stringResource(R.string.media_export_save_gallery) to Ionicon.ImageOutline
                MediaExportAction.SaveToDownloads -> stringResource(R.string.media_export_save_downloads) to Ionicon.DownloadOutline
                MediaExportAction.CopyImage -> stringResource(R.string.media_export_copy_image) to Ionicon.CopyOutline
                MediaExportAction.CopyText -> stringResource(R.string.media_export_copy_text) to Ionicon.CopyOutline
            }
            HappyMenuItem(
                label = label,
                onClick = {
                    onDismiss()
                    exporter.run(action, key, stage)
                },
                leading = { Icon(icon, MenuSpec.icon, colors.text) },
                modifier = Modifier.testTag(MediaExportTags.item(action)),
            )
        }
    }
}

/**
 * One file as every header and top bar offers it: its name and type, which
 * decide what the menu holds ([MediaExportAction.offered]), and how its whole
 * bytes are written under the media directory ([stage]).
 */
class FileExport(val key: String, val name: String, val mimeType: String?, val video: Boolean = false, val stage: suspend () -> File?) {
    val offered: List<MediaExportAction> get() = MediaExportAction.offered(mimeType, video, name)

    companion object {
        /** [name]'s [bytes], read when an action asks, written as [name] (its type from its extension). */
        fun ofBytes(context: Context, key: String, name: String, mimeType: String? = null, bytes: suspend () -> ByteArray?): FileExport {
            val type = mimeType ?: MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase())
            return FileExport(key, name, type, stage = {
                val read = bytes() ?: return@FileExport null
                withContext(Dispatchers.IO) {
                    MediaFiles.stage(context.cacheDir, key, com.slopus.happy.conversation.MediaItem("file", name, type ?: "application/octet-stream"), read)
                }
            })
        }
    }
}

/**
 * The share glyph in a header or a viewer's corner, the one place a file's
 * actions are reached from on every screen: a tap opens [MediaExportMenu]
 * under it; a spinner stands in while the file is read for an action.
 */
@Composable
fun MediaExportButton(
    export: FileExport,
    modifier: Modifier = Modifier,
    tint: androidx.compose.ui.graphics.Color = HappyTheme.colors.text,
    tag: String = MediaExportTags.BUTTON,
    /** What the message the file is in offers, first. */
    before: List<com.slopus.happy.ui.chat.CopyMenuAction> = emptyList(),
) {
    val exporter = rememberMediaExporter()
    var open by remember { mutableStateOf(false) }
    androidx.compose.foundation.layout.Box(modifier) {
        androidx.compose.material3.IconButton(
            onClick = { if (exporter.working == null) open = true },
            modifier = Modifier.size(48.dp).testTag(tag),
        ) {
            if (exporter.working != null) {
                com.slopus.happy.ui.components.PageProgressIndicator(Modifier.size(20.dp), color = tint, strokeWidth = 2.dp)
            } else {
                Icon(Ionicon.Share, 24.dp, tint, contentDescription = stringResource(R.string.media_export_actions))
            }
        }
        MediaExportMenu(open, { open = false }, export.offered, exporter, export.key, before, stage = export.stage)
    }
}

/** Where a staged file goes: the cache's media directory, which the file provider shares. */
internal fun mediaDirectory(context: Context): File = File(context.cacheDir, MediaFiles.DIRECTORY)
