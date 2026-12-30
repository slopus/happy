package com.slopus.happy.ui.quests

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.quests.Quest
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.cards.CardListTags
import com.slopus.happy.ui.layout.ProvideWindowLayout
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The Quests page ([QuestsScreen]): its rows, whose Edit each offers, and what it is with none, before the first read and after one that failed. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class QuestsLayoutTest {
    @get:Rule val rule = createComposeRule()

    private val mine = Quest("q2", "Ship the bridge", ownerUserId = "sam")
    private val theirs = Quest("q1", "", ownerUserId = "bo")
    private var state by mutableStateOf<QuestsState>(QuestsState.Listed(listOf(mine, theirs)))
    private val asked = ArrayList<String>()

    private fun show() {
        rule.setHappyContent {
            ProvideWindowLayout(Modifier.fillMaxSize()) {
                QuestsScreen(
                    state, onBack = {}, onOpen = { asked += "open ${it.id}" }, onRetry = { asked += "retry" },
                    owner = { mapOf("sam" to "Sam Lee", "bo" to "Bo Hall")[it.ownerUserId] }, editable = { it.ownerUserId == "sam" }, onEdit = { asked += "edit ${it.id}" },
                )
            }
        }
        rule.waitForIdle()
    }

    @Test fun rowsAreOneCardInTheGivenOrderWithTheirNamesAndOwners() {
        show()
        rule.onNodeWithText("Quests").assertIsDisplayed()
        val first = rule.node(QuestsTags.quest("q2")).bounds
        val second = rule.node(QuestsTags.quest("q1")).bounds
        assertEquals("60 high", 60f, (first.bottom - first.top).value, 1f)
        assertEquals("one card", first.bottom.value, second.top.value, 1f)
        for (words in listOf("Ship the bridge", "Sam Lee", "Untitled quest", "Bo Hall")) rule.onNodeWithText(words).assertIsDisplayed()
        // Nothing to search or make here.
        rule.onNode(hasSetTextAction()).assertDoesNotExist()
        rule.node(QuestsTags.quest("q1")).performClick()
        assertEquals(listOf("open q1"), asked)
    }

    @Test fun aQuestWithNoOwnerIsItsNameAloneAndOffersNoEdit() {
        state = QuestsState.Listed(listOf(Quest("q3", "Harbour", ownerUserId = null)))
        show()
        rule.onNodeWithText("Harbour").assertIsDisplayed()
        rule.onNodeWithTag(CardListTags.SUBTITLE, useUnmergedTree = true).assertDoesNotExist()
        rule.node(QuestsTags.quest("q3")).performTouchInput { longClick() }
        rule.waitForIdle()
        rule.onNodeWithText("Edit").assertDoesNotExist()
    }

    @Test fun aHeldRowOffersItsOwnerEditAndNobodyElseAnything() {
        show()
        rule.node(QuestsTags.quest("q1")).performTouchInput { longClick() }
        rule.waitForIdle()
        rule.onNodeWithText("Edit").assertDoesNotExist()
        rule.node(QuestsTags.quest("q2")).performTouchInput { longClick() }
        rule.waitForIdle()
        rule.onNodeWithText("Edit").performClick()
        assertEquals(listOf("edit q2"), asked.filter { it.startsWith("edit") })
    }

    @Test fun loadingFailedAndEmptyAreToldApart() {
        assertEquals(QuestsState.Loading, QuestsState.of(null, failed = false))
        assertEquals(QuestsState.Failed, QuestsState.of(null, failed = true))
        assertEquals(QuestsState.Listed(emptyList()), QuestsState.of(emptyList(), failed = true))
        state = QuestsState.Loading
        show()
        rule.onNodeWithText("Loading quests…").assertIsDisplayed()
        rule.runOnIdle { state = QuestsState.Failed }
        rule.node(QuestsTags.FAILED).assertIsDisplayed()
        rule.onNodeWithText("Retry").performClick()
        assertEquals(listOf("retry"), asked)
        rule.runOnIdle { state = QuestsState.Listed(emptyList()) }
        rule.node(QuestsTags.FAILED).assertDoesNotExist()
        rule.onNodeWithText("No quests yet").assertIsDisplayed()
        rule.onNodeWithText("Ask an agent to make one and it appears here.").assertIsDisplayed()
    }

    @Test @Config(qualifiers = "w1280dp-h800dp-xhdpi")
    fun onATabletTheCardHoldsToTheContentColumn() {
        show()
        val row = rule.node(QuestsTags.quest("q2")).bounds
        assertTrue("held: ${row.width}", row.width <= 800.dp)
        assertEquals("centred", 640f, (row.left + row.right).value / 2, 1f)
    }
}
