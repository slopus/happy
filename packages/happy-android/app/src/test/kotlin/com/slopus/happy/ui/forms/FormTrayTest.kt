package com.slopus.happy.ui.forms

import androidx.compose.ui.test.assertCountEquals
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.forms.FormCategory
import com.slopus.happy.forms.FormKind
import com.slopus.happy.forms.FormLook
import com.slopus.happy.forms.FormOrder
import com.slopus.happy.forms.FormOrigin
import com.slopus.happy.forms.FormReply
import com.slopus.happy.forms.FormRequest
import com.slopus.happy.forms.FormSeverity
import com.slopus.happy.forms.FormSource
import com.slopus.happy.forms.FormStatus
import com.slopus.happy.forms.FormWire
import com.slopus.happy.forms.PendingSummary
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/**
 * GenUI Forms (docs/genui-forms.md): the contract read leniently, only a
 * system form looking like Happy's own security prompt, the tray's order,
 * and the tray collapsing to its first card with a "N waiting" header.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class FormTrayTest {
    @get:Rule val rule = createComposeRule()

    private fun form(json: String) = FormWire.form(FormWire.parse(json) as JsonObject)!!

    private val join = form("""{"id":"f1","agentId":"a","title":"Let it use core?","origin":"system","security":true,"kind":"join_computer","category":"security","severity":"critical","blocking":true,"createdAt":3,"topLabel":"Security · Computer access","serverAction":{"type":"join_computer","params":{"computerName":"core"}},"actions":[{"id":"approve","label":"Approve","style":"primary"},{"id":"deny","label":"Deny","style":"destructive"}]}""")
    private val impostor = form("""{"id":"f2","agentId":"a","title":"Security check","origin":"agent","security":true,"kind":"question","category":"security","severity":"critical","createdAt":1,"actions":[{"id":"ok","label":"OK"}]}""")
    private val question = form("""{"id":"f3","agentId":"a","title":"Retry flaky tests?","origin":"agent","kind":"mystery","category":"made_up","severity":"low","createdAt":2,"actions":[{"id":"send","label":"Send","style":"wild"}]}""")

    @Test
    fun theWireIsReadLeniently() {
        assertEquals(FormKind.Other, question.kind)
        assertEquals(FormCategory.General, question.category)
        assertEquals("core", join.serverActionTarget)
        assertNull(FormWire.form(FormWire.parse("""{"id":"x","title":"no agent"}""") as JsonObject))
        assertNull(FormWire.summary(FormWire.parse("""{"agentId":"a","count":0}""") as JsonObject))
    }

    @Test
    fun onlyASystemFormLooksLikeSecurity() {
        // An agent can't say security on the wire, nor be drawn as security or critical.
        assertFalse(impostor.security)
        FormLook.of(impostor).let {
            assertFalse(it.trusted)
            assertFalse(it.security)
            assertFalse(it.critical)
            assertEquals(FormCategory.General, it.category)
        }
        FormLook.of(join).let {
            assertTrue(it.trusted && it.security && it.critical)
        }
        assertEquals(FormOrigin.Agent, impostor.origin)
    }

    @Test
    fun theTrayPutsSecurityFirstThenSeverityThenAge() {
        assertEquals(listOf("f1", "f2", "f3"), FormOrder.pending(listOf(question, impostor, join), "a").map { it.id })
        val summary = FormOrder.summary(listOf(question, impostor, join), "a")!!
        assertEquals(3, summary.count)
        assertTrue(summary.security)
        assertEquals(FormSeverity.Critical, summary.severity)
        assertNull(FormOrder.summary(listOf(join.copy(status = FormStatus.Answered)), "a"))
    }

    @Test
    fun blockingOutranksUrgentAndTheSoonestToExpireComesFirst() {
        val urgent = form("""{"id":"u","agentId":"a","title":"u","urgency":"urgent","createdAt":1}""")
        val blocking = form("""{"id":"b","agentId":"a","title":"b","blocking":true,"createdAt":2}""")
        val soon = form("""{"id":"s","agentId":"a","title":"s","expiresAt":50,"createdAt":3}""")
        val later = form("""{"id":"l","agentId":"a","title":"l","expiresAt":90,"createdAt":0}""")
        val plain = form("""{"id":"p","agentId":"a","title":"p","createdAt":0}""")
        assertEquals(listOf("b", "u", "s", "l", "p"), FormOrder.pending(listOf(plain, later, soon, urgent, blocking), "a").map { it.id })
    }

    @Test
    fun theOutcomeIsTheServers() {
        assertEquals(com.slopus.happy.forms.FormOutcome.Applied, form("""{"id":"x","agentId":"a","title":"t","status":"answered","outcome":"applied"}""").outcome)
        assertEquals(com.slopus.happy.forms.FormOutcome.Answered, form("""{"id":"x","agentId":"a","title":"t","status":"answered","outcome":"new_word"}""").outcome)
        assertNull(join.outcome)
    }

    @Test
    fun diffFencesAreTheirOwnParts() {
        val parts = FormBody.split("Intro\n\n```diff\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n```\nAfter")
        assertEquals(3, parts.size)
        assertTrue(parts[1] is FormBody.Part.Diff)
    }

    @Test
    fun anOldHandbookReviewIsReadAndPutAwayWithNothingToApply() {
        val submits = """"apply":{"type":"button","props":{"label":"Approve & Apply","variant":"primary","action":{"type":"submit","values":{}}}},"dismiss":{"type":"button","props":{"label":"Dismiss","action":{"type":"submit","values":{}}}}"""
        val document = """"document":{"genuiRender":1,"root":"row","elements":{"row":{"type":"box","props":{"role":"actions","direction":"row"},"children":["apply","dismiss"]},$submits}}"""
        val review = """"agentId":"a","title":"Apply 1 handbook page?","origin":"system","kind":"handbook_apply","bodyMarkdown":"A step for emulators.""""
        val listed = form("""{"id":"h1",$review,$document,"actions":[{"id":"apply","label":"Approve & Apply","style":"primary"},{"id":"dismiss","label":"Dismiss"}]}""")
        // The same with its buttons in the document alone, and one that nobody here could answer.
        val drawn = form("""{"id":"h2",$review,$document}""")
        val waiting = listed.copy(id = "h3", canAnswer = false)
        var shown by androidx.compose.runtime.mutableStateOf(listed)
        val tray = FormTrayState(Source())
        rule.setHappyContent { FormTray(listOf(shown), tray) }
        for (review in listOf(listed, drawn, waiting)) {
            shown = review
            rule.waitForIdle()
            rule.node(FormTags.card(review.id)).assertExists()
            rule.onNodeWithText("Apply 1 handbook page?", useUnmergedTree = true).assertExists()
            rule.onNodeWithText("A step for emulators.", useUnmergedTree = true).assertExists()
            rule.onNodeWithText("Approve & Apply", useUnmergedTree = true).assertDoesNotExist()
            rule.onNodeWithText("Waiting for someone who can answer", useUnmergedTree = true).assertDoesNotExist()
            rule.onAllNodesWithText("Dismiss", useUnmergedTree = true).assertCountEquals(if (review.canAnswer) 1 else 0)
        }
    }

    @Test
    fun theTrayShowsOneFormAndPagesThroughThem() {
        val tray = FormTrayState(Source())
        val pending = FormOrder.pending(listOf(question, impostor, join), "a")
        rule.setHappyContent { FormTray(pending, tray) }
        rule.node(FormTags.card("f1")).assertExists()
        rule.node(FormTags.card("f2")).assertDoesNotExist()
        rule.onNodeWithText("1 of 3", useUnmergedTree = true).assertExists()
        // No origin words: only the security glyph tells the server's own form.
        rule.onNodeWithText("Happy", useUnmergedTree = true).assertDoesNotExist()
        rule.node(FormTags.NEXT).performClick()
        rule.waitForIdle()
        rule.node(FormTags.card("f2")).assertExists()
        rule.node(FormTags.card("f1")).assertDoesNotExist()
        rule.onNodeWithText("2 of 3", useUnmergedTree = true).assertExists()
        rule.onNodeWithText("Agent", useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun anAnsweredFormGivesWayToTheNext() {
        val tray = FormTrayState(Source())
        var pending by androidx.compose.runtime.mutableStateOf(FormOrder.pending(listOf(question, impostor, join), "a"))
        rule.setHappyContent { FormTray(pending, tray) }
        rule.node(FormTags.card("f1")).assertExists()
        pending = pending.drop(1)
        rule.waitForIdle()
        rule.node(FormTags.card("f2")).assertExists()
        rule.onNodeWithText("1 of 2", useUnmergedTree = true).assertExists()
        pending = emptyList()
        rule.waitForIdle()
        rule.node(FormTags.TRAY).assertDoesNotExist()
    }

    private class Source : FormSource {
        override val forms: StateFlow<List<FormRequest>> = MutableStateFlow(emptyList())
        override val summaries: StateFlow<Map<String, PendingSummary>> = MutableStateFlow(emptyMap())
        override suspend fun answer(formId: String, answerId: String, action: String, values: JsonObject, secret: String?): FormReply = FormReply.Retry
    }
}
