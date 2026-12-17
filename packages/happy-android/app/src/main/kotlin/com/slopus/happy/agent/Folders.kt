package com.slopus.happy.agent

import androidx.compose.runtime.Immutable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put

/**
 * A folder of the person's sidebar on a Happy Cloud server
 * (happy-cluster docs/sidebar-folders-mentions-presence.md §1): tasks,
 * bots, automata, channels and DMs, and Spaces, in the folder's shared
 * order. Private to its owner, or shared with everyone or chosen members;
 * where it stands in the sidebar and whether it is folded are each
 * member's own. An item may be in several folders, and stands in none of
 * the default sections while in one.
 */
@Immutable
data class Folder(
    val id: String,
    val name: String,
    val icon: PinIcon?,
    val ownerUserId: String?,
    val audience: FolderAudience,
    val collapsed: Boolean,
    /** The person may rename it, change its icon, share it and delete it. */
    val canManage: Boolean,
    /** Grows with every change to the folder's shared state, never down (§1.5): the larger copy wins. */
    val version: Long,
    val items: List<FolderItemRef>,
    /** A bootstrap cut it short; `GET /v0/folders/:id` has the rest. */
    val truncated: Boolean = false,
) {
    fun holds(item: FolderItemRef): Boolean = item in items

    companion object {
        fun of(json: JsonObject): Folder? {
            val id = json.string("id") ?: return null
            return Folder(
                id = id,
                name = json.string("name").orEmpty(),
                icon = PinIcon.of(json["icon"]),
                ownerUserId = json.string("ownerUserId"),
                audience = FolderAudience.of(json["audience"]),
                collapsed = (json["collapsed"] as? JsonPrimitive)?.booleanOrNull == true,
                canManage = (json["canManage"] as? JsonPrimitive)?.booleanOrNull == true,
                version = versionOf(json),
                items = (json["items"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonObject)?.let(FolderItemRef::of) },
                truncated = (json["truncated"] as? JsonPrimitive)?.booleanOrNull == true,
            )
        }

        /** A wire folder's `version` as the integer it is (§1.5), or -1. */
        fun versionOf(json: JsonObject?): Long = json?.string("version")?.toLongOrNull() ?: -1
    }
}

/** Who a folder is listed to. */
@Immutable
sealed interface FolderAudience {
    data object Private : FolderAudience
    data object Everyone : FolderAudience
    /** Chosen members, the owner among them. */
    data class Users(val userIds: List<String>) : FolderAudience

    val shared: Boolean get() = this != Private

    fun json(): JsonObject = when (this) {
        Private -> buildJsonObject { put("kind", "private") }
        Everyone -> buildJsonObject { put("kind", "everyone") }
        is Users -> buildJsonObject {
            put("kind", "users")
            put("userIds", buildJsonArray { userIds.sorted().forEach { add(JsonPrimitive(it)) } })
        }
    }

    companion object {
        fun of(value: JsonElement?): FolderAudience {
            val json = value as? JsonObject ?: return Private
            return when (json.string("kind")) {
                "everyone" -> Everyone
                "users" -> Users((json["userIds"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content })
                else -> Private
            }
        }
    }
}

/** What a folder holds: always typed (§1.1). */
enum class FolderItemKind(val wire: String) {
    Task("task"), Bot("bot"), Automaton("automaton"), Channel("channel"), Space("space");

    companion object {
        fun of(wire: String?): FolderItemKind? = entries.firstOrNull { it.wire == wire }
    }
}

@Immutable
data class FolderItemRef(val kind: FolderItemKind, val id: String) {
    fun json(): JsonObject = buildJsonObject {
        put("kind", kind.wire)
        put("id", id)
    }

