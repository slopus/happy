package com.slopus.happy.ui.connection

import androidx.compose.ui.unit.dp
import com.slopus.happy.connection.ChatAvatar
import com.slopus.happy.connection.ChatInput
import com.slopus.happy.connection.ChatItem
import com.slopus.happy.connection.ChatLook
import com.slopus.happy.connection.ChatMessage
import com.slopus.happy.connection.ChatOption
import com.slopus.happy.connection.ChatRole
import com.slopus.happy.connection.ChatStatus
import com.slopus.happy.connection.ChatStepResult
import com.slopus.happy.onboarding.CloudOnboarding
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The onboarding chat's setup step cards, its rows with them, and what goes under the transcript with open text. */
class OnboardingChatStepsTest {
    private fun agent(id: String, text: String = "Hi", step: String? = null, focus: String? = null) = ChatItem(id, ChatRole.Agent, text, null, "t", offersStep = step, offersFocus = focus)
    private fun user(id: String, text: String, replyTo: String? = null) = ChatItem(id, ChatRole.User, text, null, "t", replyTo)
    private fun result(id: String, step: String, text: String = "Done", skipped: Boolean = false) =
        ChatItem(id, ChatRole.User, text, null, "t", step = ChatStepResult(step, skipped))

    @Test fun aCardIsItsStepsNotItsMessages() {
        val items = listOf(
            agent("a1", step = "computer"),
            user("u1", "Does it need to stay on?", "a1"),
            agent("a2", step = "computer"),
            result("r1", "computer", "Paired Sam's MacBook Pro"),
            agent("a3", step = "plugins", focus = "github"),
            agent("a4", step = "teammates"),
            result("r2", "teammates", skipped = true),
        )
        val cards = setupCards(items, mapOf("plugins:github" to SetupStepLive(SetupStepCard.Phase.Working, required = true)))
        // Offered twice: the newest card has what the step came to, the earlier says it goes on below.
        assertEquals(SetupStepCard.Phase.Continued, cards.getValue("a1").phase)
        assertEquals(SetupStepCard.Phase.Done("Paired Sam's MacBook Pro"), cards.getValue("a2").phase)
        assertEquals(SetupStepCard.Phase.Working, cards.getValue("a3").phase)
        assertTrue(cards.getValue("a3").required)
        assertEquals(SetupStepCard.Kind.GitHub, cards.getValue("a3").kind)
        assertEquals("plugins:github", cards.getValue("a3").key)
        assertEquals(SetupStepCard.Phase.Skipped, cards.getValue("a4").phase)
        assertFalse(cards.getValue("a4").open)
        assertEquals(listOf("a1", "a2", "a3", "a4"), cards.keys.toList())
    }

    @Test fun aStepOfferedAgainAfterASkipIsLive() {
        // The server opens the gate again as it serves the new card: a skip still heard is the earlier card's.
        val again = listOf(agent("a1", step = "inference"), result("r1", "inference", skipped = true), agent("a2", step = "inference"))
        val heard = mapOf("inference" to SetupStepLive(SetupStepCard.Phase.Skipped, required = true))
        val cards = setupCards(again, heard, awaiting = "a2")
        assertEquals(SetupStepCard.Phase.Skipped, cards.getValue("a1").phase)
        assertEquals(SetupStepCard.Phase.Pending, cards.getValue("a2").phase)
        assertTrue(cards.getValue("a2").open)
        // Offered once, a skip heard is the card's own.
        assertEquals(SetupStepCard.Phase.Skipped, setupCards(listOf(agent("a1", step = "inference")), heard, awaiting = "a1").getValue("a1").phase)
    }

    @Test fun aCardsSkipIsNeverABubble() {
        val state = OnboardingChatState(
            items = listOf(agent("a1", step = "teammates")), status = ChatStatus.Waiting, input = ChatInput.None, awaiting = "a1",
            pending = PendingChatMessage("a1", ChatMessage.Option(SKIP_STEP), "Skip"),
        )
        assertTrue(chatRows(state, setupCards(state.items)).none { it is ChatRow.User })
    }

