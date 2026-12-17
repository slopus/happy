package com.slopus.happy.automata

import com.slopus.happy.agent.AgentCatalog
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.ConversationKind
import com.slopus.happy.agent.WireDesktopBootstrap
import com.slopus.happy.genui.FormAnswer
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

@OptIn(ExperimentalCoroutinesApi::class)
class AutomataTest {
    private fun json(text: String): JsonObject = Json.parseToJsonElement(text).jsonObject

    private fun automaton(id: String = "au1", pending: Long? = null, avatar: String? = null) = json(
        """{"id":"$id","name":"Captain","username":"captain","agentId":"ag-$id","status":{"state":"ongoing","title":"Shipping","summary":"","updatedAt":5},
        ${pending?.let { """"replyPending":{"since":$it},""" }.orEmpty()}${avatar?.let { """"avatar":{"thumbhash":"$it","digest":"d1"},""" }.orEmpty()}
        "version":"v1","createdAt":1}""",
    )

    @Test fun `an automaton reads its reply pending and picture, and absent means none`() {
        val one = Automaton.parse(automaton(pending = 42, avatar = "th"))!!
        assertEquals(42L, one.replyPendingSince)
        assertEquals("th", one.avatarThumbhash)
        assertEquals("/v0/automata/au1/avatar", one.picture)
        assertEquals("ag-au1", one.agentId)
        val bare = Automaton.parse(automaton())!!
        assertNull(bare.replyPendingSince)
        assertNull(bare.picture)
        assertNull(Automaton.parse(json("""{"id":"x","name":"No agent"}""")))
    }

    @Test fun `events keep the list, and one it can't lay over is read again`() {
        val start = listOf(Automaton.parse(automaton())!!)
        val (created, _) = AutomataSource.reduce(start, "automaton.created", buildJsonObject { put("automaton", automaton("au2")) })
        assertEquals(listOf("au1", "au2"), created!!.map { it.id })

        val (pending, _) = AutomataSource.reduce(start, "automaton.updated", json("""{"automatonId":"au1","changes":{"replyPending":{"since":9}},"version":"v2"}"""))
        assertEquals(9L, pending!!.single().replyPendingSince)
        assertEquals("v2", pending.single().version)
        val (cleared, _) = AutomataSource.reduce(pending, "automaton.updated", json("""{"automatonId":"au1","changes":{"replyPending":null}}"""))
        assertNull(cleared!!.single().replyPendingSince)

        val (pictured, _) = AutomataSource.reduce(start, "automaton.updated", json("""{"automatonId":"au1","changes":{"avatar":{"thumbhash":"t2"}}}"""))
        assertEquals("t2", pictured!!.single().avatarThumbhash)
        val (unpictured, _) = AutomataSource.reduce(pictured, "automaton.updated", json("""{"automatonId":"au1","changes":{"avatar":null}}"""))
        assertFalse(unpictured!!.single().hasAvatar)

        val (status, _) = AutomataSource.reduce(start, "automaton.status", json("""{"automatonId":"au1","changes":{"status":{"state":"blocked","title":"Needs a key"}}}"""))
        assertEquals("blocked", status!!.single().status.state)

        val (archived, _) = AutomataSource.reduce(start, "automaton.archived", json("""{"automatonId":"au1","archivedAt":7}"""))
        assertTrue(archived!!.single().archived)
        assertTrue(AutomataList(true, archived, true).live.isEmpty())

        val (none, again) = AutomataSource.reduce(start, "automaton.updated", json("""{"automatonId":"zz","changes":{"name":"New"}}"""))
        assertNull(none)
        assertEquals("zz", again)
    }

    private fun widget(id: String, version: String = "w1", content: String = """{"kind":"markdown","text":"Hi"}""") =
        json("""{"id":"$id","x":14,"y":0,"w":12,"h":8,"version":"$version","content":$content}""")

