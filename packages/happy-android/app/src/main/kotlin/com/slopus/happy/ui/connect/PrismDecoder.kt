package com.slopus.happy.ui.connect

import android.graphics.ImageFormat
import androidx.camera.core.ImageProxy
import java.nio.ByteBuffer

/** The only data handed off the analyzer thread. The prefix is never part of a display string. */
internal class PrismReading(val pages: Int, val prefix: String? = null, val wakeFace: Int = -1)

/** One per resumed scanner, called serially on CameraX's analysis executor. */
internal class PrismDecoder private constructor() {
    private val state = ByteArray(stateSize())
    private val prefix = ByteArray(10)
    private val wake = IntArray(1)
    private var nextFrame = 0L

    /** Sample the H at 10–13 Hz on a 30/60 fps camera. ZXing still sees every frame. */
    fun read(image: ImageProxy, now: Long): PrismReading? {
        if (now < nextFrame) return null
        nextFrame = now + 75
        if (image.format != ImageFormat.YUV_420_888 || image.planes.size != 3) return null
        val (y, u, v) = image.planes
        if (y.pixelStride != 1 || u.rowStride != v.rowStride || u.pixelStride != v.pixelStride) return null
        // Keep the crop inside the image and on whole chroma samples. The
        // decoder locates the H in the central square of this upright ROI.
        val crop = image.cropRect
        if (crop.left < 0 || crop.top < 0 || crop.right > image.width || crop.bottom > image.height || crop.isEmpty) return null
        val left = (crop.left + 1) and -2
        val top = (crop.top + 1) and -2
        val width = (crop.right - left) and -2
        val height = (crop.bottom - top) and -2
        val pages = scan(
            state, now, width, height, image.imageInfo.rotationDegrees,
            y.slice(left, top, width) ?: return null, y.rowStride,
            u.slice(left / 2, top / 2, width / 2) ?: return null,
            v.slice(left / 2, top / 2, width / 2) ?: return null,
            u.rowStride, u.pixelStride, prefix, wake,
        )
        return when (pages) {
            4 -> PrismReading(4, prefix.decodeToString())
            in 1..3 -> PrismReading(pages, wakeFace = wake[0])
            else -> PrismReading(0)
        }
    }

    /** No copy, and no changes to the plane's position or limit. JNI checks the last byte of each slice. */
    private fun ImageProxy.PlaneProxy.slice(x: Int, y: Int, width: Int): ByteBuffer? {
        val source = buffer.duplicate()
        if (!source.isDirect || width <= 0 || pixelStride !in 1..4 || (x + width - 1L) * pixelStride >= rowStride) return null
        val start = y.toLong() * rowStride + x.toLong() * pixelStride
        if (start !in 0L until source.remaining()) return null
        source.position(source.position() + start.toInt())
        return source.slice()
    }

    private external fun stateSize(): Int
    private external fun scan(
        state: ByteArray, now: Long, width: Int, height: Int, rotation: Int,
        y: ByteBuffer, stride: Int, u: ByteBuffer, v: ByteBuffer, uvStride: Int, uvStep: Int, prefix: ByteArray, wake: IntArray,
    ): Int

    companion object {
        fun load(): PrismDecoder? = try {
            System.loadLibrary("happy_prism")
            PrismDecoder()
        } catch (_: LinkageError) {
            // A device without the native library can still scan QR codes.
            null
        }
    }
}
