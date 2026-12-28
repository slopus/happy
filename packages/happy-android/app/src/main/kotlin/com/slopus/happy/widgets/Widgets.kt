package com.slopus.happy.widgets

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.bool
import com.slopus.happy.chat.num
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.genui.GenUiForms
import com.slopus.happy.genui.GenUiMessage
import com.slopus.happy.genui.GenUiPicture
import com.slopus.happy.genui.RenderDocument
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.onSubscription
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * A widget: a named Gen UI card the whole server shares (happy-cluster's
 * Widgets, where health says `capabilities.widgets`), iOS's `Widget`. Its
 * card is compiled as an activity's is: [document] is its bare `render`,
 * and a picture in it is `media/<n>`, its `images[n]`, read from
 * `GET /v0/widgets/:id/media/:n?digest=`. Only its owner agent writes it;
 * its creator or a server owner deletes it.
 */
@Immutable
data class Widget(
    val id: String,
    val name: String,
    val description: String,
    val document: RenderDocument,
    val pictures: Map<String, GenUiPicture>,
    /** Each picture's digest, by its file: asked for with it, so a stale one is refused rather than drawn. */
    val digests: Map<String, String>,
    /** Changes on every write; UUIDv7, so newer is greater as text. */
    val version: String,
    val ownerAgentId: String,
    val createdByUserId: String?,
    val createdAt: Long,
    val updatedAt: Long,
    /** The card where a place draws it differently: without the nodes its author hides there. */
    val renders: Map<Place, RenderDocument> = emptyMap(),
    /** How its words stand in the language it was read in; null where none was asked for. Never shown. */
    val translation: WidgetTranslation? = null,
) {
    /** A place that may draw a widget its own way, by its name in the server's `renders`. */
    enum class Place(val key: String) { Sidebar("sidebar") }

    /** The card as [place] draws it: the whole one, unless the place has its own. */
    fun document(place: Place?): RenderDocument = place?.let(renders::get) ?: document

    /** Whether [userId] may delete it: its creator, or a server [owner]. */
    fun deletableBy(userId: String?, owner: Boolean): Boolean = owner || (userId != null && createdByUserId == userId)

    /** The path of its picture [file] at the digest it was read with; null for a file it doesn't hold. */
    fun mediaPath(file: String): String? {
        val picture = pictures[file] ?: return null
        val digest = digests[file]
        return "${PATH}/${AgentClient.escape(id)}/media/${picture.index}" + (digest?.let { "?digest=${AgentClient.escape(it)}" } ?: "")
    }

    companion object {
        const val PATH = "/v0/widgets"
        /** Every member hears it when one changes: a hint to read it again. */
        const val UPDATED = "widget.updated"
        /** Every member hears it when one's words are ready in a language: a hint too, at the version the widget already had. */
        const val TRANSLATED = "widget.translated"
        /** The sidebar's item for the Widgets page. */
        const val NAV_ITEM = "nav:widgets"
        /** What "Create a widget" types into the Chief of Staff's composer, unsent. */
        const val ASK = "Create a widget that shows "

        /** The sidebar's item for widget [id]. */
        fun item(id: String) = "widget:$id"

        /** The widget a sidebar item names, if it names one. */
        fun idOf(item: String): String? = item.takeIf { it.startsWith("widget:") }?.removePrefix("widget:")?.takeIf { it.isNotEmpty() }

        /** One widget as the server sends it; null without its ID, name or version. Forms are never a widget's. */
        fun parse(value: JsonElement?): Widget? {
            val o = value.obj ?: return null
            val id = o["id"].str?.takeIf { it.isNotEmpty() } ?: return null
            val name = o["name"].str ?: return null
            val version = o["version"].str ?: o["version"].num?.toString() ?: return null
            val pictures = GenUiPicture.list(o["images"])
            val digests = o["images"].arr.orEmpty().mapNotNull { image ->
                val file = image.obj?.get("file").str ?: return@mapNotNull null
                val digest = image.obj?.get("digest").str ?: return@mapNotNull null
                if (file in pictures) file to digest else null
            }.toMap()
            var document = GenUiMessage.document(o["render"], pictures.keys)
            if (GenUiForms.isForm(document)) document = GenUiMessage.document(null)
            // A place's card that can't be read leaves it the whole one.
            val renders = Place.entries.mapNotNull { place ->
                val sent = o["renders"].obj?.get(place.key) ?: return@mapNotNull null
                GenUiMessage.document(sent, pictures.keys).takeIf { it.drawable && !GenUiForms.isForm(it) }?.let { place to it }
            }.toMap()
            return Widget(
                id, name, o["description"].str.orEmpty(), document, pictures, digests, version,
                o["ownerAgentId"].str.orEmpty(), o["createdByUserId"].str, o["createdAt"].num?.toLong() ?: 0, o["updatedAt"].num?.toLong() ?: 0, renders,
                WidgetTranslation.parse(o["translation"]),
            )
        }

        /** `GET /v0/widgets`' answer, newest updated first. */
        fun parseAll(body: JsonObject): List<Widget> = sorted(body["widgets"].arr.orEmpty().mapNotNull(::parse))

        fun sorted(widgets: List<Widget>): List<Widget> = widgets.sortedWith(compareByDescending<Widget> { it.updatedAt }.thenBy { it.id })
    }
}

