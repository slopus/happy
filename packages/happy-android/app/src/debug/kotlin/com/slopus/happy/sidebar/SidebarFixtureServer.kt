package com.slopus.happy.sidebar

import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * Debug builds and tests only: happy-cluster's sidebar routes
 * (docs/sidebar-layout.md) over memory, for the fixture activity and the
 * store's tests. One member; [implicit] are the bots, tasks and channels
 * they are in, placed at the foot of a space's recents on a read; [raise]
 * is activity in one of them. Every change answers the whole sidebar and
 * announces `sidebar.updated` on [events]. [offline] refuses every call as
 * a dropped connection would; [latency] holds every answer back.
 */
class SidebarFixtureServer(
    var implicit: List<String>,
    val events: MutableSharedFlow<AgentEvent> = MutableSharedFlow(extraBufferCapacity = 64),
    var latency: Long = 0,
) {
    private var layout = SidebarLayout(emptyList(), 0)
    private val made = HashMap<String, String>()
    private var next = 0
    var offline = false
    /** The next change is refused with this code (409), as a full widget refuses a pin (`too_many_pinned`). */
    var refuseNext: String? = null
    /** Every change asked, in order: method, path and body. */
    val asked = ArrayList<Triple<String, String, JsonObject?>>()
    /** How many times the sidebar was read. */
    var reads = 0

    /** Seeds the first space with [widgets] and [recents] in place of the defaults. */
    fun seed(spaces: List<SidebarSpace>) {
        layout = SidebarLayout(spaces, 1)
    }

    suspend fun call(method: String, path: String, body: JsonElement?): JsonObject {
        if (latency > 0) delay(latency)
        if (offline) throw java.io.IOException("offline")
        val o = body.obj
        if (method != "GET") asked += Triple(method, path, o)
        if (method != "GET") refuseNext?.let { code -> refuseNext = null; refuse(409, code) }
        val mutationId = o?.get("mutationId")?.str
        val parts = path.removePrefix(SidebarOp.PATH).trim('/').split('/')
        val before = layout
        var extra: Pair<String, String>? = null
        when {
            method == "GET" && path == SidebarOp.PATH -> {
                reads++
                place()
            }
            method == "POST" && parts == listOf("spaces") -> {
                val id = mutationId?.let(made::get) ?: "s${++next}".also { id ->
                    if (layout.spaces.size >= SidebarLayout.LIMIT_SPACES) refuse(409, "too_many_spaces")
                    val name = o?.get("name")?.str ?: "Space ${layout.spaces.size + 1}"
                    layout = layout.apply(SidebarOp.CreateSpace(id, name)).renameWidget("$id:pinned", "w${++next}")
                    mutationId?.let { made[it] = id }
                    place()
                }
                extra = "spaceId" to id
            }
            method == "PATCH" && parts.size == 2 && parts[0] == "spaces" -> {
                val id = space(parts[1])
                o?.get("name")?.str?.let { name ->
                    if (name.isBlank()) refuse(400, "invalid_request")
                    layout = layout.apply(SidebarOp.RenameSpace(id, name.trim()))
                }
                if (o?.containsKey("afterSpaceId") == true) {
                    val after = o["afterSpaceId"]?.str
                    if (after != null && layout.spaces.none { it.id == after }) refuse(409, "conflict")
                    layout = layout.apply(SidebarOp.MoveSpace(id, after))
                }
            }
            method == "DELETE" && parts.size == 2 && parts[0] == "spaces" -> {
                if (layout.spaces.any { it.id == parts[1] }) {
                    if (layout.spaces.size <= 1) refuse(409, "last_space")
                    layout = layout.apply(SidebarOp.RemoveSpace(parts[1]))
                }
            }
            method == "POST" && parts.size == 3 && parts[0] == "spaces" && parts[2] == "widgets" -> {
                val spaceId = space(parts[1])
                val kind = SidebarWidgetKind.entries.firstOrNull { it.wire == o?.get("kind")?.str } ?: refuse(400, "invalid_request")
                val id = mutationId?.let(made::get) ?: "w${++next}".also { id ->
                    val widgets = layout.spaces.first { it.id == spaceId }.widgets
                    if (widgets.size >= SidebarLayout.LIMIT_WIDGETS) refuse(409, "too_many_widgets")
                    // After the one named, first for null, last when unsaid.
                    val after = if (o?.containsKey("afterWidgetId") == true) o["afterWidgetId"]?.str else widgets.lastOrNull()?.id
                    if (after != null && widgets.none { it.id == after }) refuse(409, "conflict")
                    layout = layout.apply(SidebarOp.CreateWidget(spaceId, id, kind, after))
                    mutationId?.let { made[it] = id }
                }
                extra = "widgetId" to id
            }
            method == "DELETE" && parts.size == 2 && parts[0] == "widgets" -> {
                val space = layout.spaces.firstOrNull { space -> space.widgets.any { it.id == parts[1] } }
                if (space != null) layout = layout.apply(SidebarOp.RemoveWidget(space.id, parts[1]))
            }
            method == "PATCH" && parts.size == 2 && parts[0] == "widgets" -> {
                val space = layout.spaces.firstOrNull { space -> space.widgets.any { it.id == parts[1] } } ?: refuse(404, "not_found")
                layout = layout.apply(SidebarOp.MoveWidget(space.id, parts[1], o?.get("afterWidgetId")?.str))
            }
            // A visit: every space, and nothing refused for a key that can't be an item.
            method == "POST" && parts == listOf("entries", "open") && o?.containsKey("spaceId") != true -> {
                if (o?.get("item")?.str.isNullOrEmpty()) refuse(400, "invalid_request")
                layout = layout.apply(SidebarOp.VisitItem(o["item"]!!.str!!))
            }
            method == "POST" && parts.size == 2 && parts[0] == "entries" -> {
                val spaceId = space(o?.get("spaceId")?.str ?: refuse(400, "invalid_request"))
                val item = SidebarItem.read(o?.get("item")?.str) ?: refuse(400, "invalid_request")
                val space = layout.spaces.first { it.id == spaceId }
                when (parts[1]) {
                    "move" -> {
                        if (o?.containsKey("widgetId") != true) refuse(400, "invalid_request")
                        val widgetId = o["widgetId"]?.str
                        if (widgetId != null && space.widgets.none { it.id == widgetId }) refuse(404, "not_found")
                        val placed = o.containsKey("afterItem")
                        val after = o["afterItem"]?.str
                        val list = widgetId?.let { id -> space.widgets.first { it.id == id }.items } ?: space.recents
                        if (after != null && (after == item || after !in list)) refuse(409, "conflict")
                        val target = widgetId?.let { id -> space.widgets.first { it.id == id } }
                        if (target != null && item !in target.items && target.items.size >= SidebarLayout.LIMIT_PINNED) refuse(409, "too_many_pinned")
                        if (target?.kind == SidebarWidgetKind.Avatars && !SidebarItem.isBot(item)) refuse(400, "not_a_bot")
                        if (target != null && !target.admits(item)) refuse(400, "too_many_avatars")
                        layout = layout.apply(SidebarOp.MoveItem(spaceId, item, widgetId, after, placed))
                    }
                    "remove" -> layout = layout.apply(SidebarOp.RemoveItem(spaceId, item))
                    "open" -> layout = layout.apply(SidebarOp.OpenItem(spaceId, item))
                    else -> refuse(404, "not_found")
                }
            }
            method == "POST" && parts == listOf("splits") -> {
                val spaceId = space(o?.get("spaceId")?.str ?: refuse(400, "invalid_request"))
                val item = SidebarItem.read(o["item"]?.str) ?: refuse(400, "invalid_request")
                val onto = SidebarItem.read(o["onto"]?.str) ?: refuse(400, "invalid_request")
                val id = mutationId?.let(made::get) ?: "x${++next}".also { id ->
                    val split = layout.apply(SidebarOp.CreateSplit(spaceId, id, item, onto))
                    if (split == layout) refuse(409, "conflict")
                    layout = split
                    mutationId?.let { made[it] = id }
                }
                extra = "splitId" to id
            }
            method == "DELETE" && parts.size == 2 && parts[0] == "splits" -> {
                layout.spaces.firstOrNull { space -> space.splits.any { it.id == parts[1] } }
                    ?.let { layout = layout.apply(SidebarOp.SeparateSplit(it.id, parts[1])) }
            }
            else -> refuse(404, "not_found")
        }
        if (layout != before) {
            layout = layout.copy(revision = layout.revision + 1)
            events.tryEmit(AgentEvent(null, SidebarLayoutStore.UPDATED, buildJsonObject { put("revision", layout.revision); mutationId?.let { put("mutationId", it) } }))
        }
        return wire(extra)
    }

    /** Activity in [item]: to the top of the recents of every space where it is not pinned, shown again where hidden. */
    fun raise(item: String) {
        if (item !in implicit) implicit = implicit + item
        val before = layout
        layout = layout.copy(spaces = layout.spaces.map { space ->
            // Half of a split raises the split.
            val item = space.splitOf(item)?.key ?: item
            if (space.widgetOf(item) != null || space.recents.firstOrNull() == item) space
            else space.copy(recents = listOf(item) + (space.recents - item), hidden = space.hidden - item)
        })
        if (layout != before) {
            layout = layout.copy(revision = layout.revision + 1)
            events.tryEmit(AgentEvent(null, SidebarLayoutStore.UPDATED, buildJsonObject { put("revision", layout.revision) }))
        }
    }

    /** The layout as the server holds it now. */
    val held: SidebarLayout get() = layout

    private fun place() {
        if (layout.spaces.isEmpty()) {
            layout = SidebarLayout(listOf(SidebarSpace("home", "Home", listOf(SidebarWidget("w-home", SidebarWidgetKind.List, SidebarLayout.DEFAULT_PINS)), emptyList())), 1)
        }
        val before = layout
        layout = layout.copy(spaces = layout.spaces.map { space ->
            val missing = implicit.filter { !space.places(it) && it !in space.hidden }
            if (missing.isEmpty()) space else space.copy(recents = space.recents + missing)
        })
        if (layout != before) layout = layout.copy(revision = layout.revision + 1)
    }

    private fun space(id: String): String = if (layout.spaces.any { it.id == id }) id else refuse(404, "not_found")

    private fun refuse(status: Int, code: String): Nothing = throw AgentApiException(status, code, code)

    private fun SidebarLayout.renameWidget(from: String, to: String) =
        copy(spaces = spaces.map { space -> space.copy(widgets = space.widgets.map { if (it.id == from) it.copy(id = to) else it }) })

    private fun wire(extra: Pair<String, String>?): JsonObject = buildJsonObject {
        fun key(index: Int) = "a" + index.toString().padStart(4, '0')
        put("spaces", JsonArray(layout.spaces.mapIndexed { index, space ->
            buildJsonObject {
                put("id", space.id); put("name", space.name); put("orderKey", key(index))
                put("widgets", JsonArray(space.widgets.mapIndexed { at, widget ->
                    buildJsonObject { put("id", widget.id); put("kind", widget.kind.wire); put("orderKey", key(at)) }
                }))
            }
        }))
        put("entries", JsonArray(layout.spaces.flatMap { space ->
            space.widgets.flatMap { widget ->
                widget.items.mapIndexed { at, item ->
                    buildJsonObject { put("spaceId", space.id); put("item", item); put("widgetId", widget.id); put("orderKey", key(at)) }
                }
            } + space.recents.mapIndexed { at, item ->
                buildJsonObject { put("spaceId", space.id); put("item", item); put("widgetId", JsonNull); put("orderKey", key(at)) }
            }
        }))
        put("hidden", JsonArray(layout.spaces.flatMap { space -> space.hidden.sorted().map { buildJsonObject { put("spaceId", space.id); put("item", it) } } }))
        put("splits", JsonArray(layout.spaces.flatMap { space ->
            space.splits.map { split ->
                buildJsonObject {
                    put("id", split.id); put("spaceId", space.id); put("items", JsonArray(split.items.map(::JsonPrimitive))); put("ratio", split.ratio)
                }
            }
        }))
        put("revision", layout.revision)
        put("cursor", JsonPrimitive("c${layout.revision}"))
        extra?.let { (k, v) -> put(k, v) }
    }
}
