package com.slopus.happy.messaging

import com.slopus.happy.agent.AgentEvent
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The @happy agents' wire (happy-cluster docs/channel-agents.md): an agent's
 * message, a reply, embeds, a summons and who is at work, each read as the
 * server sends it, and every one of them absent on an older server.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ChannelAgentsTest {
    private fun json(text: String) = Json.parseToJsonElement(text).jsonObject
    private fun message(extra: String) = ChannelMessage.parse(
        json("""{"id":"m2","channelId":"c1","seq":2,"authorUserId":"u-ann","text":"Here you go","createdAt":5$extra}"""),
    )!!

    @Test
    fun anOlderServersMessageIsAPersonsWithNothingNew() {
        val plain = message("")
        assertNull(plain.agent)
        assertFalse(plain.isAgent)
        assertNull(plain.replyToId)
        assertTrue(plain.embeds.isEmpty())
        assertFalse(plain.summonsHappy)
        assertTrue(plain.writtenBy("u-ann"))
        val user = message(""","kind":"user","agent":null,"replyToId":null,"embeds":[],"summonsHappy":false""")
        assertEquals(plain, user)
    }

    @Test
    fun anAgentsMessageIsItsOwnersAgentsNeverTheirs() {
        val reply = message(""","kind":"agent","agent":{"agentId":"a-1","ownerUserId":"u-ann"},"replyToId":"m1","summonsHappy":true""")
        assertEquals(MessageAgent("a-1", "u-ann"), reply.agent)
        assertEquals("m1", reply.replyToId)
        assertFalse("only a person's words summon", reply.summonsHappy)
        assertFalse("the owner didn't write it", reply.writtenBy("u-ann"))
        // An agent object the server left out still makes it an agent's, for the author.
        assertEquals(MessageAgent(null, "u-ann"), message(""","kind":"agent"""").agent)
        assertTrue(message(""","kind":"user","summonsHappy":true""").summonsHappy)
    }

    @Test
    fun embedsAreReadEachAsItsKindAndAnUnknownOneIsLeftOut() {
        val posted = message(
            ""","kind":"agent","agent":{"agentId":"a-1","ownerUserId":"u-ann"},"embeds":[
                {"type":"artifact","artifactId":"art-1","version":3,"title":"Q3 report","artifactKind":"markdown"},
                {"type":"artifact","artifactId":"art-2","version":null,"title":"Latest"},
                {"type":"space","spaceId":"sp-1","title":"Team board"},
                {"type":"genui","document":{"genuiRender":1,"root":"r","elements":{}},"media":[{"index":0,"digest":"sha256:ab","width":800,"height":600},{"digest":"sha256:no-index"}]},
                {"type":"poll","question":"?"},
                {"type":"artifact","title":"no id"},
                {"type":"genui"}
            ]""",
        )
        assertEquals(
            listOf(
                MessageEmbed.Artifact("art-1", 3, "Q3 report", "markdown"),
                MessageEmbed.Artifact("art-2", null, "Latest", null),
                MessageEmbed.Space("sp-1", "Team board"),
                MessageEmbed.GenUi(json("""{"genuiRender":1,"root":"r","elements":{}}"""), listOf(EmbedMedia(0, "sha256:ab", 800, 600))),
            ),
            posted.embeds,
        )
    }

    @Test
    fun aSnapshotSaysWhoIsAtWorkAndAnOlderOneSaysNothing() {
        val channel = Channel.parse(json(
            """{"id":"c1","kind":"channel","name":"general","agentsWorking":[{"agentId":"a-1","ownerUserId":"u-ann","since":1700000000000,"replyToId":"m1"},{"agentId":"a-2"}]}""",
        ))!!
        assertEquals(listOf(AgentWorking("a-1", "u-ann", 1_700_000_000_000, "m1")), channel.agentsWorking)
        assertNull(Channel.parse(json("""{"id":"c1","kind":"channel","name":"general"}"""))!!.agentsWorking)
    }

    @Test
    fun theSummonsIsAStandaloneAtHappy() {
        val summons = HappyAgent.SUMMONS
        for (text in listOf("@happy", "hey @happy can you", "@Happy!", "(@HAPPY)", "please @happy, look")) assertTrue(text, summons.containsMatchIn(text))
        for (text in listOf("me@happy.com", "@@happy", "@happyfeet", "@happy_bot", "x.@happy", "happy")) assertFalse(text, summons.containsMatchIn(text))
    }

    private object Backend : MessagingBackend {
        var snapshot: JoinedChannelsSnapshot? = null
        var own: String? = null
        override suspend fun channels(): JoinedChannelsSnapshot? = snapshot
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
        override suspend fun ownAgent(channelId: String): String? = own
    }

    private fun working(agent: String, owner: String, on: Boolean) = AgentEvent(
        null, MessagingSource.AGENT_WORKING,
        json("""{"channelId":"c1","agentId":"$agent","ownerUserId":"$owner","working":$on,"replyToId":"m1","at":42}"""),
    )

    @Test
    fun whoIsAtWorkFollowsItsEventsAndEverySnapshotSettlesIt() = runTest {
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
        val source = MessagingSource(Backend, events, backgroundScope, { "u-me" })
        val general = JoinedChannel(Channel("c1", ChannelKind.Channel, "general", lastSeq = 1), Membership(), ReadState(1, 1))
        source.put(general)
        events.emit(working("a-ann", "u-ann", true))
        events.emit(working("a-me", "u-me", true))
        runCurrent()
        assertEquals(listOf(AgentWorking("a-ann", "u-ann", 42, "m1"), AgentWorking("a-me", "u-me", 42, "m1")), source.working.value["c1"])
        assertEquals("the reader's own is known from its work", "a-me", source.ownAgents.value["c1"])
        events.emit(working("a-ann", "u-ann", false))
        runCurrent()
        assertEquals(listOf("a-me"), source.working.value["c1"]?.map { it.agentId })
        // A lost `working: false`: the next snapshot that says settles it; one that doesn't say leaves it.
        source.put(general)
        runCurrent()
        assertEquals(listOf("a-me"), source.working.value["c1"]?.map { it.agentId })
        source.put(general.copy(channel = general.channel.copy(agentsWorking = emptyList())))
        runCurrent()
        assertNull(source.working.value["c1"])
        Backend.snapshot = JoinedChannelsSnapshot(listOf(general.copy(channel = general.channel.copy(agentsWorking = listOf(AgentWorking("a-bo", "u-bo"))))), null)
        source.refresh()
        runCurrent()
        assertEquals(listOf("a-bo"), source.working.value["c1"]?.map { it.agentId })
        Backend.snapshot = null
    }

    @Test
    fun theReadersOwnAgentsReplyIsUnreadForThemAndTellsThem() = runTest {
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
        var sounds = 0
        val source = MessagingSource(Backend, events, backgroundScope, { "u-me" }, humanSound = { sounds++ })
        source.put(JoinedChannel(Channel("c1", ChannelKind.Channel, "general", lastSeq = 1), Membership(notify = NotifyLevel.Mentions), ReadState(1, 1)))
        events.emit(AgentEvent(null, MessagingSource.MESSAGE_CREATED, JsonObject(mapOf("message" to json(
            """{"id":"m2","channelId":"c1","seq":2,"authorUserId":"u-me","text":"Done","createdAt":${System.currentTimeMillis()},"kind":"agent","agent":{"agentId":"a-me","ownerUserId":"u-me"}}""",
        )))))
        runCurrent()
        val joined = source.list.value["c1"]!!
        assertEquals("their agent's answer is something to read", 1, joined.read.unread)
        assertEquals(1L, joined.read.readSeq)
        assertEquals("and is heard, as its push is shown", 1, sounds)
        assertEquals("a-me", source.ownAgents.value["c1"])
    }

    @Test
    fun theReadersOwnAgentIsAskedForAndRemembered() = runTest {
        val source = MessagingSource(Backend, MutableSharedFlow(), backgroundScope, { "u-me" })
        Backend.own = null
        assertNull(source.readOwnAgent("c1"))
        Backend.own = "a-me"
        assertEquals("a-me", source.readOwnAgent("c1"))
        assertEquals("a-me", source.ownAgents.value["c1"])
        Backend.own = null
    }
}
