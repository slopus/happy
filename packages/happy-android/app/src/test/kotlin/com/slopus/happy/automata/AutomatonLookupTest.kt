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

    private fun lookup(store: SharesStore, agentId: String = "root", served: Boolean? = true, catalog: AgentCatalog = this.catalog, kinds: Map<String, AgentKind> = emptyMap(), asked: Int? = 1) =
        AutomatonLookup.of(agentId, true, served, store.state.value, catalog, kinds, asked)

    private fun waits(lookup: AutomatonLookup, display: TranscriptDisplay = TranscriptDisplay.Full) = AutomatonChat.deciding(lookup, display)

    private fun stalled(lookup: AutomatonLookup, network: Boolean = true, failed: Boolean = false, patience: Boolean = false) =
        AutomatonChat.stalled(lookup, network, failed, patience)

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
        assertEquals(0, store.state.value.automataAnswered)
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

    @Test fun `with no answer coming, an unknown chat offers Retry and never becomes an ordinary one`() = runTest {
        val (store, scope) = store(kept = automata) { throw java.io.IOException("offline") }
        store.restore()
        scope.launch { store.follow() }
        testScheduler.advanceTimeBy(60_000)
        val unknown = lookup(store, "someone")
        assertEquals(AutomatonLookup.Unread, unknown)
        assertTrue(waits(unknown))
        assertFalse("the answer may still come", stalled(unknown))
        assertTrue(stalled(unknown, network = false))
        assertTrue(stalled(unknown, failed = true))
        assertTrue(stalled(unknown, patience = true))
        // Known, neither kind of chat says anything is wrong.
        assertFalse(stalled(AutomatonLookup.None, network = false, failed = true, patience = true))
        assertFalse(stalled(lookup(store), network = false, failed = true, patience = true))
        scope.cancel()
    }

    @Test fun `asked again, a failed read goes at once and settles the chat`() = runTest {
        var online = false
        val (store, scope) = store { if (online) automata else throw java.io.IOException("offline") }
        scope.launch { store.follow() }
        testScheduler.advanceTimeBy(60_000)
        assertEquals(AutomatonLookup.Unread, lookup(store))
        online = true
        val before = testScheduler.currentTime
        val asked = store.askAutomata()
        testScheduler.runCurrent()
        assertEquals(before, testScheduler.currentTime)
        assertTrue(lookup(store, asked = asked) is AutomatonLookup.Found)
        assertEquals(AutomatonLookup.None, lookup(store, "someone", asked = asked))
        scope.cancel()
    }

    @Test fun `a list read before the chat was opened can't make it ordinary`() = runTest {
        val (store, scope) = store { automata }
        scope.launch { store.follow() }
        advanceUntilIdle()
        assertEquals(AutomatonLookup.Unread, lookup(store, "newer", asked = null))
        assertEquals(AutomatonLookup.Unread, lookup(store, "newer", asked = store.state.value.automataAnswered + 1))
        val asked = store.askAutomata()
        advanceUntilIdle()
        assertEquals(AutomatonLookup.None, lookup(store, "newer", asked = asked))
        scope.cancel()
    }

    @Test fun `a share, an inbox entry or a search result that names an automaton is enough, offline too`() {
        val offline = SharesStore.State()
        fun found(kinds: Map<String, AgentKind>, agentId: String) = AutomatonLookup.of(agentId, true, null, offline, AgentCatalog(), kinds)
        val shares = AgentKinds.ofShares(listOf(com.slopus.happy.shares.SharedEntry(item = com.slopus.happy.shares.ShareItem.Automaton("au1"), title = "Captain", byUserId = "u1", at = 1, agentId = "root")))
        assertEquals("Captain", (found(shares, "root") as AutomatonLookup.Found).automaton.name)
        val search = AgentKinds.ofSearch(listOf(
            com.slopus.happy.search.SearchHit.Automaton(key = "k1", rank = 1, automatonId = "au2", name = "Watcher", agentId = "root2"),
            com.slopus.happy.search.SearchHit.Task(key = "k2", rank = 2, taskId = "t9", agentId = "work", title = "Fix it"),
        ))
        assertEquals("au2", (found(search, "root2") as AutomatonLookup.Found).automaton.id)
        assertEquals(AutomatonLookup.None, found(search, "work"))
        assertEquals(AutomatonLookup.Unread, found(search, "root"))
        fun entry(agentId: String, owner: String) = com.slopus.happy.inbox.InboxEntry.parse(json(
            """{"id":"i-$agentId","kind":"mention","actor":{"kind":"user","id":"u2"},"conversation":{"kind":"agent","agentId":"$agentId",$owner},"messageId":"m1","createdAt":1}""",
        ))!!
        val inbox = AgentKinds.ofInbox(listOf(entry("root3", """"automatonId":"au3""""), entry("work2", """"taskId":"t2"""")))
        // A mention in an automaton's subtask names the automaton too: its record tells which it is, and until then it waits.
        fun mentioned(root: Boolean?) = AutomatonLookup.of("root3", true, null, offline, AgentCatalog(), inbox, null, root)
        assertEquals(AutomatonLookup.Unread, mentioned(null))
        assertEquals("au3", (mentioned(true) as AutomatonLookup.Found).automaton.id)
        assertEquals(AutomatonLookup.None, mentioned(false))
        assertEquals(AutomatonLookup.None, found(inbox, "work2"))
    }

    @Test fun `kinds are kept, and an automaton is never taken for an ordinary chat again`() = runTest {
        var saved: JsonObject? = null
        val scope = CoroutineScope(StandardTestDispatcher(testScheduler) + SupervisorJob())
        val kinds = AgentKinds(keep = { saved = it })
        scope.launch { kinds.follow() }
        kinds.note(mapOf("root" to AgentKind.Automaton("au1", "Captain"), "work" to AgentKind.Ordinary))
        kinds.note(mapOf("root" to AgentKind.Ordinary))
        // The inbox says less than either: what is known stays.
        kinds.note(mapOf("root" to AgentKind.Within("au1"), "work" to AgentKind.Within("au1"), "maybe" to AgentKind.Within("au1")))
        advanceUntilIdle()
        val again = AgentKinds(kept = { saved })
        scope.launch { again.follow() }
        advanceUntilIdle()
        assertEquals(mapOf("root" to AgentKind.Automaton("au1", "Captain"), "work" to AgentKind.Ordinary, "maybe" to AgentKind.Within("au1")), again.state.value)
        // An ordinary chat opened before opens at once, offline and before health.
        val opened = AutomatonLookup.of("work", true, null, SharesStore.State(), AgentCatalog(), again.state.value)
        assertEquals(AutomatonLookup.None, opened)
        assertFalse(waits(opened))
        // Said to be an automaton's later, it becomes one.
        again.note(mapOf("work" to AgentKind.Automaton("au3", "Late")))
        assertEquals(AgentKind.Automaton("au3", "Late"), again.state.value["work"])
        scope.cancel()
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
