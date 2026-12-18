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
        // Offered twice, the same on both cards.
        assertEquals(SetupStepCard.Phase.Done("Paired Sam's MacBook Pro"), cards.getValue("a1").phase)
        assertEquals(cards.getValue("a1").phase, cards.getValue("a2").phase)
        assertEquals(SetupStepCard.Phase.Working, cards.getValue("a3").phase)
        assertTrue(cards.getValue("a3").required)
        assertEquals(SetupStepCard.Kind.GitHub, cards.getValue("a3").kind)
        assertEquals("plugins:github", cards.getValue("a3").key)
        assertEquals(SetupStepCard.Phase.Skipped, cards.getValue("a4").phase)
        assertFalse(cards.getValue("a4").open)
        assertEquals(listOf("a1", "a2", "a3", "a4"), cards.keys.toList())
    }

    @Test fun aStepThePhoneApprovedWaitsUntilTheChatSaysItIsDone() {
        val offered = listOf(agent("a1", step = "computer"))
        val waiting = mapOf("computer" to SetupStepLive(SetupStepCard.Phase.Waiting))
        assertEquals(SetupStepCard.Phase.Waiting, setupCards(offered, waiting).getValue("a1").phase)
        assertTrue(setupCards(offered, waiting).getValue("a1").open)
        assertEquals(SetupStepCard.Phase.Done("Paired"), setupCards(offered + result("r1", "computer", "Paired"), waiting).getValue("a1").phase)
        assertEquals(SetupStepCard.Kind.Other, SetupStepCard("a", "payment").kind)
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

    @Test fun openTextKeepsTheFieldAndAnswersTheNewestMessage() {
        val items = listOf(agent("a1"), user("u1", "Just me", "a1"), agent("a2", step = "computer"))
        val waiting = OnboardingChatState(items = items, status = ChatStatus.Waiting, input = ChatInput.Step("computer"), awaiting = "a2", textOpen = true)
        // Under an open step's card: the field, nothing over it, and words go to the card's message.
        assertTrue(waiting.textShown)
        assertEquals(ChatInput.None, waiting.shownChoice)
        assertEquals("a2", waiting.textReplyTo)
        assertEquals(ChatInput.Step("computer"), waiting.awaitedStep)
        // Options and looks stack over the field.
        val options = ChatInput.Options(listOf(ChatOption("a", "A")))
        assertEquals(options, waiting.copy(input = options).shownChoice)
        assertEquals(ChatInput.Theme(ChatLook.STANDARD), waiting.copy(input = ChatInput.Theme(ChatLook.STANDARD)).shownChoice)
        // An answer on its way hides what was offered, never the field; the agent at work too.
        val pending = waiting.copy(input = options, pending = PendingChatMessage("a2", ChatMessage.Option("a"), "A"))
        assertEquals(ChatInput.None, pending.shownChoice)
        assertTrue(pending.textShown)
        assertTrue(waiting.copy(status = ChatStatus.Working, awaiting = null).textShown)
        assertEquals("a2", waiting.copy(status = ChatStatus.Completable, awaiting = null, input = ChatInput.None).textReplyTo)
        // Finishing, or past its limits: nothing more to say.
        assertFalse(waiting.copy(completing = true).textShown)
        assertFalse(waiting.copy(problem = ChatProblem.Limited).textShown)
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
}
