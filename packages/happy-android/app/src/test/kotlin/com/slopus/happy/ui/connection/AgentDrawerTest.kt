package com.slopus.happy.ui.connection

import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.Wire
import com.slopus.happy.agent.with
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuEntry
import com.slopus.happy.ui.home.AccountMenuTags
import com.slopus.happy.ui.node
import com.slopus.happy.ui.assertBox
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.width
import org.junit.Assert.assertTrue
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.tablet.MainPanelKey
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The phone's drawer: what it lists and in what order, what it lights, and home without its places. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AgentDrawerTest {
    @get:Rule val rule = createComposeRule()

    private val bootstrap = Wire.bootstrap(
        surfaces = listOf(Wire.surface("mon", "Ops", "system_monitor", mapOf(Wire.USER to "1"))),
        bots = listOf(
            Wire.bot("b1", "Happy", Wire.agent("ab1")),
            Wire.bot("bs", "Chief", Wire.agent("abs"), orderKey = "0").with("kind", "personal").with("isAdmin", true).with("systemKey", "chief_of_staff"),
        ),
        tasks = listOf(Wire.task("t1", "Fix login", Wire.agent("at1"))),
        memberships = listOf(Wire.membership("t1", "1")),
        projects = listOf(Wire.project("p1", "happy", listOf(Wire.agent("ap1", title = "Android home")))),
    )
    private val feed = AgentFeed.derive(AgentHomeLayoutTest.catalog(bootstrap), feedUnread = 3, plugins = true, pipelines = true)

    @Test
    fun theDrawerListsHomesPlacesInItsOrderAndNoSurface() {
        val items = AgentDrawerItems.of(feed)
        // Desktop's first group: a Surface the person joined is no item; the Chief of Staff stays on home, among the bots.
        assertEquals(
            listOf(MainPanelKey.FEED, MainPanelKey.ARTIFACTS, MainPanelKey.PLUGINS, MainPanelKey.PIPELINES),
            items.places.map { it.panelKey() },
        )
    }

    /** Its page, and a sidebar visit to it, only where the server shows quests; home itself lists none. */
    @Test
    fun aServersQuestsAreOnePlaceWhereItShowsThem() {
        val shown = AgentFeed.derive(AgentHomeLayoutTest.catalog(bootstrap), plugins = true, pipelines = true, handbook = true, quests = true, questList = listOf(com.slopus.happy.quests.Quest("q1", "Bridge")))
        assertEquals(
            listOf(MainPanelKey.ARTIFACTS, MainPanelKey.PLUGINS, MainPanelKey.PIPELINES, MainPanelKey.QUESTS, MainPanelKey.HANDBOOK),
            AgentDrawerItems.of(shown).places.map { it.panelKey() },
        )
        assertEquals(feed.withoutPlaces().rows, shown.withoutPlaces().rows)
        assertEquals("nav:quests", SidebarVisits.itemOf(MainPanelKey.QUESTS, shown))
        assertEquals("a quest's page is its task's", null, SidebarVisits.itemOf("quest:q1", shown))
        assertTrue(AgentDrawerItems.of(feed).places.none { it.panelKey() == MainPanelKey.QUESTS })
        assertEquals(null, SidebarVisits.itemOf(MainPanelKey.QUESTS, feed))
    }

    @Test
    fun theStacksRootLightsItsItemAndAnythingFromHomeLightsHome() {
        fun selected(root: String?) = AgentDrawerItems.selected(root, feed)
        assertEquals(AgentDrawerItems.HOME, selected(null))
        assertEquals(MainPanelKey.ARTIFACTS, selected(MainPanelKey.ARTIFACTS))
        // A Surface opened straight (search, a link) is opened from home.
        assertEquals(AgentDrawerItems.HOME, selected(MainPanelKey.surface("mon")))
        assertEquals(MainPanelKey.SETTINGS, selected(MainPanelKey.SETTINGS))
        assertEquals(AgentDrawerItems.HOME, selected(MainPanelKey.conversation("at1")))
    }

    @Test
    fun homeWithTheDrawerIsTheBotsTasksAndProjects() {
        val keys = feed.withoutPlaces().rows.map { it.key }
        assertEquals(listOf("section-bots", "agent-abs", "agent-ab1", "section-tasks", "agent-at1", "section-projects", "folder-p1", "agent-ap1"), keys)
    }

    @Test
    fun itDrawsTheAccountItemsAndSettingsAndPicksThem() {
        val picked = mutableListOf<String>()
        val accounts = AccountMenu(listOf(AccountMenuEntry("c1", "Studio", agent = true, active = true), AccountMenuEntry("c2", "Laptop", agent = true, active = false)))
        rule.setHappyContent {
            AgentDrawer(
                name = "Studio", accounts = accounts, items = AgentDrawerItems.of(feed), selected = MainPanelKey.ARTIFACTS,
                onSwitchAccount = { picked += "switch:$it" }, onConnect = {},
                onHome = { picked += "home" }, onPlace = { picked += it.panelKey().orEmpty() }, onSettings = { picked += "settings" },
            )
        }
        rule.onNodeWithText("Studio").assertExists()
        rule.node(AgentDrawerTags.item(MainPanelKey.ARTIFACTS)).assertIsSelected()
        rule.node(AgentDrawerTags.item(AgentDrawerItems.HOME)).assertIsNotSelected()
        rule.onNodeWithText("3").assertExists()
        rule.node(AgentDrawerTags.item(AgentDrawerItems.HOME)).performClick()
        rule.node(AgentDrawerTags.item(MainPanelKey.PLUGINS)).performClick()
        rule.node(AgentDrawerTags.SETTINGS).performClick()
        rule.node(AgentDrawerTags.HEADER).performClick()
        rule.node(AccountMenuTags.entry("c2")).performClick()
        assertEquals(listOf("home", MainPanelKey.PLUGINS, "settings", "switch:c2"), picked)
    }

    /** Over a Happy Cloud server's onboarding (Kirill): the header and Logout in Settings' place, nothing else. */
    @Test
    fun overOnboardingItIsTheHeaderAndLogoutAlone() {
        val picked = mutableListOf<String>()
        val accounts = AccountMenu(listOf(AccountMenuEntry("c1", "Acme", agent = true, active = true), AccountMenuEntry("c2", "Orchard", agent = true, active = false)))
        rule.setHappyContent {
            AgentDrawer(
                name = "Acme", accounts = accounts, items = AgentDrawerItems.of(feed), selected = AgentDrawerItems.HOME,
                onSwitchAccount = { picked += "switch:$it" }, onConnect = {},
                onHome = { picked += "home" }, onPlace = { picked += it.panelKey().orEmpty() }, onSettings = { picked += "settings" },
                onLogout = { picked += "logout" },
            )
        }
        rule.node(AgentDrawerTags.item(AgentDrawerItems.HOME)).assertDoesNotExist()
        rule.node(AgentDrawerTags.item(MainPanelKey.PLUGINS)).assertDoesNotExist()
        rule.node(AgentDrawerTags.SETTINGS).assertDoesNotExist()
        rule.onNodeWithText("Logout").assertExists()
        // What will be here: left-aligned with the header's picture, centred between the header and the foot.
        val header = rule.node(AgentDrawerTags.HEADER).bounds
        val words = rule.onNodeWithText("Nothing here so far. Your activity, plugins and more will appear here once you finish onboarding.", useUnmergedTree = true).bounds
        assertDp("at the header picture's start", header.left + 12.dp, words.left)
        val room = rule.node(AgentDrawerTags.EMPTY).bounds
        assertDp("centred in the room", (room.top + room.bottom) / 2, (words.top + words.bottom) / 2)
        assertTrue("between the header and the foot", room.top >= header.bottom && room.bottom <= rule.node(AgentDrawerTags.LOGOUT).bounds.top)
        // At the foot, where Settings is.
        val sheet = rule.node(AgentDrawerTags.SHEET).bounds
        val logout = rule.node(AgentDrawerTags.LOGOUT).bounds
        assertDp("Logout at the foot", sheet.bottom - 8.dp, logout.bottom)
        rule.node(AgentDrawerTags.LOGOUT).performClick()
        rule.node(AgentDrawerTags.HEADER).performClick()
        rule.node(AccountMenuTags.entry("c2")).performClick()
        assertEquals(listOf("logout", "switch:c2"), picked)
    }

    @Test
    fun theLitItemIsAFullPillAndTheHeaderAndSettingsAreItemsOfItsSize() {
        val accounts = AccountMenu(listOf(AccountMenuEntry("c1", "Studio", agent = true, active = true)))
        rule.setHappyContent {
            AgentDrawer(
                name = "Studio", accounts = accounts, items = AgentDrawerItems.of(feed), selected = AgentDrawerItems.HOME,
                onSwitchAccount = {}, onConnect = {}, onHome = {}, onPlace = {}, onSettings = {},
            )
        }
        val home = rule.node(AgentDrawerTags.item(AgentDrawerItems.HOME)).bounds
        assertBox("home item", home, 12.dp, home.top, 296.dp, 56.dp)
        // The switcher and Settings are the items' 56 pill, on the same keylines: a full-width, 56-high target each.
        val header = rule.node(AgentDrawerTags.HEADER).bounds
        assertBox("header", header, home.left, header.top, home.width, 56.dp)
        val settings = rule.node(AgentDrawerTags.SETTINGS).bounds
        assertBox("settings", settings, home.left, settings.top, home.width, 56.dp)
        val touch = rule.node(AgentDrawerTags.SETTINGS).fetchSemanticsNode().touchBoundsInRoot
        assertEquals(56f, touch.height / rule.density.density, 0.34f)

        // The lit pill's ends are half circles (radius = height / 2): a few pixels in from its end, the fill
        // is as tall as that circle's chord there; a card's 26 on the 56 would leave flat sides, 5 px taller.
        val image = rule.node(AgentDrawerTags.item(AgentDrawerItems.HOME)).captureToImage().toPixelMap()
        val fill = image[image.width * 3 / 4, image.height / 2].toArgb()
        val ground = image[0, 0].toArgb()
        assertTrue("the pill is lit against the drawer", fill != ground)
        val radius = image.height / 2f
        for (x in listOf(3, 8, 20)) {
            val tall = (0 until image.height).count { y -> close(image[x, y].toArgb(), fill) }
            val chord = 2 * kotlin.math.sqrt(radius * radius - (radius - x - 0.5f) * (radius - x - 0.5f))
            assertEquals("the fill's height $x px in", chord, tall.toFloat(), 2.5f)
        }
    }

    /** Within a step of [b] in each channel, as an edge's antialiasing isn't. */
    private fun close(a: Int, b: Int) = listOf(16, 8, 0).all { ((a shr it and 0xff) - (b shr it and 0xff)) in -2..2 }
}
