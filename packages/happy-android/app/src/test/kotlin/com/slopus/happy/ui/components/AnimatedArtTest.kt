package com.slopus.happy.ui.components

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.ImageDecoder
import android.graphics.drawable.AnimatedImageDrawable
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.ui.conversation.NewTabAnimation
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The rendered WebPs ([AnimatedArt]) decode as animations and draw their first frame. */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [33])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AnimatedArtTest {
    @Test fun everyRenderOnTheNewTabAndNewWorkDraws() {
        val resources = ApplicationProvider.getApplicationContext<android.content.Context>().resources
        val shown = NewTabAnimation.entries.map { it.raw to 32.dp } +
            listOf(StateArt.Action, StateArt.Ready, StateArt.Private).map { it.raw to 128.dp }
        for ((lottie, size) in shown) {
            val webp = AnimatedArt.webp(lottie, size) ?: continue
            val drawable = ImageDecoder.decodeDrawable(ImageDecoder.createSource(resources, webp))
            assertTrue("${resources.getResourceEntryName(webp)} animates", drawable is AnimatedImageDrawable)
            val side = drawable.intrinsicWidth
            assertEquals("${resources.getResourceEntryName(webp)} is 3x its box", if (size == 32.dp) 90 else 384, side)
            val bitmap = Bitmap.createBitmap(side, side, Bitmap.Config.ARGB_8888)
            drawable.setBounds(0, 0, side, side)
            drawable.draw(Canvas(bitmap))
            val inked = (0 until side * side).count { (bitmap.getPixel(it % side, it / side) ushr 24) > 0 }
            assertTrue("${resources.getResourceEntryName(webp)} draws its first frame ($inked px)", inked > side * side / 20)
        }
        assertNotNull(AnimatedArt.webp(NewTabAnimation.Thread.raw, 32.dp))
    }
}
