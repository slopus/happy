package com.slopus.happy.ui.connection

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.isHeading
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.AgentConnection
import com.slopus.happy.connection.PairingState
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertActionsLabelled
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The pairing screen through each state, under the standard header. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PairingScreenTest {
    @get:Rule val rule = createComposeRule()

    private val emoji = listOf("🌀", "👗", "⏳", "👟")

    @Test
    fun eachStateShowsWhatToDoNext() {
        var state by mutableStateOf<PairingState?>(PairingState.Connecting("Steve's Mac"))
        var confirmed = 0
        var rejected = 0
        var done = 0
        var back = 0
        rule.setHappyContent {
            PairingScreen(state, onConfirm = { confirmed++ }, onReject = { rejected++ }, onBack = { back++ }, onDone = { done++ })
        }
        rule.onNode(isHeading(), useUnmergedTree = true).assertExists()
        rule.onNodeWithText("Connect Happy Agent").assertExists()
        rule.node(PairingTags.SPINNER).assertExists()
        rule.onNodeWithText("Steve's Mac", substring = true).assertExists()
        val idle = rule.onAllNodes(hasClickAction()).fetchSemanticsNodes().size

        state = PairingState.Compare("Steve's Mac", emoji)
        rule.node(PairingTags.EMOJI).assertContentDescriptionEquals("🌀 👗 ⏳ 👟")
        rule.assertActionsLabelled()
        rule.node(PairingTags.MATCH).performClick()
        rule.node(PairingTags.MISMATCH).performClick()
        assertEquals(1, confirmed)
        assertEquals(1, rejected)

        state = PairingState.Confirming("Steve's Mac", emoji)
        rule.node(PairingTags.EMOJI).assertExists()
        rule.node(PairingTags.SPINNER).assertExists()
        rule.node(PairingTags.MATCH).assertDoesNotExist()

        // Paired: it opens by itself, so there is nothing to press. No Done, no Connect.
        state = PairingState.Paired(AgentConnection(id = "c1", name = "Studio", addedAt = 0))
        rule.onNodeWithText("Connected to Studio").assertExists()
        rule.node(PairingTags.SPINNER).assertExists()
        rule.node(PairingTags.DONE).assertDoesNotExist()
        rule.node(PairingTags.MATCH).assertDoesNotExist()
        assertEquals("only Back can be pressed, as while connecting", idle, rule.onAllNodes(hasClickAction()).fetchSemanticsNodes().size)
        assertEquals(0, done)

        state = PairingState.Failed("Steve's Mac", "This pairing code has expired.")
        rule.onNodeWithText("This pairing code has expired.").assertExists()
        rule.node(PairingTags.DONE).performClick()
        assertEquals(1, done)
        assertEquals(0, back)
    }
}
