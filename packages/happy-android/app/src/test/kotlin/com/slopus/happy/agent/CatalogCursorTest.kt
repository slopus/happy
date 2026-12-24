package com.slopus.happy.agent

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Where home resumes the journal: `Cursor.lean`'s traces (`lake exe vectors`) replayed against
 * [AgentCatalog.withHello], [AgentCatalog.withBootstrap] and [AgentCatalog.apply]; and a snapshot
 * read mid-stream never undoes what the stream brought while it was read.
 */
class CatalogCursorTest {
    private val vectors = Json.parseToJsonElement(javaClass.classLoader!!.getResource("sync/cursor_vectors.json")!!.readText()).jsonObject

    private fun json(text: String) = Json.parseToJsonElement(text).jsonObject

    @Test fun `the cursor follows the model's traces`() {
        val traces = vectors["traces"]!!.jsonArray
        assertTrue(traces.size > 200)
        for (trace in traces) {
            val name = trace.jsonObject["name"]!!.jsonPrimitive.content
            val steps = trace.jsonObject["steps"]!!.jsonArray
            var catalog = AgentCatalog(cursor = steps[0].jsonObject["held"]!!.jsonPrimitive.content.ifEmpty { null })
            for ((index, step) in steps.drop(1).withIndex()) {
                val op = step.jsonObject["op"]!!.jsonObject
                val cursor = op["cursor"]!!.jsonPrimitive.content
                catalog = when (op["type"]!!.jsonPrimitive.content) {
                    "hello" -> catalog.withHello(AgentHello(cursor, op["gap"]!!.jsonPrimitive.boolean, op["resumed"]!!.jsonPrimitive.boolean, null))
                    "snapshot" -> catalog.withBootstrap(WireDesktopBootstrap(cursor = cursor))
                    else -> catalog.apply(AgentEvent(cursor, "config.updated", JsonObject(emptyMap()))).catalog
                }
                assertEquals("$name, step ${index + 1}", step.jsonObject["expect"]!!.jsonPrimitive.content.ifEmpty { null }, catalog.cursor)
            }
        }
    }

    @Test fun `a gap after the cutover resumes from the server's lower cursor, read from the hello`() {
        val before = "0199aaaa-0000-7000-8000-000000000000"
        val head = "00000000-0000-7000-8000-000000000000"
        val gapped = AgentCatalog(cursor = before).withHello(AgentHello.of(AgentEvent(null, AgentEvent.HELLO, json("""{"cursor":"$head","gap":true,"resumed":false}"""))))
        assertEquals(head, gapped.cursor)
        // The cluster's snapshot read while its event Redis was unreachable names no cursor: the stream's stays.
        assertEquals(head, gapped.withBootstrap(WireDesktopBootstrap(cursor = "")).cursor)
        val next = "00000000-0000-7000-8000-000000000001"
        assertEquals(next, gapped.withBootstrap(WireDesktopBootstrap(cursor = head)).apply(AgentEvent(next, "config.updated", JsonObject(emptyMap()))).catalog.cursor)
    }

    @Test fun `a snapshot read while events came keeps what they brought past its cursor`() {
        val project = """{"id":"p1","name":"Old","version":"v1","agents":[]}"""
        val renamed = AgentEvent("c5", "project.updated", json("""{"projectId":"p1","previousVersion":"v1","version":"v2","changes":{"name":"New"}}"""))
        val stream = AgentCatalog(cursor = "c4").withBootstrap(WireDesktopBootstrap(projects = listOf(json(project)), cursor = "c4"))
            .apply(renamed).catalog
        assertEquals("New", stream.projects["p1"]!!.string("name"))
        // The snapshot was read before the rename (its cursor is below the event's): alone it would undo it.
        val older = WireDesktopBootstrap(projects = listOf(json(project)), cursor = "c4")
        assertEquals("Old", stream.withBootstrap(older).projects["p1"]!!.string("name"))
        val kept = stream.withBootstrap(older, listOf(renamed))
        assertEquals("New", kept.projects["p1"]!!.string("name"))
        assertEquals("c5", kept.cursor)
        // One read after the rename already holds it: the event at or below its cursor is skipped.
        val newer = WireDesktopBootstrap(projects = listOf(json("""{"id":"p1","name":"Newer","version":"v3","agents":[]}""")), cursor = "c6")
        val after = stream.withBootstrap(newer, listOf(renamed))
        assertEquals("Newer", after.projects["p1"]!!.string("name"))
        assertEquals("c6", after.cursor)
    }
}
