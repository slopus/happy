package com.slopus.happy.links

import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.VaultList
import com.slopus.happy.browser.BrowserFailure
import com.slopus.happy.browser.BrowserProblem
import com.slopus.happy.browser.BrowserProxyRefusal
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.conversation.Block
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.ConversationRowBuilder
import com.slopus.happy.conversation.Message
import com.slopus.happy.conversation.Presentation
import com.slopus.happy.conversation.ToolSections
import com.slopus.happy.conversation.TurnFold
import com.slopus.happy.genui.Action
import com.slopus.happy.genui.Element
import com.slopus.happy.genui.GenUi
import com.slopus.happy.genui.GenUiActions
import com.slopus.happy.genui.GenUiCapabilities
import com.slopus.happy.genui.GenUiHostKind
import com.slopus.happy.genui.GenUiMessage
import com.slopus.happy.references.References
import com.slopus.happy.sidebar.SidebarLayout
import com.slopus.happy.ui.connection.HomeLayoutBlocks
import com.slopus.happy.ui.connection.sidebarEntryRows
import com.slopus.happy.ui.connection.sidebarLinkRows
import com.slopus.happy.ui.connection.sidebarPlaced
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Links to a page on a computer (`links`; iOS's PlaceLinkTests): what counts
 * as one, the card an agent shows, its sidebar item, a card's `open_link`, and
 * the route it opens through, each as it was wherever the flag is off.
 */
class PlaceLinkTest {
    private fun link(url: String, type: String = "computer") = buildJsonObject { put("type", type); put("computerId", "c1"); put("url", url) }
    private fun json(text: String) = Json.parseToJsonElement(text).jsonObject

    @Test fun onlyAComputersOwnLoopbackIsAComputerLink() {
        for ((url, address) in listOf(
            "http://localhost:5173/" to "localhost:5173", "http://127.0.0.1:3000/a?b=1" to "127.0.0.1:3000/a?b=1",
            "https://[::1]:8443/" to "https://[::1]:8443", "http://localhost" to "localhost", "http://localhost:5173/a/" to "localhost:5173/a/",
        )) {
            val read = PlaceLink.of(link(url)) as PlaceLink.Computer
            assertEquals("c1", read.computerId)
            assertEquals(url, read.url)
            assertEquals(address, read.address)
        }
        for (url in listOf(
            "http://example.com/", "http://localhost.evil.com/", "http://user@localhost:3000/", "ftp://localhost/", "ws://localhost:3000/", "javascript:alert(1)",
            "http://localhost:3128/", "http://localhost:28975/", "http://localhost:3000/a b", "http://localhost:3000\\@evil.com/", "http://192.168.1.2/",
            "http://localhost:3000/" + "a".repeat(2048), "",
        )) assertEquals(url, PlaceLink.Unknown, PlaceLink.of(link(url)))
        assertNull(PlaceLink.computer(json("""{"type":"computer","url":"http://localhost:1/"}""")))
        assertEquals(PlaceLink.Web("https://example.com/"), PlaceLink.of(link("https://example.com/", "web")))
        assertEquals("a web link never opens the phone's own machine", PlaceLink.Unknown, PlaceLink.of(link("http://localhost:3000/", "web")))
        assertEquals(PlaceLink.Unknown, PlaceLink.of(link("http://localhost:3000/", "vault")))
        assertEquals(PlaceLink.Unknown, PlaceLink.of(null))
        assertTrue(PlaceLink.flagOn(json("""{"featureFlags":["projects","links"]}""")))
        assertFalse(PlaceLink.flagOn(json("""{"featureFlags":["documents"]}""")))
        assertFalse(PlaceLink.flagOn(null))
    }

    private fun call(link: String, status: String = "completed") = Block.ToolCall(
        "call", "show_link", status, Presentation.parse(json("""{"type":"link","link":$link,"title":"Settings page","computerName":"core"}""")),
        buildJsonObject { put("title", "Settings page"); put("url", "http://localhost:5173/") },
    )

    private fun row(call: Block.ToolCall, on: Boolean) = ConversationRowBuilder().apply { references = References(links = on) }
        .rows(Message("m", "agent", 0, listOf(call)), "a1", null, false).single() as ConversationRow.Tool

    @Test fun aShownLinkNeverFoldsAwayWhileTheFlagIsOn() {
        val computer = """{"type":"computer","computerId":"c1","url":"http://localhost:5173/"}"""
        val shown = row(call(computer), on = true)
        assertEquals(ShownLink("Settings page", PlaceLink.Computer("c1", "http://localhost:5173/"), "core"), shown.tool.link)
        assertNull(row(call(computer), on = false).tool.link)
        assertNull(row(call(computer, "failed"), on = true).tool.link)
        for (on in listOf(true, false)) {
            val row = row(call(computer), on)
            val turn = listOf(row, ConversationRow.Text("reply", "Here it is", emptyList()), ConversationRow.TurnEnd("r:status", "r", "completed", 1_000, 1, "Here it is"))
            for (grouped in listOf(true, false)) assertEquals(on, TurnFold.fold("r", turn, open = false, grouped = grouped).any { it.key == row.key })
            assertEquals(!on, ToolSections.joins(row))
        }
        // A type this app doesn't know is drawn, and opens nothing.
        for (other in listOf("""{"type":"vault","url":"happy://x"}""", "null", "7")) {
            assertEquals(ShownLink("Settings page", PlaceLink.Unknown, "core"), row(call(other), on = true).tool.link)
        }
    }

    private val wire = """{"revision":4,"spaces":[{"id":"home","name":"Home","orderKey":"a","widgets":[{"id":"w","kind":"list","orderKey":"a"}]}],"entries":[
        {"item":"link:l1","spaceId":"home","widgetId":"w","orderKey":"a"},{"item":"link:l2","spaceId":"home","widgetId":null,"orderKey":"a"},
        {"item":"link:gone","spaceId":"home","widgetId":null,"orderKey":"b"},{"item":"task:t1","spaceId":"home","widgetId":null,"orderKey":"c"}],
        "links":[{"id":"l1","title":"Grafana","link":{"type":"computer","computerId":"c1","url":"http://localhost:3000/"}},
        {"id":"l2","title":"Later","link":{"type":"vault","url":"x"}},{"title":"no id"}]}"""

    @Test fun aLinkStandsInTheSidebarWithWhereItOpens() {
        val layout = SidebarLayout.parse(json(wire))!!
        assertEquals(listOf("link:l1"), layout.spaces[0].widgets[0].items)
        assertEquals("without `links`, as before", emptyList<Any>(), SidebarLayout.parse(JsonObject(json(wire) - "links"))!!.links)
        val placed = sidebarPlaced(layout.spaces)
        fun drawn(links: Map<String, AgentFeedRow>) = sidebarEntryRows(placed, emptyMap(), VaultList(), { null }, AgentFeed.Empty, links)
        val rows = drawn(sidebarLinkRows(layout.links, mapOf("c1" to "core")))
        assertEquals("one the server names no link for is not drawn", setOf("link:l1", "link:l2"), rows.keys)
        assertEquals(AgentFeedRow.Link("l1", "Grafana", PlaceLink.Computer("c1", "http://localhost:3000/"), "core"), rows["link:l1"])
        assertEquals(AgentFeedRow.Link("l2", "Later", PlaceLink.Unknown), rows["link:l2"])
        assertEquals("a computer the person can't see opens nothing", PlaceLink.Unknown, (sidebarLinkRows(layout.links, emptyMap())["link:l1"] as AgentFeedRow.Link).link)
        assertEquals("nor one whose name isn't read yet", AgentFeedRow.Link("l1", "Grafana", PlaceLink.Unknown), sidebarLinkRows(layout.links, null)["link:l1"])
        // With the flag off nothing is drawn for them.
        assertEquals(emptyMap<String, AgentFeedRow>(), drawn(emptyMap()))
        assertFalse(HomeLayoutBlocks.of(AgentFeed.Empty, entries = drawn(emptyMap())).blocks.keys.any { it.startsWith("link:") })
    }

    private fun action(link: String): Action? = (GenUi.parse(
        """{"genuiRender":1,"root":"b","elements":{"b":{"type":"button","props":{"label":"Open","action":{"type":"open_link","link":$link}}}}}""",
    ).elements["b"] as? Element.Button)?.action

    @Test fun aCardOpensAComputerLinkOnlyWhereTheFlagIsOn() {
        val open = action(link("http://localhost:3000/").toString())!!
        assertEquals(Action.OpenLink(PlaceLink.Computer("c1", "http://localhost:3000/")), open)
        for (on in listOf(true, false)) {
            assertEquals(on, GenUiActions.enabled(open, GenUiHostKind.Cluster, origin = true, GenUiCapabilities(links = on)))
            assertEquals(on, GenUiMessage.enables(open, links = on))
        }
        for (other in listOf(link("https://example.com/", "web").toString(), link("http://example.com/").toString(), "null")) {
            assertEquals(Action.Unsupported("open_link"), action(other))
        }
        assertFalse(GenUiMessage.enables(Action.Open("http://localhost:3000/"), links = true))
    }

    private class Routes : Transport {
        val asked = ArrayList<String>()
        var refusal: Pair<Int, String>? = null
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            asked += path
            refusal?.let { (status, code) -> return TransportResponse(status, body = """{"code":"$code","error":"Only owners may use core."}""".toByteArray()) }
            return TransportResponse(200, body = """{"networkId":"n1","kind":"runner","destinations":"all","agentId":"a2"}""".toByteArray())
        }
        override suspend fun close() {}
    }

    @Test fun aComputersRouteAndWhyItRefuses() = runBlocking {
        val routes = Routes()
        val client = AgentClient(routes, "test", cloud = true)
        assertEquals("/v0/networks/n1/proxy", client.computerNetwork("c1", "a1").first.path)
        client.computerNetwork("c1", null)
        assertEquals(listOf("/v0/computers/c1/proxy?agentId=a1", "/v0/computers/c1/proxy"), routes.asked)
        for ((status, code, refusal) in listOf(
            Triple(404, "not_found", ComputerRefusal.Gone), Triple(403, "forbidden", ComputerRefusal.Forbidden), Triple(503, "compute_offline", ComputerRefusal.Offline),
            Triple(409, "no_agent_on_computer", ComputerRefusal.NoAgent), Triple(409, "not_joined", ComputerRefusal.Changed), Triple(409, "no_compute", ComputerRefusal.Changed),
            Triple(503, "runner_unavailable", ComputerRefusal.Changed),
        )) {
            routes.refusal = status to code
            val error = runCatching { client.computerNetwork("c1", null) }.exceptionOrNull()!!
            assertEquals(code, BrowserProblem.Computer(refusal, "Only owners may use core."), BrowserProblem.opening(error, null))
            val failure = BrowserFailure.of(error)
            assertEquals("a page already open says it too", BrowserProblem.Computer(refusal), BrowserProxyRefusal(failure.status, failure.code).problem)
            assertEquals(BrowserProblem.Computer(refusal), BrowserProblem.response(failure.status, failure.code, hasBody = true, link = null))
        }
    }

    /** A network goes with its agent: the one the answer names is followed, not the one asked for. */
    @OptIn(ExperimentalCoroutinesApi::class)
    @Test fun aPageAsksAgainWhenTheAgentItGoesThroughMoves() = runTest {
        val routes = Routes()
        val events = MutableSharedFlow<AgentEvent>()
        val route = ComputerRoute(AgentClient(routes, "test", cloud = true), "c1", "a1", events)
        route.network()
        var moved = 0
        backgroundScope.launch { route.moved.collect { moved++ } }
        runCurrent()
        suspend fun changed(agent: String, change: String) { events.emit(AgentEvent(null, "agent.updated", json("""{"agentId":"$agent","changes":{$change}}"""))); runCurrent() }
        changed("a1", """"compute":{"type":"none"}""")
        changed("a2", """"title":"New"""")
        assertEquals("another agent's move, or its own other news", 0, moved)
        changed("a2", """"compute":{"type":"computer","computerId":"c2","status":"online"}""")
        assertEquals(1, moved)
        route.network()
        assertEquals(listOf("/v0/computers/c1/proxy?agentId=a1", "/v0/computers/c1/proxy?agentId=a2"), routes.asked)
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    @Test fun theFlagIsKeptAndTheComputersAreReadOnlyWhileItIsOn() = runTest {
        val config = MutableStateFlow<JsonObject?>(null)
        val events = MutableSharedFlow<AgentEvent>()
        val kept = ArrayList<Boolean>()
        var reads = 0
        val links = ServerLinks(config, events, backgroundScope, read = { reads++; mapOf("c1" to "core$reads") }, kept = { null }, keep = { kept += it })
        runCurrent()
        config.value = json("""{"featureFlags":["projects"]}""")
        runCurrent()
        assertFalse(links.on.value)
        assertEquals("nothing is asked or kept with the flag off", 0 to emptyList<Boolean>(), reads to kept)
        config.value = json("""{"featureFlags":["links"]}""")
        runCurrent()
        assertTrue(links.on.value)
        assertEquals(mapOf("c1" to "core1"), links.computers.value)
        events.emit(AgentEvent(null, "compute.nodes.updated", JsonObject(emptyMap())))
        runCurrent()
        assertEquals(mapOf("c1" to "core2"), links.computers.value)
        config.value = json("""{"featureFlags":[]}""")
        runCurrent()
        assertFalse(links.on.value)
        assertNull(links.computers.value)
        assertEquals(listOf(true, false), kept)
        val again = ServerLinks(MutableStateFlow(null), events, backgroundScope, read = { emptyMap() }, kept = { true }, keep = {})
        runCurrent()
        assertTrue("on from the start, before the server said", again.on.value)
        assertNotNull(again.computers.value)
    }
}
