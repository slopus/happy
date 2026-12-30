package com.slopus.happy.ui.connection

import androidx.activity.OnBackPressedDispatcher
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.isHeading
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.AgentConnection
import com.slopus.happy.connection.PairingState
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertActionsLabelled
import com.slopus.happy.ui.node
import com.slopus.happy.ui.assertDp
import androidx.compose.ui.unit.dp
import com.slopus.happy.ui.bounds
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
        // The system's Back, as the stack under the screen would take it.
        var left = 0
        lateinit var system: OnBackPressedDispatcher
        rule.setHappyContent {
            system = LocalOnBackPressedDispatcherOwner.current!!.onBackPressedDispatcher
            BackHandler { left++ }
            PairingScreen(state, onConfirm = { confirmed++ }, onReject = { rejected++ }, onBack = { back++ }, onDone = { done++ })
        }
        rule.onNode(isHeading(), useUnmergedTree = true).assertExists()
        rule.onNodeWithText("Link your computer").assertExists()
        rule.node(PairingTags.SPINNER).assertExists()
        rule.onNodeWithText("Steve's Mac", substring = true).assertExists()

        state = PairingState.Compare("Steve's Mac", emoji)
        rule.node(PairingTags.EMOJI).assertContentDescriptionEquals("🌀 👗 ⏳ 👟")
        rule.assertActionsLabelled()
        // Neither answer is the default: the same neutral pill, as wide, as tall, its label as heavy (Kirill), side by side, the match last.
        val match = rule.node(PairingTags.MATCH).bounds
        val mismatch = rule.node(PairingTags.MISMATCH).bounds
        assertDp("as wide", mismatch.right - mismatch.left, match.right - match.left)
        assertDp("the match last, 12 on", mismatch.right + 12.dp, match.left)
        assertDp("side by side", mismatch.top, match.top)
        assertDp("as tall", mismatch.bottom, match.bottom)
        assertDp("16 above the bottom", (891 - 16).dp, match.bottom)
        rule.node(PairingTags.MATCH).performClick()
        rule.node(PairingTags.MISMATCH).performClick()
        assertEquals(1, confirmed)
        assertEquals(1, rejected)
        // Back leaves, which rejects the pairing: the bar's and the system's.
        rule.onNodeWithContentDescription("Back").performClick()
        rule.runOnIdle { system.onBackPressed() }
        assertEquals(1, back)
        assertEquals(1, left)

        state = PairingState.Confirming("Steve's Mac", emoji)
        rule.node(PairingTags.EMOJI).assertExists()
        rule.node(PairingTags.SPINNER).assertExists()
        rule.node(PairingTags.MATCH).assertDoesNotExist()

        // Paired: it opens by itself, so there is nothing to press. No Done, no Connect, and no way back to the
        // screen the code was scanned from while the account switches.
        val kept = AgentConnection(id = "c1", name = "Studio", addedAt = 0)
        state = PairingState.Paired(kept)
        rule.onNodeWithText("Connected to Studio").assertExists()
        rule.node(PairingTags.SPINNER).assertExists()
        rule.node(PairingTags.DONE).assertDoesNotExist()
        rule.node(PairingTags.MATCH).assertDoesNotExist()
        assertEquals("nothing can be pressed", 0, rule.onAllNodes(hasClickAction()).fetchSemanticsNodes().size)
        rule.runOnIdle { system.onBackPressed() }
        assertEquals(1, left)
        assertEquals(0, done)

        // It didn't open by itself: no spinner left turning, Done opens it, and Back works again.
        state = PairingState.Paired(kept, opening = false)
        rule.onNodeWithText("Connected to Studio").assertExists()
        rule.node(PairingTags.SPINNER).assertDoesNotExist()
        rule.node(PairingTags.DONE).performClick()
        assertEquals(1, done)
        rule.onNodeWithContentDescription("Back").performClick()
        rule.runOnIdle { system.onBackPressed() }
        assertEquals(2, back)
        assertEquals(2, left)

        state = PairingState.Failed("Steve's Mac", "This pairing code has expired.")
        rule.onNodeWithText("This pairing code has expired.").assertExists()
        rule.node(PairingTags.DONE).performClick()
        assertEquals(2, done)
    }
}
