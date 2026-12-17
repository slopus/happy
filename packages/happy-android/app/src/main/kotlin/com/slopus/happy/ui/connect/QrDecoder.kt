package com.slopus.happy.ui.connect

import android.os.SystemClock
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.MultiFormatReader
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.ReaderException
import com.google.zxing.common.HybridBinarizer

/**
 * ZXing's QR reader over a camera frame's luminance (the Y plane of
 * YUV_420_888, one byte per pixel, rows [rowStride] apart). QR codes only;
 * light-on-dark codes are read too. Not thread-safe: one per analyzer.
 */
class QrDecoder {
    private val reader = MultiFormatReader().apply {
        setHints(
            mapOf(
                DecodeHintType.POSSIBLE_FORMATS to listOf(BarcodeFormat.QR_CODE),
                DecodeHintType.ALSO_INVERTED to true,
            ),
        )
    }

    /** The code's text, or null when the frame holds no readable QR code. */
    fun decode(luminance: ByteArray, rowStride: Int, width: Int, height: Int): String? {
        val source = PlanarYUVLuminanceSource(luminance, rowStride, height, 0, 0, width, height, false)
        return try {
            reader.decodeWithState(BinaryBitmap(HybridBinarizer(source))).text
        } catch (_: ReaderException) {
            null
        } finally {
            reader.reset()
        }
    }
}

/**
 * Give QR first try at every frame. The H uses the very same image while
 * it's open. Neither callback runs until the camera has its buffer back.
 */
internal class QrAnalyzer(
    private val onPrism: ((PrismReading) -> Unit)? = null,
    private val onDecoded: (String) -> Unit,
) : ImageAnalysis.Analyzer {
    private val decoder = QrDecoder()
    private val prism by lazy(LazyThreadSafetyMode.NONE) { if (onPrism == null) null else PrismDecoder.load() }
    private var luminance = ByteArray(0)
    private var pages = 0

    @Volatile
    private var decoded = false

    override fun analyze(image: ImageProxy) {
        var reading: PrismReading? = null
        val text = image.use {
            if (decoded) return
            val plane = image.planes.firstOrNull() ?: return
            val buffer = plane.buffer.duplicate()
            val size = (image.height - 1L) * plane.rowStride + image.width
            if (image.width <= 0 || image.height <= 0 || plane.pixelStride != 1 || plane.rowStride < image.width || size > buffer.remaining()) return
            if (luminance.size != size.toInt()) luminance = ByteArray(size.toInt())
            buffer.get(luminance, 0, luminance.size)
            val text = try {
                decoder.decode(luminance, plane.rowStride, image.width, image.height)
            } finally {
                luminance.fill(0)
            }
            text.also { qr ->
                if (qr == null) reading = prism?.read(image, SystemClock.elapsedRealtime())
            }
        }
        if (text != null) {
            decoded = true
            onDecoded(text)
        } else {
            val change = reading ?: return
            if (pages == change.pages && change.pages != 4 && change.wakeFace < 0) return
            pages = change.pages
            onPrism?.invoke(change)
        }
    }
}
