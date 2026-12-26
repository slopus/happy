package com.slopus.happy.ui.chat

import android.content.Context
import android.util.LruCache
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.ParagraphStyle
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.text.style.ResolvedTextDirection
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.em
import com.slopus.happy.chat.markdown.MessageMath
import com.slopus.happy.chat.markdown.acceptsMessageMath
import io.ratex.DisplayItem
import io.ratex.DisplayList
import io.ratex.RaTeXEngine
import io.ratex.RaTeXFontLoader
import io.ratex.RaTeXRenderer
import java.text.Bidi
import kotlin.math.ceil
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Uses only the display list and fonts from the pinned native RaTeX AAR. */
internal object ChatMath {
    private data class Key(val math: MessageMath, val color: Int)
    private data class Result(val layout: DisplayList?)
    private val cache = LruCache<Key, Result>(128)

    suspend fun layout(context: Context, math: MessageMath, color: Int): DisplayList? {
        if (!acceptsMessageMath(math.latex)) return null
        val key = Key(math, color)
        cache.get(key)?.let { return it.layout }
        val layout = withContext(Dispatchers.Default) {
            try {
                val list = RaTeXEngine.parseBlocking(math.latex, math.display, color)
                if (list.width <= 0.0 || list.width > 128 || list.height !in 0.0..32.0 || list.depth !in 0.0..32.0 ||
                    !list.width.isFinite() || list.items.isEmpty() || list.items.size > 1024
                ) return@withContext null
                RaTeXFontLoader.ensureLoaded(context)
                list.takeIf {
                    it.items.all { item -> item !is DisplayItem.GlyphPath || RaTeXFontLoader.getTypeface(item.font) != null }
                }
            } catch (_: io.ratex.RaTeXException) {
                null
            } catch (_: LinkageError) {
                // A missing/incompatible native library must not prevent reading the message.
                null
            } catch (_: RuntimeException) {
                null
            }
        }
        cache.put(key, Result(layout))
        return layout
    }
}

/** Allows the Compose layout tests to exercise native Canvas slots without JNI on the host. */
internal val LocalChatMathLayout = staticCompositionLocalOf<suspend (Context, MessageMath, Int) -> DisplayList?> { ChatMath::layout }

/** A formula occupies one text slot. Keep the surrounding text's size and scale with its sp. */
internal fun mathInlineContent(
    layout: DisplayList,
    density: Density,
    size: TextUnit,
    maxWidthPx: Float,
    display: Boolean,
): InlineTextContent? = with(density) {
    val fontPx = size.toPx()
    // One pixel each side keeps slanted glyphs and their antialiasing inside the slot.
    val naturalWidth = layout.width.toFloat() * fontPx + 2f
    val scale = if (display) 1f else (maxWidthPx / naturalWidth).coerceAtMost(1f)
    if (!scale.isFinite() || scale < 0.5f) return null
    val renderer = RaTeXRenderer(layout, fontPx * scale, RaTeXFontLoader::getTypeface)
    val width = ceil((renderer.widthPx + 2f).coerceAtMost(if (display) Float.POSITIVE_INFINITY else maxWidthPx))
    val height = ceil(renderer.totalHeightPx)
    if (width <= 0f || height <= 0f) return null
    InlineTextContent(Placeholder(width.toSp(), height.toSp(), PlaceholderVerticalAlign.TextCenter)) {
        Canvas(Modifier.size(width.toDp(), height.toDp()).testTag(if (display) MarkdownTags.DISPLAY_MATH else MarkdownTags.INLINE_MATH)) {
            drawIntoCanvas { canvas ->
                val native = canvas.nativeCanvas
                val saved = native.save()
                try {
                    native.translate(1f, 0f)
                    renderer.draw(native)
                } finally {
                    native.restoreToCount(saved)
                }
            }
        }
    }
}

/** A text with its lines opened, to be drawn at least as wide as [width], which makes it [height] tall, in pixels; 0 where it is as it was. */
internal class OpenedText(val text: AnnotatedString, val width: Int = 0, val height: Int = 0)

/**
 * [text] with each line that a formula sticks out of, as [measure] lays it out, as a paragraph of its own, or
 * [text] itself where none does. Compose gives every line of a paragraph one height, so a formula taller than that
 * covers the lines above and below it; a line alone in its paragraph is as tall as what is on it. Every offset stays,
 * and so does the order of the words: where a line alone would change it, or wrap once more, others stay with it, and
 * are as tall. [measure] takes the least width too: paragraphs may need less than the whole text did, and would wrap
 * in that, so they keep its width.
 */
