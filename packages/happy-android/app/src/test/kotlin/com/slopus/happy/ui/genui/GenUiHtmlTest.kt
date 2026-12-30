package com.slopus.happy.ui.genui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.requiredWidth
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.genui.Animate
import com.slopus.happy.genui.Element
import com.slopus.happy.genui.GenUi
import com.slopus.happy.genui.MaxHeight
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** A web page's box in a card (RENDER.md M3a), and an image's `animate` as it is read. */
@RunWith(AndroidJUnit4::class)
class GenUiHtmlTest {
    @get:Rule val rule = createComposeRule()

    private fun card(height: String?, flush: Boolean) = GenUi.parse(
        """{"genuiRender":1,"root":"c","elements":{"c":{"type":"box","props":{"role":"card","flush":$flush},"children":["h"]},
        "h":{"type":"html","props":{"file":"media/0","title":"A page"${height?.let { ",\"height\":\"$it\"" } ?: ""}}}}}""",
    )

    @Test fun aPageIsExactlyItsStepTallAndAsWideAsItsCard() {
        var shown by mutableStateOf(card("short", false) to true)
        rule.setHappyContent {
            val (document, runs) = shown
            key(shown) {
                Box(Modifier.requiredWidth(300.dp)) {
                    GenUiView(
                        document, inset = 0.dp, framed = true,
                        host = GenUiHost(cached = { null }, load = { null }, page = if (runs) { _, _ -> Box(Modifier.fillMaxSize().testTag("page")) } else null),
                    )
                }
            }
        }
        for ((step, tall) in listOf("short" to 120, "medium" to 200, "tall" to 360, null to 200)) for (flush in listOf(true, false)) {
            rule.runOnIdle { shown = card(step, flush) to true }
            rule.waitForIdle()
            val page = rule.onNodeWithTag("page", useUnmergedTree = true).bounds
            val padding = if (flush) 0f else GenUiSpec.cardPadding.value * 2
            assertEquals("$step, $flush", tall.toFloat(), page.height.value, 0.5f)
            assertEquals("$step, $flush", 300f - padding, page.width.value, 0.5f)
            assertEquals("the card, $step, $flush", tall + padding, rule.onNodeWithTag(GenUiTags.VIEW, useUnmergedTree = true).bounds.height.value, 0.5f)
        }
        rule.runOnIdle { shown = card("tall", true) to false }
        rule.waitForIdle()
        assertEquals("its title where no page runs", 1, rule.onAllNodesWithText("A page", useUnmergedTree = true).fetchSemanticsNodes().size)
        assertEquals("in the same box", 360f, rule.onNodeWithTag(GenUiTags.VIEW, useUnmergedTree = true).bounds.height.value, 0.5f)
    }

    @Test fun animateAndAPageAreReadAndTheUnknownLeftOut() {
        fun image(more: String) = GenUi.parse("""{"genuiRender":1,"root":"i","elements":{"i":{"type":"image","props":{"alt":"","file":"media/0","width":1,"height":1,"thumbhash":"h","shape":"square"$more}}}}""").elements["i"] as Element.Image
        val modes = mapOf("always" to Animate.Always, "once" to Animate.Once, "hover" to Animate.Hover, "once-hover" to Animate.OnceHover, "sometimes" to null)
        for ((name, mode) in modes) assertEquals(name, mode, image(",\"animate\":\"$name\"").animate)
        assertEquals(null, image("").animate)
        assertEquals(Element.Html("media/0", "A page", MaxHeight.Tall), card("tall", true).elements["h"])
        assertEquals("no title, no page", null, GenUi.parse("""{"genuiRender":1,"root":"h","elements":{"h":{"type":"html","props":{"file":"media/0"}}}}""").elements["h"])
    }

    @Test fun aPictureIsDecodedToFillItsBoxAndNeverLarger() {
        assertEquals(IntSize(80, 50), AnimatedPictures.target(IntSize(400, 250), IntSize(50, 50)))
        assertEquals(IntSize(400, 250), AnimatedPictures.target(IntSize(400, 250), IntSize(900, 900)))
    }
}
