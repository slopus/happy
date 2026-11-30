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
            Wire.bot("bs", "Chief", Wire.agent("abs"), orderKey = "0").with("kind", "shared"),
        ),
        tasks = listOf(Wire.task("t1", "Fix login", Wire.agent("at1"))),
        memberships = listOf(Wire.membership("t1", "1")),
        projects = listOf(Wire.project("p1", "happy", listOf(Wire.agent("ap1", title = "Android home")))),
    )
    private val feed = AgentFeed.derive(AgentHomeLayoutTest.catalog(bootstrap), feedUnread = 3, plugins = true, pipelines = true)

    @Test
    fun theDrawerListsHomesPlacesInItsOrderAndNoSurface() {
        val items = AgentDrawerItems.of(feed)
        // Desktop's first group: a Surface the person joined is no item; the shared bot stays on home.
        assertEquals(
            listOf(MainPanelKey.FEED, MainPanelKey.ARTIFACTS, MainPanelKey.PLUGINS, MainPanelKey.PIPELINES),
            items.places.map { it.panelKey() },
        )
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
    fun homeWithTheDrawerIsTheSharedBotBotsAndTasksAlone() {
        val keys = feed.withoutPlaces().rows.map { it.key }
        assertEquals(listOf("section-places", "agent-abs", "section-bots", "agent-ab1", "section-tasks", "agent-at1"), keys)
        // With no shared bot, the places' heading goes too.
        val plain = AgentFeed.derive(AgentHomeLayoutTest.catalog(Wire.bootstrap(bots = listOf(Wire.bot("b1", "Happy", Wire.agent("ab1"))))))
        assertEquals(listOf("section-bots", "agent-ab1"), plain.withoutPlaces().rows.map { it.key })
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
