package com.slopus.happy.ui.automata

import com.slopus.happy.connection.ByteSource
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.connection.TransportStream
import kotlinx.coroutines.delay
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap

/**
 * A Happy Cloud server in memory, as far as the whole app needs one to open an automaton from every place that leads to
 * one, and an ordinary task beside it: home, the automata and shares, the inbox, search, viewers, both conversations and
 * the canvas, with one direct message to forward from and one channel. No model is set up on it but the task's own. [offline] refuses every request; [automataFail] only the automata's list;
 * [automataAfter] holds that list back.
 */
class AutomataAppServer(private val now: Long) : Transport {
    @Volatile var offline = false
    @Volatile var automataFail = false
    @Volatile var automataAfter = 0L

    private val backend = AutomataFixtures.Backend(now)
    private val captain = AutomataFixtures.chat(now)
    private val sent = ConcurrentHashMap<String, List<String>>()

    private fun ok(text: String) = TransportResponse(200, mapOf("content-type" to "application/json"), text.toByteArray())
    private fun ok(value: JsonElement?) = if (value == null) missing() else ok(value.toString())
    private fun missing() = TransportResponse(404, mapOf("content-type" to "application/json"), """{"error":"Not found.","code":"not_found"}""".toByteArray())
    private fun refused(words: String) = TransportResponse(400, mapOf("content-type" to "application/json"), """{"error":"$words","code":"invalid_request"}""".toByteArray())

