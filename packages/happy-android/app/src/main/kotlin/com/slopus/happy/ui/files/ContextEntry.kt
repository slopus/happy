package com.slopus.happy.ui.files

import android.webkit.MimeTypeMap
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.ContextFiles
import com.slopus.happy.conversation.MediaFiles
import com.slopus.happy.text.Words
import com.slopus.happy.ui.conversation.FileExport
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

/** Only the storage root has a localized name. A child named `context` keeps its own name. */
@Composable
internal fun ContextRoute.title(): String =
    if (path == ContextFiles.ROOT) stringResource(R.string.common_files) else path.substringAfterLast('/')

internal val ContextRoute.displayPath: String get() = path.removePrefix("${ContextFiles.ROOT}/")

/** The existing folder and read-only file screens, using the conversation's Cloud storage only. */
@Composable
internal fun ContextEntry(graph: AppGraph, route: ContextRoute, nav: NavHostController) {
    val files = remember(route) {
        graph.agentSessions.session(route.connectionId)?.client?.takeIf { it.cloud }?.let { ContextFiles(it, route.agentId) }
    }
    if (route.directory) {
        val pages = remember(files) { files?.let { FolderPages(it::tree) } }
        FolderEntry(pages, route.path, route.title(), onBack = { nav.popBackStack() }) { entry ->
            nav.navigate(route.copy(path = entry.path, directory = entry.directory))
        }
        return
    }
    val context = LocalContext.current
    var attempt by remember { mutableIntStateOf(0) }
    val shown by produceState(ContextPreview(FileLoad.Loading), files, route, attempt) {
        value = ContextPreview(FileLoad.Loading)
        value = try {
            if (files == null) ContextPreview(FileLoad.Failed(Words.ours(R.string.conversation_unavailable)))
            else withContext(Dispatchers.IO) { files.preview(route.path, context.cacheDir) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            ContextPreview(FileLoad.Failed(WorkspaceFolder.describe(e)))
        }
    }
    FileScreen(shown.load, route.path, onBack = { nav.popBackStack() }, title = route.title(), displayPath = route.displayPath, export = shown.export, onRetry = { attempt++ })
}

internal class ContextPreview(val load: FileLoad, val export: FileExport? = null)

/** Keep one complete, uniquely staged copy. A retry or another task with the same filename can't replace a shared file. */
internal suspend fun ContextFiles.preview(path: String, cache: File): ContextPreview {
    val name = path.substringAfterLast('/')
    val type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase())
    val key = "context-${AgentClient.newId()}"
    val directory = File(File(cache, MediaFiles.DIRECTORY), key).apply { mkdirs() }
    val file = File(directory, MediaFiles.safeName(name, type ?: "application/octet-stream"))
    try {
        file.outputStream().use { download(path, it) }
        val load = when {
            name.endsWith(".pdf", ignoreCase = true) -> FileLoad.Pdf(file)
            file.length() > 25L * 1024 * 1024 -> FileLoad.Binary
            else -> fileLoadOf(path, file.readBytes())
        }
        return ContextPreview(load, FileExport(key, name, type) { file })
    } catch (e: Exception) {
        file.delete()
        directory.delete()
        throw e
    }
}
