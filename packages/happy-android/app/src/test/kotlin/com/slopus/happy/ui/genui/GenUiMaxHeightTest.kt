package com.slopus.happy.ui.genui

import android.graphics.Bitmap
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.requiredWidth
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import coil3.ImageLoader
import com.slopus.happy.genui.GenUi
import com.slopus.happy.genui.RenderDocument
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.components.LocalImageLoader
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * `maxHeight` is a ceiling on a chart, a picture or a gallery: it only takes
 * height off, a capped chart expands in place and folds back, and the card
 * is laid out by its width alone, wherever it is shown.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = "w900dp-h4000dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class GenUiMaxHeightTest {
    @get:Rule val rule = createComposeRule()

    private val fixture = File("src/debug/assets/genui/fixtures/max-height.json").readText()

    private class Case(val document: RenderDocument, val width: Dp, val inset: Dp = 0.dp, val framed: Boolean = false)

    private var case by mutableStateOf<Case?>(null)
    private val expanded = mutableStateMapOf<String, Boolean>()

    private fun host() = GenUiHost(cached = { null }, load = { file -> File("src/debug/assets/genui/$file").readBytes() }, key = { "max-height/$it" })

    private fun content() {
        val pictures = ImageLoader.Builder(ApplicationProvider.getApplicationContext()).build()
        rule.setHappyContent {
            CompositionLocalProvider(LocalImageLoader provides pictures) {
                case?.let { c ->
                    key(c) {
                        Box(Modifier.requiredWidth(c.width)) {
                            GenUiView(c.document, host = remember { host() }, state = remember { GenUiState(expanded) }, inset = c.inset, framed = c.framed)
                        }
                    }
                }
            }
        }
    }

    private fun show(next: Case) {
        rule.runOnIdle { case = next }
        rule.waitForIdle()
    }

    private fun height(): Dp = rule.onNodeWithTag(GenUiTags.VIEW, useUnmergedTree = true).bounds.height

    private fun controls() = rule.onAllNodesWithTag(GenUiTags.EXPAND, useUnmergedTree = true).fetchSemanticsNodes().count { it.layoutInfo.isPlaced }

    private fun line(step: String) = GenUi.parse(
        """{"genuiRender":1,"root":"p","elements":{"p":{"type":"plot","props":{"kind":"line","legend":[],"summary":"A chart","x":["a","b","c"],
        "series":[{"color":1,"name":"A","labels":["1","3","2"],"values":[1,3,2]}],
        "y":{"min":0,"max":4,"ticks":[{"label":"0","value":0},{"label":"4","value":4}]}${if (step.isEmpty()) "" else ""","maxHeight":"$step""""}}}}}""",
    )

    @Test fun `a chart is no taller than its step and expands only where that shows more`() {
        content()
        // 16:9 of 390 is 219: short and medium cap it, but medium takes 19 off, too little for a control.
        for ((step, tall, controls) in listOf(Triple("", 219, 0), Triple("short", 120, 1), Triple("medium", 200, 0), Triple("tall", 219, 0))) {
            show(Case(line(step), 390.dp))
            assertEquals("$step at 390", tall.toFloat(), height().value, 0.7f)
            assertEquals("$step at 390, controls", controls, controls())
        }
        // Wider, 338 tall: medium is worth expanding too.
        for ((step, tall, controls) in listOf(Triple("short", 120, 1), Triple("medium", 200, 1), Triple("tall", 338, 0))) {
            show(Case(line(step), 600.dp))
            assertEquals("$step at 600", tall.toFloat(), height().value, 0.7f)
            assertEquals("$step at 600, controls", controls, controls())
        }
    }

    @Test fun `the control expands a chart in place and folds it back`() {
        content()
        show(Case(line("short"), 390.dp))
        rule.onNodeWithTag(GenUiTags.EXPAND, useUnmergedTree = true).performClick()
        rule.waitForIdle()
        assertEquals(219.4f, height().value, 0.7f)
        assertEquals("the control stays to fold it", 1, controls())
        rule.onNodeWithTag(GenUiTags.EXPAND, useUnmergedTree = true).performClick()
        rule.waitForIdle()
        assertDp("folded", 120, height())
    }

    /**
     * Every visible node of the view: what it says and its box, from the first
     * one's corner. A picture's own layers, unnamed in its very box, come and go
     * as it loads and are left out.
     */
    private fun boxes(): List<String> {
        val out = ArrayList<Pair<String, String>>()
        var corner: Offset? = null
        val view = rule.onNodeWithTag(GenUiTags.VIEW, useUnmergedTree = true).fetchSemanticsNode()
        fun walk(node: SemanticsNode) {
            if (node !== view && node.layoutInfo.isPlaced) {
                val at = node.positionInRoot - (corner ?: node.positionInRoot.also { corner = it })
                val name = node.config.getOrNull(SemanticsProperties.Text)?.joinToString { it.text } ?: node.config.getOrNull(SemanticsProperties.ContentDescription)?.joinToString() ?: ""
                out += name to "${at.x},${at.y} ${node.size.width}x${node.size.height}"
            }
            node.children.forEach(::walk)
        }
        walk(view)
        val named = out.filter { it.first.isNotEmpty() }.mapTo(HashSet()) { it.second }
        return out.filter { it.first.isNotEmpty() || it.second !in named }.map { (name, box) -> "$name $box" }
    }

    @Test fun `a card is laid out the same in a widget and in the chat at one width`() {
        content()
        val document = GenUi.parse(fixture)
        for (width in listOf(280, 326, 358, 600)) {
            // The chat's card is given its own width; a widget's sits inside an inset.
            show(Case(document, width.dp, framed = true))
            val chat = boxes() to height()
            show(Case(document, width.dp + 32.dp, inset = 16.dp, framed = true))
            assertEquals("at $width", chat.first, boxes())
            assertEquals("height at $width", chat.second, height())
            assertEquals("the fixture draws at $width", true, chat.first.size > 20)
        }
    }

    @Test fun picture() {
        content()
        for ((name, width) in listOf("phone" to 390, "wide" to 700)) {
            show(Case(GenUi.parse(fixture), width.dp, framed = true))
            repeat(20) { Thread.sleep(50); rule.waitForIdle() }
            val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
            File("build/genui-shots").apply { mkdirs() }.resolve("max-height-$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
    }
}
