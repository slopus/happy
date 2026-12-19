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
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** Debug recordings only, off main: the recorded interview (`chat-phone.json`) through the scripted player and the real model. */
@OptIn(ExperimentalCoroutinesApi::class)
class OnboardingChatRecordingTest {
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
        // A question asked under the computer's card, as a recording has it; opened with the step offered.
        val script = ScriptedOnboardingChat(UNDER_A_CARD, pace = 150, upTo = 1)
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
        val script = ScriptedOnboardingChat(recording, pace = 150, upTo = recording.lineOf("Pick a look for Happy.") + 1)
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

    @Test fun theRecordingTakesWordsOnlyBesideTheOptionsThatCarryATextBox() = runBlocking {
        val script = ScriptedOnboardingChat(recording, pace = 150)
        // Every agent line the person answers, as the server would say it once that line is said.
        val asked = script.lines.indices.filter { script.lines[it].agent && script.lines.getOrNull(it + 1)?.agent == false }.map { index ->
            ScriptedOnboardingChat(recording, pace = 150, upTo = index + 1).read("srv-chat", null, 0)
        }
        val open = asked.filter { it.textOpen }
        assertEquals(listOf("Something else? Type it", "Paste the link to your post"), open.map { (it.input as ChatInput.Options).placeholder })
        // Beside their options, which keep the ids the agent gave them.
        assertEquals(listOf("review_prs", "fix_issue", "explore_repo"), (open[0].input as ChatInput.Options).options.map { it.id })
        assertEquals(listOf("Skip", "I don't use X"), (open[1].input as ChatInput.Options).options.map { it.label })
        // Everywhere else there is no field: options alone, a step's card, the looks.
        val closed = asked.filterNot { it.textOpen }
        assertTrue(closed.none { it.input is ChatInput.Text })
        assertTrue(closed.filter { it.input is ChatInput.Options }.all { (it.input as ChatInput.Options).placeholder == null })
        assertEquals(asked.size - 2, closed.size)
        // The first of them, in the model: the field shows with its placeholder, over nothing but the options.
        val model = OnboardingChatModel(ScriptedOnboardingChat(recording, pace = 150, upTo = recording.lineOf("What should your agents start on?") + 1), "srv-chat", answers, Random(1))
        launch(main) { model.show() }
        val both = withTimeout(5_000) { model.state.first { it.input is ChatInput.Options && it.status == ChatStatus.Waiting } }
        assertTrue(both.textShown)
        assertEquals("Something else? Type it", both.placeholder)
        assertEquals(both.input, both.shownChoice)
        launch(main) { model.hide() }.join()
    }

    /** The index of the recording's item whose words end with [words]. */
    private fun String.lineOf(words: String): Int =
        ((Json.parseToJsonElement(this) as JsonObject)["items"] as JsonArray).indexOfFirst { ((it as JsonObject)["text"] as JsonPrimitive).content.endsWith(words) }.also { check(it >= 0) }

    private companion object {
        fun line(role: String, kind: String, text: String, step: String? = null, outcome: String? = null, raw: String? = null) = JsonObject(
            mapOf(
                "role" to JsonPrimitive(role), "kind" to JsonPrimitive(kind), "text" to JsonPrimitive(text), "options" to JsonNull,
                "step" to (step?.let(::JsonPrimitive) ?: JsonNull), "focus" to JsonNull, "outcome" to (outcome?.let(::JsonPrimitive) ?: JsonNull),
                "raw" to (raw?.let(::JsonPrimitive) ?: JsonNull),
            ),
        )

        const val STEP = """[{"tool":"onboarding_reply","text":"","input":{"kind":"step","step":"computer"}}]"""

        /** A recording where the person asks about a step under its open card, and the agent offers the step again. */
        val UNDER_A_CARD = JsonObject(
            mapOf(
                "items" to JsonArray(
                    listOf(
                        line("agent", "reply", "Happy works best paired with your computer.", step = "computer", raw = STEP),
                        line("user", "typed", "Does my MacBook need to stay on and awake for agents to keep working?"),
                        line("agent", "reply", "It needs to be on. The pairing card is still here when you're ready.", step = "computer", raw = STEP),
                        line("user", "step", "Paired Sam's MacBook Pro (scanned the H)", step = "computer", outcome = "done"),
                        line(
                            "agent", "reply", "Your MacBook Pro is paired.",
                            raw = """[{"tool":"onboarding_reply","text":"","input":{"kind":"options","options":[{"id":"next","label":"Next"}]}}]""",
                        ),
                        line("user", "tap", "Next"),
                    ),
                ),
            ),
        ).toString()
    }
}
