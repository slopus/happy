package com.slopus.happy.shares

import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.viewers.ViewerKind
import com.slopus.happy.viewers.ViewerTarget
import com.slopus.happy.viewers.ViewersWire
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Sharing a Space or an automaton (`capabilities.shares`): the wire as the contract has it, what each
 * refusal means, and the store that follows what was shared, read again on `sidebar.updated`, and
 * opened here stops being new at once while the server is told once.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class SharesTest {
    private val space = "abcdefghijklmnopqrstuvwx"

    private fun json(text: String) = Json.parseToJsonElement(text).jsonObject

    private fun entry(item: String, at: Long, new: Boolean, extra: String = "") =
        """{"item":"$item","title":"T $at","byUserId":"u2","at":$at,"message":null,"new":$new$extra}"""

    @Test fun itemsParseOnlyAsTheContractNamesThem() {
        assertEquals(ShareItem.Space(space), ShareItem.parse("space:$space"))
        assertEquals("space:$space", ShareItem.Space(space).wire)
        assertEquals(ShareItem.Automaton("au1"), ShareItem.parse("automaton:au1"))
        assertNull(ShareItem.parse("space:not-a-space-id"))
        assertNull(ShareItem.parse("task:t1"))
        assertNull(ShareItem.parse("automaton:"))
        assertNull(ShareItem.parse(null))
    }

    @Test fun entriesParseWithTheirOptionalFields() {
        val automaton = SharedEntry.parse(Json.parseToJsonElement(entry("automaton:au1", 5, true, ""","agentId":"ag1","canShare":true""").replace("\"message\":null", "\"message\":\"look\"")))!!
        assertEquals(ShareItem.Automaton("au1"), automaton.item)
        assertEquals("ag1", automaton.agentId)
        assertTrue(automaton.canShare)
        assertTrue(automaton.new)
        assertEquals("look", automaton.message)
        // canShare missing is no Share; a null message is none.
        val plain = SharedEntry.parse(Json.parseToJsonElement(entry("space:$space", 3, false)))!!
        assertFalse(plain.canShare)
        assertNull(plain.message)
        assertNull(SharedEntry.parse(Json.parseToJsonElement("""{"item":"space:$space","title":"x","at":1,"new":true}""")))
        assertNull(SharedEntry.parse(Json.parseToJsonElement(entry("folder:f", 1, true))))
    }

    @Test fun aShareSaysWhoAndWhatAndEachRefusalWhy() = runTest {
        val body = SharesClient.body(ShareItem.Space(space), listOf("u2", "u3", "u2"), "  hi  ", "m1")
        assertEquals("space:$space", body["item"]!!.jsonPrimitive.content)
        assertEquals(listOf("u2", "u3"), body["userIds"]!!.jsonArray.map { it.jsonPrimitive.content })
        assertEquals("hi", body["message"]!!.jsonPrimitive.content)
        assertEquals("m1", body["mutationId"]!!.jsonPrimitive.content)
        assertNull(SharesClient.body(ShareItem.Space(space), listOf("u2"), " ", "m").get("message"))
        assertEquals(SharesClient.MAX_MESSAGE, SharesClient.body(ShareItem.Space(space), listOf("u2"), "x".repeat(900), "m")["message"]!!.jsonPrimitive.content.length)

        var asked: Pair<String, JsonElement?>? = null
        val ok = SharesClient { method, path, b -> asked = "$method $path" to b; json("""{"shared":[{"userId":"u2","sharedAt":9}],"granted":["u2"]}""") }
        assertEquals(ShareOutcome.Shared(listOf("u2"), listOf("u2")), ok.share(ShareItem.Automaton("au1"), listOf("u2"), null, "m"))
        assertEquals("POST /v0/shares", asked!!.first)
        for ((status, reason) in listOf(403 to ShareRefusal.Forbidden, 404 to ShareRefusal.NotVisible, 400 to ShareRefusal.BadUsers, 409 to ShareRefusal.TooMany, 500 to ShareRefusal.Failed)) {
            val refused = SharesClient { _, _, _ -> throw AgentApiException(status, null, null) }
            assertEquals(ShareOutcome.Refused(reason), refused.share(ShareItem.Space(space), listOf("u2"), null, "m"))
        }
        val offline = SharesClient { _, _, _ -> throw java.io.IOException("down") }
        assertEquals(ShareOutcome.Refused(ShareRefusal.Failed), offline.share(ShareItem.Space(space), listOf("u2"), null, "m"))
    }

    private val storesJob = Job()
    private val TestScope.stores get() = CoroutineScope(coroutineContext + storesJob)

    @Test fun theStoreReadsOnConnectAndSidebarUpdatesAndSeenIsAtOnceAndOnce() = runTest {
        var shares = listOf(entry("space:$space", 20, true), entry("automaton:au1", 30, false, ""","agentId":"ag1""""))
        val calls = ArrayList<String>()
        val client = SharesClient { method, path, body ->
            calls += "$method $path" + (body?.jsonObject?.get("item")?.jsonPrimitive?.content?.let { " $it" } ?: "")
            when (path) {
                "/v0/shares" -> json("""{"shares":[${shares.joinToString(",")}]}""")
                "/v0/automata" -> json("""{"automata":[{"id":"au1","name":"Digest","agentId":"ag1","archivedAt":null,"canShare":true},{"id":"au2","name":"Lost","agentId":null}]}""")
                else -> JsonObject(emptyMap())
            }
        }
        val events = MutableSharedFlow<AgentEvent>()
        val store = SharesStore(client, events, stores, newId = { "mut" })
        val following = stores.launch { store.follow() }
        advanceUntilIdle()
        assertEquals(listOf(30L, 20L), store.state.value.entries.map { it.at })
        assertEquals(setOf("ag1"), store.state.value.automata.keys)
        assertTrue(store.state.value.automatonOf("ag1")!!.canShare)

        store.seen(ShareItem.Space(space))
        // Shown seen before the server answers.
        assertFalse(store.state.value.entry(ShareItem.Space(space))!!.new)
        store.seen(ShareItem.Space(space))
        // Not new: nothing to tell.
        store.seen(ShareItem.Automaton("au1"))
        advanceUntilIdle()
        assertEquals(1, calls.count { it == "POST /v0/shares/seen space:$space" })
        assertEquals(0, calls.count { it.startsWith("POST /v0/shares/seen automaton") })

        // A read that still says new keeps it seen; shared again later, it is new again.
        events.emit(AgentEvent(null, SharesStore.SIDEBAR_UPDATED, JsonObject(emptyMap())))
        advanceUntilIdle()
        assertFalse(store.state.value.entry(ShareItem.Space(space))!!.new)
        shares = listOf(entry("space:$space", 50, true))
        store.refresh()
        advanceUntilIdle()
        assertTrue(store.state.value.entry(ShareItem.Space(space))!!.new)
        assertEquals(3, calls.count { it == "GET /v0/shares" })
        following.cancel()
        storesJob.cancel()
    }

    @Test fun anOlderServerWithoutTheRoutesIsLeftAlone() = runTest {
        var asked = 0
        val client = SharesClient { _, _, _ -> asked++; throw AgentApiException(404, null, null) }
        val store = SharesStore(client, MutableSharedFlow(), stores)
        val following = stores.launch { store.follow() }
        advanceUntilIdle()
        runCurrent()
        assertEquals(2, asked)
        assertTrue(store.state.value.entries.isEmpty())
        following.cancel()
        storesJob.cancel()
    }

    @Test fun viewersNameSpacesAndAutomata() {
        val answer = ViewersWire.answer(json(
            """{"targets":[{"target":{"type":"space","id":"$space"},"viewers":[{"userId":"u2","here":true,"lastSeenAt":1}]},{"target":{"type":"automaton","id":"au1"},"viewers":[]},{"target":{"type":"pipeline","id":"p"},"viewers":[]}]}""",
        ))
        assertEquals(setOf(ViewerTarget.space(space), ViewerTarget.automaton("au1")), answer.keys)
        val body = com.slopus.happy.agent.AgentClient.json.encodeToJsonElement(ViewerTarget.serializer(), ViewerTarget(ViewerKind.Automaton, "au1")).jsonObject
        assertEquals(JsonPrimitive("automaton"), body["type"])
    }

    /** A shared Space renamed is called so at once: `spaces.changed` has the shares read again. */
    @Test fun aSpaceThatChangedHasTheSharesReadAgain() = runTest {
        val calls = ArrayList<String>()
        val client = SharesClient { method, path, _ -> calls += "$method $path"; json(if (path == "/v0/shares") """{"shares":[]}""" else """{"automata":[]}""") }
        val events = MutableSharedFlow<AgentEvent>()
        val store = SharesStore(client, events, stores, newId = { "mut" })
        val following = stores.launch { store.follow() }
        advanceUntilIdle()
        val before = calls.count { it == "GET /v0/shares" }
        events.emit(AgentEvent("c1", SharesStore.SPACES_CHANGED, JsonObject(emptyMap())))
        advanceUntilIdle()
        assertEquals(before + 1, calls.count { it == "GET /v0/shares" })
        following.cancel()
    }
}
