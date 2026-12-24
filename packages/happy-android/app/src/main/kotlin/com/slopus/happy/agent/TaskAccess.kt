package com.slopus.happy.agent

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** A task opened without being in it, joined (`POST /v0/tasks/:id/join`); its slot is a leave's. */
internal const val TASK_JOIN = "task.join"

/**
 * What opening a task's conversation, or one of its subtasks', does for the
 * person (iOS's `TaskAccess`; Kirill: never stuck outside a task they
 * opened). From a link, search, the Feed, a notification or a row it just
 * works: a task they left joins them again, an archived one they may
 * restore is unarchived and joins them, and only one they may not restore
 * reads as archived. A subtask's task is the one joined or brought back.
 */
data class TaskAccess(
    val taskId: String,
    val state: State,
    /** Its owner or a team owner reads it (`canArchive`): theirs to bring back. */
    val mayRestore: Boolean = false,
    /** The task's own agent: its archive is the task's, which this brings back; a subtask's own is not. */
    val agentId: String? = null,
    /** A join or restore already queued, including from another screen. */
    val pendingId: String? = null,
) {
    enum class State {
        /** They are in it and it is live: nothing to do. */
        Member,
        /** Live, and they left it or never joined: join. */
        Join,
        /** Archived and theirs to restore: unarchive, then join. */
        Restore,
        /**
         * Its agent is cleaning up before the archive. Unarchive is asked
         * anyway (a server that restores one then does), and again once it
         * reports archived or active.
         */
        Archiving,
        /** Archived, and only its owner or a team owner may bring it back. */
        Locked,
    }

    /** Whether the person may write to it now. */
    val writable: Boolean get() = state != State.Archiving && state != State.Locked

    /** One decision per opening, even for a member. A later leave isn't a new opening.
     * Only an archive in progress gets a second decision, once its real result arrives. */
    fun opensAfter(previous: TaskAccess?): Boolean = previous?.taskId != taskId ||
        (previous.state == State.Archiving && state != State.Archiving && pendingId == null)

    companion object {
        /**
         * The task [agentId] speaks for, its own agent's or a subtask's, as
         * [catalog] holds it, with [bringing] (task IDs this phone is joining
         * or restoring, not yet heard back) counted as done unless it is
         * still being archived. Null for a conversation that is no task's.
         */
        fun of(catalog: AgentCatalog, agentId: String, bringing: Set<String> = emptySet()): TaskAccess? {
            // Its root agent: as it says, else up its parents.
            val root = catalog.agents[agentId]?.string("rootAgentId")
                ?: generateSequence(agentId) { id -> catalog.agents[id]?.string("parentAgentId") }.take(MAX_DEPTH).last()
            val taskId = catalog.rootOwners()[root]?.takeIf { it in catalog.tasks } ?: return null
            val task = catalog.tasks[taskId] ?: return null
            val own = (task["agent"] as? JsonObject)?.string("id")
            val agent = own?.let(catalog.agents::get) ?: task["agent"] as? JsonObject
            val mayRestore = (task["canArchive"] as? JsonPrimitive)?.content == "true"
            val archiving = task.string("status") == "archiving" || !task["archivingAt"].isNullish() || !agent?.get("archivingAt").isNullish()
            val archived = task.string("status") == "archived" || !task["archivedAt"].isNullish() || !agent?.get("archivedAt").isNullish()
            val state = when {
                archiving -> State.Archiving
                taskId in bringing -> State.Member
                archived -> if (mayRestore) State.Restore else State.Locked
                taskId in catalog.memberships -> State.Member
                else -> State.Join
            }
            return TaskAccess(taskId, state, mayRestore, own)
        }

        /** Deeper than any subtask tree goes; a parent loop in a bad copy ends here. */
        private const val MAX_DEPTH = 32

        /** The tasks [intents] join or restore, with when each was asked (ms). */
        fun brought(intents: List<Intent>): Map<String, Long> = intents
            .filter { it.kind == TASK_JOIN || (it.kind == Intent.UNARCHIVE && it.of == "task") }
            .associate { it.target to it.createdAt }
    }
}

/**
 * The tasks being joined or restored here in the person's list at once,
 * live, archived or not, and first in Recent, until the server's own copy
 * says so (iOS's `SidebarRows.make(brought:)`).
 */
internal fun AgentCatalog.withTaskIntents(intents: List<Intent>): AgentCatalog =
    TaskAccess.brought(intents).entries.fold(this) { catalog, (taskId, at) -> catalog.withBroughtTask(taskId, at) }

private fun AgentCatalog.withBroughtTask(taskId: String, at: Long): AgentCatalog {
    val task = tasks[taskId] ?: return this
    val gone = setOf("archivedAt", "archivingAt")
    fun live(o: JsonObject) = JsonObject(o.filterKeys { it !in gone })
    val agentId = (task["agent"] as? JsonObject)?.string("id")
    val membership = memberships[taskId]
        ?: JsonObject(mapOf("taskId" to JsonPrimitive(taskId), "orderKey" to JsonPrimitive(""), "returnedAt" to JsonPrimitive(at)))
    return copy(
        tasks = tasks + (taskId to JsonObject(live(task) + ("status" to JsonPrimitive("active")))),
        agents = agentId?.let { id -> agents[id]?.let { agents + (id to live(it)) } } ?: agents,
        memberships = memberships + (taskId to membership),
    )
}

/** The person left [taskId]: out of their list, still in the catalog, so opening it again joins them. */
internal fun AgentCatalog.withoutMembership(taskId: String): AgentCatalog =
    if (taskId in memberships) copy(memberships = memberships - taskId) else this
