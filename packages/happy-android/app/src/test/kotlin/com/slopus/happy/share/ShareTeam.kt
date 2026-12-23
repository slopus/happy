package com.slopus.happy.share

import com.slopus.happy.connection.ByteSource
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.connection.TransportStream
import com.slopus.happy.messaging.Channel
import com.slopus.happy.messaging.ChannelKind
import com.slopus.happy.messaging.ChannelMessage
import com.slopus.happy.messaging.ChannelRole
import com.slopus.happy.messaging.ChannelVisibility
import com.slopus.happy.messaging.JoinedChannel
import com.slopus.happy.messaging.Membership
import com.slopus.happy.messaging.MessagingList
import com.slopus.happy.messaging.MessagingSource
import com.slopus.happy.messaging.NotifyLevel
import com.slopus.happy.messaging.ReadState
import com.slopus.happy.messaging.toJson
import kotlinx.coroutines.awaitCancellation
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import java.net.URLDecoder
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList

/**
 * A Happy Cloud server in memory, for the whole app over it: Sam's channel,
 * a direct message, a bot and a task, their messages, uploads and sends. It
 * leans on nothing of the tests', so a debug build can run on it too.
 */
internal class ShareTeam : Transport {
    /** What was posted to a channel or sent to an agent, by where. */
    val posted = CopyOnWriteArrayList<Pair<String, JsonObject>>()
    /** Every file uploaded: its name and its bytes. */
    val uploads = CopyOnWriteArrayList<Pair<String, ByteArray>>()
    /** Each agent's draft, as it was last saved. */
    val drafts = ConcurrentHashMap<String, String>()
    @Volatile var refusesDrafts = false
    /** Each agent's one run of history, as JSON. */
    val history = ConcurrentHashMap<String, String>()
    /** What an agent's message reads once forwarded, by its ID; one not here was deleted. */
    val forwardable = ConcurrentHashMap<String, String>()
    private val parts = ConcurrentHashMap<String, ByteArray>()
    private val now = System.currentTimeMillis()

    private fun said(channel: String, id: String, seq: Long, author: String, text: String, minutesAgo: Long) =
        ChannelMessage(id = id, channelId = channel, seq = seq, authorUserId = author, text = text, createdAt = now - minutesAgo * 60_000)

    val messages = ConcurrentHashMap(
        mapOf(
            "general" to listOf(said("general", "m1", 1, "ann", "We ship on Thursday.", 14), said("general", "m2", 2, "sam", "Got it.", 12)),
            "dm-ann" to listOf(said("dm-ann", "d1", 1, "ann", "Can you look at the draft?", 40)),
        ),
    )

    private fun joined(id: String, kind: ChannelKind, name: String?, people: List<String>): JoinedChannel {
        val all = messages[id].orEmpty()
        val last = all.lastOrNull()
        val seq = last?.seq ?: 0
        return JoinedChannel(
            Channel(id, kind, name, visibility = if (kind == ChannelKind.Dm) ChannelVisibility.Private else ChannelVisibility.Public, lastSeq = seq, lastMessageAt = last?.createdAt, version = "v1", dmUserIds = people),
            Membership(ChannelRole.Member, notify = NotifyLevel.All, notifyInherited = false), ReadState(seq, seq), last,
        )
    }

    private fun list() = listOf(joined("general", ChannelKind.Channel, "general", emptyList()), joined("dm-ann", ChannelKind.Dm, null, listOf("sam", "ann")))

