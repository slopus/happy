package com.slopus.happy.ui.connection

import com.slopus.happy.connection.ChatAnswer
import com.slopus.happy.connection.ChatFallback
import com.slopus.happy.connection.ChatMessage
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.OnboardingChat
import com.slopus.happy.connection.OnboardingChatApi
import com.slopus.happy.connection.OnboardingChatException
import com.slopus.happy.connection.OnboardingChatJson
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import kotlin.random.Random
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** Continue manually: the chat's `fallback`, the chat that can't be reached, and the way out of both. */
@OptIn(ExperimentalCoroutinesApi::class)
class OnboardingChatFallbackTest {
    private val main = Executors.newSingleThreadExecutor().asCoroutineDispatcher()

    @Before fun setUp() = Dispatchers.setMain(main)

    @After fun tearDown() {
        Dispatchers.resetMain()
        main.close()
    }

    private fun read(more: String = "") = OnboardingChatJson.chat(
        Json.parseToJsonElement(
            """{"status":"working","items":[],"cursor":"c1","input":{"kind":"none"},"awaiting":null,
                "server":{"id":"srv","name":"new-abc","url":"https://new-abc.happy-clusters.com/"}$more}""",
        ) as JsonObject,
    )

    @Test fun theFallbackIsReadLeniently() {
        assertNull("an older server says nothing", read().fallback)
        assertNull(read(""","fallback":null""").fallback)
        assertEquals(ChatFallback.AgentFailed, read(""","fallback":{"reason":"agent_failed"}""").fallback)
        assertEquals(ChatFallback.Stalled, read(""","fallback":{"reason":"stalled"}""").fallback)
        assertEquals(ChatFallback.HandedOff, read(""","fallback":{"reason":"handed_off"}""").fallback)
        // A reason this app doesn't know still offers the way out.
        assertEquals(ChatFallback.Other, read(""","fallback":{"reason":"moon"}""").fallback)
        assertEquals(ChatFallback.Other, read(""","fallback":{}""").fallback)
        assertNull(read(""","fallback":"agent_failed"""").fallback)
    }

    @Test fun theRowIsLastWhileTheAgentCantCarryOnOrTheChatCantBeReached() {
        val state = OnboardingChatState()
        assertFalse(state.fallbackShown)
        assertFalse(ChatRow.Fallback in chatRows(state))
        assertEquals(ChatRow.Fallback, chatRows(state.copy(fallback = ChatFallback.Other)).last())
        // No dots once the agent can't carry on.
        assertEquals(listOf(ChatRow.Fallback), chatRows(state.copy(fallback = ChatFallback.AgentFailed)))
        assertEquals(ChatRow.Fallback, chatRows(state.copy(unreachable = true, problem = ChatProblem.Read)).last())
    }

    @Test fun aReadWithTheFallbackShowsItAndOneWithoutHidesIt() = runBlocking {
        val reads = Reads(listOf(read(""","fallback":{"reason":"agent_failed"}"""), read()))
        val model = OnboardingChatModel(reads, "srv", NoAnswers, Random(1))
        launch(main) { model.show() }
        withTimeout(5_000) { model.state.first { it.fallbackShown } }
        withTimeout(5_000) { model.state.first { !it.fallbackShown } }
        launch(main) { model.hide() }.join()
    }

    @Test fun anUnavailableChatOffersTheWayOut() = runBlocking {
        val model = OnboardingChatModel(Reads(emptyList(), refusal = OnboardingChatException(OnboardingChatException.Reason.Unavailable)), "srv", NoAnswers, Random(1))
        launch(main) { model.show() }
        val shown = withTimeout(5_000) { model.state.first { it.fallbackShown } }
        assertEquals(ChatProblem.Read, shown.problem)
        launch(main) { model.hide() }.join()
    }

    @Test fun continueManuallyConnectsToTheServerItNames() = runBlocking {
        val named = SERVER.copy(name = "acme")
        val reads = Reads(emptyList(), continues = listOf(named))
        val model = OnboardingChatModel(reads, "srv", NoAnswers, Random(1))
        val done = CompletableDeferred<CloudServer>()
        launch(main) { model.continueManually(SERVER) { done.complete(it) } }
        assertEquals("acme", withTimeout(5_000) { done.await() }.name)
        assertTrue(model.state.value.continuing)
        assertEquals(1, reads.continued.get())
    }

    @Test fun continueManuallyThatFailsConnectsAnyway() = runBlocking {
        val reads = Reads(emptyList())
        val model = OnboardingChatModel(reads, "srv", NoAnswers, Random(1))
        val done = CompletableDeferred<CloudServer>()
        launch(main) { model.continueManually(SERVER) { done.complete(it) } }
        assertEquals(SERVER, withTimeout(10_000) { done.await() })
        assertEquals(OnboardingChatModel.CONTINUE_TRIES, reads.continued.get())
    }

    private object NoAnswers : PendingAnswers {
        override fun load(server: String): PendingChatMessage? = null
        override fun save(server: String, pending: PendingChatMessage) = Unit
        override fun clear(server: String) = Unit
    }

    /** Answers [reads] in turn, then [refusal] or waits; Continue manually answers [continues] in turn, then fails. */
    private class Reads(reads: List<OnboardingChat>, private val refusal: Exception? = null, continues: List<CloudServer> = emptyList()) : OnboardingChatApi {
        private val reads = ArrayDeque(reads)
        private val continues = ArrayDeque(continues)
        val continued = AtomicInteger()

        override suspend fun create(): CloudServer = SERVER

        override suspend fun read(server: String, after: String?, wait: Int): OnboardingChat {
            synchronized(this) { reads.removeFirstOrNull() }?.let { return it }
            refusal?.let { throw it }
            awaitCancellation()
        }

        override suspend fun send(server: String, replyTo: String, message: ChatMessage): ChatAnswer = throw CloudException(CloudException.Reason.Failed)

        override suspend fun complete(server: String): CloudServer = throw CloudException(CloudException.Reason.Failed)

        override suspend fun continueManually(server: String): CloudServer {
            continued.incrementAndGet()
            return synchronized(this) { continues.removeFirstOrNull() } ?: throw CloudException(CloudException.Reason.Unreachable)
        }
    }

    private companion object {
        val SERVER = CloudServer(id = "srv", name = "new-abc", url = "https://new-abc.happy-clusters.com/", onboardingChatOpen = true)
    }
}
