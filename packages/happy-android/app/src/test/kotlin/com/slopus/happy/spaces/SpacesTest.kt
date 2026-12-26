package com.slopus.happy.spaces

import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.browser.BrowserProblem
import com.slopus.happy.ui.browser.SpaceRecoveryBudget
import com.slopus.happy.ui.browser.retrySpaceDocument
import com.slopus.happy.ui.browser.recoverSpaceDocument
import java.io.IOException
import kotlinx.coroutines.launch
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.yield
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.FakeAgent
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.HappyUrls
import com.slopus.happy.chat.markdown.parseMarkdownSpans
import com.slopus.happy.connection.AgentIdentity
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.conversation.Block
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.ConversationRowBuilder
import com.slopus.happy.conversation.Message
import com.slopus.happy.references.HappyReferences
import com.slopus.happy.references.References
import com.slopus.happy.search.SearchHit
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.*
import org.junit.Test

class SpacesTest {
    private val id = "lunchballot0000000000001"
    private val revision = "01a26d16-6c6a-722b-81fe-05c3d09723f3"
    private val space = """{"id":"$id","title":"Lunch ballot","type":"html","ownerUserId":"u1","version":"$revision","publishedVersion":1,"draftVersion":2}"""
    private fun json(text: String) = Json.parseToJsonElement(text).jsonObject

    @Test fun capabilityAndChangesAreExplicit() {
        fun offered(capabilities: String) = AgentIdentity.bootstrap(json("""{"ready":true,"version":{"protocol":27},"capabilities":$capabilities}"""), null, "Test").spaces
        assertFalse(offered("{}"))
        assertFalse(offered("""{"spaces":false,"plugins":true}"""))
        assertTrue(offered("""{"spaces":true}"""))
        fun changed(type: String) = SpacesClient.changes(AgentEvent(null, type, json("{}")))
        assertTrue(changed("spaces.changed"))
        assertTrue(changed(AgentEvent.HELLO))
        for (type in listOf("policies.changed", "roles.changed", "role.updated", "members.changed", "member.removed", "team.changed")) {
            assertTrue(type, changed(type))
        }
        assertFalse(changed("artifacts.changed"))
    }

    @Test fun transientRechecksRetainTheExactDocumentAndConfirmedLossDropsIt() {
        val live = Space(id, "html", "Lunch ballot", "owner", revision, 1, 2)
        val page = SpacePage(live, true, 2, live.title, setOf("index.html"))
        val state = SpaceReadState(page)
        assertSame(state, state.failed(true, IOException("offline")))
        assertSame(state, state.failed(true, AgentApiException(503, null, null)))
        for (code in listOf(401, 403, 404, 410)) {
            val refusal = AgentApiException(code, null, null)
            val ended = state.failed(true, refusal)
            assertNull(ended.page)
            assertEquals(code in setOf(404, 410), ended.previewEnded)
            assertTrue(state.failed(false, refusal).unavailable)
            assertFalse(BrowserProblem.Http(code).retrySpaceDocument())
        }
        assertTrue(BrowserProblem.Http(502).retrySpaceDocument())
        assertTrue(BrowserProblem.TimedOut.retrySpaceDocument())
        assertFalse(BrowserProblem.Insecure.retrySpaceDocument())
    }

    @Test fun readsHaveABoundedBackoffAndCancellationInvalidatesTheRetry() = runBlocking {
        val pauses = mutableListOf<Long>()
        var tries = 0
        val result = runCatching {
            retrySpaceRead<Unit>({ pauses += it }) { tries++; throw IOException("offline") }
        }
        assertTrue(result.exceptionOrNull() is IOException)
        assertEquals(listOf(500L, 1500L, 4000L), pauses)
        assertEquals(4, tries)
        val answer = retrySpaceRead({}) { if (++tries == 5) throw AgentApiException(502, null, null) else "recovered" }
        assertEquals("recovered", answer)
        val canceled = launch {
            retrySpaceRead<Unit>({ awaitCancellation() }) { tries++; throw IOException() }
        }
        yield()
        canceled.cancel()
        canceled.join()
        assertEquals(7, tries)
        val refused = runCatching { retrySpaceRead<Unit>({ fail() }) { throw AgentApiException(403, null, null) } }
        assertTrue(refused.exceptionOrNull() is AgentApiException)
    }

