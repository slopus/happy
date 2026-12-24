package com.slopus.happy.messaging

import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class MessagingSourceTest {
    private val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
    private val initial = JoinedChannel(
        Channel("c", ChannelKind.Channel, "general", lastSeq = 10, version = "v1", defaultNotify = NotifyLevel.None),
        Membership(ChannelRole.Admin, notify = NotifyLevel.None, notifyInherited = true), ReadState(10, 10),
    )
    private var snapshot = initial
    private var reads = 0
    private val changes = mutableListOf<String>()
    private val backend = ClusterMessaging(AgentClient(object : Transport {
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            val answer = when ("$method $path") {
                "GET /v0/messaging/channels" -> {
                    reads++
                    MessagingSource.toJson(MessagingList(channels = listOf(snapshot))).toString()
                }
                "POST /v0/messaging/channels/c/read" -> """{"read":{"readSeq":10,"lastSeq":10,"updatedAt":5}}"""
                "PATCH /v0/messaging/channels/c" -> {
                    assertEquals("v1", headers["If-Match"])
                    assertEquals(json("""{"defaultNotify":"all","mutationId":"save"}"""), json(body!!.decodeToString()))
                    """{"channel":{"id":"c","name":"general","lastSeq":10,"defaultNotify":"all","version":"v2"}}"""
                }
                "PATCH /v0/messaging/channels/c/membership" -> {
                    val change = body!!.decodeToString()
                    changes += change
                    """{"membership":{"notify":"all","notifyInherited":${"default" in change}}}"""
                }
                else -> error("Unexpected $method $path")
            }
            return TransportResponse(200, body = answer.toByteArray())
        }
        override suspend fun close() {}
    }, "token"))

    private fun json(text: String) = Json.parseToJsonElement(text).jsonObject
    private suspend fun incoming(seq: Int) = events.emit(AgentEvent(null, MessagingSource.MESSAGE_CREATED, json(
        """{"message":{"channelId":"c","id":"m$seq","seq":$seq,"createdAt":100,"authorUserId":"other","text":"hey","mentions":["me"]}}""",
    )))

    @Test fun lateReadsSendEchoAndStaleSnapshotsKeepTheNewerBadgeEvenWhenMuted() = runTest {
        val source = MessagingSource(backend, events, backgroundScope, { "me" })
        source.put(initial)
        incoming(11)
        runCurrent()
        fun checkBadge() {
            val joined = source.list.value["c"]!!
            assertEquals(11L, joined.channel.lastSeq)
            assertEquals(11L, joined.read.lastSeq)
            assertEquals(1, joined.read.unread)
            assertEquals(1, joined.read.mentions)
        }
        checkBadge()
        events.emit(AgentEvent(null, MessagingSource.READ_UPDATED, json("""{"channelId":"c","read":{"readSeq":10,"lastSeq":10,"updatedAt":4}}""")))
        runCurrent()
        assertEquals(1, reads)
        checkBadge()
        source.markRead("c", 10)
        runCurrent()
        assertEquals(2, reads)
        checkBadge()
        source.put(initial)
        source.sent(ChannelMessage("m10", "c", 10, "me", "sent"))
        incoming(11)
        runCurrent()
        checkBadge()
        snapshot = initial.copy(channel = initial.channel.copy(lastSeq = 11), read = ReadState(11, 11, updatedAt = 6))
        source.refresh()
        runCurrent()
        assertFalse(source.list.value["c"]!!.read.isUnread)
    }

    @Test fun skippedMessagesAreCountedFromTheNextSnapshot() = runTest {
        val source = MessagingSource(backend, events, backgroundScope, { "me" })
        source.put(initial)
        snapshot = initial.copy(channel = initial.channel.copy(lastSeq = 12, lastMessageAt = 100), read = ReadState(10, 12, unread = 2, mentions = 1))
        incoming(12)
        runCurrent()
        assertEquals(1, reads)
        val joined = source.list.value["c"]!!
        assertEquals(snapshot, joined.copy(lastMessage = null))
        // The snapshot was silent on the last line; the one the event brought still stands.
        assertEquals("m12", joined.lastMessage?.id)
    }

    @Test fun defaultsAndOverridesRoundTripAndOnlyFollowersChangeLive() = runTest {
        val source = MessagingSource(backend, events, backgroundScope, { "me" })
        source.put(initial)
        fun joined() = source.list.value["c"]!!
        source.update(initial.channel, ChannelChange(defaultNotify = NotifyLevel.All), "save")
        assertEquals(NotifyLevel.All, joined().membership.notify)
        assertEquals(joined(), MessagingSource.fromJson(MessagingSource.toJson(source.list.value))!!["c"])
        source.setNotify("c", NotifyLevel.All)
        assertFalse(joined().membership.notifyInherited)
        suspend fun change(level: String) {
            events.emit(AgentEvent(null, MessagingSource.CHANNEL_UPDATED, json("""{"channel":{"id":"c","name":"general","lastSeq":10,"defaultNotify":"$level"}}""")))
            runCurrent()
        }
        change("none")
        assertEquals(NotifyLevel.All, joined().membership.notify)
        change("all")
        source.setNotify("c", null)
        assertEquals(listOf("""{"notify":"all"}""", """{"notify":"default"}"""), changes)
        assertTrue(joined().membership.notifyInherited)
        change("mentions")
        assertEquals(NotifyLevel.Mentions, joined().membership.notify)
        assertTrue(joined().membership.isAdmin)
        snapshot = joined().copy(membership = Membership(notify = NotifyLevel.None))
        events.emit(AgentEvent(null, MessagingSource.MEMBER_UPDATED, json("""{"channelId":"c","userId":"me","member":{"userId":"me"},"membership":{"notify":"none","notifyInherited":false}}""")))
        runCurrent()
        assertEquals(1, reads)
        assertEquals(snapshot, joined())
    }

    @Test fun hidingKeepsTheChannelHiddenUntilItsNextMessage() = runTest {
        val source = MessagingSource(backend, events, backgroundScope, { "me" })
        source.put(initial)
        fun joined() = source.list.value["c"]!!
        source.setHidden("c", true)
        assertEquals(listOf("""{"hidden":true}"""), changes)
        assertTrue(joined().membership.hidden)
        assertEquals(joined(), MessagingSource.fromJson(MessagingSource.toJson(source.list.value))!!["c"])
        incoming(11)
        runCurrent()
        assertFalse(joined().membership.hidden)
    }

    @Test fun aHiddenMembershipParses() {
        assertTrue(Membership.parse(json("""{"notify":"all","hidden":true}"""), ChannelKind.Dm)!!.hidden)
        assertFalse(Membership.parse(json("""{"notify":"all"}"""), ChannelKind.Dm)!!.hidden)
    }

    @Test fun whatAnAgentSentAsTheReaderIsNeitherUnreadNorReadsWhatCameBefore() = runTest {
        val source = MessagingSource(backend, events, backgroundScope, { "me" })
        source.put(initial)
        incoming(11)
        runCurrent()
        suspend fun mine(seq: Int, via: String) {
            events.emit(AgentEvent(null, MessagingSource.MESSAGE_CREATED, json(
                """{"message":{"channelId":"c","id":"m$seq","seq":$seq,"createdAt":100,"authorUserId":"me","text":"hey"$via}}""",
            )))
            runCurrent()
        }
        val before = reads
        mine(12, ""","viaAgent":{"agentId":"a1"}""")
        val joined = source.list.value["c"]!!
        assertEquals("the line before it is still unread, and it adds nothing", 1, joined.read.unread)
        assertEquals(10L, joined.read.readSeq)
        assertEquals("m12", joined.lastMessage?.id)
        assertEquals("nothing to read again", before, reads)
        assertTrue(joined.read.isUnread)
    }
}
