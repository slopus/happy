package com.slopus.happy.inbox

import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.conversation.Reactor
import com.slopus.happy.ui.components.HomeCardPlace
import com.slopus.happy.ui.inbox.InboxListItem
import com.slopus.happy.ui.inbox.InboxWords
import com.slopus.happy.ui.inbox.inboxListItems
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The inbox (happy-cluster's §12): its entries as the wire has them, the store that reads them on
 * every reconnect and update, takes a new one live, and marks read at once while the asks go in
 * order; and the page's New and Earlier.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class InboxTest {
    private fun entry(id: String, at: Long, read: Boolean = false, kind: String = "mention", conversation: String = """{"kind":"channel","channelId":"c1"}""") =
        """{"id":"$id","kind":"$kind","actor":{"kind":"user","id":"u2"},"conversation":$conversation,"messageId":"m$id","emoji":null,"folderId":null,"excerpt":"hi $id","createdAt":$at,"readAt":${if (read) at else "null"}}"""

    private fun page(unread: Int, next: String?, vararg entries: String) =
        Json.parseToJsonElement("""{"entries":[${entries.joinToString(",")}],"unread":$unread,"nextBefore":${next?.let { "\"$it\"" } ?: "null"},"cursor":"9"}""").jsonObject

    private val storesJob = Job()
    /** The store's own work, on the test's clock and cancelled at its end: [advanceUntilIdle] runs it, as it doesn't a background scope's. */
    private val TestScope.stores get() = CoroutineScope(coroutineContext + storesJob)

    @Test fun parsesEveryKindAndLeavesOutWhatItDoesntKnow() {
        val mention = InboxEntry.parse(Json.parseToJsonElement(entry("a", 5, conversation = """{"kind":"agent","agentId":"ag","taskId":"t","botId":null,"automatonId":null}""")))!!
        assertEquals(InboxEntry.Kind.Mention, mention.kind)
        assertEquals(Reactor(false, "u2"), mention.actor)
        assertEquals(InboxPlace.Agent("ag", "t", null, null), mention.place)
        assertEquals("ma", mention.messageId)
        assertFalse(mention.read)
        val shared = InboxEntry.parse(Json.parseToJsonElement(
            """{"id":"f","kind":"folder_shared","actor":{"kind":"agent","id":"ag"},"conversation":null,"messageId":null,"emoji":null,"folderId":"fo","excerpt":null,"createdAt":7,"readAt":8}""",
        ))!!
        assertEquals(InboxEntry.Kind.FolderShared, shared.kind)
        assertEquals(Reactor(true, "ag"), shared.actor)
        assertNull(shared.place)
        assertEquals("fo", shared.folderId)
        assertTrue(shared.read)
        assertNull(InboxEntry.parse(Json.parseToJsonElement(entry("x", 1, kind = "poke"))))
        assertNull(InboxEntry.parse(Json.parseToJsonElement(entry("x", 1, conversation = """{"kind":"space","id":"s"}"""))))
    }

    @Test fun readsOnFollowingAndTakesANewEntryLive() = runTest {
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
        val asked = ArrayList<String>()
        val store = InboxStore({ method, path, _ -> asked += "$method $path"; page(1, "b", entry("b", 2), entry("a", 1, read = true)) }, events, stores)
        store.bootstrap(4)
        assertEquals(4, store.state.value.unread)
        val following = launch { store.follow() }
        advanceUntilIdle()
        assertEquals(listOf("GET /v0/inbox?limit=50"), asked)
        assertTrue(store.state.value.loaded)
        assertEquals(listOf("b", "a"), store.state.value.entries.map { it.id })
        assertEquals(1, store.state.value.unread)
        assertTrue(store.state.value.hasMore)
        // A bootstrap after the first read says nothing new.
        store.bootstrap(9)
        assertEquals(1, store.state.value.unread)
        events.emit(AgentEvent("10", InboxStore.CREATED, Json.parseToJsonElement("""{"entry":${entry("c", 3)},"agentId":null}""").jsonObject))
        advanceUntilIdle()
        assertEquals(listOf("c", "b", "a"), store.state.value.entries.map { it.id })
        assertEquals(2, store.state.value.unread)
        // Heard twice, counted once.
        events.emit(AgentEvent("11", InboxStore.CREATED, Json.parseToJsonElement("""{"entry":${entry("c", 3)}}""").jsonObject))
        advanceUntilIdle()
        assertEquals(2, store.state.value.unread)
        assertEquals(1, asked.size)
        following.cancel()
        storesJob.cancel()
    }

    @Test fun anEntryCreatedWhileARereadIsOutStays() = runTest {
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
        var gate: CompletableDeferred<Unit>? = null
        val store = InboxStore({ _, _, _ -> gate?.await(); page(1, null, entry("a", 1)) }, events, stores)
        val following = launch { store.follow() }
        advanceUntilIdle()
        gate = CompletableDeferred()
        events.emit(AgentEvent("10", InboxStore.UPDATED, Json.parseToJsonElement("""{"unread":1}""").jsonObject))
        advanceUntilIdle()
        // The reread is out when c is heard; its answer, read before c was written, doesn't drop it.
        events.emit(AgentEvent("11", InboxStore.CREATED, Json.parseToJsonElement("""{"entry":${entry("c", 3)}}""").jsonObject))
        advanceUntilIdle()
        gate!!.complete(Unit)
        advanceUntilIdle()
        assertEquals(listOf("c", "a"), store.state.value.entries.map { it.id })
        assertEquals(2, store.state.value.unread)
        following.cancel()
        storesJob.cancel()
    }

    @Test fun markingReadShowsAtOnceAndRetriesUnderOneMutation() = runTest {
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
        val bodies = ArrayList<JsonElement?>()
        var failures = 2
        val store = InboxStore({ method, _, body ->
            if (method == "POST") {
                bodies += body
                if (failures-- > 0) throw IllegalStateException("offline")
                Json.parseToJsonElement("""{"unread":1}""").jsonObject
            } else {
                page(2, null, entry("b", 2), entry("a", 1))
            }
        }, events, stores, newId = { "mut" }, retryAfter = 10)
        val following = launch { store.follow() }
        advanceUntilIdle()
        store.markRead(listOf("b"))
        // Read here before the server says so, and out of the count.
        assertTrue(store.state.value.entries.first { it.id == "b" }.read)
        assertEquals(1, store.state.value.unread)
        advanceUntilIdle()
        assertEquals(3, bodies.size)
        assertEquals(setOf("""{"entryIds":["b"],"mutationId":"mut"}"""), bodies.map { it.toString() }.toSet())
        assertTrue(store.state.value.entries.first { it.id == "b" }.read)
        assertFalse(store.state.value.entries.first { it.id == "a" }.read)
        assertEquals(1, store.state.value.unread)
        following.cancel()
        storesJob.cancel()
    }

    @Test fun aReadAllThatFailsIsNotRetriedAndShowsWhatTheServerHolds() = runTest {
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
        val asked = ArrayList<String>()
        val store = InboxStore({ method, path, body ->
            asked += "$method $path ${body ?: ""}".trim()
            if (method == "POST") throw IllegalStateException("offline")
            page(2, null, entry("b", 2), entry("a", 1))
        }, events, stores, newId = { "mut" })
        val following = launch { store.follow() }
        advanceUntilIdle()
        store.markAllRead()
        assertEquals(0, store.state.value.unread)
        assertTrue(store.state.value.entries.all { it.read })
        advanceUntilIdle()
        assertEquals(1, asked.count { it.startsWith("POST /v0/inbox/read") })
        assertTrue(asked.contains("""POST /v0/inbox/read {"all":true,"mutationId":"mut"}"""))
        // Read again: both unread, as the server holds them.
        assertEquals(2, store.state.value.unread)
        assertTrue(store.state.value.entries.none { it.read })
        following.cancel()
        storesJob.cancel()
    }

    @Test fun aFirstReadThatFailsSaysSoAndIsTriedAgain() = runTest {
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
        var gets = 0
        val store = InboxStore({ _, _, _ -> if (++gets < 3) throw IllegalStateException("offline"); page(0, null) }, events, stores, retryAfter = 10)
        val following = launch { store.follow() }
        runCurrent()
        assertFalse(store.state.value.loaded)
        assertTrue(store.state.value.failed)
        // Tried again after 10, then 20.
        advanceTimeBy(11)
        assertEquals(2, gets)
        advanceTimeBy(21)
        assertEquals(3, gets)
        assertTrue(store.state.value.loaded && !store.state.value.failed)
        following.cancel()
        storesJob.cancel()
    }

    @Test fun aPlaceLostGoesAtOnceAndAFailedReadAfterIsTriedAgain() = runTest {
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
        var offline = false
        var gets = 0
        val c2 = """{"kind":"channel","channelId":"c2"}"""
        val store = InboxStore({ _, _, _ ->
            gets++
            if (offline) throw IllegalStateException("offline")
            if (gets == 1) page(2, null, entry("b", 2, conversation = c2), entry("a", 1)) else page(1, null, entry("b", 2, conversation = c2))
        }, events, stores, retryAfter = 10, me = { "u1" })
        val following = launch { store.follow() }
        runCurrent()
        assertEquals(listOf("b", "a"), store.state.value.entries.map { it.id })
        offline = true
        // Someone else leaving takes nothing away.
        events.emit(AgentEvent("10", "messaging.member.updated", Json.parseToJsonElement("""{"channelId":"c1","userId":"u9","member":null}""").jsonObject))
        runCurrent()
        assertEquals(listOf("b", "a"), store.state.value.entries.map { it.id })
        // The reader removed from c1: its entry (and its private excerpt) goes before any read answers.
        events.emit(AgentEvent("11", "messaging.member.updated", Json.parseToJsonElement("""{"channelId":"c1","userId":"u1","member":null}""").jsonObject))
        runCurrent()
        assertEquals(listOf("b"), store.state.value.entries.map { it.id })
        assertEquals(1, store.state.value.unread)
        // The read that follows fails, and is tried again on its own until one is taken.
        val failed = gets
        advanceTimeBy(100)
        assertTrue("tried again: $gets", gets > failed + 1)
        offline = false
        advanceTimeBy(500)
        runCurrent()
        assertEquals(listOf("b"), store.state.value.entries.map { it.id })
        val settled = gets
        advanceTimeBy(10_000)
        assertEquals("no more reads once one is taken", settled, gets)
        // A task left, a folder hidden: their entries go too.
        events.emit(AgentEvent("12", InboxStore.CREATED, Json.parseToJsonElement("""{"entry":${entry("t", 3, conversation = """{"kind":"agent","agentId":"ag","taskId":"t1","botId":null,"automatonId":null}""")}}""").jsonObject))
        runCurrent()
        offline = true
        events.emit(AgentEvent("13", "task.left", Json.parseToJsonElement("""{"membership":{"taskId":"t1"}}""").jsonObject))
        runCurrent()
        assertEquals(listOf("b"), store.state.value.entries.map { it.id })
        following.cancel()
        storesJob.cancel()
    }

    @Test fun olderPagesJoinBelow() = runTest {
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
        val asked = ArrayList<String>()
        val store = InboxStore({ _, path, _ ->
            asked += path
            if ("before=" in path) page(1, null, entry("a", 1, read = true)) else page(1, "b", entry("b", 2))
        }, events, stores)
        val following = launch { store.follow() }
        advanceUntilIdle()
        store.loadMore()
        advanceUntilIdle()
        assertEquals(listOf("/v0/inbox?limit=50", "/v0/inbox?before=b&limit=50"), asked)
        assertEquals(listOf("b", "a"), store.state.value.entries.map { it.id })
        assertFalse(store.state.value.hasMore)
        following.cancel()
        storesJob.cancel()
    }

    private val words = InboxWords("New", "Earlier", "Loading…", "Failed", "Empty", "Show older", title = { "Someone mentioned you" }, excerpt = { it.excerpt }, time = { "now" })

    @Test fun thePageListsTheUnreadUnderNewAndTheRestUnderEarlier() {
        val entries = listOf("c" to false, "b" to true, "a" to false).map { (id, read) -> InboxEntry.parse(Json.parseToJsonElement(entry(id, 1, read)))!! }
        val items = inboxListItems(InboxStore.State(loaded = true, entries = entries, unread = 2), words)
        assertEquals(listOf("heading:New", "c", "a", "heading:Earlier", "b"), items.map { it.key })
        assertEquals(HomeCardPlace(first = true, last = false), (items[1] as InboxListItem.Entry).place)
        assertEquals(HomeCardPlace(first = false, last = true), (items[2] as InboxListItem.Entry).place)
        assertTrue((items[3] as InboxListItem.Heading).afterCard)
        assertEquals("Loading…", (inboxListItems(InboxStore.State(), words).single() as InboxListItem.Note).text)
        assertEquals("Failed", (inboxListItems(InboxStore.State(failed = true), words).single() as InboxListItem.Note).text)
        assertEquals("Empty", (inboxListItems(InboxStore.State(loaded = true), words).single() as InboxListItem.Note).text)
    }

    @Test fun aReadsCountFromBeforeAnEntryHeardSinceIsLetGo() = runTest {
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
        val answer = CompletableDeferred<Unit>()
        var gets = 0
        val store = InboxStore({ method, _, _ ->
            if (method == "POST") {
                answer.await()
                Json.parseToJsonElement("""{"unread":0}""").jsonObject
            } else {
                gets++
                if (gets == 1) page(1, null, entry("a", 1)) else page(1, null, entry("c", 3), entry("a", 1, read = true))
            }
        }, events, stores)
        val following = launch { store.follow() }
        advanceUntilIdle()
        store.markRead(listOf("a"))
        advanceUntilIdle()
        // c is made after the server took the read, before its answer came: its {unread: 0} is older than c.
        events.emit(AgentEvent("10", InboxStore.CREATED, Json.parseToJsonElement("""{"entry":${entry("c", 3)}}""").jsonObject))
        advanceUntilIdle()
        assertEquals(1, store.state.value.unread)
        answer.complete(Unit)
        advanceUntilIdle()
        assertEquals(1, store.state.value.unread)
        assertEquals(listOf("c"), store.state.value.entries.filter { !it.read }.map { it.id })
        // And read again to be sure.
        assertEquals(2, gets)
        following.cancel()
        storesJob.cancel()
    }

    @Test fun losingSightOfAPlaceReadsTheInboxAgain() = runTest {
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
        var gets = 0
        val store = InboxStore({ _, _, _ -> gets++; if (gets == 1) page(1, null, entry("a", 1)) else page(0, null) }, events, stores)
        val following = launch { store.follow() }
        advanceUntilIdle()
        assertEquals(1, store.state.value.entries.size)
        events.emit(AgentEvent("10", "task.left", Json.parseToJsonElement("""{"membership":{"taskId":"t"}}""").jsonObject))
        advanceUntilIdle()
        assertEquals(2, gets)
        assertTrue(store.state.value.entries.isEmpty())
        assertEquals(0, store.state.value.unread)
        assertTrue(InboxStore.sightChanged("folder.hidden") && InboxStore.sightChanged("policies.updated") && !InboxStore.sightChanged("messaging.message.created"))
        following.cancel()
        storesJob.cancel()
    }

    @Test fun aReadSentBeforeSightWasLostNeverBringsBackWhatWasLost() = runTest {
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
        var gate: CompletableDeferred<Unit>? = null
        var revoked = false
        val store = InboxStore({ _, path, _ ->
            // Answered as the server held it when asked: before the reader lost c1, its entry is there.
            val before = !revoked
            gate?.await()
            when {
                !before -> page(0, null)
                "before=" in path -> page(1, null, entry("old", 0))
                else -> page(2, "x", entry("b", 2), entry("a", 1))
            }
        }, events, stores, me = { "u1" })
        val following = launch { store.follow() }
        advanceUntilIdle()
        assertEquals(listOf("b", "a"), store.state.value.entries.map { it.id })
        // A reread and an older page are out when the reader is removed from c1.
        gate = CompletableDeferred()
        events.emit(AgentEvent("10", InboxStore.UPDATED, Json.parseToJsonElement("""{"unread":2}""").jsonObject))
        store.loadMore()
        advanceUntilIdle()
        revoked = true
        events.emit(AgentEvent("11", "messaging.member.updated", Json.parseToJsonElement("""{"channelId":"c1","userId":"u1","member":null}""").jsonObject))
        advanceUntilIdle()
        assertTrue(store.state.value.entries.isEmpty())
        // The stale answers land while the read the loss asked for is still out.
        val late = gate!!
        val next = CompletableDeferred<Unit>()
        gate = next
        late.complete(Unit)
        advanceUntilIdle()
        assertTrue("nothing of c1 comes back: ${store.state.value.entries.map { it.id }}", store.state.value.entries.isEmpty())
        next.complete(Unit)
        advanceUntilIdle()
        assertTrue(store.state.value.entries.isEmpty())
        assertEquals(0, store.state.value.unread)
        assertFalse("the late page isn't a failure", store.state.value.moreFailed)
        following.cancel()
        storesJob.cancel()
    }

    @Test fun losingAnEntryBeingReadLeavesTheCountWhereItShows() = runTest {
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
        val answer = CompletableDeferred<Unit>()
        var revoked = false
        val store = InboxStore({ method, _, _ ->
            when {
                method == "POST" -> { answer.await(); Json.parseToJsonElement("""{"unread":0}""").jsonObject }
                revoked -> CompletableDeferred<JsonObject>().await()
                else -> page(1, null, entry("a", 1))
            }
        }, events, stores, me = { "u1" })
        val following = launch { store.follow() }
        advanceUntilIdle()
        store.markRead(listOf("a"))
        runCurrent()
        assertEquals(0, store.state.value.unread)
        // Its reread never answers here: what shows is the store's own reckoning.
        revoked = true
        events.emit(AgentEvent("11", "messaging.member.updated", Json.parseToJsonElement("""{"channelId":"c1","userId":"u1","member":null}""").jsonObject))
        runCurrent()
        assertTrue(store.state.value.entries.isEmpty())
        assertEquals(0, store.state.value.unread)
        answer.complete(Unit)
        following.cancel()
        storesJob.cancel()
    }

    @Test fun anOlderPageThatFailsWaitsToBeAskedAgain() = runTest {
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
        var failing = true
        val store = InboxStore({ _, path, _ ->
            if ("before=" in path) {
                if (failing) throw IllegalStateException("offline")
                page(1, null, entry("a", 1, read = true))
            } else page(1, "b", entry("b", 2))
        }, events, stores)
        val following = launch { store.follow() }
        advanceUntilIdle()
        store.loadMore()
        advanceUntilIdle()
        assertTrue(store.state.value.moreFailed && store.state.value.hasMore && !store.state.value.loadingMore)
        assertEquals("more", inboxListItems(store.state.value, words).last().key)
        failing = false
        store.loadMore()
        advanceUntilIdle()
        assertFalse(store.state.value.moreFailed)
        assertEquals(listOf("b", "a"), store.state.value.entries.map { it.id })
        following.cancel()
        storesJob.cancel()
    }
}