    override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
        if (offline) throw IOException("offline")
        delay(40)
        val route = path.substringBefore('?')
        val asked = body?.takeIf { it.isNotEmpty() }?.let { runCatching { Json.parseToJsonElement(it.decodeToString()).jsonObject }.getOrNull() } ?: JsonObject(emptyMap())
        val canvas = "/v0/automata/${AutomataFixtures.CAPTAIN}/canvas"
        return when {
            route == "/v0/health" -> ok(HEALTH)
            route == "/v0/config" -> ok("""{"config":{"node":{"name":"Acme","avatar":null}}}""")
            route == "/v0/bootstrap/desktop" -> ok(bootstrap())
            route == "/v0/members" -> ok("""{"members":[{"accountId":"a1","userId":"$ME","name":"You","owner":true},{"accountId":"a2","userId":"$ADA","name":"Ada Park"},{"accountId":"a3","userId":"$BEN","name":"Ben Ortiz"}]}""")
            route == "/v0/permissions" -> ok("""{"granted":["content.write"],"owner":true,"teams":[]}""")
            route == "/v0/teams" -> ok("""{"teams":[]}""")
            route == "/v0/automata" -> {
                delay(automataAfter)
                if (automataFail) TransportResponse(500, body = "{}".toByteArray())
                else ok("""{"automata":${JsonArray(AutomataFixtures.automataWire(now, pending = false))}}""")
            }
            route == "/v0/shares" && method == "GET" -> ok(
                """{"shares":[{"item":"automaton:${AutomataFixtures.SCOUT}","title":"Market Scout","byUserId":"$ADA","at":${now - 60_000},"new":true,"agentId":"${AutomataFixtures.SCOUT_AGENT}","canShare":false}]}""",
            )
            route == "/v0/shares" -> ok("""{"shared":[],"granted":[]}""")
            route == "/v0/shares/seen" -> ok("{}")
            route == "/v0/inbox" -> ok(
                """{"unread":1,"entries":[{"id":"i1","kind":"mention","actor":{"kind":"user","id":"$ADA"},"conversation":{"kind":"agent","agentId":"${AutomataFixtures.CAPTAIN_AGENT}","taskId":null,"botId":null,"automatonId":"${AutomataFixtures.CAPTAIN}"},"messageId":null,"emoji":null,"excerpt":"Can you pick the Android track?","createdAt":${now - 90_000},"readAt":null}],"nextBefore":null}""",
            )
            route == "/v0/inbox/read" -> ok("""{"unread":0}""")
            route == "/v0/search" -> ok(
                """{"results":[{"type":"automaton","key":"automaton:${AutomataFixtures.CAPTAIN}","rank":1,"automatonId":"${AutomataFixtures.CAPTAIN}","name":"Release Captain","username":"release-captain","archived":false,"agentId":"${AutomataFixtures.CAPTAIN_AGENT}"}]}""",
            )
            route.startsWith("/v0/viewers/streams/") && method == "PUT" -> ok(viewers(asked))
            route == canvas -> ok(backend.wire)
            route.startsWith("$canvas/widgets/") -> {
                val widget = route.removePrefix("$canvas/widgets/").substringBefore('/')
                when (route.substringAfterLast('/')) {
                    "html" -> ok(AutomataFixtures.HTML)
                    "file" -> ok(AutomataFixtures.CHANGELOG)
                    "form" -> backend.submitForm(AutomataFixtures.CAPTAIN, widget, asked).let { (status, answer) -> TransportResponse(status, body = answer.toString().toByteArray()) }
                    else -> ok(backend.widgetJson(widget)?.let { JsonObject(mapOf("widget" to it)) })
                }
            }
            route.startsWith("/v0/automata/") && route.endsWith("/canvas") -> ok("""{"version":"c0","unit":24,"base":{"x0":0,"y0":0,"w12":12,"h16":16},"widgets":[],"arrows":[]}""")
            route.startsWith("/v0/activities/") -> ok(backend.activity(route.removePrefix("/v0/activities/")))
            route == "/v0/messaging/channels" -> ok("""{"channels":[$DM_JOINED${dmMessage()}},$PLANS_JOINED${plansMessages().last()}}],"cursor":"c0"}""")
            route == "/v0/messaging/channels/$PLANS" -> ok("""$PLANS_JOINED${plansMessages().last()}}""")
            route == "/v0/messaging/channels/$PLANS/members" -> ok("""{"members":[{"userId":"$ME","role":"member","joinedAt":1},{"userId":"$ADA","role":"member","joinedAt":1}]}""")
            route == "/v0/messaging/channels/$PLANS/messages" && method == "GET" -> ok("""{"messages":[${plansMessages().joinToString(",")}],"referencedMessages":[],"nextBeforeSeq":null,"nextAfterSeq":null,"linkPreviews":[],"cursor":"c0"}""")
            route == "/v0/messaging/channels/$PLANS/read" -> ok("""{"read":{"readSeq":4,"lastSeq":4,"unread":0,"mentions":0,"markedUnread":false,"updatedAt":$now}}""")
            route.startsWith("/v0/messaging/channels/$PLANS/files/") -> picture(route.substringAfterLast('/'))?.let { TransportResponse(200, mapOf("content-type" to "image/png", "content-length" to "${it.size}"), it) } ?: missing()
            route == "/v0/messaging/channels/$DM" -> ok("""$DM_JOINED${dmMessage()}}""")
            route == "/v0/messaging/channels/$DM/members" -> ok("""{"members":[{"userId":"$ME","role":"member","joinedAt":1},{"userId":"$ADA","role":"member","joinedAt":1}]}""")
            route == "/v0/messaging/channels/$DM/messages" && method == "GET" -> ok("""{"messages":[${dmMessage()}],"referencedMessages":[],"nextBeforeSeq":null,"nextAfterSeq":null,"linkPreviews":[],"cursor":"c0"}""")
            route == "/v0/messaging/channels/$DM/read" -> ok("""{"read":{"readSeq":1,"lastSeq":1,"unread":0,"mentions":0,"markedUnread":false,"updatedAt":$now}}""")
            route.startsWith("/v0/agents/") -> agent(method, route.removePrefix("/v0/agents/").substringBefore('/'), route.substringAfterLast('/'), path, asked)
            else -> missing()
        }
    }

    private suspend fun agent(method: String, id: String, what: String, path: String, asked: JsonObject): TransportResponse {
        val automaton = id == AutomataFixtures.CAPTAIN_AGENT || id == AutomataFixtures.SCOUT_AGENT
        return when (what) {
            "send" -> {
                // As hc-api's `checked_mode`: only an automaton's agent runs without the sender's mode.
                if (!automaton && asked["mode"] == null) return refused("Pass `mode`.")
                // A forward's framing first, then the sender's own words, as happy-cluster writes them.
                val said = (asked["text"] as? JsonPrimitive)?.content.orEmpty()
                val forward = asked["forward"] != null
                val content = listOfNotNull(FRAMED.takeIf { forward }, """{"type":"text","text":${JsonPrimitive(said)}}""".takeIf { said.isNotBlank() || !forward })
                val answers = (asked["replyToId"] as? JsonPrimitive)?.content
                val metadata = if (answers != null) """{"userId":"$ME","replyTo":${replied(id, answers) ?: return TransportResponse(409, body = """{"error":"The message you're replying to was deleted.","code":"reply_deleted"}""".toByteArray())}}""" else if (!forward) "{}" else """{"userId":"$ME","quotedBlocks":1,"forwarded":{"from":{"authorUserId":"$ADA","agent":null,"createdAt":${now - 200_000},"channelId":null,"messageId":null},"text":"$DM_WORDS","blocks":1}}"""
                val message = """{"id":${asked["id"]},"role":"user","createdAt":${System.currentTimeMillis()},"status":"accepted","delivery":"steer","mode":null,"runId":null,"metadata":$metadata,"content":[${content.joinToString(",")}]}"""
                sent.merge(id, listOf(message)) { a, b -> a + b }
                ok("""{"message":$message,"runId":null}""")
            }
            "bootstrap" -> if (id == AutomataFixtures.CAPTAIN_AGENT) captain(method, path, null, RequestCategory.Query) else ok(
                """{"agent":${agentJson(id, if (id == TASK_AGENT) "Fix the checkout total" else "Market Scout")},"mode":${if (id == TASK_AGENT) """{"providerId":"codex","modelId":"m","effort":"low","permissionMode":"auto"}""" else "null"},"draft":{"value":null,"updatedAt":null},"pending":[]}""",
            )
            "messages" -> {
                val page = if (id == AutomataFixtures.CAPTAIN_AGENT) captain(method, path, null, RequestCategory.Query).body.decodeToString() else page(id)
                val mine = sent[id].orEmpty()
                val whole = Json.parseToJsonElement(page).jsonObject
                val runs = (whole["runs"] as? JsonArray).orEmpty() + mine.mapIndexed { i, m -> Json.parseToJsonElement("""{"id":"sent-$i","status":"completed","startedAt":$now,"messages":[$m]}""") }
                ok(JsonObject(whole + ("runs" to JsonArray(runs))))
            }
            // A form in the chat, taken as answered; the chat shows the answer it hears back.
            "form" -> ok("""{"form":{"mode":"background","state":"submitted","submission":{"element":${asked["element"]},"values":${asked["values"]},"userId":"$ME","at":$now}}}""")
            "draft" -> ok("""{"draft":{"value":null,"updatedAt":null}}""")
            "read" -> ok("{}")
            else -> missing()
        }
    }

    /** What message [answered] of agent [id]'s chat says, as `metadata.replyTo`: its words, an automaton's replies. */
    private suspend fun replied(id: String, answered: String): String? {
        val page = Json.parseToJsonElement(agent("GET", id, "messages", "/v0/agents/$id/messages", JsonObject(emptyMap())).body.decodeToString()).jsonObject
        val message = (page["runs"] as? JsonArray).orEmpty().flatMap { (it.jsonObject["messages"] as? JsonArray).orEmpty() }.map { it.jsonObject }.firstOrNull { (it["id"] as? JsonPrimitive)?.content == answered } ?: return null
        val name = when (id) { AutomataFixtures.CAPTAIN_AGENT -> "Release Captain"; AutomataFixtures.SCOUT_AGENT -> "Market Scout"; else -> null }
        val blocks = (message["content"] as? JsonArray).orEmpty().map { it.jsonObject }
        val replies = blocks.mapNotNull { ((it["arguments"] as? JsonObject)?.get("text") as? JsonPrimitive)?.content }
        val said = if (name != null && replies.isNotEmpty()) replies else blocks.mapNotNull { (it["text"] as? JsonPrimitive)?.content?.takeIf { _ -> (it["type"] as? JsonPrimitive)?.content == "text" } }
        val agent = if ((message["role"] as? JsonPrimitive)?.content == "agent") """{"agentId":"$id","ownerUserId":"$ADA","name":${name?.let { "\"$it\"" }}}""" else "null"
        return """{"messageId":"$answered","from":{"authorUserId":"${if (agent == "null") ME else ADA}","agent":$agent,"createdAt":${message["createdAt"]}},"text":${JsonPrimitive(said.joinToString("\n\n"))},"blocks":0}"""
    }

    /** The one message of the direct message with Ada, to forward into an agent's conversation. */
    private fun dmMessage() = """{"id":"dm-1","channelId":"$DM","seq":1,"authorUserId":"$ADA","kind":"user","text":"$DM_WORDS","mentions":[],"status":"active","createdAt":${now - 200_000},"editedAt":null,"version":"v1","attachments":[],"embeds":[],"replyToId":null,"forwardedFrom":null}"""

    /** The channel's: words, code and a table wider than a phone, an album, and her own last words, to swipe over. */
    private fun plansMessages(): List<String> {
        fun message(seq: Int, author: String, words: String, files: String = "") =
            """{"id":"plans-$seq","channelId":"$PLANS","seq":$seq,"authorUserId":"$author","kind":"user","text":${JsonPrimitive(words)},"mentions":[],"status":"active","createdAt":${now - 300_000 + seq * 1_000},"editedAt":null,"version":"v1","attachments":[$files],"embeds":[],"replyToId":null,"forwardedFrom":null}"""
        val album = PICTURES.keys.joinToString(",") { """{"digest":"$it","name":"$it.png","mime":"image/png","size":${picture(it)!!.size},"kind":"photo","photo":{"width":240,"height":180}}""" }
        return listOf(
            message(1, ADA, "```sh\nscout watch --city berlin --every 6h --notify plans --format table --limit 40\n```"),
            message(2, ADA, "| Company | Founded | Team | Funding | City |\n|---|---|---|---|---|\n| Northlight | 2026 | 9 | 4.2M seed | Berlin |\n| Kestrel Labs | 2025 | 14 | 11M series A | Hamburg |"),
            message(3, ADA, "", album),
            message(4, ME, "Shall we ship on Monday?"),
        )
    }

    /** A plain picture, one colour each. */
    private fun picture(digest: String): ByteArray? = PICTURES[digest]?.let { color ->
        val bitmap = android.graphics.Bitmap.createBitmap(240, 180, android.graphics.Bitmap.Config.ARGB_8888).apply { eraseColor(color.toInt()) }
        java.io.ByteArrayOutputStream().also { bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
    }

    private fun page(id: String): String {
        fun user(m: String, at: Long, words: String) =
            """{"id":"$m","role":"user","createdAt":$at,"status":"accepted","delivery":"queue","mode":null,"runId":null,"metadata":{},"content":[{"type":"text","text":${JsonPrimitive(words)}}]}"""
        fun agent(m: String, at: Long, blocks: String) = """{"id":"$m","role":"agent","createdAt":$at,"metadata":{},"content":[$blocks]}"""
        fun reply(call: String, words: String) = """{"type":"tool_call","id":"$call","name":"automaton_reply","status":"completed","arguments":{"text":${JsonPrimitive(words)}}}"""
        fun run(messages: String) = """{"runs":[{"id":"run-$id","status":"completed","startedAt":${now - 400_000},"endedAt":${now - 340_000},"reason":"completed","messages":[$messages]}],"hasMore":false}"""
        if (id == AutomataFixtures.SCOUT_AGENT) return run(
            user("s1", now - 400_000, "Watch for new competitors in Berlin.") + "," + agent("s2", now - 395_000,
                """{"type":"text","text":"Hidden: words outside a reply."},{"type":"tool_call","id":"c1","name":"automaton_reply","status":"completed","arguments":{"text":"Watching. I need a **Crunchbase key** to go further."}}""") + "," + agent("s3", now - 390_000, reply("c2", LONG)) + "," +
                agent("s4", now - 385_000, reply("c3", "That's everything for today.")) + "," + user("s5", now - 380_000, "Thanks!") + "," +
                agent("s6", now - 375_000, reply("c4", "Any time.")),
        )
        return run(
            user("t1", now - 400_000, "The checkout total is wrong when a coupon is applied. Can you fix it?") + "," + agent("t2", now - 395_000,
                """{"type":"reasoning","text":"Find where the coupon is applied."},{"type":"tool_call","id":"b1","name":"Bash","status":"completed","arguments":{"command":"rg applyCoupon src"}},{"type":"text","text":"The coupon was taken off **after** tax. I moved it before tax and added a test."}"""),
        )
    }

    private fun agentJson(id: String, title: String) =
        """{"id":"$id","rootAgentId":"$id","parentAgentId":null,"status":"idle","version":"v1","title":"$title","titleStatus":"ready","createdAt":${now - 500_000},"updatedAt":${now - 340_000},"userVisible":true,"subtasks":[]}"""

    private fun bootstrap() = """{"profile":{"userId":"$ME"},"projects":[],"bots":[],
        "tasks":[{"id":"task-checkout","name":"Fix the checkout total","status":"active","version":"v1","agent":${agentJson(TASK_AGENT, "Fix the checkout total")}}],
        "taskMemberships":[{"taskId":"task-checkout","orderKey":"1"}],"health":$HEALTH,
        "teammates":[{"id":"$ME","name":"You"},{"id":"$ADA","name":"Ada Park"},{"id":"$BEN","name":"Ben Ortiz"}],"cursor":"c0"}"""

    /** Ada is on whatever the person has open, and Ben was a few minutes ago. */
    private fun viewers(asked: JsonObject): String {
        val here = """[{"userId":"$ADA","here":true,"lastSeenAt":${System.currentTimeMillis()}},{"userId":"$BEN","here":false,"lastSeenAt":${System.currentTimeMillis() - 240_000}}]"""
        return """{"targets":[${(asked["targets"] as? JsonArray).orEmpty().joinToString(",") { """{"target":$it,"viewers":$here}""" }}]}"""
    }

    override suspend fun stream(path: String, credential: String, headers: Map<String, String>, silenceMillis: Long): TransportStream {
        if (offline) throw IOException("offline")
        var step = 0
        return TransportStream.open(object : ByteSource {
            private fun chunk(text: String) = text.toByteArray().let { "${it.size.toString(16)}\r\n".toByteArray() + it + "\r\n".toByteArray() }

            override suspend fun read(): ByteArray = when (step++) {
                0 -> "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\n\r\n".toByteArray()
                1 -> chunk("event: hello\ndata: {\"cursor\":\"c0\",\"gap\":false,\"resumed\":true,\"daemonId\":\"d1\",\"streamId\":\"${java.util.UUID.randomUUID()}\"}\n\n")
                else -> {
                    repeat(10) { delay(500); if (offline) throw IOException("offline") }
                    chunk(":\n\n")
                }
            }

            override fun close() {}
        })
    }

    override suspend fun close() {}

    companion object {
        /** A long reply: paragraphs, a list, a table wider than a phone, a quote, code and struck words. */
        private const val LONG = "## Berlin, this week\n\nThree companies are new since Monday. Two of them sell to the same teams we do, and one has already hired away an engineer who used to maintain the open-source client that most of our early customers started with.\n\n1. **Northlight** raised a seed round and opened a waitlist.\n2. **Kestrel Labs** ships a desktop app; ~~no mobile~~ mobile is in beta.\n3. **Fernweg** is still two people and a landing page.\n\n| Company | Founded | Team | Funding | What they say they do |\n|---|---|---|---|---|\n| Northlight | 2026 | 9 | 4.2M seed | Shared agents for product teams |\n| Kestrel Labs | 2025 | 14 | 11M series A | A desktop for coding agents |\n\n> We think every team will have more agents than people.\n\nI check them with `scout watch --city berlin`:\n\n```sh\nscout watch --city berlin --every 6h\n```"
        const val INSTANCE = "acmeautomatafixture00001"
        const val ME = "u1"
        private const val ADA = "u2"
        private const val BEN = "u3"
        const val TASK_AGENT = "agent-checkout"
        private const val DM = "dm-ada"
        private const val DM_WORDS = "The store listing still shows last month's screenshots."
        private const val DM_JOINED = """{"channel":{"id":"$DM","kind":"dm","name":null,"topic":"","visibility":"private","dmUserIds":["$ME","$ADA"],"createdBy":"$ADA","createdAt":1,"updatedAt":1,"archivedAt":null,"lastSeq":1,"lastMessageAt":1,"memberCount":2,"version":"v1"},"membership":{"role":"member","joinedAt":1,"notify":"all"},"read":{"readSeq":1,"lastSeq":1,"unread":0,"mentions":0,"markedUnread":false,"updatedAt":1},"lastMessage":"""
        const val PLANS = "channel-plans"
        private const val PLANS_JOINED = """{"channel":{"id":"$PLANS","kind":"channel","name":"plans","topic":"","visibility":"public","dmUserIds":null,"createdBy":"$ADA","createdAt":1,"updatedAt":1,"archivedAt":null,"lastSeq":4,"lastMessageAt":2,"memberCount":2,"version":"v1"},"membership":{"role":"member","joinedAt":1,"notify":"all"},"read":{"readSeq":4,"lastSeq":4,"unread":0,"mentions":0,"markedUnread":false,"updatedAt":1},"lastMessage":"""
        private val PICTURES = linkedMapOf("harbor" to 0xFF2F6F9F, "meadow" to 0xFF5C9A4B, "brick" to 0xFFB5533C)
        private const val FRAMED = """{"type":"text","text":"[Forwarded message, written elsewhere by Ada Park.]\\n> $DM_WORDS\\n[End of the forwarded message.]"}"""
        private const val HEALTH = """{"ready":true,"version":{"protocol":30,"daemon":"1.0"},"instanceId":"$INSTANCE","capabilities":{"forms":true,"shares":true,"inbox":true,"search":true,"searchV2":true,"messageWindow":true,"channelReplies":true,"channelForwards":true,"agentForwards":true,"agentMessageForwards":true,"agentReplies":true}}"""
    }
}
