package com.slopus.happy.connection

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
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

/**
 * One message of the transcript. It never changes once sent. A user's from an option carries the option's id, with its label as [text];
 * a user's [replyTo] is the agent item it answers (absent from servers before it).
 */
data class ChatItem(
    val id: String,
    val role: ChatRole,
    val text: String,
    val optionId: String?,
    val createdAt: String,
    val replyTo: String? = null,
    /** A user's item the server wrote itself: what the setup step [ChatStepResult.id] came to. Never a bubble of its own: its card says it. */
    val step: ChatStepResult? = null,
    /** An agent's item that offers a setup step (an onboarding gate's id): its card stays under it for good. */
    val offersStep: String? = null,
    /** That card narrowed to one thing of the step (the `plugins` step's `github`). */
    val offersFocus: String? = null,
)

/** What a setup step came to: done, or [skipped]. */
data class ChatStepResult(val id: String, val skipped: Boolean)

/** Whose face the agent's turns have: the server's A/B, the same on every read. */
enum class ChatAvatar {
    Founder, Happy;

    companion object {
        fun from(value: String?): ChatAvatar? = when (value) {
            "founder" -> Founder
            "happy" -> Happy
            else -> null
        }
    }
}

/** One look the theme input offers: [id] is the synced theme setting's own value (`ui.theme`). */
data class ChatLook(val id: String, val label: String) {
    companion object {
        /** What `ui.theme` takes from this input; a server that names no looks offers these. */
        val STANDARD = listOf(ChatLook("system", "System"), ChatLook("light", "Light"), ChatLook("dark", "Dark"))
        private val known = STANDARD.mapTo(HashSet()) { it.id }

        /** The looks of [offered] this app can show, else the standard ones. */
        fun usable(offered: List<ChatLook>): List<ChatLook> = offered.filter { it.id in known }.ifEmpty { STANDARD }
    }
}

data class ChatOption(val id: String, val label: String)

/**
 * Why the agent can't carry on (`fallback`): the person is offered Continue manually. The reason only says why; any
 * reason, one this app doesn't know too ([Other]), offers it.
 */
enum class ChatFallback {
    /** The agent failed: refused, out of credits, crashed. */
    AgentFailed,

    /** The agent hasn't moved on for far longer than it takes. */
    Stalled,

    /** The chat was handed to the person to finish. */
    HandedOff,
    Other;

    companion object {
        /** A read's `fallback`: null, absent or not an object is none. */
        fun from(value: JsonElement?): ChatFallback? {
            val fallback = value as? JsonObject ?: return null
            return when ((fallback["reason"] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull) {
                "agent_failed" -> AgentFailed
                "stalled" -> Stalled
                "handed_off" -> HandedOff
                else -> Other
            }
        }
    }
}

/**
 * What goes under the transcript: nothing, a text field, options to tap, a setup step's card
 * (the card is in the transcript, so nothing more under it) or the looks to pick from. It
 * matters only while [ChatStatus.Waiting]. A kind this app doesn't know reads as [Text].
 */
sealed interface ChatInput {
    data object None : ChatInput

    data class Text(val placeholder: String?) : ChatInput

    /** [placeholder]: the field's, where the options take words too (`text`), typed instead of a tap. */
    data class Options(val options: List<ChatOption>, val placeholder: String? = null) : ChatInput

    /** The agent waits on the setup step [step]: the server answers it itself once the step is done or skipped. */
    data class Step(val step: String, val focus: String? = null) : ChatInput

    /** A look to pick, answered as an option whose id is the look's. */
    data class Theme(val looks: List<ChatLook>) : ChatInput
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
    /** `text_open`: the input takes words now (a text input, or options or a card that offer them too). */
    val textOpen: Boolean = false,
    /** The server says `text_open` at all: one with the setup steps. False from a server before them. */
    val steady: Boolean = false,
    /** Null from a server before the faces. */
    val avatar: ChatAvatar? = null,
    /** The agent can't carry on: Continue manually shows. Null while it can, and from a server before it. */
    val fallback: ChatFallback? = null,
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

    /**
     * `POST …/continue-manually`: the chat is left, the server kept as Complete would, and its setup goes on outside
     * the chat. Answers as [complete] does.
     */
    suspend fun continueManually(server: String): CloudServer
}

/** [OnboardingChatApi] at Happy Cloud's API, as [account]. */
class CloudOnboardingChat(private val account: CloudAccount) : OnboardingChatApi {
    override suspend fun create(): CloudServer =
        server(answer(account.request("POST", "/v1/servers", JsonObject(mapOf("onboarding_chat" to JsonPrimitive(true))))))

