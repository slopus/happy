package com.slopus.happy.automata

import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentCatalog
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.WireDesktopBootstrap
import com.slopus.happy.conversation.TranscriptDisplay
import com.slopus.happy.shares.SharesClient
import com.slopus.happy.shares.SharesStore
import com.slopus.happy.ui.automata.AutomatonChat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Which chat a conversation gets, reduced or whole, from its agent alone: warm, cold, offline, and with nothing heard. */
@OptIn(ExperimentalCoroutinesApi::class)
class AutomatonLookupTest {
    private fun json(text: String): JsonObject = Json.parseToJsonElement(text).jsonObject

    private val automata = json(
        """{"automata":[{"id":"au1","name":"Captain","agentId":"root","version":"v3","replyPending":{"since":42},"archivedAt":null}]}""",
    )

    private fun agent(id: String, parent: String? = null, subtasks: String = "") =
        """{"id":"$id","version":"01","parentAgentId":${parent?.let { "\"$it\"" }},"subtasks":[$subtasks]}"""

    /** A task of the person's, with a subtask under it. */
    private val catalog = AgentCatalog().withBootstrap(
        WireDesktopBootstrap(tasks = listOf(json("""{"id":"t1","version":"01","agent":${agent("task", subtasks = agent("sub", parent = "task"))}}"""))),
    )

    private fun TestScope.store(kept: JsonObject? = null, saved: (JsonObject) -> Unit = {}, answer: suspend () -> JsonObject): Pair<SharesStore, CoroutineScope> {
        val scope = CoroutineScope(StandardTestDispatcher(testScheduler) + SupervisorJob())
        val client = SharesClient { _, path, _ -> if (path == "/v0/automata") answer() else json("""{"shares":[]}""") }
        return SharesStore(client, MutableSharedFlow<AgentEvent>(), scope, kept = { kept }, keep = { saved(it) }) to scope
    }

    private fun lookup(store: SharesStore, agentId: String = "root", served: Boolean? = true, catalog: AgentCatalog = this.catalog) =
        AutomatonLookup.of(agentId, true, served, store.state.value, catalog)

    private fun waits(lookup: AutomatonLookup, display: TranscriptDisplay = TranscriptDisplay.Full, network: Boolean = true, failed: Boolean = false, patience: Boolean = false) =
        AutomatonChat.deciding(lookup, display, network, failed, patience)

    @Test fun `opened cold, an automaton's chat waits for the list and is then the reduced one`() = runTest {
        val answer = CompletableDeferred<JsonObject>()
        var saved: JsonObject? = null
        val (store, scope) = store(saved = { saved = it }) { answer.await() }
        store.restore()
        // Before health, and while the list is read: not known, so the whole agent never shows.
        assertEquals(AutomatonLookup.Unread, lookup(store, served = null))
        scope.launch { store.follow() }
        advanceUntilIdle()
        assertEquals(AutomatonLookup.Unread, lookup(store))
        assertTrue(waits(lookup(store)))
        answer.complete(automata)
        advanceUntilIdle()
        val found = lookup(store) as AutomatonLookup.Found
        assertEquals("au1", found.automaton.id)
        assertEquals(42L, found.automaton.replyPendingSince)
        assertEquals("v3", found.automaton.version)
        // Its transcript is still built whole for a moment: it waits for that too.
        assertTrue(waits(found, TranscriptDisplay.Full))
        assertFalse(waits(found, TranscriptDisplay.AutomatonReplies))
        // The rest of the conversations nothing names are ordinary once the list is read.
        assertEquals(AutomatonLookup.None, lookup(store, "someone"))
        assertEquals(automata, saved)
        scope.cancel()
    }

    @Test fun `kept from last time, an automaton is known before the server answers`() = runTest {
        val (store, scope) = store(kept = automata) { throw java.io.IOException("offline") }
        store.restore()
        assertTrue(lookup(store, served = null) is AutomatonLookup.Found)
        assertEquals(listOf("au1"), store.state.value.listed!!.map { it.id })
        assertFalse(store.state.value.automataRead)
        // One the kept list lacks may be newer than it.
        assertEquals(AutomatonLookup.Unread, lookup(store, "someone", served = null))
        scope.cancel()
    }

    @Test fun `an ordinary agent's chat never waits`() = runTest {
        val (store, scope) = store { CompletableDeferred<JsonObject>().await() }
        assertEquals(AutomatonLookup.None, lookup(store, "task", served = null))
        assertEquals(AutomatonLookup.None, lookup(store, "sub", served = null))
        // A paired computer has no automata, nor does a server without shares.
        assertEquals(AutomatonLookup.None, AutomatonLookup.of("root", false, null, store.state.value, AgentCatalog()))
        assertEquals(AutomatonLookup.None, lookup(store, served = false))
        assertFalse(waits(AutomatonLookup.None))
        scope.cancel()
    }

    @Test fun `a server that refuses the list has no automata, whatever was kept`() = runTest {
        var saved: JsonObject? = null
        val (store, scope) = store(kept = automata, saved = { saved = it }) { throw AgentApiException(404, null, null) }
        store.restore()
        scope.launch { store.follow() }
        advanceUntilIdle()
        assertEquals(AutomatonLookup.None, lookup(store))
        assertNull(store.state.value.listed)
        assertEquals(JsonObject(emptyMap()), saved)
        scope.cancel()
    }

    @Test fun `with no answer coming, an unknown chat is an ordinary one rather than a spinner`() {
        assertFalse(waits(AutomatonLookup.Unread, network = false))
        assertFalse(waits(AutomatonLookup.Unread, failed = true))
        assertFalse(waits(AutomatonLookup.Unread, patience = true))
        assertTrue(waits(AutomatonLookup.Unread))
    }

    @Test fun `a canvas change doesn't read the list again`() = runTest {
        var reads = 0
        val scope = CoroutineScope(StandardTestDispatcher(testScheduler) + SupervisorJob())
        val events = MutableSharedFlow<AgentEvent>()
        val store = SharesStore(SharesClient { _, path, _ -> if (path == "/v0/automata") automata.also { reads++ } else json("{}") }, events, scope)
        scope.launch { store.follow() }
        advanceUntilIdle()
        events.emit(AgentEvent(null, "automaton.canvas", json("""{"automatonId":"au1"}""")))
        advanceUntilIdle()
        assertEquals(1, reads)
        events.emit(AgentEvent(null, "automaton.updated", json("""{"automatonId":"au1","changes":{}}""")))
        advanceUntilIdle()
        assertEquals(2, reads)
        scope.cancel()
    }
}
