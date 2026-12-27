package com.slopus.happy.clienttools

import androidx.annotation.StringRes
import com.slopus.happy.R
import com.slopus.happy.agent.HappyUrls
import com.slopus.happy.connection.CloudInviteLink
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

enum class ClientToolEffect(val wire: String) {
    /** Changes nothing. */
    Read("read"),
    /** Changes only what is on screen. */
    View("view"),
    /** Creates or changes something. */
    Write("write"),
}

enum class ClientToolConfirmation(val wire: String) { Never("never"), Always("always") }

/** A call that can't be done: [message] is for the model, in English. */
class ClientToolRefusal(override val message: String) : Exception(message)

/** One argument the person is shown when asked: a [label] in the app's words, and what the agent wrote, as it is or by the name the app has for it ([kind]). */
data class ClientToolDetail(@StringRes val label: Int, val value: String, val kind: Kind = Kind.Text) {
    enum class Kind {
        Text,
        /** An agent's ID, shown as its conversation's title. */
        Conversation,
        /** A tab's name on the wire, shown as the app names the place. */
        Tab,
    }
}

/** A tool's arguments: the JSON Schema agents see, and [read], which makes them [A] or throws a [ClientToolRefusal]. */
class ClientToolInput<A>(val schema: JsonObject, val read: (JsonObject) -> A)

/**
 * One thing an agent may do in this app: all there is to it, so a new tool
 * is one more entry in [ClientToolRegistry.tools].
 */
class ClientTool<A>(
    val name: String,
    /** For the model. */
    val description: String,
    val input: ClientToolInput<A>,
    val effect: ClientToolEffect,
    val confirmation: ClientToolConfirmation = ClientToolConfirmation.Never,
    val timeoutMillis: Long = ClientToolCall.TIMEOUT_MILLIS,
    /** Its name in Settings' list. */
    @StringRes val label: Int,
    /** The prompt's question, in the app's own words. */
    @StringRes val ask: Int,
    /** A line under what the agent wrote, where the question leaves something to say. */
    @StringRes val note: Int? = null,
    /** The arguments that matter to someone deciding. */
    val details: (A) -> List<ClientToolDetail> = { emptyList() },
    /** Does it, on the main thread, and says what the model reads; throws a [ClientToolRefusal] when it can't. */
    val run: suspend ClientToolsScreen.(A) -> JsonElement,
) {
    /** As a registration declares it. */
    val wire: JsonObject = buildJsonObject {
        put("name", name)
        put("description", description)
        put("inputSchema", input.schema)
        put("effect", effect.wire)
        put("confirmation", confirmation.wire)
        put("timeoutMs", timeoutMillis)
    }

    /** This tool with [arguments] read, ready to be asked about and run. */
    internal fun prepare(arguments: JsonObject): Prepared {
        val read = input.read(arguments)
        return Prepared(this, details(read)) { screen -> screen.run(read) }
    }

    internal class Prepared(val tool: ClientTool<*>, val details: List<ClientToolDetail>, val run: suspend (ClientToolsScreen) -> JsonElement)
}

/** What is on screen, for the model. [url] is a link the app opens again, where there is one. */
data class ClientToolsView(val kind: String, val title: String? = null, val url: String? = null)

/** The app's screens as the tools use them, all on the main thread. Each throws a [ClientToolRefusal] for what it can't do. */
interface ClientToolsScreen {
    fun currentView(): ClientToolsView
    suspend fun openLink(url: String)
    suspend fun switchTab(tab: String)
    /** Adds [text] to the end of a draft and shows it, never sending: [agentId]'s, or a new task's. False when it is saved but may not be on screen yet. */
    suspend fun createDraft(text: String, agentId: String?): Boolean
    suspend fun openWebPage(url: String)
}

/** Every tool this app offers. */
object ClientToolRegistry {
    const val MAX_URL = 4_096
    const val MAX_DRAFT = 20_000

