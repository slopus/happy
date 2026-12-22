package com.slopus.happy.ui.memory

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.slopus.happy.memory.MemoryGraph
import com.slopus.happy.memory.MemoryLayout
import com.slopus.happy.ui.connection.RowTile
import com.slopus.happy.ui.theme.HappyTheme
import kotlin.math.max
import kotlin.math.min

/** A class's colour, the same for it everywhere (graph, table, chips, its records' pages): one of home's tile tones. */
object MemoryColors {
    private val tones = listOf(RowTile.Blue, RowTile.Orange, RowTile.Green, RowTile.Purple, RowTile.Teal, RowTile.Red, RowTile.Indigo)

    /** Each class's place among the graph's, most records first ([MemoryGraph.tableClasses]), from the graph last shown. */
    private var ranks by mutableStateOf(emptyMap<String, Int>())

    /** Colours [graph]'s classes by their place in it, so the largest seven never share one; its records' pages keep them. */
    fun learn(graph: MemoryGraph) {
        val next = graph.tableClasses.withIndex().associate { (index, entry) -> entry.first.id to index }
        if (next != ranks) ranks = next
    }

    fun tone(classId: String?): RowTile {
        if (classId == null) return RowTile.Gray
        val rank = ranks[classId] ?: com.slopus.happy.memory.MemoryLayout.stableHash(classId)
        return tones[rank % tones.size]
    }

    fun ink(classId: String?, dark: Boolean): Color = tone(classId).ink(dark)
}

/** The view onto the graph: [scale] graph units to a pixel, and where the graph's origin lies on screen. */
class GraphViewport {
    var scale by mutableFloatStateOf(1f)
    var offset by mutableStateOf(Offset.Zero)
    /** The layout it was last fitted to; a new one is fitted again. */
    var fitted by mutableStateOf<MemoryLayout?>(null)

    fun toGraph(p: Offset) = Offset((p.x - offset.x) / scale, (p.y - offset.y) / scale)

    /** The whole of [layout] in [size] below its top [clear] pixels, centred, with a margin, at most at [maxScale]. */
    fun fit(layout: MemoryLayout, size: IntSize, maxScale: Float, clear: Float = 0f) {
        if (size.width == 0 || size.height == 0) return
        val (l, t, r, b) = layout.bounds.let { listOf(it[0], it[1], it[2], it[3]) }
        val w = max(1f, r - l)
        val h = max(1f, b - t)
        val room = max(1f, size.height - clear)
        scale = min(min(size.width / w, room / h) * 0.88f, maxScale).coerceIn(MIN_SCALE, maxScale)
        offset = Offset(size.width / 2f - (l + w / 2f) * scale, clear + room / 2f - (t + h / 2f) * scale)
        fitted = layout
    }

    fun zoom(by: Float, around: Offset, maxScale: Float) {
        val next = (scale * by).coerceIn(MIN_SCALE, maxScale)
        offset = around - (around - offset) * (next / scale)
        scale = next
    }

    companion object {
        const val MIN_SCALE = 0.05f
    }
}

/**
 * The memory as a graph: every entity a dot in its class's colour (a class
 * a larger, ringed one), links as fine lines (a record's to its class
 * fainter), laid out by [MemoryLayout]. It pans and pinches; a double tap
 * zooms in where it lands. A tap on a dot selects it ([onSelect]), and with
 * a selection everything but it and what it links to fades; a tap on
 * nothing clears it. Classes are always named; the rest are named once
 * zoomed in far enough, the selection and its neighbours always.
 * [highlightClass] fades everything but that class's records.
 */
