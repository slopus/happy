package com.slopus.happy.messaging

import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.Reaction
import com.slopus.happy.conversation.ReactionSide
import com.slopus.happy.conversation.Reactions
import com.slopus.happy.conversation.Reactor
import com.slopus.happy.ui.messaging.channelRows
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
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * A channel message's emoji reactions (happy-cluster's §8): the reader's toggled at once and then as
 * the server answers or refuses; `messaging.reactions.updated` applies past the revision held, and a
 * message's own event keeps them.
 */
class ChannelReactionsTest {
    /** Messages 1..200, seq as their number, m200 with Ann's 👍 at revision 2; [react] answers or refuses. */
    private class Backend : MessagingBackend {
        val all = (1L..200L).map { ChannelMessage("m$it", "c1", it, "u-ann", "Message $it", createdAt = it, reactions = if (it == 200L) THUMBS else null) }
        var answer: JsonObject? = null
        val asked = ArrayList<String>()
        override suspend fun react(channelId: String, messageId: String, emoji: String, on: Boolean): JsonObject {
            asked += "${if (on) "PUT" else "DELETE"} $messageId $emoji"
            return answer ?: throw MessagingException(MessagingRefusal.Conflict("too_many", null))
        }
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

    private fun opened(test: suspend (ChannelFeed, Backend, MutableSharedFlow<AgentEvent>) -> Unit) = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
        val backend = Backend()
        val feed = ChannelFeed(MessagingSource(backend, events, scope, { "u-me" }), "c1", scope)
        withTimeout(5_000) { feed.view.first { it.loaded } }
        try { test(feed, backend, events) } finally { scope.cancel() }
    }

    private fun ChannelView.reactions(id: String) = messages.first { it.id == id }.reactions

    private suspend fun ChannelFeed.until(check: (ChannelView) -> Boolean) = withTimeout(5_000) { view.first(check) }

    private suspend fun MutableSharedFlow<AgentEvent>.send(type: String, payload: String) = emit(AgentEvent(null, type, Json.parseToJsonElement(payload).jsonObject))

    @Test fun theReadersToggleShowsAtOnceThenAsTheServerAnswers() = opened { feed, backend, _ ->
        backend.answer = Json.parseToJsonElement("""{"reactions":[{"emoji":"👍","count":5,"reactors":[]}],"myReactions":["👍"]}""").jsonObject
        feed.toggleReaction("m200", "👍")
        assertEquals(setOf("👍"), feed.view.value.reactions("m200")!!.mine)
        feed.until { it.reactions("m200")!!.list.single().count == 5 }
        assertEquals(listOf("PUT m200 👍"), backend.asked)
        assertEquals(2L, feed.view.value.reactions("m200")!!.revision)
    }

    @Test fun aRefusedToggleIsPutBack() = opened { feed, backend, _ ->
        feed.toggleReaction("m199", "🎉")
        assertEquals(setOf("🎉"), feed.view.value.reactions("m199")!!.mine)
        feed.until { it.reactions("m199")?.isEmpty != false }
        assertEquals(listOf("PUT m199 🎉"), backend.asked)
    }

    @Test fun anEventAppliesPastTheRevisionHeldAndAMessagesOwnEventKeepsThem() = opened { feed, _, events ->
        events.send(MessagingSource.REACTIONS_UPDATED, """{"channelId":"c1","messageId":"m200","revision":1,"reactions":[]}""")
        events.send(MessagingSource.REACTIONS_UPDATED, """{"channelId":"c1","messageId":"m200","revision":3,"reactions":[{"emoji":"❤️","count":1,"reactors":[{"kind":"user","id":"u-me"}]}],"change":{"reactor":{"kind":"user","id":"u-me"},"emoji":"❤️","added":true}}""")
        feed.until { it.reactions("m200")?.revision == 3L }
        assertEquals(setOf("❤️"), feed.view.value.reactions("m200")!!.mine)
        events.send(MessagingSource.MESSAGE_UPDATED, """{"message":{"id":"m200","channelId":"c1","seq":200,"authorUserId":"u-ann","text":"Edited","createdAt":200,"editedAt":300}}""")
        feed.until { it.messages.last().text == "Edited" }
        assertEquals(3L, feed.view.value.reactions("m200")!!.revision)
    }

    @Test fun reactionsAreInTheirMessagesBubbleAndUnderAPictureOnItsAuthorsSide() {
        val view = ChannelView(
            messages = listOf(
                ChannelMessage("m1", "c1", 1, "u-ann", "Hi", createdAt = 1, reactions = THUMBS),
                ChannelMessage("m2", "c1", 2, "u-me", "Hey", createdAt = 2, reactions = THUMBS),
                ChannelMessage("m3", "c1", 3, "u-ann", "", createdAt = 3, reactions = THUMBS, attachments = listOf(com.slopus.happy.ui.messaging.MessagingFixtures.photo)),
                ChannelMessage("m4", "c1", 4, "u-me", "", createdAt = 4, reactions = THUMBS, attachments = listOf(com.slopus.happy.ui.messaging.MessagingFixtures.photo)),
            ),
            loaded = true,
        )
        val rows = channelRows(view, "u-me", { it }).rows.reversed()
        assertEquals(listOf("message:m1", "message:m2", "message:m3", "m3:reactions", "message:m4", "m4:reactions"), rows.filter { it is ConversationRow.User || it is ConversationRow.ReactionBar }.map { it.key })
        assertEquals(listOf(THUMBS, THUMBS, null, null), rows.filterIsInstance<ConversationRow.User>().map { it.reactions })
        assertEquals(listOf(ReactionSide.Faced, ReactionSide.Own), rows.filterIsInstance<ConversationRow.ReactionBar>().map { it.side })
    }

    private companion object {
        val THUMBS = Reactions(listOf(Reaction("👍", 1, listOf(Reactor(false, "u-ann")))), emptySet(), 2)
    }
}
