package com.slopus.happy.genui

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Movie
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.Rect
import androidx.compose.ui.unit.IntSize
import java.io.ByteArrayOutputStream
import kotlin.math.max

/**
 * The frame an animated picture ends on, without playing it: Android's
 * animated decoder only goes forward, in real time. A WebP is taken apart
 * into its frames, each a still WebP of its own, and drawn together from the
 * last one that covers everything before it; a GIF is asked for its last moment.
 */
internal object LastFrame {
    /** One `ANMF` chunk: where it is drawn, and its picture as a file. */
    internal class Frame(val x: Int, val y: Int, val width: Int, val height: Int, val clears: Boolean, val blends: Boolean, val alpha: Boolean, val file: () -> ByteArray)

    internal class Frames(val width: Int, val height: Int, val all: List<Frame>) {
        /** The frames the last one shows something of. */
        val shown: List<Frame> get() = all.drop(
            all.indexOfLast { it.x == 0 && it.y == 0 && it.width == width && it.height == height && (!it.blends || !it.alpha) }.coerceAtLeast(0),
        )
    }

    /** [bytes]' last frame, no larger than it takes to fill [box]; null where they aren't an animated WebP or GIF. */
    fun of(bytes: ByteArray, box: IntSize): Bitmap? = runCatching { webp(bytes)?.let(::draw) ?: gif(bytes) }.getOrNull()?.let { whole ->
        val scale = max(box.width.toFloat() / whole.width, box.height.toFloat() / whole.height)
        if (scale >= 1f) whole
        else Bitmap.createScaledBitmap(whole, (whole.width * scale).toInt().coerceAtLeast(1), (whole.height * scale).toInt().coerceAtLeast(1), true)
    }

    private fun draw(frames: Frames): Bitmap {
        val out = Bitmap.createBitmap(frames.width, frames.height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(out)
        val over = Paint()
        val instead = Paint().apply { xfermode = PorterDuffXfermode(PorterDuff.Mode.SRC) }
        val shown = frames.shown
        for ((index, frame) in shown.withIndex()) {
            val place = Rect(frame.x, frame.y, frame.x + frame.width, frame.y + frame.height)
            val file = frame.file()
            val picture = checkNotNull(BitmapFactory.decodeByteArray(file, 0, file.size)) { "a frame that can't be read" }
            canvas.drawBitmap(picture, null, place, if (frame.blends) over else instead)
            picture.recycle()
            if (frame.clears && index < shown.lastIndex) {
                canvas.save()
                canvas.clipRect(place)
                canvas.drawColor(Color.TRANSPARENT, PorterDuff.Mode.CLEAR)
                canvas.restore()
            }
        }
        return out
    }

    @Suppress("DEPRECATION")
    private fun gif(bytes: ByteArray): Bitmap? {
        if (bytes.size < 6 || String(bytes, 0, 3, Charsets.US_ASCII) != "GIF") return null
        val movie = Movie.decodeByteArray(bytes, 0, bytes.size)?.takeIf { it.duration() > 0 } ?: return null
        // At its duration it starts again.
        movie.setTime(movie.duration() - 1)
        return Bitmap.createBitmap(movie.width(), movie.height(), Bitmap.Config.ARGB_8888).also { movie.draw(Canvas(it), 0f, 0f) }
    }

    /** The frames of an animated WebP (developers.google.com/speed/webp/docs/riff_container); null for any other file. */
    internal fun webp(bytes: ByteArray): Frames? {
        fun name(at: Int) = String(bytes, at, 4, Charsets.US_ASCII)
        fun number(at: Int, length: Int) = (0 until length).sumOf { (bytes[at + it].toInt() and 0xff) shl (8 * it) }
        if (bytes.size < 30 || name(0) != "RIFF" || name(8) != "WEBP" || name(12) != "VP8X") return null
        val frames = ArrayList<Frame>()
        chunks(bytes, 12, bytes.size) { chunk, from, to ->
            if (chunk != "ANMF" || to - from < 16) return@chunks
            var alpha: ByteArray? = null
            var picture: ByteArray? = null
            var lossless = false
            chunks(bytes, from + 16, to) { part, start, end ->
                when (part) {
                    // With its name and length, as the file holds it.
                    "ALPH" -> alpha = bytes.copyOfRange(start - 8, end)
                    "VP8 ", "VP8L" -> { picture = bytes.copyOfRange(start - 8, end); lossless = part == "VP8L" }
                }
            }
            val drawn = picture ?: return@chunks
            val hidden = alpha
            val width = number(from + 6, 3) + 1
            val height = number(from + 9, 3) + 1
            val flags = bytes[from + 15].toInt()
            frames += Frame(
                number(from, 3) * 2, number(from + 3, 3) * 2, width, height,
                clears = flags and 1 != 0, blends = flags and 2 == 0, alpha = lossless || hidden != null,
            ) { still(width, height, hidden, drawn) }
        }
        return Frames(number(24, 3) + 1, number(27, 3) + 1, frames).takeIf { frames.isNotEmpty() }
    }

    private inline fun chunks(bytes: ByteArray, from: Int, end: Int, each: (name: String, from: Int, to: Int) -> Unit) {
        var at = from
        while (at + 8 <= end) {
            val length = (0 until 4).fold(0L) { sum, i -> sum or ((bytes[at + 4 + i].toLong() and 0xff) shl (8 * i)) }
            val to = at + 8 + length
            if (to > end) return
            each(String(bytes, at, 4, Charsets.US_ASCII), at + 8, to.toInt())
            at = (to + (length and 1)).toInt()
        }
    }

    private fun still(width: Int, height: Int, alpha: ByteArray?, picture: ByteArray): ByteArray {
        val out = ByteArrayOutputStream()
        fun number(value: Int, length: Int) = repeat(length) { out.write(value ushr (8 * it)) }
        fun padded(chunk: ByteArray) { out.write(chunk); if (chunk.size % 2 != 0) out.write(0) }
        val size = 4 + (alpha?.let { 18 + it.size + it.size % 2 } ?: 0) + picture.size + picture.size % 2
        out.write("RIFF".toByteArray()); number(size, 4); out.write("WEBP".toByteArray())
        if (alpha != null) {
            out.write("VP8X".toByteArray()); number(10, 4)
            number(0x10, 4); number(width - 1, 3); number(height - 1, 3)
            padded(alpha)
        }
        padded(picture)
        return out.toByteArray()
    }
}
