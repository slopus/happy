package com.slopus.happy.ui.conversation

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsNotFocused
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.isSelectable
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.TOLERANCE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.chat.NewWorkTags
import com.slopus.happy.ui.components.HeaderTags
import com.slopus.happy.ui.components.StateArt
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

internal const val SMALL = "w360dp-h640dp-xhdpi"
/** A narrow foldable's cover (Z Fold5), and a flip phone's (Z Flip's Flex Window), shorter than it is anywhere else. */
internal const val COVER = "w344dp-h748dp-xhdpi"
internal const val FLIP = "w360dp-h380dp-xhdpi"

/** The New Tab (NewTab.kt): a list that only picks, its two pickers, and the new-thread page it opens. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class NewTabLayoutTest {
    @get:Rule
    val rule = createComposeRule()

    private fun list(page: NewTabSample = NewTabSample()) = page.also { rule.setHappyContent { it.List() }; it.insets(rule) }
    private fun rows() = NewTabSample.rows.map { rule.node(it).bounds }
    private val header get() = rule.node(HeaderTags.BAR).bounds.bottom

    @Test fun `one full-width list from the header's foot, in order, that asks for nothing`() {
        list()
        rule.onNodeWithText("New Tab").assertIsDisplayed()
        val rows = rows()
        assertTrue("the first row at the header's foot: $header, ${rows.first().top}", rows.first().top >= header - TOLERANCE && rows.first().top <= header + 24.dp)
        rows.forEachIndexed { index, row ->
            assertDp("row $index starts at the edge", 0, row.left)
            assertDp("row $index is full width", PHONE_WIDTH, row.width)
            assertDp("row $index is 56", NewTabSpec.row, row.height)
            if (index > 0) assertDp("row $index follows the last", rows[index - 1].bottom, row.top)
        }
        // No field, nothing picked, no composer.
        rule.onNode(hasSetTextAction()).assertDoesNotExist()
        rule.onNode(isSelectable()).assertDoesNotExist()
        rule.node(ConversationComposerTags.COMPOSER).assertDoesNotExist()
    }

    @Test fun `each row opens its page, and a dimmed one opens nothing`() {
        val page = list()
        rule.node(NewTabTags.THREAD).performClick()
        rule.node(NewTabTags.goTo("plugins")).performClick()
        rule.node(NewTabTags.goTo("widgets")).assertIsNotEnabled().performClick()
        assertEquals(listOf(NewTabTags.THREAD, NewTabTags.goTo("plugins")), page.opened)
    }

    @Test fun `without Happy Messaging Channel and DM can't be tapped`() {
        list(NewTabSample(messaging = false))
        rule.node(NewTabTags.CHANNEL).assertIsNotEnabled()
        rule.node(NewTabTags.DM).assertIsNotEnabled()
    }

    private fun assertScrollsToItsEnd() {
        list()
        repeat(6) { rule.node(NewTabTags.PANEL).performTouchInput { swipeUp() } }
        rule.waitForIdle()
        val last = rule.node(NewTabTags.goTo("files"))
        last.assertIsDisplayed()
        val panel = rule.node(NewTabTags.PANEL).bounds
        assertTrue("the last row whole: ${last.bounds}, $panel", last.bounds.bottom <= panel.bottom)
    }

    @Test @Config(qualifiers = SMALL)
    fun `on a small phone the list scrolls to its end`() = assertScrollsToItsEnd()

    @Test @Config(qualifiers = "w891dp-h340dp-xxhdpi")
    fun `on its side the list scrolls to its end`() = assertScrollsToItsEnd()

    @Test @Config(qualifiers = PHONE, fontScale = 1.3f)
    fun `a larger font makes the rows taller, all alike`() {
        list()
        val heights = rows().map { it.height }
        assertTrue("rows grew: $heights", heights.all { it > NewTabSpec.row })
        assertEquals("rows alike: $heights", 1, heights.map { it.value.toInt() }.distinct().size)
    }

    @Test @Config(qualifiers = "w1280dp-h800dp-xhdpi")
    fun `on a tablet the list holds to the content column`() {
        list()
        val row = rule.node(NewTabTags.THREAD).bounds
        assertTrue("held: ${row.width}", row.width <= 800.dp)
        assertEquals("centred", (row.left + row.right).value / 2, 640f, 1f)
    }

    @Test fun `the channel picker finds a channel, or makes the name typed`() {
        val page = NewTabSample()
        rule.setHappyContent { page.Channels() }
        rule.node(NewTabTags.RECENT).assertExists()
        assertDp("56", NewTabSpec.row, rule.node(NewTabTags.item("channel-general")).bounds.height)
        rule.node(NewTabTags.NEW).performClick()
        rule.node(NewTabTags.FIELD).performTextInput("des")
        rule.node(NewTabTags.item("channel-general")).assertDoesNotExist()
        rule.node(NewTabTags.NEW).assertDoesNotExist()
        rule.node(NewTabTags.item("channel-design")).performClick()
        rule.node(NewTabTags.CREATE).performClick()
        assertEquals(listOf("new", "design", "create des"), page.opened)
        rule.node(NewTabTags.FIELD).performTextClearance()
        rule.node(NewTabTags.FIELD).performTextInput("design")
        rule.node(NewTabTags.CREATE).assertDoesNotExist()
    }

    @Test @Config(qualifiers = SMALL)
    fun `the DM picker's field stays under the header with what it finds over the keyboard`() {
        val page = NewTabSample()
        rule.setHappyContent { page.Dms() }
        rule.node(NewTabTags.PEOPLE).assertExists()
        page.insets(rule, NewTabSample.KEYBOARD)
        rule.node(NewTabTags.FIELD).performTextInput("ma")
        val row = rule.node(NewTabTags.item("person-Marina"))
        row.assertIsDisplayed()
        assertTrue("over the keyboard: ${row.bounds}", row.bounds.bottom <= (640 - NewTabSample.KEYBOARD).dp + TOLERANCE)
        assertTrue(rule.node(NewTabTags.FIELD).bounds.top >= header)
    }

    @Test fun `one row at a time is on its way, and the others wait`() {
        val page = NewTabSample()
        page.working = "person-Sofia"
        rule.setHappyContent { page.Dms() }
        rule.node(NewTabTags.WORKING).assertIsDisplayed()
        rule.node(NewTabTags.item("person-Sofia")).performClick()
        rule.node(NewTabTags.item("person-Max")).performClick()
        rule.node(NewTabTags.NEW).performClick()
        assertEquals(emptyList<String>(), page.opened)
    }

    @Test fun `a new thread is new work's own page, its composer focused as it opens`() {
        rule.setHappyContent { NewTabSample().Thread() }
        rule.node(ConversationComposerTags.INPUT).assertIsFocused()
        rule.node(NewWorkTags.art(StateArt.Action)).assertExists()
        rule.node(NewWorkTags.NOTE).assertExists()
        rule.node(NewTabTags.THREAD).assertDoesNotExist()
    }

    @Test fun `with home cards a new thread waits for a tap on its composer`() {
        rule.setHappyContent { NewTabSample(cards = true).Thread() }
        rule.node(HomeCardsTags.STACK).assertIsDisplayed()
        rule.node(ConversationComposerTags.INPUT).assertIsNotFocused()
    }

    /** With the keyboard up a private thread's timer is whole between the header and the composer, and opens its menu there. */
    private fun assertTimerInReach() {
        val page = NewTabSample(privateTasks = true)
        page.choice = page.choice.copy(private = true)
        rule.setHappyContent { page.Thread() }
        page.insets(rule, NewTabSample.KEYBOARD)
        val timer = rule.node(PrivateTaskTags.TIMER)
        val (header, composer) = rule.node(ConversationScreenTags.BAR).bounds.bottom to rule.node(ConversationComposerTags.PILL).bounds.top
        assertTrue("under the header at $header: ${timer.bounds}", timer.bounds.top >= header)
        assertTrue("over the composer at $composer: ${timer.bounds}", timer.bounds.bottom <= composer)
        timer.performTouchInput { click(topCenter + Offset(0f, 2f)) }
        rule.onNodeWithText("1 day").performClick()
        rule.runOnIdle { assertEquals(86_400_000L, page.choice.selfDestructAfterMs) }
    }

    @Test fun `a private thread's timer is in reach with the keyboard up`() = assertTimerInReach()

    @Test @Config(qualifiers = SMALL)
    fun `on a small phone too`() = assertTimerInReach()

    @Test @Config(qualifiers = SMALL, fontScale = 1.3f)
    fun `on a small phone with a larger font too`() = assertTimerInReach()

    /** New Task on a small screen, its keyboard up and down, Shared and Private: all of it between the bar and the composer. */
    private fun assertClear(keyboard: Int = NewTabSample.KEYBOARD) {
        val page = NewTabSample(privateTasks = true)
        rule.setHappyContent { page.Thread() }
        for (up in listOf(0, keyboard)) for (private in listOf(false, true)) {
            page.insets(rule, up)
            page.choice = page.choice.copy(private = private)
            rule.waitForIdle()
            val (bar, composer) = rule.node(ConversationScreenTags.BAR).bounds.bottom to rule.node(ConversationComposerTags.PILL).bounds.top
            for (tag in listOf(NewWorkTags.art(if (private) StateArt.Private else StateArt.Action), if (private) PrivateTaskTags.TIMER else NewWorkTags.NOTE, PrivateTaskTags.NOTE)) {
                val node = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().firstOrNull { it.layoutInfo.isPlaced } ?: continue
                val at = rule.node(tag).bounds
                assertTrue("$tag at $at, between $bar and $composer (keyboard $up, private $private): ${node.id}", at.top >= bar - TOLERANCE && at.bottom <= composer + TOLERANCE)
            }
        }
    }

    @Test @Config(qualifiers = SMALL) fun `new work stays clear of the bar and the composer on a small phone`() = assertClear()
    @Test @Config(qualifiers = SMALL, fontScale = 2f) fun `with large text too`() = assertClear()
    @Test @Config(qualifiers = COVER) fun `and on a foldable's cover`() = assertClear()
    @Test @Config(qualifiers = FLIP) fun `and on a flip phone's`() = assertClear(keyboard = 200)
}