/**
 * How a widget's words stand in the [language] it was read in. `pending` and
 * `unavailable` draw as any other card; the words not translated are as
 * written.
 */
@Immutable
data class WidgetTranslation(val language: String, val status: Status) {
    enum class Status(val wire: String) { Original("original"), Ready("ready"), Pending("pending"), Unavailable("unavailable") }

    companion object {
        /** Null for none, or one that can't be read. */
        fun parse(value: JsonElement?): WidgetTranslation? {
            val o = value.obj ?: return null
            val language = o["language"].str?.takeIf { it.isNotEmpty() } ?: return null
            val status = Status.entries.firstOrNull { it.wire == o["status"].str } ?: return null
            return WidgetTranslation(language, status)
        }
    }
}

/** What `widget.updated` says. */
@Immutable
data class WidgetEvent(val widgetId: String, val version: String?, val deleted: Boolean) {
    companion object {
        fun parse(data: JsonObject): WidgetEvent? {
            val payload = data["payload"].obj ?: data
            val id = payload["widgetId"].str?.takeIf { it.isNotEmpty() } ?: return null
            return WidgetEvent(id, payload["version"].str, payload["deleted"].bool == true)
        }
    }
}

/** What `widget.translated` says: [widgetId]'s words in [language] are stored. */
@Immutable
data class WidgetTranslated(val widgetId: String, val language: String) {
    companion object {
        fun parse(data: JsonObject): WidgetTranslated? {
            val payload = data["payload"].obj ?: data
            val id = payload["widgetId"].str?.takeIf { it.isNotEmpty() } ?: return null
            return WidgetTranslated(id, payload["language"].str?.takeIf { it.isNotEmpty() } ?: return null)
        }
    }
}

/** Every live widget, newest updated first; [loaded] once the list has been read. */
@Immutable
data class WidgetsState(val loaded: Boolean = false, val widgets: List<Widget> = emptyList()) {
    fun widget(id: String): Widget? = widgets.firstOrNull { it.id == id }

    /**
     * The widget sidebar [item] names, where the person may delete it (its
     * creator, or a server owner; anyone where the server [gated] nothing):
     * what offers "Delete widget" in its sidebar menu.
     */
    fun deletable(item: String, userId: String?, owner: Boolean, gated: Boolean): Widget? {
        val widget = Widget.idOf(item)?.let(::widget) ?: return null
        return widget.takeIf { !gated || it.deletableBy(userId, owner) }
    }
}

/** What a chat draws for a widget an agent presented. */
sealed interface WidgetShown {
    /** The server keeps no widgets: the card as it was presented. */
    data object Unserved : WidgetShown
    /** The list isn't read yet: the card as it was presented meanwhile. */
    data object Loading : WidgetShown
    /** Deleted: the card as it was presented, said removed. */
    data object Gone : WidgetShown
    data class Live(val widget: Widget) : WidgetShown

    companion object {
        fun of(id: String, state: WidgetsState?): WidgetShown {
            if (state == null) return Unserved
            state.widget(id)?.let { return Live(it) }
            return if (state.loaded) Gone else Loading
        }
    }
}

/**
 * Every live widget on one server, followed while health says
 * `capabilities.widgets` (iOS's `WidgetLibrary`): read whole on every
 * connect, and one by one on `widget.updated`, which is only a hint. A read
 * never brings back what was deleted here or by an event, and an older copy
 * never replaces a newer one. A delete shows at once and comes back if the
 * server refuses it. Cancelled (the capability gone), there are none.
 *
 * Where the server translates, every read asks in [language]. A translation
 * finishes at the version already held, so a read of that version replaces
 * it, and `widget.translated` in our language reads it again. Another
 * language reads the list again: what is held stays until that answers, and
 * an answer still on its way in the last one is dropped.
 */
