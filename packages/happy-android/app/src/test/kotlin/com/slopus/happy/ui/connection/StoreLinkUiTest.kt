package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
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
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.CreditServer
import com.slopus.happy.agent.Money
import com.slopus.happy.agent.StoreSubscription
import com.slopus.happy.payments.Offer
import com.slopus.happy.payments.StoreLink
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.components.PickerSheetTags
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.theme.HappyTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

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
        text("$20 of credits are added to Acme every month.").assertIsDisplayed()
        assertTrue(rule.node(AgentVoiceTags.PAGE_CREDITS).bounds.top > rule.node(AgentVoiceTags.PAGE_THANKS).bounds.bottom)
        assertTrue(rule.node(AgentVoiceTags.PAGE_MANAGE).bounds.top >= rule.node(AgentVoiceTags.PAGE_SERVER).bounds.bottom)
        rule.onAllNodes(hasScrollAction()).assertCountEquals(0)
        text("Change server").performClick()
        rule.waitForIdle()
        assertEquals(1, opened)
        // Nothing to choose between.
        says(StoreLink.State.Linked(linked, servers.take(1)))
        rule.node(AgentVoiceTags.PAGE_SERVER).assertDoesNotExist()
        says(StoreLink.State.Linked(waiting, servers))
        text("Your $20 of monthly credits are waiting for a server.").assertIsDisplayed()
        text("Choose server").assertIsDisplayed()
        says(StoreLink.State.Linked(linked.copy(status = StoreSubscription.Status.NonRenewing), servers))
        text("This subscription won’t renew, so no more credits will be added.").assertIsDisplayed()
        says(StoreLink.State.Elsewhere)
        text("This subscription is linked to another Happy account.").assertIsDisplayed()
        rule.node(AgentVoiceTags.PAGE_SERVER).assertDoesNotExist()
    }

    @Test
    fun thePickerListsTheServersAndLocksWhileOneIsSaved() {
        var choosing by mutableStateOf(StoreLink.Choosing(waiting, servers))
        val chosen = ArrayList<String>()
        rule.setHappyContent { StoreLinkPanel(choosing) { chosen += it } }
        rule.waitForIdle()
        assertDp("title 24 in", 24.dp, rule.node(StoreLinkTags.TITLE).bounds.left)
        val rows = servers.map { rule.node(PickerSheetTags.option(it.id)).bounds }
        for ((index, row) in rows.withIndex()) {
            assertDp("row $index full width", PHONE_WIDTH.dp, row.right - row.left)
            assertDp("row $index 56", 56.dp, row.bottom - row.top)
            if (index > 0) assertDp("row $index follows", rows[index - 1].bottom, row.top)
        }
        rule.node(StoreLinkTags.FAILED).assertDoesNotExist()
        text("Beta Robotics").performClick()
        assertEquals(listOf("b"), chosen)
        choosing = choosing.copy(saving = "b")
        rule.waitForIdle()
        for (server in servers) rule.node(PickerSheetTags.option(server.id)).assertIsNotEnabled()
        choosing = choosing.copy(saving = null, failed = true)
        rule.waitForIdle()
        rule.node(StoreLinkTags.FAILED).assertIsDisplayed()
        choosing = StoreLink.Choosing(linked, servers)
        rule.waitForIdle()
        text("The change applies from the next payment.").assertIsDisplayed()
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
