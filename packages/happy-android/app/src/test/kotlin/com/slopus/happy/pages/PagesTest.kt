package com.slopus.happy.pages

import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.artifacts.ArtifactSummary
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.launch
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
 * The pages (happy-cluster's §2): the tree's arithmetic as desktop's store does it, the lines home
 * shows, and the store, which reads on a revision other than its own, shows a change at once,
 * sends changes in order, and never lets an answer undo a read sent after it.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class PagesTest {
    private fun n(id: String, parent: String? = null) = PageNode(id, parent)
    private val tree = listOf(n("a"), n("a1", "a"), n("a2", "a"), n("a1x", "a1"), n("b"))

    @Test fun parsesTheWire() {
        val read = PageTree.parse(Json.parseToJsonElement("""{"pages":{"revision":7,"nodes":[{"artifactId":"a","parentId":null,"addedBy":"u","addedAt":5},{"artifactId":"b","parentId":"a","addedBy":null,"addedAt":6},{"parentId":null}]},"cursor":1}"""))
        assertEquals(PageTree(7, listOf(PageNode("a", null, "u", 5), PageNode("b", "a", null, 6))), read)
        assertNull(PageTree.parse(Json.parseToJsonElement("""{"pages":{"nodes":[]}}""")))
    }

    @Test fun removingAPageMovesItsPagesUpIntoItsPlace() {
        assertEquals(listOf(n("a"), n("a1x", "a"), n("a2", "a"), n("b")), Pages.without(tree, "a1"))
    }

    @Test fun aPutAddsOrMovesWithItsPagesAndRefusesWhatTheTreeCantHold() {
        assertEquals(listOf(n("c"), n("a"), n("a1", "a"), n("a1x", "a1"), n("a2", "a"), n("b")), Pages.apply(tree, PageChange.Put("c", null, null), 0).map { n(it.artifactId, it.parentId) })
        // a1 moves under b with a1x.
        assertEquals(listOf(n("a"), n("a2", "a"), n("b"), n("a1", "b"), n("a1x", "a1")), Pages.apply(tree, PageChange.Put("a1", "b", null), 0).map { n(it.artifactId, it.parentId) })
        // Under itself or its own page, or after a page not there: nothing.
        assertEquals(tree, Pages.apply(tree, PageChange.Put("a", "a1x", null), 0))
        assertEquals(tree, Pages.apply(tree, PageChange.Put("c", "a", "b"), 0))
        assertEquals(2, Pages.depthOf(tree, "a1x"))
        assertTrue(Pages.roomUnder(tree, "a1x"))
    }

    @Test fun linesIndentFoldAndJoinTheirArtifacts() {
        val artifact = ArtifactSummary("a", "document", "Handbook", 1, null, createdAt = 0, updatedAt = 0)
        val lines = Pages.lines(tree, mapOf("a" to artifact), folded = setOf("a1"))
        assertEquals(listOf("a" to 0, "a1" to 1, "a2" to 1, "b" to 0), lines.map { it.artifactId to it.depth })
        assertEquals(PageLine("a", null, "Handbook", "document", 0, hasPages = true, folded = false), lines[0])
        assertTrue(lines[1].hasPages && lines[1].folded)
        assertFalse(lines[2].hasPages)
        assertEquals("", lines[3].title)
    }

    private fun pages(revision: Long, vararg ids: String) = Json.parseToJsonElement(
        """{"pages":{"revision":$revision,"nodes":[${ids.joinToString(",") { """{"artifactId":"$it","parentId":null,"addedBy":null,"addedAt":1}""" }}]}}""",
    ).jsonObject

    private val storesJob = kotlinx.coroutines.Job()
    /** The stores' own work, on the test's clock and cancelled at its end: [advanceUntilIdle] runs it, as it doesn't a background scope's. */
    private val kotlinx.coroutines.test.TestScope.stores get() = kotlinx.coroutines.CoroutineScope(coroutineContext + storesJob)

    @Test fun readsOnAnyOtherRevisionAndLeavesADeletedArtifactsPageOut() = runTest {
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
        val asked = ArrayList<String>()
        var revision = 5L
        val store = PageStore({ method, path, _ -> asked += "$method $path"; pages(revision, "a", "b") }, events, stores)
        val following = launch { store.follow() }
        advanceUntilIdle()
        assertEquals(listOf("a", "b"), store.state.value.nodes.map { it.artifactId })
        // Its own revision: nothing read. An older one committed late: read, as is a newer.
        events.emit(AgentEvent(null, PageStore.UPDATED, Json.parseToJsonElement("""{"revision":5}""").jsonObject))
        advanceUntilIdle()
        assertEquals(1, asked.size)
        revision = 4
        events.emit(AgentEvent(null, PageStore.UPDATED, Json.parseToJsonElement("""{"revision":4}""").jsonObject))
        advanceUntilIdle()
        assertEquals(2, asked.size)
        events.emit(AgentEvent(null, PageStore.DELETED, Json.parseToJsonElement("""{"artifactId":"a"}""").jsonObject))
        advanceUntilIdle()
        assertEquals(listOf("b"), store.state.value.nodes.map { it.artifactId })
        following.cancel()
        storesJob.cancel()
    }

    @Test fun aChangeShowsAtOnceIsSentInOrderAndARefusalIsSaid() = runTest {
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
        val sent = ArrayList<String>()
        val gate = CompletableDeferred<Unit>()
        var placed = false
        val call: suspend (String, String, JsonElement?) -> JsonObject = { method, path, body ->
            sent += "$method $path ${body ?: ""}"
            when {
                method == "GET" -> if (placed) pages(2, "c", "a") else pages(1, "a")
                method == "POST" -> { gate.await(); placed = true; pages(2, "c", "a") }
                else -> throw AgentApiException(404, "not_found", "Not found.")
            }
        }
        var id = 0
        val store = PageStore(call, events, stores, newId = { "m${++id}" }, retryAfter = 1)
        val following = launch { store.follow() }
        advanceUntilIdle()
        store.put("c", null, null)
        store.remove("zz")
        advanceUntilIdle()
        // Shown before the server answers; the removal waits behind the put.
        assertEquals(listOf("c", "a"), store.state.value.nodes.map { it.artifactId })
        assertEquals(listOf("GET /v0/pages ", """POST /v0/pages {"artifactId":"c","parentId":null,"afterId":null,"mutationId":"m1"}"""), sent)
        gate.complete(Unit)
        advanceUntilIdle()
        assertEquals("""DELETE /v0/pages/zz {"mutationId":"m2"}""", sent[2])
        assertEquals(PageStore.Failure.Gone, store.state.value.failure)
        assertEquals(listOf("c", "a"), store.state.value.nodes.map { it.artifactId })
        store.dismiss()
        assertNull(store.state.value.failure)
        following.cancel()
        storesJob.cancel()
    }

    @Test fun aReadSentWhileAChangeIsOutNeverUndoesIt() = runTest {
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
        val posted = CompletableDeferred<Unit>()
        val slowRead = CompletableDeferred<Unit>()
        var reads = 0
        var placed = false
        val call: suspend (String, String, JsonElement?) -> JsonObject = { method, _, _ ->
            when {
                method == "POST" -> { posted.await(); placed = true; pages(2, "c", "a") }
                // The second read starts after the change is sent and answers after it, with the tree before it.
                ++reads == 2 -> { slowRead.await(); pages(1, "a") }
                else -> if (placed) pages(2, "c", "a") else pages(1, "a")
            }
        }
        val store = PageStore(call, events, stores)
        val following = launch { store.follow() }
        advanceUntilIdle()
        store.put("c", null, null)
        runCurrent()
        events.emit(AgentEvent(null, PageStore.UPDATED, Json.parseToJsonElement("""{"revision":7}""").jsonObject))
        runCurrent()
        posted.complete(Unit)
        advanceUntilIdle()
        slowRead.complete(Unit)
        advanceUntilIdle()
        assertEquals(listOf("c", "a"), store.state.value.nodes.map { it.artifactId })
        assertEquals("read again after the change", 3, reads)
        following.cancel()
        storesJob.cancel()
    }

    @Test fun anAnswerNeverUndoesAReadSentAfterIt() = runTest {
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
        val answer = CompletableDeferred<Unit>()
        var reads = 0
        val call: suspend (String, String, JsonElement?) -> JsonObject = { method, _, _ ->
            if (method == "GET") { if (++reads == 1) pages(1, "a") else pages(20, "c", "d", "a") } else { answer.await(); pages(10, "c", "a") }
        }
        val store = PageStore(call, events, stores)
        val following = launch { store.follow() }
        advanceUntilIdle()
        store.put("c", null, null)
        advanceUntilIdle()
        // A read sent while the change is out, which already holds what another member added.
        events.emit(AgentEvent(null, PageStore.UPDATED, Json.parseToJsonElement("""{"revision":99}""").jsonObject))
        advanceUntilIdle()
        answer.complete(Unit)
        advanceUntilIdle()
        assertEquals(listOf("c", "d", "a"), store.state.value.nodes.map { it.artifactId })
        following.cancel()
        storesJob.cancel()
    }
}
