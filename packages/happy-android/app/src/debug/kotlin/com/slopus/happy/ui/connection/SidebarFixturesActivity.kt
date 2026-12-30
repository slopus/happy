package com.slopus.happy.ui.connection

import android.content.Intent
import android.os.Bundle
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Text
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.lifecycleScope
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentFeedSection
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.agent.ConversationKind
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.sidebar.SidebarFixtureServer
import com.slopus.happy.sidebar.SidebarFolder
import com.slopus.happy.sidebar.SidebarLayoutStore
import com.slopus.happy.sidebar.SidebarSpace
import com.slopus.happy.sidebar.SidebarSplit
import com.slopus.happy.sidebar.SidebarWidget
import com.slopus.happy.sidebar.SidebarWidgetKind
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuEntry
import com.slopus.happy.ui.messaging.MessagingRowActions
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.launch

/**
 * Debug builds only: an agent connection's home drawn from the new sidebar's
 * layout (docs/sidebar-layout.md) over happy-cluster's sidebar routes in
 * memory ([SidebarFixtureServer]): two spaces, Home with two bots' large
 * avatars (room for one more: Release Notes), a pinned list and pinned icons
 * over its recents, Work with its defaults. Everything works as
 * on a server: holds, pins, carrying, removing with Undo, spaces made,
 * renamed and deleted. Every change the server takes is logged
 * (`sidebar-fixture`), with what it then holds.
 *
 * `adb shell am start -n com.slopus.happy.dev/com.slopus.happy.ui.connection.SidebarFixturesActivity`;
 * `--es sidebar.space work` opens on Work, `--ez sidebar.empty true` with
 * nothing pinned on Home, `--ez sidebar.split true` with split tabs in the
 * pinned list and in the recents, `--ez sidebar.folders true` with a tab folder
 * pinned (open) and one in the recents (closed), shared with the person by Ada and
 * new; its Share… picks people and posts `POST /v0/shares` to the fixture server. Sent again (`-f 0x20000000`), `--es sidebar.raise task:t3`
 * is new activity in an entry, `--ez sidebar.offline true|false` drops or
 * restores the connection (a change waits, shown, and goes once it is back),
 * `--ei sidebar.latency 1500` holds every answer back, `--ez sidebar.finger true`
 * shows where the finger is and logs how late frames came around it ([FingerTrace]).
 */
class SidebarFixturesActivity : ComponentActivity() {
    private val server = SidebarFixtureServer(IMPLICIT)
    private lateinit var store: SidebarLayoutStore
    private var finger: FingerTrace? = null

