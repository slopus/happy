package com.slopus.happy.ui.connection

import com.slopus.happy.connection.ChatAnswer
import com.slopus.happy.connection.ChatAvatar
import com.slopus.happy.connection.ChatInput
import com.slopus.happy.connection.ChatItem
import com.slopus.happy.connection.ChatLook
import com.slopus.happy.connection.ChatMessage
import com.slopus.happy.connection.ChatOption
import com.slopus.happy.connection.ChatOutcome
import com.slopus.happy.connection.ChatRole
import com.slopus.happy.connection.ChatStatus
import com.slopus.happy.connection.ChatStepResult
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.OnboardingChat
import com.slopus.happy.connection.OnboardingChatApi
import java.util.concurrent.Executors
import kotlin.random.Random
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * A few turns of the interview through the real model, each written here: words under an open step's card, a look
 * picked, a step the server finishes, and the field beside options only on the turn that offers it.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class OnboardingChatOpenTextTest {
    private val main = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
    private val answers = object : PendingAnswers {
        val saved = mutableMapOf<String, PendingChatMessage>()
        override fun load(server: String) = saved[server]
        override fun save(server: String, pending: PendingChatMessage) { saved[server] = pending }
        override fun clear(server: String) { saved.remove(server) }
    }
    private var chat: Turns? = null

    @Before fun setUp() = Dispatchers.setMain(main)

    @After fun tearDown() {
        chat?.close()
        Dispatchers.resetMain()
        main.close()
    }

    private fun model(vararg turns: Turn) = OnboardingChatModel(Turns(turns.toList()).also { chat = it }, SERVER.id, answers, Random(1))

    @Test fun wordsTypedUnderAnOpenStepsCardAnswerItsMessageAndTheStepStaysTheSame() = runBlocking {
        // The computer's step, offered with words taken under its card; asked about, it is offered again.
        val model = model(
            Turn("Happy works best paired with your computer.", ChatInput.Step("computer"), open = true),
            Turn("It needs to be on. The pairing is still here when you're ready.", ChatInput.Step("computer"), open = true),
            Turn("Your MacBook Pro is paired.", ChatInput.Options(listOf(ChatOption("next", "Next")))),
        )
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
        chat!!.finishStep("computer", "Paired Sam's MacBook Pro")
        val done = withTimeout(5_000) { model.state.first { s -> s.items.any { it.step?.id == "computer" } && s.status == ChatStatus.Waiting } }
        val cards = setupCards(done.items).values.filter { it.step == "computer" }
        assertEquals(SetupStepCard.Phase.Continued, cards.first().phase)
        assertTrue(cards.last().phase is SetupStepCard.Phase.Done)
        assertTrue(done.input is ChatInput.Options)
        // Options alone now: the field that was under the card is gone.
        assertFalse(done.textShown)
        launch(main) { model.hide() }.join()
    }

    @Test fun aLookIsAnsweredLikeAnOptionWithItsId() = runBlocking {
        val model = model(
            Turn("Pick a look for Happy.", ChatInput.Theme(ChatLook.STANDARD)),
            Turn("Dark it is.", ChatInput.Options(listOf(ChatOption("next", "Next")))),
        )
        launch(main) { model.show() }
        val asked = withTimeout(5_000) { model.state.first { it.input is ChatInput.Theme } }
        assertEquals(listOf("system", "light", "dark"), (asked.input as ChatInput.Theme).looks.map { it.id })
        assertEquals(asked.input, asked.shownChoice)
        // The looks alone: no field with them.
        assertFalse(asked.textShown)
        launch(main) { model.pick("dark", "Picked the Dark theme") }
        val picked = withTimeout(5_000) { model.state.first { s -> s.pending == null && s.items.any { it.optionId == "dark" } } }
        // The bubble on its way and the server's item say the same.
        assertEquals("Picked the Dark theme", picked.items.last { it.role == ChatRole.User }.text)
        launch(main) { model.hide() }.join()
    }

    @Test fun theFieldShowsOnlyBesideTheOptionsThatOfferItAndIsGoneOnceAnswered() = runBlocking {
        val starts = listOf(ChatOption("review_prs", "Review open PRs"), ChatOption("fix_issue", "Fix an issue"), ChatOption("explore_repo", "Explore the repo"))
        val model = model(
            Turn("Do you work with a team?", ChatInput.Options(listOf(ChatOption("team", "With a team"), ChatOption("solo", "On my own")))),
            Turn("What should your agents start on?", ChatInput.Options(starts, placeholder = "Something else? Type it"), open = true),
            Turn("On it. Anything else?", ChatInput.Options(listOf(ChatOption("no", "No, that's all")))),
        )
        launch(main) { model.show() }
        // Options alone: nothing to type into.
        val alone = withTimeout(5_000) { model.state.first { it.input is ChatInput.Options && it.status == ChatStatus.Waiting } }
        assertFalse(alone.textShown)
        assertNull(alone.placeholder)
        assertNull(alone.textReplyTo)
        assertEquals(alone.input, alone.shownChoice)
        launch(main) { model.pick("team", "With a team") }

        // The turn that offers words too: the field with the agent's placeholder, over nothing but its options.
        val both = withTimeout(5_000) { model.state.first { it.status == ChatStatus.Waiting && it.textOpen } }
        assertTrue(both.textShown)
        assertEquals("Something else? Type it", both.placeholder)
        assertEquals(both.awaiting, both.textReplyTo)
        assertEquals(both.input, both.shownChoice)
        assertEquals(listOf("review_prs", "fix_issue", "explore_repo"), (both.shownChoice as ChatInput.Options).options.map { it.id })

        // Answered in words: the field goes with the options while the agent writes, and is not there for the next turn.
        chat!!.held.value = true
        launch(main) { model.send("Write the release notes") }
        val going = withTimeout(5_000) { model.state.first { s -> s.pending == null && s.status == ChatStatus.Working && s.items.any { it.text == "Write the release notes" } } }
        assertFalse(going.textShown)
        assertEquals(ChatInput.None, going.shownChoice)
        chat!!.held.value = false
        val next = withTimeout(5_000) { model.state.first { it.status == ChatStatus.Waiting && it.items.last().text == "On it. Anything else?" } }
        assertEquals("Write the release notes", next.items.last { it.role == ChatRole.User }.text)
        assertNull(next.items.last { it.role == ChatRole.User }.optionId)
        assertFalse(next.textShown)
        assertNull(next.placeholder)
        assertEquals(next.input, next.shownChoice)
        launch(main) { model.hide() }.join()
    }

    /** One turn of the agent's: what it [says], the [input] it asks with, and whether the server takes words with it (`text_open`). */
    private class Turn(val says: String, val input: ChatInput, val open: Boolean = false)

    /**
     * The chat's API over [turns], as the server answers: a read waits for the next change, an answer is the person's
     * item and then the agent's next turn, and a finished step is the server's own item and then the next turn.
     */
    private class Turns(private val turns: List<Turn>) : OnboardingChatApi {
        private data class Said(val items: List<ChatItem>, val turn: Int, val working: Boolean)

        private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        private val said = MutableStateFlow(Said(listOf(agent(0, 0)), 0, working = false))

        /** While true the agent keeps writing: its next turn waits. */
        val held = MutableStateFlow(false)

        fun close() = scope.cancel()

        private fun agent(turn: Int, index: Int) =
            ChatItem("i$index", ChatRole.Agent, turns[turn].says, null, TIME, offersStep = (turns[turn].input as? ChatInput.Step)?.step)

        private fun chat(now: Said, seen: Int): OnboardingChat {
            val turn = turns[now.turn]
            val waiting = !now.working
            return OnboardingChat(
                status = if (waiting) ChatStatus.Waiting else ChatStatus.Working,
                items = now.items.drop(seen),
                input = if (waiting) turn.input else ChatInput.None,
                server = SERVER,
                cursor = "${now.items.size}/$waiting",
                awaiting = now.items.last { it.role == ChatRole.Agent }.id.takeIf { waiting },
                textOpen = waiting && turn.open,
                steady = true,
                avatar = ChatAvatar.Founder,
            )
        }

        /** The agent's next turn, a moment after [item] of the person's or the server's. */
        private fun goOn(item: (index: Int) -> ChatItem) {
            said.update { it.copy(items = it.items + item(it.items.size), working = true) }
            scope.launch {
                delay(150)
                held.first { !it }
                said.update { it.copy(items = it.items + agent(it.turn + 1, it.items.size), turn = it.turn + 1, working = false) }
            }
        }

        /** The setup step [step] is done: the server's own item says what it came to. */
        fun finishStep(step: String, words: String) = goOn { ChatItem("i$it", ChatRole.User, words, null, TIME, step = ChatStepResult(step, skipped = false)) }

        override suspend fun create(idempotencyKey: String): CloudServer = SERVER

        override suspend fun read(server: String, after: String?, wait: Int): OnboardingChat {
            // A read's own trip: an answer's response is home before the read that shows the same item.
            delay(60)
            val seen = after?.substringBefore('/')?.toIntOrNull() ?: 0
            val now = withTimeoutOrNull(wait * 1000L) { said.first { after == null || chat(it, 0).cursor != after } } ?: said.value
            return chat(now, seen)
        }

        override suspend fun send(server: String, replyTo: String, message: ChatMessage): ChatAnswer {
            val now = said.value
            if (now.working || now.items.last { it.role == ChatRole.Agent }.id != replyTo) throw CloudException(CloudException.Reason.Failed)
            val text = when (message) {
                is ChatMessage.Step -> error("This fixture has no installable step")
                is ChatMessage.Text -> message.text
                is ChatMessage.Option -> when (val input = turns[now.turn].input) {
                    is ChatInput.Options -> input.options.first { it.id == message.id }.label
                    is ChatInput.Theme -> "Picked the ${input.looks.first { it.id == message.id }.label} theme"
                    else -> throw CloudException(CloudException.Reason.Failed)
                }
                is ChatMessage.Options -> (turns[now.turn].input as ChatInput.Options).options.filter { it.id in message.ids }.joinToString(", ") { it.label }
            }
            lateinit var user: ChatItem
            goOn { index -> ChatItem("i$index", ChatRole.User, text, (message as? ChatMessage.Option)?.id, TIME, replyTo).also { user = it } }
            return ChatAnswer(chat(said.value, 0), ChatOutcome.Accepted(user))
        }

        override suspend fun complete(server: String): CloudServer = throw CloudException(CloudException.Reason.Failed)
    }

    private companion object {
        const val TIME = "2026-12-19T09:00:00Z"
        val SERVER = CloudServer(id = "srv-chat", name = "new-abc", url = "https://new-abc.happy-clusters.com/", onboardingChatOpen = true)
    }
}
