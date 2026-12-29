package com.slopus.happy.ui.connection

import android.app.Activity
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.drawable.Drawable
import android.util.Log
import android.view.Choreographer
import android.view.MotionEvent

/**
 * Debug builds only: a dot where the finger is, for a recording, and how late
 * the app's own frames came from the moment it went down until [AFTER_MS]
 * after it went up, logged as `finger-trace`: a recording drops frames of its
 * own, so it can't say. [touched] is given every touch of [activity].
 */
internal class FingerTrace(private val activity: Activity) : Choreographer.FrameCallback {
    private val dot = Dot()
    private var down = 0L
    private var up = 0L
    private var last = 0L
    private val gaps = ArrayList<Pair<Float, Float>>()

    fun touched(event: MotionEvent) {
        val overlay = activity.window.decorView.overlay
        val radius = 22 * activity.resources.displayMetrics.density
        dot.setBounds((event.x - radius).toInt(), (event.y - radius).toInt(), (event.x + radius).toInt(), (event.y + radius).toInt())
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                overlay.add(dot)
                if (last == 0L) Choreographer.getInstance().postFrameCallback(this)
                gaps.clear()
                last = 0
                up = 0
                down = System.nanoTime()
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                overlay.remove(dot)
                up = System.nanoTime()
            }
        }
    }

    override fun doFrame(now: Long) {
        if (last != 0L) gaps += (now - down) / 1e6f to (now - last) / 1e6f
        last = now
        if (up == 0L || now - up < AFTER_MS * 1_000_000L) return Choreographer.getInstance().postFrameCallback(this)
        last = 0
        // What is left of a frame's time varies with the display: a frame is late once another could have stood in its gap.
        val frame = gaps.map { it.second }.sorted().let { it[it.size / 2] }
        val late = gaps.filter { it.second > frame * 1.5f }
        val let = (up - down) / 1e6f
        Log.i("finger-trace", "${gaps.size} frames of %.1f ms, ${late.size} late, let go at %.0f: ".format(frame, let) + late.joinToString(" ") { "%.0f+%.0f".format(it.first, it.second) })
    }

    private class Dot : Drawable() {
        private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(60, 90, 90, 90) }
        private val rim = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.argb(200, 255, 255, 255)
            style = Paint.Style.STROKE
            strokeWidth = 4f
        }

        override fun draw(canvas: Canvas) {
            val radius = bounds.width() / 2f
            canvas.drawCircle(bounds.exactCenterX(), bounds.exactCenterY(), radius, fill)
            canvas.drawCircle(bounds.exactCenterX(), bounds.exactCenterY(), radius - 2, rim)
        }

        override fun setAlpha(alpha: Int) = Unit
        override fun setColorFilter(filter: android.graphics.ColorFilter?) = Unit
        @Deprecated("Unused by the platform") override fun getOpacity(): Int = PixelFormat.TRANSLUCENT
    }

    private companion object {
        const val AFTER_MS = 900L
    }
}