    override fun dispatchTouchEvent(event: android.view.MotionEvent): Boolean {
        finger?.touched(event)
        return super.dispatchTouchEvent(event)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val empty = intent.getBooleanExtra("sidebar.empty", false)
        val split = intent.getBooleanExtra("sidebar.split", false)
        val folders = intent.getBooleanExtra("sidebar.folders", false)
        if (folders) server.seed(listOf(FOLDERS_SPACE), FOLDERS) else server.seed(
            if (split) listOf(SPLIT_SPACE) else listOf(
                SidebarSpace(
                    "home", "Home",
                    if (empty) listOf(SidebarWidget("w-home", SidebarWidgetKind.List, emptyList()))
                    else listOf(
                        SidebarWidget("w-avatars", SidebarWidgetKind.Avatars, listOf("bot:chief", "bot:research")),
                        SidebarWidget("w-home", SidebarWidgetKind.List, listOf("nav:activity", "nav:artifacts", "task:t2")),
                        SidebarWidget("w-icons", SidebarWidgetKind.Icons, listOf("channel:general", "nav:pipelines", "task:t3")),
                    ),
                    listOf("task:t1", "channel:design", "bot:notes", "channel:dm1", "task:t4"),
                ),
                SidebarSpace("work", "Work", listOf(SidebarWidget("w-work", SidebarWidgetKind.List, listOf("nav:activity", "nav:artifacts"))), emptyList()),
            ),
        )
        store = SidebarLayoutStore(server::call, server.events, lifecycleScope)
        lifecycleScope.launch { store.follow() }
        lifecycleScope.launch {
            server.events.collect { event ->
                val held = server.held
                Log.i(TAG, "${event.type} ${event.data} -> ${held.spaces.joinToString(" | ") { space -> "${space.name}: " + space.widgets.joinToString(" ") { "[${it.kind.wire} ${it.items.joinToString(",")}]" } + " recents=" + space.recents.joinToString(",") + " hidden=" + space.hidden.joinToString(",") }}")
            }
        }
        handle(intent)
        if (folders) store.setExpanded(FOLDERS[0].id, true)
        intent.getStringExtra("sidebar.space")?.let { space -> lifecycleScope.launch { store.state.collect { if (it.loaded) store.activate(space) } } }
        setContent {
            HappyTheme {
                val list = rememberLazyListState()
                val feed = remember { if (folders) FOLDERS_FEED else FEED }
                val blocks = remember { HomeLayoutBlocks.of(feed) }
                var sharing by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf<SidebarFolder?>(null) }
                val layout = rememberHomeLayout(
                    store, true, list, blocks, separates = true, folders = true,
                    folderShare = { sharing = it }, folderSeen = { Log.i(TAG, "seen folder:$it") },
                )
                sharing?.let { folder ->
                    val shares = remember { com.slopus.happy.shares.SharesClient(server::call) }
                    val item = com.slopus.happy.shares.ShareItem.Folder(folder.id)
                    com.slopus.happy.ui.shares.SharePeopleSheet(
                        item, folder.name, PEOPLE, me = null, read = { shares.people(item) },
                        onShare = { userIds -> shares.share(item, userIds, null, "share-${System.nanoTime()}").also { Log.i(TAG, "share folder:${folder.id} -> $it") } },
                        onRemove = {},
                    ) { sharing = null }
                }
                LaunchedEffect(Unit) { Log.i(TAG, "ready") }
                AgentHomeScreen(
                    "Acme",
                    feed,
                    AgentLinkStatus.Connected,
                    ACCOUNTS,
                    AgentHomeActions(
                        onOpenConversation = { Log.i(TAG, "open agent $it"); layout?.keyOfConversation(it)?.let(layout::opened) },
                        onCompose = { Log.i(TAG, "compose") },
                        onSettings = {},
                        onSettingsRow = {},
                        onSwitchAccount = {},
                        onAdd = {},
                        onOpenArtifacts = { Log.i(TAG, "open artifacts") },
                        onOpenInbox = { Log.i(TAG, "open inbox") },
                        onOpenPipelines = { Log.i(TAG, "open pipelines") },
                        messaging = MessagingRowActions({ Log.i(TAG, "open channel $it") }, {}, {}, {}, {}, {}, {}, { _, _ -> }),
                        onNewBot = { Log.i(TAG, "new bot") },
                    ),
                    preview = { row -> Box(Modifier.fillMaxSize().padding(16.dp)) { Text(row.title.orEmpty()) } },
                    listState = list,
                    layout = layout,
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handle(intent)
    }

    private fun handle(intent: Intent) {
        intent.getStringExtra("sidebar.raise")?.let(server::raise)
        if (intent.hasExtra("sidebar.offline")) {
            server.offline = intent.getBooleanExtra("sidebar.offline", false)
            Log.i(TAG, "offline=${server.offline}")
            if (!server.offline) server.events.tryEmit(com.slopus.happy.agent.AgentEvent(null, com.slopus.happy.agent.AgentEvent.HELLO, kotlinx.serialization.json.JsonObject(emptyMap())))
        }
        if (intent.hasExtra("sidebar.finger")) finger = if (intent.getBooleanExtra("sidebar.finger", false)) FingerTrace(this) else null
        if (intent.hasExtra("sidebar.latency")) server.latency = intent.getIntExtra("sidebar.latency", 0).toLong()
    }

    private companion object {
        const val TAG = "sidebar-fixture"
        val ACCOUNTS = AccountMenu(listOf(AccountMenuEntry("cloud", "Acme", agent = true, active = true)))
        val SPLIT_SPACE = SidebarSpace(
            "home", "Home",
            listOf(
                SidebarWidget("w-home", SidebarWidgetKind.List, listOf("nav:activity", "split:pins", "nav:artifacts")),
                SidebarWidget("w-icons", SidebarWidgetKind.Icons, listOf("nav:pipelines", "channel:dm1", "bot:notes")),
            ),
            listOf("task:t3", "split:recents", "task:t4"),
            splits = listOf(
                SidebarSplit("pins", "bot:chief", "task:t2"),
                SidebarSplit("recents", "task:t1", "channel:general"),
            ),
        )
        val FOLDERS = listOf(
            SidebarFolder(
                "flaunch0000000000000000000000000", "Launch", listOf("task:t2", "channel:general", "nav:pipelines"),
                icon = com.slopus.happy.agent.EntityIcon(SidebarFolder.avatarPath("flaunch0000000000000000000000000"), "rocket", com.slopus.happy.agent.EntityIconLook.Emoji("🚀")),
            ),
            SidebarFolder("fresearch00000000000000000000000", "Research", listOf("bot:research", "task:t3", "task:t4")),
        )
        val FOLDERS_SPACE = SidebarSpace(
            "home", "Home",
            listOf(
                SidebarWidget("w-home", SidebarWidgetKind.List, listOf("nav:activity", "folder:${FOLDERS[0].id}", "nav:artifacts")),
                SidebarWidget("w-icons", SidebarWidgetKind.Icons, listOf("channel:dm1", "bot:notes")),
            ),
            listOf("task:t1", "folder:${FOLDERS[1].id}", "channel:design"),
        )
        val PEOPLE = listOf(TeamUser("u-ada", "Ada Lovelace"), TeamUser("u-grace", "Grace Hopper"), TeamUser("u-linus", "Linus Pauling"))
        val IMPLICIT = listOf("bot:chief", "bot:research", "bot:notes", "task:t1", "task:t2", "task:t3", "task:t4", "channel:general", "channel:design", "channel:dm1")

        /** [FEED] with Research shared with the person by Ada, not yet opened. */
        val FOLDERS_FEED by lazy {
            FEED.copy(rows = FEED.rows + AgentFeedRow.Shared(com.slopus.happy.shares.ShareItem.Folder(FOLDERS[1].id), "Research", "u-ada", "Ada Lovelace", at = 1, new = true))
        }
        val FEED = AgentFeed(
            loaded = true,
            rows = listOf(
                AgentFeedRow.Section(AgentFeedSection.Places),
                AgentFeedRow.Inbox(3),
                AgentFeedRow.Artifacts,
                AgentFeedRow.Plugins,
                AgentFeedRow.Pipelines,
                AgentFeedRow.Section(AgentFeedSection.Channels),
                AgentFeedRow.Channel("general", "general", unread = 4),
                AgentFeedRow.Channel("design", "design", private = true),
                AgentFeedRow.Section(AgentFeedSection.DirectMessages),
                AgentFeedRow.DirectMessage("dm1", listOf(TeamUser("u-ada", "Ada Lovelace"))),
                AgentFeedRow.Section(AgentFeedSection.Bots),
                AgentFeedRow.Conversation("a-chief", "Chief of Staff", ConversationKind.Bot, 0, happy = true, botId = "chief", seed = "chief"),
                AgentFeedRow.Conversation("a-research", "Researcher", ConversationKind.Bot, 0, unread = true, botId = "research", seed = "research"),
                AgentFeedRow.Conversation("a-notes", "Release Notes", ConversationKind.Bot, 0, botId = "notes", seed = "notes"),
                AgentFeedRow.Section(AgentFeedSection.Tasks),
                AgentFeedRow.Conversation("a-t1", "Fix the login redirect", ConversationKind.Task, 0, working = true, delegating = true, taskId = "t1", seed = "t1"),
                AgentFeedRow.Conversation("a-t1s", "Reproduce on Safari", ConversationKind.Subtask, 1, working = true, parentId = "a-t1"),
                AgentFeedRow.Conversation("a-t2", "Ship the Android sidebar", ConversationKind.Task, 0, blocked = true, taskId = "t2", seed = "t2"),
                AgentFeedRow.Conversation("a-t3", "Write the release notes", ConversationKind.Task, 0, taskId = "t3", seed = "t3"),
                AgentFeedRow.Conversation("a-t4", "Onboarding copy", ConversationKind.Task, 0, taskId = "t4", seed = "t4", draft = true),
                AgentFeedRow.Conversation("a-t5", null, ConversationKind.Task, 0, taskId = "t5", seed = "t5", draft = true),
            ),
        )
    }
}
