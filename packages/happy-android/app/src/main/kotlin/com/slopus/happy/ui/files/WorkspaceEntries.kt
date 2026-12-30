package com.slopus.happy.ui.files

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentCatalog
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.WorkspaceFiles
import com.slopus.happy.agent.string
import com.slopus.happy.text.Words
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject

/** The open agent connection's session, or null when it is gone (signed out, removed). */
@Composable
private fun rememberAgentSession(graph: AppGraph, connectionId: String): AgentSession? =
    remember(connectionId) { graph.agentSessions.session(connectionId) }

/** What the catalog calls [workspaceId]: its own name, or its project's. */
private fun AgentSession.workspaceName(workspaceId: String): String? {
    val catalog = catalog.value
    return (catalog.workspaces[workspaceId] ?: catalog.projects[workspaceId])?.string("name")?.takeIf { it.isNotBlank() }
}

/** [workspaceId]'s folders as the attach sheet's picker reads them, through this session. */
fun AgentSession.workspaceSource(workspaceId: String): WorkspaceSource {
    val files = WorkspaceFiles(client)
    return WorkspaceSource(workspaceName(workspaceId)) { path, cursor -> files.tree(workspaceId, path, cursor) }
}

/** The workspace [agentId] works in: home's catalog, else the agent itself (a hidden subagent isn't listed). */
private suspend fun AgentSession.workspaceOf(agentId: String): String =
    catalog.value.agent(agentId)?.workspaceId ?: readAgent(agentId)?.string("workspaceId") ?: throw AgentApiException(404, "not_found", null)

private suspend fun AgentSession.readAgent(agentId: String): JsonObject? {
    val body = AgentClient.json.parseToJsonElement(client.send("GET", "/v0/agents/${AgentClient.escape(agentId)}").text) as? JsonObject
    return body?.get("agent") as? JsonObject
}

/**
 * Where [workspaceId]'s files, or the files of the workspace [agentId] works
 * in, are read. Happy Cloud has no workspaces: there [workspaceId] names a
 * conversation (a bot's or task's id), and its root agent's files are read
 * on the computer it is on; with none attached, [WorkspaceFiles.NoCompute]
 * and nothing is asked.
 */
internal suspend fun AgentSession.filesAt(workspaceId: String?, agentId: String?): WorkspaceFiles.At {
    if (!client.cloud) return WorkspaceFiles.At.Workspace(workspaceId ?: workspaceOf(agentId!!))
    val id = workspaceId ?: agentId!!
    catalog.value.cloudFilesAt(id)?.let { return it }
    if (catalog.value.rootAgent(id) != null) throw WorkspaceFiles.NoCompute()
    // A hidden subagent isn't listed: its root agent is read from the agent itself.
    val agent = readAgent(id) ?: throw AgentApiException(404, "not_found", null)
    val root = agent.string("rootAgentId")?.takeIf { it != id }?.let { catalog.value.rootAgent(it) ?: readAgent(it) } ?: agent
    return AgentCatalog.cloudFilesOf(root) ?: throw WorkspaceFiles.NoCompute()
}

/** One folder of the workspace: a folder pushes the next, a file opens the viewer. */
@Composable
internal fun WorkspaceFilesEntry(graph: AppGraph, route: WorkspaceFilesRoute, nav: NavHostController) {
    val session = rememberAgentSession(graph, route.connectionId)
    val pages = remember(session, route.workspaceId) {
        val files = session?.let { WorkspaceFiles(it.client) }
        FolderPages { path, cursor -> session?.let { files?.tree(it.filesAt(route.workspaceId, null), path, cursor) } ?: throw IllegalStateException() }
    }
    val title = route.path.substringAfterLast('/').ifEmpty { session?.workspaceName(route.workspaceId) ?: stringResource(R.string.common_files) }
    FolderEntry(pages.takeIf { session != null }, route.path, title, onBack = { nav.popBackStack() }) { entry ->
        if (entry.directory) nav.navigate(WorkspaceFilesRoute(route.connectionId, route.workspaceId, entry.path))
        else nav.openWorkspaceFile(route.connectionId, entry.path, workspaceId = route.workspaceId)
    }
}

@Composable
internal fun FolderEntry(pages: FolderPages?, path: String, title: String, onBack: () -> Unit, onOpen: (WorkspaceFiles.Entry) -> Unit) {
    if (pages == null) {
        WorkspaceFilesScreen(title, WorkspaceFolder.State(loading = false, error = Words.ours(R.string.conversation_unavailable)), onBack, onOpen, {}, {})
        return
    }
    val scope = rememberCoroutineScope()
    val folder = remember(pages, path) { WorkspaceFolder(scope, pages, path) }
    LaunchedEffect(folder) { folder.open() }
    val state by folder.state.collectAsStateWithLifecycle()
    WorkspaceFilesScreen(
        title = title,
        state = state,
        onBack = onBack,
        onOpen = onOpen,
        onRetry = folder::open,
        onMore = folder::more,
    )
}

/**
 * One workspace file in the viewer (desktop's FilePreview): read through
 * the agent, then shown as text with its syntax, a picture, a recording, or
 * a Markdown document with its source a tab away; past the agent's size limit, said.
 * Once read, any file (one with no viewer too) can be saved to the phone
 * from the bar (desktop d122790d); a failed read offers Retry.
 */
@Composable
internal fun WorkspaceFileEntry(graph: AppGraph, route: WorkspaceFileRoute, onBack: () -> Unit) {
    val session = rememberAgentSession(graph, route.connectionId)
    var attempt by remember { mutableIntStateOf(0) }
    var bytes by remember(route) { mutableStateOf<ByteArray?>(null) }
    val load by produceState<FileLoad>(FileLoad.Loading, session, route, attempt) {
        value = FileLoad.Loading
        val live = session ?: run {
            value = FileLoad.Failed(Words.ours(R.string.conversation_unavailable))
            return@produceState
        }
        value = try {
            val file = WorkspaceFiles(live.client).read(live.filesAt(route.workspaceId, route.agentId), route.path)
            bytes = file.bytes
            withContext(Dispatchers.Default) { fileLoadOf(route.path, file.bytes) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            FileLoad.Failed(WorkspaceFolder.describe(e))
        }
    }
    val name = route.path.substringAfterLast('/').ifEmpty { route.path }
    val context = androidx.compose.ui.platform.LocalContext.current
    val read by rememberUpdatedState(bytes)
    val export = remember(route) { com.slopus.happy.ui.conversation.FileExport.ofBytes(context, "workspace-${route.path.hashCode()}", name) { read } }
    FileScreen(
        load,
        route.path,
        onBack,
        route.line,
        export = export.takeIf { bytes != null },
        onRetry = { attempt += 1 }.takeIf { session != null },
    )
}