    private fun arrow(id: String, from: String, to: String) =
        json("""{"id":"$id","from":{"widget":"$from","side":"right","index":4},"to":{"widget":"$to","side":"left","index":4}}""")

    @Test fun `a canvas change upserts in place and a removed widget takes its arrows`() {
        val canvas = CanvasSnapshot.parse(
            buildJsonObject {
                put("widgets", JsonArray(listOf(widget("a"), widget("b"))))
                put("arrows", JsonArray(listOf(arrow("x", "base", "a"), arrow("y", "a", "b"))))
                put("version", "c1")
            },
        )
        val change = CanvasChange.parse(
            json("""{"automatonId":"au1","version":"c2","upserted":{"widgets":[${widget("b", "w2")},${widget("c")}],"arrows":[]},"removed":{"widgets":["a"],"arrows":[]}}"""),
        )!!
        val next = change.applied(canvas)
        assertEquals(listOf("b", "c"), next.widgets.map { it.id })
        assertEquals("w2", next.widgets.first().version)
        assertTrue(next.arrows.isEmpty())
        assertEquals("c2", next.version)
    }

    @Test fun `an event's partial widget keeps what was read whole while its version holds`() {
        val whole = CanvasWidget.parse(widget("g", content = """{"kind":"genui","render":{"genuiRender":1},"images":[]}"""))!!
        val partial = CanvasWidget.parse(widget("g", content = """{"kind":"genui"}"""))!!
        assertTrue(partial.content.partial)
        assertEquals(whole.content, partial.mergedOver(whole).content)
        val newer = CanvasWidget.parse(widget("g", version = "w2", content = """{"kind":"genui"}"""))!!
        assertTrue(newer.mergedOver(whole).content.partial)
    }

    @Test fun `arrows parse their shape, line, heads and width`() {
        val parsed = CanvasArrow.parse(
            json("""{"id":"a","from":{"widget":"base","side":"bottom","index":6},"to":{"widget":"w","side":"top","index":2},"shape":"elbow","line":"dotted","width":9,"color":"chart-3","heads":"both","label":"go"}"""),
        )!!
        assertEquals(ArrowShape.Elbow, parsed.shape)
        assertEquals(ArrowLine.Dotted, parsed.line)
        assertEquals(3, parsed.width)
        assertTrue(parsed.headStart && parsed.headEnd)
        assertEquals("go", parsed.label)
        assertNull(CanvasArrow.parse(json("""{"id":"a","from":{"widget":"base","side":"middle","index":0},"to":{"widget":"w","side":"top","index":2}}""")))
    }

    // Geometry

    private fun near(expected: Float, actual: Float) = assertTrue("$expected vs $actual", abs(expected - actual) < 0.01f)

    @Test fun `anchors stand on the border a unit apart`() {
        val rect = GridRect(14, 2, 12, 8)
        assertEquals(CanvasXY(14 * 24f, 6 * 24f), CanvasGeometry.anchor(rect, CanvasSide.Left, 4))
        assertEquals(CanvasXY(26 * 24f, 2 * 24f), CanvasGeometry.anchor(rect, CanvasSide.Right, 0))
        assertEquals(CanvasXY(17 * 24f, 10 * 24f), CanvasGeometry.anchor(rect, CanvasSide.Bottom, 3))
    }

