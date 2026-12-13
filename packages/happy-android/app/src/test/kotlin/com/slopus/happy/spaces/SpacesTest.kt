package com.slopus.happy.spaces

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
        assertFalse(changed("artifacts.changed"))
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
        assertTrue(client.fork(preview).previewOnly)
        assertEquals("""POST $base/fork - {"version":2}""", requests.last())
    }
}