    companion object {
        fun of(json: JsonObject): FolderItemRef? {
            val kind = FolderItemKind.of(json.string("kind")) ?: return null
            return FolderItemRef(kind, json.string("id") ?: return null)
        }
    }
}

/** [folders] with [folder] put in place of the copy of the same ID, or inserted after [afterFolderId] (first when null) when new. */
internal fun List<Folder>.replacing(folder: Folder, afterFolderId: String? = lastOrNull()?.id): List<Folder> {
    val at = indexOfFirst { it.id == folder.id }
    if (at >= 0) return toMutableList().also { it[at] = folder }
    val list = toMutableList()
    val after = afterFolderId?.let { id -> list.indexOfFirst { it.id == id }.takeIf { it >= 0 }?.plus(1) } ?: 0
    list.add(after, folder)
    return list
}

/** [items] with [item] put after [after] (first when null), out of where it was. */
private fun List<FolderItemRef>.placing(item: FolderItemRef, after: FolderItemRef?): List<FolderItemRef> {
    val list = filterNot { it == item }.toMutableList()
    val at = after?.let { a -> list.indexOf(a).takeIf { it >= 0 }?.plus(1) } ?: 0
    list.add(at, item)
    return list
}

/**
 * One change to the folders, made here: shown over the server's state at
 * once ([apply]) until the server answers, then the answer (the larger
 * `version`) shows. A retry sends the same body and `mutationId`; item
 * writes name absolute places, and a new folder's ID is made here, so
 * retries find the first try's result (§1.5).
 */
@Immutable
sealed interface FolderChange {
    val mutationId: String

    data class Create(
        val id: String,
        val name: String,
        val icon: PinIcon.Glyph?,
        val audience: FolderAudience,
        val afterFolderId: String?,
        val items: List<FolderItemRef>,
        override val mutationId: String,
        /** The folder its items move out of, once it is made: taken out only after the server made it (no route does both). */
        val from: String? = null,
    ) : FolderChange

    data class Update(
        val folderId: String,
        val name: String? = null,
        val icon: IconChange = IconChange.Keep,
        val audience: FolderAudience? = null,
        override val mutationId: String,
    ) : FolderChange

    /** The person's own fold and sidebar place: [afterFolderId] is only sent when [move]. */
    data class Place(
        val folderId: String,
        val collapsed: Boolean? = null,
        val move: Boolean = false,
        val afterFolderId: String? = null,
        override val mutationId: String,
    ) : FolderChange

    data class Delete(val folderId: String, override val mutationId: String) : FolderChange

    /** [item] into [folderId] after [after] (first when null), or moved there; out of [fromFolderId] too, in one write. */
    data class Add(val folderId: String, val item: FolderItemRef, val after: FolderItemRef?, val fromFolderId: String? = null, override val mutationId: String) : FolderChange

    data class Remove(val folderId: String, val item: FolderItemRef, override val mutationId: String) : FolderChange

    /** A picture for the folder, `PUT` as it is; it shows once the server has it. */
    class Image(val folderId: String, val bytes: ByteArray, val mime: String, override val mutationId: String) : FolderChange

    fun apply(folders: List<Folder>): List<Folder> = when (this) {
        is Create -> (if (folders.any { it.id == id }) folders else folders.replacing(
            Folder(id, name, icon, null, audience, collapsed = false, canManage = true, version = -1, items = items.distinct()),
            afterFolderId,
        )).map { if (it.id == from) it.copy(items = it.items - items.toSet()) else it }
        is Update -> folders.map { folder ->
            if (folder.id != folderId) folder else folder.copy(
                name = name ?: folder.name,
                icon = when (icon) {
                    IconChange.Keep -> folder.icon
                    IconChange.Clear -> null
                    is IconChange.Set -> icon.glyph
                },
                audience = audience ?: folder.audience,
            )
        }
        is Place -> {
            val moved = folders.firstOrNull { it.id == folderId }
            if (moved == null) folders else {
                val next = moved.copy(collapsed = collapsed ?: moved.collapsed)
                if (move) folders.filterNot { it.id == folderId }.replacing(next, afterFolderId) else folders.replacing(next)
            }
        }
        is Delete -> folders.filterNot { it.id == folderId }
        is Add -> folders.map { folder ->
            when (folder.id) {
                folderId -> folder.copy(items = folder.items.placing(item, after))
                fromFolderId -> folder.copy(items = folder.items - item)
                else -> folder
            }
        }
        is Remove -> folders.map { if (it.id == folderId) it.copy(items = it.items - item) else it }
        is Image -> folders
    }

