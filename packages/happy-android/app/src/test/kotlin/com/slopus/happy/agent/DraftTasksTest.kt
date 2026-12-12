package com.slopus.happy.agent

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Draft tasks (happy-cluster's `draft: true`): in Recent, marked, reused by compose while still empty. */
class DraftTasksTest {
    private fun task(id: String, agentId: String, draft: Boolean, name: String = AgentCatalog.DRAFT_NAME, activity: Long = 10) = Json.parseToJsonElement(
        """{"id":"$id","name":"$name","draft":$draft,"status":"active","createdAt":10,"version":"1",
            "agent":{"id":"$agentId","version":"1","status":"idle","lastActivityAt":$activity,"updatedAt":$activity}}""",
    ).jsonObject

    private fun catalog(vararg tasks: JsonObject) =
        tasks.fold(AgentCatalog(loaded = true)) { catalog, task -> catalog.withTask(task) }

    @Test fun `a draft is listed in Recent with its mark`() {
        val feed = AgentFeed.derive(catalog(task("t1", "a1", draft = true), task("t2", "a2", draft = false, name = "Fix it")))
        val rows = feed.rows.filterIsInstance<AgentFeedRow.Conversation>().associateBy { it.agentId }
        assertTrue(rows.getValue("a1").draft)
        assertFalse(rows.getValue("a2").draft)
        assertNull(rows.getValue("a1").pinGroupId)
    }

    @Test fun `isDraft follows the task until its first message publishes it`() {
        val made = catalog(task("t1", "a1", draft = true))
        assertTrue(made.isDraft("a1"))
        val published = made.apply(
            AgentEvent(null, "task.updated", Json.parseToJsonElement("""{"taskId":"t1","version":"2","previousVersion":"1","changes":{"draft":false}}""").jsonObject),
        ).catalog
        assertFalse(published.isDraft("a1"))
    }

    @Test fun `compose reuses only an empty draft`() {
        val draft = catalog(task("t1", "a1", draft = true))
        assertEquals("a1", draft.emptyDraftAgent())
        assertNull(draft.withoutMembership("t1").emptyDraftAgent())
        assertNull(catalog(task("t1", "a1", draft = true, name = "Named")).emptyDraftAgent())
        assertNull(catalog(task("t1", "a1", draft = true, activity = 20)).emptyDraftAgent())
        assertNull(catalog(task("t1", "a1", draft = false)).emptyDraftAgent())
    }
}
