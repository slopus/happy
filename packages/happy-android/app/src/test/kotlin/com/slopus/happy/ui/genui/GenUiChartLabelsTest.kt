package com.slopus.happy.ui.genui

import android.graphics.Bitmap
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.requiredWidth
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.genui.Element
import com.slopus.happy.genui.GenUi
import com.slopus.happy.ui.setHappyContent
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The labels under a chart never touch: with no room for all, every nth is drawn. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = "w420dp-h900dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class GenUiChartLabelsTest {
    @get:Rule val rule = createComposeRule()

    private val twelve = GenUi.parse(File("src/debug/assets/genui/fixtures/twelve-bars.json").readText())

    /** Which of [n] equal labels of [width] are drawn, evenly over [across]. */
    private fun shown(n: Int, width: Float, across: Float) =
        shownLabels(List(n) { width }, List(n) { across / n * (it + 0.5f) }, across, 6f).map { it.first }

    @Test fun everyNthIsDrawnWhereAllWouldTouch() {
        assertEquals("room for all", (0..6).toList(), shown(7, 30f, 300f))
        assertEquals("just", (0..9).toList(), shown(10, 24f, 300f))
        assertEquals("not quite", listOf(0, 2, 4, 6, 8), shown(10, 25f, 300f))
        assertEquals("wider than the chart", listOf(0), shown(3, 400f, 300f))
        assertEquals(listOf(0), shown(1, 30f, 300f))
        assertEquals(emptyList<Int>(), shown(0, 0f, 300f))
    }

    @Test fun noTwoTouchAtAnyWidthNorLeaveTheChart() {
        for (n in 2..36) for (across in listOf(180f, 240f, 330f, 700f)) {
            val widths = List(n) { 10f + it * 17 % 60 }
            // As a line's: the first and last category stand by the edges.
            val shown = shownLabels(widths, List(n) { 6 + (across - 12) * it / (n - 1) }, across, 6f)
            assertEquals(0, shown.first().first)
            assertTrue("$n over $across", shown.all { (i, x) -> x >= 0 && x + widths[i] <= across })
            assertTrue("$n over $across: $shown", shown.zipWithNext().all { (a, b) -> a.second + widths[a.first] + 6 <= b.second })
        }
    }

    @Test fun twelveNamedBarsAreDrawnWithTheNamesThatFit() {
        val plot = twelve.elements.getValue("chart") as Element.Plot
        assertEquals(12, plot.x.size)
        rule.setHappyContent { Box(Modifier.requiredWidth(380.dp)) { GenUiView(twelve, framed = true) } }
        rule.waitForIdle()
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File("build/genui-shots").apply { mkdirs() }.resolve("twelve-bars.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }
}
