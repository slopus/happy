package com.slopus.happy.ui.automata

import com.slopus.happy.automata.AutomataBackend
import com.slopus.happy.automata.CanvasSnapshot
import com.slopus.happy.automata.CanvasWidget
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.conversation.AgentRequest
import com.slopus.happy.shares.AutomatonInfo
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put

/**
 * Debug fixtures for automata, as iOS's `AutomataFixtures`: two automata
 * (Release Captain, a reply pending; Market Scout, blocked), a canvas with
 * every widget kind and every arrow shape, line, head and colour, the
 * activity its `activity` widget shows, and Release Captain's chat, whose
 * history holds what its display hides as well as what it shows.
 */
object AutomataFixtures {
    const val CAPTAIN = "auto-release"
    const val CAPTAIN_AGENT = "agent-release"
    const val SCOUT = "auto-scout"
    const val SCOUT_AGENT = "agent-scout"

    fun automata(now: Long, pending: Boolean): List<AutomatonInfo> = automataWire(now, pending).map { AutomatonInfo.parse(it)!! }

    /** The automata as `GET /v0/automata` lists them. */
    fun automataWire(now: Long, pending: Boolean): List<JsonObject> = listOf(
        json(
            """{"id":"$CAPTAIN","name":"Release Captain","username":"release-captain","agentId":"$CAPTAIN_AGENT",
            "status":{"state":"ongoing","title":"Shipping 2026.12.6","summary":"iOS is on TestFlight; waiting on the Android build.","status":{"label":"Building","icon":"hammer-outline"},"updatedAt":${now - 120_000}},
            ${if (pending) """"replyPending":{"since":${now - 14_000}},""" else ""}
            "canShare":true,"version":"v7","createdAt":${now - 86_400_000}}""",
        ),
        json(
            """{"id":"$SCOUT","name":"Market Scout","username":"market-scout","agentId":"$SCOUT_AGENT",
            "status":{"state":"blocked","title":"Needs a Crunchbase key","summary":"Paused until someone adds the key.","updatedAt":${now - 3_600_000}},
            "version":"v2","createdAt":${now - 172_800_000}}""",
        ),
    )

    /** A Gen UI form asking which track to ship to: open, so it needs input. */
    const val FORM_RENDER = """{"genuiRender":1,"compiler":"1.0.0","fallback":"Which track should Android go to?","root":"card","elements":{
      "card":{"type":"box","props":{"role":"card","gap":"blocks"},"children":["card.header","track","notes","card.actions"]},
      "card.header":{"type":"box","props":{"role":"header","direction":"row","gap":"inline","align":"start","justify":"between"},"children":["card.icon","card.heading"]},
      "card.icon":{"type":"icon","props":{"name":"rocket","role":"leading"}},
      "card.heading":{"type":"box","props":{"gap":"tight","grow":true},"children":["card.title"]},
      "card.title":{"type":"text","props":{"spans":[{"text":"Android is built. Where should it go?"}],"role":"title"}},
      "track":{"type":"input","props":{"name":"track","kind":"select","label":"Track","required":true,"multiple":false,"layout":"list",
        "options":[{"value":"internal","label":"Internal"},{"value":"beta","label":"Closed beta"},{"value":"production","label":"Production at 10%"}]}},
      "notes":{"type":"input","props":{"name":"notes","kind":"multiline","label":"Release notes","required":false,"placeholder":"Optional","maxLength":2000}},
      "card.actions":{"type":"box","props":{"role":"actions","direction":"row","gap":"inline","wrap":true},"children":["go"]},
      "go":{"type":"button","props":{"label":"Ship it","action":{"type":"submit"},"variant":"primary"}}}}"""

    /** A small status card: a pill, a figure and a bar. */
    const val CARD_RENDER = """{"genuiRender":1,"compiler":"1.0.0","fallback":"Crash-free users 99.7%, rollout 40%.","root":"card","elements":{
      "card":{"type":"box","props":{"role":"card","gap":"blocks"},"children":["card.header","value","bar"]},
      "card.header":{"type":"box","props":{"role":"header","direction":"row","gap":"inline","align":"start","justify":"between"},"children":["card.icon","card.heading","card.badge"]},
      "card.icon":{"type":"icon","props":{"name":"chart","role":"leading"}},
      "card.heading":{"type":"box","props":{"gap":"tight","grow":true},"children":["card.title"]},
      "card.title":{"type":"text","props":{"spans":[{"text":"Crash-free users"}],"role":"title"}},
      "card.badge":{"type":"pill","props":{"text":"Healthy","tone":"success"}},
      "value":{"type":"text","props":{"spans":[{"text":"99.7%"}],"role":"metric"}},
      "bar":{"type":"bar","props":{"value":0.4,"tone":"accent"}}}}"""

