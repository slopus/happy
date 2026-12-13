package com.slopus.happy.ui.genui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.genui.FormState
import com.slopus.happy.genui.GenUi
import com.slopus.happy.genui.GenUiForm
import com.slopus.happy.genui.RenderDocument
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.util.Collections

/**
 * A `gen_ui` form in the chat over a fake server (FORMS.md "State and
 * submission"): checked before it goes, sent once under one ID, drawn
 * submitted from the call's state at the same height, and the server's
 * `409` and `422` shown.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class GenUiFormViewTest {
    @get:Rule val rule = createComposeRule()

    private val posts: MutableList<JsonObject> = Collections.synchronizedList(ArrayList())
    private var capabilities = """{"forms":true}"""

    /** What each POST answers, in turn; the last repeats. */
    private var replies = listOf(200 to "")

    private fun json(status: Int, text: String) = TransportResponse(status, mapOf("content-type" to "application/json"), text.toByteArray())

    private fun submittedBy(body: JsonObject) =
        """{"form":{"mode":"wait","state":"submitted","expiresAt":null,"submission":{"element":${body["element"]},"values":${body["values"]},"userId":"u1","at":1}}}"""

    private fun server() = AgentClient(
        object : Transport {
            override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                return when {
                    path == "/v0/health" -> json(200, """{"status":"ok","capabilities":$capabilities}""")
                    path == "/v0/agents/a1/tool-calls/c1/form" -> {
                        val sent = Json.parseToJsonElement(String(body!!)).jsonObject
                        posts += sent
                        val (status, text) = replies[minOf(posts.size - 1, replies.lastIndex)]
                        json(status, if (status == 200) submittedBy(sent) else text)
                    }
                    else -> json(404, """{"error":"not found"}""")
                }
            }

            override suspend fun close() {}
        },
        "t",
        true,
    )

    private fun fixture(name: String): RenderDocument = GenUi.parse(File("src/debug/assets/genui/fixtures/$name.json").readText())

    private val open = GenUiForm("wait", FormState.Open, null, null)

    private var form by mutableStateOf<GenUiForm?>(open)

    private fun show(document: RenderDocument, inline: GenUiInline = GenUiInline(server(), "a1", onMessage = {}, onOpenWeb = {})): GenUiInline {
        rule.setHappyContent { GenUiMessageBlock("m:c1", document, inline, callId = "c1", form = form) }
        rule.waitUntil(5_000) { inline.forms.served || capabilities == "{}" }
        rule.waitForIdle()
        return inline
    }

    private fun height(tag: String) = rule.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot.height

    @Test fun approveSendsTheInputsOnceAndShowsItSubmittedAtTheSameHeight() {
        show(fixture("20-form-approve"))
        val before = height("genui.message")
        rule.node(GenUiFormTags.INPUT + "note.field").performTextInput("Sorry about that")
        rule.onNodeWithText("Approve").assertIsEnabled().performClick()
        rule.waitUntil(5_000) { posts.isNotEmpty() }
        val body = posts.single()
        assertEquals("button", body.getValue("element").jsonPrimitive.content)
        assertEquals(Json.parseToJsonElement("""{"note":"Sorry about that"}"""), body.getValue("values"))
        assertTrue(Regex("[a-z][a-z0-9]{23}").matches(body.getValue("id").jsonPrimitive.content))
        // The answer shows at once; the call's own state, when sync brings it, agrees.
        rule.waitUntil(5_000) { rule.onAllNodesWithTag(GenUiTags.GLYPH + "Check", useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithText("Reject").assertIsNotEnabled()
        rule.onNodeWithText("Store credit").assertIsNotEnabled()
        rule.node(GenUiFormTags.INPUT + "note.field").assertIsNotEnabled()
        assertEquals("submitting never moves the card", before, height("genui.message"))
        form = GenUiForm.parse(Json.parseToJsonElement(submittedBy(body)).jsonObject["form"])
        rule.waitForIdle()
        rule.onNodeWithText("Sorry about that").assertExists()
        assertEquals(before, height("genui.message"))
        assertEquals(1, posts.size)
    }

    @Test fun aSubmittedFormFromTheServerMarksItsElementOnEveryDevice() {
        form = GenUiForm.parse(Json.parseToJsonElement("""{"mode":"background","state":"submitted","expiresAt":null,"submission":{"element":"choices.0","values":{"note":"Here's credit","decision":"credit"},"userId":"u1","at":1}}"""))
        show(fixture("20-form-approve"))
        rule.onNodeWithText("Here's credit").assertExists()
        rule.onNodeWithText("Approve").assertIsNotEnabled()
        rule.onNodeWithText("Store credit").assertIsNotEnabled()
        assertEquals(1, rule.onAllNodesWithTag(GenUiTags.GLYPH + "Check", useUnmergedTree = true).fetchSemanticsNodes().size)
    }

    @Test fun aMissingRequiredFieldIsMarkedAndNothingIsSent() {
        show(fixture("18-form"))
        rule.onNodeWithText("Send").performClick()
        rule.waitForIdle()
        rule.node(GenUiFormTags.ERROR + "start").assertExists()
        assertTrue(posts.isEmpty())
    }

    @Test fun theServersRefusalMarksItsFields() {
        replies = listOf(422 to """{"error":"invalid","fields":[{"name":"note","message":"Keep it under 280 characters"}]}""")
        show(fixture("20-form-approve"))
        rule.onNodeWithText("Approve").performClick()
        rule.waitUntil(5_000) { rule.onAllNodesWithTag(GenUiFormTags.ERROR + "note", useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithText("Keep it under 280 characters").assertExists()
        rule.onNodeWithText("Approve").assertIsEnabled()
    }

    @Test fun aClosedFormShowsTheServersState() {
        replies = listOf(409 to """{"form":{"mode":"wait","state":"expired","expiresAt":1,"submission":null}}""")
        show(fixture("20-form-approve"))
        rule.onNodeWithText("Approve").performClick()
        rule.waitUntil(5_000) { rule.onAllNodesWithTag(GenUiFormTags.NOTE, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithText("This form expired.").assertExists()
        rule.onNodeWithText("Approve").assertIsNotEnabled()
    }

    @Test fun aRetryKeepsItsSubmissionId() {
        replies = listOf(503 to "{}", 200 to "")
        show(fixture("20-form-approve"))
        rule.onNodeWithText("Reject").performClick()
        rule.waitUntil(10_000) { posts.size == 2 }
        assertEquals(posts[0]["id"], posts[1]["id"])
        assertEquals("button-2", posts[1].getValue("element").jsonPrimitive.content)
    }

    @Test fun aPickSubmitsTheSelectItself() {
        show(fixture("19-form-pick"))
        rule.node("genui.option.cover.forest").performClick()
        rule.waitUntil(5_000) { posts.isNotEmpty() }
        assertEquals("select", posts.single().getValue("element").jsonPrimitive.content)
        assertEquals(Json.parseToJsonElement("""{"cover":{"selected":["forest"],"other":null}}"""), posts.single().getValue("values"))
    }

    @Test fun withoutTheCapabilityNothingCanBeSent() {
        capabilities = "{}"
        show(fixture("20-form-approve"))
        rule.waitForIdle()
        rule.onNodeWithText("Approve").assertIsNotEnabled()
        rule.node(GenUiFormTags.INPUT + "note.field").assertIsNotEnabled()
        assertFalse(posts.isNotEmpty())
    }

    @Test fun cancelledAndExpiredAreReadOnlyWithANote() {
        form = GenUiForm("wait", FormState.Cancelled, null, null)
        show(fixture("18-form"))
        rule.onNodeWithText("This form was cancelled.").assertExists()
        rule.onNodeWithText("Send").assertIsNotEnabled()
    }
}