class WidgetStore(
    private val request: suspend (method: String, path: String, body: JsonObject?) -> JsonObject,
    private val events: SharedFlow<AgentEvent>,
    /** The language to read them in, as it is now and changes; null where the server doesn't translate. */
    private val language: Flow<String?> = flowOf(null),
    private val mutationId: () -> String = AgentClient::newId,
    private val log: (String) -> Unit = { android.util.Log.w(TAG, it) },
) {
    private val stateFlow = MutableStateFlow<WidgetsState?>(null)
    /** Null while not followed: the server keeps no widgets. */
    val state: StateFlow<WidgetsState?> = stateFlow.asStateFlow()
    private val lock = Mutex()
    /** Deleted here or said deleted: a list read that still has one keeps it out. */
    private val gone = HashSet<String>()

    /** What to read, one at a time and in the order it was asked. */
    private sealed interface Read {
        data object All : Read
        data class One(val id: String) : Read
        data class Translated(val told: WidgetTranslated) : Read
    }

    suspend fun follow() = try {
        stateFlow.value = WidgetsState()
        coroutineScope {
            val reads = Channel<Read>(Channel.UNLIMITED)
            // Read once the events are heard, so nothing said meanwhile is missed.
            events.onSubscription { launch { language.distinctUntilChanged().collectLatest { read(reads, it) } } }
                .filter { it.type == AgentEvent.HELLO || it.type == Widget.UPDATED || it.type == Widget.TRANSLATED }
                .collect { event ->
                    if (event.type == AgentEvent.HELLO) { reads.send(Read.All); return@collect }
                    if (event.type == Widget.TRANSLATED) {
                        // Weighed when its turn comes: the list that brings the widget may still be on its way.
                        WidgetTranslated.parse(event.data)?.let { reads.send(Read.Translated(it)) }
                        return@collect
                    }
                    val told = WidgetEvent.parse(event.data) ?: return@collect
                    if (told.deleted) {
                        lock.withLock { gone += told.widgetId; drop(told.widgetId) }
                    } else if (stateFlow.value?.widget(told.widgetId)?.version != told.version || told.version == null) {
                        reads.send(Read.One(told.widgetId))
                    }
                }
        }
    } finally {
        stateFlow.value = null
        gone.clear()
    }

    /** The whole list in [language], then each of [reads], until another language cancels it. */
    private suspend fun read(reads: Channel<Read>, language: String?) {
        readAll(language)
        for (read in reads) when (read) {
            Read.All -> readAll(language)
            is Read.One -> readOne(read.id, language)
            is Read.Translated -> if (read.told.language == language && stateFlow.value?.widget(read.told.widgetId) != null) readOne(read.told.widgetId, language)
        }
    }

    /**
     * Deletes [id] under one mutation ID: gone at once, back where the
     * server refuses (a 404 is already gone), and the refusal thrown.
     */
    suspend fun delete(id: String) {
        val held = lock.withLock {
            val held = stateFlow.value?.widget(id) ?: return
            gone += id
            drop(id)
            held
        }
        try {
            request("DELETE", "${Widget.PATH}/${AgentClient.escape(id)}", buildJsonObject { put("mutationId", mutationId()) })
        } catch (e: AgentApiException) {
            if (e.status == 404) return
            lock.withLock {
                gone -= id
                stateFlow.value?.let { state -> if (state.widget(id) == null) stateFlow.value = state.copy(widgets = Widget.sorted(state.widgets + held)) }
            }
            throw e
        }
    }

    private suspend fun readAll(language: String?) {
        val read = try {
            Widget.parseAll(request("GET", Widget.PATH + asked(language), null))
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            log("Couldn't read the widgets: ${e.javaClass.simpleName} ${e.message.orEmpty()}")
            return
        }
        lock.withLock {
            // The language changed while it was on its way.
            currentCoroutineContext().ensureActive()
            val ids = read.mapTo(HashSet()) { it.id }
            gone.retainAll(ids)
            val held = stateFlow.value?.widgets.orEmpty().associateBy { it.id }
            val next = read.filter { it.id !in gone }.map { widget -> held[widget.id]?.takeIf { it.version > widget.version } ?: widget }
            stateFlow.value = WidgetsState(loaded = true, widgets = Widget.sorted(next))
        }
    }

    private suspend fun readOne(id: String, language: String?) {
        val read = try {
            Widget.parse(request("GET", "${Widget.PATH}/${AgentClient.escape(id)}${asked(language)}", null))
        } catch (e: AgentApiException) {
            if (e.status != 404) return
            null
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            return
        }
        lock.withLock {
            currentCoroutineContext().ensureActive()
            val state = stateFlow.value ?: return
            if (read == null) {
                gone += id
                drop(id)
                return
            }
            if (id in gone) return
            if ((state.widget(id)?.version ?: "") > read.version) return
            stateFlow.value = state.copy(widgets = Widget.sorted(state.widgets.filter { it.id != id } + read))
        }
    }

    private fun asked(language: String?) = language?.let { "?language=${AgentClient.escape(it)}" }.orEmpty()

    private fun drop(id: String) {
        val state = stateFlow.value ?: return
        if (state.widget(id) != null) stateFlow.value = state.copy(widgets = state.widgets.filter { it.id != id })
    }

    companion object {
        private const val TAG = "Widgets"
        /** Health's flag of a server that keeps widgets. */
        const val CAPABILITY = "widgets"
        /** Health's flag of a server that translates them; only then is a language asked for. */
        const val TRANSLATIONS = "widgetTranslations"
    }
}
