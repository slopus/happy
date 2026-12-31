package com.slopus.happy.ui.handbook

import android.graphics.Bitmap
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.artifacts.ArtifactSource
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.components.Screen
import com.slopus.happy.ui.components.StackHeader
import com.slopus.happy.ui.components.barInsetTop
import com.slopus.happy.ui.forms.FixtureFormSource
import com.slopus.happy.ui.forms.FormFixtures
import com.slopus.happy.ui.forms.FormTray
import com.slopus.happy.ui.forms.FormTrayState
import com.slopus.happy.ui.genui.GenUiArtifactBlock
import com.slopus.happy.ui.genui.GenUiArtifactFixture
import com.slopus.happy.ui.knowledge.KnowledgeFixtures
import com.slopus.happy.ui.knowledge.KnowledgeSource
import com.slopus.happy.ui.layout.ProvideWindowLayout
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.theme.HappyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * The Handbook's pages, and what old conversations hold of its reviews: each
 * is drawn with no Apply button. `handbook-*.png` is written where
 * HAPPY_SHOTS_DIR is set.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class HandbookShots {
    @get:Rule val rule = createComposeRule()
    private val source = KnowledgeSource(get = { KnowledgeFixtures.answer(it)!! })

    private fun shoot(name: String, dark: Boolean = false, content: @Composable () -> Unit) {
        rule.setHappyContent(dark) { ProvideWindowLayout(Modifier.fillMaxSize().background(HappyTheme.colors.surface)) { content() } }
        repeat(10) {
            Thread.sleep(50)
            rule.mainClock.advanceTimeBy(200)
        }
        rule.waitForIdle()
        rule.onNodeWithText("Approve & Apply", substring = true, useUnmergedTree = true).assertDoesNotExist()
        val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File) ?: return
        dir.mkdirs()
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "handbook-$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun list() = shoot("list-light") { HandbookHome(source, {}, {}) }
    @Test fun listDark() = shoot("list-dark", dark = true) { HandbookHome(source, {}, {}) }
    @Test fun page() = shoot("page-light") { HandbookItemPage(source, "hb-release", "Releasing & deploying", {}) }
    @Test fun behind() = shoot("page-behind-light") { HandbookItemPage(source, "hb-macs", "Computers", {}) }
    @Test fun behindDark() = shoot("page-behind-dark", dark = true) { HandbookItemPage(source, "hb-macs", "Computers", {}) }
    @Test @Config(qualifiers = "de-w411dp-h891dp-xxhdpi") fun behindGerman() = shoot("page-behind-german") { HandbookItemPage(source, "hb-macs", "Computers", {}) }

    /** A `request_handbook_review` card as the server wrote it. */
    private val review = """
        {"genuiRender":1,"fallback":"Review handbook change: Core rules.","root":"card","elements":{
          "card":{"type":"box","props":{"role":"card","gap":"blocks"},"children":["header","section","actions"]},
          "header":{"type":"box","props":{"gap":"tight"},"children":["title","subtitle"]},
          "title":{"type":"text","props":{"spans":[{"text":"Review handbook change: Core rules"}],"role":"title"}},
          "subtitle":{"type":"text","props":{"spans":[{"text":"These drafts take effect only after approval."}],"role":"subtitle"}},
          "section":{"type":"box","props":{"role":"section","gap":"heading"},"children":["name","about","preview"]},
          "name":{"type":"text","props":{"spans":[{"text":"Core rules"}],"role":"heading"}},
          "about":{"type":"text","props":{"spans":[{"text":"Always in context"}],"role":"note"}},
          "preview":{"type":"code","props":{"language":"diff","text":"@@ -1,3 +1,3 @@\n # Core rules\n \n-Don't open PRs unless asked.\n+Don't open PRs or issues unless a human asks."}},
          "actions":{"type":"box","props":{"role":"actions","direction":"row","gap":"inline","wrap":true},"children":["approve"]},
          "approve":{"type":"button","props":{"label":"Approve & Apply","variant":"primary","action":{"type":"handbook_apply","pages":[
            {"itemId":"hb_core","seq":7,"baseRevision":1,"title":"Core rules","description":"","alwaysInContext":true}]}}}}}
    """

    private val computer = AgentClient(
        object : Transport {
            override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                if (path.endsWith("/files/.genui/render.json")) return TransportResponse(200, body = review.toByteArray())
                return TransportResponse(
                    200,
                    mapOf("content-type" to "application/json"),
                    """{"version":{"artifactId":"r1","number":1,"title":"Review","entry":{"path":"index.genui.json"},"files":[{"path":".genui/render.json","mimeType":"application/json","size":10}],"createdBy":{"kind":"agent","agentId":"a1"}}}""".toByteArray(),
                )
            }

            override suspend fun close() {}
        },
        "t",
    )

    private fun oldReview(name: String, dark: Boolean) {
        val fixture = GenUiArtifactFixture(computer, ArtifactSource.Catalog("r1"), 1)
        shoot(name, dark) {
            Screen(header = { StackHeader("Review handbook change: Core rules", onBack = {}) }) {
                Box(Modifier.fillMaxWidth().padding(top = barInsetTop() + 16.dp)) { GenUiArtifactBlock(fixture) }
            }
        }
        rule.onNodeWithText("These drafts take effect only after approval.", useUnmergedTree = true).assertIsDisplayed()
    }

    @Test fun oldReviewCard() = oldReview("old-review-card-light", dark = false)
    @Test fun oldReviewCardDark() = oldReview("old-review-card-dark", dark = true)

    @Test fun oldReviewForm() {
        val form = FormFixtures.handbook(System.currentTimeMillis())
        val tray = FormTrayState(FixtureFormSource(listOf(form)))
        shoot("old-review-form-light") {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) { FormTray(listOf(form), tray) }
        }
        rule.onNodeWithText("Apply 1 handbook page?", useUnmergedTree = true).assertIsDisplayed()
    }
}
