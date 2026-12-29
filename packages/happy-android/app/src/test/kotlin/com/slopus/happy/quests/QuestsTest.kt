package com.slopus.happy.quests

import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.FakeAgent
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private fun json(text: String): JsonObject = Json.parseToJsonElement(text).jsonObject

/** A server answering each route with its reply, else 404. */
private class QuestServer(private val replies: Map<String, String>) : Transport by FakeAgent() {
    val asked = ArrayList<String>()

    override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
        asked += "$method $path"
        val reply = replies["$method $path"]
        return TransportResponse(if (reply == null) 404 else 200, mapOf("content-type" to "application/json"), (reply ?: """{"error":"Not found","code":"not_found"}""").toByteArray())
    }
}

/** A Happy Cloud server's quests on the wire (happy-cluster docs/quests.md) and live. */
class QuestsTest {
    private val one = """{"id":"q1","name":"One","ownerUserId":"u1","version":1}"""

    @Test
    fun theQuestsFlagAloneTurnsThemOn() {
        assertTrue(questsOffered(json("""{"featureFlags":["quests"]}""")))
        assertFalse(questsOffered(json("""{"featureFlags":["projects"]}""")))
        assertFalse(questsOffered(null))
    }

    @Test
    fun theClientReadsAndRenamesOnTheQuestRoutes() = runBlocking {
        val server = QuestServer(mapOf("GET /v0/quests" to """{"quests":[$one]}""", "GET /v0/quests/q1" to """{"quest":$one}""", "PATCH /v0/quests/q1" to """{"quest":${one.replace("One", "Two")}}"""))
        val client = QuestsClient(AgentClient(server, "t"))
        val quest = Quest("q1", "One", ownerUserId = "u1", version = 1)
        assertEquals(listOf(quest), client.list())
        assertEquals(quest, client.quest("q1"))
        assertNull(client.quest("gone"))
        assertEquals("Two", client.rename("q1", "Two")?.name)
        assertEquals(listOf("GET /v0/quests", "GET /v0/quests/q1", "GET /v0/quests/gone", "PATCH /v0/quests/q1"), server.asked)
        assertEquals("/v0/quests/q1/avatar", Quest.path("q1"))
    }

    /** Read as the flag comes on and again on `quests.changed`; what an old build kept under `projects` is nothing to it. */
    @Test
    fun theListFollowsQuestsChanged() {
        val scope = CoroutineScope(Dispatchers.Unconfined)
        try {
            val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
            val config = MutableStateFlow<JsonObject?>(null)
            var served = listOf(Quest("q1", "One", ownerUserId = "u1"))
            var kept: JsonObject? = null
            val store = QuestsStore(
                read = { served }, readOne = { null }, renameOne = { _, _ -> null }, avatarOne = { _, _ -> null }, me = { "u1" },
                events = events, config = config, scope = scope,
                kept = { json("""{"projects":[{"id":"old","name":"Old"}],"order":["old"]}""") }, keep = { kept = it },
            )
            assertNull(store.quests.value)
            config.value = json("""{"featureFlags":["quests"]}""")
            assertEquals(listOf("q1"), store.ordered.value?.map { it.id })
            assertTrue(store.editable("q1"))
            served = listOf(Quest("q2", "Two")) + served
            events.tryEmit(AgentEvent("c1", "projects.changed", json("""{"projectId":"q2"}""")))
            assertEquals(1, store.quests.value?.size)
            events.tryEmit(AgentEvent("c2", "quests.changed", json("""{"questId":"q2"}""")))
            assertEquals(listOf("q2", "q1"), store.ordered.value?.map { it.id })
            store.move("q1", -1)
            assertEquals(listOf("q1", "q2"), store.ordered.value?.map { it.id })
            assertEquals(setOf("quests", "order"), kept?.keys)
            config.value = json("""{"featureFlags":[]}""")
            assertNull(store.quests.value)
        } finally {
            scope.cancel()
        }
    }
}