    @Test fun aStepOfferedAgainLeavesTheEarlierCardContinuedBelow() {
        val twice = listOf(agent("a1", step = "computer"), user("u1", "Does it need to stay on?", "a1"), agent("a2", step = "computer"))
        var cards = setupCards(twice)
        assertEquals(SetupStepCard.Phase.Continued, cards.getValue("a1").phase)
        assertFalse("nothing to press on the earlier card", cards.getValue("a1").open)
        assertEquals(SetupStepCard.Phase.Pending, cards.getValue("a2").phase)
        assertTrue(cards.getValue("a2").open)
        // What the phone knows between reads shows on the live card alone.
        for (phase in listOf(SetupStepCard.Phase.Working, SetupStepCard.Phase.Waiting, SetupStepCard.Phase.Done(), SetupStepCard.Phase.Skipped)) {
            cards = setupCards(twice, mapOf("computer" to SetupStepLive(phase, required = true)))
            assertEquals(SetupStepCard.Phase.Continued, cards.getValue("a1").phase)
            assertEquals(phase, cards.getValue("a2").phase)
        }
        // And so does what the step came to.
        cards = setupCards(twice + result("r1", "computer", "Paired"), mapOf("computer" to SetupStepLive(SetupStepCard.Phase.Done())))
        assertEquals(SetupStepCard.Phase.Continued, cards.getValue("a1").phase)
        assertEquals(SetupStepCard.Phase.Done("Paired"), cards.getValue("a2").phase)
        // A step that came to something and is offered once more: the first card keeps what it came to.
        cards = setupCards(listOf(agent("a1", step = "teammates"), result("r1", "teammates", skipped = true), agent("a2", step = "teammates")))
        assertEquals(SetupStepCard.Phase.Skipped, cards.getValue("a1").phase)
        assertEquals(SetupStepCard.Phase.Pending, cards.getValue("a2").phase)
        // Another step's card in between changes nothing for either.
        cards = setupCards(listOf(agent("a1", step = "computer"), agent("a2", step = "inference"), agent("a3", step = "computer")))
        assertEquals(listOf(SetupStepCard.Phase.Continued, SetupStepCard.Phase.Pending, SetupStepCard.Phase.Pending), cards.values.map { it.phase })
    }

    @Test fun aStepThePhoneApprovedWaitsUntilTheChatSaysItIsDone() {
        val offered = listOf(agent("a1", step = "computer"))
        val waiting = mapOf("computer" to SetupStepLive(SetupStepCard.Phase.Waiting))
        assertEquals(SetupStepCard.Phase.Waiting, setupCards(offered, waiting).getValue("a1").phase)
        assertTrue(setupCards(offered, waiting).getValue("a1").open)
        assertEquals(SetupStepCard.Phase.Done("Paired"), setupCards(offered + result("r1", "computer", "Paired"), waiting).getValue("a1").phase)
        // Every step is the phone's to do, as on Desktop: only one it doesn't know is Other.
        assertEquals(SetupStepCard.Kind.Credit, SetupStepCard("a", "payment").kind)
        assertEquals(SetupStepCard.Kind.Card, SetupStepCard("a", "paymentMethod").kind)
        assertEquals(SetupStepCard.Kind.Profile, SetupStepCard("a", "profile").kind)
        assertEquals(SetupStepCard.Kind.MobileApp, SetupStepCard("a", "mobileApp").kind)
        assertEquals(SetupStepCard.Kind.Notifications, SetupStepCard("a", "notifications").kind)
        assertEquals(SetupStepCard.Kind.Other, SetupStepCard("a", "someday").kind)
    }

    @Test fun theStepsOwnItemIsNeverABubbleAndTheAgentsNextWordsStartATurn() {
        val items = listOf(
            agent("a1", "Sign in with ChatGPT.", step = "inference"),
            result("r1", "inference", "Signed in with ChatGPT Plus"),
            agent("a2", "ChatGPT is connected."),
            agent("a3", "Where do your repos live?"),
            user("u1", "GitHub", "a3"),
        )
        val state = OnboardingChatState(items = items, status = ChatStatus.Working, textOpen = true, avatar = ChatAvatar.Founder)
        val rows = chatRows(state, setupCards(items))
        assertEquals(listOf("agent-0", "card-a1", "agent-1", "agent-2", "user-0", "agent-3"), rows.map { it.key })
        // The card a run's gap under its message; what the agent says after the step a turn's gap under the card, with the face.
        assertEquals(OnboardingChatSpec.gapRun, rows[1].gap)
        assertEquals(OnboardingChatSpec.gapTurn, rows[2].gap)
        assertEquals(OnboardingChatSpec.gapRun, rows[3].gap)
        assertEquals(listOf(true, true, false, true), rows.filterIsInstance<ChatRow.Agent>().map { it.face })
        assertEquals(0.dp, rows[0].gap)
        // The dots after the person's answer are a new turn's.
        assertNull((rows.last() as ChatRow.Agent).text)
    }

    @Test fun withoutStepsTheRowsAreAsTheyWere() {
        val items = listOf(agent("a1"), user("u1", "acme", "a1"), agent("a2"), agent("a3"))
        val rows = chatRows(OnboardingChatState(items = items, status = ChatStatus.Waiting, input = ChatInput.Text(null), awaiting = "a3"))
        assertEquals(listOf("agent-0", "user-0", "agent-1", "agent-2"), rows.map { it.key })
        assertEquals(listOf(0.dp, OnboardingChatSpec.gapTurn, OnboardingChatSpec.gapTurn, OnboardingChatSpec.gapRun), rows.map { it.gap })
    }

