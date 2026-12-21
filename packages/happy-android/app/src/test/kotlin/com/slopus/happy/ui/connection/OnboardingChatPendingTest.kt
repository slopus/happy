package com.slopus.happy.ui.connection

import com.slopus.happy.connection.ChatAnswer
import com.slopus.happy.connection.ChatMessage
import com.slopus.happy.connection.ChatRole
import com.slopus.happy.connection.OnboardingChatApi
import kotlin.random.Random
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test

/** An answer the server took but whose response was lost (a 503 after the commit) shows once, and isn't sent again. */
@OptIn(ExperimentalCoroutinesApi::class)
class OnboardingChatPendingTest {
    @Before fun setUp() = Dispatchers.setMain(StandardTestDispatcher())
    @After fun tearDown() = Dispatchers.resetMain()

    @Test fun aTakenAnswerWhoseResponseIsLostIsDroppedWhenAReadShowsIt() = runTest {
        var sends = 0
        val fake = FakeOnboardingChat("lost")
        val api = object : OnboardingChatApi by fake {
            override suspend fun send(server: String, replyTo: String, message: ChatMessage): ChatAnswer {
                sends++
                return fake.send(server, replyTo, message)
            }
        }
        val saved = mutableMapOf<String, PendingChatMessage>()
        val answers = object : PendingAnswers {
            override fun load(server: String) = saved[server]
            override fun save(server: String, pending: PendingChatMessage) { saved[server] = pending }
            override fun clear(server: String) { saved.remove(server) }
        }
        val model = OnboardingChatModel(api, "srv-chat", answers, Random(1))
        // Every state shown: the answer's bubble and its item never both.
        val both = mutableListOf<OnboardingChatState>()
        backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) {
            model.state.collect { s ->
                val pending = s.pending
                if (pending != null && s.items.any { it.role == ChatRole.User && it.replyTo == pending.replyTo }) both += s
            }
        }
        model.show()
        withTimeout(5_000) { model.state.first { it.awaiting != null } }
        model.send("acme")
        withTimeout(5_000) { model.state.first { it.pending != null } }
        val shown = withTimeout(5_000) { model.state.first { it.pending == null } }
        // Past every retry the backoff would have made (1 s, then 2 s).
        advanceTimeBy(3_500)
        runCurrent()
        model.hide()

        assertEquals(listOf("acme"), shown.items.filter { it.role == ChatRole.User }.map { it.text })
        assertEquals(1, model.state.value.items.count { it.role == ChatRole.User })
        assertEquals(1, sends)
        assertNull(saved["srv-chat"])
        assertFalse(model.state.value.reconnecting)
        assertNull(model.state.value.problem)
        assertEquals(emptyList<OnboardingChatState>(), both)
    }
}
