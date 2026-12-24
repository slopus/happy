package com.slopus.happy.agent

import com.slopus.happy.conversation.AgentInfo
import com.slopus.happy.references.References
import com.slopus.happy.ui.connection.AgentSearchSources
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * API.md "Archiving": while a task's or subtask's agent cleans up, the
 * task is `status: "archiving"` and the agent has `archivingAt`; both read
 * as archived and stay out of every list until the cleanup ends.
 */
class ArchivingTest {
    private fun catalog(bootstrap: JsonObject) =
        AgentCatalog().withBootstrap(AgentClient.json.decodeFromJsonElement(WireDesktopBootstrap.serializer(), bootstrap))

    private fun archivingTask(id: String, agent: JsonObject) = Wire.task(id, "Cleaning", agent).with("status", "archiving").with("archivingAt", 5L)

    private val sample = Wire.bootstrap(
        tasks = listOf(
            Wire.task("t1", "Fix login", Wire.agent("at1", subtasks = listOf(Wire.agent("as1", title = "Sub", subtask = true, parent = "at1")))),
            Wire.task("t2", "Write docs", Wire.agent("at2")),
        ),
        memberships = listOf(Wire.membership("t1", "1"), Wire.membership("t2", "2")),
    )

    private fun ids(catalog: AgentCatalog) = AgentFeed.derive(catalog).conversations.map { it.agentId }

    @Test
    fun archivingDecodesOnTasksAndAgentsAndReadsAsArchived() {
        val task = AgentClient.json.decodeFromJsonElement(
            WireTask.serializer(),
            archivingTask("t1", Wire.agent("at1").with("archivingAt", 5L).with("status", "working")),
        )
        assertEquals("archiving", task.status)
        assertEquals(5L, task.archivingAt)
        assertEquals(null, task.archivedAt)
        assertTrue(task.archived)
        assertEquals(5L, task.agent?.archivingAt)
        assertTrue(task.agent!!.archived)
        // Without `canSendMessages` the fallback says no while it is being archived.
        assertFalse(task.agent!!.sendable)
        assertFalse(AgentClient.json.decodeFromJsonElement(WireTask.serializer(), Wire.task("t2", "Live", Wire.agent("at2"))).archived)

        assertTrue(Wire.task("t", "T", Wire.agent("a")).with("status", "archiving").isArchived())
        assertTrue(Wire.task("t", "T", Wire.agent("a"), archived = true).isArchived())
        assertTrue(Wire.agent("a").with("archivingAt", 1L).isArchived())
        assertTrue(Wire.agent("a", archivedAt = 1L).isArchived())
        assertFalse(Wire.agent("a").with("archivingAt", JsonNull).isArchived())
        assertFalse(Wire.task("t", "T", Wire.agent("a")).isArchived())
    }

    @Test
    fun aTaskBeingArchivedLeavesHomeAndNeverComesBackAsItsAgentCleansUp() {
        var current = catalog(sample)
        assertEquals(listOf("at1", "as1", "at2"), ids(current))
        current = current.apply(Wire.event("c1", "task.updated", Wire.updated("taskId", "t1", "01", "02", buildJsonObject {
            put("status", "archiving"); put("archivingAt", 5L)
        }))).catalog
        assertEquals(listOf("at2"), ids(current))
        // The cleanup runs: the agent works and finishes, and nothing of it shows.
        for ((at, changes) in listOf(
            buildJsonObject { put("archivingAt", 5L); put("canSendMessages", false) },
            buildJsonObject { put("status", "working"); put("unread", buildJsonObject { put("reason", "turn_finished"); put("since", 6L) }) },
            buildJsonObject { put("status", "idle") },
        ).withIndex()) {
            current = current.apply(Wire.event("c2$at", "agent.updated", Wire.updated("agentId", "at1", "0${at + 1}", "0${at + 2}", changes))).catalog
            assertEquals(listOf("at2"), ids(current))
        }
        current = current.apply(Wire.event("c3", "task.updated", Wire.updated("taskId", "t1", "02", "03", buildJsonObject {
            put("status", "archived"); put("archivedAt", 7L); put("archivingAt", JsonNull)
        }))).catalog
        assertEquals(listOf("at2"), ids(current))
        assertTrue(current.tasks.getValue("t1").isArchived())
    }

    @Test
    fun aSubtaskBeingArchivedLeavesTheTreeAtOnce() {
        val current = catalog(sample).apply(Wire.event("c1", "agent.updated", Wire.updated("agentId", "as1", "01", "02", buildJsonObject {
            put("archivingAt", 5L); put("canSendMessages", false); put("status", "working")
        }))).catalog
        assertEquals(listOf("at1", "at2"), ids(current))
        assertFalse(AgentFeed.derive(current).conversations.first { it.agentId == "at1" }.delegating)
    }

    @Test
    fun aSnapshotReadDuringTheCleanupKeepsItOut() {
        val current = catalog(Wire.bootstrap(
            tasks = listOf(
                archivingTask("t1", Wire.agent("at1", status = "working").with("archivingAt", 5L)),
                Wire.task("t2", "Write docs", Wire.agent("at2", subtasks = listOf(
                    Wire.agent("as2", title = "Sub", subtask = true, parent = "at2", status = "working").with("archivingAt", 5L),
                ))),
            ),
            memberships = listOf(Wire.membership("t1", "1"), Wire.membership("t2", "2")),
        ))
        assertEquals(listOf("at2"), ids(current))
        // Not offered in search as a task to open, nor as a reference.
        assertTrue(AgentSearchSources.read(current) { null }.tasks.isEmpty())
        val (agents, _) = References.entities(current)
        assertEquals(setOf("at2"), agents.keys)
    }

    @Test
    fun anArchiveThatSettledStaysGoneWhenTheTaskIsReadAgainWhileArchiving() {
        // Taken by the computer (answered `archiving`): out of the catalog.
        var current = catalog(sample).withoutListed("task", "t1")
        assertEquals(listOf("at2"), ids(current))
        // Its `task.updated` finds nothing here and reads it again; then the person opens it (`withTask`).
        val applied = current.apply(Wire.event("c1", "task.updated", Wire.updated("taskId", "t1", "01", "02", buildJsonObject {
            put("status", "archiving"); put("archivingAt", 5L)
        })))
        assertEquals(listOf(AgentCatalog.Stale("task", "t1")), applied.stale)
        val reread = archivingTask("t1", Wire.agent("at1", status = "working").with("archivingAt", 5L)).with("version", "02")
        current = applied.catalog.withResource("task", reread)
        assertEquals(listOf("at2"), ids(current))
        // Out of the person's list, it isn't offered in search as a task to open either.
        assertTrue(AgentSearchSources.read(current) { null }.tasks.isEmpty())
        current = current.withTask(reread)
        assertEquals(listOf("at2"), ids(current))
    }

    @Test
    fun anOpenConversationMergesArchivingAndStopsTakingMessages() {
        val info = AgentInfo.parse(Wire.agent("at1"))!!
        assertTrue(info.sendable)
        val archiving = info.merge(buildJsonObject { put("archivingAt", 5L) })
        assertEquals(5L, archiving.archivingAt)
        assertTrue(archiving.archived)
        assertFalse(archiving.sendable)
        val archived = archiving.merge(buildJsonObject { put("archivedAt", 7L); put("archivingAt", JsonNull) })
        assertEquals(null, archived.archivingAt)
        assertTrue(archived.archived)
        assertTrue(AgentInfo.parse(Wire.agent("at1").with("archivingAt", 5L))!!.archived)
    }
}