internal fun openTallLines(text: AnnotatedString, measure: (AnnotatedString, Int) -> TextLayoutResult): OpenedText {
    val layout = measure(text, 0)
    val width = layout.size.width
    val tall = sortedSetOf<Int>()
    tall += tallLines(layout, layout)
    if (tall.isEmpty()) return OpenedText(text)
    val order = WordOrder(layout)
    for (opening in 1..MAX_OPENINGS) {
        val paragraphs = paragraphs(text, layout, tall, order) ?: break
        val opened = inParagraphs(text, layout, paragraphs)
        val drawn = measure(opened, width)
        // A line that starts a paragraph sets the height of those after it, so a formula that fit may not any more:
        // its line is opened too. And a line may wrap elsewhere without the next one: that one stays with it.
        val more = tall.addAll(tallLines(layout, drawn))
        val kept = order.never.addAll(rewrapped(layout, drawn, paragraphs, tall))
        if (!more && !kept) return OpenedText(opened, width, drawn.size.height)
    }
    // No good place to part them: every line is as tall as the tallest formula.
    val opened = inParagraphs(text, layout, listOf(Opened(0, text.length, turned = false, tall = true)))
    return OpenedText(opened, width, measure(opened, width).size.height)
}

/** How often lines are parted anew, and how many times over a text's letters are put in order, before all of them stay together. */
private const val MAX_OPENINGS = 12
private const val MAX_ORDERINGS = 32

/** Where the ones of [paragraphs] with a formula of a [tall] line, that wrap in [drawn] other than in [layout], have to go on. */
private fun rewrapped(layout: TextLayoutResult, drawn: TextLayoutResult, paragraphs: List<Opened>, tall: Set<Int>): List<Int> {
    val last = layout.layoutInput.text.length - 1
    fun starts(of: TextLayoutResult) = (0 until of.lineCount).mapTo(sortedSetOf()) { of.getLineStart(it).coerceAtMost(last) }
    val set = starts(layout)
    val now = starts(drawn)
    val formulas = layout.layoutInput.placeholders.map { it.start }.filter { layout.getLineForOffset(it) in tall }
    return paragraphs.filter { paragraph ->
        formulas.any { it in paragraph.start until paragraph.end } && set.subSet(paragraph.start, paragraph.end) != now.subSet(paragraph.start, paragraph.end)
    }.map { if (it.end <= last) it.end else it.start }.filter { it > 0 }
}

/** The lines of [layout] whose formulas stick out of their line in [drawn]. */
private fun tallLines(layout: TextLayoutResult, drawn: TextLayoutResult): List<Int> =
    drawn.layoutInput.placeholders.zip(drawn.placeholderRects).mapNotNull { (formula, rect) ->
        val line = drawn.getLineForOffset(formula.start)
        if (rect == null || rect.top >= drawn.getLineTop(line) - 0.5f && rect.bottom <= drawn.getLineBottom(line) + 0.5f) null
        else layout.getLineForOffset(formula.start)
    }

/**
 * A paragraph from [start] to [end]; [turned], in the other direction than the words there had; [tall], of more than
 * one line with a tall formula on one of them.
 */
private class Opened(val start: Int, val end: Int, val turned: Boolean, val tall: Boolean)

/** The paragraphs that leave each of [tall], lines of [layout], first in one, and alone where [order] lets it; null where that takes too long to find. */
private fun paragraphs(text: AnnotatedString, layout: TextLayoutResult, tall: Set<Int>, order: WordOrder): List<Opened>? {
    // The empty line after a last newline has no letter to start at: that newline is its paragraph.
    val ends = (1 until layout.lineCount).map { layout.getLineStart(it).coerceAtMost(text.length - 1) }.filter { it > 0 }.distinct() + text.length
    val cuts = tall.flatMapTo(HashSet()) { listOf(it, it + 1) }.filter { it in 1 until layout.lineCount }
        .mapTo(sortedSetOf(text.length)) { layout.getLineStart(it).coerceAtMost(text.length - 1) }
    val paragraphs = ArrayList<Opened>()
    var start = 0
    while (start < text.length) {
        if (order.tired) return null
        val next = cuts.first { it > start }
        val paragraph = ends.asSequence().filter { it >= next }.takeWhile { !order.tired }.firstNotNullOfOrNull { end ->
            val lines = layout.getLineForOffset(start)..layout.getLineForOffset(end - 1)
            order.turned(start, end)?.let { Opened(start, end, it, tall = lines.first < lines.last && tall.any(lines::contains)) }
        }
        if (paragraph != null) {
            paragraphs += paragraph
            start = paragraph.end
        } else if (!order.tired) {
            // No paragraph can start here: the one before goes on over it.
            order.never += start
            start = paragraphs.removeAt(paragraphs.lastIndex).start
        }
    }
    return paragraphs
}

