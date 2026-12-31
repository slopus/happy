package com.slopus.happy.agent

import androidx.compose.runtime.Immutable
import com.slopus.happy.chat.bool
import com.slopus.happy.chat.long
import com.slopus.happy.chat.obj
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.put

/**
 * The server's read receipts (happy-cluster docs/sidebar-folders-mentions-presence.md §5.4),
 * the owner's alone, as desktop's Settings › Administration shows them: [enabled] off and no
 * conversation has receipts, [readTimesDays] how long read times are kept (0 keeps none), and
 * [smallGroupMaxMembers] the most members a conversation keeps read times with.
 */
@Immutable
data class ServerReceipts(val enabled: Boolean, val readTimesDays: Int, val smallGroupMaxMembers: Int) {
    /** These receipts with [key] (one of [ENABLED], [READ_TIMES_DAYS], [SMALL_GROUP]) set to [value]. */
    fun with(key: String, value: JsonPrimitive): ServerReceipts = when (key) {
        ENABLED -> copy(enabled = value.booleanOrNull ?: enabled)
        READ_TIMES_DAYS -> copy(readTimesDays = value.intOrNull ?: readTimesDays)
        SMALL_GROUP -> copy(smallGroupMaxMembers = value.intOrNull ?: smallGroupMaxMembers)
        else -> this
    }

    companion object {
        const val ENABLED = "receipts.enabled"
        const val READ_TIMES_DAYS = "receipts.readTimesDays"
        const val SMALL_GROUP = "receipts.smallGroupMaxMembers"
        const val DAYS_DEFAULT = 30
        const val DAYS_MAX = 365
        const val MEMBERS_DEFAULT = 100
        const val MEMBERS_MIN = 2
        const val MEMBERS_MAX = 100_000

        /** Desktop's choices; a value set some other way is listed after them. */
        val DAYS = listOf(0, 7, 30, 90, 365)
        val MEMBERS = listOf(10, 25, 50, 100, 500, 1_000)

        /**
         * From the configuration `GET` and `PATCH /v0/config` answer as `{ config }`: the owner's
         * value where `settings` has one, else the operator's, else the default.
         */
        fun of(config: JsonObject): ServerReceipts {
            val settings = config["settings"].obj
            val operator = config["operatorSettings"].obj
            fun value(key: String): JsonElement? = settings?.get(key) ?: operator?.get(key)
            return ServerReceipts(
                enabled = value(ENABLED).bool != false,
                readTimesDays = value(READ_TIMES_DAYS).long?.toInt()?.takeIf { it in 0..DAYS_MAX } ?: DAYS_DEFAULT,
                smallGroupMaxMembers = value(SMALL_GROUP).long?.toInt()?.takeIf { it in MEMBERS_MIN..MEMBERS_MAX } ?: MEMBERS_DEFAULT,
            )
        }
    }
}

/** Owner settings from one configuration. Only supporting servers return a Boolean for Happy MCP. */
@Immutable
data class ServerSettings(val receipts: ServerReceipts, val happyMcpEnabled: Boolean? = null) {
    fun with(key: String, value: JsonPrimitive): ServerSettings = when (key) {
        HAPPY_MCP -> if (happyMcpEnabled != null) copy(happyMcpEnabled = value.bool) else this
        else -> copy(receipts = receipts.with(key, value))
    }

    companion object {
        const val HAPPY_MCP = "happyMcp"

        fun of(answer: JsonObject): ServerSettings {
            val config = answer["config"].obj ?: answer
            return ServerSettings(ServerReceipts.of(config), config[HAPPY_MCP].obj?.get("enabled").bool)
        }
    }
}

class ServerSettingsSource(private val call: suspend (method: String, path: String, body: JsonElement?) -> JsonObject) {
    suspend fun read(): ServerSettings = ServerSettings.of(call("GET", "/v0/config", null))

