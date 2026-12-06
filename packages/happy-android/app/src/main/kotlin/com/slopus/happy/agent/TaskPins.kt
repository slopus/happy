package com.slopus.happy.agent

import androidx.compose.runtime.Immutable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put

/**
 * The person's pinned tasks on a Happy Cloud server (happy-cluster
 * docs/pinned-tasks.md): their own groups, in their order, each holding
 * tasks in its order and never empty. Private to them; nobody else sees it.
 * A pinned task leaves Recent for its group; unpinned, it comes back on top.
 */
@Immutable
data class TaskPins(val revision: Long = 0, val groups: List<PinGroup> = emptyList()) {
    /** The group [taskId] is pinned in; null when it is in Recent. */
    fun groupOf(taskId: String): PinGroup? = groups.firstOrNull { group -> group.tasks.any { it.taskId == taskId } }

    fun group(id: String): PinGroup? = groups.firstOrNull { it.id == id }

    /** Every pinned task's id. */
    val pinned: Set<String> get() = groups.flatMapTo(HashSet()) { group -> group.tasks.map { it.taskId } }

    /** [taskId] put in [groupId] after [afterTaskId] (first when null), out of any group it was in, keeping when it was first pinned. */
    fun pin(taskId: String, groupId: String, afterTaskId: String?, now: Long): TaskPins {
        if (group(groupId) == null) return this
        val kept = groupOf(taskId)?.tasks?.firstOrNull { it.taskId == taskId } ?: PinnedTask(taskId, now)
        val out = without(taskId).groups.map { group ->
            if (group.id != groupId) return@map group
            val tasks = group.tasks.toMutableList()
            val at = afterTaskId?.let { after -> tasks.indexOfFirst { it.taskId == after }.takeIf { it >= 0 }?.plus(1) } ?: 0
            tasks.add(at, kept)
            group.copy(tasks = tasks)
        }
        return copy(groups = out).pruned()
    }

    /** [taskId] into a new group made after [afterGroupId], or into that group when an earlier try made it (its ID found). */
    fun pinNew(taskId: String, group: NewPinGroup, now: Long): TaskPins {
        if (group(group.id) != null) return pin(taskId, group.id, null, now)
        val made = PinGroup(group.id, group.name, group.icon, collapsed = false, createdAt = now, updatedAt = now, tasks = emptyList())
        val list = groups.toMutableList()
        val at = group.afterGroupId?.let { after -> list.indexOfFirst { it.id == after }.takeIf { it >= 0 }?.plus(1) } ?: 0
        list.add(at, made)
        return copy(groups = list).pin(taskId, group.id, null, now)
    }

    fun unpin(taskId: String): TaskPins = without(taskId).pruned()

    fun update(groupId: String, name: String?, icon: IconChange, collapsed: Boolean?): TaskPins = copy(groups = groups.map { group ->
        if (group.id != groupId) group else group.copy(
            name = name ?: group.name,
            icon = when (icon) {
                IconChange.Keep -> group.icon
                IconChange.Clear -> null
                is IconChange.Set -> icon.glyph
            },
            collapsed = collapsed ?: group.collapsed,
        )
    })

    fun reorder(groupId: String, afterGroupId: String?): TaskPins {
        val moved = group(groupId) ?: return this
        val list = groups.filterNot { it.id == groupId }.toMutableList()
        val at = afterGroupId?.let { after -> list.indexOfFirst { it.id == after }.takeIf { it >= 0 }?.plus(1) } ?: 0
        list.add(at, moved)
        return copy(groups = list)
    }

    fun delete(groupId: String): TaskPins = copy(groups = groups.filterNot { it.id == groupId })

    private fun without(taskId: String) = copy(groups = groups.map { group -> group.copy(tasks = group.tasks.filterNot { it.taskId == taskId }) })

    /** A group is never empty: the server deletes the one its last task leaves. */
    private fun pruned() = copy(groups = groups.filter { it.tasks.isNotEmpty() })

