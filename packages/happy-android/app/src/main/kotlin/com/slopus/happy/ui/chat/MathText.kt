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
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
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
