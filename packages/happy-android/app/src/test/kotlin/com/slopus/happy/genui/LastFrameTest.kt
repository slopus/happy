package com.slopus.happy.genui

import android.graphics.Bitmap
import androidx.compose.ui.unit.IntSize
import androidx.test.ext.junit.runners.AndroidJUnit4
import java.io.File
import kotlin.math.abs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.GraphicsMode

/** The last frame of an animated WebP, found without playing it. */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class LastFrameTest {
    /** Counts from one to four, each number over a square of its colour, the square further right each time. */
    private val count = File("src/debug/assets/widgets/checks/count.webp").readBytes()

    private fun Bitmap.near(x: Int, y: Int, rgb: Int) = listOf(16, 8, 0).all { abs((getPixel(x, y) shr it and 0xff) - (rgb shr it and 0xff)) < 12 }

    @Test fun theFramesAreTakenApart() {
        val frames = LastFrame.webp(count)!!
        assertEquals(200 to 200, frames.width to frames.height)
        assertEquals(4, frames.all.size)
        assertNull("a still has none", LastFrame.webp(File("src/debug/assets/widgets/checks/still.webp").readBytes()))
        for (cut in listOf(0, 12, 29, 40)) assertNull("cut at $cut", LastFrame.webp(count.copyOf(cut)))
    }

    @Test fun onlyTheLastIsDrawnNoLargerThanItsBox() {
        val whole = LastFrame.of(count, IntSize(500, 500))!!
        assertEquals(200, whole.width)
        assertTrue("the fourth's square", whole.near(155, 165, 0x993366))
        assertTrue("the first's is gone", whole.near(35, 165, 0x222831))
        val small = LastFrame.of(count, IntSize(100, 50))!!
        assertEquals(100 to 100, small.width to small.height)
        assertNull(LastFrame.of("nonsense".toByteArray(), IntSize(9, 9)))
    }
}
