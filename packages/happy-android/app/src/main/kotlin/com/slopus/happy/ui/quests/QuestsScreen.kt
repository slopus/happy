package com.slopus.happy.ui.quests

import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.quests.Quest
import com.slopus.happy.ui.cards.CardListSpec
import com.slopus.happy.ui.cards.CardRow
import com.slopus.happy.ui.components.HomeCardPlace
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.Item
import com.slopus.happy.ui.components.ItemGroup
import com.slopus.happy.ui.components.ItemList
import com.slopus.happy.ui.components.Screen
import com.slopus.happy.ui.components.StackHeader
import com.slopus.happy.ui.components.StateArt
import com.slopus.happy.ui.components.StatePage
import com.slopus.happy.ui.connection.ActionMenu
import com.slopus.happy.ui.connection.HoldAction
import com.slopus.happy.ui.connection.LocalAgentPictures
import com.slopus.happy.ui.connection.QuestMark
import com.slopus.happy.ui.connection.rememberTaskIconActions
import com.slopus.happy.ui.conversation.openConversation
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable

/** Every quest of a Happy Cloud server (`nav:quests`), where its `quests` flag is on. */
@Serializable data class QuestsRoute(val connectionId: String)

object QuestsTags {
    const val LIST = "quests.list"
    const val LOADING = "quests.loading"
    const val FAILED = "quests.failed"
    const val EMPTY = "quests.empty"
    fun quest(id: String) = "quests.quest.$id"
}

/** What the page shows: the quests (none of them yet too), that they are being read, or that they couldn't be. */
@Immutable
sealed interface QuestsState {
    data object Loading : QuestsState
    data object Failed : QuestsState
    data class Listed(val quests: List<Quest>) : QuestsState

    companion object {
        /** A list once read stays, whatever a later read does. */
        fun of(quests: List<Quest>?, failed: Boolean): QuestsState = when {
            quests != null -> Listed(quests)
            failed -> Failed
            else -> Loading
        }
    }
}

/**
 * The Quests page over the open connection, live from its [com.slopus.happy.quests.QuestsStore].
 * A server that doesn't show quests has no such page: it leaves, back to what is
 * under it, as soon as that is known and it is on top, a restored one too.
 */
@Composable
internal fun QuestsPage(graph: AppGraph, nav: NavHostController, entry: NavBackStackEntry) {
    val connectionId = remember(entry) { entry.toRoute<QuestsRoute>().connectionId }
    val session = remember(connectionId) { graph.agentSessions.session(connectionId) }
    val store = session?.quests
    val off = store == null || store.shown.collectAsStateWithLifecycle().value == false
    QuestsOffEffect(off, nav, entry)
    if (session == null || store == null) {
        QuestsScreen(QuestsState.Loading, onBack = { nav.popBackStack() }, onOpen = {}, onRetry = {})
        return
    }
    val quests by store.quests.collectAsStateWithLifecycle()
    val failed by store.failed.collectAsStateWithLifecycle()
    val users by session.team.users.collectAsStateWithLifecycle()
    val catalog by session.catalog.collectAsStateWithLifecycle()
    val pictures by session.entityAvatarsAvailable.collectAsStateWithLifecycle()
    val icons by session.entityIconsAvailable.collectAsStateWithLifecycle()
    val edits = rememberTaskIconActions(session, pictures, icons, away = true)
    val scope = rememberCoroutineScope()
    CompositionLocalProvider(LocalAgentPictures provides session.pictures) {
        QuestsScreen(
            state = QuestsState.of(quests, failed),
            onBack = { nav.popBackStack() },
            onOpen = { quest -> if (quest.taskId != null && nav.currentBackStackEntry?.id == entry.id) nav.openConversation(connectionId, quest.id) },
            onRetry = { scope.launch { store.refresh() } },
            owner = { quest -> quest.ownerUserId?.let { users[it]?.name }?.takeIf { it.isNotBlank() } },
            // Its task says whose it is to change; of one not read yet, only that its owner may is known.
            editable = { quest ->
                pictures && quest.taskId != null &&
                    if (quest.taskId in catalog.tasks) edits.editable(quest.taskId) else quest.ownerUserId != null && quest.ownerUserId == catalog.userId
            },
            onEdit = { quest -> quest.taskId?.let { edits.edit(it, quest.name, quest.icon) { size, radius -> QuestMark(quest.id, null, size, radius) } } },
        )
    }
}

