package com.slopus.happy.attachments

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import androidx.exifinterface.media.ExifInterface
import com.slopus.happy.attachments.ImageNormalizer.applyOrientation
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import kotlin.math.min

/**
 * A picked picture as an avatar is sent (iOS's ProfileSource.prepare and
 * ProfilePhotoCrop): upright, its middle square, at most [MAX_SIDE] pixels
 * across and never enlarged, JPEG at quality 0.85. The person chooses the
 * square in the crop first ([read], then [encode] what they cut); the
 * middle square is only the guard for one that comes out otherwise.
 */
object ProfilePhoto {
    const val MAX_SIDE = 512
    /** The crop's picture: at most this much on its longer side. */
    const val CROP_SIDE = 2048
    private const val QUALITY = 85

    /** The square [width] x [height] is cut to and the side it is drawn at. */
    data class Crop(val x: Int, val y: Int, val side: Int, val target: Int)

    fun crop(width: Int, height: Int, maxSide: Int = MAX_SIDE): Crop {
        val side = min(width, height)
        return Crop((width - side) / 2, (height - side) / 2, side, min(side, maxSide))
    }

    /** [open] is called more than once (bounds, orientation, pixels). Throws [IOException] when the bytes aren't an image. */
    fun prepare(open: () -> InputStream): ByteArray = encode(read(open, MAX_SIDE, shorter = true))

    /**
     * The picture upright, decoded at no less than [side] pixels on its
     * shorter side ([shorter]) or about [side] on its longer one, as the
     * crop shows it. Throws [IOException] when the bytes aren't an image.
     */
    fun read(open: () -> InputStream, side: Int = CROP_SIDE, shorter: Boolean = false): Bitmap {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        open().use { BitmapFactory.decodeStream(it, null, bounds) }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) throw IOException("Not an image")
        val orientation = try {
            open().use { ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL) }
        } catch (_: IOException) {
            ExifInterface.ORIENTATION_NORMAL
        }
        val measured = if (shorter) min(bounds.outWidth, bounds.outHeight) else maxOf(bounds.outWidth, bounds.outHeight)
        var sample = 1
        while (measured / (sample * 2) >= side) sample *= 2
        val decoded = open().use { BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample }) }
            ?: throw IOException("Not an image")
        if (orientation == ExifInterface.ORIENTATION_NORMAL || orientation == ExifInterface.ORIENTATION_UNDEFINED) return decoded
        val upright = Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, Matrix().apply { applyOrientation(orientation) }, true)
        if (upright !== decoded) decoded.recycle()
        return upright
    }

    /** [picture], upright, as it goes up: its middle square at most [MAX_SIDE] across, JPEG. [picture] is recycled. */
    fun encode(picture: Bitmap): ByteArray {
        val decoded = picture
        val crop = crop(decoded.width, decoded.height)
        val scale = crop.target.toFloat() / crop.side
        val matrix = Matrix().apply { postScale(scale, scale) }
        val output = Bitmap.createBitmap(decoded, crop.x, crop.y, crop.side, crop.side, matrix, true)
        val bytes = ByteArrayOutputStream().use { stream ->
            if (!output.compress(Bitmap.CompressFormat.JPEG, QUALITY, stream)) throw IOException("JPEG encode failed")
            stream.toByteArray()
        }
        if (output !== decoded) output.recycle()
        decoded.recycle()
        return bytes
    }
}
