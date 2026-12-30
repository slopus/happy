package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.CreditServer
import com.slopus.happy.agent.Money
import com.slopus.happy.agent.StoreSubscription
import com.slopus.happy.payments.Offer
import com.slopus.happy.payments.StoreLink
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.SettingsRoute
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.components.LocalOverlays
import com.slopus.happy.ui.components.Overlays
import com.slopus.happy.ui.components.PickerSheetTags
import com.slopus.happy.ui.components.TrackOverlay
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.theme.HappyTheme
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The credits line on Support Happy's page and the server picker
 * ([StoreLinkPanel]). With HAPPY_SHOTS_DIR set, both as `store-link-*.png`.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class StoreLinkUiTest {
    @get:Rule val rule = createComposeRule()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)

    private val servers = listOf(CreditServer("a", "Acme", true), CreditServer("b", "Beta Robotics", false), CreditServer("p", "Personal", false))
    private val linked = StoreSubscription("s1", true, StoreSubscription.Status.Active, "a", false, 1_800_000_000_000, Money(2000, "usd"))
    private val waiting = linked.copy(serverId = null, needsServer = true)

    private fun text(value: String) = rule.onNodeWithText(value, useUnmergedTree = true)

    private var credits by mutableStateOf<StoreLink.State>(StoreLink.State.None)
    private var opened = 0

    private fun support(dark: Boolean = false) {
        rule.setHappyContent(dark) { SupportScreen(Offer.Subscribed, onBack = {}, subscribedPrice = "$19.99", credits = credits, onServer = { opened++ }) }
        rule.waitForIdle()
    }

    private fun says(state: StoreLink.State) {
        credits = state
        rule.waitForIdle()
    }

    @Test
    fun theSupportPageSaysWhereTheCreditsGoOnlyOnceTheServerHas() {
        support()
        rule.node(AgentVoiceTags.PAGE_CREDITS).assertDoesNotExist()
        rule.node(AgentVoiceTags.PAGE_SERVER).assertDoesNotExist()
        says(StoreLink.State.Linked(linked, servers))
        text("$20.00 in credits is added to Acme each month.").assertIsDisplayed()
        assertTrue(rule.node(AgentVoiceTags.PAGE_CREDITS).bounds.top > rule.node(AgentVoiceTags.PAGE_THANKS).bounds.bottom)
        assertTrue(rule.node(AgentVoiceTags.PAGE_MANAGE).bounds.top >= rule.node(AgentVoiceTags.PAGE_SERVER).bounds.bottom)
        rule.onAllNodes(hasScrollAction()).assertCountEquals(0)
        text("Change Server").performClick()
        rule.waitForIdle()
        assertEquals(1, opened)
        // Nothing to choose between.
        says(StoreLink.State.Linked(linked, servers.take(1)))
        rule.node(AgentVoiceTags.PAGE_SERVER).assertDoesNotExist()
        says(StoreLink.State.Linked(waiting, servers))
        text("Choose which server gets your subscription’s credits.").assertIsDisplayed()
        text("Choose Server").assertIsDisplayed()
        says(StoreLink.State.Elsewhere)
        text("This subscription is linked to another Happy account.").assertIsDisplayed()
        rule.node(AgentVoiceTags.PAGE_SERVER).assertDoesNotExist()
    }

    @Test
    fun thePickerSelectsThenSavesAndLocksMeanwhile() {
        var choosing by mutableStateOf(StoreLink.Choosing(waiting, servers))
        val saved = ArrayList<String>()
        rule.setHappyContent { StoreLinkPanel(choosing) { saved += it } }
        rule.waitForIdle()
        assertDp("title 24 in", 24.dp, rule.node(StoreLinkTags.TITLE).bounds.left)
        val rows = servers.map { rule.node(PickerSheetTags.option(it.id)).bounds }
        for ((index, row) in rows.withIndex()) {
            assertDp("row $index full width", PHONE_WIDTH.dp, row.right - row.left)
            assertDp("row $index 56", 56.dp, row.bottom - row.top)
            if (index > 0) assertDp("row $index follows", rows[index - 1].bottom, row.top)
        }
        rule.node(StoreLinkTags.FAILED).assertDoesNotExist()
        rule.node(StoreLinkTags.SAVE).assertIsNotEnabled()
        text("Beta Robotics").performClick()
        rule.waitForIdle()
        assertTrue("a tap only selects", saved.isEmpty())
        rule.node(StoreLinkTags.SAVE).performClick()
        assertEquals(listOf("b"), saved)
        choosing = choosing.copy(saving = true)
        rule.waitForIdle()
        for (server in servers) rule.node(PickerSheetTags.option(server.id)).assertIsNotEnabled()
        choosing = choosing.copy(saving = false, failed = true)
        rule.waitForIdle()
        rule.node(StoreLinkTags.FAILED).assertIsDisplayed()
        // The selection is still there to save again.
        rule.node(StoreLinkTags.SAVE).performClick()
        assertEquals(listOf("b", "b"), saved)
    }

    @Test
    fun aChangeIsSavedOnlyWhenItIsOne() {
        val saved = ArrayList<String>()
        rule.setHappyContent { StoreLinkPanel(StoreLink.Choosing(linked, servers)) { saved += it } }
        rule.waitForIdle()
        text("The change applies from the next payment.").assertIsDisplayed()
        rule.node(StoreLinkTags.SAVE).assertIsNotEnabled()
        text("Personal").performClick()
        rule.waitForIdle()
        rule.node(StoreLinkTags.SAVE).performClick()
        assertEquals(listOf("p"), saved)
    }

    /** By itself the picker comes only on home or Support Happy's page, with nothing over it. */
    @Test
    fun theQuestionWaitsForAQuietHome() {
        lateinit var nav: NavHostController
        val overlays = Overlays()
        var menu by mutableStateOf(true)
        var quiet by mutableStateOf(true)
        var asks by mutableStateOf(true)
        var asked = 0
        rule.setHappyContent {
            CompositionLocalProvider(LocalOverlays provides overlays) {
                nav = rememberNavController()
                NavHost(nav, startDestination = HomeRoute) {
                    composable<HomeRoute> {}
                    composable<SettingsRoute> {}
                    composable<SupportRoute> {}
                }
                TrackOverlay(menu) { menu = false }
                StoreLinkQuestion(asks, nav, quiet) { asked++; asks = false }
            }
        }
        rule.waitForIdle()
        assertEquals("a menu is up", 0, asked)
        rule.runOnIdle { nav.navigate(SettingsRoute()); menu = false }
        rule.waitForIdle()
        assertEquals("another page", 0, asked)
        quiet = false
        rule.runOnIdle { nav.popBackStack() }
        rule.waitForIdle()
        assertEquals("a call or onboarding", 0, asked)
        quiet = true
        rule.waitForIdle()
        assertEquals(1, asked)
        rule.runOnIdle { nav.navigate(SupportRoute); asks = true }
        rule.waitForIdle()
        assertEquals("Support Happy", 2, asked)
    }

    private fun save(name: String) {
        rule.waitForIdle()
        val bitmap = rule.onAllNodes(isRoot())[0].captureToImage().asAndroidBitmap()
        dir!!.mkdirs()
        File(dir, "store-link-$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun supportShots(dark: Boolean) {
        assumeTrue(dir != null)
        support(dark)
        val suffix = if (dark) "dark" else "light"
        for ((name, state) in listOf("linked" to StoreLink.State.Linked(linked, servers), "waiting" to StoreLink.State.Linked(waiting, servers), "elsewhere" to StoreLink.State.Elsewhere)) {
            says(state)
            save("$name-$suffix")
        }
    }

    private fun pickerShot(dark: Boolean) {
        assumeTrue(dir != null)
        rule.setHappyContent(dark) { Box(Modifier.background(HappyTheme.colors.surface)) { StoreLinkPanel(StoreLink.Choosing(waiting, servers)) {} } }
        save("picker-" + if (dark) "dark" else "light")
    }

    @Test fun supportLight() = supportShots(false)
    @Test fun supportDark() = supportShots(true)
    @Test fun pickerLight() = pickerShot(false)
    @Test fun pickerDark() = pickerShot(true)

    @Test @Config(qualifiers = "+ru") fun pickerRussian() {
        assumeTrue(dir != null)
        rule.setHappyContent { Box(Modifier.background(HappyTheme.colors.surface)) { StoreLinkPanel(StoreLink.Choosing(waiting, servers)) {} } }
        save("picker-ru")
    }
}
