package com.slopus.happy.conversation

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
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * Seen by (happy-cluster's §5): the reads are read when followed and on reconnects, moved by
 * `conversation.seen` and `messaging.seen.updated`; the reader's newest message is seen by those
 * whose read reached it, the latest look first, never the reader.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ReadBoardTest {
    private val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
    private val asked = ArrayList<String>()

    private val call: suspend (String, String, JsonElement?) -> JsonObject = { method, path, _ ->
        asked += "$method $path"
        Json.parseToJsonElement("""{"reads":[{"userId":"ann","readMessageId":"m1","readAt":10,"seenAt":100}]}""").jsonObject
    }

    @Test fun readsAreReadThenMovedByTheirEvents() = runTest {
        val board = ReadBoard("/v0/agents/a1", call, events, { it.data["agentId"].str == "a1" || it.data["channelId"].str == "a1" }, now = { 500 })
        val following = launch { board.follow() }
        advanceUntilIdle()
        assertEquals(listOf("GET /v0/agents/a1/reads"), asked)
        assertEquals(listOf(ConversationRead("ann", "m1", 10, 100)), board.reads.value)
        events.emit(AgentEvent(null, "conversation.seen", Json.parseToJsonElement("""{"agentId":"a1","userId":"ann","readMessageId":"m2","readAt":20,"seenAt":200}""").jsonObject))
        events.emit(AgentEvent(null, "messaging.seen.updated", Json.parseToJsonElement("""{"channelId":"a1","userId":"bo","readSeq":3,"readMessageId":"m2","readAt":20}""").jsonObject))
        events.emit(AgentEvent(null, "conversation.seen", Json.parseToJsonElement("""{"agentId":"other","userId":"cy","readMessageId":"x","readAt":1,"seenAt":1}""").jsonObject))
        advanceUntilIdle()
        assertEquals(listOf(ConversationRead("bo", "m2", 20, 500, readSeq = 3), ConversationRead("ann", "m2", 20, 200)), board.reads.value)
        following.cancel()
    }

    @Test fun theReadersNewestIsSeenByThoseWhoseReadReachedIt() {
        val reads = listOf(
            ConversationRead("me", "m3", 30, 900),
            ConversationRead("ann", "m2", 20, 100),
            ConversationRead("bo", "m3", 30, 300),
            ConversationRead("cy", "m1", 10, 800),
        )
        assertEquals(listOf("bo", "ann"), SeenBy.of(reads, "me", "m2", 20)!!.readers.map { it.userId })
        assertNull(SeenBy.of(reads.take(1), "me", "m3", 30))
    }

    @Test fun aLateOrReplayedReadNeverUndoesANewerOne() = runTest {
        val board = ReadBoard("/v0/agents/a1", call, events, { it.data["agentId"].str == "a1" }, now = { 500 })
        val following = launch { board.follow() }
        advanceUntilIdle()
        events.emit(AgentEvent(null, "conversation.seen", Json.parseToJsonElement("""{"agentId":"a1","userId":"ann","readMessageId":"m3","readAt":30,"seenAt":300}""").jsonObject))
        events.emit(AgentEvent(null, "conversation.seen", Json.parseToJsonElement("""{"agentId":"a1","userId":"ann","readMessageId":"m2","readAt":20,"seenAt":200}""").jsonObject))
        advanceUntilIdle()
        assertEquals(listOf(ConversationRead("ann", "m3", 30, 300)), board.reads.value)
        following.cancel()
    }

    @Test fun aReplayInTheSameMillisecondKeepsWhatIsHeld() {
        val held = ConversationRead("ann", "m3", 30, 300)
        // An earlier message written in the same millisecond, replayed late: the position stays.
        assertEquals(ConversationRead("ann", "m3", 30, 300), held.then(ConversationRead("ann", "m2", 30, 200)))
        // A channel's place tells them apart: the later place wins, the earlier never.
        val channel = ConversationRead("ann", "c3", 30, 300, readSeq = 3)
        assertEquals("c4", channel.then(ConversationRead("ann", "c4", 30, 400, readSeq = 4)).readMessageId)
        assertEquals("c3", channel.then(ConversationRead("ann", "c2", 30, 400, readSeq = 2)).readMessageId)
    }

    @Test fun twoMessagesInOneMillisecondAreToldApart() {
        // A channel goes by place: Ann stopped at the first of two written at once.
        val channel = listOf(ConversationRead("ann", "c1", 20, 100, readSeq = 4))
        assertNull(SeenBy.of(channel, "me", "c2", 20, seq = 5))
        assertEquals(listOf("ann"), SeenBy.of(channel, "me", "c0", 20, seq = 3)!!.readers.map { it.userId })
        // An agent chat by where the read message stands among those held.
        val order = mapOf("m1" to 1, "m2" to 2)
        val agent = listOf(ConversationRead("ann", "m1", 20, 100))
        assertNull(SeenBy.of(agent, "me", "m2", 20, order = order::get))
        // Held nowhere, only a later time counts.
        assertNull(SeenBy.of(agent, "me", "m9", 20))
        assertEquals(listOf("ann"), SeenBy.of(agent, "me", "m9", 19)!!.readers.map { it.userId })
    }

    @Test fun theSeenLineStandsUnderTheMessageAndItsReactions() {
        val user = ConversationRow.User("m2:user", "m2", "Hi", emptyList(), emptyList(), Delivery.Sent)
        val bar = ConversationRow.ReactionBar("m2:reactions", "m2", Reactions.NONE, ReactionSide.Own)
        val seen = ConversationRow.Seen("m2:seen", "m2", listOf(SeenReader("ann", "Ann", 1)))
        assertEquals(listOf("m2:seen", "m2:reactions", "m2:user"), withSeen(listOf(bar, user), seen).map { it.key })
        assertEquals(listOf("m2:seen", "m2:user"), withSeen(listOf(user), seen).map { it.key })
    }
}
