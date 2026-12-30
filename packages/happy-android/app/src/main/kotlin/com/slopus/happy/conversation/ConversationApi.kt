package com.slopus.happy.conversation

import com.slopus.happy.chat.arr
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.connection.AgentConnectionException
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.references.HappyReferences
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.net.URLEncoder
import java.security.SecureRandom

/** A refused request: the daemon's status, with its error `code` and words when it sent them, and the rest of its answer. */
class ConversationApiException(val status: Int, val code: String?, override val message: String?, val body: JsonObject? = null) : Exception(message)

/**
 * One request to the paired agent as its [RequestCategory], answered whatever
 * its status; the agent connection's client does the transport.
 */
typealias AgentRequest = suspend (method: String, path: String, body: JsonElement?, category: RequestCategory) -> TransportResponse

/** [AgentRequest] with a JSON body already made as bytes: a workspace file's upload, built once ([WorkspaceUploads.body]). */
typealias AgentBytesRequest = suspend (method: String, path: String, body: ByteArray, category: RequestCategory) -> TransportResponse

/** A file's own bytes as the body, with its `Content-Type` (and `Content-Range`) in [headers]: an attachment's upload. */
typealias AgentFileRequest = suspend (method: String, path: String, body: ByteArray, headers: Map<String, String>) -> TransportResponse

/**
 * The client-chosen ids of new work made on first send (`POST /v0/tasks` or
 * `/v0/bots`); the same ids again are the same task or bot.
 */
@kotlinx.serialization.Serializable
data class NewTask(val taskId: String, val workspaceId: String, val agentId: String, val mutationId: String) {
    companion object {
        fun make() = NewTask(ConversationApi.clientId(), ConversationApi.clientId(), ConversationApi.clientId(), ConversationApi.clientId())
    }
}

/** A tool the agent runs before it reads the message that asks for it (`tool_call_request`). */
@kotlinx.serialization.Serializable
data class ToolRequest(val name: String, val arguments: Map<String, String>)

/** What a slash command's invocation answered: the agent, and its commands as they now are. */
data class CommandInvoked(val agent: AgentInfo?, val slashCommands: List<SlashCommand>?)

/** What new work is made as. */
enum class WorkKind { Task, Bot }

/**
 * New work as chosen before its first send (iOS's `NewTask.Choice`): a task
 * unless a bot was picked, and the name given, blank for the computer to
 * name it from its first message. A task may be [private] (health's
 * `capabilities.privateTasks`): its owner's alone for good, deleted
 * [selfDestructAfterMs] after it is made when that is set.
 */
@kotlinx.serialization.Serializable
data class WorkChoice(
    val kind: WorkKind = WorkKind.Task,
    val name: String = "",
    val private: Boolean = false,
    val selfDestructAfterMs: Long? = null,
) {
    /** Private and its timer as the computer is to have them: a timer only on a private task. */
    val privacy: TaskPrivacy
        get() = if (kind == WorkKind.Task && private) TaskPrivacy(true, selfDestructAfterMs) else TaskPrivacy(false, null)
}

/** A task's Private and its self-destruct timer (ms after it is set; null for none). */
data class TaskPrivacy(val private: Boolean, val selfDestructAfterMs: Long?)

/**
 * New work left before its first message, as it was left: compose again
 * opens it. Where the server keeps draft tasks it is only a draft not made
 * yet (offline): once made, the draft task in Recent is the one kept.
 */
data class UnsentWork(val task: NewTask, val choice: WorkChoice, val draft: String)

/**
 * The conversation routes of the Happy Agent API (API.md, "Agents",
 * "Tasks"), each one a device token may use. 401 is
 * [AgentConnectionException.Reason.Revoked]; any other non-2xx is a
 * [ConversationApiException].
 */