    override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
        val route = path.substringBefore('?')
        fun sent() = Json.parseToJsonElement(body!!.decodeToString()) as JsonObject
        return when {
            route == "/v0/health" -> ok(HEALTH)
            route == "/v0/config" -> ok(CONFIG)
            route == "/v0/bootstrap/desktop" -> ok(BOOTSTRAP)
            route == "/v0/profile" -> ok("""{"profile":{"userId":"sam","name":"Sam Reed","email":"sam@example.com"}}""")
            route == "/v0/onboarding" -> ok("""{"finished":true,"gates":[],"steps":{}}""")
            route == "/v0/permissions" -> ok("""{"owner":false,"granted":["content.write"],"known":["content.write"]}""")
            route == "/v0/messaging/channels" -> ok(MessagingSource.toJson(MessagingList(available = true, channels = list(), loaded = true)).toString())
            route.startsWith("/v0/messaging/channels/") -> channel(method, path, route.removePrefix("/v0/messaging/channels/"), body, headers)
            route.endsWith("/bootstrap") -> agentId(route).let { ok("""{"agent":${agent(it)},"mode":$MODE,"draft":${drafts[it] ?: NO_DRAFT},"pending":[]}""") }
            route.startsWith("/v0/agents/") && route.endsWith("/messages") -> ok("""{"runs":[${history[agentId(route)].orEmpty()}],"hasMore":false}""")
            route.startsWith("/v0/agents/") && "/attachments/" in route && method == "PUT" -> {
                val name = URLDecoder.decode(path.substringAfter("name=").substringBefore('&'), "UTF-8")
                uploads += name to body!!
                ok("""{"attachment":{"id":"${route.substringAfterLast('/')}","name":${JsonPrimitive(name)},"mimeType":"${headers["Content-Type"]}","size":${body.size}}}""", 201)
            }
            route.startsWith("/v0/agents/") && route.endsWith("/send") -> {
                posted += agentId(route) to sent()
                ok("{}")
            }
            route.startsWith("/v0/agents/") && route.endsWith("/draft") -> {
                if (refusesDrafts) return TransportResponse(503, JSON, """{"error":"Later.","code":"unavailable"}""".toByteArray())
                if (method == "PUT") sent().let { drafts[agentId(route)] = """{"value":${it["draft"]},"updatedAt":${it["updatedAt"]}}""" }
                ok("""{"draft":${drafts[agentId(route)] ?: NO_DRAFT}}""")
            }
            else -> TransportResponse(404, JSON, """{"error":"Not found.","code":"not_found"}""".toByteArray())
        }
    }

    private fun channel(method: String, path: String, rest: String, body: ByteArray?, headers: Map<String, String>): TransportResponse {
        val id = rest.substringBefore('/')
        val under = rest.substringAfter('/', "")
        val chat = list().firstOrNull { it.id == id } ?: return TransportResponse(404, JSON, "{}".toByteArray())
        return when {
            under.isEmpty() -> ok((MessagingSource.toJson(MessagingList(channels = listOf(chat)))["channels"] as JsonArray).single().toString())
            under == "members" -> ok("""{"members":[{"userId":"sam","role":"member"},{"userId":"ann","role":"admin"}]}""")
            under == "read" -> ok("""{"read":{"readSeq":${chat.read.lastSeq},"lastSeq":${chat.read.lastSeq},"updatedAt":5}}""")
            under == "messages" && method == "GET" -> ok(JsonObject(mapOf("messages" to JsonArray(messages[id].orEmpty().map { it.toJson() }), "referencedMessages" to JsonArray(emptyList()))).toString())
            under == "messages" && method == "POST" -> {
                val sent = Json.parseToJsonElement(body!!.decodeToString()) as JsonObject
                posted += id to sent
                val fromAgent = (sent["forward"] as? JsonObject)?.takeIf { "agentId" in it }?.get("messageId").text
                if (fromAgent != null && !forwardable.containsKey(fromAgent)) return TransportResponse(404, JSON, """{"error":"Not found.","code":"not_found"}""".toByteArray())
                val before = messages[id].orEmpty()
                val forward = (sent["forward"] as? JsonObject)?.let { f -> messages.values.flatten().firstOrNull { it.id == f["messageId"].text } }
                val seq = (before.lastOrNull()?.seq ?: 0) + 1
                val made = ChannelMessage(id = sent["id"].text ?: "s$seq", channelId = id, seq = seq, authorUserId = "sam", text = fromAgent?.let(forwardable::get) ?: forward?.text ?: sent["text"].text.orEmpty(), createdAt = System.currentTimeMillis(),
                    forwardedFrom = fromAgent?.let { com.slopus.happy.messaging.ForwardedFrom("sam", com.slopus.happy.messaging.MessageAgent(null, "sam"), now) })
                messages[id] = before + made
                val written = JsonObject(made.toJson() + listOfNotNull(sent["attachments"]?.let { list -> "attachments" to JsonArray((list as JsonArray).mapNotNull { files[(it as? JsonObject)?.get("digest").text ?: it.text] }) }))
                ok(JsonObject(mapOf("message" to written, "referencedMessages" to JsonArray(emptyList()))).toString())
            }
            under.startsWith("uploads/") -> upload(path, under.removePrefix("uploads/"), body ?: ByteArray(0), headers)
            else -> TransportResponse(404, JSON, "{}".toByteArray())
        }
    }

    private val files = ConcurrentHashMap<String, JsonElement>()

    private fun upload(path: String, encoded: String, body: ByteArray, headers: Map<String, String>): TransportResponse {
        val digest = URLDecoder.decode(encoded.substringBefore('/').substringBefore('?'), "UTF-8")
        if (encoded.contains("/poster")) return ok("""{"file":${files[digest]}}""")
        val total = headers["Content-Range"]?.substringAfterLast('/')?.toLong() ?: body.size.toLong()
        val held = parts.merge(digest, body) { a, b -> a + b }!!
        if (held.size < total) {
            val received = if (held.isEmpty()) "" else "[0,${held.size - 1}]"
            return ok("""{"upload":{"digest":"$digest","received":[$received],"total":$total}}""", 202)
        }
        val name = URLDecoder.decode(path.substringAfter("name=").substringBefore('&'), "UTF-8")
        uploads += name to held
        val type = headers["Content-Type"].orEmpty()
        val kind = if (type.startsWith("image/")) """"kind":"photo","photo":{"width":40,"height":30}""" else """"kind":"document","document":{}"""
        files[digest] = Json.parseToJsonElement("""{"digest":"$digest","name":${JsonPrimitive(name)},"mime":"$type","size":${held.size},$kind}""")
        return ok("""{"file":${files[digest]}}""")
    }

    override suspend fun stream(path: String, credential: String, headers: Map<String, String>, silenceMillis: Long): TransportStream {
        var step = 0
        return TransportStream.open(object : ByteSource {
            override suspend fun read(): ByteArray = when (step++) {
                0 -> "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\n\r\n".toByteArray()
                1 -> HELLO.toByteArray().let { "${it.size.toString(16)}\r\n".toByteArray() + it + "\r\n".toByteArray() }
                else -> awaitCancellation()
            }

            override fun close() {}
        })
    }

    override suspend fun close() {}

    private fun ok(body: String, status: Int = 200) = TransportResponse(status, JSON, body.toByteArray())
    private fun agentId(route: String) = route.removePrefix("/v0/agents/").substringBefore('/')
    private val JsonElement?.text: String? get() = (this as? JsonPrimitive)?.contentOrNull

    companion object {
        private val JSON = mapOf("content-type" to "application/json")
        private const val NO_DRAFT = """{"value":null,"updatedAt":null}"""
        private const val HELLO = "event: hello\ndata: {\"cursor\":\"c0\",\"gap\":false,\"resumed\":true,\"daemonId\":\"d1\"}\n\n"
        private const val HEALTH = """{"ready":true,"version":{"protocol":30,"daemon":"1.0"},"instanceId":"k3v9q2x7m4p8r1t6w5y0z2ab",
            "capabilities":{"channelReplies":true,"channelForwards":true,"agentForwards":true,"agentMessageForwards":true,"agentReplies":true,"messageWindow":true}}"""
        private const val MODE = """{"providerId":"codex","modelId":"openai/gpt-6.2-sol","effort":"medium","serviceTier":null,"permissionMode":"auto"}"""
        private const val CONFIG = """{"config":{"node":{"name":"Acme","avatar":null},
            "defaults":{"providerId":"codex","modelId":"openai/gpt-6.2-sol","permissionMode":"auto"},
            "models":{"openai/gpt-6.2-sol":{"name":"GPT-6.2 Sol","efforts":["low","medium","high"],"defaultEffort":"medium","serviceTiers":[]}},
            "providers":{"codex":{"type":"codex","enabled":true,"hidden":false,"models":[{"id":"openai/gpt-6.2-sol","enabled":true}]}}}}"""

        private fun agent(id: String) = """{"id":"$id","rootAgentId":"$id","workspaceId":"w$id","status":"idle","version":"v1","createdAt":1,"updatedAt":${System.currentTimeMillis() - 300_000},"userVisible":true,"subtasks":[]}"""
        private val BOOTSTRAP = """{"health":$HEALTH,"profile":{"userId":"sam"},"projects":[],
            "teammates":[{"id":"sam","name":"Sam Reed"},{"id":"ann","name":"Ann Lee"}],
            "bots":[{"id":"bot1","name":"Scout","status":"active","version":"v1","agent":${agent("scout")}}],
            "tasks":[{"id":"task1","name":"Plan the launch","status":"active","version":"v1","agent":${agent("launch")}}],
            "taskMemberships":[{"taskId":"task1","orderKey":"1"}],"cursor":"c0"}"""
    }
}
