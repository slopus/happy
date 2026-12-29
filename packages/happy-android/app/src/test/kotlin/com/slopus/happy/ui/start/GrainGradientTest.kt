package com.slopus.happy.ui.start

import android.graphics.RuntimeShader
import androidx.compose.foundation.layout.size
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.math.abs

/** The AGSL port compiles, draws, and stays in its palette: blue and violet, never green or orange. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class GrainGradientTest {
    @get:Rule
    val rule = createComposeRule()

    @Test
    fun theShaderCompiles() {
        RuntimeShader(GRAIN_GRADIENT_AGSL)
    }

    /** The grain field and the frames that read it; GrainFieldDeviceTest checks on a GPU that they draw the same picture. */
    @Test
    fun theFieldShadersCompile() {
        RuntimeShader(GRAIN_FIELD_AGSL)
        RuntimeShader(GRAIN_CORNERS_AGSL)
    }

    @Test
    fun drawsInTheDarkPalette() = assertDrawsIn(StartSpec.darkPalette)

    @Test
    fun drawsInTheLightPalette() = assertDrawsIn(StartSpec.lightPalette)

    private fun assertDrawsIn(palette: GrainPalette) {
        // Made off the main thread, as the app warms them before Start: ready for the first frame.
        runBlocking {
            GrainCache.programs()
            GrainCache.field(IntSize(600, 1200))
            GrainCache.whole()
        }
        rule.setHappyContent { GrainGradient(palette, Modifier.size(200.dp, 400.dp)) }
        val pixels = rule.node(GrainGradientTags.SHADER).captureToImage().toPixelMap()
        var lit = 0
        for (x in 0 until pixels.width step 7) {
            for (y in 0 until pixels.height step 7) {
                val c = pixels[x, y]
                // Blue leads everywhere: nothing green, yellow or orange.
                assertTrue("pixel $x,$y is $c", c.blue + 0.02f >= c.green && c.blue + 0.02f >= c.red)
                if (maxOf(abs(c.red - palette.back.red), abs(c.green - palette.back.green), abs(c.blue - palette.back.blue)) > 0.1f) lit++
            }
        }
        assertTrue("the corners show colour", lit > 0)
    }

    /** At 120 a second capped to 30, every fourth frame shows something new, and the time it shows is all the time moved. */
    @Test
    fun aCapOf30ShowsEveryFourthFrameOf120() {
        val clock = GrainClock(30)
        val frame = 1_000_000_000L / 120
        val shown = (0..12).mapNotNull { clock.frame(it * frame) }
        assertEquals(listOf(4 * frame, 8 * frame, 12 * frame), shown)
    }

    /** Half Paper's speed is in what is drawn alone: the clock, and so its cap, keeps real time. */
    @Test
    fun theSkyMovesAtHalfSpeed() {
        assertEquals(0f, grainTime(0), 0f)
        assertEquals(5f, grainTime(10_000_000_000), 0.001f)
    }

    @Test
    fun withoutACapEveryFrameShows() {
        val clock = GrainClock(null)
        assertEquals(null, clock.frame(0))
        assertEquals(8L, clock.frame(8))
        assertEquals(16L, clock.frame(16))
    }

    /** Held (a finger scrolling over it), time stands still and goes on from where it stopped. */
    @Test
    fun heldItGoesOnFromWhereItStopped() {
        val clock = GrainClock(null)
        clock.frame(0)
        clock.frame(10)
        clock.hold()
        assertEquals(null, clock.frame(1_000))
        assertEquals(20L, clock.frame(1_010))
    }
}