    @Test fun `routes run straight, square or curved, with heads pointing into their anchors`() {
        val from = CanvasXY(0f, 0f)
        val to = CanvasXY(240f, 96f)
        val straight = CanvasGeometry.route(ArrowShape.Straight, from, CanvasSide.Right, to, CanvasSide.Left)
        assertEquals(CanvasXY(120f, 48f), straight.middle)
        assertEquals(to, straight.end)

        val elbow = CanvasGeometry.route(ArrowShape.Elbow, from, CanvasSide.Right, to, CanvasSide.Left)
        assertEquals(5, elbow.segments.size)
        near(1f, elbow.endDirection.x)
        near(0f, elbow.endDirection.y)
        val points = CanvasGeometry.elbowPoints(from, CanvasXY(1f, 0f), to, CanvasXY(-1f, 0f))
        assertEquals(listOf(CanvasXY(0f, 0f), CanvasXY(24f, 0f), CanvasXY(120f, 0f), CanvasXY(120f, 96f), CanvasXY(216f, 96f), CanvasXY(240f, 96f)), points)

        val curved = CanvasGeometry.route(ArrowShape.Curved, from, CanvasSide.Right, to, CanvasSide.Left)
        val curve = curved.segments.single() as ArrowRoute.Segment.Curve
        // Reach: 40% of the distance, between a unit and eight.
        near(0.4f * kotlin.math.hypot(240f, 96f), curve.c1.x)
        val far = CanvasGeometry.route(ArrowShape.Curved, from, CanvasSide.Right, CanvasXY(2400f, 0f), CanvasSide.Left)
        near(192f, (far.segments.single() as ArrowRoute.Segment.Curve).c1.x)

        val head = CanvasGeometry.head(CanvasXY(100f, 0f), CanvasXY(1f, 0f), 2)
        assertEquals(CanvasXY(100f, 0f), head[0])
        near(90f, head[1].x)
        near(5f, head[1].y)
        assertEquals(0, CanvasGeometry.dashes(ArrowLine.Solid, 2).size)
        assertEquals(2, CanvasGeometry.dashes(ArrowLine.Dashed, 2).size)
    }

    @Test fun `the grid thins out as the camera zooms out`() {
        assertEquals(24f, CanvasGeometry.gridPitch(1f))
        assertEquals(24f, CanvasGeometry.gridPitch(0.5f))
        assertEquals(48f, CanvasGeometry.gridPitch(0.4f))
        assertEquals(192f, CanvasGeometry.gridPitch(0.1f))
    }

    @Test fun `the camera zooms about the pinch, and fits and focuses within the insets`() {
        val camera = CanvasCamera(1f, CanvasXY(10f, 20f))
        val around = CanvasXY(200f, 300f)
        val zoomed = camera.zoomed(2f, around)
        assertEquals(2f, zoomed.scale)
        val before = camera.canvas(around)
        val after = zoomed.canvas(around)
        near(before.x, after.x)
        near(before.y, after.y)
        assertEquals(CanvasGeometry.MAX_SCALE, camera.zoomed(100f, around).scale)
        assertEquals(CanvasGeometry.MIN_SCALE, camera.zoomed(0.0001f, around).scale)

        // The card alone, 288 × 384, in a 400 × 800 viewport under a 100 bar: whole, at 100% at most, centred in the room.
        val focus = CanvasCamera.focusing(CanvasGeometry.BASE, 400f, 800f, top = 100f)
        assertEquals(1f, focus.scale)
        near(200f, focus.screen(CanvasXY(144f, 192f)).x)
        near(450f, focus.screen(CanvasXY(144f, 192f)).y)

        val all = listOf(CanvasGeometry.BASE, GridRect(-14, 0, 12, 8), GridRect(28, 0, 10, 6))
        val fit = CanvasCamera.fitting(all, 400f, 800f, top = 100f)
        val bounds = CanvasGeometry.bounds(all)
        assertTrue(fit.scale < 1f)
        assertTrue(fit.screen(CanvasXY(bounds.x, bounds.y)).x >= CanvasGeometry.FIT_PADDING - 0.01f)
        assertTrue(fit.screen(CanvasXY(bounds.right, bounds.y)).x <= 400f - CanvasGeometry.FIT_PADDING + 0.01f)
    }

    // The canvas's form