    @Test fun visibleReadsOutlastTheShortRetryBudgetAndStopWhenCancelled() = runBlocking {
        var failures = 0
        val pauses = mutableListOf<Long>()
        val result = visibleSpaceRead({ failures++ }, { pauses += it }) {
            if (failures < 8) throw AgentApiException(503, null, null)
            "loaded"
        }
        assertEquals("loaded", result)
        assertEquals(listOf(500L, 1500L, 4000L, 8000L, 16000L, 30000L, 30000L, 30000L), pauses)
        val stopped = launch {
            visibleSpaceRead<Unit>({ failures++ }, { awaitCancellation() }) { throw IOException() }
        }
        yield()
        stopped.cancel()
        stopped.join()
        assertEquals(9, failures)
        val denied = runCatching { visibleSpaceRead<Unit>({ fail() }) { throw AgentApiException(403, null, null) } }
        assertTrue(denied.exceptionOrNull() is AgentApiException)
        val root = "http://space.invalid/index.html"
        assertTrue(BrowserProblem.Http(404).recoverSpaceDocument("http://space.invalid/missing", root))
        assertFalse(BrowserProblem.Http(404).recoverSpaceDocument(root, root))
        assertTrue(BrowserProblem.Http(503).recoverSpaceDocument(root, root))
    }

    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    @Test fun aBriefEntrySuccessCannotKeepRetryingAMissingSecondaryPage() = runTest {
        val budget = SpaceRecoveryBudget()
        for (wait in listOf(500L, 1_500L)) {
            assertEquals(wait, budget.nextDelay(secondary = true))
            budget.retried(secondary = true)
            // index.html finishes, then immediately leaves for the same missing page.
            val entry = launch { budget.loaded() }
            advanceTimeBy(50)
            entry.cancelAndJoin()
        }
        assertNull(budget.nextDelay(secondary = true))
        for (wait in listOf(500L, 1_500L, 4_000L, 8_000L, 16_000L, 30_000L, 30_000L)) {
            assertEquals(wait, budget.nextDelay(secondary = false))
            budget.retried(secondary = false)
        }
        val stable = launch { budget.loaded() }
        advanceTimeBy(9_999)
        assertEquals(500L, budget.nextDelay(secondary = false))
        assertNull(budget.nextDelay(secondary = true))
        advanceTimeBy(1)
        stable.join()
        assertEquals(500L, budget.nextDelay(secondary = true))
    }

    @Test fun catalogRefreshRewalksTheLoadedDepthAndRetainsOnlyFreshCursors() = runBlocking {
        val first = Space(id, "html", "Lunch ballot", "owner", revision, 1, 2)
        val second = first.copy(id = id.dropLast(1) + "2")
        val calls = mutableListOf<String?>()
        val list = spacePages(2) { cursor ->
            calls += cursor
            if (cursor == null) SpacesPage(listOf(first), "new") else SpacesPage(listOf(first, second), "next")
        }
        assertEquals(listOf(null, "new"), calls)
        assertEquals(listOf(first, second), list.spaces)
        assertEquals("next", list.nextPageCursor)
        assertNull(spacePages(8) { SpacesPage(listOf(first), "repeat") }.nextPageCursor)
    }

    @Test fun linksKeepTheirLabelsAndRouteOnlyValidIdsAndKnownModes() {
        val live = "happy://spaces/$id"
        val draft = "$live?preview=true"
        for (url in listOf(live, draft)) {
            val link = HappyLink.Space(id, url == draft)
            assertEquals(link, HappyUrls.parse(url)?.link)
            assertEquals(url, HappyUrls.format(link))
            val markdown = "[Lunch ballot]($url)"
            assertEquals(markdown, HappyReferences.markdown(markdown, References()))
            assertEquals(url, parseMarkdownSpans(markdown, false).single().url)
            assertEquals(url, parseMarkdownSpans("Go to $url.", false).first { it.url != null }.url)
        }
        for (url in listOf("$live/", "$live?version=1", "$live?preview=false", "$draft&other=1", "$live#x", live.dropLast(1), live.uppercase(), "$live%2F..")) {
            assertTrue(HappyUrls.owns(url))
            assertNull(HappyUrls.parse(url))
        }
    }

