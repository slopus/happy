package com.slopus.happy.agent

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Opening a task from anywhere just works (Kirill, iOS's TaskAccessTests):
 * one the person left joins them again, an archived one theirs to restore
 * comes back and joins them, one being archived waits for that to end, and
 * only one they may not restore reads as archived. A subtask's task is the
 * one brought in, and it is in their list from the moment it is asked for.
 */
class TaskAccessTest {
    private fun catalog(bootstrap: JsonObject) =
        AgentCatalog().withBootstrap(AgentClient.json.decodeFromJsonElement(WireDesktopBootstrap.serializer(), bootstrap))

    private val sample = catalog(
        Wire.bootstrap(
            tasks = listOf(
                Wire.task("t_in", "In", Wire.agent("a_in")).with("canArchive", true),
                Wire.task("t_left", "Left", Wire.agent("a_left", subtasks = listOf(Wire.agent("a_sub", subtask = true, parent = "a_left")))).with("canArchive", false),
                Wire.task("t_mine", "Mine", Wire.agent("a_mine", archivedAt = 5L), archived = true).with("canArchive", true),
                Wire.task("t_theirs", "Theirs", Wire.agent("a_theirs", archivedAt = 5L), archived = true).with("canArchive", false),
                Wire.task("t_going", "Going", Wire.agent("a_going").with("archivingAt", 4L)).with("status", "archiving").with("archivingAt", 4L).with("canArchive", true),
            ),
            memberships = listOf(Wire.membership("t_in", "1"), Wire.membership("t_mine", "2")),
        ),
    )

    private fun tasks(catalog: AgentCatalog) = AgentFeed.derive(catalog).conversations.mapNotNull { it.taskId }

    private fun intent(kind: String, target: String, of: String = "task", at: Long = 7) =
        Intent("i$target", kind, target, buildJsonObject { put("kind", of) }, createdAt = at)

    @Test
    fun eachTaskSaysWhatOpeningItDoes() {
        fun state(agentId: String) = TaskAccess.of(sample, agentId)?.state
        assertEquals(TaskAccess.State.Member, state("a_in"))
        assertEquals(TaskAccess.State.Join, state("a_left"))
        assertEquals(TaskAccess.State.Restore, state("a_mine"))
        assertEquals(TaskAccess.State.Locked, state("a_theirs"))
        assertEquals(TaskAccess.State.Archiving, state("a_going"))
        assertNull("no task's conversation", state("a_bot"))
        assertTrue(TaskAccess.of(sample, "a_going")!!.mayRestore)
        assertFalse(TaskAccess.of(sample, "a_theirs")!!.writable)
        assertFalse(TaskAccess.of(sample, "a_going")!!.writable)
        assertTrue(TaskAccess.of(sample, "a_mine")!!.writable)
        assertEquals("a_mine", TaskAccess.of(sample, "a_mine")!!.agentId)
    }

    @Test fun onlyAnArchiveInProgressGetsAnotherOpeningDecision() {
        val member = TaskAccess("t", TaskAccess.State.Member)
        val left = member.copy(state = TaskAccess.State.Join)
        val archiving = member.copy(state = TaskAccess.State.Archiving)
        assertTrue(member.opensAfter(null))
        assertFalse(left.opensAfter(member))
        assertFalse(left.opensAfter(left))
        assertFalse(archiving.opensAfter(member))
        assertFalse(member.copy(pendingId = "pending").opensAfter(archiving))
        assertTrue(left.opensAfter(archiving))
        assertTrue(member.copy(state = TaskAccess.State.Restore).opensAfter(archiving))
    }

    @Test
    fun aSubtaskSpeaksForItsTask() {
        assertEquals(TaskAccess("t_left", TaskAccess.State.Join, mayRestore = false, agentId = "a_left"), TaskAccess.of(sample, "a_sub"))
    }

    @Test
    fun oneBeingBroughtInIsAMemberUnlessStillBeingArchived() {
        val bringing = setOf("t_left", "t_mine", "t_going")
        assertEquals(TaskAccess.State.Member, TaskAccess.of(sample, "a_left", bringing)?.state)
        assertEquals(TaskAccess.State.Member, TaskAccess.of(sample, "a_mine", bringing)?.state)
        assertEquals(TaskAccess.State.Archiving, TaskAccess.of(sample, "a_going", bringing)?.state)
    }

    /** The task opened is in the list at once, archived or not, first unless the person is in it already, until the server says. */
    @Test
    fun oneBeingBroughtInIsListed() {
        assertEquals(listOf("t_in"), tasks(sample))
        assertEquals(listOf("t_left", "t_in"), tasks(sample.withTaskIntents(listOf(intent(TASK_JOIN, "t_left")))))
        assertEquals(listOf("t_in", "t_mine"), tasks(sample.withTaskIntents(listOf(intent(Intent.UNARCHIVE, "t_mine")))))
        assertEquals("one home doesn't hold lists nothing", listOf("t_in"), tasks(sample.withTaskIntents(listOf(intent(TASK_JOIN, "t_gone")))))
        assertEquals("a Surface's join is not a task's", mapOf("t_left" to 7L), TaskAccess.brought(listOf(intent(TASK_JOIN, "t_left"), intent(SURFACE_JOIN, "s1", of = "surface"))))
    }

    /** A join takes a leave's slot: one replaces the other still waiting. */
    @Test
    fun aJoinAndALeaveShareASlot() {
        assertEquals(intent(Intent.LEAVE, "t1").slot, intent(TASK_JOIN, "t1").slot)
        assertEquals(intent(Intent.ARCHIVE, "t1").slot, intent(Intent.UNARCHIVE, "t1").slot)
    }

    /** A task left here leaves the list but stays known, so opening it again joins the person. */
    @Test
    fun aTaskLeftStaysKnown() {
        val left = sample.withoutMembership("t_in")
        assertEquals(emptyList<String>(), tasks(left))
        assertEquals(TaskAccess.State.Join, TaskAccess.of(left, "a_in")?.state)
    }

    /**
     * A task an agent makes for the person (the Chief of Staff's `create_task`):
     * `task.created` without `canArchive`, then their `task.joined`, then
     * `agent.created`, and it is in their list.
     */
    @Test
    fun aTaskAnAgentMakesForThePersonIsListed() {
        var current = sample
        current = current.apply(Wire.event("c1", "task.created", buildJsonObject {
            put("task", Wire.task("t_new", "Made for you", Wire.agent("a_new")).with("ownerUserId", Wire.USER).with("creatorAgentId", "a_cos").with("draft", false))
        })).catalog
        current = current.apply(Wire.event("c2", "task.joined", buildJsonObject {
            put("membership", buildJsonObject { put("taskId", "t_new"); put("userId", Wire.USER); put("orderKey", "0"); put("joinedAt", 1L) })
        })).also { assertEquals(emptyList<AgentCatalog.Stale>(), it.stale) }.catalog
        current = current.apply(Wire.event("c3", "agent.created", buildJsonObject { put("agent", Wire.agent("a_new")) })).catalog
        assertEquals(listOf("t_new", "t_in"), tasks(current))
        assertEquals(TaskAccess.State.Member, TaskAccess.of(current, "a_new")?.state)
    }

    private fun created(task: JsonObject, on: AgentCatalog = sample) = on.apply(Wire.event("c9", "task.created", buildJsonObject { put("task", task) })).catalog

    private fun AgentCatalog.may(id: String, what: String) = (tasks.getValue(id)[what] as? kotlinx.serialization.json.JsonPrimitive)?.content

    /** `task.created` says nothing of what the person may do: their own is theirs to edit and archive at once, not after a reload. */
    @Test
    fun aTaskJustMadeByThePersonIsTheirsToEditAndArchive() {
        val mine = created(Wire.task("t_new", "New", Wire.agent("a_new")).with("ownerUserId", Wire.USER))
        assertEquals("true", mine.may("t_new", "canEdit"))
        assertEquals("true", mine.may("t_new", "canArchive"))
        // Someone else's stays unsaid, and what the server does say stands.
        val theirs = created(Wire.task("t_new", "New", Wire.agent("a_new")).with("ownerUserId", "u2"))
        assertNull(theirs.may("t_new", "canEdit"))
        val said = created(Wire.task("t_new", "New", Wire.agent("a_new")).with("ownerUserId", Wire.USER).with("canEdit", false))
        assertEquals("false", said.may("t_new", "canEdit"))
        assertEquals("true", said.may("t_new", "canArchive"))
    }

    /** A later copy without the fields keeps what was held. */
    @Test
    fun whatThePersonMayDoOutlivesAnEventThatLeavesItOut() {
        val held = created(Wire.task("t_new", "New", Wire.agent("a_new")).with("ownerUserId", Wire.USER).with("canEdit", false).with("canArchive", false))
        val again = created(Wire.task("t_new", "Newer", Wire.agent("a_new"), version = "02").with("ownerUserId", Wire.USER), held)
        assertEquals("Newer", (again.tasks.getValue("t_new")["name"] as kotlinx.serialization.json.JsonPrimitive).content)
        assertEquals("false", again.may("t_new", "canEdit"))
        assertEquals("false", again.may("t_new", "canArchive"))
    }

    /** A new bot's event doesn't say either: it is read again, and one that says so isn't. */
    @Test
    fun aNewBotThatSaysNothingOfItsEditIsReadAgain() {
        fun made(bot: JsonObject) = sample.apply(Wire.event("c9", "bot.created", buildJsonObject { put("bot", bot) }))
        val bot = Wire.bot("b_new", "Notes", Wire.agent("ab_new"))
        assertEquals(listOf(AgentCatalog.Stale("bot", "b_new")), made(bot).stale)
        assertEquals(emptyList<AgentCatalog.Stale>(), made(bot.with("canEdit", true)).stale)
    }
}
