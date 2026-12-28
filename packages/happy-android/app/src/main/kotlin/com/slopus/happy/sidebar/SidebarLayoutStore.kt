package com.slopus.happy.sidebar

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.EntityAvatarChange
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.long
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.onSubscription
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * One member's new sidebar on one server, as the server lays it out and
 * orders it (happy-cluster docs/sidebar-layout.md; desktop's
 * happyAgentSidebarLayoutStore). Every action applies to the shown space; it
 * shows at once, is sent in the order it was made under one mutation ID for
 * all its tries, and the server's answer settles it. An answer or a read is
 * kept only when its revision is not older than what is held, and the last one
 * is kept on the phone ([keep]) to draw at once next time, offline too.
 *
 * Live while [follow]ed: read on every connection's `hello`, and again on a
 * `sidebar.updated` naming a newer revision, until a read holds it. A change
 * the network keeps from the server waits and is sent again, under the same
 * mutation ID, until one is answered; one the server refuses is let go, said
 * ([State.failed]), and what the server holds is read again.
 */
class SidebarLayoutStore(
    private val call: suspend (method: String, path: String, body: JsonElement?) -> JsonObject,
    private val events: SharedFlow<AgentEvent>,
    private val scope: CoroutineScope,
    /** The last layout kept on the phone, with the space it showed. */
    private val kept: suspend () -> JsonObject? = { null },
    private val keep: suspend (JsonObject) -> Unit = {},
    private val newId: () -> String = AgentClient::newId,
    private val retryAfter: Long = 1_000,
    /** `PUT` or, for null, `DELETE /v0/sidebar/folders/{id}/avatar`: the whole sidebar, as every change answers. */
    private val avatar: suspend (folderId: String, change: EntityAvatarChange?) -> JsonObject = { _, _ -> throw UnsupportedOperationException() },
) {
    @Immutable
    data class State(
        /** The server's layout, read now or kept from before; until then the Home every member starts with. */
        val loaded: Boolean = false,
        /** Every space in the order they are swiped through, the changes not yet answered laid over the server's. Never empty. */
        val spaces: List<SidebarSpace> = SidebarLayout.Starting.spaces,
        /** The space shown: the phone's own choice. */
        val space: SidebarSpace = spaces.first(),
        /** The last change the server refused, until dismissed or the next change. */
        val failed: Boolean = false,
        /** Every folder standing in one of the spaces, the changes not yet answered laid over the server's. */
        val folders: List<SidebarFolder> = emptyList(),
        /** The folders shown open: the phone's own choice, kept with the layout. */
        val expanded: Set<String> = emptySet(),
        /** A folder whose link was opened, for home to bring its row on screen, until [revealed]. */
        val revealing: String? = null,
    ) {
        /** The folders standing in the space shown. */
        val shownFolders: List<SidebarFolder> get() = folders.filter { space.stands(it.key) }
    }

    private class Queued(val op: SidebarOp, val mutationId: String)

    private val lock = Any()
    private var confirmed: SidebarLayout? = null
    private var confirmedJson: JsonObject? = null
    /** The newest revision the server announced; reads go on until they hold it. */
    private var announced = -1L
    private var queue: List<Queued> = emptyList()
    private var chosen: String? = null
    private var expanded: Set<String> = emptySet()
    private var revealing: String? = null
    /** Folders whose link was opened before the layout was read. */
    private var opening: List<String> = emptyList()
    private var failed = false
    /** What the server named the spaces, widgets and splits made here, by the ID they were shown under. */
    private val named = HashMap<String, String>()
    /** A writer is sending the queue. */
    private var writing = false

    private val stateFlow = MutableStateFlow(State())
    val state: StateFlow<State> = stateFlow.asStateFlow()

    private val rereads = Channel<Unit>(Channel.CONFLATED)
    /** A connection came back: a change waiting on the network is sent again at once. */
    private val wakes = Channel<Unit>(Channel.CONFLATED)

    init {
        scope.launch {
            val stored = try {
                kept()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                null
            } ?: return@launch
            val layout = SidebarLayout.parse(stored["sidebar"]) ?: return@launch
            synchronized(lock) {
                if (confirmed != null) return@launch
                confirmed = layout
                confirmedJson = stored["sidebar"].obj
                if (chosen == null) chosen = stored["space"].str
                stored["expanded"].arr?.mapNotNullTo(HashSet()) { it.str }?.let { expanded = expanded + it }
            }
            publish()
        }
    }

    /** Cloud supplies the layout at the session's hello, including when there's no subscription yet. */
    internal fun connected(snapshot: JsonObject?) {
        wakes.trySend(Unit)
        val layout = snapshot?.let(SidebarLayout::parse)
        if (snapshot != null && layout != null) {
            adopt(snapshot, layout)
            publishAndOpen()
            if (synchronized(lock) { (confirmed?.revision ?: -1) >= announced }) return
        }
        rereads.trySend(Unit)
    }

    /** Follows the layout until cancelled. */
    suspend fun follow(sessionConnects: Boolean = false) = coroutineScope {
        launch {
            for (ask in rereads) readUntilCurrent()
        }
        events.onSubscription { if (!sessionConnects) emit(AgentEvent(null, AgentEvent.HELLO, JsonObject(emptyMap()))) }
            .filter { it.type == UPDATED || (!sessionConnects && it.type == AgentEvent.HELLO) }
            .collect { event ->
                if (event.type == AgentEvent.HELLO) {
                    connected(null)
                    return@collect
                }
                val revision = event.data["revision"].long
                if (revision != null) synchronized(lock) {
                    if (revision <= (confirmed?.revision ?: -1)) return@collect
                    announced = maxOf(announced, revision)
                }
                rereads.trySend(Unit)
            }
    }

    /** Reads `GET /v0/sidebar` until what is held is the newest revision announced, ever more slowly while a read comes back older. */
    private suspend fun readUntilCurrent() {
        var wait = retryAfter
        while (true) {
            val before = synchronized(lock) { confirmed?.revision ?: -1 }
            val read = try {
                call("GET", SidebarOp.PATH, null)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                null
            }
            read?.let { adopt(it) }
            publishAndOpen()
            val (held, wanted) = synchronized(lock) { (confirmed?.revision ?: -1) to announced }
            if (read != null && held >= wanted) return
            if (read != null && held > before) continue
            delay(wait)
            wait = minOf(wait * 2, retryAfter * 30)
        }
    }

    private fun publishAndOpen() {
        publish()
        val opened = synchronized(lock) { opening.also { if (confirmed != null) opening = emptyList() }.takeIf { confirmed != null } }
        opened?.forEach { enqueue(SidebarOp.OpenItem(shownSpace().id, SidebarItem.folder(it))) }
    }

    /** Keeps [answer] when it is a layout no older than what is held. */
    private fun adopt(answer: JsonObject, layout: SidebarLayout? = SidebarLayout.parse(answer)) {
        if (layout == null) return
        val stored = synchronized(lock) {
            val held = confirmed
            if (held != null && layout.revision < held.revision) return
            confirmed = layout
            confirmedJson = answer
            if (held != null && held.revision == layout.revision) return
            keptNow()
        }
        scope.launch { runCatching { keep(stored) } }
    }

    private fun keptNow(): JsonObject = JsonObject(buildMap {
        confirmedJson?.let { put("sidebar", JsonObject(it.filterKeys { key -> key != "cursor" })) }
        chosen?.let { put("space", JsonPrimitive(it)) }
        if (expanded.isNotEmpty()) put("expanded", JsonArray(expanded.sorted().map(::JsonPrimitive)))
    })

    private fun shown(): SidebarLayout = queue.fold(confirmed ?: SidebarLayout.Starting) { layout, queued -> layout.apply(queued.op) }

    private fun publish() {
        synchronized(lock) {
            val before = stateFlow.value
            val layout = shown()
            val spaces = layout.spaces.map { space -> before.spaces.firstOrNull { it.id == space.id }?.takeIf { it == space } ?: space }
            val space = spaces.firstOrNull { it.id == chosen } ?: spaces.first()
            stateFlow.value = State(
                loaded = confirmed != null,
                spaces = if (spaces == before.spaces) before.spaces else spaces,
                space = space,
                failed = failed,
                folders = if (layout.folders == before.folders) before.folders else layout.folders,
                expanded = expanded,
                revealing = revealing,
            )
        }
    }

    /**
     * Queues [op] unless it would change nothing or the layout isn't known yet; whether it was. A visit always goes,
     * once while one for the same item waits: it may change spaces this phone isn't showing.
     */
    private fun enqueue(op: SidebarOp): Boolean {
        synchronized(lock) {
            if (op is SidebarOp.VisitItem) {
                if (queue.any { it.op == op }) return false
            } else {
                if (confirmed == null) return false
                val shown = shown()
                if (shown.apply(op) == shown) return false
            }
            queue = queue + Queued(op, newId())
            failed = false
        }
        publish()
        val start = synchronized(lock) { !writing.also { writing = true } }
        if (start) scope.launch { write() }
        return true
    }

    /** Sends the queued changes one at a time, in the order they were made. */
    private suspend fun write() {
        while (true) {
            val head = synchronized(lock) { queue.firstOrNull() ?: null.also { writing = false } } ?: return
            if (head.op.unnamed) {
                // It names a space or widget the server refused to make: nowhere to send it.
                synchronized(lock) { queue = queue.drop(1) }
                publish()
                continue
            }
            val request = synchronized(lock) { head.op.request(head.mutationId) { id -> named[id] ?: id } }
            var wait = retryAfter
            var answer: JsonObject? = null
            var refused = false
            while (true) {
                try {
                    answer = call(request.method, request.path, request.body)
                    break
                } catch (e: CancellationException) {
                    throw e
                } catch (e: AgentApiException) {
                    if (e.status in 400..499) {
                        refused = true
                        break
                    }
                } catch (_: Exception) {
                    // The network: the change waits, shown, and goes again under its mutation ID.
                }
                withTimeoutOrNull(wait) { wakes.receive() }
                wait = minOf(wait * 2, retryAfter * 30)
            }
            answer?.let { adopt(it) }
            synchronized(lock) {
                // A creation answers with what the server named it; later changes follow it.
                val op = head.op
                if (op is SidebarOp.CreateSpace) answer?.get("spaceId")?.str?.let { id ->
                    named[op.spaceId] = id
                    if (chosen == op.spaceId) chosen = id
                }
                if (op is SidebarOp.CreateWidget) answer?.get("widgetId")?.str?.let { named[op.widgetId] = it }
                if (op is SidebarOp.CreateSplit) answer?.get("splitId")?.str?.let { named[op.splitId] = it }
                if (op is SidebarOp.CreateFolder) answer?.get("folderId")?.str?.let { id ->
                    named[op.folderId] = id
                    if (op.folderId in expanded) expanded = expanded - op.folderId + id
                }
                queue = queue.drop(1).map { Queued(it.op.renamed { id -> named[id] ?: id }, it.mutationId) }
                // A visit's refusal is nothing the person did.
                if (refused && op !is SidebarOp.VisitItem) failed = true
            }
            // What the server holds after a change it refused is read again.
            if (refused) rereads.trySend(Unit)
            publish()
        }
    }

    private fun shownSpace(): SidebarSpace = stateFlow.value.space

    /** Shows [spaceId]. */
    fun activate(spaceId: String) {
        synchronized(lock) {
            if (chosen == spaceId || stateFlow.value.spaces.none { it.id == spaceId }) return
            chosen = spaceId
        }
        publish()
        keepChoice()
    }

    /** Shows the next space, or the previous one; past either end, nothing. Whether it moved. */
    fun step(direction: Int): Boolean {
        val state = stateFlow.value
        val next = state.spaces.getOrNull(state.spaces.indexOf(state.space) + direction) ?: return false
        activate(next.id)
        return true
    }

    /** The space shown is the phone's own, kept with the layout. */
    private fun keepChoice() {
        val stored = synchronized(lock) { if (confirmedJson == null) return else keptNow() }
        scope.launch { runCatching { keep(stored) } }
    }

    /** Adds a space and shows it. */
    fun createSpace(name: String) {
        val spaceId = SidebarOp.LOCAL + newId()
        // Shown from the moment it is drawn: its answer may come before this returns, and names it.
        val previous = synchronized(lock) { chosen.also { chosen = spaceId } }
        if (enqueue(SidebarOp.CreateSpace(spaceId, name.trim().take(NAME_MAX)))) keepChoice()
        else synchronized(lock) { if (chosen == spaceId) chosen = previous }
    }

    fun renameSpace(spaceId: String, name: String) {
        val trimmed = name.trim().take(NAME_MAX)
        if (trimmed.isNotEmpty()) enqueue(SidebarOp.RenameSpace(spaceId, trimmed))
    }

    fun moveSpace(spaceId: String, afterSpaceId: String?) {
        enqueue(SidebarOp.MoveSpace(spaceId, afterSpaceId))
    }

    /** Deletes a space, never the last; the one shown gives way to its neighbour first. */
    fun removeSpace(spaceId: String) {
        val state = stateFlow.value
        if (state.spaces.size <= 1) return
        if (state.space.id == spaceId) {
            val index = state.spaces.indexOf(state.space)
            (state.spaces.getOrNull(index + 1) ?: state.spaces.getOrNull(index - 1))?.let { synchronized(lock) { chosen = it.id } }
        }
        enqueue(SidebarOp.RemoveSpace(spaceId))
    }

    /** A new widget of [kind], first in the shown space. */
    fun addWidget(kind: SidebarWidgetKind) {
        enqueue(SidebarOp.CreateWidget(shownSpace().id, SidebarOp.LOCAL + newId(), kind))
    }

    fun removeWidget(widgetId: String) {
        enqueue(SidebarOp.RemoveWidget(shownSpace().id, widgetId))
    }

    fun moveWidget(widgetId: String, afterWidgetId: String?) {
        enqueue(SidebarOp.MoveWidget(shownSpace().id, widgetId, afterWidgetId))
    }

    /** Pins [item] at the end of the shown space's first widget of [kind], adding one first in the space where it has none. */
    fun pin(item: String, kind: SidebarWidgetKind) {
        val space = shownSpace()
        if (kind == SidebarWidgetKind.Avatars && !space.pinsAsAvatar(item)) return
        if (kind == SidebarWidgetKind.Icons && SidebarItem.isGroup(item)) return
        val widgetId = space.widgets.firstOrNull { it.kind == kind }?.id
            ?: (SidebarOp.LOCAL + newId()).takeIf { enqueue(SidebarOp.CreateWidget(space.id, it, kind)) }
            ?: return
        enqueue(SidebarOp.MoveItem(space.id, item, widgetId))
    }

    /** To the top of the shown space's recents. */
    fun unpin(item: String) {
        enqueue(SidebarOp.MoveItem(shownSpace().id, item, null))
    }

    /** Takes [item] out of the shown space: it only leaves the sidebar, the task, bot or channel untouched. */
    fun remove(item: String) {
        enqueue(SidebarOp.RemoveItem(shownSpace().id, item))
    }

    /** Split [splitId]'s two items stand on their own again, one after the other in its place. */
    fun separate(splitId: String) {
        enqueue(SidebarOp.SeparateSplit(shownSpace().id, splitId))
    }

    /** Puts [split], just removed, back in [widgetId], or the recents for null, after [afterItem] or first for null. */
    fun restore(split: SidebarSplit, widgetId: String?, afterItem: String?) {
        val spaceId = shownSpace().id
        // Its place may have gone meanwhile: then to the recents.
        if (!enqueue(SidebarOp.MoveItem(spaceId, split.leading, widgetId, afterItem, placed = true))) opened(split.leading)
        enqueue(SidebarOp.CreateSplit(spaceId, SidebarOp.LOCAL + newId(), item = split.trailing, onto = split.leading))
    }

    /**
     * A new folder holding [items], standing where the first stood, shown
     * open; [name] when none is given. Its ID, until the server names it.
     */
    fun createFolder(name: String, items: List<String> = emptyList()): String? {
        val folderId = SidebarOp.LOCAL + newId()
        if (!enqueue(SidebarOp.CreateFolder(shownSpace().id, folderId, name.trim().take(NAME_MAX), items))) return null
        setExpanded(folderId, true)
        return folderId
    }

    fun renameFolder(folderId: String, name: String) {
        val trimmed = name.trim().take(NAME_MAX)
        if (trimmed.isNotEmpty()) enqueue(SidebarOp.RenameFolder(shownSpace().id, folderId, trimmed))
    }

    /**
     * Puts [change] on the folder for everyone who has it, or takes its picture away with null. As for anything
     * else's picture, nothing changes until the server answers, and a refusal is thrown to who asked.
     */
    suspend fun setFolderAvatar(folderId: String, change: EntityAvatarChange?) {
        adopt(avatar(folderId, change))
        publish()
    }

    /** A folder by its ID, one that stands in none of the spaces too (`GET /v0/sidebar/folders/{id}`); null where the answer holds none. */
    suspend fun readFolder(folderId: String): SidebarFolder? =
        SidebarFolder.of(call("GET", "${SidebarOp.PATH}/folders/${AgentClient.escape(folderId)}", null)["folder"])

    /** [item] into the folder, out of its place in the shown space: after [afterItem] or first where [placed]; else last, or where it is. Whether anything moved. */
    fun moveIntoFolder(folderId: String, item: String, afterItem: String? = null, placed: Boolean = false): Boolean =
        enqueue(SidebarOp.MoveFolderItem(shownSpace().id, folderId, item, afterItem, placed))

    /** [item] out of the folder for everyone, right after the folder in the shown space. */
    fun removeFromFolder(folderId: String, item: String) {
        enqueue(SidebarOp.RemoveFolderItem(shownSpace().id, folderId, item))
    }

    /** Ungroups the folder for everyone who has it: its items take its place. */
    fun ungroup(folderId: String) {
        enqueue(SidebarOp.DeleteFolder(shownSpace().id, folderId))
    }

    /** A folder's link was opened: it joins the shown space where it stands nowhere there (on top of its recents), and shows open. */
    fun openFolder(folderId: String) {
        synchronized(lock) { revealing = folderId }
        setExpanded(folderId, true)
        publish()
        // Before the layout is known it is opened once it is read.
        val waits = synchronized(lock) { (confirmed == null).also { if (it) opening = opening + folderId } }
        if (!waits) enqueue(SidebarOp.OpenItem(shownSpace().id, SidebarItem.folder(folderId)))
    }

    /** Home brought the folder a link opened on screen. */
    fun revealed() {
        synchronized(lock) {
            if (revealing == null) return
            revealing = null
        }
        publish()
    }

    /** Shows the folder open or closed; the phone's own choice. */
    fun setExpanded(folderId: String, open: Boolean) {
        synchronized(lock) {
            if ((folderId in expanded) == open) return
            expanded = if (open) expanded + folderId else expanded - folderId
        }
        publish()
        keepChoice()
    }

    /** Into [widgetId], or the recents for null, after [afterItem] or first for null. Whether anything moved. */
    fun move(item: String, widgetId: String?, afterItem: String?): Boolean =
        enqueue(SidebarOp.MoveItem(shownSpace().id, item, widgetId, afterItem, placed = true))

    /** [item] was opened: it joins the top of the recents unless it already stands in the shown space; one hidden there shows again. */
    fun opened(item: String) {
        enqueue(SidebarOp.OpenItem(shownSpace().id, item))
    }

    /**
     * [item] was opened, from anywhere ([com.slopus.happy.ui.connection.SidebarVisits]): every space of the person's
     * shows it on top of its recents where it stands nowhere or was taken out (`entries/open` without a space).
     */
    fun visited(item: String) {
        enqueue(SidebarOp.VisitItem(item))
    }

    fun dismissFailure() {
        synchronized(lock) {
            if (!failed) return
            failed = false
        }
        publish()
    }

    companion object {
        const val UPDATED = "sidebar.updated"
        const val RESOURCE = "sidebar-layout"
        const val NAME_MAX = 64
    }
}
