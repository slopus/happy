package com.slopus.happy.connection

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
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
    /** That card's own words, as the agent wrote them (`offers_copy`): each one left out is the app's own. */
    val offersCopy: StepCopy? = null,
    /** A user's item from several options ticked together: their ids, with their labels joined as [text]. */
    val optionIds: List<String> = emptyList(),
    /** An agent's item's pictures, recordings, links and files, shown under its words (up to 4). */
    val attachments: List<ChatAttachment> = emptyList(),
    /** A user's item an app sent for them (a step's answer): never a bubble; its card says it. */
    val hidden: Boolean = false,
)

/**
 * A step card's words as the agent wrote them (`StepCopy`), every one optional: the app's own string stands for each
 * left out. [screenTitle] and [screenBody] are the handoff screen's (the computer step on a phone), [waitingTitle] and
 * [waitingBody] that screen's once the computer is approved. A body is always plain text; its `…Markdown` is there
 * where the agent wrote Markdown, and is what is drawn then.
 */
data class StepCopy(
    val title: String? = null,
    val body: String? = null,
    val primaryLabel: String? = null,
    val skipLabel: String? = null,
    val skippedText: String? = null,
    val doneText: String? = null,
    val screenTitle: String? = null,
    val screenBody: String? = null,
    val bodyMarkdown: String? = null,
    val screenBodyMarkdown: String? = null,
    val waitingTitle: String? = null,
    val waitingBody: String? = null,
    val waitingBodyMarkdown: String? = null,
)

/**
 * The chat's one picture type, everywhere it shows one (an attachment, an option's tile, the Chief of Staff's face):
 * at a public https [url], or the chat's own [media] by its sha256, read from the chat's media route with the chat's
 * own auth ([OnboardingChatApi.media]). Exactly one of the two.
 */
data class ChatImage(val url: String?, val media: String?, val mime: String? = null, val width: Int? = null, val height: Int? = null) {
    /** What it is known by, in the viewer and the image caches. */
    val key: String get() = media?.let { "onboarding-chat/media/$it" } ?: "onboarding-chat/url/$url"
}

/**
 * One attachment of an agent's item: a picture or recording shown inline as other chats show theirs, or a link or file
 * shown as a row that opens in the app.
 */
sealed interface ChatAttachment {
    data class Image(val image: ChatImage) : ChatAttachment

    /**
     * A recording at [source] (a URL or the chat's media, as a picture's), [title] its name. [youtube]: its address is a
     * YouTube video's, played only in YouTube's own embedded player; that URL is never given to a player of ours.
     */
    data class Video(val source: ChatImage, val title: String? = null, val youtube: YouTube? = null) : ChatAttachment

    /** A YouTube video by its 11-character [id], from [start] seconds in when given ([YouTubeLinks] reads it from the address). */
    data class YouTube(val id: String, val start: Int? = null) {
        /** YouTube's own embedded player, its privacy-enhanced host, with no related videos from other channels. */
        val embed: String get() = "https://www.youtube-nocookie.com/embed/$id?rel=0" + (start?.let { "&start=$it" } ?: "")

        /** Its still until the player has loaded: YouTube's 4:3 one, cropped to the tile's 16:9. */
        val thumbnail: String get() = "https://i.ytimg.com/vi/$id/hqdefault.jpg"
    }

    /** A page or a file at [url], opened in the app; [file]: a document (a PDF), not a page. */
    data class Link(val url: String, val title: String? = null, val file: Boolean = false) : ChatAttachment
}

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

/** One option; [image]: a picture shown as its tile, the label under it (a Chief of Staff's face to pick). */
data class ChatOption(val id: String, val label: String, val image: ChatImage? = null)

/**
 * What goes under the transcript: nothing, a text field, options to tap, a setup step's card
 * (the card is in the transcript, so nothing more under it) or the looks to pick from. It
 * matters only while [ChatStatus.Waiting]. A kind this app doesn't know reads as [Text].
 */
sealed interface ChatInput {
    data object None : ChatInput

    data class Text(val placeholder: String?) : ChatInput

    /**
     * [placeholder]: the field's, where the options take words too (`text`), typed instead of a tap. [multiple]: one or
     * more are ticked, then Continue sends them together ([ChatMessage.Options]).
     */
    data class Options(val options: List<ChatOption>, val placeholder: String? = null, val multiple: Boolean = false) : ChatInput

    /** The agent waits on the setup step [step]: the server answers it itself once the step is done or skipped. */
    data class Step(val step: String, val focus: String? = null, val copy: StepCopy? = null) : ChatInput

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
    /**
     * `typing` while [ChatStatus.Waiting]: the agent's turn is open on what the person never sees (a step that changed:
     * consent given, a device present), its card still live. False from a server that doesn't say.
     */
    val wokenByStep: Boolean = false,
    /**
     * `input.topic`: the fixed subject the server puts on what it asks (`team_size`, `website`), beside its kind.
     * Null while nothing is asked, and from a server that doesn't say. Only analytics reads it.
     */
    val topic: String? = null,
    val continueOnDesktop: Boolean = false,
)

