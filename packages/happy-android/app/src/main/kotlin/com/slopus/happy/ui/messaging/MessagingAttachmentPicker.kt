package com.slopus.happy.ui.messaging

import android.Manifest
import android.content.pm.PackageManager
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import com.slopus.happy.R
import com.slopus.happy.conversation.MediaFiles
import com.slopus.happy.messaging.MAX_MESSAGING_FILES
import com.slopus.happy.messaging.MessagingAttachmentDraft
import com.slopus.happy.messaging.MessagingDraftFile
import com.slopus.happy.ui.components.HappyDropdownMenu
import com.slopus.happy.ui.components.HappyMenuItem
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.theme.HappyTheme
import java.io.File

internal class MessagingPickers(val photos: () -> Unit, val camera: () -> Unit, val files: () -> Unit)

/** Pickers hand off their results synchronously to the connection-owned stage/upload queue. */
@Composable
internal fun rememberMessagingPickers(draft: MessagingAttachmentDraft, onError: (Int) -> Unit): MessagingPickers {
    val context = LocalContext.current
    val visual = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(MAX_MESSAGING_FILES)) { uris ->
        if (uris.size + draft.items.value.size > MAX_MESSAGING_FILES) onError(R.string.messaging_attachment_limit)
        draft.add(context, uris)
    }
    val documents = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        if (uris.size + draft.items.value.size > MAX_MESSAGING_FILES) onError(R.string.messaging_attachment_limit)
        draft.add(context, uris)
    }
    var cameraPath by rememberSaveable { mutableStateOf<String?>(null) }
    val capture = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { taken ->
        cameraPath?.let(::File)?.let { file ->
            if (taken) draft.add(context, listOf(Uri.fromFile(file)), cameraFile = file) else file.delete()
        }
        cameraPath = null
    }
    val launchCamera = {
        try {
            val dir = File(context.cacheDir, "${MediaFiles.DIRECTORY}/messaging-camera").apply { mkdirs() }
            val file = File.createTempFile("photo-", ".jpg", dir)
            cameraPath = file.absolutePath
            capture.launch(FileProvider.getUriForFile(context, "${context.packageName}.conversation.media", file))
        } catch (_: Exception) {
            cameraPath?.let { File(it).delete() }
            cameraPath = null
            onError(R.string.scan_camera_failed)
        }
    }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { allowed ->
        if (allowed) launchCamera() else onError(R.string.messaging_attachment_camera_denied)
    }
    return MessagingPickers(
        photos = { visual.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo)) },
        camera = {
            if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) launchCamera()
            else permission.launch(Manifest.permission.CAMERA)
        },
        files = { documents.launch(arrayOf("*/*")) },
    )
}

/** A composer-sized add button, with photo library, camera, and files in its anchored menu. */
@Composable
internal fun MessagingAttachButton(pickers: MessagingPickers, modifier: Modifier = Modifier) {
    var expanded by rememberSaveable { mutableStateOf(false) }
    val colors = HappyTheme.colors
    Box(modifier) {
        IconButton(onClick = { expanded = true }, modifier = Modifier.testTag("channel.attach")) {
            Icon(Ionicon.Add, 24.dp, colors.text, contentDescription = stringResource(R.string.attach_title))
        }
        HappyDropdownMenu(expanded, onDismissRequest = { expanded = false }) {
            HappyMenuItem(stringResource(R.string.image_upload_choose_from_library), { expanded = false; pickers.photos() })
            HappyMenuItem(stringResource(R.string.components_empty_main_screen_open_camera), { expanded = false; pickers.camera() })
            HappyMenuItem(stringResource(R.string.attach_files_browse), { expanded = false; pickers.files() })
        }
    }
}

/** One labelled progress bar or Retry per file, capped to 132 dp so the draft never displaces the transcript. */
@Composable
internal fun MessagingUploadList(files: List<MessagingDraftFile>, retry: (String) -> Unit, remove: (String) -> Unit) {
    if (files.isEmpty()) return
    val colors = HappyTheme.colors
    Column(Modifier.contentMaxWidth(LocalWindowLayout.current).fillMaxWidth().padding(horizontal = 16.dp).heightIn(max = 132.dp).verticalScroll(rememberScrollState())) {
        files.forEach { file ->
            Row(Modifier.fillMaxWidth().testTag("channel.upload.${file.id}"), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(file.name ?: stringResource(R.string.attach_title), color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (file.uploaded == null && file.failure == null) {
                        val fraction = file.fraction
                        if (fraction == null || fraction >= 1f) LinearProgressIndicator(Modifier.fillMaxWidth(), color = colors.text)
                        else LinearProgressIndicator(progress = { fraction }, modifier = Modifier.fillMaxWidth(), color = colors.text)
                    }
                    file.failure?.let { error ->
                        Text(contextResources().messagingRefusalText(error), color = colors.textDestructive, style = ChannelSpec.quiet)
                    }
                }
                if (file.failure != null && file.failure !is com.slopus.happy.messaging.MessagingRefusal.FileTooLarge) {
                    IconButton(onClick = { retry(file.id) }) {
                        Icon(Ionicon.Refresh, 20.dp, colors.text, contentDescription = stringResource(R.string.common_retry))
                    }
                }
                IconButton(onClick = { remove(file.id) }) {
                    Icon(Ionicon.Close, 20.dp, colors.textSecondary, contentDescription = stringResource(R.string.common_delete))
                }
            }
        }
    }
}

@Composable
private fun contextResources() = LocalContext.current.resources
