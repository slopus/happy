package com.slopus.happy.sidebar

import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.EntityAvatarChange
import com.slopus.happy.agent.EntityIcon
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
 * is activity in one of them. Tab folders are the server's, by ID: [seed]
 * puts them in place, and a folder stands in the read while it stands in
 * one of the spaces. A folder is shared with people as the shares routes
 * do it (`/v0/shares`): [members] are who may receive one, [sharedOut]
 * every share made, and [shareIn] someone sharing a folder with this member.
 * Every change answers the whole sidebar and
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
    /** Who a share may go to; empty: anyone. */
    var members: Set<String> = emptySet()
    /** Every share made here: the item, the people and the message. */
    val sharedOut = ArrayList<Triple<String, List<String>, String?>>()
    /** Who has a folder besides its maker, by its item key. */
    val havers = HashMap<String, List<String>>()
    /** What was shared with this member, as `GET /v0/shares` answers it. */
    private val sharedIn = ArrayList<JsonObject>()

    /** Seeds the first space with [widgets] and [recents] in place of the defaults, and the server's [folders]. */
    fun seed(spaces: List<SidebarSpace>, folders: List<SidebarFolder> = emptyList()) {
        layout = SidebarLayout(spaces, 1, folders)
    }

    suspend fun call(method: String, path: String, body: JsonElement?): JsonObject {
        if (latency > 0) delay(latency)
        if (offline) throw java.io.IOException("offline")
        val o = body.obj
        if (method != "GET") asked += Triple(method, path, o)
        if (method != "GET") refuseNext?.let { code -> refuseNext = null; refuse(409, code) }
        val mutationId = o?.get("mutationId")?.str
        if (path.startsWith(SHARES)) return shares(method, path, o)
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
                        if (target != null && target.kind != SidebarWidgetKind.List && SidebarItem.isGroup(item)) refuse(400, "not_a_list")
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
            method == "POST" && parts == listOf("folders") -> {
                val spaceId = space(o?.get("spaceId")?.str ?: refuse(400, "invalid_request"))
                val items = o["items"]?.let { it as? JsonArray ?: refuse(400, "invalid_request") }?.map { SidebarItem.read(it.str) ?: refuse(400, "invalid_request") }.orEmpty()
                val name = o["name"]?.str?.trim()?.takeIf { it.isNotEmpty() } ?: "Folder"
                val id = mutationId?.let(made::get) ?: "f${(++next).toString().padStart(31, '0')}".also { id ->
                    if (items.any(SidebarItem::isGroup) || items.distinct().size != items.size) refuse(409, "conflict")
                    if (items.size > SidebarLayout.LIMIT_PINNED) refuse(409, "too_many_pinned")
                    layout = layout.apply(SidebarOp.CreateFolder(spaceId, id, name.take(SidebarLayoutStore.NAME_MAX), items))
                    mutationId?.let { made[it] = id }
                }
                extra = "folderId" to id
            }
            method == "GET" && parts.size == 2 && parts[0] == "folders" -> {
                val folder = folder(parts[1])
                return buildJsonObject {
                    put("folder", buildJsonObject {
                        put("id", folder.id); put("name", folder.name); put("items", JsonArray(folder.items.map(::JsonPrimitive)))
                        put("createdBy", folder.createdBy ?: "me"); put("revision", folder.revision)
                        put("avatar", folder.icon?.toJson() ?: JsonNull)
                    })
                    put("placed", JsonArray(layout.spaces.filter { it.stands(folder.key) }.map { space ->
                        buildJsonObject { put("spaceId", space.id); put("widgetId", space.widgetOf(folder.key)?.id?.let(::JsonPrimitive) ?: JsonNull) }
                    }))
                }
            }
            method == "PATCH" && parts.size == 2 && parts[0] == "folders" -> {
                val folder = folder(parts[1])
                val name = o?.get("name")?.str?.trim()?.takeIf { it.isNotEmpty() } ?: refuse(400, "invalid_request")
                layout = layout.apply(SidebarOp.RenameFolder(anySpace(), folder.id, name.take(SidebarLayoutStore.NAME_MAX)))
            }
            method == "POST" && parts.size == 4 && parts[0] == "folders" && parts[2] == "items" -> {
                val folder = folder(parts[1])
                val item = SidebarItem.read(o?.get("item")?.str) ?: refuse(400, "invalid_request")
                val spaceId = o?.get("spaceId")?.str?.let(::space) ?: anySpace()
                if (SidebarItem.isGroup(item)) refuse(409, "conflict")
                when (parts[3]) {
                    "move" -> {
                        val placed = o?.containsKey("afterItem") == true
                        val after = o?.get("afterItem")?.str
                        if (after != null && (after == item || after !in folder.items)) refuse(409, "conflict")
                        if (item !in folder.items && folder.items.size >= SidebarLayout.LIMIT_PINNED) refuse(409, "too_many_pinned")
                        layout = layout.apply(SidebarOp.MoveFolderItem(spaceId, folder.id, item, after, placed))
                    }
                    "remove" -> layout = layout.apply(SidebarOp.RemoveFolderItem(spaceId, folder.id, item))
                    else -> refuse(404, "not_found")
                }
            }
            method == "DELETE" && parts.size == 2 && parts[0] == "folders" -> {
                layout = layout.apply(SidebarOp.DeleteFolder(anySpace(), folder(parts[1]).id))
            }
            method == "DELETE" && parts.size == 2 && parts[0] == "splits" -> {
                layout.spaces.firstOrNull { space -> space.splits.any { it.id == parts[1] } }
                    ?.let { layout = layout.apply(SidebarOp.SeparateSplit(it.id, parts[1])) }
            }
            else -> refuse(404, "not_found")
        }
        if (layout != before) {
            // A folder changed moves its own revision on.
            layout = layout.copy(
                revision = layout.revision + 1,
                folders = layout.folders.map { folder -> if (before.folders.none { it == folder }) folder.copy(revision = folder.revision + 1) else folder },
            )
            events.tryEmit(AgentEvent(null, SidebarLayoutStore.UPDATED, buildJsonObject { put("revision", layout.revision); mutationId?.let { put("mutationId", it) } }))
        }
        return wire(extra)
    }

    /** `PUT|DELETE /v0/sidebar/folders/{id}/avatar`: [change] on the folder, or its picture taken away for null; answers as a rename does. */
    suspend fun avatar(folderId: String, change: EntityAvatarChange?): JsonObject {
        if (latency > 0) delay(latency)
        if (offline) throw java.io.IOException("offline")
        val path = SidebarFolder.avatarPath(folderId)
        asked += Triple(if (change == null) "DELETE" else "PUT", path, (change as? EntityAvatarChange.Icon)?.let { EntityAvatarChange.body(it.look) })
        refuseNext?.let { code -> refuseNext = null; refuse(409, code) }
        val folder = folder(folderId)
        val icon = when (change) {
            null -> null
            is EntityAvatarChange.Icon -> EntityIcon(path, "look-${change.look.hashCode()}", change.look)
            is EntityAvatarChange.Image -> EntityIcon(path, "jpeg-${change.jpeg.size}")
        }
        if (icon != folder.icon) {
            layout = layout.copy(
                folders = layout.folders.map { if (it.id == folderId) it.copy(icon = icon, revision = it.revision + 1) else it },
                revision = layout.revision + 1,
            )
            events.tryEmit(AgentEvent(null, SidebarLayoutStore.UPDATED, buildJsonObject { put("revision", layout.revision) }))
        }
        return wire(null)
    }

    /** Activity in [item]: to the top of the recents of every space where it is not pinned, shown again where hidden. */
    fun raise(item: String) {
        if (item !in implicit) implicit = implicit + item
        val before = layout
        layout = layout.copy(spaces = layout.spaces.map { space ->
            // Half of a split raises the split, an item in a folder the folder.
            val item = space.splitOf(item)?.key ?: layout.folderOf(space, item)?.key ?: item
            if (space.widgetOf(item) != null || space.recents.firstOrNull() == item) space
            else space.copy(recents = listOf(item) + (space.recents - item), hidden = space.hidden - item)
        })
        if (layout != before) {
            layout = layout.copy(revision = layout.revision + 1)
            events.tryEmit(AgentEvent(null, SidebarLayoutStore.UPDATED, buildJsonObject { put("revision", layout.revision) }))
        }
    }

    /** The shares routes, for a folder: sharing it with people, what was shared with this member, and seeing it. */
    private fun shares(method: String, path: String, o: JsonObject?): JsonObject = when {
        method == "GET" && path == SHARES -> buildJsonObject { put("shares", JsonArray(sharedIn.toList())) }
        method == "POST" && path == SHARES -> {
            val item = o?.get("item")?.str ?: refuse(400, "invalid_request")
            val folder = SidebarItem.folderId(item)?.let { id -> layout.folders.firstOrNull { it.id == id } } ?: refuse(404, "not_found")
            // Only someone who has it standing in a space shares it.
            if (layout.spaces.none { it.stands(folder.key) }) refuse(404, "not_found")
            val users = (o["userIds"] as? JsonArray)?.mapNotNull { it.str }?.distinct().orEmpty()
            if (users.isEmpty() || (members.isNotEmpty() && users.any { it !in members })) refuse(400, "invalid_request")
            if (users.size > com.slopus.happy.shares.SharesClient.MAX_PEOPLE) refuse(409, "conflict")
            sharedOut += Triple(item, users, o["message"]?.str)
            havers[item] = (havers[item].orEmpty() + users).distinct()
            layout = layout.copy(folders = layout.folders.map { if (it.id == folder.id) it.copy(shared = true) else it }, revision = layout.revision + 1)
            events.tryEmit(AgentEvent(null, SidebarLayoutStore.UPDATED, buildJsonObject { put("revision", layout.revision) }))
            buildJsonObject {
                put("shared", JsonArray(users.map { buildJsonObject { put("userId", it) } }))
                put("granted", JsonArray(emptyList()))
            }
        }
        method == "POST" && path == "$SHARES/seen" -> {
            val item = o?.get("item")?.str
            sharedIn.replaceAll { if (it["item"]?.str == item) JsonObject(it + ("new" to JsonPrimitive(false))) else it }
            buildJsonObject { }
        }
        // A folder's people: its maker and who has it; nobody is taken out of one.
        method == "GET" && path.startsWith("$SHARES/people?item=") -> {
            val item = java.net.URLDecoder.decode(path.substringAfter("item="), "UTF-8")
            val folder = SidebarItem.folderId(item)?.let { id -> layout.folders.firstOrNull { it.id == id } } ?: refuse(404, "not_found")
            buildJsonObject {
                put("item", item)
                put("ownerUserId", folder.createdBy ?: "me")
                put("people", JsonArray(havers[item].orEmpty().map { buildJsonObject { put("userId", it); put("sharedAt", 1); put("byUserId", "me") } }))
                put("canShare", true); put("canRemove", false)
            }
        }
        else -> refuse(404, "not_found")
    }

    /** [by] shares [folder] with this member: it stands on top of the first space's recents, new, and is listed as shared. */
    fun shareIn(folder: SidebarFolder, by: String, message: String? = null) {
        val folders = layout.folders.filter { it.id != folder.id } + folder.copy(shared = true)
        layout = layout.copy(
            folders = folders,
            spaces = layout.spaces.mapIndexed { index, space ->
                if (index != 0 || space.widgetOf(folder.key) != null) space
                else space.copy(recents = listOf(folder.key) + (space.recents - folder.key), hidden = space.hidden - folder.key)
            },
            revision = layout.revision + 1,
        )
        sharedIn.removeAll { it["item"]?.str == folder.key }
        sharedIn.add(0, buildJsonObject {
            put("item", folder.key); put("title", folder.name); put("byUserId", by); put("at", System.currentTimeMillis())
            message?.let { put("message", it) }
            put("new", true); put("canShare", true)
        })
        events.tryEmit(AgentEvent(null, SidebarLayoutStore.UPDATED, buildJsonObject { put("revision", layout.revision) }))
        events.tryEmit(AgentEvent(null, "shares.updated", buildJsonObject { }))
    }

    /** The layout as the server holds it now. */
    val held: SidebarLayout get() = layout

    private fun place() {
        if (layout.spaces.isEmpty()) {
            layout = SidebarLayout(listOf(SidebarSpace("home", "Home", listOf(SidebarWidget("w-home", SidebarWidgetKind.List, SidebarLayout.DEFAULT_PINS)), emptyList())), 1)
        }
        val before = layout
        layout = layout.copy(spaces = layout.spaces.map { space ->
            val missing = implicit.filter { !space.places(it) && it !in space.hidden && layout.folderOf(space, it) == null }
            if (missing.isEmpty()) space else space.copy(recents = space.recents + missing)
        })
        if (layout != before) layout = layout.copy(revision = layout.revision + 1)
    }

    private companion object {
        const val SHARES = "/v0/shares"
    }

    private fun space(id: String): String = if (layout.spaces.any { it.id == id }) id else refuse(404, "not_found")

    private fun folder(id: String): SidebarFolder = layout.folders.firstOrNull { it.id == id } ?: refuse(404, "not_found")

    /** A space to say a change to a folder against where the request names none: the folder needs no place in it. */
    private fun anySpace(): String = layout.spaces.first().id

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
        // An item's own entry is passed over while a folder it is in stands in the space.
        put("entries", JsonArray(layout.spaces.flatMap { space ->
            fun List<String>.shown() = filter { layout.folderOf(space, it) == null }
            space.widgets.flatMap { widget ->
                widget.items.shown().mapIndexed { at, item ->
                    buildJsonObject { put("spaceId", space.id); put("item", item); put("widgetId", widget.id); put("orderKey", key(at)) }
                }
            } + space.recents.shown().mapIndexed { at, item ->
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
        put("folders", JsonArray(layout.folders.filter { folder -> layout.spaces.any { it.stands(folder.key) } }.map { folder ->
            buildJsonObject {
                put("id", folder.id); put("name", folder.name); put("items", JsonArray(folder.items.map(::JsonPrimitive)))
                put("createdBy", folder.createdBy ?: "me"); put("revision", folder.revision); put("shared", folder.shared)
                put("avatar", folder.icon?.toJson() ?: JsonNull)
            }
        }))
        put("revision", layout.revision)
        put("cursor", JsonPrimitive("c${layout.revision}"))
        extra?.let { (k, v) -> put(k, v) }
    }
}
