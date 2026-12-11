package com.slopus.happy.ui.genui

import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.conversation.Block
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.ConversationRowBuilder
import com.slopus.happy.conversation.MediaRef
import com.slopus.happy.conversation.Message
import com.slopus.happy.conversation.Presentation
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import android.graphics.Bitmap
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onRoot
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.unit.dp
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.util.Collections

/**
 * Inline Gen UI cards over a fake Happy Cloud server (cluster API.md "Inline
 * cards"): `request_secret`'s card saves through its tool call where health
 * says `inlineSecretActions`, and stays disabled anywhere else; a card's
 * pictures are its call's media; Happy links open in the app.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class GenUiInlineCardTest {
    @get:Rule val rule = createComposeRule()

    private val sent: MutableList<Pair<String, JsonObject?>> = Collections.synchronizedList(ArrayList())
    private var capabilities = """{"inlineSecretActions":true,"artifactActionResults":true}"""
    private val render = File("src/debug/assets/genui/fixtures/14-cluster-secret.json").readText()

    private fun json(status: Int, text: String) = TransportResponse(status, mapOf("content-type" to "application/json"), text.toByteArray())

    private fun server() = AgentClient(
        object : Transport {
            override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                sent += path to body?.let { Json.parseToJsonElement(String(it)).jsonObject }
                return when {
                    path == "/v0/health" -> json(200, """{"status":"ok","capabilities":$capabilities}""")
                    path == "/v0/permissions" -> json(200, """{"granted":["secrets.own","secrets.manage"]}""")
                    path.endsWith("/actions") -> json(
                        201,
                        """{"secretId":"c0123456789abcdefghijklm","granted":true,"messageId":"m1","action":{"toolCall":{"agentId":"a1","callId":"call1"},""" +
                            """"element":"add-stripe","kind":"cluster_secret","title":"Stripe API","at":1,"messageId":"m1","outcome":{"type":"success","secret":{"id":"c0123456789abcdefghijklm"}}}}""",
                    )
                    else -> json(404, """{"error":"not found"}""")
                }
            }

            override suspend fun close() {}
        },
        "t",
        true,
    )

    /** The row the chat draws for a call of [tool] that showed [presentation]. */
    private fun row(tool: String, presentation: JsonObject, arguments: JsonObject = JsonObject(emptyMap())): ConversationRow.GenUi {
        val call = Block.ToolCall("call1", tool, "completed", Presentation.parse(presentation), arguments)
        return ConversationRowBuilder().rows(Message("m", "agent", 0, listOf(call)), "a1", null, false).single() as ConversationRow.GenUi
    }

    private fun secretCard(tool: String) = row(tool, buildJsonObject { put("type", "gen_ui"); put("document", Json.parseToJsonElement(render)) })

    private fun show(row: ConversationRow.GenUi, inline: GenUiInline) {
        rule.setHappyContent {
            GenUiMessageBlock(row.key, row.document, inline, callId = row.tool.id, pictures = row.pictures, recorded = row.recorded, ownerOnly = row.ownerOnly)
        }
        rule.waitForIdle()
    }

    @Test fun requestSecretsCardSavesThroughItsCall() {
        val card = secretCard("request_secret")
        assertTrue(card.recorded)
        val inline = GenUiInline(server(), "a1", onMessage = {}, onOpenWeb = {})
        show(card, inline)
        rule.waitUntil(5_000) { inline.secrets.inlineServed }
        rule.onNodeWithText("Add Stripe key").assertIsEnabled().performClick()
        rule.waitUntil(5_000) { rule.onAllNodesWithTag(GenUiClusterTags.SHEET).fetchSemanticsNodes().isNotEmpty() }
        rule.waitUntil(5_000) { rule.onAllNodesWithText("Loading…").fetchSemanticsNodes().isEmpty() }
        rule.node(GenUiSecretTags.VALUE).performTextInput("sk_live_0123456789abcdef")
        rule.node(GenUiSecretTags.SAVE).performClick()
        rule.waitUntil(5_000) { rule.onAllNodesWithText("Saved Stripe API").fetchSemanticsNodes().isNotEmpty() }
        val (path, body) = sent.single { it.first.endsWith("/actions") }
        assertEquals("/v0/agents/a1/tool-calls/call1/actions", path)
        body!!
        assertEquals("add-stripe", body.getValue("element").jsonPrimitive.content)
        assertEquals("true", body.getValue("grant").toString())
        assertTrue("the pending message's ID goes with it", Regex("[a-z][a-z0-9]{23}").matches(body.getValue("messageId").jsonPrimitive.content))
        assertEquals("sk_live_0123456789abcdef", body.getValue("secret").jsonObject.getValue("material").jsonObject.getValue("Authorization").jsonPrimitive.content)
        assertFalse("never through an artifact", sent.any { it.first.startsWith("/v0/artifacts") })
    }

    @Test fun aServerWithoutInlineSecretActionsKeepsItDisabled() {
        capabilities = """{"artifactSecretActions":true}"""
        val inline = GenUiInline(server(), "a1", onMessage = {}, onOpenWeb = {})
        show(secretCard("request_secret"), inline)
        rule.waitUntil(5_000) { sent.any { it.first == "/v0/health" } }
        rule.waitForIdle()
        rule.onNodeWithText("Add Stripe key").assertIsNotEnabled()
    }

    @Test fun aGenUiToolsCardHasNoSecretAction() {
        val card = secretCard("gen_ui")
        assertFalse(card.recorded)
        show(card, GenUiInline(server(), "a1", onMessage = {}, onOpenWeb = {}))
        rule.onNodeWithText("Add Stripe key").assertIsNotEnabled()
    }

    @Test fun picturesAreTheCallsMedia() {
        val document = Json.parseToJsonElement(
            """{"genuiRender":1,"root":"root","elements":{"root":{"type":"box","props":{"gap":"items"},"children":["pic","words"]},""" +
                """"pic":{"type":"image","props":{"file":"media/0","width":640,"height":480,"thumbhash":"","alt":"Chart"}},""" +
                """"words":{"type":"text","props":{"spans":[{"text":"Pictured"}]}}}}""",
        )
        val images = Json.parseToJsonElement("""[{"file":"media/0","digest":"d","mimeType":"image/png","size":10,"width":640,"height":480,"thumbhash":"3OcRJYB4d3h/iIeHeEh3eIhw+j3A"}]""")
        val card = row("gen_ui", buildJsonObject { put("type", "gen_ui"); put("document", document); put("images", images) })
        assertTrue(card.document.drawable)
        assertEquals(setOf("media/0"), card.pictures.keys)
        val read = Collections.synchronizedList(ArrayList<MediaRef>())
        rule.setHappyContent {
            GenUiMessageBlock(card.key, card.document, GenUiInline(server(), "a1", onMessage = {}, onOpenWeb = {}), callId = "call1", pictures = card.pictures) { ref ->
                read += ref
                ByteArray(0)
            }
        }
        rule.waitUntil(5_000) { read.isNotEmpty() }
        assertEquals("call1", read.single().toolCallId)
        assertEquals(0, read.single().index)
        // A picture the call didn't show is never fetched: the card keeps its fallback.
        val unknown = row("gen_ui", buildJsonObject { put("type", "gen_ui"); put("document", document) })
        assertFalse(unknown.document.drawable)
    }

    @Test fun happyLinksOpenInTheApp() {
        val document = Json.parseToJsonElement(
            """{"genuiRender":1,"root":"root","elements":{"root":{"type":"box","props":{"gap":"items"},"children":["artifact","file","foreign"]},""" +
                """"artifact":{"type":"button","props":{"label":"Report","action":{"type":"open","url":"happy://artifacts/a1?version=2"}}},""" +
                """"file":{"type":"button","props":{"label":"Source","action":{"type":"open","url":"happy://agents/a1/files/src/main.rs#L4-L9"}}},""" +
                """"foreign":{"type":"button","props":{"label":"Elsewhere","action":{"type":"open","url":"happy://abcdefghijklmnopqrstuvwx/agents/a1"}}}}}""",
        )
        val card = row("gen_ui", buildJsonObject { put("type", "gen_ui"); put("document", document) })
        val opened = ArrayList<String>()
        val inline = GenUiInline(server(), "a1", onMessage = {}, onOpenWeb = { error("not the browser") }, onOpenLink = { opened += it; true }, opensLink = { true })
        show(card, inline)
        rule.onNodeWithText("Report").assertIsEnabled().performClick()
        rule.onNodeWithText("Source").assertIsEnabled().performClick()
        rule.onNodeWithText("Elsewhere").assertIsNotEnabled()
        assertEquals(listOf("happy://artifacts/a1?version=2", "happy://agents/a1/files/src/main.rs#L4-L9"), opened)
    }

    /** What a node draws, for review, written only when HAPPY_SHOTS_DIR is set. */
    private fun shot(name: String, node: androidx.compose.ui.test.SemanticsNodeInteraction) {
        val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File) ?: return
        dir.mkdirs()
        // Pictures decode off the main thread: give them real time too.
        repeat(20) {
            Thread.sleep(100)
            rule.mainClock.advanceTimeBy(250)
            rule.waitForIdle()
        }
        val bitmap = node.captureToImage().asAndroidBitmap()
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    /** A picture drawn for the shot: a sky over hills, at the size the card states. */
    private fun landscape(): ByteArray {
        val bitmap = Bitmap.createBitmap(640, 400, Bitmap.Config.ARGB_8888)
        val canvas = android.graphics.Canvas(bitmap)
        val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG)
        paint.shader = android.graphics.LinearGradient(0f, 0f, 0f, 400f, 0xFF7EC8F2.toInt(), 0xFFFDE7C4.toInt(), android.graphics.Shader.TileMode.CLAMP)
        canvas.drawRect(0f, 0f, 640f, 400f, paint)
        paint.shader = null
        paint.color = 0xFFFFD25A.toInt()
        canvas.drawCircle(480f, 110f, 46f, paint)
        paint.color = 0xFF4F9D69.toInt()
        canvas.drawOval(-120f, 260f, 420f, 560f, paint)
        paint.color = 0xFF2F7A4E.toInt()
        canvas.drawOval(220f, 290f, 800f, 600f, paint)
        val out = java.io.ByteArrayOutputStream()
        bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
        return out.toByteArray()
    }

    @Test fun shots() {
        assumeTrue(System.getenv("HAPPY_SHOTS_DIR") != null)
        val secret = secretCard("request_secret")
        val pictureDocument = Json.parseToJsonElement(
            """{"genuiRender":1,"root":"card","elements":{"card":{"type":"box","props":{"role":"card","gap":"blocks"},"children":["title","pic","note"]},""" +
                """"title":{"type":"text","props":{"role":"title","spans":[{"text":"Site mock-up"}]}},""" +
                """"pic":{"type":"image","props":{"file":"media/0","width":640,"height":400,"thumbhash":"3OcRJYB4d3h/iIeHeEh3eIhw+j3A","alt":"Hills under a morning sky"}},""" +
                """"note":{"type":"text","props":{"spans":[{"text":"The hero picture the agent made, served from the tool call."}]}}}}""",
        )
        val images = Json.parseToJsonElement("""[{"file":"media/0","digest":"d","mimeType":"image/png","size":10,"width":640,"height":400}]""")
        val picture = row("gen_ui", buildJsonObject { put("type", "gen_ui"); put("document", pictureDocument); put("images", images) })
        val linkDocument = Json.parseToJsonElement(
            """{"genuiRender":1,"root":"card","elements":{"card":{"type":"box","props":{"role":"card","gap":"blocks"},"children":["title","words","open","file"]},""" +
                """"title":{"type":"text","props":{"role":"title","spans":[{"text":"Release notes are ready"}]}},""" +
                """"words":{"type":"text","props":{"spans":[{"text":"See "},{"text":"the report","link":"happy://artifacts/a1?version=2"},{"text":" or the change in main.rs."}]}},""" +
                """"open":{"type":"button","props":{"label":"Open report","variant":"primary","action":{"type":"open","url":"happy://artifacts/a1?version=2"}}},""" +
                """"file":{"type":"button","props":{"label":"Open main.rs, lines 4–9","action":{"type":"open","url":"happy://agents/a1/files/src/main.rs#L4-L9"}}}}}""",
        )
        val links = row("gen_ui", buildJsonObject { put("type", "gen_ui"); put("document", linkDocument) })
        val opened = ArrayList<String>()
        val inline = GenUiInline(server(), "a1", onMessage = {}, onOpenWeb = {}, onOpenLink = { opened += it; true }, opensLink = { true })
        val bytes = landscape()
        val cards = listOf(secret, picture, links)
        var shown by androidx.compose.runtime.mutableIntStateOf(0)
        // A plain loader: the app's shared one (its disk cache and crossfade) never lands a picture under Robolectric.
        val loader = coil3.ImageLoader.Builder(androidx.test.core.app.ApplicationProvider.getApplicationContext()).build()
        rule.setHappyContent {
            androidx.compose.runtime.CompositionLocalProvider(com.slopus.happy.ui.components.LocalImageLoader provides loader) {
            val card = cards[shown]
            androidx.compose.runtime.key(card.key + card.tool.name + shown) {
                GenUiMessageBlock(
                    card.key, card.document, inline, androidx.compose.ui.Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
                    callId = card.tool.id, pictures = card.pictures, recorded = card.recorded, loadMedia = { bytes },
                )
            }
            }
        }
        rule.waitUntil(5_000) { inline.secrets.inlineServed }
        for ((i, name) in listOf("android-inline-secret-card", "android-inline-picture-card", "android-inline-happy-links").withIndex()) {
            rule.runOnIdle { shown = i }
            rule.waitForIdle()
            shot(name, rule.onRoot())
        }
        rule.onNodeWithText("Open report").performClick()
        assertEquals(listOf("happy://artifacts/a1?version=2"), opened)
        rule.runOnIdle { shown = 0 }
        rule.onNodeWithText("Add Stripe key").assertIsEnabled().performClick()
        rule.waitUntil(5_000) { rule.onAllNodesWithTag(GenUiClusterTags.SHEET).fetchSemanticsNodes().isNotEmpty() }
        rule.waitUntil(5_000) { rule.onAllNodesWithText("Loading…").fetchSemanticsNodes().isEmpty() }
        shot("android-inline-secret-form", rule.onAllNodesWithTag(GenUiClusterTags.SHEET).onFirst())
    }
}
