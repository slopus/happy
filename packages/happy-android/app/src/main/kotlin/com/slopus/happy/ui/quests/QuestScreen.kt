package com.slopus.happy.ui.quests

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
import com.slopus.happy.quests.Quest
import com.slopus.happy.quests.QuestsStore
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.Screen
import com.slopus.happy.ui.components.StackHeader
import com.slopus.happy.ui.components.StatePage
import com.slopus.happy.ui.connection.QuestMark
import com.slopus.happy.ui.connection.retired
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.page
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * A Happy Cloud server's quest's page (prototype, `happy://quests/<id>`
 * on a Happy Cloud server): its own tab type, opened from the Quests
 * page ([QuestsRoute]), its tab, search and links. [name] titles it until it is read.
 */
@Serializable data class QuestRoute(val connectionId: String, val id: String, val name: String = "")

/**
 * The quest page's route of builds before quests had their name, under the serial name they saved,
 * kept so their back stacks restore ([com.slopus.happy.ui.connection.retired]). Never change it.
 */
@Serializable
@SerialName("com.slopus.happy.ui.serverprojects.ServerProjectRoute")
data class QuestBeforeRenameRoute(val connectionId: String, val id: String, val name: String = "")

object QuestTags {
    const val HEADER = "quest.header"
    const val MARK = "quest.mark"
    const val NAME = "quest.name"
    const val OWNER = "quest.owner"
    const val EMPTY = "quest.empty"
    const val MISSING = "quest.missing"
}

object QuestSpec {
    val mark = 72.dp
    val markRadius = 18.dp
    val top = 24.dp
    val gap = 12.dp
    val name = happyTextStyle(fontSize = 22, lineHeight = 28, weight = FontWeight.SemiBold)
    val owner = happyTextStyle(fontSize = 15, lineHeight = 20)
}

/**
 * Edit name and icon… on [quest], its owner's: the picker every task, Space and channel has
 * ([com.slopus.happy.ui.connection.EntityIconPicker]), its name put by `PATCH /v0/quests/:id`
 * and its avatar by `PUT|DELETE /v0/quests/:id/avatar`. Nothing changes until the server answers.
 */
fun editQuest(edits: com.slopus.happy.ui.connection.EntityAvatarEdits, store: QuestsStore, quest: Quest) {
    edits.edit(
        com.slopus.happy.ui.connection.EntityIconTarget(quest.id, quest.name, quest.icon) { size, radius -> QuestMark(quest.id, null, size, radius) },
        change = { store.setAvatar(quest.id, it) },
        rename = { store.rename(quest.id, it) },
    )
}

/** What the page shows: the quest, or that it is being read, or that there is none to show. */
@Immutable
sealed interface QuestState {
    data object Loading : QuestState
    data object Missing : QuestState
    data class Found(val quest: Quest, val owner: String?) : QuestState
}

fun NavGraphBuilder.questRoutes(graph: AppGraph, nav: NavHostController) {
    page<QuestsRoute> { entry -> QuestsPage(graph, nav, entry) }
    page<QuestRoute> { entry ->
        val route = entry.toRoute<QuestRoute>()
        QuestPage(graph, route) { nav.popBackStack() }
    }
    retired<QuestBeforeRenameRoute>(nav)
}

/**
 * The quest over the open connection, live: as the Quests page's list has it (read
 * again on `quests.changed`), else read on its own; none where the server
 * shows no quests (its flag off: `404`) or has none by this ID.
 */
