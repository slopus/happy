package com.slopus.happy.conversation

import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.chat.markdown.parseMarkdown
import com.slopus.happy.chat.str
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Read receipts (happy-cluster's §5): the server's states for the reader's own messages on screen,
 * asked when followed, for new ones as they show, again on `receipts.updated` naming the
 * conversation and on `receipts.reset`, and at most every 2 s on seen events; a message left out
 * of the answer reads sent. Nothing compares positions here.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ReceiptBoardTest {
    private val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 16)
    private val asked = ArrayList<String>()
    private var states = mapOf("m1" to "people", "m2" to "agent")
    private var refuse = false

    private val policy = """{"enabled":true,"conversation":true,"readTimes":true,"readTimesDays":30,"sendReceipts":true,"canChange":true}"""

    private val call: suspend (String, String, JsonElement?) -> JsonObject = { method, path, body ->
        asked += "$method $path"
        if (refuse) throw IllegalStateException("403")
        val answer = when {
            method == "PUT" -> """{"receipts":${policy.replace("\"conversation\":true", "\"conversation\":${(body as JsonObject)["enabled"]}")}}"""
            path.contains("/reads") -> """{"messageId":"m1","state":"people","agent":{"at":"2026-12-18T14:14:00Z"},"people":[{"userId":"ann","at":1000},{"userId":"bo","at":null}],"peopleCount":5,"more":false,"receipts":$policy}"""
            else -> {
                val ids = path.substringAfter("messageIds=", "").split(",").filter { it.isNotEmpty() }
                val messages = ids.mapNotNull { id -> states[id]?.let { """{"messageId":"$id","state":"$it","agentAt":null}""" } }
                """{"receipts":$policy,"messages":[${messages.joinToString(",")}]}"""
            }
        }
        Json.parseToJsonElement(answer).jsonObject
    }

    private fun TestScope.board() = ReceiptBoard(
        "/v0/agents/a1", call, events, { it.data["agentId"].str == "a1" },
        switches = { it.data["agentId"].str in setOf("a1", "root") }, now = { testScheduler.currentTime },
    )

    private fun event(type: String, data: String = "{}") = AgentEvent(null, type, Json.parseToJsonElement(data).jsonObject)

    @Test fun theShownAreAskedWhenFollowedAndOneLeftOutReadsSent() = runTest {
        val board = board()
        board.show(listOf("m1", "m2", "m3"))
        val following = launch { board.follow() }
        advanceUntilIdle()
        assertEquals(listOf("GET /v0/agents/a1/receipts?messageIds=m1,m2,m3"), asked)
        assertEquals(mapOf("m1" to ReceiptState.People, "m2" to ReceiptState.Agent, "m3" to ReceiptState.Sent), board.states.value)
        assertTrue(board.policy.value!!.enabled)
        following.cancel()
    }

    @Test fun aNewMessageOnScreenIsAskedAloneAndTheSameScreenNotAgain() = runTest {
        val board = board()
        board.show(listOf("m1"))
        val following = launch { board.follow() }
        advanceUntilIdle()
        board.show(listOf("m2", "m1"))
        advanceUntilIdle()
        board.show(listOf("m2", "m1"))
        board.show(listOf("m1"))
        advanceUntilIdle()
        assertEquals(listOf("GET /v0/agents/a1/receipts?messageIds=m1", "GET /v0/agents/a1/receipts?messageIds=m2"), asked)
        following.cancel()
    }

    @Test fun moreThanAHundredAreAskedAHundredAtATime() = runTest {
        val board = board()
        board.show((1..150).map { "x$it" })
        val following = launch { board.follow() }
        advanceUntilIdle()
        assertEquals(2, asked.size)
        assertEquals(100, asked[0].substringAfter("messageIds=").split(",").size)
        assertEquals(50, asked[1].substringAfter("messageIds=").split(",").size)
        following.cancel()
    }

    @Test fun updatedNamingItAndResetAskAgainOthersDoNot() = runTest {
        val board = board()
        board.show(listOf("m1"))
        val following = launch { board.follow() }
        advanceUntilIdle()
        asked.clear()
        events.emit(event(ReceiptBoard.UPDATED, """{"agentId":"other"}"""))
        events.emit(event("conversation.message", """{"agentId":"a1"}"""))
        advanceUntilIdle()
        assertEquals(emptyList<String>(), asked)
        states = mapOf("m1" to "sent")
        events.emit(event(ReceiptBoard.UPDATED, """{"agentId":"a1"}"""))
        advanceUntilIdle()
        assertEquals(ReceiptState.Sent, board.states.value["m1"])
        events.emit(event(ReceiptBoard.RESET))
        advanceUntilIdle()
        assertEquals(2, asked.size)
        following.cancel()
    }

    @Test fun seenEventsAndNudgesAreOneAskAtMostEveryTwoSeconds() = runTest {
        val board = board()
        board.show(listOf("m1"))
        val following = launch { board.follow() }
        advanceUntilIdle()
        asked.clear()
        repeat(5) { events.emit(event("conversation.seen", """{"agentId":"a1","userId":"ann"}""")) }
        board.nudge()
        runCurrent()
        assertEquals("none inside the window", 0, asked.size)
        advanceTimeBy(ReceiptBoard.DEBOUNCE_MS + 1)
        runCurrent()
        assertEquals("one for the burst", 1, asked.size)
        advanceTimeBy(ReceiptBoard.DEBOUNCE_MS + 1)
        board.nudge()
        runCurrent()
        assertEquals("past the window, at once", 2, asked.size)
        following.cancel()
    }

    @Test fun whoReadItSaysTheAgentThePeopleAndHowManyMore() = runTest {
        val reads = board().reads("m1")!!
        assertTrue(reads.agent)
        assertEquals(java.time.Instant.parse("2026-12-18T14:14:00Z").toEpochMilli(), reads.agentAt)
        assertEquals(listOf(PersonRead("ann", 1000), PersonRead("bo", null)), reads.people)
        assertEquals(3, reads.unlisted)
        assertEquals("GET /v0/agents/a1/messages/m1/reads", asked.single())
    }

    @Test fun theSwitchShowsAtOnceAndGoesBackWhereRefused() = runTest {
        val board = board()
        board.askPolicy()
        board.setEnabled(false)
        assertFalse(board.policy.value!!.conversation)
        refuse = true
        val thrown = runCatching { board.setEnabled(true) }.exceptionOrNull()
        assertTrue(thrown is IllegalStateException)
        assertFalse("put back", board.policy.value!!.conversation)
    }

    @Test fun theRootsSwitchAsksAgainAndForgetsWhatWasSaid() = runTest {
        val board = board()
        board.show(listOf("m1"))
        val following = launch { board.follow() }
        advanceUntilIdle()
        asked.clear()
        val epoch = board.epoch.value
        events.emit(event(ReceiptBoard.UPDATED, """{"agentId":"root"}"""))
        advanceUntilIdle()
        assertEquals(1, asked.size)
        assertTrue("who read it is asked afresh", board.epoch.value > epoch)
        // Its seen events stay its own.
        events.emit(event("conversation.seen", """{"agentId":"root"}"""))
        advanceTimeBy(ReceiptBoard.DEBOUNCE_MS * 2)
        runCurrent()
        assertEquals(1, asked.size)
        following.cancel()
    }

    @Test fun aMessageBackOnScreenAfterAnotherAskIsAskedAgain() = runTest {
        val board = board()
        board.show(listOf("m1"))
        val following = launch { board.follow() }
        advanceUntilIdle()
        board.show(listOf("m2"))
        advanceUntilIdle()
        events.emit(event(ReceiptBoard.RESET))
        advanceUntilIdle()
        asked.clear()
        board.show(listOf("m1"))
        advanceUntilIdle()
        assertEquals(listOf("GET /v0/agents/a1/receipts?messageIds=m1"), asked)
        following.cancel()
    }

    @Test fun aFailedAskAfterAChangeShowsNothingItHeld() = runTest {
        val board = board()
        board.show(listOf("m1"))
        val following = launch { board.follow() }
        advanceUntilIdle()
        assertEquals(ReceiptState.People, board.states.value["m1"])
        refuse = true
        events.emit(event(ReceiptBoard.UPDATED, """{"agentId":"a1"}"""))
        advanceUntilIdle()
        assertEquals(emptyMap<String, ReceiptState>(), board.states.value)
        assertNull("no Info, one tick", board.policy.value)
        refuse = false
        events.emit(event(ReceiptBoard.RESET))
        advanceUntilIdle()
        assertEquals(ReceiptState.People, board.states.value["m1"])
        following.cancel()
    }

    @Test fun aChangeForgetsThoseOffScreenSoAFailedAskLaterShowsNoOldTicks() = runTest {
        val board = board()
        board.show(listOf("m1"))
        val following = launch { board.follow() }
        advanceUntilIdle()
        assertEquals(ReceiptState.People, board.states.value["m1"])
        board.show(listOf("m2"))
        advanceUntilIdle()
        events.emit(event(ReceiptBoard.RESET))
        advanceUntilIdle()
        assertNull("m1 is off screen: forgotten", board.states.value["m1"])
        refuse = true
        board.show(listOf("m1"))
        advanceUntilIdle()
        assertNull("its ask failed: still nothing but one tick", board.states.value["m1"])
        following.cancel()
    }

    @Test fun anAskInFlightAcrossAChangeLeavesNoOldTickOnAMessageScrolledBackTo() = runTest {
        val gate = kotlinx.coroutines.CompletableDeferred<Unit>()
        var holding = false
        var failA = false
        val slow: suspend (String, String, JsonElement?) -> JsonObject = { method, path, body ->
            if (holding && path.contains("messageIds=m1")) gate.await()
            if (failA && path.contains("messageIds=m1")) throw IllegalStateException("offline")
            call(method, path, body)
        }
        val board = ReceiptBoard("/v0/agents/a1", slow, events, { it.data["agentId"].str == "a1" }, now = { testScheduler.currentTime })
        board.show(listOf("m1"))
        val following = launch { board.follow() }
        advanceUntilIdle()
        assertEquals(ReceiptState.People, board.states.value["m1"])
        // An ask for m1 held open, then a reset while m1 is still on screen, then a scroll to m2.
        holding = true
        events.emit(event(ReceiptBoard.UPDATED, """{"agentId":"a1"}"""))
        runCurrent()
        events.emit(event(ReceiptBoard.RESET))
        runCurrent()
        assertNull("the reset forgets it at once", board.states.value["m1"])
        board.show(listOf("m2"))
        gate.complete(Unit)
        holding = false
        advanceUntilIdle()
        failA = true
        board.show(listOf("m1"))
        advanceUntilIdle()
        assertNull("m1's ask failed: one tick, never the old two", board.states.value["m1"])
        following.cancel()
    }

    @Test fun aChangeWithNothingOnScreenStillAsksThePolicy() = runTest {
        val board = board()
        val following = launch { board.follow() }
        advanceUntilIdle()
        assertEquals(emptyList<String>(), asked)
        events.emit(event(ReceiptBoard.RESET))
        advanceUntilIdle()
        assertEquals(listOf("GET /v0/agents/a1/receipts"), asked)
        following.cancel()
    }

    @Test fun aSeenEventAskedAtOnceAlsoAsksAgainForThoseOffScreen() = runTest {
        val board = board()
        board.show(listOf("m1"))
        val following = launch { board.follow() }
        advanceUntilIdle()
        board.show(listOf("m2"))
        advanceUntilIdle()
        advanceTimeBy(ReceiptBoard.DEBOUNCE_MS + 1)
        events.emit(event("conversation.seen", """{"agentId":"a1"}"""))
        runCurrent()
        asked.clear()
        board.show(listOf("m1"))
        advanceUntilIdle()
        assertEquals(listOf("GET /v0/agents/a1/receipts?messageIds=m1"), asked)
        following.cancel()
    }

    @Test fun anAnswerAskedBeforeTheSwitchIsDropped() = runTest {
        val gate = kotlinx.coroutines.CompletableDeferred<Unit>()
        val slow: suspend (String, String, JsonElement?) -> JsonObject = { method, path, body ->
            if (path.contains("/reads")) gate.await()
            call(method, path, body)
        }
        val board = ReceiptBoard("/v0/agents/a1", slow, events, { false })
        val pending = async { board.reads("m1") }
        runCurrent()
        board.setEnabled(false)
        gate.complete(Unit)
        assertNull("dropped", pending.await())
        assertFalse(board.policy.value!!.conversation)
        assertEquals(null, board.states.value["m1"])
    }

    @Test fun aPolicyWithoutEnabledIsNone() {
        assertNull(ReceiptPolicy.parse(Json.parseToJsonElement("""{"conversation":true}""")))
        assertEquals(ReceiptPolicy(false, false, false, 0, true, false), ReceiptPolicy.parse(Json.parseToJsonElement("""{"enabled":false,"conversation":false}""")))
    }

    private fun user(id: String, delivery: Delivery = Delivery.Sent, own: Boolean? = true) = ConversationRow.User(
        "$id:user", id, "Hi", parseMarkdown("Hi"), emptyList(), delivery,
        person = own?.let { ConversationRow.Person("me", "Me", it, startsGroup = true) },
    )

    @Test fun onlyTheReadersCommittedMessagesWearTheirState() {
        val rows = listOf(user("m1"), user("m2", own = false), user("m3", Delivery.Sending), user("m4", Delivery.Pending), user("m5", own = null))
        val states = mapOf("m1" to ReceiptState.People, "m2" to ReceiptState.People, "m4" to ReceiptState.Agent)
        val worn = withReceipts(rows, states, enabled = true).map { (it as ConversationRow.User).receipt }
        assertEquals(listOf(ReceiptState.People, null, null, ReceiptState.Agent, ReceiptState.Sent), worn)
    }

    @Test fun offHereEveryOwnMessageReadsSentAndWithoutReceiptsNothingChanges() {
        val rows = listOf(user("m1"))
        assertEquals(ReceiptState.Sent, (withReceipts(rows, mapOf("m1" to ReceiptState.People), enabled = false).single() as ConversationRow.User).receipt)
        assertTrue(withReceipts(rows, null, enabled = true) === rows)
    }
}
