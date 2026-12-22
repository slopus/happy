package com.slopus.happy.conversation

import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.chat.str
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A conversation's pins (happy-cluster's §10): read when followed, again on a
 * `conversation.pins.updated` naming the conversation or a reconnect, and as a pin's answer says.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class PinBoardTest {
    private val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
    private val asked = ArrayList<String>()
    private var listed = listOf("m1")

    private fun pins(vararg ids: String) = Json.parseToJsonElement(
        """{"pins":[${ids.joinToString(",") { """{"messageId":"$it","pinnedBy":{"kind":"user","id":"u-ann"},"pinnedAt":5,"preview":{"authorKind":"agent","authorId":"a1","text":"Words of $it","createdAt":1}}""" }}]}""",
    ).jsonObject

    private val call: suspend (String, String, JsonElement?) -> JsonObject = { method, path, _ ->
        asked += "$method $path"
        when {
            path.endsWith("/pins") -> pins(*listed.toTypedArray())
            path.endsWith("/m9/pin") -> throw AgentApiException(409, "too_many_pins", "Too many pins.")
            else -> pins("m2", "m1")
        }
    }

    private fun board() = PinBoard("/v0/agents/a1", call, events) { it.data["agentId"].str == "a1" }

    private suspend fun event(type: String, payload: String) = events.emit(AgentEvent(null, type, Json.parseToJsonElement(payload).jsonObject))

    @Test fun theyAreReadWhenFollowedAndAgainAsTheyChangeHere() = runTest {
        val board = board()
        val following = launch { board.follow() }
        advanceUntilIdle()
        assertEquals(listOf(MessagePin("m1", Reactor(false, "u-ann"), 5, true, "a1", "Words of m1", 1)), board.pins.value)
        listed = listOf("m3", "m1")
        event(PinBoard.UPDATED, """{"agentId":"other","revision":2}""")
        advanceUntilIdle()
        assertEquals(1, asked.size)
        event(PinBoard.UPDATED, """{"agentId":"a1","revision":2}""")
        advanceUntilIdle()
        assertEquals(listOf("m3", "m1"), board.pins.value.map { it.messageId })
        event(AgentEvent.HELLO, "{}")
        advanceUntilIdle()
        assertEquals(3, asked.size)
        following.cancel()
    }

    @Test fun aPinsAnswerIsTheList() = runTest {
        val board = board()
        board.setPinned("m2", true)
        assertEquals("POST /v0/agents/a1/messages/m2/pin", asked.single())
        assertEquals(listOf("m2", "m1"), board.pins.value.map { it.messageId })
        board.setPinned("m2", false)
        assertEquals("POST /v0/agents/a1/messages/m2/unpin", asked.last())
        val refused = runCatching { board.setPinned("m9", true) }.exceptionOrNull()
        assertTrue(refused != null && PinBoard.tooMany(refused))
    }
}