    /** The request: method, path and JSON body (null for [Image], whose bytes are the body). */
    fun request(): Triple<String, String, JsonObject?> = when (this) {
        is Create -> Triple("POST", "/v0/folders", buildJsonObject {
            put("id", id)
            put("name", name)
            icon?.let { put("icon", glyphJson(it)) }
            put("audience", audience.json())
            put("afterFolderId", afterFolderId?.let(::JsonPrimitive) ?: JsonNull)
            put("items", JsonArray(items.distinct().map { it.json() }))
            put("mutationId", mutationId)
        })
        is Update -> Triple("PATCH", path(folderId), buildJsonObject {
            name?.let { put("name", it) }
            when (icon) {
                IconChange.Keep -> Unit
                IconChange.Clear -> put("icon", JsonNull)
                is IconChange.Set -> put("icon", glyphJson(icon.glyph))
            }
            audience?.let { put("audience", it.json()) }
            put("mutationId", mutationId)
        })
        is Place -> Triple("PATCH", path(folderId) + "/place", buildJsonObject {
            collapsed?.let { put("collapsed", it) }
            if (move) put("afterFolderId", afterFolderId?.let(::JsonPrimitive) ?: JsonNull)
            put("mutationId", mutationId)
        })
        is Delete -> Triple("DELETE", path(folderId), null)
        is Add -> Triple("POST", path(folderId) + "/items", buildJsonObject {
            put("item", item.json())
            put("afterItem", after?.json() ?: JsonNull)
            fromFolderId?.let { put("fromFolderId", it) }
            put("mutationId", mutationId)
        })
        is Remove -> Triple("DELETE", path(folderId) + "/items/${item.kind.wire}/${AgentClient.escape(item.id)}", null)
        is Image -> Triple("PUT", path(folderId) + "/image", null)
    }

    companion object {
        private fun path(folderId: String) = "/v0/folders/${AgentClient.escape(folderId)}"

        private fun glyphJson(glyph: PinIcon.Glyph) = buildJsonObject {
            put("kind", "glyph")
            put("name", glyph.name)
        }

        /** A folder's name as the server keeps it (trimmed, 1-64, no control characters), or null when it would refuse it. */
        fun folderName(name: String): String? = PinChange.groupName(name)

        fun newId(): String = AgentClient.newId()
    }
}

/**
 * The person's read of one agent conversation (§3.3): how many mentions of
 * them are unread there, and the oldest one's message, to open it at.
 */
@Immutable
data class ConversationRead(
    val agentId: String,
    val taskId: String?,
    val readMessageId: String?,
    val readAt: Long?,
    val seenAt: Long?,
    val mentions: Int,
    val firstMentionId: String?,
) {
    companion object {
        fun of(json: JsonObject): ConversationRead? = ConversationRead(
            agentId = json.string("agentId") ?: return null,
            taskId = json.string("taskId"),
            readMessageId = json.string("readMessageId"),
            readAt = (json["readAt"] as? JsonPrimitive)?.longOrNull,
            seenAt = (json["seenAt"] as? JsonPrimitive)?.longOrNull,
            mentions = (json["mentions"] as? JsonPrimitive)?.longOrNull?.toInt() ?: 0,
            firstMentionId = json.string("firstMentionId"),
        )
    }
}

/**
 * Where [agentId]'s row opens with a mention of the person waiting (§3.3), as the conversation and
 * the message: on a task's root agent the task's oldest in any of its conversations (its membership's
 * `unread`, which names both, a subtask's among them), else the conversation's own oldest, a
 * subtask's too. Null
 * when none waits.
 */
fun AgentCatalog.waitingMention(agentId: String): HappyLink.Message? {
    val reads = reads()
    // Only the task's own row speaks for the task; a subtask's opens on its own.
    val taskId = tasks.entries.firstOrNull { (_, task) -> (task["agent"] as? JsonObject)?.string("id") == agentId }?.key
    if (taskId != null && reads.values.any { it.taskId == taskId && it.mentions > 0 }) {
        val unread = memberships[taskId]?.get("unread") as? JsonObject
        val at = unread?.string("agentId")
        val message = unread?.string("messageId")
        if (at != null && message != null) return HappyLink.Message(HappyLink.MessagePlace.Agent(at), message)
    }
    val own = reads[agentId]?.takeIf { it.mentions > 0 }?.firstMentionId ?: return null
    return HappyLink.Message(HappyLink.MessagePlace.Agent(agentId), own)
}