    /** The activity's card: where the Android build is. */
    const val ACTIVITY_RENDER = """{"genuiRender":1,"compiler":"1.0.0","fallback":"Bundling the Android release, 3 of 5 steps.","root":"card","elements":{
      "card":{"type":"box","props":{"gap":"blocks"},"children":["line","bar"]},
      "line":{"type":"text","props":{"spans":[{"text":"Bundling the release AAB: 3 of 5 steps."}],"role":"body"}},
      "bar":{"type":"bar","props":{"value":0.6,"tone":"accent"}}}}"""

    const val MARKDOWN = "## Release plan\n1. ~~iOS to TestFlight~~\n2. **Android to the internal track**\n3. Production at 10%, then 50%\n\nWatch crash-free users stay over 99.5%."

    const val HTML = """<!doctype html><html><body style="margin:0;font:15px sans-serif;background:#0b1020;color:#e6e9f2;display:grid;place-items:center;height:100vh">
<div style="text-align:center"><div style="font-size:42px;font-weight:700">195</div><div style="opacity:.7">TestFlight build</div>
<p><button onclick="n.textContent='Taps: '+(++c)">Count</button> <b id="n">Taps: 0</b></p></div><script>var c=0,n=document.getElementById("n")</script></body></html>"""

    fun canvas(): JsonObject = json(
        """{"version":"c1","unit":24,"base":{"x0":0,"y0":0,"w12":12,"h16":16},
        "widgets":[
          {"id":"plan","x":14,"y":0,"w":12,"h":9,"title":"Plan","version":"w1","content":{"kind":"markdown","text":${JsonPrimitive(MARKDOWN)}}},
          {"id":"ship","x":14,"y":11,"w":12,"h":13,"title":"Which track?","version":"w2","needsInput":true,"content":{"kind":"genui","render":$FORM_RENDER,"images":[],"form":{"mode":"background","state":"open"}}},
          {"id":"health","x":28,"y":0,"w":10,"h":7,"title":"Build health","version":"w3","content":{"kind":"genui","render":$CARD_RENDER,"images":[]}},
          {"id":"build","x":-14,"y":0,"w":12,"h":8,"title":"TestFlight","version":"w4","content":{"kind":"html","digest":"h1","size":${HTML.length}}},
          {"id":"notes","x":-14,"y":10,"w":12,"h":7,"title":"Changelog","version":"w5","content":{"kind":"file","digest":"f1","name":"CHANGELOG.md","mediaType":"text/markdown","size":48213}},
          {"id":"act","x":0,"y":18,"w":12,"h":8,"version":"w6","auto":true,"content":{"kind":"activity","activityId":"act-android"}},
          {"id":"done","x":14,"y":26,"w":12,"h":8,"version":"w7","auto":true,"content":{"kind":"activity","activityId":"act-done"}}
        ],
        "arrows":[
          {"id":"a-plan","from":{"widget":"base","side":"right","index":4},"to":{"widget":"plan","side":"left","index":4},"shape":"straight","line":"solid","width":2,"color":"accent","heads":"end","label":"plans"},
          {"id":"a-ship","from":{"widget":"base","side":"right","index":12},"to":{"widget":"ship","side":"left","index":5},"shape":"elbow","line":"dashed","width":2,"color":"chart-2","heads":"end","label":"asks"},
          {"id":"a-health","from":{"widget":"plan","side":"right","index":3},"to":{"widget":"health","side":"left","index":3},"shape":"curved","line":"dotted","width":3,"color":"chart-4","heads":"both"},
          {"id":"a-build","from":{"widget":"build","side":"right","index":4},"to":{"widget":"base","side":"left","index":4},"shape":"straight","line":"solid","width":1,"color":"muted","heads":"end"},
          {"id":"a-notes","from":{"widget":"notes","side":"right","index":3},"to":{"widget":"base","side":"left","index":12},"shape":"curved","line":"solid","width":2,"color":"text","heads":"none"},
          {"id":"a-act","from":{"widget":"base","side":"bottom","index":6},"to":{"widget":"act","side":"top","index":6},"shape":"elbow","line":"solid","width":2,"color":"chart-1","heads":"start","label":"delegates"},
          {"id":"a-done","from":{"widget":"act","side":"right","index":6},"to":{"widget":"done","side":"left","index":4},"shape":"elbow","line":"solid","width":2,"color":"text","heads":"end"}
        ]}""",
    )

