package com.slopus.happy.ui.messaging

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.chat.DeliveryTags
import com.slopus.happy.ui.chat.MessageTags
import com.slopus.happy.ui.conversation.LocalNow
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

/**
 * Where a bubble's words stand in it, judged by their ink in the pixels
 * drawn and not by layout boxes (PeerSpec's "Ink"):
 *
 * - **L**: the bubble's left edge to the words' leftmost ink.
 * - **R**: the rightmost ink (the time, or the mark after it) to the bubble's right edge.
 * - **T**: the bubble's top to the top of the first line's capitals (the name's, where it opens with one).
 * - **B**: the last baseline (the words' or the time's, whichever is lower) to the bubble's foot.
 *
 * T and B are equal to half a dp, L and R to one (the first letter's own
 * side bearing is in L), and the two pairs are within 2 of each other; a time on the words' last line stands on their baseline.
 * With HAPPY_SHOTS_DIR set it writes the numbers and magnified, marked
 * crops there.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BubbleInkTest {
    @get:Rule val rule = createComposeRule()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)

    /** Roboto's capitals over its em. */
    private val capShare = 1456f / 2048f

    private class Ink(
        val what: String, val box: Rect,
        val left: Int, val right: Int, val capTop: Float, val baseline: Float, val textBaseline: Float?, val timeBaseline: Float?,
        val inline: Boolean, val flat: Boolean,
    ) {
        fun l(d: Float) = (left - box.left) / d
        fun r(d: Float) = (box.right - right) / d
        fun t(d: Float) = (capTop - box.top) / d
        fun b(d: Float) = (box.bottom - baseline) / d
    }

    private fun diff(a: Int, b: Int): Int = max(max(abs((a shr 16 and 255) - (b shr 16 and 255)), abs((a shr 8 and 255) - (b shr 8 and 255))), abs((a and 255) - (b and 255)))

    private fun rect(id: String, tag: String): Rect? =
        rule.onAllNodes(hasTestTag(tag) and hasAnyAncestor(hasTestTag(ChannelTags.message(id))), useUnmergedTree = true).fetchSemanticsNodes().firstOrNull()?.boundsInRoot?.let {
            Rect(it.left.toInt(), it.top.toInt(), kotlin.math.ceil(it.right).toInt(), kotlin.math.ceil(it.bottom).toInt())
        }

    /** The rows of [area] that hold [ink], as bands a gap of [gap] rows or more apart. */
    private fun bands(area: Rect, gap: Int, ink: (Int, Int) -> Boolean): List<IntRange> {
        val out = ArrayList<IntRange>()
        var start = -1
        var last = -1
        for (y in area.top until area.bottom) {
            if ((area.left until area.right).any { ink(it, y) }) {
                if (start >= 0 && y - last > gap) { out += start..last; start = y }
                if (start < 0) start = y
                last = y
            }
        }
        if (start >= 0) out += start..last
        return out
    }

    /**
     * The baseline of the line in [rows]: where most of its columns' ink ends, or with [share]
     * the lowest row that ends that share of them. A time is too short for the most: in
     * "4:46 PM" the 4s' bars and the P's bowl end more columns than its feet do.
     */
    private fun baseline(area: Rect, rows: IntRange, ink: (Int, Int) -> Boolean, share: Float? = null): Float {
        val ends = HashMap<Int, Int>()
        for (x in area.left until area.right) {
            val end = rows.lastOrNull { ink(x, it) } ?: continue
            ends[end] = (ends[end] ?: 0) + 1
        }
        if (share != null) return ends.filter { it.value >= share * ends.values.sum() }.maxOf { it.key } + 1f
        return ends.maxByOrNull { it.value }!!.key + 1f
    }

    private fun measure(shot: Bitmap, id: String, what: String, named: Boolean, d: Float): Ink {
        val box = rect(id, MessageTags.USER_BUBBLE)!!
        val time = rect(id, DeliveryTags.TIME)!!
        val mark = rect(id, DeliveryTags.MARK)
        val name = if (named) rect(id, MessageTags.USER_AUTHOR) else null
        val fill = shot.getPixel(box.left + (4 * d).toInt(), (box.top + box.bottom) / 2)
        // Inside the bubble's shape, clear of its edge and its corners (16 round at most).
        val inset = 1.5f * d
        val radius = 16 * d - inset
        fun inside(x: Int, y: Int): Boolean {
            val l = box.left + inset; val r = box.right - inset; val t = box.top + inset; val b = box.bottom - inset
            if (x < l || x >= r || y < t || y >= b) return false
            val cx = if (x < l + radius) l + radius else if (x > r - radius) r - radius else return true
            val cy = if (y < t + radius) t + radius else if (y > b - radius) b - radius else return true
            return sqrt((x - cx) * (x - cx) + (y - cy) * (y - cy)) <= radius
        }
        fun inker(area: Rect, except: List<Rect>): (Int, Int) -> Boolean {
            var most = 0
            for (y in area.top until area.bottom) for (x in area.left until area.right) if (inside(x, y) && except.none { it.contains(x, y) }) most = max(most, diff(shot.getPixel(x, y), fill))
            val limit = most / 2
            return { x, y -> inside(x, y) && area.contains(x, y) && except.none { it.contains(x, y) } && limit > 8 && diff(shot.getPixel(x, y), fill) > limit }
        }
        fun extent(area: Rect, ink: (Int, Int) -> Boolean): IntRange? {
            var lo = Int.MAX_VALUE; var hi = -1
            for (y in area.top until area.bottom) for (x in area.left until area.right) if (ink(x, y)) { lo = min(lo, x); hi = max(hi, x) }
            return if (hi < 0) null else lo..hi
        }
        // The status: the time's box and the mark's, and what is between them.
        val status = Rect(time.left, min(time.top, mark?.top ?: time.top), max(time.right, mark?.right ?: time.right), max(time.bottom, mark?.bottom ?: time.bottom))
        val wordsInk = inker(box, listOfNotNull(status, name))
        val words = extent(box, wordsInk)!!
        val lines = bands(box, (2 * d).toInt(), wordsInk)
        val flat = what != "emoji"
        val cap = 16 * d * capShare
        val firstBase = if (flat) baseline(box, lines.first(), wordsInk) else lines.first().last + 1f
        val lastBase = if (flat) baseline(box, lines.last(), wordsInk) else lines.last().last + 1f
        val timeInk = inker(time, emptyList())
        val timeBase = baseline(time, bands(time, d.toInt(), timeInk).last(), timeInk, share = 0.2f)
        val statusInk = inker(status, emptyList())
        val statusEnd = extent(status, statusInk)!!
        val capTop = if (name != null) {
            val nameInk = inker(name, emptyList())
            baseline(name, bands(name, d.toInt(), nameInk).last().let { it.first..min(it.last, it.first + (12 * d).toInt()) }, nameInk) - 13 * d * capShare
        } else if (flat) firstBase - cap else lines.first().first.toFloat()
        // Whether the time shares the words' last line.
        val inline = abs(timeBase - lastBase) < 4 * d
        return Ink(what, box, min(words.first, if (name != null) extent(name, inker(name, emptyList()))!!.first else words.first), max(words.last, statusEnd.last) + 1, capTop, max(lastBase, timeBase), lastBase, timeBase, inline, flat)
    }

    /** [ink]'s bubble enlarged [scale] times, its four measures marked and written under it. */
    private fun crop(shot: Bitmap, ink: Ink, d: Float, scale: Int): Bitmap {
        val pad = (5 * d).toInt()
        val src = Rect(max(0, ink.box.left - pad), max(0, ink.box.top - pad), min(shot.width, ink.box.right + pad), min(shot.height, ink.box.bottom + pad))
        val footer = 46
        val out = Bitmap.createBitmap(max(src.width() * scale, 620), src.height() * scale + footer, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(out)
        canvas.drawColor(0xFF202124.toInt())
        canvas.drawBitmap(shot, src, Rect(0, 0, src.width() * scale, src.height() * scale), Paint().apply { isFilterBitmap = false })
        fun x(px: Float) = (px - src.left) * scale
        fun y(px: Float) = (px - src.top) * scale
        val edge = Paint().apply { color = 0xFFFF2D95.toInt(); strokeWidth = 2f }
        val mark = Paint().apply { color = 0xFF00E0A0.toInt(); strokeWidth = 2f }
        val w = src.width() * scale.toFloat()
        val h = src.height() * scale.toFloat()
        // The bubble's edges, then the ink's.
        for (v in listOf(ink.box.left, ink.box.right)) canvas.drawLine(x(v.toFloat()), 0f, x(v.toFloat()), h, edge)
        for (v in listOf(ink.box.top, ink.box.bottom)) canvas.drawLine(0f, y(v.toFloat()), w, y(v.toFloat()), edge)
        canvas.drawLine(x(ink.left.toFloat()), 0f, x(ink.left.toFloat()), h, mark)
        canvas.drawLine(x(ink.right.toFloat()), 0f, x(ink.right.toFloat()), h, mark)
        canvas.drawLine(0f, y(ink.capTop), w, y(ink.capTop), mark)
        canvas.drawLine(0f, y(ink.baseline), w, y(ink.baseline), mark)
        val text = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFFFFFFFF.toInt(); textSize = 26f }
        canvas.drawText("%s   L %.2f   R %.2f   T %.2f   B %.2f   (%.1f high)".format(ink.what, ink.l(d), ink.r(d), ink.t(d), ink.b(d), ink.box.height() / d), 10f, h + 32f, text)
        return out
    }

    private fun sheet(name: String, crops: List<Bitmap>) {
        val out = Bitmap.createBitmap(crops.maxOf { it.width }, crops.sumOf { it.height + 12 }, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(out)
        canvas.drawColor(0xFF202124.toInt())
        var y = 0
        for (c in crops) { canvas.drawBitmap(c, 0f, y.toFloat(), null); y += c.height + 12 }
        File(dir, "$name.png").outputStream().use { out.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun run(dark: Boolean) {
        val d = rule.density.density
        val log = dir?.let { it.mkdirs(); File(it, "ink-${if (dark) "dark" else "light"}.txt").also { f -> f.writeText("") } }
        val shown = androidx.compose.runtime.mutableStateOf(MessagingFixtures.ink(true))
        rule.setHappyContent(dark) {
            CompositionLocalProvider(LocalNow provides { MessagingFixtures.NOW }) {
                androidx.compose.runtime.key(shown.value) { ChannelScreen(shown.value, MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions()) }
            }
        }
        val failures = ArrayList<String>()
        for ((side, view) in listOf("own" to MessagingFixtures.ink(true), "incoming" to MessagingFixtures.ink(false), "incoming, named" to MessagingFixtures.inkNamed)) {
            rule.runOnIdle { shown.value = view }
            rule.waitForIdle()
            val shot = rule.onRoot().captureToImage().asAndroidBitmap()
            val named = side.endsWith("named")
            val inks = view.messages.mapIndexed { i, m -> measure(shot, m.id, if (named) "name" else MessagingFixtures.inkSpecimens[i].first, named, d) }
            log?.appendText("$side\n" + inks.joinToString("") {
                "  %-22s L %5.2f  R %5.2f  T %5.2f  B %5.2f  high %5.1f  wide %6.1f  time %s%s\n".format(
                    it.what, it.l(d), it.r(d), it.t(d), it.b(d), it.box.height() / d, it.box.width() / d,
                    if (it.inline) "on the last line, %+.2f from its baseline".format((it.timeBaseline!! - it.textBaseline!!) / d) else "on its own line",
                    if (it.flat) "" else "  (ink, not capitals and baseline)",
                )
            })
            if (dir != null) sheet("ink-${side.replace(", ", "-")}-${if (dark) "dark" else "light"}", inks.map { crop(shot, it, d, if (it.box.width() / d > 150) 2 else 4) })
            for (it in inks) {
                val at = "$side, ${it.what}"
                if (it.flat) {
                    if (abs(it.t(d) - it.b(d)) > 0.5f) failures += "$at: T %.2f, B %.2f".format(it.t(d), it.b(d))
                    if (abs(it.t(d) - it.l(d)) > 2f) failures += "$at: T %.2f, L %.2f".format(it.t(d), it.l(d))
                    if (it.inline && abs(it.timeBaseline!! - it.textBaseline!!) > 0.5f) failures += "$at: the time is %.2f px off the words' baseline".format(it.timeBaseline - it.textBaseline)
                }
                // The words start on the padding and their first letter's own side bearing: a T or an I a dp nearer the edge than an H.
                if (abs(it.l(d) - it.r(d)) > 1f) failures += "$at: L %.2f, R %.2f".format(it.l(d), it.r(d))
            }
            val one = inks.first().box.height() / d
            if (!named && (one < 34f || one > 36f)) failures += "$side: a one line bubble is $one high"
            // Desktop's: a name's 20 over the words' line, its capitals as far under the top as theirs.
            if (named && (one < 54.5f || one > 55.5f)) failures += "$side: a named one line bubble is $one high"
        }
        log?.appendText(if (failures.isEmpty()) "all within the spec\n" else "outside the spec:\n" + failures.joinToString("") { "  $it\n" })
        if (System.getenv("HAPPY_INK_REPORT_ONLY") == null) assertTrue(failures.joinToString("\n"), failures.isEmpty())
    }

    @Test fun theWordsStandEvenlyInTheirBubble() = run(dark = false)
    @Test fun theWordsStandEvenlyInTheirBubbleInTheDark() = run(dark = true)
}
