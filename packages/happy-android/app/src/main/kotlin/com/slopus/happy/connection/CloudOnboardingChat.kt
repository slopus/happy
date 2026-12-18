package com.slopus.happy.connection

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

/*
 * Happy Cloud's onboarding chat (happy-cluster docs/onboarding-chat.md), as
 * the account API has it: a temporary server's chat with an agent on Happy's
 * team, which ends by giving the server its real name. The client sees only
 * the transcript and what the agent asks for next ([ChatInput]); it never
 * sees the agent itself.
 */

/** Where the chat is: the agent [Working], [Waiting] on the person, ready to finish ([Completable]), or [Completed]. */
enum class ChatStatus { Working, Waiting, Completable, Completed }

enum class ChatRole { Agent, User }

typealias ChatSetup = com.slopus.happy.genui.GenUiConnection

internal fun setupUi(body: JsonObject): com.slopus.happy.genui.RenderDocument? {
    if (body.text("status") != "completable") return null
    return (body["setup_ui"] as? JsonObject)?.let { com.slopus.happy.genui.connectionStack(it) }
}

/** One message of the transcript. It never changes once sent. A user's from an option carries the option's id, with its label as [text]. */
data class ChatItem(val id: String, val role: ChatRole, val text: String, val optionId: String?, val createdAt: String)

data class ChatOption(val id: String, val label: String)

/** What goes under the transcript: nothing, a text field, or options to tap. It matters only while [ChatStatus.Waiting]. */
sealed interface ChatInput {
    data object None : ChatInput

    data class Text(val placeholder: String?) : ChatInput

    data class Options(val options: List<ChatOption>) : ChatInput
}

enum class ChatAvatar {
    Founder, Happy;
    companion object {
        fun from(value: String?) = if (value == "happy") Happy else Founder
    }
}

/**
 * One read of the chat: [items] after the cursor asked from, [cursor] to ask from next, and
 * [awaiting], the agent item the input answers (null when nothing is asked).
 */
data class OnboardingChat(
    val status: ChatStatus,
    val items: List<ChatItem>,
    val input: ChatInput,
    val server: CloudServer,
    val cursor: String?,
    val awaiting: String? = null,
    val setupUi: com.slopus.happy.genui.RenderDocument? = null,
    val questionUi: OnboardingQuestion? = null,
    val textReplyTo: String? = null,
    val avatar: ChatAvatar = ChatAvatar.Founder,
)

/** What became of an answer: [Accepted] as [item], or [Superseded], the agent having moved past what it answered. */
sealed interface ChatOutcome {
    data class Accepted(val item: ChatItem?) : ChatOutcome

    data object Superseded : ChatOutcome
}

/** An answer's response: the read's body, and what became of the answer. */
data class ChatAnswer(val chat: OnboardingChat, val outcome: ChatOutcome)

/** What the person sends: words, or an option's id. */
sealed interface ChatMessage {
    data class Text(val text: String) : ChatMessage

    data class Option(val id: String) : ChatMessage
}

/**
 * A chat call's final refusal: trying it again gets the same answer. Anything
 * else (offline, a timeout, a 5xx: [CloudException.Reason.Unreachable]) is
 * tried again with the same body.
 */
class OnboardingChatException(val reason: Reason) : Exception(reason.name) {
    enum class Reason {
        /** `409 unavailable`: the operator has the chat off. */
        Unavailable,

        /** `404 unknown_message`: the agent message answered isn't the chat's. */
        UnknownMessage,

        /** `422 invalid_answer`: not an answer the message takes (an option it doesn't offer). */
        InvalidAnswer,

        /** `413`: the words are over 4 KB. */
        TooLarge,

        /** `429`: past the chat's limits (200 messages). */
        Limited,
    }
}

/** The chat's calls, one each; a fake in debug fixtures. */
interface OnboardingChatApi {
    /** `POST /v1/servers {onboarding_chat: true}`: a temporary server whose chat is open, or the account's own one. */
    suspend fun create(): CloudServer

    /** `GET /v1/servers/{id}/onboarding-chat?after&wait`: waits up to [wait] seconds for something after [after]. The first read starts the chat. */
    suspend fun read(server: String, after: String?, wait: Int): OnboardingChat

    /**
     * `POST …/messages`: [message] answers the agent item [replyTo], which is also the answer's
     * idempotency key, so the same body sent again is taken once.
     */
    suspend fun send(server: String, replyTo: String, message: ChatMessage): ChatAnswer

    /** `POST …/complete`, only while [ChatStatus.Completable]: the server under its real name and URL. The same again when repeated. */
    suspend fun complete(server: String): CloudServer
}

/** [OnboardingChatApi] at Happy Cloud's API, as [account]. */
class CloudOnboardingChat(private val account: CloudAccount) : OnboardingChatApi {
    override suspend fun create(): CloudServer =
        server(answer(account.request("POST", "/v1/servers", JsonObject(mapOf("onboarding_chat" to JsonPrimitive(true))))))

    override suspend fun read(server: String, after: String?, wait: Int): OnboardingChat {
        val query = listOfNotNull(after?.let { "after=${encode(it)}" }, "wait=${wait.coerceIn(0, MAX_WAIT)}").joinToString("&")
        val body = answer(account.request("GET", "${path(server)}?$query"))
        return onboardingChat(body, server(body))
    }