/** [text] with [paragraphs], which cover it. */
private fun inParagraphs(text: AnnotatedString, layout: TextLayoutResult, paragraphs: List<Opened>): AnnotatedString {
    val words = StringBuilder(text.text)
    for (start in paragraphs.drop(1).map { it.start }) {
        // The paragraph's end breaks the line already: a newline there would add an empty one.
        val newline = if (layout.getLineStart(layout.getLineForOffset(start)) == start) start - 1 else start
        if (words[newline] == '\n') words[newline] = ' '
    }
    return buildAnnotatedString {
        append(words.toString())
        // Copied whole rather than cut with the lines, so a link over many of them stays one link.
        for (span in text.spanStyles) addStyle(span.item, span.start, span.end)
        for (note in text.getStringAnnotations(0, text.length)) addStringAnnotation(note.tag, note.item, note.start, note.end)
        for (link in text.getLinkAnnotations(0, text.length)) when (val to = link.item) {
            is LinkAnnotation.Url -> addLink(to, link.start, link.end)
            is LinkAnnotation.Clickable -> addLink(to, link.start, link.end)
        }
        for (paragraph in paragraphs) {
            val style = if (paragraph.turned) turnedStyle(layout, paragraph.start) else ParagraphStyle()
            addStyle(if (paragraph.tall) style.merge(tallStyle(layout, paragraph)) else style, paragraph.start, paragraph.end)
        }
    }
}

/** Lines as tall as the tallest formula in [paragraph], which is in the middle of its own. */
private fun tallStyle(layout: TextLayoutResult, paragraph: Opened): ParagraphStyle {
    val formulas = layout.layoutInput.placeholders.filter { it.start in paragraph.start until paragraph.end }
    // Of the font's size, not in sp: large text grows less than small text does, and Compose has a line grow with its font.
    val height = with(layout.layoutInput.density) { formulas.maxOf { it.item.height.toPx() } / layout.layoutInput.style.fontSize.toPx() }
    return ParagraphStyle(
        lineHeight = height.em,
        lineHeightStyle = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None),
    )
}

/** The other direction than the paragraph of [layout] at [start] has, at the side its lines are on. */
private fun turnedStyle(layout: TextLayoutResult, start: Int): ParagraphStyle {
    val rtl = layout.getParagraphDirection(start) == ResolvedTextDirection.Rtl
    val align = when (val set = layout.layoutInput.style.textAlign) {
        TextAlign.Unspecified, TextAlign.Start -> if (rtl) TextAlign.Right else TextAlign.Left
        TextAlign.End -> if (rtl) TextAlign.Left else TextAlign.Right
        else -> set
    }
    return ParagraphStyle(textAlign = align, textDirection = if (rtl) TextDirection.Ltr else TextDirection.Rtl)
}

/**
 * The order from left to right of what is on each line of [layout], by the Unicode bidirectional algorithm: a number,
 * a sign or a formula is on the side the words before it put it, which a paragraph without those words may change.
 */
private class WordOrder(private val layout: TextLayoutResult) {
    private val text = layout.layoutInput.text.text.toCharArray().also { letters ->
        // Android orders a placeholder as one object, whatever its text says.
        for (formula in layout.layoutInput.placeholders) letters.fill('\uFFFC', formula.start, formula.end)
    }
    private val whole = HashMap<Boolean, Bidi>()

    /** Whether characters of the text set directions, which a paragraph after them would not have. */
    private val directed = text.any { it in '\u202A'..'\u202E' || it in '\u2066'..'\u2069' }

    /** The letters put in order so far. */
    private var read = 0L

    /** Whether that is so many that it would hold up the screen. */
    val tired get() = read > MAX_ORDERINGS * text.size.toLong()

    /** Where no paragraph can start. */
    val never = HashSet<Int>()

    /** Whether the lines from [start] to [end], as a paragraph, keep their order only in the other direction; null where in neither. */
    fun turned(start: Int, end: Int): Boolean? {
        if (end in never) return null
        val rtl = layout.getParagraphDirection(start) == ResolvedTextDirection.Rtl
        val set = whole.getOrPut(rtl) { bidi(0, text.size, rtl) }
        if (!directed && (set.isLeftToRight && !rtl || set.isRightToLeft && rtl)) return false
        read += end - start
        val lines = (layout.getLineForOffset(start)..layout.getLineForOffset(end - 1))
            .map { maxOf(start, layout.getLineStart(it)) until minOf(end, layout.getLineEnd(it, visibleEnd = true)) }
            .filterNot(IntRange::isEmpty)
        fun keeps(rtl: Boolean): Boolean {
            val alone = bidi(start, end, rtl)
            return lines.all { order(set, 0, it) == order(alone, start, it) }
        }
        return if (keeps(rtl)) false else if (keeps(!rtl)) true else null
    }

    private fun bidi(start: Int, end: Int, rtl: Boolean) =
        Bidi(text, start, null, 0, end - start, if (rtl) Bidi.DIRECTION_RIGHT_TO_LEFT else Bidi.DIRECTION_LEFT_TO_RIGHT)

    /** The letters of [line] from left to right, where [bidi] is of the text from [from]. */
    private fun order(bidi: Bidi, from: Int, line: IntRange): List<Int> {
        val letters = line.toList().toTypedArray<Any>()
        Bidi.reorderVisually(ByteArray(letters.size) { bidi.getLevelAt(line.first + it - from).toByte() }, 0, letters, 0, letters.size)
        return letters.map { it as Int }.filter { !text[it].isWhitespace() }
    }
}
