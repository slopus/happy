package com.slopus.happy.conversation

import com.slopus.happy.artifacts.ArtifactSource
import com.slopus.happy.genui.Action
import com.slopus.happy.genui.GenUiMessage
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.*
import org.junit.Test

class GenUiMessageTest {
    @Test fun canonicalDocumentSurvivesHistoryAndFoldedTurnsWithoutArtifactLookup() {
        val document = Json.parseToJsonElement(File("src/debug/assets/genui/fixtures/01-stats.json").readText())
        val wire = buildJsonObject { put("type", "gen_ui"); put("document", document) }
        val presentation = Presentation.parse(wire) as Presentation.GenUi
        val message = Message("m", "agent", 0, listOf(Block.ToolCall("call", "gen_ui", "completed", presentation)))
        val restored = Message.parse(KeptConversation.messageJson(message))!!
        assertEquals(presentation, (restored.content.single() as Block.ToolCall).presentation)
        val builder = ConversationRowBuilder()
        val row = builder.rows(restored, "origin", null, false).single() as ConversationRow.GenUi
        assertTrue(row.document.drawable)
        assertTrue(row.tool.isResult)
        assertFalse(ToolSections.joins(ConversationRow.Tool("tool", "call", row.tool)))
        val step = ConversationRow.Tool("step", "step", ToolUse("read", "completed"))
        val answer = ConversationRow.Text("answer", "Done", emptyList())
        val end = ConversationRow.TurnEnd("end", "run", "completed", 10, 2, "Done")
        for (grouped in listOf(false, true)) {
            assertTrue(TurnFold.fold("run", listOf(step, row, answer, end), open = false, grouped = grouped).contains(row))
        }
        assertNull(Presentation.parse(buildJsonObject { put("type", "ui"); put("document", document) }))
    }

    @Test fun malformedAndFutureDocumentsKeepFallbackAndNeverGainAuthority() {
        assertFalse(GenUiMessage.document(JsonPrimitive("broken")).drawable)
        assertEquals("Gen UI", GenUiMessage.document(Json.parseToJsonElement("""{"genuiRender":1}""")).fallback)
        val future = GenUiMessage.document(Json.parseToJsonElement("""{"genuiRender":2,"fallback":"Future summary"}"""))
        assertFalse(future.drawable)
        assertEquals("Future summary", future.fallback)
        assertTrue(GenUiMessage.enables(Action.Message("Continue")))
        assertTrue(GenUiMessage.enables(Action.Copy("Copy")))
        assertTrue(GenUiMessage.enables(Action.Open("https://example.com")))
        assertFalse(GenUiMessage.enables(Action.Open("javascript:alert(1)")))
        assertFalse(GenUiMessage.enables(Action.Open("file:///secret")))
        assertFalse(GenUiMessage.enables(Action.Plugin("p")))
        assertFalse(GenUiMessage.enables(Action.Unsupported("future")))
        for (url in listOf("https:example.com", " https://example.com", "https://user:pass@example.com", "https://example.com\\evil", "https://example.com/\n")) {
            assertFalse(url, GenUiMessage.enables(Action.Open(url)))
        }
    }

    @Test fun messageBoundsAndImageRefusal() {
        fun document(elements: JsonObject) = GenUiMessage.document(buildJsonObject {
            put("genuiRender", 1); put("fallback", "Summary"); put("root", "root"); put("elements", elements)
        })
        val text = Json.parseToJsonElement("""{"type":"text","props":{"spans":[{"text":"Hello"}]}}""")
        assertFalse(document(JsonObject((0..4000).associate { "e$it" to text })).drawable)
        assertFalse(document(JsonObject(mapOf("root" to Json.parseToJsonElement("""{"type":"image","props":{"file":"https://example.com/private.png"}}""")))).drawable)
        val large = buildJsonObject { put("type", "code"); put("props", buildJsonObject { put("text", "x".repeat(4 * 1024 * 1024)) }) }
        val fallback = document(JsonObject(mapOf("root" to large)))
        assertFalse(fallback.drawable)
        assertEquals("Summary", fallback.fallback)
    }

