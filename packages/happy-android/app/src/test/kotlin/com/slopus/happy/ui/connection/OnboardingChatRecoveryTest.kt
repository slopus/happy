package com.slopus.happy.ui.connection

import android.os.Looper
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.junit4.v2.createComposeRule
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
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class OnboardingChatRecoveryTest {
    @get:Rule val rule = createComposeRule()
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
}
