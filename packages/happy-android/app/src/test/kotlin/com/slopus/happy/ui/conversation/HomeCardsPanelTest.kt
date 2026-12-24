package com.slopus.happy.ui.conversation

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.HomeCard
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.conversation.NewWork
import com.slopus.happy.conversation.WorkChoice
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.chat.NewWorkTags
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * New work's home cards: collapsed, "Hello again 👋" over the first card's
 * pill with the next two peeking 8 under it, each 12 narrower a side,
 * centred between the bar and the composer, in place of the wand and note;
 * tapped, every card as a list with its action, a ✕ closing it; an action
 * starts its card. No cards, a bot's choice or a private task: new work as
 * it was.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class HomeCardsPanelTest {
    @get:Rule
    val rule = createComposeRule()

    private val cards = listOf(
        HomeCard("audit", "Audit a dependency", "Check one package for risk", HomeCard.Icon.Emoji("🔍"), "Audit the dependency"),
        HomeCard("grinder", "Compare grinders", "A table of the best home grinders under $500", HomeCard.Icon.Emoji("☕"), "Build grinder comparison"),
        HomeCard("plain", "No picture", "", null, "Go"),
        HomeCard("pic", "Pictured", "From the server", HomeCard.Icon.Image("/v0/home-cards/images/abc", "1QcSHQRnh493V4dIh4eXh1h4kJUI", 512, 512), "Open"),
    )
    private var state by mutableStateOf(ConversationState(created = false, loaded = true, newWork = NewWork(WorkChoice(), bots = false)))
    private var shownCards by mutableStateOf(cards)
    private var starting by mutableStateOf<String?>(null)
    private val started = mutableListOf<String>()

    private val fetched = mutableListOf<String>()
    private val pictures = com.slopus.happy.agent.AgentPictures("c1") { path -> fetched += path; ByteArray(0) }

    private fun show() = rule.setHappyContent {
        androidx.compose.runtime.CompositionLocalProvider(com.slopus.happy.ui.connection.LocalAgentPictures provides pictures) {
            ConversationScreen(
                state,
                ConversationScreenActions(),
                homeCards = HomeCardsShown(shownCards, starting) { started += it.id },
            )
        }
    }

    @Test fun `collapsed, the greeting stands over the first card with two peeking under it, centred in new work's room`() {
        show()
        rule.node(NewWorkTags.PANEL).assertDoesNotExist()
        rule.onNodeWithText("Hello again 👋").assertExists()
        rule.onNodeWithText("What can I help with?").assertExists()
        val greeting = rule.node(HomeCardsTags.GREETING).bounds
        val stack = rule.node(HomeCardsTags.STACK).bounds
        val front = rule.node(HomeCardsTags.card("audit")).bounds
        assertDp("16 in", 16, front.left)
        assertDp("full width", 411 - 32, front.width)
        assertDp("24 under the greeting", greeting.bottom + 24.dp, stack.top)
        val one = rule.node(HomeCardsTags.behind(1)).bounds
        val two = rule.node(HomeCardsTags.behind(2)).bounds
        assertDp("the first behind shows 8 under", front.bottom + 8.dp, one.bottom)
        assertDp("the second 16", front.bottom + 16.dp, two.bottom)
        assertDp("12 narrower a side", front.left + 12.dp, one.left)
        assertDp("24 a side", front.left + 24.dp, two.left)
        assertDp("the stack takes the peeks' room", two.bottom, stack.bottom)
        // Only the first card's words, one line each, and no button.
        rule.onNodeWithText("Compare grinders").assertDoesNotExist()
        rule.node(HomeCardsTags.action("audit")).assertDoesNotExist()
        val bar = rule.node(ConversationScreenTags.BAR).bounds
        val composer = rule.node(ConversationComposerTags.COMPOSER).bounds
        assertEquals("centred between the bar and the composer", ((bar.bottom + composer.top) / 2).value, ((greeting.top + stack.bottom) / 2).value, 1.5f)
    }

    @Test fun `fewer cards peek fewer, one alone none`() {
        shownCards = cards.take(2)
        show()
        rule.node(HomeCardsTags.behind(1)).assertExists()
        rule.node(HomeCardsTags.behind(2)).assertDoesNotExist()
        shownCards = cards.take(1)
        rule.waitForIdle()
        rule.node(HomeCardsTags.behind(1)).assertDoesNotExist()
        assertDp("no peek room", rule.node(HomeCardsTags.card("audit")).bounds.bottom, rule.node(HomeCardsTags.STACK).bounds.bottom)
    }

    @Test fun `tapping the stack lists every card with its action, and the close collapses it again`() {
        show()
        rule.node(HomeCardsTags.STACK).performClick()
        rule.waitForIdle()
        rule.node(HomeCardsTags.LIST).assertExists()
        rule.node(HomeCardsTags.STACK).assertDoesNotExist()
        val first = rule.node(HomeCardsTags.card("audit")).bounds
        val second = rule.node(HomeCardsTags.card("grinder")).bounds
        assertDp("12 between cards", first.bottom + 12.dp, second.top)
        assertDp("16 in", 16, first.left)
        val action = rule.node(HomeCardsTags.action("audit")).bounds
        assertDp("the action spans the card inside its 16", first.width - 32.dp, action.width)
        assertTrue("the action at least 44", action.height >= 44.dp - 0.5.dp)
        assertDp("16 over the card's foot", first.bottom - 16.dp, action.bottom)
        rule.onNodeWithText("Build grinder comparison").assertExists()
        val close = rule.node(HomeCardsTags.CLOSE).bounds
        assertDp("the close at the content's end", 411 - 16, close.right)
        assertTrue("over the first card", close.bottom <= first.top)
        rule.node(HomeCardsTags.CLOSE).performClick()
        rule.waitForIdle()
        rule.node(HomeCardsTags.LIST).assertDoesNotExist()
        rule.node(HomeCardsTags.STACK).assertExists()
    }

    @Test fun `an action starts its card, and while one starts the others wait`() {
        show()
        rule.node(HomeCardsTags.STACK).performClick()
        rule.waitForIdle()
        rule.node(HomeCardsTags.action("grinder")).performClick()
        assertEquals(listOf("grinder"), started)
        starting = "grinder"
        rule.waitForIdle()
        rule.node(HomeCardsTags.action("audit")).assertIsNotEnabled()
        rule.node(HomeCardsTags.action("audit")).performClick()
        assertEquals(listOf("grinder"), started)
    }

    @Test fun `a card's image is read from the server once, in the icon's 48, and an emoji stays an emoji`() {
        shownCards = listOf(cards[3], cards[0])
        show()
        rule.waitForIdle()
        assertEquals(listOf("/v0/home-cards/images/abc"), fetched)
        val icon = rule.node(HomeCardsTags.icon("pic")).bounds
        assertDp("48", 48, icon.width)
        assertDp("square", icon.width, icon.height)
        rule.node(HomeCardsTags.STACK).performClick()
        rule.waitForIdle()
        rule.onNodeWithText("🔍", useUnmergedTree = true).assertExists()
        assertEquals("kept, not read again", 1, fetched.size)
        // No icon: no box, the words start at the card's inset.
        shownCards = listOf(cards[2])
        rule.waitForIdle()
        rule.node(HomeCardsTags.icon("plain")).assertDoesNotExist()
    }

    @Test fun `an image's ThumbHash keeps its transparency`() {
        val hash = HomeCardsShots.iconHash()
        val picture = com.slopus.happy.ui.components.ThumbHash.decode(hash)!!
        val bitmap = com.slopus.happy.ui.components.ThumbHash.toBitmap(picture)
        val corner = android.graphics.Color.alpha(bitmap.getPixel(0, 0))
        val middle = android.graphics.Color.alpha(bitmap.getPixel(bitmap.width / 2, bitmap.height / 2))
        assertTrue("the corner shows through ($corner)", corner < 128)
        assertTrue("the middle is solid ($middle)", middle > 200)
    }

    @Test fun `without cards, new work is as it was`() {
        shownCards = emptyList()
        show()
        rule.node(HomeCardsTags.PANEL).assertDoesNotExist()
        rule.node(NewWorkTags.PANEL).assertExists()
    }

    @Test fun `a private task shows its own words, not the cards`() {
        state = state.copy(newWork = NewWork(WorkChoice(private = true), bots = false, privateTasks = true))
        show()
        rule.node(HomeCardsTags.PANEL).assertDoesNotExist()
        rule.node(NewWorkTags.PANEL).assertExists()
    }

    @Test fun `once the work is made the cards go with it, leaving no wand behind`() {
        show()
        rule.node(HomeCardsTags.PANEL).assertExists()
        state = state.copy(created = true, newWork = null)
        rule.waitForIdle()
        rule.node(HomeCardsTags.PANEL).assertDoesNotExist()
        rule.node(NewWorkTags.PANEL).assertDoesNotExist()
    }
}
