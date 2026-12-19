package com.slopus.happy.ui.conversation

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Evan Wallace's reference `rgbaToThumbHash` (MIT), for tests: a ThumbHash
 * of an image of at most 100×100 RGBA pixels, alpha kept, as the server
 * computes a home card image's.
 */
internal object ThumbHashEncoder {
    fun encode(w: Int, h: Int, rgba: ByteArray): ByteArray {
        require(w <= 100 && h <= 100)
        var avgR = 0f; var avgG = 0f; var avgB = 0f; var avgA = 0f
        for (i in 0 until w * h) {
            val alpha = (rgba[i * 4 + 3].toInt() and 255) / 255f
            avgR += alpha / 255f * (rgba[i * 4].toInt() and 255)
            avgG += alpha / 255f * (rgba[i * 4 + 1].toInt() and 255)
            avgB += alpha / 255f * (rgba[i * 4 + 2].toInt() and 255)
            avgA += alpha
        }
        if (avgA > 0) { avgR /= avgA; avgG /= avgA; avgB /= avgA }
        val hasAlpha = avgA < w * h
        val lLimit = if (hasAlpha) 5 else 7
        val lx = max(1, ((lLimit * w).toFloat() / max(w, h)).roundToInt())
        val ly = max(1, ((lLimit * h).toFloat() / max(w, h)).roundToInt())
        val l = FloatArray(w * h); val p = FloatArray(w * h); val q = FloatArray(w * h); val a = FloatArray(w * h)
        for (i in 0 until w * h) {
            val alpha = (rgba[i * 4 + 3].toInt() and 255) / 255f
            val r = avgR * (1 - alpha) + alpha / 255f * (rgba[i * 4].toInt() and 255)
            val g = avgG * (1 - alpha) + alpha / 255f * (rgba[i * 4 + 1].toInt() and 255)
            val b = avgB * (1 - alpha) + alpha / 255f * (rgba[i * 4 + 2].toInt() and 255)
            l[i] = (r + g + b) / 3; p[i] = (r + g) / 2 - b; q[i] = r - g; a[i] = alpha
        }
        class Channel(val dc: Float, val ac: FloatArray, val scale: Float)
        fun encodeChannel(channel: FloatArray, nx: Int, ny: Int): Channel {
            var dc = 0f; val ac = ArrayList<Float>(); var scale = 0f
            val fx = FloatArray(w)
            for (cy in 0 until ny) {
                var cx = 0
                while (cx * ny < nx * (ny - cy)) {
                    var f = 0f
                    for (x in 0 until w) fx[x] = cos(PI / w * cx * (x + 0.5)).toFloat()
                    for (y in 0 until h) {
                        val fy = cos(PI / h * cy * (y + 0.5)).toFloat()
                        for (x in 0 until w) f += channel[x + y * w] * fx[x] * fy
                    }
                    f /= w * h
                    if (cx > 0 || cy > 0) { ac += f; scale = max(scale, abs(f)) } else dc = f
                    cx++
                }
            }
            val out = if (scale > 0) ac.map { 0.5f + 0.5f / scale * it }.toFloatArray() else ac.toFloatArray()
            return Channel(dc, out, scale)
        }
        val lc = encodeChannel(l, max(3, lx), max(3, ly))
        val pc = encodeChannel(p, 3, 3)
        val qc = encodeChannel(q, 3, 3)
        val ac = if (hasAlpha) encodeChannel(a, 5, 5) else null
        val isLandscape = w > h
        val header24 = (63f * lc.dc).roundToInt() or ((31.5f + 31.5f * pc.dc).roundToInt() shl 6) or
            ((31.5f + 31.5f * qc.dc).roundToInt() shl 12) or ((31f * lc.scale).roundToInt() shl 18) or (if (hasAlpha) 1 shl 23 else 0)
        val header16 = (if (isLandscape) ly else lx) or ((63f * pc.scale).roundToInt() shl 3) or
            ((63f * qc.scale).roundToInt() shl 9) or (if (isLandscape) 1 shl 15 else 0)
        val hash = ArrayList<Byte>()
        hash += (header24 and 255).toByte(); hash += (header24 shr 8 and 255).toByte(); hash += (header24 shr 16).toByte()
        hash += (header16 and 255).toByte(); hash += (header16 shr 8).toByte()
        if (ac != null) hash += ((15f * ac.dc).roundToInt() or ((15f * ac.scale).roundToInt() shl 4)).toByte()
        val acs = listOfNotNull(lc.ac, pc.ac, qc.ac, ac?.ac).flatMap { it.toList() }
        var odd = false
        for (f in acs) {
            val u = (15f * f).roundToInt()
            if (odd) hash[hash.size - 1] = (hash.last().toInt() or (u shl 4)).toByte() else hash += u.toByte()
            odd = !odd
        }
        return hash.toByteArray()
    }
}
