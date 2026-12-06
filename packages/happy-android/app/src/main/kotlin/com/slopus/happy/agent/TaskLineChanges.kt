package com.slopus.happy.agent

import com.slopus.happy.chat.arr
import com.slopus.happy.chat.long
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import kotlinx.serialization.json.JsonObject

/**
 * Happy Cloud's row line counts, which it has no workspaces for: every
 * joined task's checkouts in one read (`GET /v0/tasks/repositories`),
 * summed as desktop's taskRepositories.ts does. A task's are every checkout
 * in its agent tree; a subtask's only those its own agent holds. A failed
 * checkout or one without changes counts nothing.
 */
data class TaskLineChanges(
    /** By task ID. */
    val tasks: Map<String, WorkspaceLineChanges> = emptyMap(),
    /** By the agent holding the checkouts. */
    val agents: Map<String, WorkspaceLineChanges> = emptyMap(),
) {
    companion object {
        const val PATH = "/v0/tasks/repositories"

        /** The events after which the counts are read again; a `hello` reads them too. */
        val REREAD_BY = setOf("checkout.updated", "checkout.deleted", "repository.updated")

        fun parse(body: JsonObject): TaskLineChanges {
            val tasks = HashMap<String, Counts>()
            val agents = HashMap<String, Counts>()
            for (task in body["tasks"].arr.orEmpty()) {
                val taskId = task.obj?.get("taskId").str ?: continue
                val total = tasks.getOrPut(taskId) { Counts() }
                for (repository in task.obj?.get("repositories").arr.orEmpty()) {
                    for (checkout in repository.obj?.get("checkouts").arr.orEmpty()) {
                        val node = checkout.obj ?: continue
                        if (node["status"].str == "failed") continue
                        val changes = node["changes"].obj ?: continue
                        val insertions = changes["insertions"].long?.coerceAtLeast(0) ?: 0
                        val deletions = changes["deletions"].long?.coerceAtLeast(0) ?: 0
                        total.add(insertions, deletions)
                        node["agentId"].str?.let { agents.getOrPut(it) { Counts() }.add(insertions, deletions) }
                    }
                }
            }
            return TaskLineChanges(tasks.mapValues { it.value.changes() }, agents.mapValues { it.value.changes() })
        }
    }

    private class Counts(var insertions: Long = 0, var deletions: Long = 0) {
        fun add(insertions: Long, deletions: Long) {
            this.insertions += insertions
            this.deletions += deletions
        }

        /** Exact sums of the checkouts' own counts; hidden by [WorkspaceLineChanges.visible] while both are 0. */
        fun changes() = WorkspaceLineChanges("ready", insertions, deletions, countsExact = true, scannedAt = 0.0)
    }
}
