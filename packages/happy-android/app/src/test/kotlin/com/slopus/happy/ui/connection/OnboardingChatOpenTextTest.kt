package com.slopus.happy.ui.connection

import com.slopus.happy.connection.ChatInput
import com.slopus.happy.connection.ChatRole
import com.slopus.happy.connection.ChatStatus
import java.io.File
import java.util.concurrent.Executors
import kotlin.random.Random
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** The recorded interview through the real model: words under an open step's card, a look picked, and a step the server finishes. */
@OptIn(ExperimentalCoroutinesApi::class)
class OnboardingChatOpenTextTest {
    private val main = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
    private val recording = File("src/debug/assets/onboarding/chat-phone.json").readText()
    private val answers = object : PendingAnswers {
        val saved = mutableMapOf<String, PendingChatMessage>()
        override fun load(server: String) = saved[server]
        override fun save(server: String, pending: PendingChatMessage) { saved[server] = pending }
        override fun clear(server: String) { saved.remove(server) }
    }

    @Before fun setUp() = Dispatchers.setMain(main)

    @After fun tearDown() {
        Dispatchers.resetMain()
        main.close()
    }

    @Test fun wordsTypedUnderAnOpenStepsCardAnswerItsMessageAndTheStepStaysTheSame() = runBlocking {
        // Up to the agent offering the computer's step.
        val script = ScriptedOnboardingChat(recording, pace = 150, upTo = 19)
        val model = OnboardingChatModel(script, "srv-chat", answers, Random(1))
        launch(main) { model.show() }
        val offered = withTimeout(5_000) { model.state.first { it.awaitedStep != null } }
        assertEquals(ChatInput.Step("computer"), offered.input)
        assertTrue(offered.textOpen)
        val card = offered.items.last { it.role == ChatRole.Agent }
        assertEquals("computer", card.offersStep)
        assertEquals(card.id, offered.textReplyTo)

        launch(main) { model.send("Does my MacBook need to stay on and awake for agents to keep working?") }
        // The words go to the card's message, and stay on their way until their own item comes: no read drops them.
        val sent = withTimeout(5_000) { model.state.first { s -> s.items.any { it.role == ChatRole.User && it.text.startsWith("Does my MacBook") } } }
        assertNull(sent.pending)
        assertNull(sent.problem)
        assertEquals(card.id, sent.items.last { it.role == ChatRole.User }.replyTo)
        // The agent answers and offers the step again: that card is the live one, and the earlier says it goes on below.
        val again = withTimeout(5_000) { model.state.first { it.status == ChatStatus.Waiting && it.items.size > sent.items.size } }
        assertEquals(ChatInput.Step("computer"), again.input)
        assertEquals(listOf(SetupStepCard.Phase.Continued, SetupStepCard.Phase.Pending), setupCards(again.items).values.filter { it.step == "computer" }.map { it.phase })

        // The computer is paired: the server's own item, never an answer of the person's, settles the live card alone.
        script.finishStep("computer")
        val done = withTimeout(5_000) { model.state.first { s -> s.items.any { it.step?.id == "computer" } && s.status == ChatStatus.Waiting } }
        val cards = setupCards(done.items).values.filter { it.step == "computer" }
        assertEquals(SetupStepCard.Phase.Continued, cards.first().phase)
        assertTrue(cards.last().phase is SetupStepCard.Phase.Done)
        assertTrue(done.input is ChatInput.Options)
        launch(main) { model.hide() }.join()
    }

    @Test fun aLookIsAnsweredLikeAnOptionWithItsId() = runBlocking {
        // Up to "Pick a look for Happy."
        val script = ScriptedOnboardingChat(recording, pace = 150, upTo = 15)
        val model = OnboardingChatModel(script, "srv-chat", answers, Random(1))
        launch(main) { model.show() }
        val asked = withTimeout(5_000) { model.state.first { it.input is ChatInput.Theme } }
        assertEquals(listOf("system", "light", "dark"), (asked.input as ChatInput.Theme).looks.map { it.id })
        assertEquals(asked.input, asked.shownChoice)
        launch(main) { model.pick("dark", "Picked the Dark theme") }
        val picked = withTimeout(5_000) { model.state.first { s -> s.pending == null && s.items.any { it.optionId == "dark" } } }
        // The bubble on its way and the server's item say the same.
        assertEquals("Picked the Dark theme", picked.items.last { it.role == ChatRole.User }.text)
        launch(main) { model.hide() }.join()
    }
}
