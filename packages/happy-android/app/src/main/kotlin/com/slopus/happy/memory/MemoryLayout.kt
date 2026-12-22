package com.slopus.happy.memory

import androidx.compose.runtime.Immutable
import kotlin.math.PI
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Where each of a graph's entities stands, in the graph's own units (one
 * is a dp at scale 1): [x] and [y] its centre, [radius] its dot. [edges]
 * are the drawn links as pairs of indices, [classEdge] whether each is a
 * record's link to its class (drawn fainter).
 */
@Immutable
class MemoryLayout(
    val ids: List<String>,
    val x: FloatArray,
    val y: FloatArray,
    val radius: FloatArray,
    val edges: IntArray,
    val classEdge: BooleanArray,
) {
    val size: Int get() = ids.size
    private val index = ids.withIndex().associate { (i, id) -> id to i }
    fun indexOf(id: String): Int = index[id] ?: -1

    /** The box every dot fits in: left, top, right, bottom. */
    val bounds: FloatArray by lazy {
        if (size == 0) return@lazy floatArrayOf(-1f, -1f, 1f, 1f)
        var l = Float.MAX_VALUE; var t = Float.MAX_VALUE; var r = -Float.MAX_VALUE; var b = -Float.MAX_VALUE
        for (i in 0 until size) {
            l = min(l, x[i] - radius[i]); t = min(t, y[i] - radius[i])
            r = max(r, x[i] + radius[i]); b = max(b, y[i] + radius[i])
        }
        floatArrayOf(l, t, r, b)
    }

    /** The dot nearest ([x], [y]) within [slop] of its edge, or -1. */
    fun hit(px: Float, py: Float, slop: Float): Int {
        var best = -1
        var bestDistance = Float.MAX_VALUE
        for (i in 0 until size) {
            val dx = x[i] - px
            val dy = y[i] - py
            val d = sqrt(dx * dx + dy * dy) - radius[i]
            if (d < slop && d < bestDistance) {
                best = i
                bestDistance = d
            }
        }
        return best
    }

    /** The indices linked to [i] either way. */
    fun neighbours(i: Int): Set<Int> {
        val out = HashSet<Int>()
        var e = 0
        while (e < edges.size) {
            if (edges[e] == i) out += edges[e + 1] else if (edges[e + 1] == i) out += edges[e]
            e += 2
        }
        return out
    }

    companion object {
        /** The ideal length of a link. */
        const val SPRING = 42f

        /** The most classes held apart from each other (each pair is met every step). */
        private const val MAX_CLASSES_APART = 120

        /**
         * A calm, deterministic layout of [graph] (the same graph always
         * lands the same way): each class on a ring, its records started
         * around it, then a force layout (Fruchterman and Reingold's, its
         * repulsion read from a grid so it stays near linear) settles them,
         * cooling to rest. Classes are larger dots, the more records the larger.
         * Last it is turned so its long side runs the way the screen's does
         * ([tall]: down a phone held upright).
         */
        fun of(graph: MemoryGraph, iterations: Int = 260, tall: Boolean = true): MemoryLayout {
            val entities = graph.entities
            val n = entities.size
            val ids = entities.map { it.id }
            val index = HashMap<String, Int>(n * 2)
            ids.forEachIndexed { i, id -> index[id] = i }
            // Each pair linked once, whichever way and however often.
            val pairs = LinkedHashMap<Long, Boolean>()
            for (link in graph.links) {
                val a = index[link.subjectId] ?: continue
                val b = index[link.objectId ?: continue] ?: continue
                val key = min(a, b).toLong() shl 32 or max(a, b).toLong()
                pairs[key] = (pairs[key] ?: true) && link.predicateId == Memory.CLASS
            }
            val edges = IntArray(pairs.size * 2)
            val classEdge = BooleanArray(pairs.size)
            val degree = IntArray(n)
            pairs.entries.forEachIndexed { e, (key, isClass) ->
                val a = (key shr 32).toInt()
                val b = (key and 0xffffffffL).toInt()
                edges[e * 2] = a; edges[e * 2 + 1] = b
                classEdge[e] = isClass
                degree[a]++; degree[b]++
            }
            val records = HashMap<String, Int>()
            for (entity in entities) entity.primaryClass?.let { records[it] = (records[it] ?: 0) + 1 }
            val radius = FloatArray(n) { i ->
                val entity = entities[i]
                if (entity.isClass) 9f + min(9f, sqrt((records[entity.id] ?: 0).toFloat()) * 1.4f)
                else 4.5f + min(3.5f, sqrt(degree[i].toFloat()) * 0.9f)
            }
            val x = FloatArray(n)
            val y = FloatArray(n)
            // Classes on a ring, most records first; their records spiral out from them.
            val classes = entities.withIndex().filter { it.value.isClass }.sortedByDescending { records[it.value.id] ?: 0 }
            val ring = SPRING * 2.2f * sqrt(max(1, classes.size).toFloat())
            val home = HashMap<String, Pair<Float, Float>>()
            classes.forEachIndexed { k, (i, entity) ->
                val angle = 2 * PI * k / max(1, classes.size) - PI / 2
                x[i] = (ring * cos(angle)).toFloat(); y[i] = (ring * sin(angle)).toFloat()
                home[entity.id] = x[i] to y[i]
            }
            val placed = HashMap<String, Int>()
            for (i in 0 until n) {
                val entity = entities[i]
                if (entity.isClass) continue
                val anchor = entity.primaryClass
                val (cx, cy) = anchor?.let(home::get) ?: (0f to 0f)
                val k = (placed[anchor.orEmpty()] ?: 0).also { placed[anchor.orEmpty()] = it + 1 }
                // A golden-angle spiral, so a class's records start evenly around it.
                val r = SPRING * 0.6f * sqrt(k + 1f)
                val a = k * 2.39996323 + (stableHash(entity.id) % 360) * PI / 180 * 0.15
                x[i] = cx + (r * cos(a)).toFloat(); y[i] = cy + (r * sin(a)).toFloat()
            }
            val classIndices = classes.map { it.index }.take(MAX_CLASSES_APART).toIntArray()
            settle(x, y, radius, edges, classEdge, classIndices, iterations)
            orient(x, y, tall)
            return MemoryLayout(ids, x, y, radius, edges, classEdge)
        }

        /**
         * Turns the layout about its middle so its principal axis (the line
         * its dots spread most along) is upright when [tall], level when not.
         */
        private fun orient(x: FloatArray, y: FloatArray, tall: Boolean) {
            val n = x.size
            if (n < 3) return
            val mx = x.average().toFloat()
            val my = y.average().toFloat()
            var sxx = 0.0; var syy = 0.0; var sxy = 0.0
            for (i in 0 until n) {
                val dx = (x[i] - mx).toDouble(); val dy = (y[i] - my).toDouble()
                sxx += dx * dx; syy += dy * dy; sxy += dx * dy
            }
            val axis = 0.5 * atan2(2 * sxy, sxx - syy)
            val turn = (if (tall) PI / 2 else 0.0) - axis
            val c = cos(turn).toFloat()
            val s = sin(turn).toFloat()
            for (i in 0 until n) {
                val dx = x[i] - mx; val dy = y[i] - my
                x[i] = dx * c - dy * s
                y[i] = dx * s + dy * c
            }
        }

        private fun settle(x: FloatArray, y: FloatArray, radius: FloatArray, edges: IntArray, classEdge: BooleanArray, classIndices: IntArray, iterations: Int) {
            val n = x.size
            if (n < 2) return
            val k = SPRING
            val k2 = k * k
            val cell = k * 2.5f
            val dx = FloatArray(n)
            val dy = FloatArray(n)
            var temperature = k * 3f
            val cool = temperature / (iterations + 1)
            val grid = HashMap<Long, MutableList<Int>>()
            repeat(iterations) {
                dx.fill(0f); dy.fill(0f)
                grid.clear()
                for (i in 0 until n) grid.getOrPut(cellKey(floor(x[i] / cell).toInt(), floor(y[i] / cell).toInt())) { ArrayList(4) } += i
                // Repulsion from the dots in this cell and the eight around it.
                // Each dot is pushed by the others alone; the pair is met again from the other's side.
                for ((key, members) in grid) {
                    val cx = (key shr 32).toInt()
                    val cy = key.toInt()
                    for (ox in -1..1) for (oy in -1..1) {
                        val others = grid[cellKey(cx + ox, cy + oy)] ?: continue
                        for (i in members) for (j in others) {
                            if (i == j) continue
                            var ddx = x[i] - x[j]
                            var ddy = y[i] - y[j]
                            var d2 = ddx * ddx + ddy * ddy
                            if (d2 < 0.01f) {
                                // Two dots on one spot part along a direction their indices pick.
                                ddx = if (i < j) 0.1f else -0.1f
                                ddy = 0f
                                d2 = 0.01f
                            }
                            val room = radius[i] + radius[j] + 6f
                            val force = k2 / d2 * (if (d2 < room * room) 3f else 1f)
                            dx[i] += ddx * force; dy[i] += ddy * force
                        }
                    }
                }
                // Classes keep well apart, past the grid's reach too, so each gathers its records in its own room.
                for (a in classIndices) for (b in classIndices) {
                    if (a == b) continue
                    val ddx = x[a] - x[b]
                    val ddy = y[a] - y[b]
                    val d2 = (ddx * ddx + ddy * ddy).coerceAtLeast(0.01f)
                    val force = k2 * 3f / d2
                    dx[a] += ddx * force; dy[a] += ddy * force
                }
                // Links pull their ends together; a record's link to its class a little less.
                var e = 0
                while (e < edges.size) {
                    val a = edges[e]
                    val b = edges[e + 1]
                    val ddx = x[a] - x[b]
                    val ddy = y[a] - y[b]
                    val d = sqrt(ddx * ddx + ddy * ddy).coerceAtLeast(0.01f)
                    val pull = d / k * (if (classEdge[e / 2]) 0.6f else 1f)
                    dx[a] -= ddx * pull; dy[a] -= ddy * pull
                    dx[b] += ddx * pull; dy[b] += ddy * pull
                    e += 2
                }
                // A gentle pull to the middle keeps islands from drifting off.
                for (i in 0 until n) {
                    dx[i] -= x[i] * 0.012f
                    dy[i] -= y[i] * 0.012f
                    val length = sqrt(dx[i] * dx[i] + dy[i] * dy[i])
                    if (length > 0f) {
                        val step = min(length, temperature) / length
                        x[i] += dx[i] * step
                        y[i] += dy[i] * step
                    }
                }
                temperature = max(0.5f, temperature - cool)
            }
        }

        private fun cellKey(cx: Int, cy: Int): Long = cx.toLong() shl 32 or (cy.toLong() and 0xffffffffL)

        /** A non-negative hash of [s] that is the same on every run (FNV-1a). */
        fun stableHash(s: String): Int {
            var h = 0x811c9dc5.toInt()
            for (c in s) {
                h = h xor c.code
                h *= 0x01000193
            }
            return h and Int.MAX_VALUE
        }
    }
}
