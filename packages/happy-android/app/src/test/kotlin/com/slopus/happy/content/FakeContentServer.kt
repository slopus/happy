package com.slopus.happy.content

import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.FakeAgent
import com.slopus.happy.agent.Wire
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.connection.AgentConnectionException
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.documents.DocumentFixtures
import com.slopus.happy.documents.yjs.YDoc
import kotlinx.coroutines.CompletableDeferred
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.util.Base64
import java.util.concurrent.CopyOnWriteArrayList

/**
 * happy-cluster's tasks with content as the contract has them, over memory,
 * for the member [me]: `about` on a task and its agent, `/v0/tasks` that makes
 * one, and each kind's own routes by the agent's ID, with the same 404 for one
 * that isn't theirs and one that has none. Its tasks join what [rest]'s
 * bootstrap has, and its changes go out as events over [tell], a
 * [FakeAgent]'s stream where [rest] is one. A read's content is a fixture
 * document, or [todos].
 */
class FakeContentServer(private val me: String = Wire.USER, private val rest: Transport? = null) : Transport {
    /** A task, its agent [id]; [kind] and [format] as the wire has them, null for an ordinary one. */
    private class Held(
        val id: String, var kind: String?, var format: Long, var title: String?, val owner: String, var private: Boolean, var draft: Boolean,
        var writes: Boolean, var member: Boolean, var avatar: JsonObject? = null, var version: Int = 1, var hidden: Boolean = false,
    )

    private val held = LinkedHashMap<String, Held>()
    var todos: List<String> = emptyList()
    /** Of [todos], those done, and who else wrote some. */
    var done: Set<String> = emptySet()
    var authors: Map<String, String> = emptyMap()
    /** A document's content is what a new one's is: nothing. */
    var emptyDocuments = false
    @Volatile var flags: List<String> = listOf(DOCUMENTS_FEATURE_FLAG)
    /** Its bootstrap has the member's own tasks alone (`taskScope: "sidebar"`), and any other is read by itself. */
    var sidebar = false
    /** The kinds it offers, each with its format; null for a server that says nothing of them. */
    var kinds: List<Pair<String, Long>>? = ContentKind.entries.map { it.wire to it.format }
    /** What the member's role may do on the server. */
    var granted: List<String> = listOf("content.write")
    @Volatile var offline = false
    /** The next change is done, but its answer lost. */
    @Volatile var loseNextAnswer = false
    /** Refuses to read any agent, for a reason that says nothing of the agent. */
    @Volatile var refusesReads = false
    /** Makes and renames nothing. */
    @Volatile var refuses = false
    /** A read of content answers once this is, though it was read before. */
    @Volatile var slow: CompletableDeferred<Unit>? = null
    /** Every request to its own routes, `METHOD path`, and the bodies of the changes. */
    val calls = CopyOnWriteArrayList<String>()
    val bodies = CopyOnWriteArrayList<JsonObject>()

    private var cursor = 0
    var tell: (type: String, payload: JsonObject) -> Unit = { type, payload ->
        (rest as? FakeAgent)?.frames?.trySend(Wire.frame("c%05d".format(++cursor), type, payload))
    }

    @Synchronized fun put(
        kind: ContentKind?, id: String, title: String? = null, owner: String = me, private: Boolean = false, draft: Boolean = false, writes: Boolean = true,
        member: Boolean = true, avatar: JsonObject? = null, wire: Pair<String, Long>? = kind?.let { it.wire to it.format },
    ) {
        held[id] = Held(id, wire?.first, wire?.second ?: 0, title, owner, private, draft, writes, member, avatar)
    }

    /** A change made by someone else, told as the server tells it: with [told] off, one this phone hears nothing of; with [listed], one only the list of quests says. */
    @Synchronized fun change(id: String, title: String? = null, private: Boolean? = null, writes: Boolean? = null, told: Boolean = true, listed: Boolean = false) {
        val one = held.getValue(id)
        title?.let { one.title = it }
        private?.let { one.private = it }
        writes?.let { one.writes = it }
        one.version++
        if (listed) return tell("quests.changed", JsonObject(emptyMap()))
        if (!told) return
        if (reads(one)) updated("task", "task-$id", one, buildJsonObject {
            title?.let { put("name", it) }
            private?.let { put("private", it) }
            writes?.let { put("canEdit", it) }
        }) else tell("task.left", buildJsonObject { put("membership", Wire.membership("task-$id", "1")) })
    }