/** What became of an answer: [Accepted] as [item], or [Superseded], the agent having moved past what it answered. */
sealed interface ChatOutcome {
    data class Accepted(val item: ChatItem?) : ChatOutcome

    data object Superseded : ChatOutcome
}

/** An answer's response: the read's body, and what became of the answer. */
data class ChatAnswer(val chat: OnboardingChat, val outcome: ChatOutcome)

/** What the person sends: words, an option's id, or the ids of several ticked together. */
sealed interface ChatMessage {
    /** A non-presence gate that finished while its card was awaited. */
    data class Step(val id: String) : ChatMessage

    data class Text(val text: String) : ChatMessage

    data class Option(val id: String) : ChatMessage

    /** `option_ids`: 1 to 8 distinct ids of a `multiple` input's options. */
    data class Options(val ids: List<String>) : ChatMessage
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
    /**
     * `POST /v1/servers {onboarding_chat: true}`: a temporary server whose chat is open, or the account's own one.
     * [idempotencyKey] is this create's own, the same on every retry of it ([CloudAccount.create]).
     */
    suspend fun create(idempotencyKey: String): CloudServer

    /** `GET /v1/servers/{id}/onboarding-chat?after&wait`: waits up to [wait] seconds for something after [after]. The first read starts the chat. */
    suspend fun read(server: String, after: String?, wait: Int): OnboardingChat

    /**
     * `POST …/messages`: [message] answers the agent item [replyTo], which is also the answer's
     * idempotency key, so the same body sent again is taken once.
     */
    suspend fun send(server: String, replyTo: String, message: ChatMessage): ChatAnswer

    /** `POST …/complete`, only while [ChatStatus.Completable]: the server under its real name and URL. The same again when repeated. */
    suspend fun complete(server: String): CloudServer

    /** `GET …/media/{sha256}`: the chat's own media [digest]'s bytes, as the chat's own; null where they can't be had. */
    suspend fun media(server: String, digest: String): ByteArray? = null
}

/**
 * [OnboardingChatApi] at Happy Cloud's API, as [account]. Each read carries [context], what this device tells the
 * agent about its person ([OnboardingContext.header]), when it has any.
 */
