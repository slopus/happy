package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.test.ext.junit.runners.AndroidJUnit4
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
import com.slopus.happy.sidebar.SidebarWidget
import com.slopus.happy.sidebar.SidebarWidgetKind
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.components.PromptTags
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuEntry
import com.slopus.happy.ui.messaging.MessagingRowActions
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.theme.HappyTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * Tab folders on home ([TabFolderRow]): one row, a tap opening its items under it a level in; a hold
 * offering Rename (Edit, where folders wear pictures), Copy link, Pin or Unpin, Ungroup and Remove, never Pin as icon; an entry's hold
 * offering Add to folder. Written as pictures too when HAPPY_SHOTS_DIR is set.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TabFoldersLayoutTest {
    @get:Rule val rule = createComposeRule()

    private val opened = ArrayList<String>()
    private val server by lazy {
        SidebarFixtureServer(emptyList()).apply {
            seed(
                listOf(
                    SidebarSpace(
                        "home", "Home",
                        listOf(
                            SidebarWidget("w-home", SidebarWidgetKind.List, listOf("nav:activity", "folder:launch", "nav:artifacts")),
                            SidebarWidget("w-icons", SidebarWidgetKind.Icons, listOf("channel:dm1")),
                        ),
                        listOf("channel:general", "folder:research", "task:t4"),
                    ),
                ),
                listOf(
                    SidebarFolder("launch", "Launch", listOf("task:t2", "nav:pipelines")),
                    SidebarFolder("research", "Research", listOf("bot:notes", "task:t3")),
                ),
            )
        }
    }

    private val feed = AgentFeed(
        loaded = true,
        rows = listOf(
            AgentFeedRow.Section(AgentFeedSection.Places),
            AgentFeedRow.Inbox(3),
            AgentFeedRow.Artifacts,
            AgentFeedRow.Pipelines,
            AgentFeedRow.Section(AgentFeedSection.Channels),
            AgentFeedRow.Channel("general", "general", unread = 4),
            AgentFeedRow.Section(AgentFeedSection.DirectMessages),
            AgentFeedRow.DirectMessage("dm1", listOf(TeamUser("u-ada", "Ada Lovelace"))),
            AgentFeedRow.Section(AgentFeedSection.Bots),
            AgentFeedRow.Conversation("a-notes", "Release Notes", ConversationKind.Bot, 0, botId = "notes", seed = "notes"),
            AgentFeedRow.Section(AgentFeedSection.Tasks),
            AgentFeedRow.Conversation("a-t2", "Ship the Android sidebar", ConversationKind.Task, 0, blocked = true, taskId = "t2", seed = "t2"),
            AgentFeedRow.Conversation("a-t3", "Write the release notes", ConversationKind.Task, 0, taskId = "t3", seed = "t3"),
            AgentFeedRow.Conversation("a-t4", "Onboarding copy", ConversationKind.Task, 0, taskId = "t4", seed = "t4"),
        ),
    )

    @Composable
    private fun Home() {
        val scope = rememberCoroutineScope()
        val store = remember { SidebarLayoutStore(server::call, server.events, scope) }
        LaunchedEffect(store) { store.follow() }
        val list = rememberLazyListState()
        AgentHomeScreen(
            "Acme", feed, AgentLinkStatus.Connected,
            AccountMenu(listOf(AccountMenuEntry("cloud", "Acme", agent = true, active = true))),
            AgentHomeActions(
                { opened += it }, {}, {}, {}, {}, {},
                onOpenPipelines = { opened += "pipelines" },
                messaging = MessagingRowActions({ opened += it }, {}, {}, {}, {}, {}, {}, { _, _ -> }),
            ),
            listState = list,
            layout = rememberHomeLayout(store, true, list, remember { HomeLayoutBlocks.of(feed) }, folders = true),
        )
    }

    private fun shot(name: String) {
        val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File) ?: return
        dir.mkdirs()
        rule.waitForIdle()
        // Every window as it stands over the last: a menu, a dialog or a sheet is one of its own.
        lateinit var bitmap: Bitmap
        rule.runOnIdle {
            val global = Class.forName("android.view.WindowManagerGlobal")
            val instance = global.getMethod("getInstance").invoke(null)
            @Suppress("UNCHECKED_CAST")
            val views = (global.getDeclaredField("mViews").apply { isAccessible = true }.get(instance) as List<android.view.View>).filter { it.width > 0 && it.height > 0 }
            bitmap = Bitmap.createBitmap(views.maxOf { it.width }, views.maxOf { it.height }, Bitmap.Config.ARGB_8888)
            val canvas = android.graphics.Canvas(bitmap)
            for ((index, view) in views.withIndex()) {
                if (index > 0 && view.width == bitmap.width) canvas.drawColor(0x52000000)
                val at = IntArray(2).also(view::getLocationOnScreen)
                canvas.save()
                canvas.translate(at[0].toFloat(), at[1].toFloat())
                view.draw(canvas)
                canvas.restore()
            }
        }
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun folder(id: String) = rule.node(HomeLayoutTags.folder(id))
    private fun row(key: String) = rule.node(AgentHomeTags.row(key))
    private fun hold(key: String) {
        row(key).performTouchInput { longClick() }
        rule.waitForIdle()
    }
    private fun inDialog(text: String) = rule.onNode(hasText(text) and hasAnyAncestor(isDialog()))

    @Test fun aFolderIsOneRowAndATapOpensItsItemsUnderItALevelIn() {
        rule.setHappyContent { Home() }
        rule.waitForIdle()
        row("agent-a-t3").assertDoesNotExist()
        shot("android-folders-closed")
        folder("research").performClick()
        rule.waitForIdle()
        val parent = folder("research").bounds
        val child = row("agent-a-t3").bounds
        assertTrue("under it", child.top >= parent.bottom)
        shot("android-folders-open")
        row("agent-a-t3").performClick()
        assertEquals(listOf("a-t3"), opened)
        folder("research").performClick()
        rule.waitForIdle()
        row("agent-a-t3").assertDoesNotExist()
    }

    @Test fun darkLooks() {
        rule.setHappyContent(dark = true) { Home() }
        rule.waitForIdle()
        folder("launch").performClick()
        shot("android-folders-dark")
    }

    @Test fun aHoldOnAFolderOffersItsMenuAndNeverAnIcon() {
        rule.setHappyContent { Home() }
        rule.waitForIdle()
        folder("launch").performTouchInput { longClick() }
        rule.waitForIdle()
        for (word in listOf("Rename folder", "Unpin", "Ungroup", "Remove from sidebar")) rule.onNodeWithText(word).assertExists()
        rule.onNodeWithText("Pin as icon").assertDoesNotExist()
        rule.onNodeWithText("Add to folder").assertDoesNotExist()
        // No Share… where the server shares no folders.
        rule.onNodeWithText("Share…").assertDoesNotExist()
        // A folder is shared with people alone, never by a link.
        rule.onNodeWithText("Copy link").assertDoesNotExist()
        shot("android-folders-menu")
    }

    @Test fun whereAFolderWearsAPictureItsHoldEditsNameAndPictureAndEveryMarkShowsIt() {
        val rocket = com.slopus.happy.agent.EntityIconLook.Emoji("🚀")
        val catalog = com.slopus.happy.agent.EntityIconCatalog(
            icons = emptyList(), colors = emptyList(),
            emoji = listOf(com.slopus.happy.agent.EntityEmoji("🚀", "rocket", "Travel & Places", emptyList()), com.slopus.happy.agent.EntityEmoji("🔬", "microscope", "Objects", emptyList())),
        )
        lateinit var store: SidebarLayoutStore
        var edits: EntityAvatarEdits? = null
        rule.setHappyContent {
            val scope = rememberCoroutineScope()
            store = remember { SidebarLayoutStore(server::call, server.events, scope, avatar = server::avatar) }
            val editing = remember { EntityAvatarEdits(scope) }.also { edits = it }
            LaunchedEffect(store) { store.follow() }
            val list = rememberLazyListState()
            AgentHomeScreen(
                "Acme", feed, AgentLinkStatus.Connected,
                AccountMenu(listOf(AccountMenuEntry("cloud", "Acme", agent = true, active = true))),
                AgentHomeActions({ opened += it }, {}, {}, {}, {}, {}, messaging = MessagingRowActions({ opened += it }, {}, {}, {}, {}, {}, {}, { _, _ -> })),
                listState = list,
                layout = rememberHomeLayout(store, true, list, remember { HomeLayoutBlocks.of(feed) }, folders = true, folderEdit = { folder, row -> editFolder(editing, store, folder, row) }),
            )
            editing.open?.let { edit ->
                // The picker's own content over home: its sheet needs a session.
                androidx.compose.foundation.layout.Box(androidx.compose.ui.Modifier.fillMaxSize().background(HappyTheme.colors.surface)) {
                    EntityIconPickerForm(
                        edit.target, { catalog },
                        onRename = { name -> editing.run(edit, rename = true) { edit.rename!!(name) } },
                        onIcon = { look -> editing.run(edit) { edit.change!!(com.slopus.happy.agent.EntityAvatarChange.Icon(look)) } },
                        onUpload = {}, onRemove = { editing.run(edit) { edit.change!!(null) } }, onDismiss = { editing.open = null }, emoji = true,
                    )
                }
            }
        }
        rule.waitForIdle()
        folder("launch").performTouchInput { longClick() }
        rule.waitForIdle()
        rule.onNodeWithText("Rename folder").assertDoesNotExist()
        shot("android-folders-edit-menu")
        rule.onNodeWithText("Edit").performClick()
        rule.waitForIdle()
        assertEquals("Launch", edits!!.open!!.target.name)
        assertEquals(SidebarLayoutStore.NAME_MAX, edits!!.open!!.target.nameMax)
        shot("android-folders-edit")
        rule.runOnIdle {
            val edit = edits!!.open!!
            edits!!.open = null
            edits!!.run(edit) { edit.change!!(com.slopus.happy.agent.EntityAvatarChange.Icon(rocket)) }
            edits!!.run(edit, rename = true) { edit.rename!!("Lift-off") }
        }
        rule.waitForIdle()
        assertEquals("Lift-off" to rocket, server.held.folders.first { it.id == "launch" }.let { it.name to it.icon?.look })
        rule.onNodeWithText("🚀", useUnmergedTree = true).assertExists()
        shot("android-folders-picture")
        // Its picture is by its name where an entry is put in a folder, too.
        hold("channel-general")
        rule.onNodeWithText("Add to folder").performClick()
        rule.waitForIdle()
        inDialog("Lift-off").assertExists()
        rule.onNode(hasText("🚀") and hasAnyAncestor(isDialog()), useUnmergedTree = true).assertExists()
        shot("android-folders-add-to")
        inDialog("Cancel").performClick()
        // Taken away, what it wore before is back.
        rule.runOnIdle { edits!!.run(EntityAvatarEdit(EntityIconTarget("launch", "", null), null, null)) { store.setFolderAvatar("launch", null) } }
        rule.waitForIdle()
        rule.onNodeWithText("🚀", useUnmergedTree = true).assertDoesNotExist()
    }

    @Test fun aFolderLinksCardShowsItsNameAndPicture() {
        val icon = com.slopus.happy.agent.EntityIcon(SidebarFolder.avatarPath("fresearch"), "t1", com.slopus.happy.agent.EntityIconLook.Emoji("🔬"))
        val held = com.slopus.happy.ui.shares.LinkPreviews.Held(folders = mapOf("fresearch" to SidebarFolder("fresearch", "Research", emptyList(), icon = icon)))
        rule.setHappyContent {
            androidx.compose.runtime.CompositionLocalProvider(com.slopus.happy.ui.shares.LocalHeldPreviews provides (held to { _ -> true })) {
                com.slopus.happy.ui.shares.HappyLinkCard("happy://folders/fresearch")
            }
        }
        rule.onNodeWithText("Research").assertExists()
        rule.onNodeWithText("🔬", useUnmergedTree = true).assertExists()
        shot("android-folders-link-card")
    }

    @Test fun ungroupingPutsItsItemsInItsPlaceForEveryone() {
        rule.setHappyContent { Home() }
        rule.waitForIdle()
        folder("launch").performTouchInput { longClick() }
        rule.waitForIdle()
        rule.onNodeWithText("Ungroup").performClick()
        rule.waitForIdle()
        assertEquals(listOf("nav:activity", "task:t2", "nav:pipelines", "nav:artifacts"), server.held.spaces[0].widgets[0].items)
        assertEquals("DELETE" to "/v0/sidebar/folders/launch", server.asked.last().let { it.first to it.second })
    }

    @Test fun aFolderLinkOpensItInPlaceInTheList() {
        lateinit var store: SidebarLayoutStore
        rule.setHappyContent {
            val scope = rememberCoroutineScope()
            store = remember { SidebarLayoutStore(server::call, server.events, scope) }
            LaunchedEffect(store) { store.follow() }
            val list = rememberLazyListState()
            AgentHomeScreen(
                "Acme", feed, AgentLinkStatus.Connected,
                AccountMenu(listOf(AccountMenuEntry("cloud", "Acme", agent = true, active = true))),
                AgentHomeActions({ opened += it }, {}, {}, {}, {}, {}),
                listState = list,
                layout = rememberHomeLayout(store, true, list, remember { HomeLayoutBlocks.of(feed) }, folders = true),
            )
        }
        rule.waitForIdle()
        row("agent-a-t3").assertDoesNotExist()
        rule.runOnIdle { store.openFolder("research") }
        rule.waitForIdle()
        // Its items under it, in the same list; nothing was opened.
        row("agent-a-t3").assertExists()
        assertTrue(row("agent-a-t3").bounds.top >= folder("research").bounds.bottom)
        assertTrue(opened.isEmpty())
        assertEquals(null, store.state.value.revealing)
    }

    @Test fun shareWithPeoplePicksThemAndPostsTheShare() {
        server.members = setOf("u-ada", "u-grace")
        server.havers["folder:launch"] = listOf("u-ada")
        val people = listOf(TeamUser("me", "Me"), TeamUser("u-ada", "Ada Lovelace"), TeamUser("u-grace", "Grace Hopper"))
        val sharedFeed = feed.copy(rows = feed.rows + AgentFeedRow.Shared(com.slopus.happy.shares.ShareItem.Folder("research"), "Research", "u-ada", "Ada Lovelace", at = 1, new = true))
        rule.setHappyContent {
            val scope = rememberCoroutineScope()
            val store = remember { SidebarLayoutStore(server::call, server.events, scope) }
            LaunchedEffect(store) { store.follow() }
            val list = rememberLazyListState()
            var sharing by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf<SidebarFolder?>(null) }
            AgentHomeScreen(
                "Acme", sharedFeed, AgentLinkStatus.Connected,
                AccountMenu(listOf(AccountMenuEntry("cloud", "Acme", agent = true, active = true))),
                AgentHomeActions({ opened += it }, {}, {}, {}, {}, {}),
                listState = list,
                layout = rememberHomeLayout(store, true, list, remember { HomeLayoutBlocks.of(sharedFeed) }, folders = true, folderShare = { sharing = it }),
            )
            sharing?.let { folder ->
                val shares = com.slopus.happy.shares.SharesClient(server::call)
                val item = com.slopus.happy.shares.ShareItem.Folder(folder.id)
                com.slopus.happy.ui.shares.SharePeopleSheet(
                    item, folder.name, people, me = "me", read = { shares.people(item) },
                    onShare = { userIds -> shares.share(item, userIds, null, "m1") }, onRemove = {},
                ) { sharing = null }
            }
        }
        rule.waitForIdle()
        // Shared with the person and not yet opened: New, and who shared it.
        rule.onNodeWithText("Shared by Ada Lovelace").assertExists()
        shot("android-folders-shared")
        folder("launch").performTouchInput { longClick() }
        rule.waitForIdle()
        rule.onNodeWithText("Share…").performClick()
        rule.waitForIdle()
        val tags = com.slopus.happy.ui.shares.SharePeopleTags
        // Who has it is said, its maker first, and they are not offered again.
        rule.onNodeWithText("Share folder").assertExists()
        rule.node(tags.has("me")).assertExists()
        rule.node(tags.has("u-ada")).assertExists()
        rule.node(tags.pick("u-ada")).assertDoesNotExist()
        rule.node(tags.remove("u-ada")).assertDoesNotExist()
        rule.node(tags.NOTICE).assertDoesNotExist()
        rule.onNodeWithText("Copy link").assertDoesNotExist()
        rule.node(tags.pick("u-grace")).performClick()
        shot("android-folders-share")
        rule.node(tags.SHARE).performClick()
        rule.waitForIdle()
        assertEquals(Triple("folder:launch", listOf("u-grace"), null), server.sharedOut.single())
        rule.node(tags.SHARE).assertDoesNotExist()
        // Others have it now: its row says so.
        rule.node(AgentHomeTags.ROW_SHARED).assertExists()
    }

    @Test fun recentsPlusMakesAnEmptyFolderOnTopOfTheRecents() {
        rule.setHappyContent { Home() }
        rule.waitForIdle()
        rule.node(HomeSectionTags.add("tasks")).performClick()
        rule.waitForIdle()
        rule.onNodeWithText("New folder").performClick()
        rule.waitForIdle()
        rule.node(PromptTags.CONFIRM).performClick()
        rule.waitForIdle()
        val made = server.held.folders.first { it.name == "Folder" }
        assertTrue(made.items.isEmpty())
        assertEquals(made.key, server.held.spaces[0].recents.first())
    }

    @Test fun anEntrysHoldPutsItInAFolderOrANewOne() {
        rule.setHappyContent { Home() }
        rule.waitForIdle()
        hold("channel-general")
        rule.onNodeWithText("Add to folder").performClick()
        rule.waitForIdle()
        inDialog("Launch").assertExists()
        inDialog("Research").performClick()
        rule.waitForIdle()
        assertEquals(listOf("bot:notes", "task:t3", "channel:general"), server.held.folders.first { it.id == "research" }.items)
        assertEquals("/v0/sidebar/folders/research/items/move", server.asked.last().second)
        // It opened on what went in, which stands in the folder alone.
        row("channel-general").assertExists()
        assertEquals(listOf("folder:research", "task:t4"), server.held.spaces[0].recents)

        // From among icons, a new folder stands on top of the recents.
        rule.node(HomeLayoutTags.tile("dm-dm1")).performTouchInput { longClick() }
        rule.waitForIdle()
        rule.onNodeWithText("Add to folder").performClick()
        rule.waitForIdle()
        inDialog("New folder").performClick()
        rule.waitForIdle()
        rule.node(PromptTags.CONFIRM).performClick()
        rule.waitForIdle()
        val made = server.held.folders.first { it.name == "Folder" }
        assertEquals(listOf("channel:dm1"), made.items)
        assertEquals(listOf(made.key, "folder:research", "task:t4"), server.held.spaces[0].recents)
        assertTrue(server.held.spaces[0].widgets[1].items.isEmpty())
    }
}