@Composable
fun MemoryGraphView(
    graph: MemoryGraph,
    layout: MemoryLayout,
    viewport: GraphViewport,
    selected: String?,
    highlightClass: String?,
    onSelect: (String?) -> Unit,
    modifier: Modifier = Modifier,
    /** What lies over the graph's top (the legend): fitting keeps the graph below it. */
    clearTop: Dp = 0.dp,
) {
    val colors = HappyTheme.colors
    val dark = colors.dark
    val density = LocalDensity.current
    val pxPerDp = density.density
    // Graph units are dp: at scale 1 a dot is as wide as its radius in dp says.
    val maxScale = 4f * pxPerDp
    var size by remember { mutableStateOf(IntSize.Zero) }
    LaunchedEffect(layout, size, viewport.fitted) { if (viewport.fitted !== layout) viewport.fit(layout, size, maxScale = 1.6f * pxPerDp, clear = clearTop.value * pxPerDp) }
    val measurer = rememberTextMeasurer(cacheSize = 256)
    // A halo of the ground under each name, so a link passing behind it doesn't cut it.
    val halo = Shadow(colors.grouped.background, blurRadius = 3f * density.density)
    val labelStyle = remember(dark) { TextStyle(fontSize = 11.sp, color = colors.text, shadow = halo) }
    val classLabelStyle = remember(dark) { TextStyle(fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = colors.text, shadow = halo) }
    val nodes = remember(graph, layout) { layout.ids.map { graph.byId[it] } }
    val tints = remember(nodes, dark) { nodes.map { entity -> MemoryColors.ink(if (entity?.isClass == true) entity.id else entity?.primaryClass, dark) } }
    // Edges as two paths in graph units, built once per layout.
    val paths = remember(layout) {
        val plain = Path()
        val toClass = Path()
        var e = 0
        while (e < layout.edges.size) {
            val a = layout.edges[e]
            val b = layout.edges[e + 1]
            val path = if (layout.classEdge[e / 2]) toClass else plain
            path.moveTo(layout.x[a], layout.y[a])
            path.lineTo(layout.x[b], layout.y[b])
            e += 2
        }
        plain to toClass
    }
    val selectedIndex = selected?.let(layout::indexOf) ?: -1
    val near = remember(layout, selectedIndex) { if (selectedIndex >= 0) layout.neighbours(selectedIndex) + selectedIndex else emptySet() }
    // Whose name is placed first where two would meet: the selection, its neighbours, the classes by size, then the rest.
    val byRadius = remember(layout) { (0 until layout.size).sortedByDescending { layout.radius[it] } }
    val labelOrder: (Int, Set<Int>) -> List<Int> = remember(byRadius) {
        { selectedIndex, near -> if (selectedIndex < 0) byRadius else listOf(selectedIndex) + byRadius.filter { it in near && it != selectedIndex } + byRadius.filter { it !in near } }
    }
    val edgeInk = colors.textSecondary
    val ground = colors.grouped.background
    Box(
        modifier
            .fillMaxSize()
            .background(ground)
            .onSizeChanged { size = it }
            .pointerInput(layout) {
                detectTransformGestures { centroid, pan, zoom, _ ->
                    viewport.zoom(zoom, centroid, maxScale)
                    viewport.offset += pan
                }
            }
            .pointerInput(layout, onSelect) {
                detectTapGestures(
                    onTap = { p ->
                        val at = viewport.toGraph(p)
                        val hit = layout.hit(at.x, at.y, slop = 14f * pxPerDp / viewport.scale)
                        onSelect(if (hit >= 0) layout.ids[hit] else null)
                    },
                    onDoubleTap = { p -> viewport.zoom(2f, p, maxScale) },
                )
            }
            .testTag(MemoryTags.GRAPH),
    ) {
        Canvas(Modifier.fillMaxSize()) {
            val scale = viewport.scale
            val offset = viewport.offset
            val focus = selectedIndex >= 0 || highlightClass != null
            fun lit(i: Int): Boolean = when {
                selectedIndex >= 0 -> i in near
                highlightClass != null -> nodes[i]?.let { it.id == highlightClass || highlightClass in it.classes } == true
                else -> true
            }
            withTransform({
                translate(offset.x, offset.y)
                scale(scale, scale, Offset.Zero)
            }) {
                val hair = 1f / scale
                drawPath(paths.second, edgeInk.copy(alpha = if (focus) 0.06f else 0.14f), style = Stroke(width = hair))
                drawPath(paths.first, edgeInk.copy(alpha = if (focus) 0.1f else 0.32f), style = Stroke(width = hair * 1.2f))
                // The selection's own links, drawn again over the rest.
                if (selectedIndex >= 0) {
                    var e = 0
                    while (e < layout.edges.size) {
                        val a = layout.edges[e]
                        val b = layout.edges[e + 1]
                        if (a == selectedIndex || b == selectedIndex) {
                            drawLine(tints[selectedIndex].copy(alpha = 0.7f), Offset(layout.x[a], layout.y[a]), Offset(layout.x[b], layout.y[b]), strokeWidth = 1.6f / scale)
                        }
                        e += 2
                    }
                }
                for (i in 0 until layout.size) {
                    val entity = nodes[i]
                    val center = Offset(layout.x[i], layout.y[i])
                    val r = layout.radius[i]
                    val alpha = if (lit(i)) 1f else 0.18f
                    val tint = tints[i]
                    if (entity?.isClass == true) {
                        drawCircle(tint.copy(alpha = 0.22f * alpha), r, center)
                        drawCircle(tint.copy(alpha = alpha), r, center, style = Stroke(width = 2f))
                        drawCircle(tint.copy(alpha = alpha), r * 0.36f, center)
                    } else {
                        drawCircle(ground.copy(alpha = alpha), r + 1.2f, center)
                        drawCircle(tint.copy(alpha = alpha * if (entity?.disabled == true) 0.45f else 0.92f), r, center)
                    }
                    if (i == selectedIndex) drawCircle(tint, r + 4f, center, style = Stroke(width = 2f))
                }
            }
            // Names, in screen units so they stay legible at any zoom: the selection's first, then
            // the classes, largest first, then the rest; a name that would cross one already drawn is left out.
            val many = scale >= 1.25f * pxPerDp
            val placed = ArrayList<Rect>()
            val gap = 2f * pxPerDp
            var drawn = 0
            for (i in labelOrder(selectedIndex, near)) {
                val entity = nodes[i] ?: continue
                val important = entity.isClass || i in near
                if (!important && !(many && lit(i))) continue
                if (!important && drawn > LABELS) continue
                val x = layout.x[i] * scale + offset.x
                val y = (layout.y[i] + layout.radius[i]) * scale + offset.y + 3f * pxPerDp
                if (x < -100 || x > this.size.width + 100 || y < -20 || y > this.size.height + 20) continue
                val style = if (entity.isClass) classLabelStyle else labelStyle
                val text = measurer.measure(
                    entity.label, style.copy(color = style.color.copy(alpha = if (lit(i)) 1f else 0.35f)),
                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                    constraints = Constraints(maxWidth = (140 * pxPerDp).toInt()),
                )
                // Held inside the canvas, so a name at its edge isn't cut.
                val left = (x - text.size.width / 2f).coerceIn(gap, max(gap, this.size.width - text.size.width - gap))
                val box = Rect(left, y, left + text.size.width, y + text.size.height)
                if (placed.any { it.inflate(gap).overlaps(box) }) continue
                placed += box
                drawText(text, topLeft = box.topLeft)
                drawn++
            }
        }
    }
}

/** The most names drawn at once beside the classes and the selection's. */
private const val LABELS = 160