/** While [off], takes [entry]'s page away once it is on top. */
@Composable
internal fun QuestsOffEffect(off: Boolean, nav: NavHostController, entry: NavBackStackEntry) {
    LaunchedEffect(off, nav, entry.id) {
        if (!off) return@LaunchedEffect
        nav.currentBackStackEntryFlow.first { it.id == entry.id }
        nav.popBackStack()
    }
}

/**
 * Every quest of the server in its own order, newest first, as Artifacts
 * and Inbox list theirs: the bar's back and "Quests", then one card of rows
 * ([CardRow]). A row is the quest's avatar (40, else its ID's placeholder),
 * its name (16/20, up to two lines) and under it its owner's name (13/16;
 * none until the team directory says it); it opens the quest, its task's
 * conversation in its own tab, whether or not the person is in it. Held, one
 * that is theirs to change offers Edit name and icon ([editable]), its task's;
 * any other offers nothing. Before the first read it is one row that spins; a read that failed with
 * nothing to show says so with Retry; a server with no quests says an agent
 * can make one. Only agents make quests, so there is nothing to make or
 * search here.
 */
@Composable
fun QuestsScreen(
    state: QuestsState,
    onBack: () -> Unit,
    onOpen: (Quest) -> Unit,
    onRetry: () -> Unit,
    owner: (Quest) -> String? = { null },
    editable: (Quest) -> Boolean = { false },
    onEdit: (Quest) -> Unit = {},
) {
    Screen(header = { StackHeader(stringResource(R.string.quests_title), onBack) }) {
        when (state) {
            QuestsState.Loading -> ItemList(modifier = Modifier.testTag(QuestsTags.LOADING)) {
                ItemGroup { Item(title = stringResource(R.string.quests_loading), loading = true, showChevron = false) }
            }
            QuestsState.Failed -> StatePage(
                title = stringResource(R.string.quests_failed_title),
                body = stringResource(R.string.quests_failed_body),
                icon = Ionicon.CloudOfflineOutline,
                action = stringResource(R.string.common_retry) to onRetry,
                tag = QuestsTags.FAILED,
            )
            is QuestsState.Listed -> if (state.quests.isEmpty()) StatePage(
                title = stringResource(R.string.quests_none_title),
                body = stringResource(R.string.quests_none_body),
                art = StateArt.Make,
                tag = QuestsTags.EMPTY,
            ) else {
                val bottom = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
                LazyColumn(
                    Modifier.fillMaxSize().testTag(QuestsTags.LIST),
                    contentPadding = PaddingValues(top = CardListSpec.contentTop, bottom = CardListSpec.contentBottom + bottom),
                ) {
                    itemsIndexed(state.quests, key = { _, quest -> quest.id }) { index, quest ->
                        QuestRow(quest, HomeCardPlace(index == 0, index == state.quests.lastIndex), owner(quest), { onOpen(quest) }, if (editable(quest)) ({ onEdit(quest) }) else null)
                    }
                }
            }
        }
    }
}

@Composable
private fun QuestRow(quest: Quest, place: HomeCardPlace, owner: String?, onOpen: () -> Unit, onEdit: (() -> Unit)?) {
    val haptics = LocalHapticFeedback.current
    var held by remember { mutableStateOf(false) }
    val edit = stringResource(R.string.entity_icon_edit)
    CardRow(
        place = place,
        title = quest.name.ifBlank { stringResource(R.string.quest_untitled) },
        subtitle = owner,
        leading = { QuestMark(quest.id, quest.icon, CardListSpec.tile, CardListSpec.tileRadius) },
        onClick = onOpen,
        onLongClick = onEdit?.let { { haptics.performHapticFeedback(HapticFeedbackType.LongPress); held = true } },
        tag = QuestsTags.quest(quest.id),
        overlay = { if (onEdit != null) ActionMenu(held, listOf(HoldAction(edit, Ionicon.CreateOutline) { onEdit() })) { held = false } },
    )
}