    private class Backend(var widget: JsonObject) : AutomataBackend {
        val bodies = ArrayList<JsonObject>()
        override suspend fun automata(): List<Automaton> = emptyList()
        override suspend fun automaton(id: String): Automaton? = null
        override suspend fun canvas(automatonId: String) = CanvasSnapshot(listOfNotNull(CanvasWidget.parse(widget)))
        override suspend fun widget(automatonId: String, widgetId: String) = CanvasWidget.parse(widget)
        override suspend fun submitForm(automatonId: String, widgetId: String, body: JsonObject): Pair<Int, JsonElement?> {
            bodies += body
            val form = buildJsonObject { put("mode", "background"); put("state", "submitted") }
            val content = JsonObject(widget["content"]!!.jsonObject + ("form" to form))
            widget = JsonObject(widget + mapOf("content" to content, "needsInput" to kotlinx.serialization.json.JsonPrimitive(false), "version" to kotlinx.serialization.json.JsonPrimitive("w2")))
            return 200 to buildJsonObject { put("form", form); put("widget", widget) }
        }
        override suspend fun html(automatonId: String, widgetId: String) = ""
        override suspend fun file(automatonId: String, widgetId: String) = ByteArray(0)
        override suspend fun media(automatonId: String, widgetId: String, index: Int) = ByteArray(0)
        override suspend fun activity(activityId: String): JsonObject? = null
        override suspend fun activityMedia(activityId: String, index: Int) = ByteArray(0)
    }

    @Test fun `a canvas form goes once for the version shown, and the answer's widget shows at once`() = runTest {
        val backend = Backend(
            json("""{"id":"ship","x":14,"y":0,"w":12,"h":12,"version":"w1","needsInput":true,"content":{"kind":"genui","render":{"genuiRender":1},"images":[],"form":{"mode":"background","state":"open"}}}"""),
        )
        val scope = CoroutineScope(StandardTestDispatcher(testScheduler) + SupervisorJob())
        val source = AutomatonCanvasSource("au1", backend, scope)
        source.refresh()
        advanceUntilIdle()
        assertEquals(listOf("ship"), source.canvas.value.needingInput.map { it.id })
        val answer = source.submit("ship", "s1", "go", buildJsonObject { put("track", "beta") })
        assertTrue(answer is FormAnswer.Taken)
        assertEquals("w1", (backend.bodies.single()["version"] as kotlinx.serialization.json.JsonPrimitive).content)
        assertTrue(source.canvas.value.needingInput.isEmpty())
        assertEquals("w2", source.canvas.value.canvas.widgets.single().version)
        scope.coroutineContext[kotlinx.coroutines.Job]!!.cancel()
    }

    // Home

    @Test fun `home lists the automata after the bots, working only while a reply is pending`() {
        val agent = buildJsonObject {
            put("id", "a-bot"); put("workspaceId", "w"); put("version", "01"); put("status", "idle")
            put("parentAgentId", JsonNull); put("subtask", false); put("userVisible", true); put("title", JsonNull)
            put("unread", JsonNull); put("subtasks", JsonArray(emptyList())); put("createdAt", 1L); put("updatedAt", 2L)
        }
        val bot = buildJsonObject {
            put("id", "bot"); put("name", "Researcher"); put("version", "01"); put("orderKey", "1"); put("status", "active")
            put("kind", "personal"); put("isAdmin", false); put("editable", true); put("agent", agent)
        }
        val catalog = AgentCatalog().withBootstrap(WireDesktopBootstrap(bots = listOf(bot)))
        val automata = listOf(Automaton.parse(automaton("au1", pending = 3, avatar = "th"))!!, Automaton.parse(automaton("au2"))!!)
        val rows = AgentFeed.derive(catalog, automata = automata).rows.filterIsInstance<AgentFeedRow.Conversation>()
        assertEquals(listOf("a-bot", "ag-au1", "ag-au2"), rows.map { it.agentId })
        val captain = rows[1]
        assertEquals(ConversationKind.Automaton, captain.kind)
        assertEquals("au1", captain.automatonId)
        assertEquals("/v0/automata/au1/avatar", captain.picture)
        assertTrue(captain.working)
        assertFalse(rows[2].working)
        assertNull(rows[2].picture)
        assertEquals("au2", rows[2].seed)
    }
}
