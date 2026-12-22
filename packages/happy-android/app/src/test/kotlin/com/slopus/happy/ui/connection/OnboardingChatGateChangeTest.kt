package com.slopus.happy.ui.connection

import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.linkRuns
import com.slopus.happy.connection.ChatAnswer
import com.slopus.happy.connection.ChatInput
import com.slopus.happy.connection.ChatItem
import com.slopus.happy.connection.ChatLook
import com.slopus.happy.connection.ChatMessage
import com.slopus.happy.connection.ChatOutcome
import com.slopus.happy.connection.ChatRole
import com.slopus.happy.connection.ChatStatus
import com.slopus.happy.connection.ChatStepResult
import com.slopus.happy.connection.CloudOnboardingChat
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.OnboardingChat
import com.slopus.happy.connection.OnboardingChatApi
import com.slopus.happy.onboarding.CloudOnboarding
import com.slopus.happy.onboarding.OnboardingDriver
import com.slopus.happy.onboarding.OnboardingGate
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import kotlin.random.Random
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * A setup step's gate turning, as the chat's server says it: the phone reads the gates once for each event of the
 * server's stream and never otherwise, and a gate that turned has the chat read again at once, the read that waited
 * dropped.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class OnboardingChatGateChangeTest {
    private val main = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
    private val answers = object : PendingAnswers {
        override fun load(server: String): PendingChatMessage? = null
        override fun save(server: String, pending: PendingChatMessage) {}
        override fun clear(server: String) {}
    }

    @Before fun setUp() = Dispatchers.setMain(main)

    @After fun tearDown() {
        Dispatchers.resetMain()
        main.close()
    }

    /** A chat waiting on the computer's step: each read after the first waits as long as it is asked to, as the server's does. */
    private class WaitingChat : OnboardingChatApi {
        /** Every read begun: the cursor it asked from and how long it would wait. */
        val reads = CopyOnWriteArrayList<Pair<String?, Int>>()
        val dropped = AtomicInteger()
        /** The step's own item, once the server has worked the steps out as a read starts. */
        @Volatile var settled = false
        private val offer = ChatItem("a1", ChatRole.Agent, "Pair your computer.", null, "t", offersStep = "computer")
        private val done = ChatItem("u1", ChatRole.User, "Paired Sam's MacBook Pro", null, "t", "a1", step = ChatStepResult("computer", skipped = false))
        private val next = ChatItem("a2", ChatRole.Agent, "Paired. What should your agents start on?", null, "t")

        override suspend fun create(idempotencyKey: String): CloudServer = SERVER

        override suspend fun read(server: String, after: String?, wait: Int): OnboardingChat {
            reads += after to wait
            if (after == null) return OnboardingChat(ChatStatus.Waiting, listOf(offer), ChatInput.Step("computer"), SERVER, "c1", "a1", steady = true)
            // The server works the steps out as the read starts, and only then.
            if (after == "c1" && settled) return OnboardingChat(ChatStatus.Waiting, listOf(done, next), ChatInput.Text(null), SERVER, "c2", "a2", textOpen = true, steady = true)
            try {
                awaitCancellation()
            } finally {
                dropped.incrementAndGet()
            }
        }

        override suspend fun send(server: String, replyTo: String, message: ChatMessage): ChatAnswer = ChatAnswer(read(server, null, 0), ChatOutcome.Superseded)

        override suspend fun complete(server: String): CloudServer = SERVER
    }

    /** The steps as the app's host has them: what the server's onboarding last said, and nothing else. */
    private class Host(onboarding: StateFlow<CloudOnboarding?>, scope: CoroutineScope) : SetupStepHost {
        override val live: StateFlow<Map<String, SetupStepLive>> = onboarding.filterNotNull().map { it.setupLive() }.stateIn(scope, SharingStarted.Eagerly, emptyMap())
        override val settled: StateFlow<Map<String, Boolean>> = live.map { it.settledSteps() }.stateIn(scope, SharingStarted.Eagerly, emptyMap())
        override val acts: StateFlow<Boolean> = MutableStateFlow(true)
        override val look: StateFlow<String> = MutableStateFlow("system")
        override fun perform(action: SetupStepAction, card: SetupStepCard) {}
        override fun show(look: ChatLook) {}
        override fun keep(look: ChatLook) {}
    }

    private fun gate(id: String, status: OnboardingGate.Status) =
        OnboardingGate(id, OnboardingGate.Scope.Server, OnboardingGate.Requirement.Optional, status, kind = OnboardingGate.Kind.Inference(emptyList(), false))

    private fun event(type: String) = AgentEvent(null, type, JsonObject(emptyMap()))

    private suspend fun until(what: () -> Boolean) = withTimeout(5_000) { while (!what()) delay(10) }

    @Test fun aDelayedSkipDoesNotAnswerTheNextCard() = runBlocking {
        val sent = CopyOnWriteArrayList<String>()
        val api = object : OnboardingChatApi by WaitingChat() {
            override suspend fun send(server: String, replyTo: String, message: ChatMessage): ChatAnswer {
                sent += replyTo
                awaitCancellation()
            }
            override suspend fun read(server: String, after: String?, wait: Int): OnboardingChat {
                if (after != null) awaitCancellation()
                return OnboardingChat(ChatStatus.Waiting, emptyList(), ChatInput.Step("computer"), SERVER, "c2", "a2")
            }
        }
        val model = OnboardingChatModel(api, SERVER.id, answers)
        val old = SetupStepCard("a1", "computer")
        val delayed = { model.skip(old) }
        launch(main) { model.show() }.join()
        until { model.state.value.awaiting == "a2" }
        launch(main) { delayed(); model.skip(SetupStepCard("a2", "plugins")) }.join()
        launch(main) { model.hide() }.join()
        assertEquals(emptyList<String>(), sent.toList())
    }

    @Test fun theLinkRunsForTheOpenConnectionAndForOneWhoseChatIsOnScreen() {
        // As ever: the open connection, in front.
        assertTrue(linkRuns(open = true, chatShown = false, front = true, keptProfile = false))
        assertFalse(linkRuns(open = true, chatShown = false, front = false, keptProfile = false))
        assertFalse(linkRuns(open = true, chatShown = false, front = true, keptProfile = true))
        assertFalse(linkRuns(open = false, chatShown = false, front = true, keptProfile = false))
        // Its onboarding chat on screen counts as open does, and only in front.
        assertTrue(linkRuns(open = false, chatShown = true, front = true, keptProfile = false))
        assertFalse(linkRuns(open = false, chatShown = true, front = false, keptProfile = false))
        assertFalse(linkRuns(open = false, chatShown = true, front = true, keptProfile = true))
        // Complete opens it while the chat still shows: it ran, and goes on running.
        assertTrue(linkRuns(open = true, chatShown = true, front = true, keptProfile = false))
    }

    @Test fun onlyWhatTheServerSaysIsOverCounts() {
        val steps = mapOf(
            "inference" to SetupStepLive(SetupStepCard.Phase.Done("Signed in")),
            "plugins" to SetupStepLive(SetupStepCard.Phase.Skipped),
            "computer" to SetupStepLive(SetupStepCard.Phase.Waiting),
            "teammates" to SetupStepLive(SetupStepCard.Phase.Working),
            "plugins:github" to SetupStepLive(SetupStepCard.Phase.Pending),
        )
        assertEquals(mapOf("inference" to false, "plugins" to true), steps.settledSteps())
    }

    @Test fun anEventReadsTheGatesOnceAndAGateThatTurnedReadsTheChatOnce() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + main)
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
        // The chat's server's link runs: its chat is on screen.
        val active = MutableStateFlow(true)
        val gateReads = AtomicInteger()
        val gates = java.util.concurrent.atomic.AtomicReference(listOf(gate("inference", OnboardingGate.Status.Open), gate("computer", OnboardingGate.Status.Open)))
        val driver = OnboardingDriver({ gateReads.incrementAndGet(); CloudOnboarding(false, gates = gates.get()) }, { null }, events, active, scope, open = MutableStateFlow(false))
        val host = Host(driver.answered, scope)
        val chat = WaitingChat()
        val model = OnboardingChatModel(chat, "srv-chat", answers, Random(1))
        val watching = scope.launch { host.eachGateChange(model::gateChanged) }
        launch(main) { model.show() }
        // The transcript, then one read that waits; the gates read once as the link started.
        until { chat.reads.size == 2 && gateReads.get() == 1 }
        assertEquals(listOf(null to 0, "c1" to CloudOnboardingChat.MAX_WAIT), chat.reads.toList())

        // No events: nothing is read, the gates or the chat.
        delay(1_500)
        assertEquals(1, gateReads.get())
        assertEquals(2, chat.reads.size)

        // An event with no gate changed: the gates are read once, the chat's read goes on waiting.
        events.emit(event("onboarding.updated"))
        until { gateReads.get() == 2 }
        delay(300)
        assertEquals(2, chat.reads.size)
        assertEquals(0, chat.dropped.get())

        // The computer came online: one event, one read of the gates, and one new read of the chat at once, from the
        // same cursor and waiting as long as ever, the one that waited dropped.
        gates.set(listOf(gate("inference", OnboardingGate.Status.Open), gate("computer", OnboardingGate.Status.Done)))
        chat.settled = true
        events.emit(event("onboarding.updated"))
        until { gateReads.get() == 3 && chat.reads.size >= 3 }
        assertEquals("c1" to CloudOnboardingChat.MAX_WAIT, chat.reads[2])
        assertEquals(1, chat.dropped.get())
        // That read brings the step's own item: its card is done, and the agent goes on.
        val went = withTimeout(5_000) { model.state.first { s -> s.items.any { it.step?.id == "computer" } } }
        assertTrue(setupCards(went.items).values.single().phase is SetupStepCard.Phase.Done)
        // Then the chat waits again, once: nothing reads on a timer.
        until { chat.reads.size == 4 }
        delay(1_500)
        assertEquals(3, gateReads.get())
        assertEquals(listOf(null to 0, "c1" to 25, "c1" to 25, "c2" to 25), chat.reads.toList())

        // The same gates said again change nothing: read once, and the chat's read goes on.
        events.emit(event("onboarding.updated"))
        until { gateReads.get() == 4 }
        delay(300)
        assertEquals(4, chat.reads.size)

        watching.cancel()
        launch(main) { model.hide() }.join()
        scope.cancel()
    }

    @Test fun aGateChangeReadsNothingWhereNoReadWaits() = runBlocking {
        val chat = WaitingChat()
        val model = OnboardingChatModel(chat, "srv-chat", answers, Random(1))
        // Off screen: nothing is read, and a change starts nothing.
        launch(main) { model.gateChanged() }.join()
        delay(200)
        assertEquals(0, chat.reads.size)
        launch(main) { model.show() }
        until { chat.reads.size == 2 }
        launch(main) { model.hide() }.join()
        launch(main) { model.gateChanged() }.join()
        delay(300)
        assertEquals(2, chat.reads.size)
    }

    private companion object {
        val SERVER = CloudServer(id = "srv-chat", name = "new-abc", url = "https://new-abc.happy-clusters.com/", onboardingChatOpen = true)
    }
}
