package com.slopus.happy.ui.share

import android.graphics.Bitmap
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.isPopup
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.conversation.LocalNow
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuEntry
import com.slopus.happy.ui.node
import com.slopus.happy.ui.picker.ChatPickerFixtures
import com.slopus.happy.ui.picker.ChatPickerKinds
import com.slopus.happy.ui.picker.ChatPickerScreen
import com.slopus.happy.ui.picker.ChatPickerTags
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

private val acme = AccountMenuEntry("c1", "Acme", "acme.example", agent = true, active = true)
private val studio = AccountMenuEntry("c2", "Studio", "studio.example", agent = true)
private val relay = AccountMenuEntry("h1", "Sam")
private val revoked = AccountMenuEntry("c3", "Old team", agent = true, attention = true)

private fun androidx.compose.ui.test.junit4.ComposeContentTestRule.picker(entries: List<AccountMenuEntry>, dark: Boolean = false, onSwitch: (String) -> Unit = {}) =
    setHappyContent(dark) {
        CompositionLocalProvider(LocalNow provides { ChatPickerFixtures.NOW }) {
            ChatPickerScreen("Send to…", ChatPickerFixtures.content(ChatPickerKinds.MessagingAndAgents), {}, {}, actions = { ShareServers(AccountMenu(entries), onSwitch) })
        }
    }

/** The other servers behind the open one's picture, at the end of the share picker's bar. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class ShareServersTest {
    @get:Rule val rule = createComposeRule()

    @Test
    fun anotherServerIsATapAwayAndOnlyOnesThatCanOpen() {
        val switched = ArrayList<String>()
        rule.picker(listOf(relay, acme, studio, revoked)) { switched += it }
        val button = rule.node(ShareTags.SERVER)
        button.assertHasClickAction()
        val at = button.bounds()
        assertTrue("$at is a whole target", at.width >= 44.dp && at.height >= 44.dp)
        assertTrue("$at is at the end", at.right <= PHONE_WIDTH.dp && at.left > (PHONE_WIDTH / 2).dp)
        assertTrue("over the list", at.bottom <= rule.node(ChatPickerTags.SEARCH).bounds().bottom)
        button.performClick()
        rule.node(ShareTags.server("c1")).assertIsSelected()
        for (absent in listOf("h1", "c3")) assertEquals(0, rule.onAllNodesWithTag(ShareTags.server(absent)).fetchSemanticsNodes().size)
        rule.node(ShareTags.server("c2")).performClick()
        assertEquals(listOf("c2"), switched)
        assertEquals("the menu is away", 0, rule.onAllNodesWithTag(ShareTags.server("c2")).fetchSemanticsNodes().size)
    }

    @Test
    fun theOnlyServerNeedsNoButton() {
        rule.picker(listOf(relay, acme, revoked))
        rule.onNodeWithText("Send to…").assertExists()
        assertEquals(0, rule.onAllNodesWithTag(ShareTags.SERVER).fetchSemanticsNodes().size)
    }
}

/** The share picker as pictures, with `HAPPY_SHOTS_DIR` set. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SharePickerShots {
    @get:Rule val rule = createComposeRule()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)

    private fun shot(name: String, dark: Boolean = false, menu: Boolean = false) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        rule.picker(listOf(acme, studio), dark)
        fun settle() = repeat(20) { rule.waitForIdle(); Thread.sleep(40); org.robolectric.shadows.ShadowLooper.idleMainLooper() }
        settle()
        if (menu) { rule.node(ShareTags.SERVER).performClick(); settle() }
        val root = if (menu) rule.onNode(isPopup()) else rule.onAllNodes(isRoot()).onFirst()
        File(dir, "$name${if (dark) "-dark" else ""}.png").outputStream().use { root.captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun picker() = shot("share-picker")
    @Test fun pickerDark() = shot("share-picker", dark = true)
    @Test @Config(qualifiers = PHONE, fontScale = 2f) fun pickerLarge() = shot("share-picker-large-text")
    @Test fun servers() = shot("share-servers", menu = true)
}
