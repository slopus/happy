package com.slopus.happy.ui.feedback

import android.provider.Settings
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.UriHandler
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertHasNoClickAction
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.withKeyDown
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.feedback.FeedbackAnswer
import com.slopus.happy.feedback.FeedbackContext
import com.slopus.happy.feedback.FeedbackDraft
import com.slopus.happy.feedback.FeedbackDrafts
import com.slopus.happy.feedback.FeedbackPlace
import com.slopus.happy.feedback.FeedbackPlaceKind
import com.slopus.happy.feedback.FeedbackReport
import com.slopus.happy.feedback.FeedbackStore
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.assertActionsLabelled
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.components.StateAnimationTags
import com.slopus.happy.ui.components.StateArt
import com.slopus.happy.ui.components.StateCompositions
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.theme.HappyTheme
import java.io.IOException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The form at a phone's size: what it says is sent, its errors beside Send, its one size in every state, and font scale 2.0. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class FeedbackFormTest {
    @get:Rule val rule = createComposeRule()

    private val sent = mutableListOf<FeedbackReport>()
    private val opened = mutableListOf<String>()
    private var answer: () -> FeedbackAnswer = { FeedbackAnswer(204) }
    private var context by mutableStateOf(FeedbackContext())
    private var draft: FeedbackDraft? = null

    private val store by lazy {
        FeedbackStore(
            "2027.1.1", "Android 16", { report -> sent += report; answer() },
            object : FeedbackDrafts {
                override fun load() = draft
                override fun save(draft: FeedbackDraft?) = Unit
            },
            CoroutineScope(SupervisorJob() + Dispatchers.Unconfined), Dispatchers.Unconfined,
        )
    }

    private fun show(fontScale: Float = 1f) = rule.setHappyContent {
        val state by androidx.compose.runtime.produceState(store.state.value) { store.state.collect { value = it } }
        val links = object : UriHandler {
            override fun openUri(uri: String) { opened += uri }
        }
        CompositionLocalProvider(LocalDensity provides Density(3f, fontScale), LocalUriHandler provides links) {
            Box(Modifier.fillMaxSize().background(HappyTheme.colors.surface), contentAlignment = Alignment.BottomCenter) {
                FeedbackForm(state, context, store::edit, { store.send(context) }, store::restart)
            }
        }
    }

    private fun send() = rule.node(FeedbackTags.SEND).performScrollTo().performClick()

    @Test
    fun itOpensReadyToWriteAndSaysEverythingThatIsSent() {
        show()
        rule.node(FeedbackTags.FIELD).assertIsFocused().assertContentDescriptionEquals("Send feedback")
        rule.onNodeWithText("What happened, and what did you expect?", useUnmergedTree = true).assertExists()
        rule.node(FeedbackTags.SEND).assertIsNotEnabled()
        rule.node(FeedbackTags.SENT_ALONG).assertTextEquals("Sent along: Happy 2027.1.1 · Android 16. Nothing from your chats is sent.")
        context = FeedbackContext("0.4.87", FeedbackPlace(FeedbackPlaceKind.Chat, "happy://agents/a1", "acme"))
        rule.waitForIdle()
        rule.node(FeedbackTags.SENT_ALONG).assertTextEquals("Sent along: Happy 2027.1.1 · Android 16 · Happy Agent 0.4.87 · Happy Cloud @acme, and a link to the current chat. Its messages are not sent.")
        context = FeedbackContext(null, FeedbackPlace(FeedbackPlaceKind.Page, "happy://settings/general"))
        rule.waitForIdle()
        rule.node(FeedbackTags.SENT_ALONG).assertTextEquals("Sent along: Happy 2027.1.1 · Android 16, and a link to the current page. Its contents are not sent.")
        // 24 in, the field at least its five lines, Send 44 tall at the end.
        val field = rule.node(FeedbackTags.FIELD).bounds
        assertDp("inset", 24, field.left)
        assertDp("field width", PHONE_WIDTH - 48, field.width)
        assertDp("field height", 132, field.height)
        val button = rule.node(FeedbackTags.SEND).bounds
        assertDp("send at the end", PHONE_WIDTH - 24, button.right)
        assertDp("send height", 44, button.height)
        assertTrue("send is at least 88 wide: $button", button.width >= 88.dp - 0.34.dp)
        rule.assertActionsLabelled()
    }

    @Test
    fun aFailureIsSaidBesideSendAndMovesNothing() {
        answer = { throw IOException("offline") }
        show()
        rule.node(FeedbackTags.FIELD).performTextInput("It broke")
        val before = rule.node(FeedbackTags.DISCORD).bounds
        send()
        val problem = rule.node(FeedbackTags.PROBLEM)
        problem.assertTextEquals("Could not reach Happy. Check your connection and try again.")
        assertTrue("TalkBack says it as it comes", problem.fetchSemanticsNode().config.getOrNull(SemanticsProperties.LiveRegion) != null)
        assertTrue("beside Send", problem.bounds.right <= rule.node(FeedbackTags.SEND).bounds.left)
        assertEquals(before, rule.node(FeedbackTags.DISCORD).bounds)
        rule.node(FeedbackTags.FIELD).assertTextEquals("It broke")
        rule.node(FeedbackTags.SEND).assertIsEnabled()
        answer = { FeedbackAnswer(429, 600) }
        send()
        problem.assertTextEquals("Too many reports right now. Try again in 10 min.")
        assertEquals("the same report", 1, sent.map { it.id }.toSet().size)
        rule.node(FeedbackTags.FIELD).performTextInput("!")
        rule.node(FeedbackTags.PROBLEM).assertDoesNotExist()
    }

    @Test
    fun theThankYouStandsOverTheFormAndWriteAnotherBringsItBackEmpty() {
        show()
        rule.node(FeedbackTags.FIELD).performTextInput("It broke")
        val before = rule.node(FeedbackTags.DISCORD).bounds
        send()
        rule.onNodeWithText("Thank you!", useUnmergedTree = true).assertExists()
        rule.onNodeWithText("Your feedback is with the Happy team.", useUnmergedTree = true).assertExists()
        assertEquals("one size in every state", before, rule.node(FeedbackTags.DISCORD).bounds)
        rule.onNode(hasTestTag(FeedbackTags.FIELD)).assertDoesNotExist()
        rule.node(FeedbackTags.ANOTHER).assertHasClickAction().performClick()
        rule.waitForIdle()
        rule.onNode(hasTestTag(FeedbackTags.ANOTHER)).assertDoesNotExist()
        rule.node(FeedbackTags.FIELD).assertIsFocused()
        rule.node(FeedbackTags.SEND).assertIsNotEnabled()
    }

    @Test
    fun theThankYousCrowIsOnlyAPicture() {
        show()
        rule.node(FeedbackTags.FIELD).performTextInput("It broke")
        rule.waitUntil(5_000) { StateCompositions.peek(StateArt.Reported.raw) != null }
        send()
        val crow = rule.node(StateAnimationTags.ANIMATION)
        assertDp("crow", 96, crow.bounds.width)
        crow.assertHasNoClickAction()
        assertTrue("TalkBack passes it by", crow.fetchSemanticsNode().config.getOrNull(SemanticsProperties.ContentDescription) == null)
        rule.assertActionsLabelled()
    }

    /** Animations removed, it stands on its last frame from the start and never moves. */
    @Test
    fun withAnimationsRemovedTheCrowStandsStill() {
        Settings.Global.putFloat(RuntimeEnvironment.getApplication().contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 0f)
        StateCompositions.get(RuntimeEnvironment.getApplication(), StateArt.Reported.raw)
        show()
        rule.node(FeedbackTags.FIELD).performTextInput("It broke")
        send()
        val crow = rule.node(StateAnimationTags.ANIMATION)
        val first = crow.captureToImage().toPixelMap()
        assertTrue("it is drawn", (0 until first.width).any { first[it, first.height / 2] != first[0, 0] })
        rule.mainClock.advanceTimeBy(1_500)
        val later = crow.captureToImage().toPixelMap()
        assertTrue("nothing moved", first.buffer.contentEquals(later.buffer))
    }

    @Test
    fun aDraftIsGoneOnWithAtItsEnd() {
        draft = FeedbackDraft("Half a")
        show()
        rule.node(FeedbackTags.FIELD).performTextInput(" thought")
        rule.node(FeedbackTags.FIELD).assertTextEquals("Half a thought")
    }

    @OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)
    @Test
    fun aKeyboardSendsWithCtrlEnter() {
        show()
        rule.node(FeedbackTags.FIELD).performTextInput("It broke")
        rule.node(FeedbackTags.FIELD).performKeyInput { withKeyDown(Key.CtrlLeft) { pressKey(Key.Enter) } }
        rule.waitForIdle()
        assertEquals("It broke", sent.single().text)
    }

    @Test
    fun theLinksOpenOutside() {
        show()
        rule.node(FeedbackTags.DISCORD).performScrollTo().performClick()
        rule.node(FeedbackTags.X).performScrollTo().performClick()
        assertEquals(listOf(FeedbackSpec.DISCORD_URL, FeedbackSpec.X_URL), opened)
    }

    /** At font scale 2.0 an error has a line of its own, Send the width, and everything is reached by scrolling. */
    @Test
    fun largeTextStacksAndScrolls() {
        answer = { FeedbackAnswer(400) }
        show(fontScale = 2f)
        rule.node(FeedbackTags.FIELD).performTextInput("It broke")
        send()
        val problem = rule.node(FeedbackTags.PROBLEM).assertTextEquals("Could not send. Your text is kept, so try again.")
        val button = rule.node(FeedbackTags.SEND).bounds
        assertTrue("over Send", problem.bounds.bottom <= button.top)
        assertDp("the whole width", PHONE_WIDTH - 48, button.width)
        rule.node(FeedbackTags.X).performScrollTo()
        assertTrue(rule.node(FeedbackTags.X).bounds.bottom <= 891.dp)
        rule.assertActionsLabelled()
    }
}
