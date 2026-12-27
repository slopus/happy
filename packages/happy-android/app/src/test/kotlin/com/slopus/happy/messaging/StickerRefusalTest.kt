package com.slopus.happy.messaging

import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.conversation.Conversation
import com.slopus.happy.conversation.ConversationApi
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.ConversationSignal
import com.slopus.happy.conversation.Delivery
import com.slopus.happy.conversation.Problem
import com.slopus.happy.ui.stickers.StickerFixtures
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith

/**
 * What the server refuses of a sticker sent, in a channel and to an agent
 * (happy-cluster's docs/stickers.md §2): one that is gone stays, failed,
 * says so, and the picker is read again; one that changed as it was sent
 * goes once more by itself under the same id, and only once.
 */
@RunWith(AndroidJUnit4::class)
class StickerRefusalTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    @After fun cancel() = scope.cancel()

    private class Backend(private val refusals: ArrayDeque<Pair<Int, String>>) : MessagingBackend {
        val sends = ArrayList<Pair<String, String>>()
        override suspend fun sendSticker(channelId: String, id: String, stickerId: String, mutationId: String, replyToId: String?): PostedMessage {
            sends += id to mutationId
            refusals.removeFirstOrNull()?.let { (status, code) -> throw ClusterMessaging.refusal(AgentApiException(status, code, "The server's words.")) }
            return PostedMessage(ChannelMessage(id, channelId, 1, "me", "", attachments = listOf(MessagingFile.of(StickerFixtures.wand))))
        }
        override suspend fun send(channelId: String, id: String, text: String, mentions: List<String>, mutationId: String, attachments: List<MessagingFile>, mentionsChannel: Boolean, replyToId: String?): PostedMessage = error("unused")
        override suspend fun channels(): JoinedChannelsSnapshot? = null
        override suspend fun browse(): List<Channel> = emptyList()
        override suspend fun channel(channelId: String): JoinedChannel? = null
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
        override suspend fun messages(channelId: String, beforeSeq: Long?, afterSeq: Long?, limit: Int): MessagePage = throw MessagingException(MessagingRefusal.Failed)
        override suspend fun edit(channelId: String, messageId: String, text: String, mentions: List<String>, version: String?, mutationId: String): PostedMessage = error("unused")
        override suspend fun delete(channelId: String, messageId: String, version: String?): PostedMessage = error("unused")
        override suspend fun read(channelId: String, seq: Long): ReadState = error("unused")
        override suspend fun unread(channelId: String, seq: Long?): ReadState = error("unused")
    }

    private fun channel(vararg refusals: Pair<Int, String>, check: suspend (ChannelFeed, Backend, gone: () -> Int) -> Unit) = runBlocking {
        val backend = Backend(ArrayDeque(refusals.toList()))
        var gone = 0
        val source = MessagingSource(backend, MutableSharedFlow<AgentEvent>(), scope, { "me" }, onStickerGone = { gone++ })
        val feed = source.feed("c1", scope)
        feed.sendSticker(StickerFixtures.wand)
        withTimeout(10_000) { check(feed, backend) { gone } }
    }

    @Test fun oneGoneFromAChannelSaysSoAndThePickerIsReadAgain() = channel(400 to "sticker_not_found") { feed, backend, gone ->
        val view = feed.view.first { it.pending.any { p -> p.failed != null } }
        assertEquals(MessagingRefusal.StickerGone, view.pending.single().failed)
        assertEquals(1, backend.sends.size)
        assertEquals(1, gone())
    }

    @Test fun oneSentToAChannelAfterStickersWereTurnedOffSaysSo() = channel(404 to "not_found") { feed, backend, gone ->
        val view = feed.view.first { it.pending.any { p -> p.failed != null } }
        assertEquals(MessagingRefusal.StickerGone, view.pending.single().failed)
        assertEquals(1, backend.sends.size)
        assertEquals(1, gone())
    }

    @Test fun oneThatChangedGoesToAChannelOnceMore() = channel(409 to "sticker_changed") { feed, backend, gone ->
        feed.view.first { it.pending.isEmpty() && it.messages.isNotEmpty() }
        assertEquals(2, backend.sends.size)
        assertEquals("the same message", 1, backend.sends.toSet().size)
        assertEquals(0, gone())
    }

    @Test fun oneThatKeepsChangingStopsInAChannel() = channel(409 to "sticker_changed", 409 to "sticker_changed", 409 to "sticker_changed") { feed, backend, _ ->
        feed.view.first { it.pending.any { p -> p.failed != null } }
        assertEquals(2, backend.sends.size)
    }

    private fun agent(vararg refusals: Pair<Int, String>, check: suspend (Conversation, ids: List<String>, gone: () -> Int) -> Unit) = runBlocking {
        val left = ArrayDeque(refusals.toList())
        val ids = java.util.Collections.synchronizedList(ArrayList<String>())
        val server = StickerFixtures.agent()
        var gone = 0
        val chat = Conversation(
            api = ConversationApi({ method, path, body, category ->
                val refusal = if (path.endsWith("/send")) {
                    ids += (body as kotlinx.serialization.json.JsonObject)["id"].toString()
                    left.removeFirstOrNull()
                } else null
                refusal?.let { (status, code) -> TransportResponse(status, body = """{"error":"The server's words.","code":"$code"}""".toByteArray()) } ?: server(method, path, body, category)
            }),
            signals = MutableSharedFlow<ConversationSignal>(), scope = scope, agentId = "a1", retryDelayMillis = 1,
            record = {}, errorShown = { _, _ -> }, onStickerGone = { gone++ },
        )
        chat.start()
        withTimeout(10_000) {
            chat.state.first { it.loaded }
            chat.sendSticker(StickerFixtures.wand)
            try { withTimeout(5_000) { check(chat, ids) { gone } } } catch (e: kotlinx.coroutines.TimeoutCancellationException) {
                throw AssertionError("ids=$ids alert=${chat.state.value.alert} rows=${chat.state.value.rows.map { it::class.simpleName + ":" + it.key + ":" + (it as? ConversationRow.User)?.delivery }}")
            }
        }
    }

    private suspend fun Conversation.sent(settled: (Delivery) -> Boolean) =
        state.first { s -> (s.rows.firstOrNull() as? ConversationRow.User)?.let { settled(it.delivery) } == true && s.rows.count { it is ConversationRow.User } == 3 }

    @Test fun oneGoneFromAnAgentsChatSaysSoAndThePickerIsReadAgain() = agent(400 to "sticker_not_found") { chat, ids, gone ->
        chat.sent { it is Delivery.Failed }
        val state = chat.state.first { it.alert != null }
        assertEquals(Problem.StickerGone, state.alert)
        assertEquals(Delivery.Failed(Problem.StickerGone), (state.rows.first() as ConversationRow.User).delivery)
        while (gone() == 0) kotlinx.coroutines.delay(5)
        assertEquals(1, ids.size)
    }

    @Test fun oneSentToAnAgentAfterStickersWereTurnedOffSaysSo() = agent(404 to "not_found") { chat, ids, gone ->
        chat.sent { it is Delivery.Failed }
        assertEquals(Problem.StickerGone, chat.state.first { it.alert != null }.alert)
        while (gone() == 0) kotlinx.coroutines.delay(5)
        assertEquals(1, ids.size)
    }

    @Test fun oneThatChangedGoesToAnAgentOnceMore() = agent(409 to "sticker_changed") { chat, ids, gone ->
        val state = chat.sent { it !is Delivery.Failed && it !is Delivery.Sending }
        assertNull(state.alert)
        assertEquals(2, ids.size)
        assertEquals("the same message", 1, ids.toSet().size)
        assertEquals(0, gone())
    }

    @Test fun oneThatKeepsChangingStopsInAnAgentsChat() = agent(409 to "sticker_changed", 409 to "sticker_changed", 409 to "sticker_changed") { chat, ids, _ ->
        chat.sent { it is Delivery.Failed }
        assertEquals(2, ids.size)
    }
}