    fun activity(now: Long): JsonObject = json(
        """{"id":"act-android","title":"Android release build","state":"ongoing","status":{"label":"Bundling"},"render":$ACTIVITY_RENDER,"images":[],"updatedAt":${now - 60_000}}""",
    )

    const val CHANGELOG = "# 2026.12.6\n\n- Automata on iOS and Android\n- Faster chat history\n"

    /**
     * The server, in memory: the canvas, and its form taken
     * once as happy-cluster takes it (`409` after, or for a version that
     * is no longer shown).
     */
    class Backend(private val now: Long) : AutomataBackend {
        private var canvas = canvas()
        val wire: JsonObject get() = synchronized(this) { canvas }

        override suspend fun canvas(automatonId: String): CanvasSnapshot? = if (automatonId == CAPTAIN) CanvasSnapshot.parse(canvas) else CanvasSnapshot()
        override suspend fun widget(automatonId: String, widgetId: String): CanvasWidget? = CanvasWidget.parse(widgetJson(widgetId))

        override suspend fun submitForm(automatonId: String, widgetId: String, body: JsonObject): Pair<Int, JsonElement?> = synchronized(this) { take(widgetId, body) }

        private fun take(widgetId: String, body: JsonObject): Pair<Int, JsonElement?> {
            val widget = widgetJson(widgetId) ?: return 404 to json("""{"error":"not_found"}""")
            val content = widget["content"]!!.jsonObject
            val form = content["form"]?.jsonObject ?: return 404 to json("""{"error":"not_found"}""")
            if ((form["state"] as? JsonPrimitive)?.content != "open") return 409 to buildJsonObject { put("form", form); put("widget", widget) }
            if ((widget["version"] as? JsonPrimitive)?.content != (body["version"] as? JsonPrimitive)?.content) return 409 to buildJsonObject { put("widget", widget) }
            val answered = buildJsonObject {
                put("mode", "background"); put("state", "submitted")
                put("submission", buildJsonObject { put("element", body["element"] ?: JsonNull); put("values", body["values"] ?: JsonObject(emptyMap())); put("userId", "u-steve"); put("at", now) })
            }
            val next = JsonObject(
                widget + mapOf(
                    "content" to JsonObject(content + ("form" to answered)),
                    "needsInput" to JsonPrimitive(false),
                    "version" to JsonPrimitive((widget["version"] as JsonPrimitive).content + "+"),
                ),
            )
            val widgets = (canvas["widgets"] as JsonArray).map { if ((it.jsonObject["id"] as JsonPrimitive).content == widgetId) next else it }
            canvas = JsonObject(canvas + ("widgets" to JsonArray(widgets)))
            return 200 to buildJsonObject { put("form", answered); put("widget", next) }
        }

        override suspend fun html(automatonId: String, widgetId: String): String = HTML
        override suspend fun file(automatonId: String, widgetId: String): ByteArray = CHANGELOG.toByteArray()
        override suspend fun media(automatonId: String, widgetId: String, index: Int): ByteArray = ByteArray(0)
        override suspend fun activity(activityId: String): JsonObject? = when (activityId) {
            "act-android" -> activity(now)
            // Ended: its card and the arrow to it aren't shown.
            "act-done" -> JsonObject(activity(now) + mapOf("id" to JsonPrimitive("act-done"), "state" to JsonPrimitive("completed"), "outcome" to JsonPrimitive("success")))
            else -> null
        }
        override suspend fun activityMedia(activityId: String, index: Int): ByteArray = ByteArray(0)

        @Synchronized
        fun widgetJson(id: String): JsonObject? =
            (canvas["widgets"] as JsonArray).map { it.jsonObject }.firstOrNull { (it["id"] as JsonPrimitive).content == id }
    }