    @Test fun aCardRequiresAnActualCompletedCallAndAValidResult() {
        fun tool(name: String, result: String = """{"space":$space}""", status: String = "completed"): Block.ToolCall =
            Block.parse(json("""{"type":"tool_call","id":"t1","name":"$name","status":"$status","arguments":{"space":$space},"result":$result}""")) as Block.ToolCall
        val changed = tool("save_space_draft")
        val row = ConversationRowBuilder().rows(Message("m", "agent", 0, listOf(changed)), "a", null, false).single() as ConversationRow.Tool
        assertTrue(row.tool.isResult)
        assertEquals(SpaceResult(id, "Lunch ballot", true, 2), row.tool.space)
        assertEquals(SpaceResult(id, "Lunch ballot", false, 1), SpaceResult.of(tool("read_space")))
        assertEquals(true, SpaceResult.of(tool("join_space", """{"spaceId":"$id","joined":true}"""))?.joined)
        assertNull(SpaceResult.of(tool("leave_space", """{"spaceId":"$id","joined":true}""")))
        assertNull(SpaceResult.of(tool("create_space", status = "failed")))
        assertNull(SpaceResult.of(tool("create_space", "{}")))
        assertNull(SpaceResult.of(tool("other")))
        assertNull(SpaceResult.of(tool("create_space", """{"space":${space.replace(id, "invalid")}}""")))
    }

    @Test fun searchHitsKeepTheSpaceOnItsServer() {
        val hit = """{"type":"space","key":"space:$id","spaceType":"html","spaceId":"$id","title":"Lunch ballot","publishedVersion":1,"joined":true}"""
        assertEquals(id, (SearchHit.parse(json(hit)) as SearchHit.Space).spaceId)
        assertNull(SearchHit.parse(json(hit.replace(id, "not-valid"))))
    }

