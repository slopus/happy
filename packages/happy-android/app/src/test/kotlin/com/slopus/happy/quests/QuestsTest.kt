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

    private val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
    private val config = MutableStateFlow<JsonObject?>(null)
    private var served: List<Quest>? = listOf(Quest("q1", "One", ownerUserId = "u1"))
    private var kept: JsonObject? = null

    private fun withStore(was: JsonObject? = null, block: (QuestsStore) -> Unit) {
        val scope = CoroutineScope(Dispatchers.Unconfined)
        try {
            block(
                QuestsStore(
                    read = { served ?: error("offline") }, readOne = { null }, renameOne = { _, _ -> null }, avatarOne = { _, _ -> null }, me = { "u1" },
                    events = events, config = config, scope = scope, kept = { was }, keep = { kept = it },
                ),
            )
        } finally {
            scope.cancel()
        }
    }

    private val on = json("""{"featureFlags":["quests"]}""")
    private val off = json("""{"featureFlags":[]}""")

    /** Read as the flag comes on and again on `quests.changed`, in the server's order; what an old build kept under `projects` is nothing to it. */
    @Test
    fun theListFollowsQuestsChanged() = withStore(json("""{"projects":[{"id":"old","name":"Old"}],"order":["old"]}""")) { store ->
        assertNull(store.quests.value)
        assertNull(store.shown.value)
        config.value = on
        assertEquals(true, store.shown.value)
        assertEquals(listOf("q1"), store.quests.value?.map { it.id })
        assertTrue(store.editable("q1"))
        served = listOf(Quest("q2", "Two")) + served!!
        events.tryEmit(AgentEvent("c1", "projects.changed", json("""{"projectId":"q2"}""")))
        assertEquals(1, store.quests.value?.size)
        events.tryEmit(AgentEvent("c2", "quests.changed", json("""{"questId":"q2"}""")))
        assertEquals(listOf("q2", "q1"), store.quests.value?.map { it.id })
        assertEquals(setOf("quests"), kept?.keys)
        config.value = off
        assertNull(store.quests.value)
        assertEquals(false, store.shown.value)
        assertEquals(emptySet<String>(), kept?.keys)
    }

    /** A coming server's list: no owner said, and fields this build doesn't know. Each is read, beside today's shape, and kept as such. */
    @Test
    fun aQuestWithNoOwnerAndUnknownFieldsIsReadBesideTheRest() = runBlocking {
        val chat = """{"id":"q2","name":"Two","avatar":null,"ownerUserId":null,"creatorAgentId":null,"version":3,"taskId":"t2","agentId":"q2","private":true,"taskVersion":"v7"}"""
        val quests = QuestsClient(AgentClient(QuestServer(mapOf("GET /v0/quests" to """{"quests":[$chat,$one]}""")), "t")).list()
        assertEquals(listOf(Quest("q2", "Two", version = 3), Quest("q1", "One", ownerUserId = "u1", version = 1)), quests)
        assertNull(quests[0].ownerUserId)
        assertEquals(quests[0], Quest.of(quests[0].toJson()))
        served = quests
        withStore { store ->
            config.value = on
            assertFalse(store.editable("q2"))
            assertTrue(store.editable("q1"))
        }
    }

    /** `quests.changed` that names no quest reads the whole list again: what left it is gone, with no error. */
    @Test
    fun aChangeThatNamesNoQuestReadsTheListAgain() = withStore { store ->
        served = listOf(Quest("q2", "Two"), Quest("q1", "One"))
        config.value = on
        served = listOf(Quest("q3", "Three"), Quest("q1", "One"))
        events.tryEmit(AgentEvent("c1", "quests.changed", JsonObject(emptyMap())))
        assertEquals(listOf("q3", "q1"), store.quests.value?.map { it.id })
        assertFalse(store.failed.value)
        assertEquals(store.quests.value, Quest.list(kept?.get("quests")))
    }

    /** The order an older build let the person make is ignored, whatever it holds, and gone at the next read. */
    @Test
    fun anOrderKeptByAnOlderBuildIsIgnored() {
        for (order in listOf("[\"q1\",\"q2\"]", "7", "{\"q1\":1}")) {
            config.value = null
            served = listOf(Quest("q2", "Two"), Quest("q1", "One"))
            withStore(json("""{"quests":[{"id":"q2","name":"Two"},{"id":"q1","name":"One"}],"order":$order}""")) { store ->
                assertEquals(listOf("q2", "q1"), store.quests.value?.map { it.id })
                assertEquals(true, store.shown.value)
                config.value = on
                assertEquals(listOf("q2", "q1"), store.quests.value?.map { it.id })
                assertEquals(setOf("quests"), kept?.keys)
            }
        }
    }

    /** A read that fails says so, keeps what was read, and is over once a read answers. */
    @Test
    fun aFailedReadSaysSoUntilOneAnswers() = withStore { store ->
        served = null
        config.value = on
        assertEquals(true to true, store.shown.value to store.failed.value)
        assertNull(store.quests.value)
        served = emptyList()
        runBlocking { store.refresh() }
        assertFalse(store.failed.value)
        assertEquals(emptyList<Quest>(), store.quests.value)
        served = null
        runBlocking { store.refresh() }
        assertEquals(emptyList<Quest>(), store.quests.value)
        config.value = off
        assertFalse(store.failed.value)
    }
}