    /** A policy, or their leaving, keeps it from them: no event of its own says so. */
    @Synchronized fun hide(id: String, hidden: Boolean = true) { held.getValue(id).hidden = hidden }

    /** Its agent gives a task content, which it takes once, told [by] each of its events in that order. */
    @Synchronized fun become(id: String, kind: ContentKind, by: List<String> = listOf("agent", "task")) {
        val one = held.getValue(id)
        check(one.kind == null) { "once" }
        one.kind = kind.wire
        one.format = kind.format
        one.version++
        for (event in by) when (event) {
            "agent" -> updated("agent", id, one, buildJsonObject { put("about", about(one)) })
            "task" -> updated("task", "task-$id", one, buildJsonObject { put("about", about(one)) })
            "quests" -> tell("quests.changed", buildJsonObject { put("questId", id) })
            else -> error(event)
        }
    }

    @Synchronized fun remove(id: String) {
        held.remove(id)
        tell("task.deleted", buildJsonObject { put("taskId", "task-$id") })
    }

    @Synchronized fun titleOf(id: String) = held[id]?.title
    @Synchronized fun privateOf(id: String) = held[id]?.private
    @Synchronized fun agents(): List<String> = held.keys.toList()

    private fun updated(of: String, id: String, one: Held, changes: JsonObject) =
        tell("$of.updated", Wire.updated("${of}Id", id, version(one.version - 1), version(one.version), changes))

    private fun reads(one: Held) = !one.hidden && (one.owner == me || !one.private)
    private fun version(of: Int) = "%04d".format(of)

    private fun about(one: Held) = buildJsonObject { put("kind", one.kind); put("id", one.id); put("format", one.format) }
    /** A quest's is said only while they are on. */
    private fun content(one: Held): Map<String, JsonElement> =
        if (one.kind == null || one.kind == ContentKind.Quest.wire && ContentKind.Quest.flag !in flags) emptyMap() else mapOf("about" to about(one))
    private fun flagOf(kind: String?) = ContentKind.entries.firstOrNull { it.wire == kind }?.flag ?: DOCUMENTS_FEATURE_FLAG

    /** Those on `GET /v0/quests`, newest first, as the contract has each. */
    private fun quests() = buildJsonObject {
        put("quests", JsonArray(held.values.filter { it.kind == ContentKind.Quest.wire && reads(it) }.reversed().map { one ->
            buildJsonObject {
                put("id", one.id); put("agentId", one.id); put("taskId", "task-${one.id}"); put("name", one.title ?: "New Task"); put("avatar", one.avatar ?: JsonNull)
                put("ownerUserId", one.owner); put("creatorAgentId", JsonNull); put("private", one.private); put("createdAt", 1); put("updatedAt", one.version)
                put("version", one.version); put("taskVersion", version(one.version))
            }
        }))
    }

    private fun agent(one: Held) = JsonObject(Wire.agent(one.id, version = version(one.version), title = one.title) + ("rootAgentId" to JsonPrimitive(one.id)) + content(one))

    private fun task(one: Held) = JsonObject(
        Wire.task("task-${one.id}", one.title ?: "New Task", agent(one), version = version(one.version)) + content(one) + buildJsonObject {
            put("ownerUserId", one.owner)
            put("private", one.private)
            put("draft", one.draft)
            put("canEdit", one.writes)
            put("canArchive", one.owner == me)
            put("createdAt", 1)
            put("avatar", one.avatar ?: JsonNull)
        },
    )

    private fun answer(one: Held, status: Int = 200) = ok(buildJsonObject {
        put("task", task(one))
        put("membership", if (one.member) Wire.membership("task-${one.id}", "1") else JsonNull)
    }, status)

