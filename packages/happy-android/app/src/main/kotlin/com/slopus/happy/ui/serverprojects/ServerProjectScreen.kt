package com.slopus.happy.ui.serverprojects

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.serverprojects.ServerProject
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.Screen
import com.slopus.happy.ui.components.StackHeader
import com.slopus.happy.ui.components.StatePage
import com.slopus.happy.ui.connection.ServerProjectMark
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.page
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.Serializable

/**
 * A Happy Cloud server's project's page (prototype, `happy://projects/<id>`
 * on a Happy Cloud server): its own tab type, opened from home's Projects
 * and from links. [name] titles it until it is read.
 */
@Serializable data class ServerProjectRoute(val connectionId: String, val id: String, val name: String = "")

object ServerProjectTags {
    const val HEADER = "serverProject.header"
    const val MARK = "serverProject.mark"
    const val NAME = "serverProject.name"
    const val OWNER = "serverProject.owner"
    const val EMPTY = "serverProject.empty"
    const val MISSING = "serverProject.missing"
}

object ServerProjectSpec {
    val mark = 72.dp
    val markRadius = 18.dp
    val top = 24.dp
    val gap = 12.dp
    val name = happyTextStyle(fontSize = 22, lineHeight = 28, weight = FontWeight.SemiBold)
    val owner = happyTextStyle(fontSize = 15, lineHeight = 20)
}

/** What the page shows: the project, or that it is being read, or that there is none to show. */
@Immutable
sealed interface ServerProjectState {
    data object Loading : ServerProjectState
    data object Missing : ServerProjectState
    data class Found(val project: ServerProject, val owner: String?) : ServerProjectState
}

fun NavGraphBuilder.serverProjectRoutes(graph: AppGraph, nav: NavHostController) {
    page<ServerProjectRoute> { entry ->
        val route = entry.toRoute<ServerProjectRoute>()
        ServerProjectPage(graph, route) { nav.popBackStack() }
    }
}

/**
 * The project over the open connection, live: as home's list has it (read
 * again on `projects.changed`), else read on its own; none where the server
 * shows no projects (its flag off: `404`) or has none by this ID.
 */
@Composable
fun ServerProjectPage(graph: AppGraph, route: ServerProjectRoute, onBack: () -> Unit) {
    val session = remember(route.connectionId) { graph.agentSessions.session(route.connectionId) }
    val store = session?.serverProjects
    if (store == null) {
        ServerProjectScreen(route.name, ServerProjectState.Missing, onBack)
        return
    }
    val projects by store.projects.collectAsStateWithLifecycle()
    val users by session.team.users.collectAsStateWithLifecycle()
    var read by remember(route.id) { mutableStateOf<ServerProjectState>(ServerProjectState.Loading) }
    val listed = projects?.firstOrNull { it.id == route.id }
    // One the list hasn't read (a link, or before the first read) is read on its own: a server with projects off answers 404.
    LaunchedEffect(route.id, listed == null) {
        if (listed != null) return@LaunchedEffect
        read = try {
            store.project(route.id)?.let { ServerProjectState.Found(it, null) } ?: ServerProjectState.Missing
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            ServerProjectState.Missing
        }
    }
    val project = listed ?: (read as? ServerProjectState.Found)?.project
    val state = when {
        project != null -> ServerProjectState.Found(project, project.ownerUserId?.let { users[it]?.name }?.takeIf { it.isNotBlank() })
        else -> read
    }
    ServerProjectScreen(route.name, state, onBack)
}

/**
 * A project's page: the bar's back and its name; under it, its avatar (72,
 * as a task's, Space's or channel's is drawn, else the placeholder its ID
 * picks), its name (22 semibold) and its owner, centred; then the empty body,
 * which says nothing is in it yet. [title] titles the bar until it is read.
 */
@Composable
fun ServerProjectScreen(title: String, state: ServerProjectState, onBack: () -> Unit) {
    val colors = HappyTheme.colors
    val untitled = stringResource(R.string.server_project_untitled)
    val name = (state as? ServerProjectState.Found)?.project?.name?.ifBlank { untitled } ?: title
    Screen(header = { StackHeader(name, onBack) }) {
        when (state) {
            ServerProjectState.Loading -> StatePage(title = null, body = null, busy = true)
            ServerProjectState.Missing -> StatePage(
                title = stringResource(R.string.server_project_missing_title),
                body = stringResource(R.string.server_project_missing_body),
                icon = Ionicon.FolderOpenOutline,
                tag = ServerProjectTags.MISSING,
            )
            is ServerProjectState.Found -> Column(Modifier.fillMaxSize()) {
                Column(
                    Modifier
                        .contentMaxWidth(LocalWindowLayout.current)
                        .fillMaxWidth()
                        .testTag(ServerProjectTags.HEADER)
                        .padding(start = 16.dp, end = 16.dp, top = ServerProjectSpec.top),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(ServerProjectSpec.gap),
                ) {
                    Box(Modifier.testTag(ServerProjectTags.MARK)) {
                        ServerProjectMark(state.project.id, state.project.icon, ServerProjectSpec.mark, ServerProjectSpec.markRadius)
                    }
                    Text(
                        state.project.name.ifBlank { untitled },
                        style = ServerProjectSpec.name,
                        color = colors.text,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.testTag(ServerProjectTags.NAME).semantics { heading() },
                    )
                    state.owner?.let { owner ->
                        Text(
                            stringResource(R.string.server_project_owner, owner),
                            style = ServerProjectSpec.owner,
                            color = colors.textSecondary,
                            textAlign = TextAlign.Center,
                            modifier = Modifier.testTag(ServerProjectTags.OWNER),
                        )
                    }
                }
                StatePage(
                    title = stringResource(R.string.server_project_empty_title),
                    body = stringResource(R.string.server_project_empty_body),
                    modifier = Modifier.weight(1f),
                    tag = ServerProjectTags.EMPTY,
                )
            }
        }
    }
}
