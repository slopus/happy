package com.slopus.happy.automata

import androidx.compose.runtime.Immutable
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

/*
 * The geometry of an automaton's canvas, pure so it is tested on the JVM
 * (iOS's `AutomatonCanvasLayout` and `CanvasCamera`, desktop's
 * `canvasArrowGeometry.ts`): 24-dp units around the card at the origin,
 * arrows between grid points on their borders, and the camera that pans and
 * zooms over it all. Canvas dp are the grid at 100%; the screen is
 * `camera.screen(p)`, applied as one transform on the layer that holds every
 * widget, so a pan or a pinch lays nothing out again.
 */

/** A point or a direction, in dp. */
@Immutable
data class CanvasXY(val x: Float, val y: Float)

/** A box, in dp. */
@Immutable
data class CanvasBox(val x: Float, val y: Float, val w: Float, val h: Float) {
    val right: Float get() = x + w
    val bottom: Float get() = y + h
    val centre: CanvasXY get() = CanvasXY(x + w / 2, y + h / 2)

    fun union(other: CanvasBox): CanvasBox {
        val l = min(x, other.x)
        val t = min(y, other.y)
        return CanvasBox(l, t, max(right, other.right) - l, max(bottom, other.bottom) - t)
    }
}

/** An arrow's route: where it starts, its segments, its label's point, and the way a head points at each end. */
@Immutable
data class ArrowRoute(
    val start: CanvasXY,
    val segments: List<Segment>,
    val middle: CanvasXY,
    /** The way a head at the start points: back out of the route, into its anchor. */
    val startDirection: CanvasXY,
    /** The way a head at the end points: into its anchor. */
    val endDirection: CanvasXY,
) {
    sealed interface Segment {
        data class Line(val to: CanvasXY) : Segment
        data class Curve(val c1: CanvasXY, val c2: CanvasXY, val to: CanvasXY) : Segment
    }

    val end: CanvasXY get() = when (val last = segments.lastOrNull()) {
        is Segment.Line -> last.to
        is Segment.Curve -> last.to
        null -> start
    }
}

object CanvasGeometry {
    /** One grid unit at 100%, in dp: the dotted grid's pitch. */
    const val UNIT = 24f
    /** The automaton's own card: the canvas's origin, 12 by 16 units. */
    val BASE = GridRect(0, 0, 12, 16)
    const val BASE_ID = "base"
    const val MIN_SCALE = 0.1f
    const val MAX_SCALE = 2f
    /** Fitting everything never zooms in past 100%. */
    const val FIT_MAX_SCALE = 1f
    /** Room kept around what a fit or a focus shows, in screen dp. */
    const val FIT_PADDING = 24f
    /** How far an elbow runs straight out of a side before it turns. */
    private const val ELBOW_STUB = 24f

    fun box(rect: GridRect) = CanvasBox(rect.x * UNIT, rect.y * UNIT, rect.w * UNIT, rect.h * UNIT)

    /** Everything on the canvas, the card included. */
    fun bounds(rects: List<GridRect>): CanvasBox = rects.fold(box(BASE)) { all, rect -> all.union(box(rect)) }

    fun normal(side: CanvasSide) = when (side) {
        CanvasSide.Top -> CanvasXY(0f, -1f)
        CanvasSide.Right -> CanvasXY(1f, 0f)
        CanvasSide.Bottom -> CanvasXY(0f, 1f)
        CanvasSide.Left -> CanvasXY(-1f, 0f)
    }

    /** Where an anchor stands: `index` units along its side from the widget's top-left corner, on its edge. */
    fun anchor(rect: GridRect, side: CanvasSide, index: Int): CanvasXY = when (side) {
        CanvasSide.Top -> CanvasXY((rect.x + index) * UNIT, rect.y * UNIT)
        CanvasSide.Bottom -> CanvasXY((rect.x + index) * UNIT, (rect.y + rect.h) * UNIT)
        CanvasSide.Left -> CanvasXY(rect.x * UNIT, (rect.y + index) * UNIT)
        CanvasSide.Right -> CanvasXY((rect.x + rect.w) * UNIT, (rect.y + index) * UNIT)
    }