    private fun config() = buildJsonObject {
        put("featureFlags", JsonArray(flags.map(::JsonPrimitive)))
        put("node", buildJsonObject { put("name", "Acme") })
        kinds?.let { list -> put(ContentOffer.KINDS, JsonArray(list.filter { flagOf(it.first) in flags }.map { (kind, format) -> buildJsonObject { put("kind", kind); put("format", format) } })) }
    }

    override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
        if (offline) throw AgentConnectionException(AgentConnectionException.Reason.Unavailable)
        val route = path.substringBefore('?')
        when (route) {
            "/v0/config" -> return ok(buildJsonObject { put("config", config()) })
            "/v0/permissions" -> return ok(buildJsonObject { put("owner", false); put("granted", JsonArray(granted.map(::JsonPrimitive))); put("known", JsonArray(listOf(JsonPrimitive("content.write")))) })
            "/v0/bootstrap/desktop" -> {
                val answer = rest?.request(method, if (sidebar) route else path, credential, body, headers, category) ?: return refuse(404)
                val all = AgentClient.json.parseToJsonElement(answer.text).obj!!
                return synchronized(this) {
                    val mine = held.values.filter { reads(it) && (it.member || !sidebar) }
                    ok(JsonObject(all + buildJsonObject {
                        put("config", JsonObject(all["config"].obj.orEmpty() + config()))
                        if (sidebar) { put("taskScope", "sidebar"); put("profile", buildJsonObject { put("userId", me) }) }
                        put("tasks", JsonArray(all["tasks"].arr.orEmpty() + mine.map(::task)))
                        put("taskMemberships", JsonArray(all["taskMemberships"].arr.orEmpty() + mine.filter { it.member }.mapIndexed { index, one -> Wire.membership("task-${one.id}", "$index") }))
                    }))
                }
            }
        }
        if (route == "/v0/quests" && method == "GET") {
            calls += "GET $route"
            return if (ContentKind.Quest.flag in flags) synchronized(this) { ok(quests()) } else refuse(404)
        }
        val sent = body?.let { runCatching { AgentClient.json.parseToJsonElement(it.decodeToString()).obj }.getOrNull() }
        val answer = synchronized(this) { own(method, route, sent) } ?: return rest?.request(method, path, credential, body, headers, category) ?: refuse(404)
        if (method == "GET") slow?.await()
        if (method != "GET" && loseNextAnswer) {
            loseNextAnswer = false
            throw AgentConnectionException(AgentConnectionException.Reason.Unavailable)
        }
        return answer
    }

    /** The answer of one of its own routes; null for any other. */
    private fun own(method: String, route: String, body: JsonObject?): TransportResponse? {
        val parts = route.removePrefix("/v0/").split('/')
        val one = when (parts[0]) {
            "tasks" -> if (parts.size == 1) null else held[parts[1].removePrefix("task-")] ?: return null
            "agents" -> held[parts.getOrNull(1)]?.takeIf { parts.size == 2 } ?: return null
            "documents", "todo-lists" -> held[parts.getOrNull(1)]
            else -> return null
        }
        calls += "$method $route"
        if (method != "GET") body?.let(bodies::add)
        if (parts[0] == "tasks" && one == null) return if (method == "POST") make(body!!) else refuse(404)
        if (parts[0] == "agents" && refusesReads) return refuse(403)
        // One it has and the member may not read says so on its agent alone, as `visibility.rs` does.
        if (one != null && !reads(one) && parts[0] == "agents" && !one.draft && !one.private) return refuse(403, "no_access")
        if (one == null || !reads(one)) return refuse(404)
        return when (parts[0]) {
            "agents" -> ok(buildJsonObject { put("agent", agent(one)); if (sidebar) put("taskId", "task-${one.id}") })
            "tasks" -> when {
                method == "GET" -> answer(one)
                method == "POST" && parts.getOrNull(2) == "join" -> { one.member = true; answer(one) }
                method != "PATCH" -> refuse(404)
                refuses || !one.writes || "content.write" !in granted -> refuse(403)
                else -> {
                    body!!["name"].str?.let { one.title = it; one.draft = false }
                    (body["private"] as? JsonPrimitive)?.let { one.private = it.content == "true" }
                    one.version++
                    updated("task", "task-${one.id}", one, buildJsonObject { put("name", one.title ?: "New Task"); put("private", one.private); put("draft", one.draft) })
                    answer(one)
                }
            }
            else -> {
                val kind = if (parts[0] == "documents") ContentKind.Document else ContentKind.TodoList
                if (DOCUMENTS_FEATURE_FLAG !in flags || one.kind != kind.wire) refuse(404) else content(method, parts.drop(2), one)
            }
        }
    }

    private fun make(body: JsonObject): TransportResponse {
        if (refuses || "content.write" !in granted) return refuse(403)
        val id = body["agentId"].str!!
        held[id]?.let { return answer(it, 201) }
        val kind = body["about"].obj?.let { about -> kinds.orEmpty().firstOrNull { it.first == about["kind"].str && flagOf(it.first) in flags } ?: return refuse(400) }
        if ("id" !in body) held.values.firstOrNull { kind != null && it.owner == me && it.draft && it.title == null && it.kind == kind.first }?.let { return answer(it) }
        val one = Held(id, kind?.first, kind?.second ?: 0, null, me, private = body["private"].toString() == "true", draft = body["draft"].toString() == "true", writes = true, member = true)
        held[id] = one
        return answer(one, 201)
    }

    private fun content(method: String, parts: List<String>, one: Held): TransportResponse {
        val writes = one.writes && "content.write" in granted
        return when (method to parts.firstOrNull()) {
            "GET" to "state" -> ok(buildJsonObject {
                val doc = YDoc(1).also { if (!emptyDocuments) it.applyUpdate(DocumentFixtures.fixture("desktop-short")) }
                put("seq", 1)
                put("update", Base64.getEncoder().encodeToString(doc.encodeStateAsUpdate(emptyMap())))
                put("stateVector", Base64.getEncoder().encodeToString(YDoc.encodeStateVector(doc.stateVector())))
            })
            "GET" to "todos" -> ok(buildJsonObject { put("todos", JsonArray(todos.mapIndexed { index, text -> todo(one.id, index, text) })) })
            "POST" to "updates" -> if (!writes) refuse(403) else ok(buildJsonObject { put("seq", 2) })
            "POST" to "todos" -> if (!writes) refuse(403) else refuse(400)
            "POST" to "subscribe" -> ok(buildJsonObject { put("seq", 1) })
            "POST" to "presence", "POST" to "unsubscribe" -> ok(JsonObject(emptyMap()))
            else -> refuse(404)
        }
    }

    private fun todo(list: String, index: Int, text: String) = buildJsonObject {
        put("id", "todo$index"); put("todoListId", list); put("text", text); put("status", if (text in done) "completed" else "active"); authors[text]?.let { put("authorUserId", it) }; if (text in done) put("completedAt", 1); put("orderKey", "%02d".format(index + 1).trimEnd('0'))
        put("createdAt", 1); put("updatedAt", 1); put("version", "1")
    }

    private fun ok(body: JsonObject, status: Int = 200) = TransportResponse(status, mapOf("content-type" to "application/json"), body.toString().toByteArray())
    private fun refuse(status: Int, code: String? = null) = TransportResponse(status, mapOf("content-type" to "application/json"), body = """{"error":"${if (status == 404) "Not found." else "No."}","code":"${code ?: when (status) { 404 -> "not_found"; 403 -> "forbidden"; 409 -> "conflict"; else -> "invalid_request" }}"}""".toByteArray())

    override suspend fun stream(path: String, credential: String, headers: Map<String, String>, silenceMillis: Long) =
        (rest ?: throw AgentConnectionException(AgentConnectionException.Reason.Unavailable)).stream(path, credential, headers, silenceMillis)

    override suspend fun close() {}

    companion object {
        /** A task with content as it is on the wire, its agent [id]; [kind] and [format] may be ones no app knows. */
        fun wire(id: String, title: String?, kind: String = "document", format: Long = 1, extra: JsonObject = JsonObject(emptyMap())): JsonObject {
            val about = buildJsonObject { put("kind", kind); put("id", id); put("format", format) }
            val agent = JsonObject(Wire.agent(id, title = title) + ("about" to about))
            return JsonObject(Wire.task("task-$id", title ?: "New Task", agent) + ("about" to about) + extra)
        }
    }
}
