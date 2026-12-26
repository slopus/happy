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
import androidx.compose.ui.text.style.ResolvedTextDirection
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.TextUnit
import com.slopus.happy.chat.markdown.MessageMath
import com.slopus.happy.chat.markdown.acceptsMessageMath
import io.ratex.DisplayItem
import io.ratex.DisplayList
import io.ratex.RaTeXEngine
import io.ratex.RaTeXFontLoader
import io.ratex.RaTeXRenderer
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

/**
 * [text] with each line that a formula sticks out of, in [layout], as a paragraph of its own, or [text] itself
 * where none does. Compose gives every line of a paragraph one height, so a formula taller than that covers the
 * lines above and below it; a line alone in its paragraph is as tall as what is on it. Every offset stays.
 */
internal fun openTallLines(text: AnnotatedString, layout: TextLayoutResult): AnnotatedString {
    val tall = layout.layoutInput.placeholders.zip(layout.placeholderRects).mapNotNullTo(sortedSetOf<Int>()) { (formula, rect) ->
        val line = layout.getLineForOffset(formula.start)
        line.takeIf { rect != null && (rect.top < layout.getLineTop(it) - 0.5f || rect.bottom > layout.getLineBottom(it) + 0.5f) }
    }
    if (tall.isEmpty()) return text
    val words = StringBuilder(text.text)
    val starts = sortedSetOf(0)
    for (line in tall.flatMap { listOf(it, it + 1) }) {
        if (line == 0 || line >= layout.lineCount) continue
        // The empty line after a last newline has no letter to start at: that newline is its paragraph.
        val start = layout.getLineStart(line).coerceAtMost(text.length - 1)
        starts += start
        // The paragraph's end breaks the line already: a newline there would add an empty one.
        val newline = if (start == layout.getLineStart(line)) start - 1 else start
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
        for ((start, end) in (starts + text.length).zipWithNext()) addStyle(lineDirection(text, layout, start, end), start, end)
    }
}

/**
 * What keeps the words from [start] to [end] in the order [layout] has them, as a paragraph without the words
 * before: where all of them run against their paragraph (Arabic in an English app, or the other way round), their
 * own direction, at the side they were on. Otherwise a number or a formula they start with would change sides.
 */
private fun lineDirection(text: AnnotatedString, layout: TextLayoutResult, start: Int, end: Int): ParagraphStyle {
    val paragraph = layout.getParagraphDirection(start)
    val against = (start until end).all { text[it].isWhitespace() || layout.getBidiRunDirection(it) != paragraph }
    if (!against) return ParagraphStyle()
    val rtl = paragraph == ResolvedTextDirection.Rtl
    val align = when (val set = layout.layoutInput.style.textAlign) {
        TextAlign.Unspecified, TextAlign.Start -> if (rtl) TextAlign.Right else TextAlign.Left
        TextAlign.End -> if (rtl) TextAlign.Left else TextAlign.Right
        else -> set
    }
    return ParagraphStyle(textAlign = align, textDirection = if (rtl) TextDirection.Ltr else TextDirection.Rtl)
}
