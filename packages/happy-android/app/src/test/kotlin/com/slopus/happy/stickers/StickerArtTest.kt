package com.slopus.happy.stickers

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.ui.stickers.StickerFixtures
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.GraphicsMode

/** The outline and shadow follow a sticker's alpha, never its box (docs/stickers.md §6). */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class StickerArtTest {
    private val density = 3f
    private val margin = StickerArt.margin(density)

    @Test fun theOutlineFollowsTheShape() {
        // A disc of 100 across in a box of 200: far from the box's edges.
        val still = Bitmap.createBitmap(200, 200, Bitmap.Config.ARGB_8888)
        Canvas(still).drawCircle(100f, 100f, 50f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.RED })
        val around = StickerArt.draw(still, density)
        assertEquals(200 + 2 * margin, around.width)
        fun at(x: Int, y: Int) = around.getPixel(x + margin, y + margin)
        // 1.5 dp is 4.5 px here: 2 past the disc's edge is white at 85%.
        for ((x, y) in listOf(152 to 100, 48 to 100, 100 to 48, 100 to 152)) {
            val pixel = at(x, y)
            assertTrue("$x,$y is ${Integer.toHexString(pixel)}", Color.alpha(pixel) >= 210 && Color.red(pixel) >= 240)
        }
        // Past the outline, under it, only the shadow: dark and faint.
        val shadow = at(100, 157)
        assertTrue("shadow ${Integer.toHexString(shadow)}", Color.alpha(shadow) in 3..60 && Color.red(shadow) < 40)
        // The box's own edge and corner have nothing.
        assertEquals(0, Color.alpha(at(0, 0)))
        assertEquals(0, Color.alpha(at(199, 100)))
    }

    @Test fun aStickersFirstFrameIsOutlined() = runBlocking {
        val art = StickerFixtures.art(ApplicationProvider.getApplicationContext())
        val image = StickerFixtures.robot.image
        assertNotNull(art.decode(image.digest, art.images.read(image.digest, image.url), 540, 540))
        val around = art.outlined(image.digest, 540, 540, density)!!
        var white = 0
        for (y in 0 until around.height step 4) for (x in 0 until around.width step 4) if (Color.alpha(around.getPixel(x, y)) > 200) white++
        assertTrue("$white", white > 1000)
    }
}
