package com.slopus.happy.agent

import com.slopus.happy.connection.AgentConnectionException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** The small part of off-list tasks used by home search. No one reads the directory until search opens. */
internal class TaskDirectory(
    private val owner: () -> String?,
    private val kept: () -> JsonObject?,
    private val keep: (JsonObject?) -> Unit,
    private val get: suspend (String) -> JsonObject,
) {
    private val state = MutableStateFlow<JsonObject?>(null)
    val rows = state.asStateFlow()
    private val epoch = MutableStateFlow(0L)
    val generation = epoch.asStateFlow()
    private var current = 0L
    private class Reading {
        val tasks = HashSet<String>()
        val agents = HashSet<String>()
    }
    private var reading: Reading? = null
    private var onDisk = true

    /** A new connection, snapshot or access policy requires a fresh authorization. */
    @Synchronized
    fun invalidate() {
        clear()
        epoch.value++
    }

    private fun clear() {
        current++
        reading = null
        state.value = null
        if (onDisk) keep(null)
        onDisk = false
    }

    fun apply(event: AgentEvent) {
        when {
            event.type == "policies.changed" || event.type == "member.updated" ||
                event.type.startsWith("team.") || event.type.startsWith("role.") -> invalidate()
            event.type == "task.deleted" -> event.data.string("taskId")?.let(::remove)
            event.type == "agent.deleted" -> event.data.string("agentId")?.let(::removeAgent)
            event.type == "task.updated" || event.type == "agent.updated" -> {
                val changes = event.data["changes"] as? JsonObject ?: return
                if (changes.isArchived() || "private" in changes || "visibility" in changes) {
                    if (event.type == "task.updated") event.data.string("taskId")?.let(::remove)
                    else event.data.string("agentId")?.let(::removeAgent)
                }
            }
        }
    }

    private fun agentId(task: kotlinx.serialization.json.JsonElement) = ((task as? JsonObject)?.get("agent") as? JsonObject)?.string("id")

    @Synchronized
    fun removeAgent(id: String) {
        reading?.agents?.add(id)
        val task = state.value?.entries?.firstOrNull { agentId(it.value) == id }
        if (task != null) remove(task.key) else if (state.value == null && onDisk) {
            keep(null)
            onDisk = false
        }
    }

    /** A deleted or newly restricted task must stay out even if an earlier request answers later. */
    @Synchronized
    fun remove(id: String) {
        reading?.tasks?.add(id)
        val held = state.value
        if (held != null && id !in held) return
        if (held != null) state.value = JsonObject(held - id)
        // Nothing in the event can authorize the rest of a cache we haven't read.
        if (onDisk) keep(null)
        onDisk = false
    }

    suspend fun open() {
        val user = owner() ?: return synchronized(this) { clear() }
        val request = synchronized(this) {
            reading = Reading()
            ++current
        }
        val answer = try {
            val path = "/v0/tasks?scope=all"
            val body = try { get("$path&view=unjoined") } catch (e: AgentApiException) {
                if (e.status != 400 && e.status != 404 && e.status != 422) throw e
                get(path)
            }
            project(body)
        } catch (e: CancellationException) {
            synchronized(this) { if (current == request) reading = null }
            throw e
        } catch (e: Exception) {
            // Only an unavailable connection can use a previous answer. A denial revokes it.
            val offline = e is AgentConnectionException && e.reason == AgentConnectionException.Reason.Unavailable
            if (offline) kept()?.takeIf { it.string("userId") == user }?.get("tasks") as? JsonObject else null
        }
        synchronized(this) {
            if (current != request) return
            if (answer == null || owner() != user) return clear()
            val removed = reading ?: return
            val accepted = when {
                removed.agents.isNotEmpty() -> JsonObject(answer.filter { (id, task) -> id !in removed.tasks && agentId(task) !in removed.agents })
                removed.tasks.isNotEmpty() -> JsonObject(answer - removed.tasks)
                else -> answer
            }
            reading = null
            state.value = accepted
            keep(JsonObject(mapOf("userId" to JsonPrimitive(user), "tasks" to accepted)))
            onDisk = true
        }
    }

    companion object {
        const val RESOURCE = "task-search"

        /** Servers ignoring the view return all tasks and memberships. Project both answers identically. */
        fun project(answer: JsonObject): JsonObject {
            val joined = (answer["memberships"] as? JsonArray).orEmpty().mapNotNullTo(HashSet()) { (it as? JsonObject)?.string("taskId") }
            return JsonObject(buildMap {
                for (item in (answer["tasks"] as? JsonArray).orEmpty()) {
                    val task = item as? JsonObject ?: continue
                    val id = task.string("id") ?: continue
                    if (id in joined || task.isArchived()) continue
                    val agent = task["agent"] as? JsonObject ?: continue
                    put(id, JsonObject(mapOf(
                        "id" to JsonPrimitive(id),
                        "name" to JsonPrimitive(task.string("name") ?: agent.string("title").orEmpty()),
                        "agent" to JsonObject(agent.filterKeys { it == "id" || it == "updatedAt" }),
                    )))
                }
            })
        }
    }
}