    @Test fun happyLinksFollowTheGrammarAndNothingElseUnsafeOpens() {
        for (url in listOf(
            "happy://artifacts/a1", "happy://artifacts/a1?version=3", "happy://agents/x_y-z", "happy://workspaces/w1", "happy://projects/p1",
            "happy://surfaces/s1", "happy://users/u1", "happy://workspaces/w1/services/svc", "happy://agents/a1/files/src/main.rs#L4-L9",
            "happy://workspaces/w1/files/My%20Notes.md#L2", "happy://settings/secrets",
        )) assertTrue(url, GenUiMessage.enables(Action.Open(url)))
        for (url in listOf(
            "happy://agents/a1?version=2", "happy://agents/a1/files/../etc", "happy://agents/a1/files/", "happy://abcdefghijklmnopqrstuvwx/agents/a1",
            "happy-file://agents/a1/x.md", "happy://direct?code=1", "happy://agents/" + "a".repeat(129), "HAPPY://agents/a1", "happy://settings/nope",
        )) assertFalse(url, GenUiMessage.enables(Action.Open(url)))
    }

    @Test fun anInlineCardsResultNamesItsCall() {
        val inline = com.slopus.happy.genui.GenUiActionResult.parse(Json.parseToJsonElement(
            """{"toolCall":{"agentId":"a1","callId":"c1"},"element":"secret","kind":"cluster_secret","title":"Stripe","at":5,"messageId":"m1","outcome":{"type":"success","secret":{"id":"s1"}}}""",
        ))!!
        val card = com.slopus.happy.genui.GenUiCard.ToolCall("a1", "c1")
        assertEquals(card, inline.card)
        assertTrue(inline.names(card, "secret"))
        assertFalse(inline.names(com.slopus.happy.genui.GenUiCard.ToolCall("a1", "c2"), "secret"))
        assertEquals("/v0/agents/a1/tool-calls/c1/actions", card.actionsPath { it })
        val artifact = com.slopus.happy.genui.GenUiActionResult.parse(Json.parseToJsonElement(
            """{"artifactId":"x","version":2,"element":"secret","kind":"cluster_secret","at":9,"outcome":{"type":"failure"}}""",
        ))!!
        assertEquals(com.slopus.happy.genui.GenUiCard.Version(ArtifactSource.Catalog("x"), 2), artifact.card)
        // Joined by card: the artifact's newer result never marks the inline card's element.
        assertEquals(inline, com.slopus.happy.genui.GenUiActionResult.current(card, "secret", null, listOf(inline, artifact)))
        assertNull(com.slopus.happy.genui.GenUiActionResult.parse(Json.parseToJsonElement("""{"toolCall":{"agentId":"a1"},"element":"e","outcome":{"type":"success"}}""")))
    }

    @Test fun requestSecretsCardIsRecordedAndSaysWhenItOnlyMoves() {
        val document = Json.parseToJsonElement(File("src/debug/assets/genui/fixtures/14-cluster-secret.json").readText())
        val wire = buildJsonObject { put("type", "gen_ui"); put("document", document) }
        fun row(name: String, arguments: JsonObject) = ConversationRowBuilder()
            .rows(Message("m", "agent", 0, listOf(Block.ToolCall("call", name, "completed", Presentation.parse(wire), arguments))), "origin", null, false)
            .single() as ConversationRow.GenUi
        val moving = row("request_secret", Json.parseToJsonElement("""{"changeOwner":true}""").let { it as JsonObject })
        assertTrue(moving.recorded)
        assertTrue(moving.ownerOnly)
        assertFalse(row("request_secret", JsonObject(emptyMap())).ownerOnly)
        assertFalse(row("gen_ui", JsonObject(emptyMap())).recorded)
    }
}
