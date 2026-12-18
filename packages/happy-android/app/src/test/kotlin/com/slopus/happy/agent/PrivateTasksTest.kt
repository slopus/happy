package com.slopus.happy.agent

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Private tasks: the catalog wears `private` and `selfDestructAt` as `task.updated` changes them, and `task.deleted` takes one off for good. */
class PrivateTasksTest {
    private fun task(id: String, agentId: String, extra: String = "") = Json.parseToJsonElement(
        """{"id":"$id","name":"Secret","status":"active","createdAt":10,"version":"1"$extra,
            "agent":{"id":"$agentId","version":"1","status":"idle","lastActivityAt":10,"updatedAt":10}}""",
    ).jsonObject

    private fun catalog(vararg tasks: JsonObject) =
        tasks.fold(AgentCatalog(loaded = true)) { catalog, task -> catalog.withTask(task) }

    private fun event(type: String, data: String) = AgentEvent(null, type, Json.parseToJsonElement(data).jsonObject)

    @Test fun `its agent makes it private, live, and its timer comes and goes`() {
        val shared = catalog(task("t1", "a1"))
        assertFalse(shared.isPrivate(shared.taskOf("a1")))
        val made = shared.apply(event("task.updated", """{"taskId":"t1","version":"2","previousVersion":"1","changes":{"private":true}}""")).catalog
        assertTrue(made.isPrivate(made.taskOf("a1")))
        val timed = made.apply(event("task.updated", """{"taskId":"t1","version":"3","previousVersion":"2","changes":{"selfDestructAt":5000}}""")).catalog
        assertEquals(5000L, timed.selfDestructAt(timed.taskOf("a1")))
        val cleared = timed.apply(event("task.updated", """{"taskId":"t1","version":"4","previousVersion":"3","changes":{"selfDestructAt":null}}""")).catalog
        assertNull(cleared.selfDestructAt(cleared.taskOf("a1")))
    }

    @Test fun `deleted is gone for good, with its membership`() {
        val held = catalog(task("t1", "a1", ""","private":true""")).withMembership("t1")
        assertTrue("t1" in held.memberships)
        val gone = held.apply(event("task.deleted", """{"taskId":"t1"}""")).catalog
        assertNull(gone.taskOf("a1"))
        assertFalse("t1" in gone.memberships)
    }

    private fun AgentCatalog.withMembership(taskId: String) =
        apply(event("task.joined", """{"membership":{"taskId":"$taskId","orderKey":"a"}}""")).catalog
}