    /** Happy MCP is a top-level section. Receipt keys remain in `settings`. */
    suspend fun save(key: String, value: JsonPrimitive): ServerSettings {
        val answer = call("PATCH", "/v0/config", buildJsonObject {
            if (key == ServerSettings.HAPPY_MCP) {
                put(key, buildJsonObject { put("enabled", value) })
                put("mutationId", UUID.randomUUID().toString())
            } else {
                put("settings", buildJsonObject { put(key, value) })
                put("mutationId", AgentClient.newId())
            }
        })
        return ServerSettings.of(answer)
    }
}

/**
 * One connection's [ServerSettings] as the Server page shows and changes them, kept for as long as
 * the session so leaving the page never drops a change it showed. Read while the page follows them
 * ([follow]): at once, on `config.updated` and on every reconnect. Each change shows at once, laid
 * over what the server last answered, and every read and change goes to the server one at a time
 * in the order asked, so no answer is older than one shown before it. A change refused shows what
 * the server holds again, unless a later change of the same key still waits, and is followed by a
 * read, as desktop does. Not thread-safe: run it on one thread ([scope] on the main dispatcher).
 */
class ServerSettingsEditor(private val source: ServerSettingsSource, events: SharedFlow<AgentEvent>, private val scope: CoroutineScope) {
    @Immutable
    data class State(
        val settings: ServerSettings? = null,
        val failed: Boolean = false,
        val savingReceipts: Boolean = false,
        val savingHappyMcp: Boolean = false,
        val saveFailed: Boolean = false,
    )

    /** What the server last answered. */
    private var held: ServerSettings? = null

    /** The last value of each key sent and not yet answered. */
    private val pending = LinkedHashMap<String, JsonPrimitive>()

    /** Reads (null) and changes, in the order asked. */
    private val asks = Channel<Pair<String, JsonPrimitive>?>(Channel.UNLIMITED)

    /** Whether a read waits its turn; another asked meanwhile would read the same. */
    private var readAsked = false
    private var followers = 0
    private val state = MutableStateFlow(State())
    val current: StateFlow<State> = state.asStateFlow()

    init {
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            for (ask in asks) if (ask == null) read() else send(ask.first, ask.second)
        }
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            events.collect { if ((it.type == "config.updated" || it.type == AgentEvent.HELLO) && followers > 0) refresh() }
        }
    }

    /** Reads now and on every change until the returned handle is closed. */
    fun follow(): AutoCloseable {
        followers += 1
        refresh()
        var closed = false
        return AutoCloseable {
            if (!closed) followers -= 1
            closed = true
        }
    }

    /** Reads again once the reads and changes asked before are done. */
    fun refresh() {
        if (held == null) state.update { it.copy(failed = false) }
        if (readAsked) return
        readAsked = true
        asks.trySend(null)
    }

    /** Shows [key] as [value] at once and sends it after what was asked before; nothing until read. */
    fun change(key: String, value: JsonPrimitive) {
        if (held == null || (key == ServerSettings.HAPPY_MCP && held?.happyMcpEnabled == null)) return
        pending[key] = value
        publish { it.copy(saveFailed = false) }
        asks.trySend(key to value)
    }

    private suspend fun read() {
        readAsked = false
        try {
            held = source.read()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
        }
        publish { it.copy(failed = held == null) }
    }

    private suspend fun send(key: String, value: JsonPrimitive) {
        val kept = try {
            held = source.save(key, value)
            true
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            false
        }
        if (pending[key] == value) pending.remove(key)
        publish { if (kept) it else it.copy(saveFailed = true) }
        // A change may be kept with its answer lost: say what the server holds.
        if (!kept) refresh()
    }

    private fun publish(change: (State) -> State) {
        val shown = held?.let { pending.entries.fold(it) { settings, (key, value) -> settings.with(key, value) } }
        state.update {
            change(it).copy(
                settings = shown,
                savingReceipts = pending.keys.any { key -> key != ServerSettings.HAPPY_MCP },
                savingHappyMcp = ServerSettings.HAPPY_MCP in pending,
            )
        }
    }
}
