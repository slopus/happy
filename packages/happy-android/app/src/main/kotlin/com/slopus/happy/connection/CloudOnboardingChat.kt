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

/** One message of the transcript. It never changes once sent. A user's from an option carries the option's id, with its label as [text]. */
data class ChatItem(val id: String, val role: ChatRole, val text: String, val optionId: String?, val createdAt: String)

data class ChatOption(val id: String, val label: String)

/** What goes under the transcript: nothing, a text field, or options to tap. It matters only while [ChatStatus.Waiting]. */
sealed interface ChatInput {
    data object None : ChatInput

    data class Text(val placeholder: String?) : ChatInput

    data class Options(val options: List<ChatOption>) : ChatInput
}

/** One read of the chat: [items] after the cursor asked from, [cursor] to ask from next. */
data class OnboardingChat(
    val status: ChatStatus,
    val items: List<ChatItem>,
    val input: ChatInput,
    val server: CloudServer,
    val cursor: String?,
)

/** What the person sends: words, or an option's id. */
sealed interface ChatMessage {
    data class Text(val text: String) : ChatMessage

    data class Option(val id: String) : ChatMessage
}

/**
 * Why a chat call didn't go through, beyond the account's own failures
 * ([CloudException]).
 */
class OnboardingChatException(val reason: Reason) : Exception(reason.name) {
    enum class Reason {
        /** `409 unavailable`: the operator has the chat off. */
        Unavailable,

        /** `409 not_waiting`: a message sent while the agent isn't waiting for one. */
        NotWaiting,

        /** `429`: past the chat's limits (200 messages, 4 KB each). */
        Limited,
    }
}

/** The chat's calls, one each; a fake in debug fixtures. */
interface OnboardingChatApi {
    /** `POST /v1/servers {onboarding_chat: true}`: a temporary server whose chat is open, or the account's own one. */
    suspend fun create(): CloudServer

    /** `GET /v1/servers/{id}/onboarding-chat?after&wait`: waits up to [wait] seconds for something after [after]. The first read starts the chat. */
    suspend fun read(server: String, after: String?, wait: Int): OnboardingChat

    /** `POST …/messages`: [key] names the message, so a retry with the same key sends it once. Answers as a read does. */
    suspend fun send(server: String, key: String, message: ChatMessage): OnboardingChat

    /** `POST …/complete`, only while [ChatStatus.Completable]: the server under its real name and URL. The same again when repeated. */
    suspend fun complete(server: String): CloudServer
}

/** [OnboardingChatApi] at Happy Cloud's API, as [account]. */
class CloudOnboardingChat(private val account: CloudAccount) : OnboardingChatApi {
    override suspend fun create(): CloudServer =
        server(answer(account.request("POST", "/v1/servers", JsonObject(mapOf("onboarding_chat" to JsonPrimitive(true))))))

    override suspend fun read(server: String, after: String?, wait: Int): OnboardingChat {
        val query = listOfNotNull(after?.let { "after=${encode(it)}" }, "wait=${wait.coerceIn(0, MAX_WAIT)}").joinToString("&")
        return chat(answer(account.request("GET", "${path(server)}?$query")))
    }

    override suspend fun send(server: String, key: String, message: ChatMessage): OnboardingChat {
        val body = when (message) {
            is ChatMessage.Text -> mapOf("key" to JsonPrimitive(key), "text" to JsonPrimitive(message.text))
            is ChatMessage.Option -> mapOf("key" to JsonPrimitive(key), "option_id" to JsonPrimitive(message.id))
        }
        return chat(answer(account.request("POST", "${path(server)}/messages", JsonObject(body))))
    }

    override suspend fun complete(server: String): CloudServer = server(answer(account.request("POST", "${path(server)}/complete")))

    private fun path(server: String) = "/v1/servers/${encode(server)}/onboarding-chat"

    private fun encode(text: String) = java.net.URLEncoder.encode(text, "UTF-8")

    /** The body of a 2xx, else why not. */
    private fun answer(answer: Pair<Int, JsonObject?>): JsonObject {
        val (status, body) = answer
        if (status in 200..299) return body ?: throw CloudException(CloudException.Reason.Failed)
        // The contract names its refusals in `error`; the waitlist's limit has a `code`, as every create's.
        val code = body.text("code") ?: body.text("error")
        when {
            status == 429 -> throw OnboardingChatException(OnboardingChatException.Reason.Limited)
            code == "unavailable" -> throw OnboardingChatException(OnboardingChatException.Reason.Unavailable)
            code == "not_waiting" -> throw OnboardingChatException(OnboardingChatException.Reason.NotWaiting)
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

    private fun chat(body: JsonObject): OnboardingChat {
        val status = when (body.text("status")) {
            "working" -> ChatStatus.Working
            "waiting" -> ChatStatus.Waiting
            "completable" -> ChatStatus.Completable
            "completed" -> ChatStatus.Completed
            else -> throw CloudException(CloudException.Reason.Failed)
        }
        val items = (body["items"] as? JsonArray).orEmpty().mapNotNull { element ->
            val item = element as? JsonObject ?: return@mapNotNull null
            ChatItem(
                id = item.text("id") ?: return@mapNotNull null,
                role = when (item.text("role")) {
                    "agent" -> ChatRole.Agent
                    "user" -> ChatRole.User
                    else -> return@mapNotNull null
                },
                text = item.text("text").orEmpty(),
                optionId = item.text("option_id"),
                createdAt = item.text("created_at").orEmpty(),
            )
        }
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
        return OnboardingChat(status, items, if (status == ChatStatus.Waiting) input else ChatInput.None, server(body), body.text("cursor"))
    }

    private fun JsonObject?.text(key: String): String? = (this?.get(key) as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull

    companion object {
        /** The longest a read may wait, in seconds: the contract's, and under the API client's 30 s read timeout. */
        const val MAX_WAIT = 25
        private val json = Json { ignoreUnknownKeys = true }
    }
}
