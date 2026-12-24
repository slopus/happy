package com.slopus.happy.stickers

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.BlurMaskFilter
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ImageDecoder
import android.graphics.Paint
import android.graphics.drawable.AnimatedImageDrawable
import android.os.Build
import android.util.LruCache
import androidx.annotation.RequiresApi
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.nio.ByteBuffer
import kotlin.math.PI
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.sin

/** The outline and shadow every sticker wears, light and dark alike (docs/stickers.md §6), in dp. */
object StickerOutlineSpec {
    const val OUTLINE = 1.5f
    const val OUTLINE_ALPHA = 0.85f
    const val SHADOW_Y = 1f
    const val SHADOW_BLUR = 3f
    const val SHADOW_ALPHA = 0.18f
    /** Room around the picture that holds both. */
    const val MARGIN = OUTLINE + SHADOW_Y + 2 * SHADOW_BLUR
}

/**
 * Stickers decoded and outlined, off the main thread and kept by what they
 * are (a digest, or a message's item where none is known) and how big they
 * are drawn, so a row scrolled back draws at once and nothing here is ever
 * worked out in a frame. One for a connection's every chat.
 */
class StickerArt(
    val images: StickerImages,
    private val work: CoroutineDispatcher = Dispatchers.Default.limitedParallelism(2),
) {
    private class Bitmaps(limit: Int) : LruCache<String, Bitmap>(limit) {
        override fun sizeOf(key: String, value: Bitmap) = value.allocationByteCount
    }

    private val stills = Bitmaps(24 * 1024 * 1024)
    private val outlines = Bitmaps(16 * 1024 * 1024)
    /** Which showings of an animated sticker have played ([played]). */
    private val plays = LruCache<String, Boolean>(2_000)

    /** A decoded picture: its first frame, or, [last], the one its play ended on. */
    fun still(key: String, width: Int, height: Int, last: Boolean = false): Bitmap? = stills.get(id(key, width, height, last))

    fun outline(key: String, width: Int, height: Int, last: Boolean = false): Bitmap? = outlines.get(id(key, width, height, last))

    /** Whether the sticker shown at [place] has played by itself already: it does once. */
    fun played(place: String): Boolean = plays.get(place) == true

    fun markPlayed(place: String) {
        plays.put(place, true)
    }

    /** [bytes]' first frame, [width] by [height] pixels; null where they are no picture. */
    suspend fun decode(key: String, bytes: ByteArray, width: Int, height: Int): Bitmap? =
        still(key, width, height) ?: withContext(work) {
            still(key, width, height) ?: decodeStill(bytes, width, height)?.also { stills.put(id(key, width, height, false), it) }
        }

    /** The outline and shadow of the kept still, [StickerOutlineSpec.MARGIN] past it on every side; null without one. */
    suspend fun outlined(key: String, width: Int, height: Int, density: Float, last: Boolean = false): Bitmap? {
        outline(key, width, height, last)?.let { return it }
        val still = still(key, width, height, last) ?: return null
        return withContext(work) {
            outline(key, width, height, last) ?: draw(still, density).also { outlines.put(id(key, width, height, last), it) }
        }
    }

    /** Keeps the frame a play ended on, which the sticker holds from then on. */
    fun keepLast(key: String, frame: Bitmap) {
        stills.put(id(key, frame.width, frame.height, true), frame)
    }

    /** [bytes] ready to play, from its first frame and once; null where they don't move, or below Android 9. */
    suspend fun animation(bytes: ByteArray, width: Int, height: Int): AnimatedImageDrawable? =
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) null else withContext(work) { decodeAnimation(bytes, width, height) }

    companion object {
        private fun id(key: String, width: Int, height: Int, last: Boolean) = "$key@${width}x$height${if (last) "#last" else ""}"

        private fun decodeStill(bytes: ByteArray, width: Int, height: Int): Bitmap? = try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                ImageDecoder.decodeBitmap(ImageDecoder.createSource(ByteBuffer.wrap(bytes))) { decoder, _, _ ->
                    decoder.setTargetSize(width, height)
                    // Its pixels are read again for the outline.
                    decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                }
            } else {
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.let { Bitmap.createScaledBitmap(it, width, height, true) }
            }
        } catch (_: Exception) {
            null
        }

        @RequiresApi(Build.VERSION_CODES.P)
        private fun decodeAnimation(bytes: ByteArray, width: Int, height: Int): AnimatedImageDrawable? = try {
            (ImageDecoder.decodeDrawable(ImageDecoder.createSource(ByteBuffer.wrap(bytes))) { decoder, _, _ -> decoder.setTargetSize(width, height) } as? AnimatedImageDrawable)
                // Once, whatever the file says: a sticker never loops.
                ?.apply { repeatCount = 0 }
        } catch (_: Exception) {
            null
        }

        /** What [StickerOutlineSpec] draws under [still]: its alpha grown by the outline, in white, over that shape's shadow. */
        internal fun draw(still: Bitmap, density: Float): Bitmap {
            val margin = margin(density)
            val radius = StickerOutlineSpec.OUTLINE * density
            val alpha = still.extractAlpha()
            val grown = Bitmap.createBitmap(still.width + 2 * margin, still.height + 2 * margin, Bitmap.Config.ALPHA_8)
            Canvas(grown).run {
                val paint = Paint(Paint.FILTER_BITMAP_FLAG)
                for (step in 0 until STEPS) {
                    val angle = 2 * PI * step / STEPS
                    drawBitmap(alpha, margin + radius * cos(angle).toFloat(), margin + radius * sin(angle).toFloat(), paint)
                }
                drawBitmap(alpha, margin.toFloat(), margin.toFloat(), paint)
            }
            alpha.recycle()
            val out = Bitmap.createBitmap(grown.width, grown.height, Bitmap.Config.ARGB_8888)
            Canvas(out).run {
                val at = IntArray(2)
                val shadow = grown.extractAlpha(Paint().apply { maskFilter = BlurMaskFilter(StickerOutlineSpec.SHADOW_BLUR * density, BlurMaskFilter.Blur.NORMAL) }, at)
                drawBitmap(shadow, at[0].toFloat(), at[1] + StickerOutlineSpec.SHADOW_Y * density, tint(Color.BLACK, StickerOutlineSpec.SHADOW_ALPHA))
                shadow.recycle()
                drawBitmap(grown, 0f, 0f, tint(Color.WHITE, StickerOutlineSpec.OUTLINE_ALPHA))
            }
            grown.recycle()
            return out
        }

        fun margin(density: Float): Int = ceil(StickerOutlineSpec.MARGIN * density).toInt()

        private fun tint(color: Int, alpha: Float) = Paint(Paint.FILTER_BITMAP_FLAG).apply {
            this.color = color
            this.alpha = (alpha * 255).toInt()
        }

        /** Copies round the circle: enough that the outline's edge is smooth at any density. */
        private const val STEPS = 24
    }
}