open class ConversationApi(
    private val bytesRequest: AgentBytesRequest?,
    private val request: AgentRequest,
    /** A Happy Cloud server's: its models run on connections ([catalog]). */
    private val cloud: Boolean = false,
    /** Sends [uploadAttachment]'s bytes; without it they go as [request] can't, and the upload fails. */
    private val fileRequest: AgentFileRequest? = null,
    /**
     * The device a send names (`deviceId`), once the computer takes this
     * device's environment ([com.slopus.happy.agent.UserEnvironmentReports.sendingDeviceId]):
     * an older one refuses the whole send.
     */
    internal val sendingDevice: () -> String? = { null },
    /** Whether a send names whom it mentions (`mentions`, health's `conversationMentions`). */
    private val mentions: () -> Boolean = { false },
) {
    constructor(request: AgentRequest) : this(null, request)

    private suspend fun call(method: String, path: String, body: JsonElement? = null, category: RequestCategory = RequestCategory.Query): JsonObject =
        decode(request(method, path, body, category))

    /**
     * A new chat: a task (`{task, membership}`) or a bot (`{bot}`), its folder
     * and its one agent, made together under [task]'s ids, as desktop's
     * `createTask` and `createBot` make them. A blank name is left out rather
     * than sent, which the computer would refuse. A [draft] task is made
     * private and its agent unstarted (happy-cluster's `draft: true`): it is
     * the person's alone until its first message publishes it.
     */
    open suspend fun createWork(task: NewTask, choice: WorkChoice = WorkChoice(), draft: Boolean = false): JsonObject {
        val owner = if (choice.kind == WorkKind.Bot) "bot" else "task"
        val body = buildJsonObject {
            put("id", task.taskId)
            if (draft && owner == "task") put("draft", true)
            if (owner == "task" && choice.privacy.private) {
                put("private", true)
                choice.privacy.selfDestructAfterMs?.let { put("selfDestructAfterMs", it) }
            }
            // Happy Cloud has no workspaces: the bot or task is keyed by its own id.
            if (!cloud) put("workspaceId", task.workspaceId)
            put("agentId", task.agentId)
            put("mutationId", task.mutationId)
            choice.name.trim().takeIf { it.isNotEmpty() }?.let { put("name", it) }
        }
        return call("POST", "/v0/${owner}s", body).takeIf { it[owner].obj != null } ?: throw invalid()
    }

    /**
     * Makes [taskId] private (`PATCH /v0/tasks/:id`), its owner's alone for
     * good. Back to shared only while it is an unpublished draft: a
     * published one answers `409 private_is_final`.
     */
    open suspend fun setTaskPrivate(taskId: String, private: Boolean) {
        call("PATCH", "/v0/tasks/${escape(taskId)}", buildJsonObject { put("private", private) })
    }

    /** Sets a private task's self-destruct timer to [afterMs] from now, or clears it with null; when it now goes (ms), as the computer answers. */
    open suspend fun setTaskSelfDestruct(taskId: String, afterMs: Long?): Long? {
        val answer = call("PATCH", "/v0/tasks/${escape(taskId)}", buildJsonObject { put("selfDestructAfterMs", afterMs?.let { JsonPrimitive(it) } ?: JsonNull) })
        val at = (answer["task"].obj ?: answer)["selfDestructAt"] as? JsonPrimitive
        return at?.content?.toDoubleOrNull()?.toLong()
    }

    /** Deletes a private task for good, and everything of it (`DELETE /v0/tasks/:id`); one already gone is gone. */
    open suspend fun deleteTask(taskId: String) {
        try {
            call("DELETE", "/v0/tasks/${escape(taskId)}")
        } catch (e: ConversationApiException) {
            if (e.status != 404) throw e
        }
    }

    /**
     * The agent of this computer's Chief of Staff: the active bot whose
     * `systemKey` is `chief_of_staff` (API.md "Bots"), never one guessed by
     * name. Null when there is none.
     */
    open suspend fun chiefOfStaffAgentId(): String? =
        call("GET", "/v0/bots")["bots"].arr.orEmpty()
            .mapNotNull { it.obj }
            .firstOrNull { it["systemKey"].str == "chief_of_staff" && it["status"].str == "active" }
            ?.get("agent").obj?.get("id").str

    /** Chat needs no process history. The agent page shows only running terminals, even on old servers. */
    private suspend fun readBootstrap(agentId: String): JsonObject {
        val path = "/v0/agents/${escape(agentId)}/bootstrap"
        if (cloud) {
            try {
                return call("GET", "$path?processView=running")
            } catch (e: ConversationApiException) {
                if (e.status != 400 && e.status != 404 && e.status != 422) throw e
            }
        }
        return call("GET", path)
    }

    open suspend fun bootstrap(agentId: String): Bootstrap = Bootstrap.parse(readBootstrap(agentId)) ?: throw invalid()

    internal suspend fun agentDetail(agentId: String): AgentDetail = AgentDetail.parse(readBootstrap(agentId)) ?: throw invalid()

    /** Only advertised by the sidebar snapshot. A server ignoring the option still supplied the agent. */
    internal suspend fun bootstrapWithHistory(agentId: String, requireBundled: Boolean = false): Pair<Bootstrap, MessagesPage>? {
        if (!cloud) return null
        val response = try {
            call("GET", "/v0/agents/${escape(agentId)}/bootstrap?history=true&toolView=labels&processView=running")
        } catch (e: ConversationApiException) {
            if (e.status == 400 || e.status == 404 || e.status == 422) return null
            throw e
        }
        val bootstrap = Bootstrap.parse(response) ?: throw invalid()
        if (bootstrap.agent.id != agentId) throw invalid()
        val page = MessagesPage.parse(response["history"]) ?: if (requireBundled) return null else messages(agentId)
        return bootstrap to page
    }

    /**
     * The newest runs, the runs before the run [before], or the messages
     * after the message [after] (API.md: what extends the newest run and the
     * runs started since). Tool data is left out where a presentation stands
     * for it, unless [omitToolData] is false: a tool call opened whole.
     */
    open suspend fun messages(agentId: String, before: String? = null, limit: Int = 100, after: String? = null, omitToolData: Boolean = true): MessagesPage {
        val query = StringBuilder("limit=$limit&omitToolData=$omitToolData")
        before?.let { query.append("&before=").append(escape(it)) }
        after?.let { query.append("&after=").append(escape(it)) }
        return MessagesPage.parse(messagePage(agentId, query.toString(), omitToolData)) ?: throw invalid()
    }

    /** Older servers ignore the summary option and still honor omitToolData. A strict one gets the original query. */
    private suspend fun messagePage(agentId: String, query: String, summaries: Boolean): JsonObject {
        val path = "/v0/agents/${escape(agentId)}/messages?$query"
        if (cloud && summaries) {
            try {
                return call("GET", "$path&toolData=summary&toolView=labels")
            } catch (e: ConversationApiException) {
                if (e.status != 400 && e.status != 404 && e.status != 422) throw e
            }
        }
        return call("GET", path)
    }

    /** One current, visible call. An absent call is never looked up in another message. */
    internal suspend fun tool(agentId: String, messageId: String, callId: String): Block.ToolCall {
        val path = "/v0/agents/${escape(agentId)}/messages/${escape(messageId)}/tools/${escape(callId)}"
        val tool = call("GET", path)["tool"].obj ?: throw invalid()
        if (tool["type"].str != "tool_call" || tool["id"].str != callId) throw invalid()
        return Block.toolCall(tool, whole = true).takeUnless { it.detailsOmitted } ?: throw invalid()
    }

    /** The runs around [messageId] ([MessageWindow]); 404 where it is no message of this conversation. */
    open suspend fun messagesAround(agentId: String, messageId: String, limit: Int = 60): MessageWindow =
        MessageWindow.parse(messagePage(agentId, "around=${escape(messageId)}&limit=$limit&omitToolData=true", summaries = true)) ?: throw invalid()

    /** Adds ([on]) or takes back the caller's [emoji] on [messageId]: the message's reactions after, `{reactions, myReactions}`. */
    open suspend fun react(agentId: String, messageId: String, emoji: String, on: Boolean): JsonObject =
        call(if (on) "PUT" else "DELETE", "/v0/agents/${escape(agentId)}/messages/${escape(messageId)}/reactions/${escape(emoji)}", if (on) JsonObject(emptyMap()) else null)

    /** The models a message can run with, and the mode new work is sent with when nothing was picked. */
    open suspend fun catalog(): ModeCatalog {
        val catalog = ModeCatalog.parse(call("GET", "/v0/config"))
        if (!cloud) return catalog
        val connections = call("GET", "/v0/cloud/providers")["providers"].arr.orEmpty().mapNotNull { it.obj }.mapNotNull(com.slopus.happy.agent.CloudConnection::parse)
        return ModeCatalog.withConnections(catalog, connections)
    }

    /**
     * Sends [text] (and pictures) under the client's [id]: the same id again
     * is the same message. Always steering, as desktop sends: mid-turn it is
     * taken at the next boundary; idle, it starts a run. [forward] goes in
     * the same message, [text] its comment, which may be empty; [replyToId] is
     * the message of this conversation it answers, never with a forward.
     */
    open suspend fun send(
        agentId: String,
        id: String,
        text: String,
        images: List<Block.Image>,
        /** Null only to an automaton, whose agent runs on the automaton's own model: the send route takes no other without one. */
        mode: Mode?,
        toolRequest: ToolRequest? = null,
        attachments: List<SentAttachment> = emptyList(),
        forward: com.slopus.happy.messaging.PendingForward? = null,
        replyToId: String? = null,
    ): Message? {
        val body = buildJsonObject {
            put("id", id)
            // The API requires top-level text; a picture or a file alone goes with a short caption.
            val pictures = images.size + attachments.count { it.picture }
            val files = attachments.count { !it.picture }
            put(
                "text",
                when {
                    text.isNotEmpty() || forward != null -> text
                    pictures > 0 && files == 0 -> if (pictures == 1) "Attached image." else "Attached images." // i18n-ignore: message text the agent reads
                    files > 0 -> if (pictures + files == 1) "Attached file." else "Attached files." // i18n-ignore: message text the agent reads
                    else -> text
                },
            )
            forward?.let { put("forward", it.source.toJson()) }
            if (forward == null) replyToId?.let { put("replyToId", it) }
            put("delivery", "steer")
            put("clientMetadata", buildJsonObject { put("composer", "mobile") })
            sendingDevice()?.let { put("deviceId", it) }
            if (images.isNotEmpty() || attachments.isNotEmpty() || toolRequest != null) put("content", buildJsonArray {
                images.forEach { add(buildJsonObject { put("type", "image"); put("mimeType", it.mimeType); put("data", it.data) }) }
                attachments.forEach { add(buildJsonObject { put("type", "file"); put("attachment", it.id); put("name", it.name) }) }
                // A tool request rides the words (desktop aa8a2529); the words go once, as `text`.
                toolRequest?.let { request ->
                    add(
                        buildJsonObject {
                            put("type", "tool_call_request")
                            put("name", request.name)
                            put("arguments", JsonObject(request.arguments.mapValues { (_, value) -> JsonPrimitive(value) }))
                        },
                    )
                }
            })
            mode?.let { put("mode", it.json()) }
            if (mentions()) HappyReferences.mentioned(text).takeIf { it.isNotEmpty() }?.let { ids -> put("mentions", JsonArray(ids.map(::JsonPrimitive))) }
        }
        // Pictures make it a file's size: a file's client and deadline.
        val category = if (images.isEmpty()) RequestCategory.Query else RequestCategory.File
        return call("POST", "/v0/agents/${escape(agentId)}/send", body, category)["message"]?.let { Message.decode(it, id) }
    }

    /**
     * Sends the sticker [stickerId] under the client's [id], alone, as a
     * sticker always goes: the server fills in its picture, description and
     * emoji, so nothing here states them (docs/stickers.md §2). [mode] is
     * null only to an automaton, as [send]'s is.
     */
    open suspend fun sendSticker(agentId: String, id: String, stickerId: String, mode: Mode?, replyToId: String? = null): Message? {
        val body = buildJsonObject {
            put("id", id)
            put("delivery", "steer")
            put("clientMetadata", buildJsonObject { put("composer", "mobile") })
            sendingDevice()?.let { put("deviceId", it) }
            put("content", buildJsonArray { add(buildJsonObject { put("type", "sticker"); put("stickerId", stickerId) }) })
            replyToId?.let { put("replyToId", it) }
            mode?.let { put("mode", it.json()) }
        }
        return call("POST", "/v0/agents/${escape(agentId)}/send", body)["message"]?.let { Message.decode(it, id) }
    }

    /**
     * Uploads [file] as an attachment of [agentId] (Happy Cloud, `PUT
     * …/attachments?name=`): its own bytes, as its type. The answer's id is
     * the bytes' digest, so a retry whose answer was lost gets the same one.
     * The disk is read on [io].
     */
    open suspend fun uploadAttachment(agentId: String, file: OutgoingFile, io: kotlin.coroutines.CoroutineContext = kotlinx.coroutines.Dispatchers.IO): String {
        val send = fileRequest ?: throw ConversationApiException(501, "unsupported", null)
        val bytes = kotlinx.coroutines.withContext(io) { file.file.readBytes() }
        val path = "/v0/agents/${escape(agentId)}/attachments?name=${escape(file.name)}"
        val response = kotlinx.coroutines.withContext(com.slopus.happy.connection.BodyProgress { _, _ -> }) {
            send("PUT", path, bytes, mapOf("Content-Type" to file.mimeType.ifBlank { "application/octet-stream" }))
        }
        return decode(response)["attachment"].obj?.get("id").str ?: throw invalid()
    }

    /**
     * Uploads [file] as an attachment of [agentId] ([AttachmentUploads]),
     * hashed first and resumed from what the computer holds; its id. A
     * computer without the route is [AttachmentRouteMissing].
     */
    open suspend fun attach(agentId: String, file: OutgoingFile, io: kotlin.coroutines.CoroutineContext, retryDelayMillis: Long, sent: (Long) -> Unit = {}): String {
        val send = fileRequest ?: throw AttachmentRouteMissing()
        return AttachmentUploads(send, retryDelayMillis, io).upload(agentId, file, sent)
    }

    /**
     * Writes [bytes] at [path] in the workspace, new only (`expectedHash:
     * null`). The same bytes already there, a retry whose answer was lost,
     * count as written (iOS `AttachmentRules.upload`).
     */
    open suspend fun uploadFile(workspaceId: String, path: String, bytes: ByteArray) {
        val hash = WorkspaceUploads.hex(java.security.MessageDigest.getInstance("SHA-256").digest(bytes))
        val body = buildJsonObject {
            put("path", path)
            put("content", java.util.Base64.getEncoder().encodeToString(bytes))
            put("expectedHash", JsonNull)
        }
        written(hash) { request("PUT", "/v0/workspaces/${escape(workspaceId)}/file", body, RequestCategory.File) }
    }

    /**
     * [uploadFile] of a file on disk (desktop 3885593e: up to 50 MB). Its
     * JSON is made once, from the disk a piece at a time, and goes out a
     * chunk at a time: a 50 MB file as a string, then JSON, then bytes ran
     * the phone's 192 MB heap out. Without [bytesRequest] it is read whole.
     * The disk is read on [io].
     */
    open suspend fun uploadFile(workspaceId: String, path: String, file: java.io.File, io: kotlin.coroutines.CoroutineContext = kotlinx.coroutines.Dispatchers.IO) {
        val send = bytesRequest
            ?: return uploadFile(workspaceId, path, kotlinx.coroutines.withContext(io) { file.readBytes() })
        val (body, hash) = kotlinx.coroutines.withContext(io) { WorkspaceUploads.body(path, file) }
        kotlinx.coroutines.withContext(com.slopus.happy.connection.BodyProgress { _, _ -> }) {
            written(hash) { send("PUT", "/v0/workspaces/${escape(workspaceId)}/file", body, RequestCategory.File) }
        }
    }

    /** A write's answer: its [hash] back, or a `409` saying those bytes are there already (a retry whose answer was lost). */
    private suspend fun written(hash: String, put: suspend () -> TransportResponse) {
        fun already(status: Int, answer: JsonObject?) = status == 409 && answer?.get("code").str == "hash_mismatch" && answer?.get("hash").str == hash
        val response = try {
            put()
        } catch (e: ConversationApiException) {
            if (already(e.status, e.body)) return
            throw e
        }
        if (already(response.status, runCatching { json.parseToJsonElement(response.text).obj }.getOrNull())) return
        if (decode(response)["hash"].str != hash) throw invalid()
    }

    /**
     * Runs one slash command on the module that offers it (API.md `POST
     * …/slash-commands/:name`): its [arguments] when it takes any, under the
     * composer's whole [mode]. 404 is a command unknown or just removed, 409
     * one that can't run now. The answer carries the catalog as it now is.
     */
    open suspend fun invokeCommand(agentId: String, name: String, arguments: String?, mode: Mode): CommandInvoked {
        val body = buildJsonObject {
            arguments?.let { put("arguments", it) }
            put("mode", mode.json())
            put("mutationId", clientId())
        }
        val answer = call("POST", "/v0/agents/${escape(agentId)}/slash-commands/${escape(name)}", body)
        return CommandInvoked(AgentInfo.parse(answer["agent"]), SlashCommand.parseAll(answer["slashCommands"]))
    }

    /**
     * The computer's global skills a new chat offers before it has an agent
     * (API.md `GET /v0/skills`), as skill commands: only the enabled, ready
     * ones, in the catalog's order, each name once (two folders may share
     * one; an agent offers it once). Read 100 a page; a catalog that changed
     * between pages (`409`) is read again from the start. `404` or `501` is
     * a computer without skills: none.
     */
    open suspend fun skills(): List<SlashCommand> {
        repeat(SKILL_READS) {
            val skills = ArrayList<SlashCommand>()
            var cursor: String? = null
            try {
                do {
                    val query = "limit=100" + (cursor?.let { "&pageCursor=${escape(it)}" } ?: "")
                    val page = call("GET", "/v0/skills?$query")
                    page["skills"].arr.orEmpty().mapNotNullTo(skills, SlashCommand::globalSkill)
                    cursor = page["nextPageCursor"].str
                } while (cursor != null)
                return skills.distinctBy { it.name }
            } catch (e: ConversationApiException) {
                when (e.status) {
                    404, 501 -> return emptyList()
                    409 -> Unit
                    else -> throw e
                }
            }
        }
        throw ConversationApiException(409, "conflict", null)
    }

    open suspend fun abort(agentId: String) {
        call("POST", "/v0/agents/${escape(agentId)}/abort", JsonObject(emptyMap()))
    }

    /** Reads the chat, as far as [messageId] where given (happy-cluster's §5). */
    open suspend fun markRead(agentId: String, messageId: String? = null) {
        call("POST", "/v0/agents/${escape(agentId)}/read", buildJsonObject { messageId?.let { put("messageId", it) } })
    }

    /** A failed turn run again: the failure's message, now carrying its resolution. */
    open suspend fun retry(agentId: String, messageId: String): Message? =
        call("POST", "/v0/agents/${escape(agentId)}/messages/${escape(messageId)}/retry", buildJsonObject { put("mutationId", clientId()) })["message"]
            ?.let { Message.decode(it, messageId) }

    /** Saves the draft (text with the mode it goes with); the answer is what is kept, maybe a newer one. */
    open suspend fun saveDraft(agentId: String, text: String, mode: Mode, updatedAt: Long): Draft? {
        val body = buildJsonObject {
            put("draft", JsonObject(mode.json() + ("text" to JsonPrimitive(text))))
            put("updatedAt", updatedAt)
            put("mutationId", clientId())
        }
        return Draft.parse(call("PUT", "/v0/agents/${escape(agentId)}/draft", body)["draft"])
    }

    /** The open question, or null. */
    open suspend fun question(agentId: String): Question? = Question.parse(call("GET", "/v0/agents/${escape(agentId)}/question")["question"])

    /** First answer wins; a late one is 409. */
    open suspend fun answer(agentId: String, questionId: String, answers: Map<String, List<String>>) {
        val body = buildJsonObject {
            put("answers", JsonObject(answers.mapValues { (_, values) -> JsonArray(values.map(::JsonPrimitive)) }))
            put("mutationId", clientId())
        }
        call("POST", "/v0/agents/${escape(agentId)}/question/${escape(questionId)}/answer", body)
    }

    /** The bytes of one item a tool call presented (`media` presentation), or of a message's attachment. */
    open suspend fun media(agentId: String, ref: MediaRef): ByteArray {
        val response = request("GET", mediaPath(agentId, ref), null, ref.category)
        if (response.status !in 200..299) decode(response)
        return response.body
    }

    /**
     * The secrets an agent may be given (API.md "Secrets"), as safe
     * metadata: names and variable names, never a value.
     */
    open suspend fun secrets(): List<SecretSummary> =
        call("GET", "/v0/secrets")["secrets"].arr.orEmpty().mapNotNull { SecretSummary.parse(it) }.filter { it.availableToAgents }

    /**
     * Makes a secret from the values the person typed and answers with its
     * id alone. The values go in this one request and nowhere else: not a
     * draft, not saved state, not a log, not an error.
     */
    open suspend fun createSecret(id: String?, description: String?, values: Map<String, String>): String {
        val body = buildJsonObject {
            id?.takeIf { it.isNotBlank() }?.let { put("id", it) }
            description?.takeIf { it.isNotBlank() }?.let { put("description", it) }
            put("environment", buildJsonObject { values.forEach { (name, value) -> put(name, value) } })
            put("availableToAgents", true)
            put("mutationId", clientId())
        }
        return call("POST", "/v0/secrets", body)["secret"].obj?.get("id").str ?: throw invalid()
    }

    companion object {
        private val json = Json { ignoreUnknownKeys = true }
        private val random = SecureRandom()
        private const val ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789"
        /** Reads of the skills catalog before one that keeps changing under its pages is given up. */
        private const val SKILL_READS = 3

        fun escape(component: String): String = URLEncoder.encode(component, "UTF-8").replace("+", "%20")

        /** One item a tool call presented; it answers a `Range` with that range (`206`). */
        fun mediaPath(agentId: String, toolCallId: String, index: Int): String =
            "/v0/agents/${escape(agentId)}/tool-calls/${escape(toolCallId)}/media/$index"

        /** A message image is read whole. Attachments and tool media also support ranges. [agentId]'s, unless [ref] is another conversation's. */
        fun mediaPath(agentId: String, ref: MediaRef): String = when {
            ref.channelFile != null -> "/v0/messaging/channels/${escape(ref.channelFile.channelId)}/files/${escape(ref.channelFile.digest)}"
            ref.agentId != null -> mediaPath(ref.agentId, ref.copy(agentId = null))
            ref.imageBlob != null -> "/v0/agents/${escape(agentId)}/messages/${escape(ref.toolCallId)}/images/${escape(ref.imageBlob)}"
            ref.attachment != null -> AttachmentUploads.path(agentId, ref.attachment)
            else -> mediaPath(agentId, ref.toolCallId, ref.index)
        }

        /** A CUID2-shaped id the daemon accepts from a client (`^[a-z][a-z0-9]+$`, 24 long). */
        fun clientId(): String = buildString {
            append(ALPHABET[random.nextInt(26)])
            repeat(23) { append(ALPHABET[random.nextInt(ALPHABET.length)]) }
        }

        fun decode(response: TransportResponse): JsonObject {
            if (response.status == 401) throw AgentConnectionException(AgentConnectionException.Reason.Revoked)
            val body = try {
                if (response.body.isEmpty()) JsonObject(emptyMap()) else json.parseToJsonElement(response.text).obj
            } catch (_: Exception) {
                null
            }
            if (response.status !in 200..299) throw ConversationApiException(response.status, body?.get("code").str, body?.get("error").str)
            return body ?: throw invalid()
        }

        /** `config.defaults` (provider, model, effort, permission mode), the effort else the model's own default. */
        fun defaultModeOf(config: JsonObject): Mode? {
            val root = config["config"].obj ?: config
            val defaults = root["defaults"].obj ?: return null
            val providerId = defaults["providerId"].str ?: return null
            val modelId = defaults["modelId"].str ?: return null
            val effort = defaults["effort"].str ?: root["models"].obj?.get(modelId).obj?.get("defaultEffort").str ?: "medium"
            return Mode(providerId, modelId, effort, defaults["serviceTier"].str, HappyAgentPermission.read(defaults["permissionMode"].str))
        }

        private fun invalid() = AgentConnectionException(AgentConnectionException.Reason.InvalidResponse)
    }
}