    /** The tools while the app has [tabs] to switch between. */
    fun tools(tabs: List<String>): List<ClientTool<*>> = listOf(
        ClientTool(
            name = "get_current_view",
            description = "Says what is on the screen of the person's Happy app: the kind of page, its title, and a happy:// link to it where it has one.",
            input = none,
            effect = ClientToolEffect.Read,
            label = R.string.client_tools_name_get_current_view,
            ask = R.string.client_tools_ask_get_current_view,
            note = R.string.client_tools_note_get_current_view,
        ) {
            val view = currentView()
            buildJsonObject {
                view.url?.let { put("url", it) }
                put("kind", view.kind)
                view.title?.let { put("title", it) }
            }
        },
        ClientTool(
            name = "open_link",
            description = "Opens a happy:// link in the person's Happy app: a conversation (happy://agents/<id>), channel, artifact, Space, vault, file, person or settings page. " +
                "Not for web pages: use open_web_page.",
            input = input(required = listOf("url"), "url" to text("A happy:// link.", MAX_URL)) { arguments ->
                val url = arguments.required("url", MAX_URL)
                if (!HappyUrls.owns(url) || HappyUrls.parse(url) == null) throw ClientToolRefusal("This is not a happy:// link the app can open.")
                url
            },
            effect = ClientToolEffect.View,
            label = R.string.client_tools_name_open_link,
            ask = R.string.client_tools_ask_open_link,
            details = { listOf(ClientToolDetail(R.string.client_tools_detail_link, it)) },
        ) { url ->
            openLink(url)
            buildJsonObject { put("opened", url) }
        },
        ClientTool(
            name = "switch_tab",
            description = "Shows one of the main places of the person's Happy app, leaving the page they are on. `feed` is Activity, `inbox` the inbox, `files` the vaults.",
            input = input(
                required = listOf("tab"),
                "tab" to buildJsonObject { put("type", "string"); put("enum", JsonArray(tabs.map(::JsonPrimitive))) },
            ) { arguments ->
                arguments.required("tab", 64).also { if (it !in tabs) throw ClientToolRefusal("The app has no such tab now. It has: ${tabs.joinToString()}.") }
            },
            effect = ClientToolEffect.View,
            label = R.string.client_tools_name_switch_tab,
            ask = R.string.client_tools_ask_switch_tab,
            details = { listOf(ClientToolDetail(R.string.client_tools_detail_tab, it, ClientToolDetail.Kind.Tab)) },
        ) { tab ->
            switchTab(tab)
            buildJsonObject { put("tab", tab) }
        },
        ClientTool(
            name = "create_draft",
            description = "Adds text to the end of an unsent draft in the person's Happy app and shows it: the message box of the conversation `agentId`, or of a new task without it. " +
                "It never replaces what is there and never sends: the person reads it and sends it. " +
                "`shown` false in the result means the text is saved but may not be on their screen yet: don't tell them it is.",
            input = input(
                required = listOf("text"),
                "text" to text("The text to add.", MAX_DRAFT),
                "agentId" to text("The conversation's agent ID. Leave it out for a new task.", 64),
            ) { arguments -> Draft(arguments.required("text", MAX_DRAFT), arguments.optional("agentId", 64)) },
            effect = ClientToolEffect.Write,
            label = R.string.client_tools_name_create_draft,
            ask = R.string.client_tools_ask_create_draft,
            note = R.string.client_tools_note_create_draft,
            details = { draft ->
                listOfNotNull(ClientToolDetail(R.string.client_tools_detail_text, draft.text), draft.agentId?.let { ClientToolDetail(R.string.client_tools_detail_conversation, it, ClientToolDetail.Kind.Conversation) })
            },
        ) { draft ->
            val shown = createDraft(draft.text, draft.agentId)
            buildJsonObject { put("saved", true); put("shown", shown); put("sent", false) }
        },
        ClientTool(
            name = "open_web_page",
            description = "Opens an https web page on the person's phone, as tapping a link does. They are asked first and see the full address.",
            input = input(required = listOf("url"), "url" to text("The page's https address.", MAX_URL)) { webPage(it.required("url", MAX_URL)) },
            effect = ClientToolEffect.View,
            confirmation = ClientToolConfirmation.Always,
            label = R.string.client_tools_name_open_web_page,
            ask = R.string.client_tools_ask_open_web_page,
            details = { listOf(ClientToolDetail(R.string.client_tools_detail_address, it)) },
        ) { url ->
            openWebPage(url)
            buildJsonObject { put("opened", url) }
        },
    )

    /** What Settings calls the tool [name]; null for one this build no longer has. */
    @StringRes fun label(name: String): Int? = tools(emptyList()).firstOrNull { it.name == name }?.label

    private class Draft(val text: String, val agentId: String?)

    /**
     * [url] as it is both shown and opened: its canonical form, whose host is
     * ASCII, so no look-alike letters or hidden characters pass for another
     * address. No name before an `@`, which would read as the site.
     */
    private fun webPage(url: String): String {
        val page = url.toHttpUrlOrNull()?.takeIf { it.isHttps } ?: throw ClientToolRefusal("Only a full https:// address can be opened.")
        if (page.encodedUsername.isNotEmpty() || page.encodedPassword.isNotEmpty()) throw ClientToolRefusal("An address with a user name or password in it can't be opened.")
        // Only the fragment may still hold other letters.
        val shown = page.toString().let { address ->
            if (address.all { it.code < 0x80 }) address
            else address.encodeToByteArray().joinToString("") { byte -> if (byte >= 0) byte.toInt().toChar().toString() else "%%%02X".format(java.util.Locale.ROOT, byte.toInt() and 0xff) }
        }
        // An invite's token must reach no browser, and only the person joins a server.
        if (CloudInviteLink.of(shown) != null) throw ClientToolRefusal("A Happy Cloud invite can only be opened by the person.")
        return shown
    }

    private val none = input<Unit>(required = emptyList()) { }

    private fun text(description: String, max: Int): JsonObject = buildJsonObject {
        put("type", "string")
        put("description", description)
        put("minLength", 1)
        put("maxLength", max)
    }

    private fun <A> input(required: List<String>, vararg properties: Pair<String, JsonObject>, read: (JsonObject) -> A) = ClientToolInput(
        buildJsonObject {
            put("type", "object")
            put("properties", JsonObject(properties.toMap()))
            if (required.isNotEmpty()) put("required", JsonArray(required.map(::JsonPrimitive)))
            put("additionalProperties", false)
        },
        read,
    )

    private fun JsonObject.required(name: String, max: Int): String = optional(name, max) ?: throw ClientToolRefusal("`$name` is missing.")

    /** The server checked the arguments against the schema; what acts on them checks again. */
    private fun JsonObject.optional(name: String, max: Int): String? {
        val value = this[name]?.takeUnless { it is JsonNull } ?: return null
        val text = (value as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull ?: throw ClientToolRefusal("`$name` must be a string.")
        if (text.isBlank() || text.length > max) throw ClientToolRefusal("`$name` must have 1 to $max characters.")
        return text
    }
}
