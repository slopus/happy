package com.slopus.happy.ui.connection

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.artifacts.ArtifactRef
import com.slopus.happy.search.SearchAnswer
import com.slopus.happy.search.SearchHit
import com.slopus.happy.search.SearchScope
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuEntry
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.ProvideWindowLayout
import com.slopus.happy.ui.layout.WindowLayout
import com.slopus.happy.ui.messaging.MessagingRowActions
import com.slopus.happy.ui.tablet.LocalSidebarHome
import com.slopus.happy.ui.tablet.SidebarHome
import kotlinx.coroutines.CompletableDeferred

/** Home on a Happy Cloud server with channels, people, agents and artifacts, its search answering as the server's would, and what was opened. */
internal class SearchScopeSample(private val catalog: kotlinx.serialization.json.JsonObject = AgentHomeLayoutTest.sample) {
    val opened = mutableListOf<String>()
    val asked = mutableListOf<Pair<String, SearchScope>>()
    /** An answer held back until it is completed, by what was asked, even once nobody waits for it. */
    val held = HashMap<Pair<String, SearchScope>, CompletableDeferred<Unit>>()

    private val feed = AgentFeed.derive(AgentHomeLayoutTest.catalog(catalog))
    private val people = listOf("Ann Reed", "Kirill", "Marina", "Sofia Ray").mapIndexed { i, name -> TeamUser("u$i", name) }
    private val channels = listOf("general", "release", "design-review", "random").mapIndexed { i, name ->
        AgentSearchSources.Channel(AgentFeedRow.Channel("c$i", name, private = i == 1), updatedAt = 90L - i)
    } + AgentSearchSources.Channel(AgentFeedRow.DirectMessage("d0", listOf(people[0])), updatedAt = 80)
    private val sources = AgentSearchSources(
        artifacts = listOf("html" to "Release page", "rich_document" to "Launch notes", "image" to "App icon", "calendar" to "Team calendar", "todo" to "Before we ship")
            .mapIndexed { i, (type, title) -> AgentSearchSources.Artifact(ArtifactRef("r$i", 1, type, title, followsLatest = true), updatedAt = 50L - i) },
        automata = listOf(SearchHit.Automaton("automaton:au1", 1, "au1", "Release digest", username = "digest", agentId = "aa1")),
        channels = channels,
    )
    private val hits = listOf(
        SearchHit.Channel("channel:c8", 1, "c8", name = "releases-archive", joined = false),
        SearchHit.Message("message:c0:m1", 2, channelId = "c0", messageId = "m1", role = "user", snippet = "The release goes out on Thursday, after the review"),
        SearchHit.Message("message:at1:m2", 3, agentId = "at1", messageId = "m2", snippet = "I drafted the release notes"),
        SearchHit.User("user:u9", 4, "u9", "Rex Moreau"),
        SearchHit.Bot("bot:b9", 5, "b9", "Release bot", username = "release", agentId = "ab9"),
        SearchHit.Document("document:r1", 6, "r1", "Launch notes", match = "content", snippet = "What the release needs before Friday"),
        SearchHit.Todo("todo:t1", 7, "r4", "t1", "Record the release video"),
    )

    val actions = AgentHomeActions(
        { opened += "agent $it" }, {}, {}, {}, {}, {},
        onOpenArtifact = { opened += "artifact ${it.id}" },
        cloudSettingsAvailable = true,
        onOpenPerson = { opened += "person $it" },
        onOpenMessage = { place, id -> opened += "message $id in ${(place as? HappyLink.MessagePlace.Channel)?.channelId}" },
        messaging = MessagingRowActions({ opened += "channel $it" }, {}, {}, {}, {}, {}, {}, { _, _ -> }),
    )

    private suspend fun answer(query: String, scope: SearchScope): SearchAnswer {
        asked += query to scope
        held[query to scope]?.let { kotlinx.coroutines.withContext(kotlinx.coroutines.NonCancellable) { it.await() } }
        return SearchAnswer(query, if (query.startsWith("re")) hits.filter { scope == SearchScope.Everything || SearchScope.of(it) == scope } else emptyList())
    }

    private val search: suspend (String, SearchScope) -> SearchAnswer? = ::answer

    @Composable
    fun Home() = ProvideWindowLayout(Modifier.fillMaxSize()) { Screen() }

    /** Home as the tablet's sidebar. */
    @Composable
    fun Sidebar() = CompositionLocalProvider(LocalWindowLayout provides WindowLayout.of(340.dp, 800.dp), LocalSidebarHome provides SidebarHome(null)) {
        Box(Modifier.width(340.dp).fillMaxHeight()) { Screen() }
    }

    @Composable
    private fun Screen() = AgentHomeScreen(
        "Studio", feed, AgentLinkStatus.Connected, AccountMenu(listOf(AccountMenuEntry("agent-connection-1", "Studio", agent = true, active = true))), actions,
        searchSources = { sources }, search = search, people = people.associateBy { it.id },
    )

    companion object {
        fun many() = SearchScopeSample(AgentHomeLayoutTest.big(60))
    }
}
