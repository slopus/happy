package com.slopus.happy.agent

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The person's reads of agent conversations (happy-cluster docs/sidebar-folders-mentions-presence.md §3.3): their mentions, and where one opens. */
class ConversationReadsTest {
    /** Two tasks (t1 unread), a bot; [reads] the person's conversation reads. */
    private fun catalog(reads: List<JsonObject> = emptyList()): AgentCatalog {
        val bootstrap = Wire.bootstrap(
            bots = listOf(Wire.bot("b1", "Scout", Wire.agent("ab1", unread = true))),
            tasks = listOf(Wire.task("t1", "One", Wire.agent("a1")), Wire.task("t2", "Two", Wire.agent("a2"))),
            memberships = listOf(
                Wire.membership("t1", "1").with("unread", buildJsonObject { put("reason", "mention"); put("since", 5L) }),
                Wire.membership("t2", "2"),
            ),
        ).with("conversationReads", JsonArray(reads))
        return AgentCatalog().withBootstrap(AgentClient.json.decodeFromJsonElement(WireDesktopBootstrap.serializer(), bootstrap))
    }

    private fun read(agentId: String, taskId: String?, mentions: Int) = buildJsonObject {
        put("agentId", agentId); put("taskId", taskId); put("userId", Wire.USER); put("mentions", mentions)
    }

    @Test
    fun aMentionWaitingOpensWhereItIsASubtasksAmongThem() {
        fun read(agentId: String, taskId: String?, mentions: Int, first: String?) = buildJsonObject {
            put("agentId", agentId); put("taskId", taskId); put("userId", Wire.USER); put("mentions", mentions); put("firstMentionId", first)
        }
        val base = catalog(reads = listOf(read("a1", "t1", 0, null), read("as1", "t1", 1, "sm1"), read("as2", "t1", 1, "sm2"), read("ab1", null, 1, "bm1")))
        // The task's membership names the subtask's conversation and message: its row opens there.
        val task = base.copy(memberships = base.memberships + ("t1" to base.memberships.getValue("t1").with("unread", buildJsonObject { put("agentId", "as1"); put("messageId", "sm1"); put("since", 5L) })))
        assertEquals(HappyLink.Message(HappyLink.MessagePlace.Agent("as1"), "sm1"), task.waitingMention("a1"))
        assertEquals(HappyLink.Message(HappyLink.MessagePlace.Agent("ab1"), "bm1"), task.waitingMention("ab1"))
        // A subtask opened by itself goes to its own oldest, not the task's.
        assertEquals(HappyLink.Message(HappyLink.MessagePlace.Agent("as2"), "sm2"), task.waitingMention("as2"))
        assertNull(task.waitingMention("a2"))
    }

    @Test
    fun readsComeWithTheBootstrapAndTheirEvent() {
        var catalog = catalog(reads = listOf(read("a1", "t1", 2)))
        assertEquals(2, catalog.reads()["a1"]?.mentions)
        catalog = catalog.apply(AgentEvent("c", "conversation.read.updated", buildJsonObject { put("agentId", "a1"); put("read", read("a1", "t1", 0)) })).catalog
        assertEquals(0, catalog.reads()["a1"]?.mentions)
    }

    @Test
    fun aPageOfReadsAskedBeforeAnEventKeepsTheEvents() {
        var catalog = catalog()
        val asOf = catalog.conversationReads
        catalog = catalog.withReads(listOf(read("a1", "t1", 3)))
        catalog = catalog.withReads(listOf(read("a1", "t1", 1), read("a2", "t2", 1)), asOf)
        assertEquals(3 to 1, catalog.reads()["a1"]?.mentions to catalog.reads()["a2"]?.mentions)
    }

    @Test
    fun aTaskRowCountsTheMentionsOfAllItsConversations() {
        val catalog = catalog(reads = listOf(read("a1", "t1", 1), read("as1", "t1", 2), read("ab1", null, 4)))
        val rows = AgentFeed.derive(catalog, reads = catalog.reads()).conversations.associateBy { it.agentId }
        assertEquals(3, rows.getValue("a1").mentions)
        assertEquals(0, rows.getValue("a2").mentions)
        assertEquals(4, rows.getValue("ab1").mentions)
    }
}