    @Test fun nativeCallsBindEachWriteToTheVersionReviewed() = runBlocking {
        var answer = """{"spaces":[$space],"nextPageCursor":"next"}"""
        val requests = mutableListOf<String>()
        val transport = object : Transport by FakeAgent() {
            override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                requests += "$method $path ${headers["If-Match"] ?: "-"} ${body?.decodeToString().orEmpty()}".trim()
                return TransportResponse(200, mapOf("content-type" to "application/json"), answer.toByteArray())
            }
        }
        val client = SpacesClient(AgentClient(transport, "test"))
        val entry = client.list(false, "tea & cake", "next+/").spaces.single()
        assertEquals("GET /v0/spaces?joined=false&limit=50&q=tea%20%26%20cake&pageCursor=next%2B%2F -", requests.last())
        val base = "/v0/spaces/$id"
        assertFalse(entry.managed)
        answer = """{"space":$space,"version":{"spaceId":"$id","number":2,"entryPath":"index.html","files":[{"path":"index.html"}]}}"""
        val preview = client.page(id, true)
        assertEquals(2, preview.number)
        assertEquals("GET $base/versions/preview -", requests.last())
        assertTrue(runCatching { client.page(id, false) }.isFailure)
        answer = """{"spaceId":"$id","joined":true}"""
        client.join(id, true)
        assertEquals("POST $base/join - {}", requests.last())
        val managed = entry.copy(sharing = Space.Sharing("server"))
        answer = """{"space":$space}"""
        client.share(managed, setOf("u2"))
        assertEquals("""PUT $base/sharing $revision {"kind":"users","userIds":["u2"]}""", requests.last())
        client.share(managed, null)
        assertEquals("""PUT $base/sharing $revision {"kind":"server"}""", requests.last())
        client.draft(managed, true)
        assertEquals("""POST $base/publish $revision {"draftVersion":2}""", requests.last())
        client.draft(managed, false)
        assertEquals("""POST $base/discard $revision {"draftVersion":2}""", requests.last())
        val count = requests.size
        assertTrue(runCatching { client.share(entry, null) }.isFailure)
        assertTrue(runCatching { client.join("bad/id", true) }.isFailure)
        assertEquals(count, requests.size)
        answer = """{"space":${space.replace(id, "lunchballot0000000000002").replace("\"publishedVersion\":1", "\"publishedVersion\":null")}}"""
        assertTrue(client.fork(SpaceTarget(preview.space, true)).previewOnly)
        assertEquals("""POST $base/fork - {"version":2}""", requests.last())
    }

    @Test fun memoryWriteIsOptInPerMemberAndModeAcrossVersions() = runBlocking {
        val entry = Space(id, "html", "Lunch ballot", "owner", revision, 1, 2)
        val requests = mutableListOf<String>()
        var installed = true
        var saved = false
        var maySeek = true
        var forbidden = false
        val transport = object : Transport by FakeAgent() {
            override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                requests += "$method $path"
                assertEquals("current-member", credential)
                assertFalse(headers.keys.any { it.equals("If-Match", true) })
                if (method != "PUT") assertNull(body)
                fun answer(status: Int, json: String) = TransportResponse(status, mapOf("content-type" to "application/json"), json.toByteArray())
                val grant = if (saved) """{"access":"write"}""" else "null"
                return when {
                    forbidden -> answer(403, """{"code":"forbidden"}""")
                    method == "PUT" -> {
                        assertEquals("""{"access":"write"}""", body?.decodeToString())
                        saved = true
                        answer(200, """{"grant":{"access":"write"}}""")
                    }
                    method == "DELETE" -> { saved = false; answer(204, "") }
                    path.endsWith("/memory-access") -> answer(200, """{"grant":$grant}""")
                    !installed -> answer(403, """{"code":"feature_not_installed"}""")
                    else -> answer(200, """{"access":"${if (saved) "write" else "read"}","maySeekWrite":$maySeek,"grant":$grant}""")
                }
            }
        }
        val client = SpacesClient(AgentClient(transport, "current-member"))
        for (preview in listOf(false, true)) {
            val page = SpaceTarget(entry, preview)
            val scope = "/v0/spaces/$id" + if (preview) "/preview" else ""
            val effective = "GET $scope/api/v1/memory/access"
            val native = "$scope/memory-access"
            requests.clear()
            installed = true
            maySeek = false
            forbidden = false
            assertEquals(SpaceMemoryAccess(true, false, false), client.memoryAccess(page))
            maySeek = true
            assertEquals(SpaceMemoryAccess(true, true, false), client.memoryAccess(page))
            assertEquals(listOf(effective, effective), requests)
            client.setMemoryWrite(page, true)
            assertEquals("PUT $native", requests.last())
            val next = page.copy(space = entry.copy(publishedVersion = 2, draftVersion = 3))
            assertTrue(client.memoryAccess(next).writeGranted)
            assertEquals(effective, requests.last())
            client.setMemoryWrite(next, false)
            assertEquals("DELETE $native", requests.last())
            assertFalse(client.memoryAccess(page).writeGranted)
            installed = false
            assertEquals(SpaceMemoryAccess(false, false, false), client.memoryAccess(page))
            assertEquals(listOf(effective, "GET $native"), requests.takeLast(2))
            saved = true
            assertEquals(SpaceMemoryAccess(false, false, true), client.memoryAccess(page))
            client.setMemoryWrite(next, false)
            assertFalse(saved)
            forbidden = true
            requests.clear()
            assertTrue(runCatching { client.memoryAccess(page) }.isFailure)
            assertEquals(listOf(effective), requests)
        }
    }

    /** The icon saved with a name moves the version: the rename goes again over the new one, unless the Space was renamed meanwhile. */
    @Test fun aRenameOverAMovedVersionGoesOnceMoreUnlessTheNameMovedToo() = runBlocking {
        for (moved in listOf("Lunch ballot", "Dinner ballot")) {
            val requests = mutableListOf<String>()
            val now = space.replace(revision, "v2").replace("Lunch ballot", moved)
            val transport = object : Transport by FakeAgent() {
                override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                    requests += "$method ${headers["If-Match"].orEmpty()}".trim()
                    fun answer(status: Int, text: String) = TransportResponse(status, mapOf("content-type" to "application/json"), text.toByteArray())
                    return when {
                        method == "GET" -> answer(200, """{"space":$now}""")
                        headers["If-Match"] == "v2" -> answer(200, """{"space":${now.replace(moved, "Ballot")}}""")
                        else -> answer(409, """{"code":"version_conflict","error":"Changed."}""")
                    }
                }
            }
            val shown = Space(id, "html", "Lunch ballot", "u1", revision, 1, 2)
            val result = runCatching { com.slopus.happy.ui.spaces.renameSpace(SpacesClient(AgentClient(transport, "test")), shown, "Ballot") }
            if (moved == shown.title) {
                assertEquals("Ballot", result.getOrThrow().title)
                assertEquals(listOf("PATCH $revision", "GET", "PATCH v2"), requests)
            } else {
                assertEquals(409, (result.exceptionOrNull() as AgentApiException).status)
                assertEquals(listOf("PATCH $revision", "GET"), requests)
            }
        }
    }
}
