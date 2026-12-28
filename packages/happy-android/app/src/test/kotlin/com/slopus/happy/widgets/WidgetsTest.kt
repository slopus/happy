package com.slopus.happy.widgets

import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.conversation.Presentation
import com.slopus.happy.sidebar.SidebarItem
import com.slopus.happy.sidebar.SidebarLayout
import com.slopus.happy.sidebar.SidebarSpace
import com.slopus.happy.sidebar.SidebarWidget
import com.slopus.happy.sidebar.SidebarWidgetKind
import com.slopus.happy.ui.connection.AgentHomeItem
import com.slopus.happy.ui.connection.HomeLayoutBlocks
import com.slopus.happy.ui.connection.HomeLayoutSection
import com.slopus.happy.ui.connection.homeLayoutDrop
import com.slopus.happy.ui.connection.homeLayoutItems
import com.slopus.happy.ui.connection.moved
import com.slopus.happy.ui.connection.homeLayoutSections
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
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
import org.junit.Assert.fail
import org.junit.Test

/**
 * Widgets (iOS's WidgetTests): the server's shape read, the store kept live by
 * its event, deletes, the sidebar's `widget:` items, and a presented widget.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class WidgetsTest {
    /** `GET /v0/widgets/:id` as happy-cluster's own tests answer it. */
    private fun served(id: String = "evlfbiljyljurct27m8x6uhg", name: String = "Deploys", version: String = "01a29035-0001", updatedAt: Long = 1_797_715_748_402, createdBy: String? = "u-1") =
        Json.parseToJsonElement(
            """
            {"id":"$id","name":"$name","description":"Production deploys today",
             "render":{"genuiRender":1,"compiler":"1.0.0","root":"card",
               "viewers":{"image":[{"alt":"Chart","file":"media/0","width":4,"height":2}]},
               "elements":{
                 "card":{"type":"box","props":{"gap":"blocks","role":"card"},"children":["image","button"]},
                 "image":{"type":"image","props":{"alt":"Chart","file":"media/0","role":"figure","shape":"landscape","width":4,"height":2,"viewer":{"group":"image","index":0}}},
                 "button":{"type":"button","props":{"label":"Open","action":{"type":"open","url":"https://example.com/deploys"},"variant":"primary"}}}},
             "images":[{"file":"media/0","digest":"7d79","mimeType":"image/png","size":102,"width":4,"height":2}],
             "version":"$version","ownerAgentId":"a-1","createdByUserId":${createdBy?.let { "\"$it\"" } ?: "null"},
             "createdAt":1797715748402,"updatedAt":$updatedAt}
            """,
        ).jsonObject

    @Test fun theServersWidgetIsReadWithItsPicturesAndDigests() {
        val widget = Widget.parse(served())!!
        assertEquals("Deploys", widget.name)
        assertEquals("Production deploys today", widget.description)
        assertTrue("a picture the widget holds keeps its card", widget.document.drawable)
        assertEquals(0, widget.pictures["media/0"]?.index)
        assertEquals("/v0/widgets/evlfbiljyljurct27m8x6uhg/media/0?digest=7d79", widget.mediaPath("media/0"))
        assertNull(widget.mediaPath("media/9"))
        assertTrue(widget.deletableBy("u-1", owner = false))
        assertFalse(widget.deletableBy("u-2", owner = false))
        assertTrue(widget.deletableBy("u-2", owner = true))
        assertFalse(Widget.parse(served(createdBy = null))!!.deletableBy(null, owner = false))
        assertNull("no name, no version: nothing", Widget.parse(buildJsonObject { put("id", "x") }))
    }

    @Test fun theSidebarDrawsItsOwnCardWhereTheServerSendsOne() {
        val whole = Widget.parse(served())!!
        assertEquals("one card everywhere", whole.document, whole.document(Widget.Place.Sidebar))
        fun with(sidebar: String) = Widget.parse(JsonObject(served() + ("renders" to Json.parseToJsonElement("""{"sidebar":$sidebar,"watch":{}}"""))))!!
        val hidden = with(
            """{"genuiRender":1,"root":"card","elements":{
              "card":{"type":"box","props":{"gap":"blocks","role":"card"},"children":["text"]},
              "text":{"type":"text","props":{"spans":[{"text":"3 deploys"}]}}}}""",
        )
        assertEquals(setOf("card", "text"), hidden.document(Widget.Place.Sidebar).elements.keys)
        assertEquals("everywhere else it is whole", whole.document, hidden.document(null))
        for (strange in listOf("null", "7", "{}", """{"genuiRender":1,"root":"gone","elements":{}}""")) {
            assertEquals(strange, whole.document, with(strange).document(Widget.Place.Sidebar))
        }
    }

    @Test fun aListIsNewestUpdatedFirst() {
        val body = buildJsonObject {
            put("widgets", kotlinx.serialization.json.JsonArray(listOf(served(id = "old", updatedAt = 1), served(id = "new", updatedAt = 2), kotlinx.serialization.json.JsonPrimitive("junk"))))
        }
        assertEquals(listOf("new", "old"), Widget.parseAll(body).map { it.id })
    }

    @Test fun sidebarItemsNameWidgetsAndTheirPage() {
        assertEquals("widget:w1", SidebarItem.read("widget:w1"))
        assertEquals("nav:widgets", SidebarItem.read("nav:widgets"))
        assertNull(SidebarItem.read("widget:"))
        assertFalse("no space pins Widgets by default", SidebarItem.WIDGETS in SidebarLayout.DEFAULT_PINS)
        assertEquals("w1", Widget.idOf("widget:w1"))
        assertNull(Widget.idOf("bot:w1"))
    }

    @Test fun aWidgetIsACardInAListAndANamedTileAmongIcons() {
        val widget = Widget.parse(served(id = "w1"))!!
        val feed = AgentFeed(rows = listOf(AgentFeedRow.Widgets), loaded = true)
        val blocks = HomeLayoutBlocks.of(feed, listOf(widget))
        assertTrue(SidebarItem.WIDGETS in blocks.blocks)
        assertFalse("a widget shows only where it is placed", "widget:w1" in blocks.listed)
        val list = SidebarSpace("s", "Home", listOf(SidebarWidget("l", SidebarWidgetKind.List, listOf("widget:w1", "nav:widgets"))), emptyList())
        val items = homeLayoutItems(homeLayoutSections(list, blocks), blocks)
        val card = items.filterIsInstance<AgentHomeItem.Card>().single()
        assertEquals("w1", card.row.widget.id)
        // The card is a card of its own: the row after it opens a card.
        val row = items.filterIsInstance<AgentHomeItem.Row>().single()
        assertTrue(row.first && row.last)
        val icons = SidebarSpace("s", "Home", listOf(SidebarWidget("i", SidebarWidgetKind.Icons, listOf("widget:w1"))), emptyList())
        val tiles = homeLayoutItems(homeLayoutSections(icons, blocks), blocks).filterIsInstance<AgentHomeItem.Tiles>().single()
        assertEquals(listOf("widget-w1"), tiles.rows.map { it.key })
        // A widget the server no longer has is drawn nowhere.
        val none = HomeLayoutBlocks.of(feed)
        assertTrue(homeLayoutItems(homeLayoutSections(list, none), none).none { it is AgentHomeItem.Card })
    }

    @Test fun aPresentedWidgetIsAGenUiCardWhateverItsWidgetFieldSays() {
        val document = served()["render"]!!
        fun parse(widget: String?) = Presentation.parse(
            Json.parseToJsonElement("""{"type":"gen_ui","document":$document${widget?.let { ",\"widget\":$it" } ?: ""}}"""),
        ) as Presentation.GenUi
        assertEquals(Presentation.PresentedWidget("w1", "Deploys"), parse("""{"id":"w1","name":"Deploys"}""").widget)
        assertEquals(Presentation.PresentedWidget("w1", ""), parse("""{"id":"w1"}""").widget)
        for (strange in listOf("\"w1\"", "42", "null", "[]", "{}", """{"id":7}""", """{"id":""}""")) {
            val card = parse(strange)
            assertNull(strange, card.widget)
            assertNotNull(card.document)
        }
        assertNull(parse(null).widget)
    }

    @Test fun onlyItsCreatorOrAnOwnerIsOfferedDeleteInTheSidebar() {
        val state = WidgetsState(true, listOf(Widget.parse(served(id = "w1", createdBy = "u-1"))!!))
        assertEquals("w1", state.deletable("widget:w1", "u-1", owner = false, gated = true)?.id)
        assertNull(state.deletable("widget:w1", "u-2", owner = false, gated = true))
        assertEquals("w1", state.deletable("widget:w1", "u-2", owner = true, gated = true)?.id)
        assertEquals("a server that gates nothing", "w1", state.deletable("widget:w1", null, owner = false, gated = false)?.id)
        assertNull("only a widget's entry", state.deletable("bot:w1", "u-1", owner = true, gated = true))
        assertNull(state.deletable("widget:gone", "u-1", owner = true, gated = true))
    }

    /** Where a carried widget is set down is told as its widget and the placed item above it there. */
    @Test fun aCarriedWidgetIsToldAsItsWidgetAndTheItemAboveIt() {
        val space = SidebarSpace(
            "s", "Home",
            listOf(
                SidebarWidget("l", SidebarWidgetKind.List, listOf("nav:activity", "widget:w1", "bot:a", "task:1")),
                SidebarWidget("i", SidebarWidgetKind.Icons, listOf("task:2")),
            ),
            listOf("task:3", "task:4"),
        )
        val all = listOf("nav:activity", "widget:w1", "bot:a", "task:1", "task:2", "task:3", "task:4")
        val blocks = HomeLayoutBlocks(all.associateWith { listOf<AgentFeedRow>(AgentFeedRow.Plugins) }, emptyList())
        val sections = homeLayoutSections(space, blocks)
        fun drop(section: String, index: Int) = homeLayoutDrop(space, sections.moved("widget:w1", section, index), "widget:w1")
        assertEquals("l" to null, drop("l", 0))
        assertEquals("the middle", "l" to "bot:a", drop("l", 2))
        assertEquals("the end", "l" to "task:1", drop("l", 3))
        assertEquals("another widget", "i" to "task:2", drop("i", 1))
        assertEquals("the recents: unpinned", null to "task:3", drop(HomeLayoutSection.RECENTS, 1))
        assertEquals(null to null, drop(HomeLayoutSection.RECENTS, 0))
        assertNull(homeLayoutDrop(space, sections, "widget:nowhere"))
    }

    @Test fun whatAChatShowsFollowsTheStore() {
        val widget = Widget.parse(served(id = "w1"))!!
        assertEquals(WidgetShown.Unserved, WidgetShown.of("w1", null))
        assertEquals(WidgetShown.Loading, WidgetShown.of("w1", WidgetsState()))
        assertEquals(WidgetShown.Gone, WidgetShown.of("w1", WidgetsState(loaded = true)))
        assertEquals(WidgetShown.Live(widget), WidgetShown.of("w1", WidgetsState(true, listOf(widget))))
    }

    /** A server of widgets: what it answers, and what it was asked. */
    private class Server {
        val widgets = LinkedHashMap<String, JsonObject>()
        val asked = mutableListOf<String>()
        var refuseDelete: Int? = null

        suspend fun request(method: String, path: String, body: JsonObject?): JsonObject {
            asked += "$method $path"
            if (method == "DELETE") {
                refuseDelete?.let { throw AgentApiException(it, null, "refused") }
                widgets.remove(path.substringAfterLast('/'))
                return JsonObject(emptyMap())
            }
            if (path.substringBefore('?') == Widget.PATH) return buildJsonObject { put("widgets", kotlinx.serialization.json.JsonArray(widgets.values.toList())) }
            return widgets[path.substringBefore('?').substringAfterLast('/')] ?: throw AgentApiException(404, "not_found", "gone")
        }
    }

    @Test fun theStoreReadsOnConnectAndFollowsItsEvent() = runTest {
        val server = Server()
        val widgetJson = { id: String, version: String -> served(id = id, name = "W $version", version = version) }
        server.widgets["a"] = widgetJson("a", "1")
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 16)
        val store = WidgetStore(server::request, events, mutationId = { "m" }, log = {})
        assertNull(store.state.value)
        val job = backgroundScope.launch { store.follow() }
        runCurrent()
        assertEquals(listOf("a"), store.state.value!!.widgets.map { it.id })
        assertTrue(store.state.value!!.loaded)

        // Changed: read again by itself.
        server.widgets["a"] = widgetJson("a", "2")
        events.emit(AgentEvent(null, Widget.UPDATED, buildJsonObject { put("widgetId", "a"); put("version", "2"); put("deleted", false) }))
        runCurrent()
        assertEquals("W 2", store.state.value!!.widget("a")?.name)
        // The version held: nothing to read.
        val asked = server.asked.size
        events.emit(AgentEvent(null, Widget.UPDATED, buildJsonObject { put("widgetId", "a"); put("version", "2"); put("deleted", false) }))
        runCurrent()
        assertEquals(asked, server.asked.size)

        // Deleted elsewhere: gone at once, and a stale list read doesn't bring it back.
        events.emit(AgentEvent(null, Widget.UPDATED, buildJsonObject { put("widgetId", "a"); put("version", "3"); put("deleted", true) }))
        runCurrent()
        assertNull(store.state.value!!.widget("a"))
        events.emit(AgentEvent(null, AgentEvent.HELLO, JsonObject(emptyMap())))
        runCurrent()
        assertNull(store.state.value!!.widget("a"))
        job.cancel()
        runCurrent()
        assertNull("not followed: no widgets", store.state.value)
    }

    /** [json] as a server that translates answers it. */
    private fun translated(json: JsonObject, language: String, status: String) =
        JsonObject(json + ("translation" to buildJsonObject { put("language", language); put("status", status) }))

    private fun told(type: String, id: String, version: String, language: String? = null) =
        AgentEvent(null, type, buildJsonObject { put("widgetId", id); put("version", version); language?.let { put("language", it) } })

    @Test fun howItsWordsStandIsRead() {
        for (status in WidgetTranslation.Status.entries) {
            assertEquals(WidgetTranslation("zh-Hans", status), Widget.parse(translated(served(), "zh-Hans", status.wire))!!.translation)
        }
        assertNull("no language asked for", Widget.parse(served())!!.translation)
        val strange = translated(served(), "de", "someday")
        assertNull(Widget.parse(strange)!!.translation)
        assertTrue("the card is drawn all the same", Widget.parse(strange)!!.document.drawable)
        val event = told(Widget.TRANSLATED, "a", "1", "de").data
        assertEquals(WidgetTranslated("a", "de"), WidgetTranslated.parse(event))
        assertEquals("in the journal's envelope", WidgetTranslated("a", "de"), WidgetTranslated.parse(buildJsonObject { put("payload", event) }))
        assertNull(WidgetTranslated.parse(told(Widget.TRANSLATED, "a", "1").data))
    }

    @Test fun aFinishedTranslationReplacesTheSameVersion() = runTest {
        val server = Server()
        server.widgets["a"] = translated(served(id = "a", name = "Deploys", version = "2"), "de", "pending")
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 16)
        val store = WidgetStore(server::request, events, language = MutableStateFlow("de"), mutationId = { "m" }, log = {})
        backgroundScope.launch { store.follow() }
        runCurrent()
        assertEquals(listOf("GET /v0/widgets?language=de"), server.asked)
        assertEquals("pending is a card like any other", "Deploys", store.state.value!!.widget("a")?.name)

        server.widgets["a"] = translated(served(id = "a", name = "Bereitstellungen", version = "2"), "de", "ready")
        // Not ours, or not held: nothing to read.
        events.emit(told(Widget.TRANSLATED, "a", "2", "fr"))
        events.emit(told(Widget.TRANSLATED, "b", "2", "de"))
        runCurrent()
        assertEquals(1, server.asked.size)
        events.emit(told(Widget.TRANSLATED, "a", "2", "de"))
        runCurrent()
        assertEquals("GET /v0/widgets/a?language=de", server.asked.last())
        assertEquals("Bereitstellungen", store.state.value!!.widget("a")?.name)
        assertEquals(WidgetTranslation("de", WidgetTranslation.Status.Ready), store.state.value!!.widget("a")?.translation)

        // An older version still never replaces a newer one, translated or not.
        server.widgets["a"] = translated(served(id = "a", name = "Alt", version = "1"), "de", "ready")
        events.emit(told(Widget.TRANSLATED, "a", "1", "de"))
        events.emit(AgentEvent(null, AgentEvent.HELLO, JsonObject(emptyMap())))
        runCurrent()
        assertEquals("Bereitstellungen", store.state.value!!.widget("a")?.name)
    }

    /** The list said pending, and the translation was stored before that list was here. */
    @Test fun aTranslationToldWhileTheListIsOnItsWayIsNotMissed() = runTest {
        val server = Server()
        val pending = translated(served(id = "a", name = "Deploys", version = "2"), "de", "pending")
        server.widgets["a"] = pending
        val answer = CompletableDeferred<Unit>()
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 16)
        val store = WidgetStore(
            { method, path, body -> server.request(method, path, body).also { if (path.startsWith("/v0/widgets?")) answer.await() } },
            events, language = MutableStateFlow("de"), log = {},
        )
        backgroundScope.launch { store.follow() }
        runCurrent()
        server.widgets["a"] = translated(served(id = "a", name = "Bereitstellungen", version = "2"), "de", "ready")
        events.emit(told(Widget.TRANSLATED, "a", "2", "de"))
        runCurrent()
        assertTrue(store.state.value!!.widgets.isEmpty())
        answer.complete(Unit)
        runCurrent()
        assertEquals("Bereitstellungen", store.state.value!!.widget("a")?.name)
    }

    @Test fun anotherLanguageReadsTheListAgainAndDropsTheLastOnesAnswer() = runTest {
        val answers = LinkedHashMap<String, CompletableDeferred<JsonObject>>()
        val asked = mutableListOf<String>()
        fun answer(language: String) = answers.getOrPut(language) { CompletableDeferred() }
        fun list(language: String, name: String) = buildJsonObject {
            put("widgets", kotlinx.serialization.json.JsonArray(listOf(translated(served(id = "a", name = name, version = "2"), language, "ready"))))
        }
        val language = MutableStateFlow<String?>("en")
        val store = WidgetStore(
            { _, path, _ ->
                asked += path
                // Answers even once cancelled, as an answer already on the phone does.
                kotlinx.coroutines.withContext(kotlinx.coroutines.NonCancellable) { answer(path.substringAfter("language=")).await() }
            },
            MutableSharedFlow(), language = language, log = {},
        )
        backgroundScope.launch { store.follow() }
        answer("en").complete(list("en", "Deploys"))
        runCurrent()
        assertEquals("Deploys", store.state.value!!.widget("a")?.name)

        language.value = "de"
        runCurrent()
        assertEquals("what is held stays until the list answers", "Deploys", store.state.value!!.widget("a")?.name)
        assertTrue(store.state.value!!.loaded)
        language.value = "zh-Hant"
        runCurrent()
        answer("de").complete(list("de", "Bereitstellungen"))
        runCurrent()
        assertEquals("too late", "Deploys", store.state.value!!.widget("a")?.name)
        answer("zh-Hant").complete(list("zh-Hant", "部署"))
        runCurrent()
        assertEquals("部署", store.state.value!!.widget("a")?.name)
        assertEquals(listOf("en", "de", "zh-Hant").map { "/v0/widgets?language=$it" }, asked)
    }

    /** What the store asks for is exactly what it always was, and starts to be translated once health says so. */
    @Test fun aServerThatDoesNotTranslateIsAskedForNoLanguage() = runTest {
        val server = Server()
        server.widgets["a"] = served(id = "a", version = "1")
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 16)
        val language = MutableStateFlow<String?>(null)
        val store = WidgetStore(server::request, events, language = language, log = {})
        backgroundScope.launch { store.follow() }
        runCurrent()
        events.emit(told(Widget.UPDATED, "a", "2"))
        events.emit(told(Widget.TRANSLATED, "a", "1", "de"))
        runCurrent()
        assertEquals(listOf("GET /v0/widgets", "GET /v0/widgets/a"), server.asked)
        language.value = "de"
        runCurrent()
        assertEquals("GET /v0/widgets?language=de", server.asked.last())
    }

    @Test fun aDeleteShowsAtOnceAndComesBackWhenRefused() = runTest {
        val server = Server()
        server.widgets["a"] = served(id = "a")
        server.widgets["b"] = served(id = "b", updatedAt = 1)
        val store = WidgetStore(server::request, MutableSharedFlow(), mutationId = { "m" }, log = {})
        backgroundScope.launch { store.follow() }
        runCurrent()
        server.refuseDelete = 403
        try {
            store.delete("a")
            fail("a refusal is thrown")
        } catch (e: AgentApiException) {
            assertEquals(403, e.status)
        }
        assertEquals(listOf("a", "b"), store.state.value!!.widgets.map { it.id })
        // Already deleted on the server (404): it stays gone.
        server.refuseDelete = 404
        store.delete("b")
        assertEquals(listOf("a"), store.state.value!!.widgets.map { it.id })
        server.refuseDelete = null
        store.delete("a")
        assertTrue(store.state.value!!.widgets.isEmpty())
        assertTrue("DELETE /v0/widgets/a" in server.asked)
    }
}