    /** An arrow's route between two anchors by its shape: straight, an orthogonal elbow square to both sides, or a cubic. */
    fun route(shape: ArrowShape, from: CanvasXY, fromSide: CanvasSide, to: CanvasXY, toSide: CanvasSide): ArrowRoute {
        val out = normal(fromSide)
        val into = normal(toSide)
        return when (shape) {
            ArrowShape.Straight -> ArrowRoute(
                from, listOf(ArrowRoute.Segment.Line(to)), CanvasXY((from.x + to.x) / 2, (from.y + to.y) / 2),
                direction(to, from), direction(from, to),
            )
            ArrowShape.Curved -> {
                val reach = min(max(hypot(to.x - from.x, to.y - from.y) * 0.4f, UNIT), UNIT * 8)
                val c1 = CanvasXY(from.x + out.x * reach, from.y + out.y * reach)
                val c2 = CanvasXY(to.x + into.x * reach, to.y + into.y * reach)
                // A cubic's point at t = ½.
                val middle = CanvasXY((from.x + 3 * c1.x + 3 * c2.x + to.x) / 8, (from.y + 3 * c1.y + 3 * c2.y + to.y) / 8)
                ArrowRoute(from, listOf(ArrowRoute.Segment.Curve(c1, c2, to)), middle, CanvasXY(-out.x, -out.y), CanvasXY(-into.x, -into.y))
            }
            ArrowShape.Elbow -> {
                val points = elbowPoints(from, out, to, into)
                ArrowRoute(from, points.drop(1).map { ArrowRoute.Segment.Line(it) }, polylineMiddle(points), CanvasXY(-out.x, -out.y), CanvasXY(-into.x, -into.y))
            }
        }
    }

    /** Desktop's elbow: always six points, so a route that moves glides rather than jumps. */
    internal fun elbowPoints(from: CanvasXY, out: CanvasXY, to: CanvasXY, into: CanvasXY): List<CanvasXY> {
        val a = CanvasXY(from.x + out.x * ELBOW_STUB, from.y + out.y * ELBOW_STUB)
        val b = CanvasXY(to.x + into.x * ELBOW_STUB, to.y + into.y * ELBOW_STUB)
        val horizontalOut = out.x != 0f
        val horizontalIn = into.x != 0f
        val corners = when {
            horizontalOut && horizontalIn -> ((a.x + b.x) / 2).let { mx -> listOf(CanvasXY(mx, a.y), CanvasXY(mx, b.y)) }
            !horizontalOut && !horizontalIn -> ((a.y + b.y) / 2).let { my -> listOf(CanvasXY(a.x, my), CanvasXY(b.x, my)) }
            horizontalOut -> CanvasXY(b.x, a.y).let { listOf(it, it) }
            else -> CanvasXY(a.x, b.y).let { listOf(it, it) }
        }
        return listOf(from, a) + corners + listOf(b, to)
    }

    /** The point halfway along a polyline, by length. */
    internal fun polylineMiddle(points: List<CanvasXY>): CanvasXY {
        val lengths = points.zipWithNext { p, q -> hypot(q.x - p.x, q.y - p.y) }
        var rest = lengths.sum() / 2
        lengths.forEachIndexed { i, length ->
            if (rest <= length && length > 0) {
                val p = points[i]
                val q = points[i + 1]
                val t = rest / length
                return CanvasXY(p.x + (q.x - p.x) * t, p.y + (q.y - p.y) * t)
            }
            rest -= length
        }
        return points.last()
    }

    private fun direction(from: CanvasXY, to: CanvasXY): CanvasXY {
        val length = hypot(to.x - from.x, to.y - from.y)
        return if (length == 0f) CanvasXY(1f, 0f) else CanvasXY((to.x - from.x) / length, (to.y - from.y) / length)
    }

