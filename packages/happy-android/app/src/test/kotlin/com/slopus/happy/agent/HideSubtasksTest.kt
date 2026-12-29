package com.slopus.happy.agent

import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Hide subtasks (happy-cluster docs/sidebar-folders-mentions-presence.md §11). */
class HideSubtasksTest {
    private val catalog = AgentCatalog().withBootstrap(
        AgentClient.json.decodeFromJsonElement(
            WireDesktopBootstrap.serializer(),
            Wire.bootstrap(
                bots = listOf(Wire.bot("b1", "Happy", Wire.agent("ab1", subtasks = listOf(Wire.agent("as1", title = "Review", subtask = true, parent = "ab1", status = "running_tools"))))),
            ),
        ),
    )

    @Test
    fun shownUnlessExplicitlyHidden() {
        assertFalse(DesktopSettings.subtasksHidden(emptyMap()))
        for (value in listOf(JsonNull, JsonPrimitive(false), JsonPrimitive("true"), JsonPrimitive(1), JsonObject(emptyMap()))) {
            assertFalse("$value", DesktopSettings.subtasksHidden(mapOf(DesktopSettings.HIDE_SUBTASKS to value)))
        }
        assertTrue(DesktopSettings.subtasksHidden(mapOf(DesktopSettings.HIDE_SUBTASKS to JsonPrimitive(true))))
    }

    @Test
    fun hiddenSubtasksLeaveNoRowsButTheirParentStillShowsTheWork() {
        val shown = AgentFeed.derive(catalog).conversations
        assertEquals(listOf("ab1", "as1"), shown.map { it.agentId })
        val hidden = AgentFeed.derive(catalog, hideSubtasks = true).conversations
        assertEquals(listOf("ab1"), hidden.map { it.agentId })
        assertTrue(hidden.single().delegating)
    }
}
