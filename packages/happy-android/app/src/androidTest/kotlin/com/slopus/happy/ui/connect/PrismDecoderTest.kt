package com.slopus.happy.ui.connect

import android.graphics.ImageFormat
import android.graphics.Rect
import android.media.Image
import androidx.camera.core.ImageInfo
import androidx.camera.core.ImageProxy
import androidx.camera.core.impl.utils.ExifData
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.PrismPrefix
import java.nio.ByteBuffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith

/** Runs through the packaged JNI library using synthetic planes only. No camera or account needed. */
@RunWith(AndroidJUnit4::class)
class PrismDecoderTest {
    // The four pages for 32 zero bytes, octal so each digit is one tile.
    private val pages = listOf("1145507", "2023635", "5240277", "6022424")

    @Test fun rotatedCroppedAndPaddedPlanesRecoverTheKeyPrefix() {
        for (rotation in listOf(0, 90, 180, 270)) for (step in 1..2) {
            val decoder = checkNotNull(PrismDecoder.load())
            var now = 1000L
            for ((index, word) in pages.withIndex()) {
                val frame = Frame(word.toInt(8), rotation, step)
                repeat(3) { sample ->
                    val reading = checkNotNull(decoder.read(frame, now))
                    assertNull(decoder.read(frame, now + 20))
                    assertEquals(if (sample == 2) index + 1 else index, reading.pages)
                    assertEquals(if (index == 0 && sample == 2) word.toInt(8) else -1, reading.wakeFace)
                    if (reading.pages < 4) assertNull(reading.prefix)
                    else assertNotNull(reading.prefix?.let(PrismPrefix::parse)?.verify("A".repeat(43)))
                    now += 95
                }
                for (plane in frame.planes) assertEquals(3, plane.buffer.position())
            }
        }
    }

    @Test fun rejectATruncatedLastRowOnAnyPlane() {
        for (i in 0..2) {
            val decoder = checkNotNull(PrismDecoder.load())
            val frame = Frame(pages.first().toInt(8), 0, 2)
            val buffer = frame.planes[i].buffer
            buffer.limit(buffer.limit() - 1)
            repeat(4) { assertEquals(0, decoder.read(frame, 1000L + it * 95)?.pages) }
        }
    }

    private class Plane(val stride: Int, val step: Int, width: Int, height: Int) : ImageProxy.PlaneProxy {
        private val bytes = ByteBuffer.allocateDirect(3 + (height - 1) * stride + (width - 1) * step + 1).apply { position(3) }
        fun write(x: Int, y: Int, value: Int) { bytes.put(3 + y * stride + x * step, value.toByte()) }
        override fun getBuffer(): ByteBuffer = bytes
        override fun getPixelStride() = step
        override fun getRowStride() = stride
    }

    private class Frame(word: Int, rotation: Int, step: Int) : ImageProxy {
        private val yPlane = Plane(384, 1, 320, 272)
        private val uPlane = Plane(192 * step, step, 160, 136)
        private val vPlane = Plane(192 * step, step, 160, 136)
        private val info = object : ImageInfo {
            override fun getRotationDegrees() = rotation
            override fun getTagBundle() = error("unused")
            override fun getTimestamp() = error("unused")
            override fun populateExifData(builder: ExifData.Builder) = error("unused")
        }

        init {
            // Eight hues in limited-range YUV, then a neutral background.
            val yuv = arrayOf(
                intArrayOf(100, 118, 211), intArrayOf(137, 75, 184), intArrayOf(177, 53, 155), intArrayOf(156, 126, 48),
                intArrayOf(145, 167, 56), intArrayOf(81, 204, 102), intArrayOf(85, 202, 148), intArrayOf(111, 167, 203),
                intArrayOf(215, 128, 128),
            )
            val tiles = intArrayOf(0, -1, 3, 1, 6, 4, 2, -1, 5)
            for (y in 0..255) for (x in 0..255) {
                val col = (x - 32) / 64
                val row = (y - 32) / 64
                val tile = if (x in 32..223 && y in 32..223) tiles[row * 3 + col] else -1
                val color = yuv[if (tile < 0) 8 else (word shr (3 * tile)) and 7]
                val a = 64 + when (rotation) { 90 -> y; 180 -> 255 - x; 270 -> 255 - y; else -> x }
                val b = 16 + when (rotation) { 90 -> 255 - x; 180 -> 255 - y; 270 -> x; else -> y }
                yPlane.write(a, b, color[0])
                uPlane.write(a / 2, b / 2, color[1])
                vPlane.write(a / 2, b / 2, color[2])
            }
        }

        override fun getCropRect() = Rect(63, 15, 320, 272)
        override fun setCropRect(rect: Rect?) = Unit
        override fun getFormat() = ImageFormat.YUV_420_888
        override fun getWidth() = 320
        override fun getHeight() = 272
        override fun getPlanes(): Array<ImageProxy.PlaneProxy> = arrayOf(yPlane, uPlane, vPlane)
        override fun getImageInfo(): ImageInfo = info
        override fun getImage(): Image? = null
        override fun close() = Unit
    }
}
