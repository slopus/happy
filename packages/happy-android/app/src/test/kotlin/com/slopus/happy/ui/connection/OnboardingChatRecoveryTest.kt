package com.slopus.happy.ui.connection

import android.os.Looper
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.ChatAnswer
import com.slopus.happy.connection.ChatMessage
import com.slopus.happy.connection.ChatOutcome
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.ChatInput
import com.slopus.happy.connection.ChatItem
import com.slopus.happy.connection.ChatLook
import com.slopus.happy.connection.ChatRole
import com.slopus.happy.connection.ChatStatus
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.OnboardingChat
import com.slopus.happy.connection.OnboardingChatApi
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.setHappyContent
import kotlinx.coroutines.awaitCancellation
import java.time.Duration
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class OnboardingChatRecoveryTest {
    @get:Rule val rule = createAndroidComposeRule<androidx.activity.ComponentActivity>()
    private val server = CloudServer("chat-recovery", "temporary", "https://test.invalid/", onboardingChatOpen = true)
    private val named = server.copy(name = "named", onboardingChatOpen = false)
    private val offer = ChatItem("a1", ChatRole.Agent, "Connect AI", null, "t", offersStep = "inference")
    private val waiting = OnboardingChat(ChatStatus.Waiting, listOf(offer), ChatInput.Step("inference"), server, "one", "a1", steady = true)
    private val host = object : SetupStepHost {
        override val live = MutableStateFlow(emptyMap<String, SetupStepLive>())
        override val acts = MutableStateFlow(true)
        override val look = MutableStateFlow("system")
        override fun perform(action: SetupStepAction, card: SetupStepCard) {}
        override fun show(look: ChatLook) {}
        override fun keep(look: ChatLook) {}
        var stops = 0
        override fun stopLookingForSignIns() { stops++ }
        var searches = 0
        override fun lookForSignIns() { searches++ }
    }

    @Test fun completionElsewhereLeavesChatWithoutHandoffOrAnotherPost() {
        val opened = mutableListOf<CloudServer>()
        var posts = 0
        val api = object : OnboardingChatApi by FakeOnboardingChat("lost") {
            override suspend fun read(server: String, after: String?, wait: Int): OnboardingChat =
                if (after == null) waiting else OnboardingChat(ChatStatus.Completed, emptyList(), ChatInput.None, named, "two")
            override suspend fun complete(server: String): CloudServer { posts++; return named }
        }
        rule.setHappyContent { OnboardingChatPage(api, server, { opened += it }, {}, false) }
        rule.waitForIdle()
        assertEquals(listOf(named), opened)
        assertEquals(0, posts)
    }

    @Test fun aFailedInstallationReplyRetriesTheSameHiddenMessage() {
        val sent = mutableListOf<Pair<String, ChatMessage>>()
        host.live.value = mapOf("inference" to SetupStepLive(SetupStepCard.Phase.Done()))
        val api = object : OnboardingChatApi by FakeOnboardingChat("lost") {
            override suspend fun read(server: String, after: String?, wait: Int) = if (after == null) waiting else awaitCancellation()
            override suspend fun send(server: String, replyTo: String, message: ChatMessage): ChatAnswer {
                sent += replyTo to message
                if (sent.size == 1) throw CloudException(CloudException.Reason.Unreachable)
                return ChatAnswer(OnboardingChat(ChatStatus.Working, emptyList(), ChatInput.None, named, "two"), ChatOutcome.Accepted(null))
            }
        }
        rule.setHappyContent { OnboardingChatPage(api, server, {}, {}, false, steps = host) }
        rule.waitForIdle()
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(2))
        rule.waitForIdle()
        assertEquals(List(2) { "a1" to ChatMessage.Step("inference") }, sent)
    }

    @Test fun aRefusedInstallationReplyOffersRetryInsteadOfLooping() {
        var attempts = 0
        host.live.value = mapOf("inference" to SetupStepLive(SetupStepCard.Phase.Done()))
        val api = object : OnboardingChatApi by FakeOnboardingChat("lost") {
            override suspend fun read(server: String, after: String?, wait: Int) = if (after == null) waiting else awaitCancellation()
            override suspend fun send(server: String, replyTo: String, message: ChatMessage): ChatAnswer {
                if (++attempts == 1) throw CloudException(CloudException.Reason.Failed)
                return ChatAnswer(OnboardingChat(ChatStatus.Working, emptyList(), ChatInput.None, named, "two"), ChatOutcome.Superseded)
            }
        }
        rule.setHappyContent { OnboardingChatPage(api, server, {}, {}, false, steps = host) }
        rule.waitForIdle()
        assertEquals(1, attempts)
        rule.onNodeWithText("Try again").performClick()
        rule.waitForIdle()
        assertEquals(2, attempts)
    }

    @Test fun discoveryStartsOnceAndStopsWhenTheCardIsSuperseded() {
        val state = mutableStateOf(OnboardingChatState(items = listOf(offer), status = ChatStatus.Waiting, input = waiting.input, awaiting = offer.id))
        rule.setHappyContent { OnboardingChatScreen(state.value, {}, {}, {}, {}, {}, steps = host) }
        rule.waitForIdle()
        state.value = state.value.copy(wokenByStep = true)
        rule.waitForIdle()
        state.value = state.value.copy(awaiting = "a2", input = ChatInput.Text(null))
        rule.waitForIdle()
        state.value = state.value.copy(wokenByStep = false)
        rule.waitForIdle()
        assertEquals(1, host.searches)
        assertEquals(1, host.stops)
    }

    @Test fun anOldInferenceCardDoesNotStartDiscovery() {
        val state = OnboardingChatState(items = listOf(offer), status = ChatStatus.Working, steady = true)
        rule.setHappyContent { OnboardingChatScreen(state, {}, {}, {}, {}, {}, steps = host) }
        rule.waitForIdle()
        assertEquals(0, host.searches)
    }

    @Test fun aMissingInputWithTextOpenOffersTheField() {
        val state = OnboardingChatState(items = listOf(offer), status = ChatStatus.Waiting, awaiting = "a1", textOpen = true)
        assertEquals("a1", state.textReplyTo)
    }

    @Test fun anEmptyChoiceCanRecover() {
        val state = OnboardingChatState(items = listOf(offer), status = ChatStatus.Waiting, awaiting = "a1", input = ChatInput.Options(emptyList()))
        assertTrue(state.offersNothing)
        assertEquals("a1", state.copy(stalled = true).textReplyTo)
    }

    /** The page left without signing out ([left]), and the flow's own Back ([backs]). */
    private var left = 0
    private var backs = 0
    private val opened = mutableListOf<CloudServer>()
    private var posts = 0
    /** A chat at its Complete, pressed: it does [complete]. */
    private fun atComplete(canGoBack: Boolean = false, complete: suspend () -> CloudServer) {
        val said = ChatItem("a1", ChatRole.Agent, "You're all set.", null, "t")
        val api = object : OnboardingChatApi by FakeOnboardingChat("lost") {
            override suspend fun read(server: String, after: String?, wait: Int): OnboardingChat =
                if (after == null) OnboardingChat(ChatStatus.Completable, listOf(said), ChatInput.None, this@OnboardingChatRecoveryTest.server, "one") else awaitCancellation()
            override suspend fun complete(server: String): CloudServer { posts++; return complete() }
        }
        rule.setHappyContent { OnboardingChatPage(api, server, { opened += it }, { backs++ }, canGoBack, onLeave = { left++ }) }
        rule.waitForIdle()
        rule.onNodeWithText("Complete").performClick()
        rule.waitForIdle()
    }

    private fun pass(seconds: Long) {
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(seconds))
        rule.waitForIdle()
    }

    private fun systemBack() {
        rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }
        rule.waitForIdle()
    }

    private val problem get() = rule.onAllNodes(hasTestTag(OnboardingChatTags.PROBLEM)).fetchSemanticsNodes().isNotEmpty()

    /** Offline, or a server that keeps answering 5xx: tried again for a while, then said, with a way out that isn't a sign-out. */
    @Test fun aCompleteThatNeverGetsThroughStopsAndLetsThePersonLeave() {
        atComplete { throw CloudException(CloudException.Reason.Unreachable) }
        pass(10)
        assertTrue("tried again", posts > 1)
        assertFalse(problem)
        systemBack()
        assertEquals("nothing leaves in the middle of completing", 0, left + backs)
        pass(25)
        assertTrue(problem)
        val tries = posts
        pass(60)
        assertEquals("no longer trying", tries, posts)
        systemBack()
        assertEquals(1, left)
        assertEquals("never the Back that signs out", 0, backs)
    }

    /** The first try reached the server and its answer didn't come back: Try again gets the same answer. */
    @Test fun aCompleteWithNoAnswerIsTriedAgainByHand() {
        atComplete { if (posts == 1) awaitCancellation() else named }
        pass(31)
        assertTrue(problem)
        rule.onNodeWithText("Try again").performClick()
        rule.waitForIdle()
        assertEquals(2, posts)
        assertEquals(listOf(named), opened)
    }

    @Test fun aRefusedCompleteLetsThePersonLeaveAtOnce() {
        atComplete { throw CloudException(CloudException.Reason.Failed) }
        assertTrue(problem)
        systemBack()
        assertEquals(1, left)
        assertEquals(0, backs)
    }

    /** With other servers, Back is the list's, as everywhere in the chat. */
    @Test fun aRefusedCompleteGoesBackToTheOtherServers() {
        atComplete(canGoBack = true) { throw CloudException(CloudException.Reason.Failed) }
        systemBack()
        assertEquals(1, backs)
        assertEquals(0, left)
    }

    /** Off screen and back while its server opens: not completed again, so no failure of it can show there. */
    @Test fun aCompletedChatIsNotCompletedAgainWhileItsServerOpens() {
        atComplete { named }
        assertEquals(listOf(named), opened)
        rule.activityRule.scenario.moveToState(androidx.lifecycle.Lifecycle.State.STARTED)
        rule.activityRule.scenario.moveToState(androidx.lifecycle.Lifecycle.State.RESUMED)
        rule.waitForIdle()
        assertEquals(1, posts)
    }
}
