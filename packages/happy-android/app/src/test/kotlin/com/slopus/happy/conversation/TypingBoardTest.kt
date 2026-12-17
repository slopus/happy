package com.slopus.happy.conversation

import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.chat.str
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * Typing (happy-cluster's §6): the reader's `typing: true` at most every 3 s and `false` once they
 * send or clear; another's shown until its `expiresAt`, gone at once on their stop; the reader's own
 * never shown.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class TypingBoardTest {
    private val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
    private val told = ArrayList<String>()

    private fun TestScope.board() = TypingBoard(
        "/v0/agents/a1",
        { method, path, body -> told += "$method $path $body" },
        events,
        { it.data["agentId"].str == "a1" },
        { "me" },
        this,
        now = { currentTime },
    )

    private suspend fun TestScope.typing(user: String, typing: Boolean, expiresIn: Long = 6_000) = events.emit(
        AgentEvent(null, TypingBoard.EVENT, Json.parseToJsonElement("""{"agentId":"a1","userId":"$user","typing":$typing,"expiresAt":${currentTime + expiresIn}}""").jsonObject),
    )

    @Test fun theReadersTypingIsToldAtMostEveryThreeSecondsAndItsEnd() = runTest {
        val board = board()
        board.typed("H")
        board.typed("He")
        advanceTimeBy(2_999)
        board.typed("Hel")
        advanceTimeBy(1)
        board.typed("Hell")
        board.typed("")
        board.stop()
        runCurrent()
        assertEquals(
            listOf("""POST /v0/agents/a1/typing {"typing":true}""", """POST /v0/agents/a1/typing {"typing":true}""", """POST /v0/agents/a1/typing {"typing":false}"""),
            told,
        )
    }

    @Test fun aSlowStartNeverLandsAfterTheStop() = runTest {
        val landed = ArrayList<String>()
        val board = TypingBoard(
            "/v0/agents/a1",
            { _, _, body -> if (body.toString().contains("true")) kotlinx.coroutines.delay(1_000); landed += body.toString() },
            events, { true }, { "me" }, this, now = { currentTime },
        )
        board.typed("H")
        board.stop()
        advanceTimeBy(2_000)
        assertEquals(listOf("""{"typing":true}""", """{"typing":false}"""), landed)
    }

    @Test fun anothersTypingShowsUntilItExpiresOrStops() = runTest {
        val board = board()
        val following = launch { board.follow() }
        runCurrent()
        typing("ann", true)
        typing("me", true)
        typing("bo", true, expiresIn = 2_000)
        runCurrent()
        assertEquals(listOf("ann", "bo"), board.typing.value)
        advanceTimeBy(2_001)
        assertEquals(listOf("ann"), board.typing.value)
        typing("ann", false)
        runCurrent()
        assertEquals(emptyList<String>(), board.typing.value)
        following.cancel()
    }
}
