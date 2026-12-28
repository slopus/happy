package com.slopus.happy.ui.genui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.requiredWidth
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.unit.dp
import com.slopus.happy.genui.Axis
import com.slopus.happy.genui.Element
import com.slopus.happy.genui.PlotColor
import com.slopus.happy.genui.PlotKind
import com.slopus.happy.genui.PlotSeries
import com.slopus.happy.genui.Tick
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.theme.HappyTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** A chart's labels are the agent's, at any length: one with no room is cut short, and the chart still draws. */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class GenUiPlotLabelTest {
    @get:Rule val rule = createComposeRule()

    private fun plot(kind: PlotKind, x: List<String>, tick: String = "100") = Element.Plot(
        kind = kind, x = x, y = Axis(0.0, 100.0, listOf(Tick(0.0, "0"), Tick(100.0, tick))),
        series = listOf(PlotSeries("S", x.map { 50.0 }, emptyList(), PlotColor(0))), stacked = false,
        slices = emptyList(), legend = emptyList(), center = null, summary = "Chart",
    )

    private var shown by mutableStateOf(plot(PlotKind.Bar, listOf("Q1")) to 379)

    private fun draw(plot: Element.Plot, width: Int): Pair<Int, Int> {
        rule.runOnIdle { shown = plot to width }
        val image = rule.onNodeWithContentDescription("Chart").captureToImage()
        return image.width to image.height
    }

    @Test fun `a label wider than the chart is cut short, whatever the chart, its width and its axis`() {
        rule.setContent { HappyTheme { Box(Modifier.requiredWidth(shown.second.dp)) { PlotView(shown.first, Modifier) } } }
        val long = "Northern Europe and North America including overseas territories and dependencies"
        for (width in listOf(379, 160, 24, 4)) {
            val expected = draw(plot(PlotKind.Bar, listOf("Q1")), width)
            for (kind in listOf(PlotKind.Bar, PlotKind.Line, PlotKind.Area)) {
                assertEquals("$kind $width", expected, draw(plot(kind, listOf(long)), width))
                assertEquals("$kind $width", expected, draw(plot(kind, listOf(long, "Q2", long), tick = long), width))
                assertEquals("$kind $width", expected, draw(plot(kind, listOf("Q1", "Q2"), tick = long), width))
            }
        }
    }
}
