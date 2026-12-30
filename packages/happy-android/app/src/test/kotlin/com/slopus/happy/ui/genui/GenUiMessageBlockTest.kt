package com.slopus.happy.ui.genui

import android.graphics.Bitmap
import androidx.compose.foundation.layout.Column
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertHasNoClickAction
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.genui.GenUiMessage
import com.slopus.happy.genui.GenUiPicture
import com.slopus.happy.genui.ViewerRef
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.conversation.EmbeddedGenUiCard
import com.slopus.happy.ui.conversation.PictureViewerTags
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.ByteArrayOutputStream
import java.io.File

@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class GenUiMessageBlockTest {
    @get:Rule val rule = createComposeRule()
    private val client = AgentClient(object : Transport {
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse =
            throw AssertionError("Direct Gen UI must not fetch $path")
        override suspend fun close() {}
    }, "t")

    private val pictures = GenUiPicture.list(Json.parseToJsonElement("""[{"file":"media/4"},{"file":"media/7"}]"""))
    private val coast by lazy { picture(android.graphics.Color.YELLOW) }
    private val lake by lazy { picture(android.graphics.Color.BLUE) }

    private fun picture(color: Int) = ByteArrayOutputStream().also { output ->
        Bitmap.createBitmap(180, 120, Bitmap.Config.ARGB_8888).apply { eraseColor(color) }.compress(Bitmap.CompressFormat.PNG, 100, output)
    }.toByteArray()

    private fun gallery(index: String = "1", group: String = "trip") = GenUiMessage.document(Json.parseToJsonElement("""{
        "genuiRender":1,"root":"cover","elements":{
          "cover":{"type":"image","props":{"file":"media/4","width":1600,"height":1067,"thumbhash":"","alt":"Coast",
            "viewer":{"group":"$group","index":$index}}}
        },"viewers":{"trip":[{"file":"media/4","alt":"First coast"},{"file":"media/4","caption":"Second coast"},{"file":"media/7","alt":"Lake"}]}
    }"""), pictures.keys)

    private fun showing(name: String) = rule.onNode(
        hasContentDescription(name) and hasAnyAncestor(hasTestTag(PictureViewerTags.IMAGE)), useUnmergedTree = true,
    ).assertExists()

    private fun visiblePicture(color: Int) {
        rule.waitUntil(5_000) {
            val image = rule.node(PictureViewerTags.VIEWER).captureToImage().asAndroidBitmap()
            image.getPixel(image.width / 2, image.height / 2) == color
        }
    }

    @Test fun tapOpensTheSpecifiedOccurrenceAndPagesThroughTheCallsPictures() {
        val reads = mutableListOf<String>()
        val doc = gallery()
        rule.setHappyContent {
            GenUiMessageBlock("row", doc, null, callId = "call", pictures = pictures, loadMedia = { ref ->
                reads += ref.key
                if (ref.index == 4) coast else lake
            })
        }
        rule.onNodeWithContentDescription("Coast").performTouchInput { click() }
        showing("Second coast")
        visiblePicture(android.graphics.Color.YELLOW)
        rule.node(PictureViewerTags.VIEWER).performTouchInput { swipeLeft() }
        showing("Lake")
        visiblePicture(android.graphics.Color.BLUE)
        assertEquals(setOf("call/4", "call/7"), reads.toSet())
        rule.node(PictureViewerTags.CLOSE).performClick()
        rule.node(PictureViewerTags.VIEWER).assertDoesNotExist()
    }

    @Test fun omittedViewerLeavesThePictureInertAndTheActionInChargeOfItsRow() {
        val document = GenUiMessage.document(Json.parseToJsonElement("""{"genuiRender":1,"root":"stack","elements":{
          "stack":{"type":"box","children":["plain","row"]},
          "plain":{"type":"image","props":{"file":"media/4","alt":"Plain","width":1600,"height":1067,"thumbhash":""}},
          "row":{"type":"press","props":{"action":{"type":"message","text":"next"}},"children":["button"]},
          "button":{"type":"image","props":{"file":"media/4","alt":"Continue","width":1600,"height":1067,"thumbhash":""}}
        },"viewers":{"other":[{"file":"media/4"}]}}"""), pictures.keys)
        val sent = mutableListOf<String>()
        val inline = GenUiInline(client, "origin", onMessage = { sent += it }, onOpenWeb = {})
        rule.setHappyContent { GenUiMessageBlock("row", document, inline, callId = "call", pictures = pictures, loadMedia = { coast }) }
        rule.onNodeWithContentDescription("Plain").assertHasNoClickAction().performTouchInput { click() }
        rule.node(PictureViewerTags.VIEWER).assertDoesNotExist()
        rule.onNodeWithContentDescription("Continue").performTouchInput { click() }
        assertEquals(listOf("next"), sent)
        rule.node(PictureViewerTags.VIEWER).assertDoesNotExist()
    }

    @Test fun displayOnlyChannelCardReadsViewerPagesByDigest() {
        val digests = mapOf("media/4" to "coast-digest", "media/7" to "lake-digest")
        val card = ConversationRow.EmbeddedCard("channel", gallery(), digests)
        val reads = mutableListOf<String>()
        rule.setHappyContent {
            EmbeddedGenUiCard(card, Color.White, load = { digest ->
                reads += digest
                if (digest == "coast-digest") coast else lake
            })
        }
        rule.onNodeWithContentDescription("Coast").performTouchInput { click() }
        showing("Second coast")
        rule.node(PictureViewerTags.VIEWER).performTouchInput { swipeLeft() }
        showing("Lake")
        assertEquals(digests.values.toSet(), reads.toSet())
    }

    @Test fun badOrUnavailableTargetsDoNotOpenAnotherPicture() {
        val docs = listOf(gallery("-0.1"), gallery("3"), gallery(group = "gone"))
        rule.setHappyContent {
            Column {
                docs.forEachIndexed { i, doc ->
                    GenUiMessageBlock("row$i", doc, null, callId = "call", pictures = pictures, loadMedia = { coast })
                }
            }
        }
        rule.onAllNodes(hasContentDescription("Coast")).apply {
            assertEquals(3, fetchSemanticsNodes().size)
            repeat(3) { get(it).assertHasNoClickAction().performTouchInput { click() } }
        }
        rule.node(PictureViewerTags.VIEWER).assertDoesNotExist()
        assertNull(gallery().viewerPages(ViewerRef("trip", 1)) { it.file.takeUnless { file -> file == "media/4" } })
        assertEquals(listOf("media/7") to 0, gallery().viewerPages(ViewerRef("trip", 2)) { it.file.takeIf { file -> file == "media/7" } })
    }

    @Test fun canonicalBlockHasNativeHeightAndSendsOnlyToItsConversation() {
        val document = GenUiMessage.document(Json.parseToJsonElement(File("src/debug/assets/genui/fixtures/01-stats.json").readText()))
        val sent = ArrayList<String>()
        val inline = GenUiInline(client, "origin", onMessage = { sent += "origin:$it" }, onOpenWeb = {})
        rule.setHappyContent {
            Column {
                GenUiMessageBlock("call", document, inline)
                GenUiView(document, Modifier.testTag("baseline"), GenUiHost(cached = { null }, load = { null }))
            }
        }
        val height = rule.node("genui.message").fetchSemanticsNode().size.height
        assertTrue(height > 200)
        assertEquals(rule.node("baseline").fetchSemanticsNode().size.height, height)
        // There are two copies of the document, so target the direct block's subtree.
        rule.node("genui.message").assertExists()
        val host = inline.messageState("call")
        host.choose("choice", "picked")
        assertSame(host, inline.messageState("call"))
        val other = GenUiInline(client, "other", onMessage = { fail("wrong conversation") }, onOpenWeb = {})
        assertNotSame(host, other.messageState("call"))
    }

    @Test fun buttonsSendThroughOriginAndPrivilegedActionsStayDisabled() {
        val document = GenUiMessage.document(Json.parseToJsonElement("""{"genuiRender":1,"fallback":"Controls","root":"root","elements":{
          "root":{"type":"box","props":{"gap":"items"},"children":["send","plugin","unsafe"]},
          "send":{"type":"button","props":{"label":"Continue","action":{"type":"message","text":"next"}}},
          "plugin":{"type":"button","props":{"label":"Install","action":{"type":"plugin","plugin":{"id":"p"}}}},
          "unsafe":{"type":"button","props":{"label":"Unsafe","action":{"type":"open","url":"https://user:pass@example.com"}}}
        }}"""))
        val sent = ArrayList<String>()
        val inline = GenUiInline(client, "origin", onMessage = { sent += it }, onOpenWeb = { fail("unsafe URL opened") })
        rule.setHappyContent { GenUiMessageBlock("call", document, inline) }
        rule.onNodeWithText("Continue").assertIsEnabled().performClick()
        assertEquals(listOf("next"), sent)
        rule.onNodeWithText("Install").assertIsNotEnabled()
        rule.onNodeWithText("Unsafe").assertIsNotEnabled()
    }
}
