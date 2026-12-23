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
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The server's own messages (someone joined, someone left) as the wire
 * sends them: `kind` and `service` on a normal message, with words for
 * whoever can't say it better. Nobody's to read: they move the channel on
 * and count as nothing unread.
 */
class ServiceMessageTest {
    private fun wire(extra: String) = Json.parseToJsonElement(
        """{"id":"m1","channelId":"c1","seq":6,"authorUserId":"u-ann","text":"Ann Lee joined the server.","createdAt":1$extra}""",
    )

    @Test
    fun aMessageWithoutAKindIsAPersons() {
        val message = ChannelMessage.parse(wire(""))!!
        assertNull(message.service)
        assertFalse(message.isService)
        assertNull(ChannelMessage.parse(wire(""","kind":"user","service":null"""))!!.service)
    }

    @Test
    fun aServiceMessageSaysWhatItIsAndWhom() {
        val joined = ChannelMessage.parse(wire(""","kind":"service","service":{"type":"member.joined","userId":"u-ann"}"""))!!
        assertEquals(ServiceMessage(ServiceMessage.JOINED, "u-ann"), joined.service)
        assertEquals("Ann Lee joined the server.", joined.text)
        val left = ChannelMessage.parse(wire(""","kind":"service","service":{"type":"member.left","userId":"u-ann"}"""))!!
        assertEquals(ServiceMessage(ServiceMessage.LEFT, "u-ann"), left.service)
        // A type this phone doesn't know, and one about nobody, keep their words.
        assertEquals(ServiceMessage("server.renamed", null), ChannelMessage.parse(wire(""","kind":"service","service":{"type":"server.renamed","userId":null}"""))!!.service)
        assertEquals(ServiceMessage(null, null), ChannelMessage.parse(wire(""","kind":"service","service":null"""))!!.service)
        assertTrue(ChannelMessage.parse(wire(""","kind":"service""""))!!.isService)
    }

    private object Backend : MessagingBackend {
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
        override suspend fun messages(channelId: String, beforeSeq: Long?, afterSeq: Long?, limit: Int): MessagePage = error("unused")
        override suspend fun send(channelId: String, id: String, text: String, mentions: List<String>, mutationId: String, attachments: List<MessagingFile>, mentionsChannel: Boolean, replyToId: String?): PostedMessage = error("unused")
        override suspend fun edit(channelId: String, messageId: String, text: String, mentions: List<String>, version: String?, mutationId: String): PostedMessage = error("unused")
        override suspend fun delete(channelId: String, messageId: String, version: String?): PostedMessage = error("unused")
        override suspend fun read(channelId: String, seq: Long): ReadState = error("unused")
        override suspend fun unread(channelId: String, seq: Long?): ReadState = error("unused")
    }

    @Test
    fun aServiceMessageMovesTheChannelOnAndIsNothingUnread() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
        var sounds = 0
        val source = MessagingSource(Backend, events, scope, { "u-me" }, humanSound = { sounds++ })
        source.put(JoinedChannel(Channel("c1", ChannelKind.Channel, "humans", lastSeq = 5), Membership(notify = NotifyLevel.All), ReadState(readSeq = 3, lastSeq = 5, unread = 2)))
        fun created(seq: Long, author: String, service: String?) = AgentEvent(
            null, MessagingSource.MESSAGE_CREATED,
            JsonObject(mapOf("message" to Json.parseToJsonElement(
                """{"id":"m$seq","channelId":"c1","seq":$seq,"authorUserId":"$author","text":"words","createdAt":${System.currentTimeMillis()}${service ?: ""}}""",
            ).jsonObject)),
        )

        events.emit(created(6, "u-ann", ""","kind":"service","service":{"type":"member.joined","userId":"u-ann"}"""))
        var joined = withTimeout(5_000) { source.list.first { it["c1"]?.channel?.lastSeq == 6L } }["c1"]!!
        assertEquals("someone else joining is nothing unread", 2, joined.read.unread)
        // The reader's own joining is about them, not by them: it doesn't read what came before.
        events.emit(created(7, "u-me", ""","kind":"service","service":{"type":"member.joined","userId":"u-me"}"""))
        joined = withTimeout(5_000) { source.list.first { it["c1"]?.channel?.lastSeq == 7L } }["c1"]!!
        assertEquals(2, joined.read.unread)
        assertEquals(3L, joined.read.readSeq)
        events.emit(created(8, "u-grace", null))
        joined = withTimeout(5_000) { source.list.first { it["c1"]?.channel?.lastSeq == 8L } }["c1"]!!
        assertEquals("a person's message after them still counts", 3, joined.read.unread)
        assertEquals("only the person's message is heard", 1, sounds)
        scope.cancel()
    }
}
