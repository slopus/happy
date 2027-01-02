package com.slopus.happy.agent

import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ChatSyncTest {
    private fun json(text: String): JsonObject = Json.parseToJsonElement(text).jsonObject

    private fun agent(id: String, at: Long, parent: String? = null, extra: String = "") =
        json("""{"id":"$id","lastActivityAt":$at${parent?.let { ""","parentAgentId":"$it"""" } ?: ""}$extra}""")

    /** Two bots (one archived), three tasks (one archived, one a draft, one not the person's), subtasks under a bot. */
    private val catalog = AgentCatalog(
        bots = mapOf(
            "b1" to json("""{"id":"b1","agent":{"id":"ops"}}"""),
            "b2" to json("""{"id":"b2","status":"archived","agent":{"id":"old"}}"""),
        ),
        tasks = mapOf(
            "t1" to json("""{"id":"t1","status":"active","agent":{"id":"task"}}"""),
            "t2" to json("""{"id":"t2","status":"archived","agent":{"id":"gone"}}"""),
            "t3" to json("""{"id":"t3","status":"active","draft":true,"agent":{"id":"draft"}}"""),
            "t4" to json("""{"id":"t4","status":"active","agent":{"id":"theirs"}}"""),
        ),
        memberships = mapOf("t1" to json("{}"), "t2" to json("{}"), "t3" to json("{}")),
        agents = listOf(
            agent("ops", 50),
            agent("old", 90),
            agent("task", 70),
            agent("gone", 99),
            agent("draft", 98),
            agent("theirs", 97),
            agent("sub", 60, parent = "ops"),
            agent("subsub", 10, parent = "sub"),
            agent("hidden", 80, parent = "ops", extra = ""","userVisible":false"""),
            agent("shut", 85, parent = "ops", extra = ""","archivedAt":1"""),
            agent("undershut", 86, parent = "shut"),
        ).associateBy { it.string("id")!! },
    )

    @Test fun `every bot's and task's chat in the person's list, and the subtasks they see, newest first`() {
        assertEquals(
            listOf("task", "sub", "ops", "subsub"),
            ChatSync.chats(catalog).map { it.agentId },
        )
        assertEquals(listOf("task", "sub"), ChatSync.chats(catalog, limit = 2).map { it.agentId })
    }

    private fun TestScope.sync(kept: Map<String, Long?>, read: MutableList<String>, current: (String) -> Boolean = { true }, refreshes: MutableList<Unit> = ArrayList()) = ChatSync(
        scope = this,
        refresh = { refreshes += Unit },
        catalog = { catalog },
        keptAt = { kept[it] },
        syncOne = { id -> read += id; current(id) },
        now = { 1_000_000 },
    )

    @Test fun `only chats that changed since they were kept are read`() = runTest {
        val read = ArrayList<String>()
        // ops kept well after its last activity; sub kept before; task never kept; subsub kept within the clock's slack.
        val kept = mapOf("ops" to 50 + ChatSync.SKEW + 1, "sub" to 59L, "subsub" to 10 + ChatSync.SKEW - 1)
        val refreshes = ArrayList<Unit>()
        val sync = sync(kept, read, refreshes = refreshes)
        sync.run(asked = true)
        assertEquals(setOf("task", "sub", "subsub"), read.toSet())
        assertEquals(3, read.size)
        assertEquals(1, refreshes.size)
        val progress = sync.progress.value
        assertFalse(progress.running)
        assertEquals(3, progress.done)
        assertEquals(3, progress.total)
        assertEquals(0, progress.failed)
        assertTrue(progress.asked)
        assertEquals(1_000_000L, progress.finishedAt)
    }

    @Test fun `a chat read current isn't read again until it changes, one that failed is`() = runTest {
        val read = ArrayList<String>()
        val sync = sync(emptyMap(), read, current = { it != "sub" })
        sync.run()
        assertEquals(1, sync.progress.value.failed)
        read.clear()
        // Nothing was kept (keptAt stays empty), yet what was read current this run isn't asked again.
        sync.run()
        assertEquals(listOf("sub"), read)
    }

    @Test fun `the app's own passes wait their gap, the person's don't`() = runTest {
        val read = ArrayList<String>()
        val sync = sync(emptyMap(), read, current = { false })
        sync.start()
        advanceUntilIdle()
        assertEquals(4, read.size)
        assertEquals(null, sync.start())
        advanceUntilIdle()
        assertEquals(4, read.size)
        sync.start(asked = true)
        advanceUntilIdle()
        assertEquals(8, read.size)
    }

    @Test fun `a refresh that fails reads from the kept catalog`() = runTest {
        val read = ArrayList<String>()
        val sync = ChatSync(this, refresh = { error("offline") }, catalog = { catalog }, keptAt = { null }, syncOne = { read += it; true })
        sync.run()
        assertEquals(4, read.size)
    }
}