@Composable
fun QuestPage(graph: AppGraph, route: QuestRoute, onBack: () -> Unit) {
    val session = remember(route.connectionId) { graph.agentSessions.session(route.connectionId) }
    val store = session?.quests
    if (store == null) {
        QuestScreen(route.name, QuestState.Missing, onBack)
        return
    }
    val quests by store.quests.collectAsStateWithLifecycle()
    val users by session.team.users.collectAsStateWithLifecycle()
    // Its owner renames it and changes its icon from the bar's menu.
    val edits = com.slopus.happy.ui.connection.rememberEntityAvatarEdits(session)
    val me = session.catalog.collectAsStateWithLifecycle().value.userId
    var read by remember(route.id) { mutableStateOf<QuestState>(QuestState.Loading) }
    val listed = quests?.firstOrNull { it.id == route.id }
    // One the list hasn't read (a link, or before the first read) is read on its own: a server with quests off answers 404.
    LaunchedEffect(route.id, listed == null) {
        if (listed != null) return@LaunchedEffect
        read = try {
            store.quest(route.id)?.let { QuestState.Found(it, null) } ?: QuestState.Missing
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            QuestState.Missing
        }
    }
    val quest = listed ?: (read as? QuestState.Found)?.quest
    val state = when {
        quest != null -> QuestState.Found(quest, quest.ownerUserId?.let { users[it]?.name }?.takeIf { it.isNotBlank() })
        else -> read
    }
    val editable = listed != null && listed.ownerUserId != null && listed.ownerUserId == me
    QuestScreen(route.name, state, onBack, onEdit = if (editable && listed != null) ({ editQuest(edits, store, listed) }) else null)
}

/**
 * A quest's page: the bar's back and its name; under it, its avatar (72,
 * as a task's, Space's or channel's is drawn, else the placeholder its ID
 * picks), its name (22 semibold) and its owner, centred; then the empty body,
 * which says nothing is in it yet. Its owner's bar has a menu with Edit name and icon ([onEdit]). [title] titles the bar until it is read.
 */
@Composable
fun QuestScreen(title: String, state: QuestState, onBack: () -> Unit, onEdit: (() -> Unit)? = null) {
    val colors = HappyTheme.colors
    val untitled = stringResource(R.string.quest_untitled)
    val name = (state as? QuestState.Found)?.quest?.name?.ifBlank { untitled } ?: title
    Screen(header = {
        StackHeader(name, onBack) {
            if (onEdit != null) {
                var menu by remember { mutableStateOf(false) }
                Box {
                    com.slopus.happy.ui.connection.BarIconButton(Ionicon.EllipsisVertical, stringResource(R.string.cloud_team_more), { menu = true })
                    com.slopus.happy.ui.components.HappyDropdownMenu(menu, { menu = false }) {
                        com.slopus.happy.ui.components.HappyMenuItem(stringResource(R.string.entity_icon_edit), { menu = false; onEdit() })
                    }
                }
            }
        }
    }) {
        when (state) {
            QuestState.Loading -> StatePage(title = null, body = null, busy = true)
            QuestState.Missing -> StatePage(
                title = stringResource(R.string.quest_missing_title),
                body = stringResource(R.string.quest_missing_body),
                icon = Ionicon.FolderOpenOutline,
                tag = QuestTags.MISSING,
            )
            is QuestState.Found -> Column(Modifier.fillMaxSize()) {
                Column(
                    Modifier
                        .contentMaxWidth(LocalWindowLayout.current)
                        .fillMaxWidth()
                        .testTag(QuestTags.HEADER)
                        .padding(start = 16.dp, end = 16.dp, top = QuestSpec.top),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(QuestSpec.gap),
                ) {
                    Box(Modifier.testTag(QuestTags.MARK)) {
                        QuestMark(state.quest.id, state.quest.icon, QuestSpec.mark, QuestSpec.markRadius)
                    }
                    Text(
                        state.quest.name.ifBlank { untitled },
                        style = QuestSpec.name,
                        color = colors.text,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.testTag(QuestTags.NAME).semantics { heading() },
                    )
                    state.owner?.let { owner ->
                        Text(
                            stringResource(R.string.quest_owner, owner),
                            style = QuestSpec.owner,
                            color = colors.textSecondary,
                            textAlign = TextAlign.Center,
                            modifier = Modifier.testTag(QuestTags.OWNER),
                        )
                    }
                }
                StatePage(
                    title = stringResource(R.string.quest_empty_title),
                    body = stringResource(R.string.quest_empty_body),
                    modifier = Modifier.weight(1f),
                    tag = QuestTags.EMPTY,
                )
            }
        }
    }
}
