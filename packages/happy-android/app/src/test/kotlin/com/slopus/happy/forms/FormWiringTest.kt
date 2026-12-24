package com.slopus.happy.forms

import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.ConversationKind
import com.slopus.happy.conversation.Block
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.ToolUse
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The tray on a live connection (docs/genui-forms.md v1.2): only health's
 * `genuiForms` turns it on, a call that raised a form shows its record in
 * place of its card, a read and an event that cross keep the newer form,
 * and the chat list gets each conversation's summary.
 */
class FormWiringTest {
    private fun form(json: String) = FormWire.form(FormWire.parse(json) as JsonObject)!!

    private val pending = form("""{"id":"frm1","agentId":"a","toolCallId":"call1","title":"Let it use laptop?","origin":"system","security":true,"kind":"join_computer","status":"pending","createdAt":1,"version":3,"actions":[]}""")
    private val approved = form("""{"id":"frm1","agentId":"a","toolCallId":"call1","title":"Let it use laptop?","origin":"system","security":true,"kind":"join_computer","status":"answered","outcome":"approved","createdAt":1,"version":4,"actions":[]}""")

    @Test
    fun onlyHealthsGenuiFormsTurnsTheTrayOn() {
        fun health(json: String) = FormWire.parse(json)
        assertTrue(HttpFormSource.served(health("""{"capabilities":{"genuiForms":true,"forms":true}}""")))
        assertFalse(HttpFormSource.served(health("""{"capabilities":{"forms":true}}""")))
        assertFalse(HttpFormSource.served(health("""{"capabilities":{"genuiForms":false}}""")))
        assertFalse(HttpFormSource.served(health("""{"capabilities":{"genuiForms":"true"}}""")))
        assertFalse(HttpFormSource.served(null))
    }

    @Test
    fun aToolCallKeepsItsFormRef() {
        val block = Block.parse(
            FormWire.parse(
                """{"type":"tool_call","id":"call1","name":"join_computer","status":"completed","result":{"status":"approval_pending","formId":"frm1"},
                "formRef":{"formId":"frm1","kind":"join_computer","title":"Let it use laptop?","status":"pending","outcome":null}}""",
            ),
        ) as Block.ToolCall
        val ref = FormWire.ref(block.formRef)!!
        assertEquals("frm1", ref.formId)
        assertEquals(FormKind.JoinComputer, ref.kind)
        assertEquals(FormStatus.Pending, ref.status)
        assertNull(ref.outcome)
    }

    @Test
    fun aCallThatRaisedAFormShowsItsRecord() {
        val ref = FormRef("frm1", FormKind.JoinComputer, "Let it use laptop?", FormStatus.Pending)
        val withRef = ConversationRow.Tool("m:0", "call1", ToolUse("join_computer", "completed", id = "call1", formRef = ref))
        val plain = ConversationRow.Tool("m:1", "call2", ToolUse("bash", "completed", id = "call2"))
        val rows = FormRows.replace(listOf(withRef, plain), FormRows.byCall(listOf(approved)))
        val record = rows[0] as ConversationRow.FormRecord
        assertEquals("m:0", record.key)
        assertEquals(ref, record.ref)
        // The form as the tray has it, newer than the block's projection.
        assertEquals(FormStatus.Answered, record.form?.status)
        assertSame(plain, rows[1])
        // Nothing raised a form: the rows are the very same.
        val untouched = listOf(plain)
        assertSame(untouched, FormRows.replace(untouched, emptyMap()))
        assertTrue(FormRows.raised("call1", FormRows.byCall(listOf(pending))))
        assertFalse(FormRows.raised("call2", FormRows.byCall(listOf(pending))))
    }

    @Test
    fun theNewerFormWins() {
        assertSame(approved, FormMerge.newer(pending, approved))
        // A read that started before the answer comes back after its event.
        assertSame(approved, FormMerge.newer(approved, pending))
        val unversioned = form("""{"id":"frm1","agentId":"a","title":"t","kind":"question","status":"pending","createdAt":1,"actions":[]}""")
        assertSame(approved, FormMerge.newer(approved, unversioned))
    }

    @Test
    fun theChatListGetsEachConversationsSummary() {
        val feed = AgentFeed(loaded = true, rows = listOf(AgentFeedRow.Conversation("a", "Deploy", ConversationKind.Task, 0), AgentFeedRow.Conversation("b", "Docs", ConversationKind.Task, 0)))
        val summary = FormWire.summary(FormWire.parse("""{"agentId":"a","count":1,"severity":"critical","security":true,"blocking":true,"topLabel":"Security · Computer access","formIds":["frm1"]}""") as JsonObject)!!
        val shown = feed.withForms(mapOf("a" to summary))
        assertEquals(summary, (shown.rows[0] as AgentFeedRow.Conversation).forms)
        assertNull((shown.rows[1] as AgentFeedRow.Conversation).forms)
        assertSame(feed, feed.withForms(emptyMap()))
        assertNull((shown.withForms(emptyMap()).rows[0] as AgentFeedRow.Conversation).forms)
    }
}
