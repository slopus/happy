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
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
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

    private val request = com.slopus.happy.connection.ComputerRequest(
        "r", com.slopus.happy.connection.ComputerCode.parse(com.slopus.happy.connection.ComputerCode.PREFIX + "A".repeat(43))!!, "", "", "Sam's MacBook",
        com.slopus.happy.connection.ComputerPlatform.entries.first(), emoji, Long.MAX_VALUE,
    )

    /** Computer sign-in's answers and pairing's are one pair; answered, the words stay where they are. */
    private fun assertPair(scale: Float, stacked: Boolean) {
        var step by mutableStateOf<ComputerStep?>(ComputerStep.Compare(request))
        var pairing by mutableStateOf<PairingState>(PairingState.Compare("Steve's Mac", emoji))
        rule.setHappyContent {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, scale)) {
                step?.let { ComputerSignInScreen(it, "Acme", {}, {}, {}, {}, onboarding = false) }
                    ?: PairingScreen(pairing, {}, {}, {}, {})
            }
        }
        fun check(matchTag: String, mismatchTag: String) {
            val match = rule.node(matchTag).bounds
            val mismatch = rule.node(mismatchTag).bounds
            assertDp("as wide", mismatch.right - mismatch.left, match.right - match.left)
            assertDp("as tall", mismatch.bottom - mismatch.top, match.bottom - match.top)
            if (stacked) {
                assertDp("one edge", mismatch.left, match.left)
                assertDp("the match on top, 12 over the other", mismatch.top - 12.dp, match.bottom)
            } else {
                assertDp("side by side", mismatch.top, match.top)
                assertDp("the match last, 12 on", mismatch.right + 12.dp, match.left)
            }
            assertDp("on the bottom line", (640 - 16).dp, mismatch.bottom)
        }
        fun title() = rule.node(com.slopus.happy.ui.start.HeroStepTags.TITLE).bounds
        check(ComputerSignInTags.MATCH, ComputerSignInTags.MISMATCH)
        val asked = title()
        step = ComputerStep.Granting(request)
        rule.waitForIdle()
        rule.node(ComputerSignInTags.MATCH).assertDoesNotExist()
        assertEquals(asked, title())
        step = null
        rule.waitForIdle()
        check(PairingTags.MATCH, PairingTags.MISMATCH)
    }

    @Test @Config(qualifiers = "w360dp-h640dp-xhdpi") fun theAnswersStandSideBySideOnASmallPhone() = assertPair(1f, stacked = false)
    @Test @Config(qualifiers = "w360dp-h640dp-xhdpi") fun answersThatDontFitAreStackedTheMatchOnTop() = assertPair(1.6f, stacked = true)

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
