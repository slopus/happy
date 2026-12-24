package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Shader
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * [SquareCropScreen] and [SquarePhoto]: the square 24 in from the screen's sides, the picture
 * covering it however it is moved, Use handing on a square of the picture, and what is sent
 * square and at most 1024. With HAPPY_SHOTS_DIR set it writes `square-crop.png`.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SquareCropTest {
    @get:Rule val rule = createComposeRule()

    /** A 3:2 landscape, bands and a disc, so where it was cut shows. */
    private fun landscape(w: Int = 1800, h: Int = 1200): Bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888).also { b ->
        val c = Canvas(b)
        c.drawRect(0f, 0f, w.toFloat(), h.toFloat(), Paint().apply { shader = LinearGradient(0f, 0f, w.toFloat(), h.toFloat(), 0xFF2B6CB0.toInt(), 0xFFF6AD55.toInt(), Shader.TileMode.CLAMP) })
        val p = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFFFFFFFF.toInt() }
        c.drawCircle(w * 0.5f, h * 0.45f, h * 0.22f, p)
        p.color = 0xFF1A202C.toInt()
        c.drawRect(0f, h * 0.8f, w.toFloat(), h.toFloat(), p)
    }

    @Test fun squareAndUse() {
        var used: android.graphics.Rect? = null
        val bitmap = landscape()
        rule.setHappyContent { SquareCropScreen(bitmap, onCancel = {}, onUse = { used = it }) }
        val frame = rule.node(SquareCropTags.FRAME).bounds
        assertDp("left", 24.dp, frame.left)
        assertDp("side", PHONE_WIDTH.dp - 48.dp, frame.right - frame.left)
        rule.node(SquareCropTags.USE).performClick()
        // As it opens: the middle square, the picture's whole height.
        assertEquals(android.graphics.Rect(300, 0, 1500, 1200), used)
        dir()?.let { save(it, "square-crop") }
    }

    @Test fun panStaysCovered() {
        val view = SquareCropView.fit(1800, 1200, 300f)
        val far = view.moved(Offset(-10_000f, 0f), 1f, Offset(150f, 150f))
        assertEquals(android.graphics.Rect(600, 0, 1800, 1200), far.source)
        val zoomed = view.moved(Offset.Zero, 2f, Offset(150f, 150f))
        val src = zoomed.source
        assertEquals(src.width(), src.height())
        assertEquals(600, src.width())
        assertEquals(android.graphics.Rect(600, 300, 1200, 900), src)
        assertEquals(view.scale, view.moved(Offset.Zero, 0.1f, Offset.Zero).scale)
    }

    @Test fun sentSquareAtMost1024() {
        val bytes = SquarePhoto.jpeg(landscape(), android.graphics.Rect(300, 0, 1500, 1200))
        val out = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        assertEquals(1024, out.width)
        assertEquals(1024, out.height)
        val small = SquarePhoto.jpeg(landscape(600, 600))
        assertEquals(600, BitmapFactory.decodeByteArray(small, 0, small.size).width)
    }

    @Test fun swipePans() {
        var used: android.graphics.Rect? = null
        rule.setHappyContent { SquareCropScreen(landscape(), onCancel = {}, onUse = { used = it }) }
        rule.node(SquareCropTags.FRAME).performTouchInput { swipeLeft() }
        rule.node(SquareCropTags.USE).performClick()
        assertTrue("moved right in the picture: $used", used!!.left > 300)
    }

    private fun dir() = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)?.also { it.mkdirs() }

    private fun save(dir: File, name: String) {
        rule.waitForIdle()
        val bitmap = rule.onAllNodes(isRoot())[0].captureToImage().asAndroidBitmap().copy(Bitmap.Config.ARGB_8888, true)
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }
}