class CloudOnboardingChat(
    private val account: CloudAccount,
    private val context: () -> String? = { null },
    private val signIn: Long? = account.signIn.value,
) : OnboardingChatApi {
    override suspend fun create(idempotencyKey: String): CloudServer = server(
        answer(account.request("POST", "/v1/servers", JsonObject(mapOf("onboarding_chat" to JsonPrimitive(true), "idempotency_key" to JsonPrimitive(idempotencyKey))), signIn = signIn)),
    )

    override suspend fun read(server: String, after: String?, wait: Int): OnboardingChat {
        val query = listOfNotNull(after?.let { "after=${encode(it)}" }, "wait=${wait.coerceIn(0, MAX_WAIT)}").joinToString("&")
        val headers = context()?.let { mapOf(CONTEXT_HEADER to it) }.orEmpty()
        return chat(answer(account.request("GET", "${path(server)}?$query", headers = headers, signIn = signIn)))
    }

    override suspend fun send(server: String, replyTo: String, message: ChatMessage): ChatAnswer {
        val body = when (message) {
            is ChatMessage.Step -> mapOf(
                "reply_to" to JsonPrimitive(replyTo),
                "step" to JsonObject(mapOf("id" to JsonPrimitive(message.id), "outcome" to JsonPrimitive("installed"))),
            )
            is ChatMessage.Text -> mapOf("reply_to" to JsonPrimitive(replyTo), "text" to JsonPrimitive(message.text))
            is ChatMessage.Option -> mapOf("reply_to" to JsonPrimitive(replyTo), "option_id" to JsonPrimitive(message.id))
            is ChatMessage.Options -> mapOf("reply_to" to JsonPrimitive(replyTo), "option_ids" to JsonArray(message.ids.map(::JsonPrimitive)))
        }
        val root = answer(account.request("POST", "${path(server)}/messages", JsonObject(body), signIn = signIn))
        val answer = root["answer"] as? JsonObject
        val outcome = when (answer.text("outcome")) {
            "accepted" -> ChatOutcome.Accepted((answer?.get("item") as? JsonObject)?.let(::item))
            "superseded" -> ChatOutcome.Superseded
            // An answer with no outcome isn't one this client can read: final, as trying again gets the same.
            else -> throw CloudException(CloudException.Reason.Failed)
        }
        return ChatAnswer(chat(root), outcome)
    }

    // An empty object, as iOS sends: OkHttp refuses to build a POST without a body, so none never left the phone.
    override suspend fun complete(server: String): CloudServer = server(answer(account.request("POST", "${path(server)}/complete", JsonObject(emptyMap()), signIn = signIn)))

    /** The chat's media is the API's, under the account's session: [CloudAccount.image] reads it (and keeps it, as its digest never changes). */
    override suspend fun media(server: String, digest: String): ByteArray? =
        digest.takeIf(OnboardingChatJson::isDigest)?.let { account.image("${account.api.value}${path(server)}/media/$it", signIn) }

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

        /** The header a read tells the agent this device's [OnboardingContext] in. */
        const val CONTEXT_HEADER = "Happy-Onboarding-Context"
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
            wokenByStep = waiting && (body["typing"] as? JsonPrimitive)?.booleanOrNull == true,
            continueOnDesktop = status != ChatStatus.Completed && (body["continue_on_desktop"] as? JsonPrimitive)?.booleanOrNull == true,
            topic = (body["input"] as? JsonObject).text("topic").takeIf { waiting },
        )
    }

    /** A read's `input`. Options may take words too: their `text` object, with the field's placeholder if it names one. */
    private fun input(input: JsonObject?): ChatInput = when (input.text("kind")) {
        null, "none" -> ChatInput.None
        "text" -> ChatInput.Text(input.text("placeholder")?.takeIf { it.isNotBlank() })
        // A step with no id is nothing this app can show a card for: words, as any kind it doesn't know.
        "step" -> input.text("step")?.let { ChatInput.Step(it, input.text("focus"), stepCopy(input?.get("copy") as? JsonObject)) } ?: ChatInput.Text(null)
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
                ChatOption(option.text("id") ?: return@mapNotNull null, option.text("label").orEmpty(), image((option["image"] as? JsonObject)))
            },
            placeholder = (input?.get("text") as? JsonObject).text("placeholder")?.takeIf { it.isNotBlank() },
            multiple = (input?.get("multiple") as? JsonPrimitive)?.booleanOrNull == true,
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
        offersCopy = stepCopy(item["offers_copy"] as? JsonObject),
        optionIds = (item["option_ids"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.takeIf { id -> id.isString }?.content },
        attachments = (item["attachments"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonObject)?.let(::attachment) }.take(MAX_ATTACHMENTS),
        hidden = (item["hidden"] as? JsonPrimitive)?.booleanOrNull == true,
    )

    /** `offers_copy`: its non-blank words; null when it says none. */
    private fun stepCopy(body: JsonObject?): StepCopy? {
        if (body == null) return null
        fun word(key: String) = body.text(key)?.takeIf { it.isNotBlank() }
        return StepCopy(
            title = word("title"), body = word("body"), primaryLabel = word("primary_label"), skipLabel = word("skip_label"),
            skippedText = word("skipped_text"), doneText = word("done_text"), screenTitle = word("screen_title"), screenBody = word("screen_body"),
            bodyMarkdown = word("body_markdown"), screenBodyMarkdown = word("screen_body_markdown"),
            waitingTitle = word("waiting_title"), waitingBody = word("waiting_body"), waitingBodyMarkdown = word("waiting_body_markdown"),
        ).takeIf { it != StepCopy() }
    }

    /** An attachment of a kind this app knows, with a source it can read (an https URL, or a digest); anything else is left out. */
    private fun attachment(body: JsonObject): ChatAttachment? {
        val title = body.text("title")?.lineSequence()?.firstOrNull()?.trim()?.takeIf { it.isNotEmpty() }
        return when (body.text("kind")) {
            "image" -> image(body)?.let(ChatAttachment::Image)
            "video" -> image(body)?.let { source ->
                // YouTube is read from the address itself; one with no video (a channel) is its link, never a recording to play.
                val youtube = source.url?.let(YouTubeLinks::video)
                if (youtube == null && source.url?.let(YouTubeLinks::isYouTube) == true) ChatAttachment.Link(source.url, title)
                else ChatAttachment.Video(source, title, youtube)
            }
            // Rows open a page: only a URL.
            "link", "file" -> body.text("url")?.takeIf(::isHttps)?.let { ChatAttachment.Link(it, title, file = body.text("kind") == "file") }
            else -> null
        }
    }

    /** An option's picture: `{url}` or `{media, mime, width?, height?}`. */
    private fun image(body: JsonObject?): ChatImage? {
        if (body == null) return null
        val url = body.text("url")?.takeIf(::isHttps)
        val media = body.text("media")?.takeIf(::isDigest)
        if (url == null && media == null) return null
        return ChatImage(url, media.takeIf { url == null }, body.text("mime"), body.int("width"), body.int("height"))
    }

    private fun isHttps(url: String) = url.startsWith("https://", ignoreCase = true) && url.length <= MAX_URL

    /** A sha256 in hex: the only thing a media path segment may be. */
    fun isDigest(value: String) = value.length == 64 && value.all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' }

    private fun JsonObject.int(key: String): Int? = (this[key] as? JsonPrimitive)?.takeUnless { it.isString }?.contentOrNull?.toDoubleOrNull()?.toInt()?.takeIf { it > 0 }

    /** The most attachments one item carries. */
    private const val MAX_ATTACHMENTS = 4

    /** The contract's longest attachment URL. */
    private const val MAX_URL = 2048

    private fun JsonObject?.text(key: String): String? = (this?.get(key) as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
}
