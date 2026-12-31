package com.slopus.happy.ui.quests

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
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
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.quests.Quest
import com.slopus.happy.ui.artifacts.PlaceScaffold
import com.slopus.happy.ui.connection.QuestMark
import com.slopus.happy.ui.connection.retired
import com.slopus.happy.ui.content.ContentPage
import com.slopus.happy.ui.content.ContentTags
import com.slopus.happy.ui.page
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import com.slopus.happy.ui.viewers.ViewersSlot
import com.slopus.happy.viewers.ViewerTarget
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * The page a quest had to itself before it was a task, kept so the back stacks
 * builds of then saved restore ([retired]). Never rename it: they saved its name.
 */
@Serializable data class QuestRoute(val connectionId: String, val id: String, val name: String = "")

/**
 * The quest page's route of builds before quests had their name, under the serial name they saved,
 * kept as [QuestRoute] is. Never change it.
 */
@Serializable
@SerialName("com.slopus.happy.ui.serverprojects.ServerProjectRoute")
data class QuestBeforeRenameRoute(val connectionId: String, val id: String, val name: String = "")

object QuestTags {
    const val MARK = "quest.mark"
    const val NAME = "quest.name"
    const val OWNER = "quest.owner"
}

object QuestSpec {
    val mark = 72.dp
    val markRadius = 18.dp
    val top = 24.dp
    val side = 16.dp
    val gap = 12.dp
    val name = happyTextStyle(fontSize = 22, lineHeight = 28, weight = FontWeight.SemiBold)
    val owner = happyTextStyle(fontSize = 15, lineHeight = 20)
}

fun NavGraphBuilder.questRoutes(graph: AppGraph, nav: NavHostController) {
    page<QuestsRoute> { entry -> QuestsPage(graph, nav, entry) }
    retired<QuestRoute>(nav)
    retired<QuestBeforeRenameRoute>(nav)
}

/**
 * A quest's page, under the bar every task with content has
 * ([com.slopus.happy.ui.content.ContentScreen]) with its chat in the sidebar:
 * its picture (72, else the placeholder its ID picks), its name (22 semibold)
 * and who owns it (15, secondary; nothing where it has no owner or the team
 * directory doesn't name them), centred, 24 under the bar and 12 apart. Nothing
 * else. All of it is its task's, live; until that has been read, for one opened
 * from the Quests page by someone not in it, what the list says stands in.
 */
@Composable
internal fun QuestContent(page: ContentPage) {
    val session = page.session
    val content = page.content
    val listed = remember(session) { session.quests?.quests ?: MutableStateFlow<List<Quest>?>(null) }.collectAsStateWithLifecycle().value
        ?.takeIf { content.taskId == null }?.firstOrNull { it.id == content.agentId }
    val users by session.team.users.collectAsStateWithLifecycle()
    PlaceScaffold(page.title, page.places.onBack, tag = ContentTags.SCREEN, heading = { page.heading(page.label) }, actions = {
        ViewersSlot(session, ViewerTarget.agent(content.agentId), room = page.room)
        page.actions(null)
    }) {
        QuestView(content.agentId, page.title, content.icon ?: listed?.icon, (content.ownerUserId ?: listed?.ownerUserId)?.let { users[it]?.name }?.takeIf { it.isNotBlank() })
    }
}

/** [QuestContent] without where it comes from. */
@Composable
internal fun QuestView(id: String, name: String, icon: com.slopus.happy.agent.EntityIcon?, owner: String?) {
    val colors = HappyTheme.colors
    val bottom = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState())
            .padding(PaddingValues(start = QuestSpec.side, end = QuestSpec.side, top = QuestSpec.top, bottom = QuestSpec.top + bottom)),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(QuestSpec.gap),
    ) {
        Box(Modifier.testTag(QuestTags.MARK)) { QuestMark(id, icon, QuestSpec.mark, QuestSpec.markRadius) }
        Text(name, style = QuestSpec.name, color = colors.text, textAlign = TextAlign.Center, modifier = Modifier.testTag(QuestTags.NAME).semantics { heading() })
        if (owner != null) Text(
            stringResource(R.string.quest_owner, owner), style = QuestSpec.owner, color = colors.textSecondary, textAlign = TextAlign.Center,
            modifier = Modifier.testTag(QuestTags.OWNER),
        )
    }
}