    override suspend fun send(server: String, replyTo: String, message: ChatMessage): ChatAnswer {
        val body = when (message) {
            is ChatMessage.Text -> mapOf("reply_to" to JsonPrimitive(replyTo), "text" to JsonPrimitive(message.text))
            is ChatMessage.Option -> mapOf("reply_to" to JsonPrimitive(replyTo), "option_id" to JsonPrimitive(message.id))
        }
        val root = answer(account.request("POST", "${path(server)}/messages", JsonObject(body)))
        val answer = root["answer"] as? JsonObject
        val outcome = when (answer.text("outcome")) {
            "accepted" -> ChatOutcome.Accepted((answer?.get("item") as? JsonObject)?.let(::item))
            "superseded" -> ChatOutcome.Superseded
            // An answer with no outcome isn't one this client can read: final, as trying again gets the same.
            else -> throw CloudException(CloudException.Reason.Failed)
        }
        return ChatAnswer(onboardingChat(root, server(root)), outcome)
    }

    override suspend fun complete(server: String): CloudServer = server(answer(account.request("POST", "${path(server)}/complete")))

    private fun path(server: String) = "/v1/servers/${encode(server)}/onboarding-chat"

    /** [text] as one path segment or query value, any string the server gave: a space as %20, not a form's `+`. */
    private fun encode(text: String) = java.net.URLEncoder.encode(text, "UTF-8").replace("+", "%20")

    /** The body of a 2xx, else why not. */
    private fun answer(answer: Pair<Int, JsonObject?>): JsonObject {
        val (status, body) = answer
        if (status in 200..299) return body ?: throw CloudException(CloudException.Reason.Failed)
        // The contract names its refusals in `error`; the waitlist's limit has a `code`, as every create's.
        val code = body.text("code") ?: body.text("error")
        when {
            status == 429 -> throw OnboardingChatException(OnboardingChatException.Reason.Limited)
            status == 413 -> throw OnboardingChatException(OnboardingChatException.Reason.TooLarge)
            status == 422 -> throw OnboardingChatException(OnboardingChatException.Reason.InvalidAnswer)
            code == "unknown_message" -> throw OnboardingChatException(OnboardingChatException.Reason.UnknownMessage)
            code == "unavailable" -> throw OnboardingChatException(OnboardingChatException.Reason.Unavailable)
        }
        throw CloudException(
            when {
                code == "limit" -> CloudException.Reason.Limit
                status == 404 || status == 403 -> CloudException.Reason.NotFound
                status >= 500 -> CloudException.Reason.Unreachable
                else -> CloudException.Reason.Failed
            },
            body.text("error").takeIf { code == "limit" },
        )
    }

    private fun server(body: JsonObject): CloudServer =
        json.decodeFromJsonElement(CloudServer.serializer(), body["server"] as? JsonObject ?: throw CloudException(CloudException.Reason.Failed))

    companion object {
        /** The longest a read may wait, in seconds: the contract's, and under the API client's 30 s read timeout. */
        const val MAX_WAIT = 25
        private val json = Json { ignoreUnknownKeys = true }
    }
}

internal fun onboardingChat(body: JsonObject, server: CloudServer): OnboardingChat {
    val status = when (body.text("status")) {
        "working" -> ChatStatus.Working
        "waiting" -> ChatStatus.Waiting
        "completable" -> ChatStatus.Completable
        "completed" -> ChatStatus.Completed
        else -> throw CloudException(CloudException.Reason.Failed)
    }
    val items = chatItems(body)
    val input = (body["input"] as? JsonObject).let { input ->
        when (input.text("kind")) {
            "text" -> ChatInput.Text(input.text("placeholder")?.takeIf { it.isNotBlank() })
            "options" -> ChatInput.Options(
                (input?.get("options") as? JsonArray).orEmpty().mapNotNull { element ->
                    val option = element as? JsonObject ?: return@mapNotNull null
                    ChatOption(option.text("id") ?: return@mapNotNull null, option.text("label").orEmpty())
                },
            )
            else -> ChatInput.None
        }
    }
    // Input matters only while waiting.
    val waiting = status == ChatStatus.Waiting
    return OnboardingChat(status, items, if (waiting) input else ChatInput.None, server, body.text("cursor"), body.text("awaiting").takeIf { waiting }, setupUi(body),
        questionUi(body, input), body.text("text_reply_to"), ChatAvatar.from(body.text("avatar")))
}

/** The creator's read-only copy uses the same message format as the account API. */
internal fun chatItems(body: JsonObject): List<ChatItem> =
    (body["items"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonObject)?.let(::item) }.distinctBy { it.id }

private fun item(item: JsonObject): ChatItem? = ChatItem(
    id = item.text("id") ?: return null,
    role = when (item.text("role")) {
        "agent" -> ChatRole.Agent
        "user" -> ChatRole.User
        else -> return null
    },
    text = item.text("text").orEmpty(),
    optionId = item.text("option_id"),
    createdAt = item.text("created_at").orEmpty(),
)

private fun JsonObject?.text(key: String): String? = (this?.get(key) as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