    /** Release Captain's root agent's conversation: what its chat shows, and what it hides. */
    /** With [stickers], the reader's own sticker, one forwarded alone and one with a comment are there already. */
    fun chat(now: Long, stickers: Boolean = false): AgentRequest = { method, path, body, _ ->
        val route = path.substringBefore('?')
        when {
            method == "POST" && route.endsWith("/send") -> {
                val sent = body as JsonObject
                // A sticker or a forward comes back as the server stores it; words alone need no answer here.
                val stored = com.slopus.happy.ui.stickers.StickerFixtures.stored(sent)
                if (stored == null) ok("{}") else ok("""{"message":$stored}""")
            }
            route.endsWith("/bootstrap") -> ok(
                """{"agent":{"id":"$CAPTAIN_AGENT","workspaceId":"w1","status":"thinking","title":"Release Captain"},"mode":null,"draft":{"value":null,"updatedAt":null},"pending":[]}""",
            )
            route.endsWith("/messages") && "before=" !in path -> ok(page(now, stickers))
            else -> ok("{}")
        }
    }

    private fun page(now: Long, stickers: Boolean): String {
        val first = run(
            "r0", now - 900_000, now - 600_000,
            user("u0", now - 900_000, "Ship 2026.12.6 to both stores today, please."),
            agent(
                "m0", now - 898_000,
                """{"type":"reasoning","text":"The person wants a release. Start with iOS."}""",
                text("Hidden: the agent's own words outside automaton_reply."),
                call("l1", "automaton_log", """{"text":"Picked up the 2026.12.6 release"}"""),
                call("b1", "Bash", """{"command":"git fetch"}"""),
                call("l2", "automaton_log", """{"text":"Delegated the iOS build to a subtask on happy-mac-1"}"""),
                call("r1", "automaton_reply", """{"text":"On it. I'll build iOS first, then Android, and ask you before anything reaches production."}"""),
            ),
            agent(
                "m1", now - 610_000,
                call("l3", "automaton_log", """{"text":"TestFlight build 195 is ready to test"}"""),
                call("r2", "automaton_reply", """{"text":"**iOS 2026.12.6 (195)** is on TestFlight. The Android bundle is building now."}"""),
                com.slopus.happy.ui.stickers.StickerFixtures.tool("st1", com.slopus.happy.ui.stickers.StickerFixtures.wand),
            ),
        )
        val second = run(
            "r1", now - 300_000, null,
            user("u1", now - 300_000, "Great. Where does Android go once it's built?"),
            agent(
                "m2", now - 290_000,
                call("l4", "automaton_log", """{"text":"Waiting on the Android bundle"}"""),
                call("r3", "automaton_reply", """{"text":"Pick a track and I'll ship it as soon as the bundle is signed:"}"""),
                """{"type":"tool_call","id":"g1","name":"gen_ui","status":"completed","presentation":{"type":"gen_ui","document":$FORM_RENDER},"form":{"mode":"background","state":"open"}}""",
                call("r4", "automaton_reply", """{"text":""}"""),
            ),
            user("u2", now - 20_000, "Also post the changelog to the team channel."),
        )
        val sent = if (!stickers) null else run("r2", now - 15_000, null, *com.slopus.happy.ui.stickers.StickerFixtures.sentToAutomaton(now - 15_000).toTypedArray())
        return """{"runs":[${listOfNotNull(first, second, sent).joinToString(",")}],"hasMore":false}"""
    }

    private fun ok(text: String) = TransportResponse(200, body = text.toByteArray())

    private fun json(text: String): JsonObject = Json.parseToJsonElement(text).jsonObject

    private fun run(id: String, startedAt: Long, endedAt: Long?, vararg messages: String) =
        """{"id":"$id","status":"${if (endedAt == null) "running" else "completed"}","startedAt":$startedAt${endedAt?.let { ""","endedAt":$it,"reason":"completed"""" }.orEmpty()},"messages":[${messages.joinToString(",")}]}"""

    private fun user(id: String, at: Long, words: String) =
        """{"id":"$id","role":"user","createdAt":$at,"status":"accepted","delivery":"queue","mode":null,"runId":null,"metadata":{},"content":[${text(words)}]}"""

    private fun agent(id: String, at: Long, vararg blocks: String) =
        """{"id":"$id","role":"agent","createdAt":$at,"metadata":{},"content":[${blocks.joinToString(",")}]}"""

    private fun text(words: String) = """{"type":"text","text":${JsonPrimitive(words)}}"""

    private fun call(id: String, name: String, arguments: String) =
        """{"type":"tool_call","id":"$id","name":"$name","status":"completed","arguments":$arguments}"""
}