    /** An arrowhead's three corners: its tip on the anchor, pointing along [direction], sized by the line's width. */
    fun head(tip: CanvasXY, direction: CanvasXY, width: Int): List<CanvasXY> {
        val length = 6 + width * 2f
        val half = 3 + width.toFloat()
        val back = CanvasXY(tip.x - direction.x * length, tip.y - direction.y * length)
        val side = CanvasXY(-direction.y * half, direction.x * half)
        return listOf(tip, CanvasXY(back.x + side.x, back.y + side.y), CanvasXY(back.x - side.x, back.y - side.y))
    }

    /** A line style's dashes and gaps, in dp; empty for solid. */
    fun dashes(line: ArrowLine, width: Int): FloatArray = when (line) {
        ArrowLine.Solid -> FloatArray(0)
        ArrowLine.Dashed -> floatArrayOf(width * 4f, width * 3f)
        ArrowLine.Dotted -> floatArrayOf(0.01f, width * 2.5f)
    }

    /** The grid's pitch: a unit, doubled while its dots would crowd closer than 12 dp on screen. */
    fun gridPitch(scale: Float): Float {
        var pitch = UNIT
        while (pitch * scale < 12f) pitch *= 2
        return pitch
    }
}

/** Where the canvas is seen from: a canvas point `p` is at `p * scale + offset` on screen (dp). */
@Immutable
data class CanvasCamera(val scale: Float = 1f, val offset: CanvasXY = CanvasXY(0f, 0f)) {
    fun screen(p: CanvasXY) = CanvasXY(p.x * scale + offset.x, p.y * scale + offset.y)
    fun canvas(p: CanvasXY) = CanvasXY((p.x - offset.x) / scale, (p.y - offset.y) / scale)

    fun panned(dx: Float, dy: Float) = copy(offset = CanvasXY(offset.x + dx, offset.y + dy))

    /** Zoomed by [factor] about a screen point, which stays where it is; the scale kept within the canvas's limits. */
    fun zoomed(factor: Float, around: CanvasXY): CanvasCamera {
        val next = (scale * factor).coerceIn(CanvasGeometry.MIN_SCALE, CanvasGeometry.MAX_SCALE)
        val p = canvas(around)
        return CanvasCamera(next, CanvasXY(around.x - p.x * next, around.y - p.y * next))
    }

    companion object {
        /**
         * The camera that shows [box] whole and centred in a viewport of [width] × [height] less the insets,
         * with [CanvasGeometry.FIT_PADDING] around it, at no more than [maxScale].
         */
        fun showing(
            box: CanvasBox, width: Float, height: Float,
            top: Float = 0f, bottom: Float = 0f, left: Float = 0f, right: Float = 0f,
            maxScale: Float = CanvasGeometry.FIT_MAX_SCALE,
        ): CanvasCamera {
            val padding = CanvasGeometry.FIT_PADDING
            val roomW = max(1f, width - left - right - padding * 2)
            val roomH = max(1f, height - top - bottom - padding * 2)
            val fit = min(roomW / max(1f, box.w), roomH / max(1f, box.h))
            val scale = fit.coerceIn(CanvasGeometry.MIN_SCALE, maxScale)
            val cx = left + (width - left - right) / 2
            val cy = top + (height - top - bottom) / 2
            return CanvasCamera(scale, CanvasXY(cx - box.centre.x * scale, cy - box.centre.y * scale))
        }

        /** What a double tap fits: everything. */
        fun fitting(rects: List<GridRect>, width: Float, height: Float, top: Float = 0f, bottom: Float = 0f) =
            showing(CanvasGeometry.bounds(rects), width, height, top, bottom)

        /** One widget (or the card) centred, at 100% where it fits: recentring, and gliding to a form. */
        fun focusing(rect: GridRect, width: Float, height: Float, top: Float = 0f, bottom: Float = 0f) =
            showing(CanvasGeometry.box(rect), width, height, top, bottom)
    }
}