    companion object {
        /** The wire's `TaskPins`; null when it isn't one. */
        fun of(value: JsonElement?): TaskPins? {
            val json = value as? JsonObject ?: return null
            val revision = (json["revision"] as? JsonPrimitive)?.longOrNull ?: return null
            val groups = (json["groups"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonObject)?.let(PinGroup::of) }
            return TaskPins(revision, groups)
        }

        /** The revision of a wire `TaskPins`, or -1. */
        fun revisionOf(value: JsonObject?): Long = (value?.get("revision") as? JsonPrimitive)?.longOrNull ?: -1
    }
}

@Immutable
data class PinGroup(
    val id: String,
    val name: String,
    val icon: PinIcon?,
    val collapsed: Boolean,
    val createdAt: Long,
    val updatedAt: Long,
    val tasks: List<PinnedTask>,
) {
    companion object {
        fun of(json: JsonObject): PinGroup? {
            val id = json.string("id") ?: return null
            return PinGroup(
                id = id,
                name = json.string("name").orEmpty(),
                icon = PinIcon.of(json["icon"]),
                collapsed = (json["collapsed"] as? JsonPrimitive)?.content == "true",
                createdAt = (json["createdAt"] as? JsonPrimitive)?.longOrNull ?: 0,
                updatedAt = (json["updatedAt"] as? JsonPrimitive)?.longOrNull ?: 0,
                tasks = (json["tasks"] as? JsonArray).orEmpty().mapNotNull { task ->
                    val pin = task as? JsonObject ?: return@mapNotNull null
                    PinnedTask(pin.string("taskId") ?: return@mapNotNull null, (pin["pinnedAt"] as? JsonPrimitive)?.longOrNull ?: 0)
                },
            )
        }
    }
}

@Immutable
data class PinnedTask(val taskId: String, val pinnedAt: Long)

/** A group's icon: a glyph by name, or an image the server keeps (`GET /v0/task-pin-groups/:id/image`). */
@Immutable
sealed interface PinIcon {
    /**
     * A bare Ionicons name (`folder-outline`), `ionicons:<name>` or
     * `octicons:<name>`; the apps draw a folder for a name they don't know.
     */
    data class Glyph(val name: String) : PinIcon

    data class Image(val digest: String, val mime: String, val thumbhash: String?) : PinIcon

    companion object {
        fun of(value: JsonElement?): PinIcon? {
            val json = value as? JsonObject ?: return null
            return when (json.string("kind")) {
                "glyph" -> json.string("name")?.let(::Glyph)
                "image" -> json.string("digest")?.let { Image(it, json.string("mime").orEmpty(), json.string("thumbhash")) }
                else -> null
            }
        }
    }
}

/** What a group's icon becomes: kept, cleared, or a glyph (an image is only ever a `PUT`). */
sealed interface IconChange {
    data object Keep : IconChange
    data object Clear : IconChange
    data class Set(val glyph: PinIcon.Glyph) : IconChange
}

/** A group a pin makes ([PinChange.PinNew]): its ID made here, so a retry finds the one the first try made. */
@Immutable
data class NewPinGroup(val id: String, val name: String, val icon: PinIcon.Glyph?, val afterGroupId: String?)

/**
 * One change to the person's pins, made here: shown over the server's
 * state at once ([apply]) until the server's answer to [mutationId] comes,
 * then the answer (the higher revision) is what shows. A retry sends the
 * same body and ID, and the server keeps it idempotent.
 */
@Immutable
sealed interface PinChange {
    val mutationId: String

    data class Pin(val taskId: String, val groupId: String, val afterTaskId: String?, override val mutationId: String) : PinChange
    data class PinNew(val taskId: String, val group: NewPinGroup, override val mutationId: String) : PinChange
    data class Unpin(val taskId: String, override val mutationId: String) : PinChange
    data class Update(val groupId: String, val name: String? = null, val icon: IconChange = IconChange.Keep, val collapsed: Boolean? = null, override val mutationId: String) : PinChange
    data class Reorder(val groupId: String, val afterGroupId: String?, override val mutationId: String) : PinChange
    data class Delete(val groupId: String, override val mutationId: String) : PinChange