    override suspend fun read(server: String, after: String?, wait: Int): OnboardingChat {
        val query = listOfNotNull(after?.let { "after=${encode(it)}" }, "wait=${wait.coerceIn(0, MAX_WAIT)}").joinToString("&")
        return chat(answer(account.request("GET", "${path(server)}?$query")))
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
        return ChatAnswer(chat(root), outcome)
    }

    override suspend fun complete(server: String): CloudServer = server(answer(account.request("POST", "${path(server)}/complete")))

    override suspend fun continueManually(server: String): CloudServer =
        server(answer(account.request("POST", "${path(server)}/continue-manually", JsonObject(emptyMap()))))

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

    private fun server(body: JsonObject) = OnboardingChatJson.server(body)

    private fun chat(body: JsonObject) = OnboardingChatJson.chat(body)

    private fun item(item: JsonObject) = OnboardingChatJson.item(item)

    private fun JsonObject?.text(key: String): String? = (this?.get(key) as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull

    companion object {
        /** The longest a read may wait, in seconds: the contract's, and under the API client's 30 s read timeout. */
        const val MAX_WAIT = 25
    }
}

/** The chat's bodies as the contract writes them, read: the account API's, and a fixture's. */
internal object OnboardingChatJson {
    private val json = Json { ignoreUnknownKeys = true }

    fun server(body: JsonObject): CloudServer =
        json.decodeFromJsonElement(CloudServer.serializer(), body["server"] as? JsonObject ?: throw CloudException(CloudException.Reason.Failed))

    fun chat(body: JsonObject): OnboardingChat {
        val status = when (body.text("status")) {
            "working" -> ChatStatus.Working
            "waiting" -> ChatStatus.Waiting
            "completable" -> ChatStatus.Completable
            "completed" -> ChatStatus.Completed
            else -> throw CloudException(CloudException.Reason.Failed)
        }
        val items = (body["items"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonObject)?.let(::item) }
        val input = input(body["input"] as? JsonObject)
        // Input matters only while waiting.
        val waiting = status == ChatStatus.Waiting
        return OnboardingChat(
            status, items, if (waiting) input else ChatInput.None, server(body), body.text("cursor"), body.text("awaiting").takeIf { waiting },
            textOpen = (body["text_open"] as? JsonPrimitive)?.booleanOrNull == true,
            steady = (body["text_open"] as? JsonPrimitive)?.booleanOrNull != null || ChatAvatar.from(body.text("avatar")) != null,
            avatar = ChatAvatar.from(body.text("avatar")),
            fallback = ChatFallback.from(body["fallback"]),
        )
    }

    /** A read's `input`. Options may take words too: their `text` object, with the field's placeholder if it names one. */
    private fun input(input: JsonObject?): ChatInput = when (input.text("kind")) {
        null, "none" -> ChatInput.None
        "text" -> ChatInput.Text(input.text("placeholder")?.takeIf { it.isNotBlank() })
        // A step with no id is nothing this app can show a card for: words, as any kind it doesn't know.
        "step" -> input.text("step")?.let { ChatInput.Step(it, input.text("focus")) } ?: ChatInput.Text(null)
        "theme" -> ChatInput.Theme(
            ChatLook.usable(
                (input?.get("themes") as? JsonArray).orEmpty().mapNotNull { element ->
                    val look = element as? JsonObject ?: return@mapNotNull null
                    val id = look.text("id") ?: return@mapNotNull null
                    ChatLook(id, look.text("label")?.takeIf { it.isNotBlank() } ?: id.replaceFirstChar(Char::uppercase))
                },
            ),
        )
        "options" -> ChatInput.Options(
            (input?.get("options") as? JsonArray).orEmpty().mapNotNull { element ->
                val option = element as? JsonObject ?: return@mapNotNull null
                ChatOption(option.text("id") ?: return@mapNotNull null, option.text("label").orEmpty())
            },
            placeholder = (input?.get("text") as? JsonObject).text("placeholder")?.takeIf { it.isNotBlank() },
        )
        // A kind from a newer server: the person can still answer in words.
        else -> ChatInput.Text(null)
    }

    fun item(item: JsonObject): ChatItem? = ChatItem(
        id = item.text("id") ?: return null,
        role = when (item.text("role")) {
            "agent" -> ChatRole.Agent
            "user" -> ChatRole.User
            else -> return null
        },
        text = item.text("text").orEmpty(),
        optionId = item.text("option_id"),
        createdAt = item.text("created_at").orEmpty(),
        replyTo = item.text("reply_to"),
        step = (item["step"] as? JsonObject)?.let { step -> step.text("id")?.let { ChatStepResult(it, skipped = step.text("outcome") == "skipped") } },
        offersStep = item.text("offers_step"),
        offersFocus = item.text("offers_focus"),
    )

    private fun JsonObject?.text(key: String): String? = (this?.get(key) as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
}