    @Test fun theFieldShowsOnlyWhileTheInputOffersWords() {
        val items = listOf(agent("a1"), user("u1", "Just me", "a1"), agent("a2", step = "computer"))
        val card = OnboardingChatState(items = items, status = ChatStatus.Waiting, input = ChatInput.Step("computer"), awaiting = "a2", steady = true)
        // A step's card alone, options alone, the looks: no field.
        val options = ChatInput.Options(listOf(ChatOption("a", "A")))
        assertFalse(card.textShown)
        assertNull(card.textReplyTo)
        assertFalse(card.copy(input = options).textShown)
        assertFalse(card.copy(input = ChatInput.Theme(ChatLook.STANDARD)).textShown)
        assertEquals(options, card.copy(input = options).shownChoice)
        // The server offers words under the card: the field, nothing over it, and they go to the card's message.
        val open = card.copy(textOpen = true)
        assertTrue(open.textShown)
        assertEquals(ChatInput.None, open.shownChoice)
        assertEquals("a2", open.textReplyTo)
        assertEquals(ChatInput.Step("computer"), open.awaitedStep)
        // Options that take words too: the field under them, with their placeholder.
        val both = open.copy(input = options.copy(placeholder = "Or say it in your own words"))
        assertEquals(both.input, both.shownChoice)
        assertTrue(both.textShown)
        assertEquals("Or say it in your own words", both.placeholder)
        // A text input is the field's own, whatever the server says of open text.
        assertTrue(card.copy(input = ChatInput.Text("e.g. acme")).textShown)
        // Once an answer is on its way the field goes with what was offered, and stays gone while the agent writes.
        val pending = both.copy(pending = PendingChatMessage("a2", ChatMessage.Text("Something else"), "Something else"))
        assertEquals(ChatInput.None, pending.shownChoice)
        assertFalse(pending.textShown)
        assertFalse(open.copy(status = ChatStatus.Working, awaiting = null).textShown)
        assertNull(open.copy(status = ChatStatus.Completable, awaiting = null, input = ChatInput.None).textReplyTo)
        // Finishing, or past its limits: nothing more to say.
        assertFalse(open.copy(completing = true).textShown)
        assertFalse(open.copy(problem = ChatProblem.Limited).textShown)
        // Before the agent's first message there is nothing to answer.
        assertFalse(OnboardingChatState(textOpen = true).textShown)
    }

    @Test fun withoutOpenTextTheFieldIsOnlyATextInputs() {
        val items = listOf(agent("a1", step = "computer"))
        val step = OnboardingChatState(items = items, status = ChatStatus.Waiting, input = ChatInput.Step("computer"), awaiting = "a1")
        assertFalse(step.textShown)
        assertNull(step.textReplyTo)
        val text = step.copy(input = ChatInput.Text("e.g. acme"))
        assertTrue(text.textShown)
        assertEquals("a1", text.textReplyTo)
        assertEquals("e.g. acme", text.placeholder)
        assertFalse(text.copy(status = ChatStatus.Working, awaiting = null).textShown)
    }

    @Test fun theGatesSayWhichStepsAreDone() {
        val onboarding = CloudOnboarding.parse(
            Json.parseToJsonElement(
                """{"finished":false,"interview":{"completed":true,"avatar":"happy"},"gates":[
                    {"id":"inference","requirement":"required","status":"done"},
                    {"id":"computer","requirement":"optional","status":"open"},
                    {"id":"teammates","requirement":"optional","status":"skipped"}]}""",
            ) as JsonObject,
        )
        val live = onboarding.setupLive()
        assertEquals(SetupStepLive(SetupStepCard.Phase.Done(), required = true), live["inference"])
        assertEquals(SetupStepLive(SetupStepCard.Phase.Pending), live["computer"])
        assertEquals(SetupStepLive(SetupStepCard.Phase.Skipped), live["teammates"])
        // The signup chat set the server up: completing starts the Chief of Staff with no intro page.
        assertTrue(onboarding.interviewed)
        assertEquals(ChatAvatar.Happy, onboarding.interviewAvatar)
        assertFalse(CloudOnboarding.parse(Json.parseToJsonElement("""{"finished":false,"gates":[]}""") as JsonObject).interviewed)
    }

    /** The AI step named for Claude (`offers_focus: claude`): Claude's find first, and the card's action imports it. */
    @Test fun anAiStepFocusedOnClaudeImportsWhatTheComputerHas() {
        val offered = listOf(ChatItem("a1", ChatRole.Agent, "Use your Claude plan?", null, "", offersStep = "inference", offersFocus = "claude"))
        val gpt = FoundSignIn("c1/gpt", "Mac", FoundSignIn.State.Ready, "codex", "ChatGPT", "plus")
        val claude = FoundSignIn("c1/claude", "Mac", FoundSignIn.State.Ready, "claude-code", "Claude", "max")
        val card = setupCards(offered, mapOf("inference" to SetupStepLive(found = listOf(gpt, claude)))).getValue("a1")
        assertEquals(listOf("c1/claude", "c1/gpt"), card.found.map { it.id })
        assertEquals(claude, card.focusedFound)
        // Nothing of Claude's found: its sign-in instead; an unknown focus is none.
        assertEquals(null, card.copy(found = listOf(gpt)).focusedFound)
        assertEquals("claude", card.aiFocus)
        assertEquals(null, card.copy(focus = "gemini").aiFocus)
    }
}