    /** A picture for the group, `PUT` as it is; it shows once the server has it. */
    class Image(val groupId: String, val bytes: ByteArray, val mime: String, override val mutationId: String) : PinChange

    fun apply(pins: TaskPins, now: Long): TaskPins = when (this) {
        is Pin -> pins.pin(taskId, groupId, afterTaskId, now)
        is PinNew -> pins.pinNew(taskId, group, now)
        is Unpin -> pins.unpin(taskId)
        is Update -> pins.update(groupId, name, icon, collapsed)
        is Reorder -> pins.reorder(groupId, afterGroupId)
        is Delete -> pins.delete(groupId)
        is Image -> pins
    }

    /**
     * The tasks this change puts back in Recent, with the `returnedAt` the
     * server gives them: an unpin's now; a deleted group's in its order, now
     * for the first and a millisecond less for each after.
     */
    fun returned(pins: TaskPins, now: Long): Map<String, Long> = when (this) {
        is Unpin -> if (pins.groupOf(taskId) != null) mapOf(taskId to now) else emptyMap()
        is Delete -> pins.group(groupId)?.tasks.orEmpty().withIndex().associate { (index, task) -> task.taskId to now - index }
        else -> emptyMap()
    }

    /** The request: method, path and JSON body (null for [Image], whose bytes are the body). */
    fun request(): Triple<String, String, JsonObject?> = when (this) {
        is Pin -> Triple("POST", "/v0/tasks/${AgentClient.escape(taskId)}/pin", buildJsonObject {
            put("groupId", groupId)
            put("afterTaskId", afterTaskId?.let(::JsonPrimitive) ?: JsonNull)
            put("mutationId", mutationId)
        })
        is PinNew -> Triple("POST", "/v0/tasks/${AgentClient.escape(taskId)}/pin", buildJsonObject {
            put("newGroup", buildJsonObject {
                put("id", group.id)
                put("name", group.name)
                put("icon", group.icon?.let(::glyphJson) ?: JsonNull)
                put("afterGroupId", group.afterGroupId?.let(::JsonPrimitive) ?: JsonNull)
            })
            put("mutationId", mutationId)
        })
        is Unpin -> Triple("POST", "/v0/tasks/${AgentClient.escape(taskId)}/unpin", buildJsonObject { put("mutationId", mutationId) })
        is Update -> Triple("PATCH", "/v0/task-pin-groups/${AgentClient.escape(groupId)}", buildJsonObject {
            name?.let { put("name", it) }
            when (icon) {
                IconChange.Keep -> Unit
                IconChange.Clear -> put("icon", JsonNull)
                is IconChange.Set -> put("icon", glyphJson(icon.glyph))
            }
            collapsed?.let { put("collapsed", it) }
            put("mutationId", mutationId)
        })
        is Reorder -> Triple("POST", "/v0/task-pin-groups/${AgentClient.escape(groupId)}/reorder", buildJsonObject {
            put("afterGroupId", afterGroupId?.let(::JsonPrimitive) ?: JsonNull)
            put("mutationId", mutationId)
        })
        is Delete -> Triple("DELETE", "/v0/task-pin-groups/${AgentClient.escape(groupId)}", buildJsonObject { put("mutationId", mutationId) })
        is Image -> Triple("PUT", "/v0/task-pin-groups/${AgentClient.escape(groupId)}/image", null)
    }

    companion object {
        private fun glyphJson(glyph: PinIcon.Glyph) = buildJsonObject {
            put("kind", "glyph")
            put("name", glyph.name)
        }

        /** The longest name the server takes, trimmed. */
        const val NAME_MAX = 64

        /** [name] as the server keeps it, or null when it would refuse it (empty, too long, a control character). */
        fun groupName(name: String): String? = name.trim().takeIf { it.isNotEmpty() && it.length <= NAME_MAX && it.none(Char::isISOControl) }

        /** A group's ID: the server's shape, 2–96 lowercase letters and digits starting with a letter. */
        fun newGroupId(): String = AgentClient.newId()
    }
}
