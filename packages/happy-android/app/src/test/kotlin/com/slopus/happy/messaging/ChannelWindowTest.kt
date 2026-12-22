package com.slopus.happy.messaging

import com.slopus.happy.agent.AgentEvent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A channel opened at one message (happy-cluster's §3.5): the page around it, in place of the newest
 * where the two don't meet; it reads on as the reader comes down, and the way down reads the newest.
 */
class ChannelWindowTest {
    /** Messages 1..200, seq as their number; pages of 50, as the server's. */
    private class Backend : MessagingBackend {
        val all = (1L..200L).map { ChannelMessage("m$it", "c1", it, "u-ann", "Message $it", createdAt = it) }
        override suspend fun channels(): JoinedChannelsSnapshot? = null
        override suspend fun browse(): List<Channel> = emptyList()
        override suspend fun channel(channelId: String) = JoinedChannel(Channel("c1", ChannelKind.Channel, "humans", lastSeq = 200), Membership(notify = NotifyLevel.All), ReadState(readSeq = 200, lastSeq = 200))
        override suspend fun create(name: String, topic: String, visibility: ChannelVisibility, userIds: List<String>, mutationId: String): JoinedChannel = error("unused")
        override suspend fun update(channelId: String, change: ChannelChange, version: String?, mutationId: String): Channel = error("unused")
        override suspend fun members(channelId: String): List<ChannelMember> = emptyList()
        override suspend fun addMembers(channelId: String, userIds: List<String>, mutationId: String): List<ChannelMember> = emptyList()
        override suspend fun removeMember(channelId: String, userId: String) = Unit
        override suspend fun join(channelId: String): JoinedChannel = error("unused")
        override suspend fun leave(channelId: String) = Unit
        override suspend fun notify(channelId: String, level: NotifyLevel?): Membership = error("unused")
        override suspend fun hide(channelId: String, hidden: Boolean): Membership = error("unused")
        override suspend fun openDm(userIds: List<String>): JoinedChannel = error("unused")
        override suspend fun messages(channelId: String, beforeSeq: Long?, afterSeq: Long?, limit: Int): MessagePage {
            val page = when {
                beforeSeq != null -> all.filter { it.seq < beforeSeq }.takeLast(limit)
                afterSeq != null -> all.filter { it.seq > afterSeq }.take(limit)
                else -> all.takeLast(limit)
            }
            if (page.isEmpty()) return MessagePage(page, null, null)
            return MessagePage(page, page.first().seq.takeIf { it > 1 }, page.last().seq.takeIf { it < 200 })
        }
        override suspend fun messagesAround(channelId: String, messageId: String, limit: Int): MessagePage {
            val at = all.indexOfFirst { it.id == messageId }.takeIf { it >= 0 } ?: throw MessagingException(MessagingRefusal.NotFound)
            val page = all.subList((at - limit / 2).coerceAtLeast(0), (at + limit / 2 + 1).coerceAtMost(all.size))
            return MessagePage(page, page.first().seq.takeIf { it > 1 }, page.last().seq.takeIf { it < 200 })
        }
        override suspend fun send(channelId: String, id: String, text: String, mentions: List<String>, mutationId: String, attachments: List<MessagingFile>, mentionsChannel: Boolean, replyToId: String?): PostedMessage = error("unused")
        override suspend fun edit(channelId: String, messageId: String, text: String, mentions: List<String>, version: String?, mutationId: String): PostedMessage = error("unused")
        override suspend fun delete(channelId: String, messageId: String, version: String?): PostedMessage = error("unused")
        override suspend fun read(channelId: String, seq: Long): ReadState = ReadState(readSeq = seq, lastSeq = 200)
        override suspend fun unread(channelId: String, seq: Long?): ReadState = error("unused")
    }

    private fun opened(test: suspend (ChannelFeed, MutableSharedFlow<AgentEvent>) -> Unit) = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
        val source = MessagingSource(Backend(), events, scope, { "u-me" })
        val feed = ChannelFeed(source, "c1", scope)
        withTimeout(5_000) { feed.view.first { it.loaded } }
        try { test(feed, events) } finally { scope.cancel() }
    }

    private fun ChannelView.seqs() = messages.map { it.seq }

    @Test fun aMessageHeldIsBroughtOnScreenAtOnce() = opened { feed, _ ->
        assertTrue(feed.goTo("m190"))
        assertEquals("m190", feed.view.value.focus?.messageId)
        assertFalse(feed.view.value.hasNewer)
        assertEquals((151L..200L).toList(), feed.view.value.seqs())
    }

    @Test fun aMessageThatMeetsTheNewestIsJoinedToIt() = opened { feed, _ ->
        assertTrue(feed.goTo("m140"))
        assertEquals((115L..200L).toList(), feed.view.value.seqs())
        assertFalse(feed.view.value.hasNewer)
        assertTrue(feed.view.value.hasOlder)
    }

    @Test fun aWindowApartStandsAloneReadsOnAndIsTheNewestAgainAtItsEnd() = opened { feed, events ->
        assertTrue(feed.goTo("m40"))
        assertEquals((15L..65L).toList(), feed.view.value.seqs())
        assertTrue(feed.view.value.hasNewer)
        // What is new waits outside the window.
        events.emit(AgentEvent(null, MessagingSource.MESSAGE_CREATED, JsonObject(mapOf("message" to Json.parseToJsonElement(
            """{"id":"m201","channelId":"c1","seq":201,"authorUserId":"u-ann","text":"New","createdAt":201}""",
        ).jsonObject))))
        repeat(3) {
            feed.loadNewer()
            withTimeout(5_000) { feed.view.first { !it.loadingNewer } }
        }
        assertFalse(feed.view.value.hasNewer)
        assertEquals((15L..200L).toList(), feed.view.value.seqs())
    }

    @Test fun theWayDownFromAWindowReadsTheNewest() = opened { feed, _ ->
        feed.goTo("m40")
        feed.jumpToLatest()
        val view = withTimeout(5_000) { feed.view.first { it.messages.isNotEmpty() && !it.hasNewer } }
        assertEquals((151L..200L).toList(), view.seqs())
    }

    @Test fun aMessageThatIsntThereIsNoneAndNothingMoves() = opened { feed, _ ->
        assertFalse(feed.goTo("gone"))
        assertEquals((151L..200L).toList(), feed.view.value.seqs())
    }
}
