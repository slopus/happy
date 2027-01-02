package com.slopus.happy.ui.chat

import androidx.compose.runtime.Immutable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.constrainHeight
import androidx.compose.ui.unit.constrainWidth
import kotlin.math.roundToInt
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.layout.layout
import androidx.compose.ui.unit.Density
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFontFamilyResolver
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.MultiParagraphIntrinsics
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.TextUnit
import com.slopus.happy.chat.markdown.MarkdownBlock
import com.slopus.happy.chat.markdown.MarkdownSpan
import com.slopus.happy.chat.markdown.SpanStyle
import com.slopus.happy.chat.markdown.SyntaxTokenType
import com.slopus.happy.chat.markdown.isHttpMarkdownLink
import com.slopus.happy.chat.markdown.tokenizeCode
import com.slopus.happy.diff.syntax.DiffSyntax
import com.slopus.happy.ui.components.MarkdownImage
import com.slopus.happy.ui.components.MermaidView
import com.slopus.happy.ui.browser.LocalLinkOpener
import com.slopus.happy.ui.browser.webLinkGestures
import com.slopus.happy.ui.components.RoundButton
import com.slopus.happy.ui.components.RoundButtonSize
import com.slopus.happy.ui.components.ShimmerSpec
import com.slopus.happy.ui.components.shimmerBoxes
import com.slopus.happy.ui.theme.HappyColors
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.AppMono
import com.slopus.happy.ui.theme.happyTextStyle
import io.ratex.DisplayList
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import androidx.compose.ui.text.SpanStyle as ComposeSpanStyle

object MarkdownTags {
    const val TEXT = "markdown.text"
    const val HEADER = "markdown.header"
    const val LIST = "markdown.list"
    const val CODE_BLOCK = "markdown.codeBlock"
    const val QUOTE = "markdown.quote"
    const val RULE = "markdown.rule"
    const val OPTION = "markdown.option"
    const val TABLE = "markdown.table"
    const val BUTTON = "markdown.button"
    /** A button's link that opens nothing here, shown as its words. */
    const val BUTTON_INERT = "markdown.button.inert"
    const val INLINE_MATH = "markdown.math.inline"
    const val DISPLAY_MATH = "markdown.math.display"
}

/** MarkdownView.tsx's stylesheet. */
object MarkdownSpec {
    val text = happyTextStyle(fontSize = 16, lineHeight = 25)
    val textMarginTop = 8.dp
    val textMarginBottom = 10.dp
    /** Headers 1–6: size/line height, then top and bottom margins. */
    val headers = listOf(
        happyTextStyle(fontSize = 16, lineHeight = 24, weight = FontWeight.SemiBold) to (16.dp to 8.dp),
        happyTextStyle(fontSize = 20, lineHeight = 24, weight = FontWeight.SemiBold) to (16.dp to 8.dp),
        happyTextStyle(fontSize = 16, lineHeight = 28, weight = FontWeight.SemiBold) to (16.dp to 8.dp),
        happyTextStyle(fontSize = 16, lineHeight = 24, weight = FontWeight.SemiBold) to (8.dp to 8.dp),
        happyTextStyle(fontSize = 16, lineHeight = 24, weight = FontWeight.SemiBold) to (0.dp to 0.dp),
        happyTextStyle(fontSize = 16, lineHeight = 24, weight = FontWeight.SemiBold) to (0.dp to 0.dp),
    )
    /**
     * A document's headings (iOS `DocumentTokens.headingSize`, desktop's
     * ramp brought down to a phone): h1 30 bold, h2 24, h3 20, h4-6 18
     * semibold, each on 1.25 its size, 14 above and 6 below. For a file
     * read as a document (the file viewer, a rendered diff); the chat keeps
     * [headers], RN's and iOS's chat ramp.
     */
    val documentHeaders = listOf(30, 24, 20, 18, 18, 18).mapIndexed { index, size ->
        happyTextStyle(fontSize = size, lineHeight = (size * 1.25f).roundToInt(), weight = if (index == 0) FontWeight.Bold else FontWeight.SemiBold) to (14.dp to 6.dp)
    }
    val listGap = 6.dp
    val listMarginBottom = 8.dp
    val listIndent = 16.dp
    val bulletGap = 8.dp
    val bullets = listOf("•", "◦", "▪")
    val codeRadius = 8.dp
    val codeMarginVertical = 8.dp
    val codePadding = 16.dp
    val codeLanguage = happyTextStyle(fontSize = 12, family = AppMono)
    val codeText = happyTextStyle(fontSize = 14, lineHeight = 20, family = AppMono)
    /** A long code block whose words are streaming in is coloured again once they pause this long. */
    const val CODE_SETTLE_MILLIS = 200L
    /** A quote: its blocks [quoteIndent] in, past a round-ended [quoteBar] bar in the divider colour (iOS `MarkdownLayout.Metrics.quoteBar`, `quoteLead`). */
    val quoteBar = 3.dp
    val quoteIndent = 16.dp
    val ruleMargin = 8.dp
    /** Link buttons: 8 above and below their stack, 8 apart. */
    val buttonMargin = 8.dp
    val buttonGap = 8.dp
    val optionGap = 8.dp
    val optionRadius = 12.dp
    val optionText = happyTextStyle(fontSize = 16, lineHeight = 24)
    val tableCellText = happyTextStyle(fontSize = 16, lineHeight = 24)
    val tableHeaderText = happyTextStyle(fontSize = 16, lineHeight = 24, weight = FontWeight.SemiBold)
    const val TABLE_MIN_COL_WIDTH = 80f
    const val TABLE_MAX_COL_WIDTH = 360f
    const val TABLE_CHAR_WIDTH = 8.5f
    const val TABLE_CODE_SCALE = 1.2f

    /** A table card's own header and lines, on a bubble's ground (iOS `Palette.tableHead`, `tableLine`). */
    fun tableHead(colors: HappyColors) = if (colors.dark) Color(0xFF363639) else Color(0xFFF8F8F8)
    fun tableLine(colors: HappyColors) = if (colors.dark) Color(0xFF434347) else Color(0xFFEAEAEA)
    val tableCellPaddingH = 12.dp
    const val TABLE_CELL_H_PADDING = 24f
}

/**
 * MarkdownView.tsx over blocks parsed off the main thread. Spec:
 * - Text 16/25, margins 8 above and 10 below; bold and semibold are the
 *   semibold face, italic the italic face, inline code mono 16, links
 *   underlined in the text colour (only http(s) links open).
 * - Headers semibold: h1 16/24, h2 20/24, h3 16/28 (16 above, 8 below);
 *   h4 16/24 (8, 8); h5-6 16/24 with no margins. Under
 *   [LocalMarkdownHeadings] a document's ramp instead
 *   ([MarkdownSpec.documentHeaders]).
 * - Lists: rows 6 apart, 8 below the list, 16 indent per depth, the bullet
 *   (• ◦ ▪ by depth) or "n." 8 before the text, in the text style.
 * - Code blocks: surfaceHighest, radius 8, 8 above and below; the language
 *   label mono 12 secondary, 8 from the top and 16 in; the code mono 14/20
 *   with 16 padding, scrolling sideways, highlighted by language. A "Copy"
 *   button (12/16 on surfaceHighest with a divider border, radius 4) sits
 *   8 from the top right; on phones it is always there. It turns success
 *   green and reads "Copied" for 1.5 s (happy-app alerts instead).
 * - Quotes (a message's `>` lines): their blocks 16 in past a 3 divider
 *   bar, a nested quote one more level in; the outermost has the code
 *   block's copy button at its top right, copying its Markdown with one
 *   level of `>` taken off, and its words keep clear of it.
 * - Mermaid: a diagram in a WebView (see MermaidView); the code block where
 *   there is no WebView to use.
 * - Rule: 1 high, divider colour, 8 above and below.
 * - Options: a column 8 apart, 8 above and below; each a surfaceHighest row,
 *   radius 12, padding 12/8, 16/24 text; pressing sends it.
 * - Tables: 1 divider border, radius 8, 8 above and below; columns sized
 *   by their longest text (8.5 per char + 24, clamped 80–360) and never
 *   narrower than their longest word as drawn, up to the same 360; cells padded
 *   12/8, header cells surfaceHigh and semibold; scrolls sideways.
 * - Images: [MarkdownImage].
 * - Buttons (Happy links titled `button`): full-width Normal RoundButtons
 *   under their block, 8 apart, 8 above and below; one whose link opens
 *   nothing here is its words in the text style.
 */
@Composable
fun MarkdownView(
    blocks: List<MarkdownBlock>,
    modifier: Modifier = Modifier,
    onOptionPress: ((String) -> Unit)? = null,
    /** Every link, of any address, goes here instead of the system; for a document that resolves its own (an artifact's). */
    onLink: ((String) -> Unit)? = null,
    /** Draws a picture instead of [MarkdownImage]; for a document that reads its own (an artifact's). */
    image: (@Composable (MarkdownBlock.Image) -> Unit)? = null,
    /** The paragraphs' and lists' type and room, for one drawn smaller than the chat's (a setup step's card). */
    prose: MarkdownProse = MarkdownProse.Chat,
) {
    if (onLink != null) {
        CompositionLocalProvider(LocalMarkdownLinks provides onLink) { MarkdownView(blocks, modifier, onOptionPress, null, image, prose) }
        return
    }
    if (prose != LocalMarkdownProse.current) {
        CompositionLocalProvider(LocalMarkdownProse provides prose) { MarkdownView(blocks, modifier, onOptionPress, null, image, prose) }
        return
    }
    // An own bubble's time rides up onto its last line when that is a paragraph or a header.
    val trailing = LocalTrailingSlot.current
    val last = blocks.lastOrNull()
    if (trailing != null && last !is MarkdownBlock.Text && last !is MarkdownBlock.Header) trailing.line = null
    Column(
        modifier = modifier,
        verticalArrangement = Arrangement.spacedBy(prose.gap),
        horizontalAlignment = if (prose.centered) Alignment.CenterHorizontally else Alignment.Start,
    ) {
        for (block in blocks) MarkdownBlockView(block, onOptionPress, image, trailing.takeIf { block === last })
    }
}

/**
 * One of [MarkdownView]'s blocks, as it draws it in its column. A drawn
 * transcript row ([com.slopus.happy.ui.conversation.ProseColumn]) composes
 * its code, tables, options, pictures and diagrams with it.
 */
@Composable
internal fun MarkdownBlockView(
    block: MarkdownBlock,
    onOptionPress: ((String) -> Unit)? = null,
    image: (@Composable (MarkdownBlock.Image) -> Unit)? = null,
    /** This is an own bubble's last block: report its last line ([TrailingSlot.report]). */
    trailing: TrailingSlot? = null,
) {
    val density = LocalDensity.current
    val prose = LocalMarkdownProse.current
    when (block) {
        is MarkdownBlock.Text -> SpansText(
            spans = block.content,
            style = if (prose.centered) prose.text.copy(textAlign = TextAlign.Center) else prose.text,
            color = HappyTheme.colors.text,
            modifier = Modifier
                .padding(top = prose.marginTop, bottom = prose.marginBottom)
                .testTag(MarkdownTags.TEXT),
            onLayout = trailing?.let { slot -> { slot.report(it, with(density) { prose.marginBottom.toPx() }) } },
            displayMath = true,
        )
        is MarkdownBlock.Header -> {
            val (style, margins) = LocalMarkdownHeadings.current[(block.level - 1).coerceIn(0, 5)]
            SpansText(
                spans = block.content,
                style = style,
                color = HappyTheme.colors.text,
                modifier = Modifier.padding(top = margins.first, bottom = margins.second).testTag(MarkdownTags.HEADER),
                onLayout = trailing?.let { slot -> { slot.report(it, with(density) { margins.second.toPx() }) } },
            )
        }
        is MarkdownBlock.BulletList -> ListBlock(
            block.items.map { Triple(MarkdownSpec.bullets[it.depth.coerceAtMost(2)], it.depth, it.spans) },
        )
        is MarkdownBlock.NumberedList -> ListBlock(block.items.map { Triple("${it.number}.", it.depth, it.spans) })
        is MarkdownBlock.CodeBlock -> CodeBlock(block.content, block.language)
        is MarkdownBlock.Mermaid -> MermaidView(block.content) { CodeBlock(block.content, "mermaid") }
        MarkdownBlock.HorizontalRule -> Box(
            Modifier
                .padding(vertical = MarkdownSpec.ruleMargin)
                .testTag(MarkdownTags.RULE)
                .fillMaxWidth()
                .height(1.dp)
                .background(HappyTheme.colors.divider),
        )
        is MarkdownBlock.Options -> OptionsBlock(block.items, onOptionPress)
        is MarkdownBlock.Table -> TableBlock(block)
        is MarkdownBlock.Image -> image?.invoke(block) ?: MarkdownImage(block.alt, block.url)
        is MarkdownBlock.Buttons -> LinkButtons(block.links)
        is MarkdownBlock.Quote -> QuoteBlock(block, onOptionPress, image)
    }
}

/** A quote's blocks past its bar. */
@Composable
private fun QuoteBlock(
    quote: MarkdownBlock.Quote,
    onOptionPress: ((String) -> Unit)?,
    image: (@Composable (MarkdownBlock.Image) -> Unit)?,
) {
    val bar = HappyTheme.colors.divider
    Column(
        Modifier
            .testTag(MarkdownTags.QUOTE)
            .fillMaxWidth()
            .drawBehind {
                val left = if (layoutDirection == LayoutDirection.Rtl) size.width - MarkdownSpec.quoteBar.toPx() else 0f
                val width = MarkdownSpec.quoteBar.toPx()
                drawRoundRect(bar, Offset(left, 0f), Size(width, size.height), CornerRadius(width / 2))
            }
            .padding(start = MarkdownSpec.quoteIndent),
    ) {
        for (block in quote.blocks) {
            if (block is MarkdownBlock.Quote) QuoteBlock(block, onOptionPress, image)
            else MarkdownBlockView(block, onOptionPress, image)
        }
    }
}

/**
 * Happy links shown as buttons (API.md, "Buttons"), stacked in order, each
 * opening what its link names as the link would. Where the link opens
 * nothing (a settings page this connection hasn't, or a screen that opens
 * no Happy links) it is its label as inert text.
 */
@Composable
private fun LinkButtons(links: List<MarkdownSpan>) {
    val onLink = LocalMarkdownLinks.current
    val opener = LocalLinkOpener.current
    val handler = LocalUriHandler.current
    Column(
        modifier = Modifier.padding(vertical = MarkdownSpec.buttonMargin).fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(MarkdownSpec.buttonGap),
    ) {
        for (link in links) {
            val url = link.url ?: continue
            if (onLink == null && opener?.opens(url) != true) {
                Text(link.text, style = LocalMarkdownProse.current.text, color = HappyTheme.colors.text, modifier = Modifier.testTag(MarkdownTags.BUTTON_INERT))
            } else {
                Box(Modifier.testTag(MarkdownTags.BUTTON)) {
                    RoundButton(link.text, onClick = { if (onLink != null) onLink(url) else handler.openUri(url) }, size = RoundButtonSize.Normal)
                }
            }
        }
    }
}

/**
 * Rendered spans as text; its web links tap and long-press through the
 * screen's [LinkOpener][com.slopus.happy.ui.browser.LinkOpener] where there is one.
 */
@Composable
private fun SpansText(
    spans: List<MarkdownSpan>,
    style: TextStyle,
    color: Color,
    modifier: Modifier = Modifier,
    onLayout: ((TextLayoutResult) -> Unit)? = null,
    displayMath: Boolean = false,
) {
    if (spans.none { it.math != null }) {
        SpanTextRun(spans, style, color, modifier, onLayout)
        return
    }
    val context = LocalContext.current.applicationContext
    val layoutMath = LocalChatMathLayout.current
    val argb = color.toArgb()
    val math = remember(spans, displayMath) {
        spans.mapIndexedNotNull { index, span ->
            span.math?.let { index to it.copy(display = it.display && displayMath && span.url == null) }
        }.toMap()
    }
    val resolved by key(math, argb, layoutMath) {
        produceState<Map<Int, DisplayList>>(emptyMap()) {
            value = buildMap {
                for ((index, formula) in math) layoutMath(context, formula, argb)?.let { put(index, it) }
            }
        }
    }
    if (resolved.isEmpty()) {
        SpanTextRun(spans, style, color, modifier, onLayout)
        return
    }
    val density = LocalDensity.current
    val size = if (style.fontSize == TextUnit.Unspecified) MarkdownSpec.text.fontSize else style.fontSize
    BoxWithConstraints(modifier) {
        val room = constraints.maxWidth.toFloat()
        val display = remember(math, resolved) { resolved.keys.filter { math[it]?.display == true } }
        val inline = remember(resolved, display, density, size, room) {
            resolved.mapNotNull { (index, list) ->
                if (index in display) null else mathInlineContent(list, density, size, room, display = false)?.let { index to it }
            }.toMap()
        }
        if (display.isEmpty()) {
            SpanTextRun(spans, style, color, onLayout = onLayout, inline = inline, room = room)
        } else {
            Column(Modifier.fillMaxWidth()) {
                var start = 0
                for (index in display) {
                    if ((start until index).any { spans[it].text.isNotBlank() }) {
                        SpanTextRun(spans.subList(start, index), style, color, inline = inline.forRun(start, index), room = room)
                    }
                    val content = remember(resolved[index], density, size) {
                        mathInlineContent(resolved.getValue(index), density, size, room, display = true)
                    }
                    // Centre a fitting display, and let wide ones scroll without shrinking the notation.
                    Box(Modifier.fillMaxWidth().padding(vertical = 4.dp), contentAlignment = Alignment.Center) {
                        SpanTextRun(
                            listOf(spans[index]), style, color,
                            modifier = Modifier.horizontalScroll(rememberScrollState()),
                            onLayout = onLayout.takeIf { index == spans.lastIndex },
                            inline = if (content == null) emptyMap() else mapOf(0 to content),
                        )
                    }
                    start = index + 1
                }
                if (start < spans.size && (start until spans.size).any { spans[it].text.isNotBlank() }) {
                    SpanTextRun(spans.subList(start, spans.size), style, color, onLayout = onLayout, inline = inline.forRun(start, spans.size), room = room)
                }
            }
        }
    }
}

private fun Map<Int, InlineTextContent>.forRun(start: Int, end: Int) =
    entries.filter { it.key in start until end }.associate { it.key - start to it.value }

@Composable
private fun SpanTextRun(
    spans: List<MarkdownSpan>,
    style: TextStyle,
    color: Color,
    modifier: Modifier = Modifier,
    onLayout: ((TextLayoutResult) -> Unit)? = null,
    inline: Map<Int, InlineTextContent> = emptyMap(),
    /** The width the text has, in pixels, which says what lines its [inline] formulas are on. */
    room: Float = Float.POSITIVE_INFINITY,
) {
    val links = LocalMarkdownLinks.current
    val text = remember(spans, links, inline.keys) { annotatedSpans(spans, links, inline.keys) }
    val inlineContent = remember(inline) { inline.mapKeys { "math-${it.key}" } }
    val opened = if (inline.isEmpty()) null else rememberOpenedLines(text, inlineContent, style, room)
    val layout = remember { mutableStateOf<TextLayoutResult?>(null) }
    // A link to a conversation at work shimmers (desktop's busy reference link).
    val busy = LocalBusyLinks.current?.takeIf { text.hasLinkAnnotations(0, text.length) }
    val laid = if (busy != null) layout.value else null
    val boxes = remember(text, laid, busy) { if (busy == null || laid == null) emptyList() else busyLinkBoxes(text, laid, busy) }
    Text(
        text = opened?.text ?: text,
        inlineContent = inlineContent,
        style = style,
        color = color,
        onTextLayout = {
            layout.value = it
            onLayout?.invoke(it)
        },
        modifier = modifier
            .then(if (opened == null || opened.width == 0) Modifier else Modifier.leastWidth(opened))
            .webLinkGestures(text, layout)
            .shimmerBoxes(boxes, ShimmerSpec.sheen(color, LocalLinkGround.current ?: HappyTheme.colors.surface))
            .revealText(layout),
    )
}

/**
 * As wide as [opened] was measured at least, so its lines wrap where they did. A table's row asks how tall its cells
 * are without that width, and would get a line more where one wraps in less: it is told the height they have in it.
 */
internal fun Modifier.leastWidth(opened: OpenedText): Modifier = layout { words, limits ->
    val drawn = words.measure(limits.copy(minWidth = limits.constrainWidth(opened.width)))
    layout(drawn.width, limits.constrainHeight(minOf(drawn.height, opened.height))) { drawn.place(0, 0) }
}

/** [text] with room for its formulas ([openTallLines]); most fit their line, and are not measured for it. */
@Composable
private fun rememberOpenedLines(text: AnnotatedString, inline: Map<String, InlineTextContent>, style: TextStyle, room: Float): OpenedText {
    val density = LocalDensity.current
    val measurer = rememberTextMeasurer(cacheSize = 0)
    val set = LocalTextStyle.current.merge(style)
    return remember(text, inline, set, room, density, measurer) {
        if (!set.lineHeight.isSp || with(density) { inline.values.none { it.placeholder.height.toPx() > set.lineHeight.toPx() } }) return@remember OpenedText(text)
        val placeholders = text.getStringAnnotations(0, text.length).mapNotNull { range ->
            inline[range.item]?.let { AnnotatedString.Range(it.placeholder, range.start, range.end) }
        }
        openTallLines(text) { words, least -> measurer.measure(words, set, placeholders = placeholders, constraints = Constraints(minWidth = least, maxWidth = room.toInt())) }
    }
}

/**
 * The heading ramp MarkdownView draws with, h1 to h6, each a style and its
 * margins above and below: the chat's [MarkdownSpec.headers] unless a
 * document's ([MarkdownSpec.documentHeaders]) is provided, as iOS passes
 * `header:` to its MarkdownPiece.
 */
val LocalMarkdownHeadings = staticCompositionLocalOf { MarkdownSpec.headers }

/**
 * How [MarkdownView] sets its paragraphs and lists: [text], the margins around a paragraph and under a list, and
 * [gap] between blocks. [centered], a paragraph's lines are centred, and a list stands centred as a whole with its
 * lines starting together.
 */
@Immutable
data class MarkdownProse(
    val text: TextStyle,
    val marginTop: Dp = 0.dp,
    val marginBottom: Dp = 0.dp,
    val listMarginBottom: Dp = 0.dp,
    val listGap: Dp = MarkdownSpec.listGap,
    val gap: Dp = 0.dp,
    val centered: Boolean = false,
) {
    companion object {
        /** The chat's own. */
        val Chat = MarkdownProse(MarkdownSpec.text, MarkdownSpec.textMarginTop, MarkdownSpec.textMarginBottom, MarkdownSpec.listMarginBottom)
    }
}

private val LocalMarkdownProse = compositionLocalOf { MarkdownProse.Chat }

/** Where MarkdownView's links go when its caller handles them; null for the system's (http(s) only). */
private val LocalMarkdownLinks = staticCompositionLocalOf<((String) -> Unit)?> { null }

private val LinkStyles = TextLinkStyles(style = ComposeSpanStyle(textDecoration = TextDecoration.Underline))

/** RenderSpans: each span's styles over the block's, http(s) links tappable. */
fun spansToAnnotatedString(spans: List<MarkdownSpan>, onLink: ((String) -> Unit)? = null): AnnotatedString =
    annotatedSpans(spans, onLink, emptySet())

private fun annotatedSpans(spans: List<MarkdownSpan>, onLink: ((String) -> Unit)?, inline: Set<Int>): AnnotatedString = buildAnnotatedString {
    for ((index, span) in spans.withIndex()) {
        fun appendSpan() {
            // Android's text placeholders cannot cross a line break. The message's Copy
            // and the raw fallback retain the untouched source, including these line breaks.
            if (index in inline) appendInlineContent("math-$index", span.text.replace("\r\n", " ").replace('\n', ' ').replace('\r', ' '))
            else append(span.text)
        }
        val style = ComposeSpanStyle(
            fontWeight = when {
                SpanStyle.OwnMention in span.styles -> FontWeight.Bold
                SpanStyle.Mention in span.styles || SpanStyle.Bold in span.styles || SpanStyle.Semibold in span.styles -> FontWeight.SemiBold
                else -> null
            },
            background = messageMentionBackground(span),
            fontStyle = if (SpanStyle.Italic in span.styles) FontStyle.Italic else null,
            fontFamily = if (SpanStyle.Code in span.styles) AppMono else null,
            textDecoration = strikeThrough(span),
        )
        val url = span.url
        if (url != null && com.slopus.happy.references.HappyReferences.mention(url)) {
            // A person: in the strong face, opening nothing, as in a conversation.
            withStyle(style.copy(fontWeight = FontWeight.SemiBold)) { appendSpan() }
        } else if (url != null && onLink != null && (SpanStyle.Mention in span.styles || com.slopus.happy.references.HappyReferences.channel(url) != null)) {
            // A mention chip (a channel, task, bot, chat, artifact, Space or Surface): a person's strong face and tint, with no underline, opening it.
            withLink(LinkAnnotation.Clickable(url) { onLink(url) }) { withStyle(style.copy(fontWeight = FontWeight.SemiBold)) { appendSpan() } }
        } else if (url != null && onLink != null) {
            withLink(LinkAnnotation.Clickable(url, LinkStyles) { onLink(url) }) { withStyle(style) { appendSpan() } }
        } else if (url != null && (SpanStyle.ContextFile in span.styles || isHttpMarkdownLink(url))) {
            withLink(LinkAnnotation.Url(url, LinkStyles)) { withStyle(style) { appendSpan() } }
        } else {
            withStyle(style) { appendSpan() }
        }
    }
}

/** `~~struck~~` words' line, with a link's own under it, which it would otherwise replace; null for any other. */
internal fun strikeThrough(span: MarkdownSpan): TextDecoration? = when {
    SpanStyle.Strikethrough !in span.styles -> null
    span.url != null -> TextDecoration.combine(listOf(TextDecoration.Underline, TextDecoration.LineThrough))
    else -> TextDecoration.LineThrough
}

internal fun messageMentionBackground(span: MarkdownSpan): Color = when {
    SpanStyle.OwnMention in span.styles -> Color(0x40FFB020)
    // On the reader's own filled bubble: its white ink, lightly.
    SpanStyle.InkMention in span.styles -> Color(0x33FFFFFF)
    SpanStyle.Mention in span.styles -> Color(0x302BACCC)
    else -> Color.Unspecified
}

@Composable
private fun ListBlock(items: List<Triple<String, Int, List<MarkdownSpan>>>) {
    val color = HappyTheme.colors.text
    val prose = LocalMarkdownProse.current
    Column(
        modifier = Modifier.padding(bottom = prose.listMarginBottom).testTag(MarkdownTags.LIST),
        verticalArrangement = Arrangement.spacedBy(prose.listGap),
    ) {
        for ((marker, depth, spans) in items) {
            Row(modifier = Modifier.padding(start = MarkdownSpec.listIndent * depth)) {
                Text(
                    text = marker,
                    style = prose.text,
                    color = color,
                    modifier = Modifier.padding(end = MarkdownSpec.bulletGap, top = 1.dp),
                )
                SpansText(spans = spans, style = prose.text, color = color, modifier = Modifier.weight(1f, fill = !prose.centered), displayMath = true)
            }
        }
    }
}

@Composable
private fun CodeBlock(content: String, language: String?) {
    val colors = HappyTheme.colors
    val chat = ChatTheme.colors
    // A row scrolled away loses its `remember`; the cache spares the tokenizer when it comes back.
    // A short block is coloured in place; a longer one is drawn plain while the tokenizer runs off the main thread.
    // While words stream in, the lines coloured last keep their colour and the tokenizer waits for the words to settle.
    val ready = remember(content, language, chat) { HighlightCache.ready(content, language, chat) }
    var colored by remember(language, chat) { mutableStateOf<Pair<String, List<AnnotatedString>>?>(null) }
    if (ready == null) {
        LaunchedEffect(content, language, chat) {
            if (colored != null) delay(MarkdownSpec.CODE_SETTLE_MILLIS)
            colored = content to withContext(Dispatchers.Default) { HighlightCache.get(content, language, chat) }
        }
    }
    val chunks = ready ?: remember(content, colored) { colored.let { if (it == null) plainCode(content) else plainAfter(it.second, it.first, content) } }
    Box(
        modifier = Modifier
            .padding(vertical = MarkdownSpec.codeMarginVertical)
            .testTag(MarkdownTags.CODE_BLOCK)
            .fillMaxWidth()
            .clip(RoundedCornerShape(MarkdownSpec.codeRadius))
            .background(colors.surfaceHighest),
    ) {
        Column {
            if (language != null) {
                Text(
                    text = language,
                    style = MarkdownSpec.codeLanguage,
                    color = colors.textSecondary,
                    modifier = Modifier.padding(top = 8.dp, start = MarkdownSpec.codePadding, end = MarkdownSpec.codePadding),
                )
            }
            Box(modifier = Modifier.horizontalScroll(rememberScrollState())) {
                CodeChunks(chunks, chat.syntaxDefault, Modifier.padding(MarkdownSpec.codePadding))
            }
        }
    }
}

/** A code block's text: one chunk. */
@Composable
private fun CodeChunk(chunk: AnnotatedString, color: Color) {
    val layout = remember { mutableStateOf<TextLayoutResult?>(null) }
    Text(
        text = chunk,
        style = MarkdownSpec.codeText,
        color = color,
        softWrap = false,
        onTextLayout = { layout.value = it },
        modifier = Modifier.revealText(layout),
    )
}

/**
 * A code block's chunks, stacked. Line heights don't trim and lines don't
 * wrap, so a chunk is as tall as its lines, known before it is laid out.
 * Past [CODE_WHOLE_CHUNKS] only the chunks within a window's height of the
 * window are composed; the rest are room of their height, so a block of
 * thousands of lines lays out and draws a few chunks at a time, and
 * nothing moves as chunks come and go. Off the screen, before it has a
 * place, the block composes its first and last chunks, the ends it can
 * come in from.
 */
@Composable
private fun CodeChunks(chunks: List<AnnotatedString>, color: Color, modifier: Modifier) {
    if (chunks.size <= CODE_WHOLE_CHUNKS) {
        Column(modifier) { chunks.forEachIndexed { index, chunk -> key(index) { CodeChunk(chunk, color) } } }
        return
    }
    val measurer = rememberTextMeasurer(cacheSize = 0)
    val lines = remember(chunks) { chunks.map { chunk -> chunk.text.count { it == '\n' } + 1 } }
    val tops = remember(lines, measurer) {
        val height = HashMap<Int, Int>()
        val tops = IntArray(lines.size + 1)
        for ((index, count) in lines.withIndex()) {
            tops[index + 1] = tops[index] + height.getOrPut(count) {
                measurer.measure(AnnotatedString("\n".repeat(count - 1)), MarkdownSpec.codeText, softWrap = false).size.height
            }
        }
        tops
    }
    // The widest line sets the scroll's width; it is measured off the main thread, and meanwhile the chunks composed say.
    var widest by remember { mutableIntStateOf(0) }
    val resolver = LocalFontFamilyResolver.current
    val density = LocalDensity.current
    val direction = LocalLayoutDirection.current
    LaunchedEffect(chunks, resolver, density, direction) {
        widest = withContext(Dispatchers.Default) {
            val background = TextMeasurer(resolver, density, direction, cacheSize = 0)
            chunks.maxOf { chunk ->
                ensureActive()
                background.measure(chunk, MarkdownSpec.codeText, softWrap = false).size.width
            }
        }
    }
    val window = LocalWindowInfo.current.containerSize.height
    var near by remember(chunks.size) { mutableStateOf<IntRange?>(null) }
    val composed = near?.toList() ?: (listOf(0, 1) + listOf(chunks.size - 2, chunks.size - 1))
    Layout(
        content = { for (index in composed) key(index) { CodeChunk(chunks[index], color) } },
        modifier = modifier.onGloballyPositioned { coordinates ->
            val top = coordinates.positionInWindow().y.roundToInt()
            val first = chunkAt(tops, -top - window)
            val last = chunkAt(tops, -top + 2 * window)
            val range = first..last
            if (range != near) near = range
        },
    ) { measurables, constraints ->
        val placeables = measurables.map { it.measure(Constraints()) }
        val width = maxOf(widest, placeables.maxOfOrNull { it.width } ?: 0).coerceAtLeast(constraints.minWidth)
        layout(width, tops.last()) {
            placeables.forEachIndexed { at, placeable -> placeable.place(0, tops[composed[at]]) }
        }
    }
}

/** The chunk at [y] of the chunks starting at [tops], held to the block. */
private fun chunkAt(tops: IntArray, y: Int): Int {
    val found = tops.binarySearch(y, 0, tops.size - 1)
    return (if (found >= 0) found else -found - 2).coerceIn(0, tops.size - 2)
}

/**
 * A code block is drawn as texts of this many lines. Compose merges a
 * paragraph's font spans pairwise as it lays the paragraph out, so one text
 * for a whole block grew with the square of its tokens: 30 s for 400 lines
 * on the main thread.
 */
internal const val CODE_CHUNK_LINES = 50

/** Up to this many lines a block is coloured in place; a longer one in the background. */
internal const val CODE_INLINE_LINES = 40

/** Up to this many chunks a block is composed whole; past it, only those near the window ([CodeChunks]). */
internal const val CODE_WHOLE_CHUNKS = 3

/**
 * Highlighted code blocks by (code, language, palette), most recent first,
 * so a block scrolling back into view isn't tokenized again. Bounded by
 * count; a block past DiffSyntax's limits is plain and never kept.
 */
internal object HighlightCache {
    private const val MAX_ENTRIES = 64
    private data class Key(val code: String, val language: String?, val colors: ChatColors)
    private val entries = object : LinkedHashMap<Key, List<AnnotatedString>>(MAX_ENTRIES, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<Key, List<AnnotatedString>>?) = size > MAX_ENTRIES
    }

    /** How many blocks were tokenized; tests read it. */
    @Volatile
    var misses = 0
        private set

    /** The block's chunks if they can be had now: kept, plain, or short enough to tokenize here. Null: [get] them off the main thread. */
    fun ready(code: String, language: String?, colors: ChatColors): List<AnnotatedString>? {
        synchronized(this) { entries[Key(code, language, colors)] }?.let { return it }
        return when {
            language == null || !highlights(code) -> plainCode(code)
            code.count { it == '\n' } < CODE_INLINE_LINES -> get(code, language, colors)
            else -> null
        }
    }

    fun get(code: String, language: String?, colors: ChatColors): List<AnnotatedString> {
        val key = Key(code, language, colors)
        synchronized(this) { entries[key] }?.let { return it }
        if (language == null || !highlights(code)) return plainCode(code)
        val chunks = highlightChunks(code, language, colors, CODE_CHUNK_LINES)
        return synchronized(this) {
            misses++
            entries.getOrPut(key) { chunks }
        }
    }

    /** DiffSyntax's limits, which keep a pathological block plain instead of slow (iOS `CodeSyntaxService`). */
    private fun highlights(code: String): Boolean {
        if (code.length > DiffSyntax.MAX_CHARACTERS) return false
        var lines = 1
        var start = 0
        while (true) {
            val end = code.indexOf('\n', start)
            if ((if (end < 0) code.length else end) - start > DiffSyntax.MAX_LINE) return false
            if (end < 0) return true
            if (++lines > DiffSyntax.MAX_LINES) return false
            start = end + 1
        }
    }

    @Synchronized
    fun clear() {
        entries.clear()
        misses = 0
    }
}

/** [code] uncoloured, [CODE_CHUNK_LINES] lines to a text. */
internal fun plainCode(code: String): List<AnnotatedString> {
    val chunks = ArrayList<AnnotatedString>()
    var start = 0
    var lines = 0
    var at = code.indexOf('\n')
    while (at >= 0) {
        if (++lines == CODE_CHUNK_LINES) {
            chunks.add(AnnotatedString(code.substring(start, at)))
            start = at + 1
            lines = 0
        }
        at = code.indexOf('\n', at + 1)
    }
    chunks.add(AnnotatedString(code.substring(start)))
    return chunks
}

/**
 * [content] drawn with the chunks [colored] for [before]: [colored] itself
 * when nothing changed, else its whole chunks that [content] still begins
 * with, and the rest plain until it is coloured again.
 */
internal fun plainAfter(colored: List<AnnotatedString>, before: String, content: String): List<AnnotatedString> {
    if (before == content) return colored
    val kept = ArrayList<AnnotatedString>()
    var at = 0
    for (chunk in colored.dropLast(1)) {
        if (!content.startsWith(chunk.text, at) || content.getOrNull(at + chunk.length) != '\n') break
        kept.add(chunk)
        at += chunk.length + 1
    }
    return kept + plainCode(content.substring(at))
}

/** SimpleSyntaxHighlighter's colours by token type. */
internal fun highlight(code: String, language: String?, colors: ChatColors): AnnotatedString =
    highlightChunks(code, language, colors, Int.MAX_VALUE).single()

/**
 * [highlight] as texts of [chunkLines] lines. Only emphasized tokens carry
 * a weight, and neighbouring tokens drawn alike share a span: every weight
 * is a font span, and those are what Compose merges pairwise.
 */
internal fun highlightChunks(code: String, language: String?, colors: ChatColors, chunkLines: Int): List<AnnotatedString> {
    val chunks = ArrayList<AnnotatedString>()
    var builder = AnnotatedString.Builder()
    val run = StringBuilder()
    var runColor = colors.syntaxDefault
    var runEmphasized = false
    var lines = 0
    fun flush() {
        if (run.isEmpty()) return
        builder.withStyle(ComposeSpanStyle(color = runColor, fontWeight = if (runEmphasized) FontWeight.SemiBold else null)) { append(run.toString()) }
        run.clear()
    }
    for (token in tokenizeCode(code, language)) {
        if (token.text == "\n" && ++lines == chunkLines) {
            flush()
            chunks.add(builder.toAnnotatedString())
            builder = AnnotatedString.Builder()
            lines = 0
            continue
        }
        val color = when (token.type) {
            SyntaxTokenType.Keyword, SyntaxTokenType.ControlFlow, SyntaxTokenType.Type, SyntaxTokenType.Modifier,
            SyntaxTokenType.Assignment, SyntaxTokenType.Comparison, SyntaxTokenType.Logical, SyntaxTokenType.Decorator,
            SyntaxTokenType.Import,
            -> colors.syntaxKeyword
            SyntaxTokenType.String, SyntaxTokenType.Regex -> colors.syntaxString
            SyntaxTokenType.Number, SyntaxTokenType.Boolean -> colors.syntaxNumber
            SyntaxTokenType.Function, SyntaxTokenType.Method -> colors.syntaxFunction
            SyntaxTokenType.Comment, SyntaxTokenType.Docstring -> colors.syntaxComment
            SyntaxTokenType.Bracket -> colors.syntaxBrackets[(token.nestLevel.coerceAtLeast(1) - 1) % 5]
            else -> colors.syntaxDefault
        }
        if (color != runColor || token.type.emphasized != runEmphasized) {
            flush()
            runColor = color
            runEmphasized = token.type.emphasized
        }
        run.append(token.text)
    }
    flush()
    chunks.add(builder.toAnnotatedString())
    return chunks
}

@Composable
private fun OptionsBlock(items: List<String>, onOptionPress: ((String) -> Unit)?) {
    val colors = HappyTheme.colors
    Column(
        modifier = Modifier.padding(vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(MarkdownSpec.optionGap),
    ) {
        for (item in items) {
            Box(
                modifier = Modifier
                    .testTag(MarkdownTags.OPTION)
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(MarkdownSpec.optionRadius))
                    .background(colors.surfaceHighest)
                    .then(if (onOptionPress != null) Modifier.clickable(role = Role.Button) { onOptionPress(item) } else Modifier)
                    .padding(horizontal = 12.dp, vertical = 8.dp),
            ) {
                Text(text = item, style = MarkdownSpec.optionText, color = colors.text)
            }
        }
    }
}

private fun columnWidth(chars: Int): Dp = (chars * MarkdownSpec.TABLE_CHAR_WIDTH + MarkdownSpec.TABLE_CELL_H_PADDING)
    .coerceIn(MarkdownSpec.TABLE_MIN_COL_WIDTH, MarkdownSpec.TABLE_MAX_COL_WIDTH).dp

/** A cell's characters, code's wider ones counted for the room they take (iOS `MarkdownLayout.cellLength`). */
private fun List<MarkdownSpan>.cellLength(): Int = sumOf { if (SpanStyle.Code in it.styles) kotlin.math.ceil(it.text.length * MarkdownSpec.TABLE_CODE_SCALE).toInt() else it.text.length }

/**
 * Each column's width: the estimate from its longest cell, which knows no
 * font, widened where a word needs more to stay on one line (a bold, wide or
 * enlarged one), up to the most a column may be (iOS `MarkdownLayout.columnWidths`).
 */
@Composable
private fun rememberColumnWidths(table: MarkdownBlock.Table): List<Dp> {
    val density = LocalDensity.current
    val fonts = LocalFontFamilyResolver.current
    return remember(table, density, fonts) {
        // In whole pixels, as the cell rounds its padding and its width.
        val padding = with(density) { 2 * MarkdownSpec.tableCellPaddingH.roundToPx() }
        fun word(spans: List<MarkdownSpan>, style: TextStyle): Int {
            // A formula is drawn to the room it has; its source's words aren't shown.
            val words = spans.filter { it.math == null }
            if (words.all { it.text.isBlank() }) return 0
            return kotlin.math.ceil(MultiParagraphIntrinsics(annotatedSpans(words, null, emptySet()), style, emptyList(), density, fonts, softWrap = true).minIntrinsicWidth).toInt()
        }
        table.headers.indices.map { c ->
            val cells = table.rows.mapNotNull { it.getOrNull(c) }
            val longest = maxOf(table.headers[c].cellLength(), cells.maxOfOrNull { it.cellLength() } ?: 0)
            val widest = maxOf(word(table.headers[c], MarkdownSpec.tableHeaderText), cells.maxOfOrNull { word(it, MarkdownSpec.tableCellText) } ?: 0)
            maxOf(columnWidth(longest), with(density) { (widest + padding).toDp() }).coerceAtMost(MarkdownSpec.TABLE_MAX_COL_WIDTH.dp)
        }
    }
}

@Composable
private fun TableRows(table: MarkdownBlock.Table, widths: List<Dp>, head: Color = HappyTheme.colors.surfaceHigh, line: Color = HappyTheme.colors.divider) {
    TableRow(table.headers, widths, header = true, divider = true, head, line)
    table.rows.forEachIndexed { index, row ->
        TableRow(table.headers.indices.map { row.getOrNull(it).orEmpty() }, widths, header = false, divider = index < table.rows.lastIndex, head, line)
    }
}

/**
 * A table as a card of its own (iOS `MarkdownLayout.tableCard`): one that
 * reaches past the far side scrolls whole across everything this is given,
 * edge to edge. [lane]: how far in from each side the card stands and stops,
 * in pixels, for the width given.
 */
@Composable
internal fun TableCard(table: MarkdownBlock.Table, modifier: Modifier = Modifier, lane: Density.(Int) -> Pair<Int, Int>) {
    val colors = HappyTheme.colors
    val shape = RoundedCornerShape(PeerSpec.radius)
    val ground = peerBubblePalette(colors, agent = true).background
    Box(
        modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).layout { measurable, constraints ->
            // Inside the scroll only the least width is the strip's own.
            val (start, end) = lane(constraints.minWidth)
            val placeable = measurable.measure(constraints.copy(minWidth = 0))
            layout(maxOf(constraints.minWidth, start + placeable.width + end), placeable.height) { placeable.placeRelative(start, 0) }
        },
    ) {
        CompositionLocalProvider(LocalLinkGround provides ground) {
            Column(Modifier.testTag(MarkdownTags.TABLE).peerDepth(shape, colors.dark).clip(shape).background(ground)) { TableRows(table, rememberColumnWidths(table), MarkdownSpec.tableHead(colors), MarkdownSpec.tableLine(colors)) }
        }
    }
}

@Composable
private fun TableBlock(table: MarkdownBlock.Table) {
    val colors = HappyTheme.colors
    val widths = rememberColumnWidths(table)
    val shape = RoundedCornerShape(8.dp)
    Box(
        modifier = Modifier
            .padding(vertical = 8.dp)
            .testTag(MarkdownTags.TABLE)
            .clip(shape)
            .border(1.dp, colors.divider, shape),
    ) {
        Column(modifier = Modifier.horizontalScroll(rememberScrollState())) {
            TableRows(table, widths)
        }
    }
}

@Composable
private fun TableRow(cells: List<List<MarkdownSpan>>, widths: List<Dp>, header: Boolean, divider: Boolean, head: Color, line: Color) {
    val colors = HappyTheme.colors
    Column {
        Row(modifier = Modifier.height(IntrinsicSize.Min)) {
            cells.forEachIndexed { index, spans ->
                Box(
                    modifier = Modifier
                        .width(widths[index])
                        .fillMaxHeight()
                        .background(if (header) head else Color.Transparent)
                        .padding(horizontal = MarkdownSpec.tableCellPaddingH, vertical = 8.dp),
                ) {
                    SpansText(
                        spans = spans,
                        style = if (header) MarkdownSpec.tableHeaderText else MarkdownSpec.tableCellText,
                        color = colors.text,
                    )
                }
                if (index < cells.lastIndex) Box(Modifier.width(1.dp).fillMaxHeight().background(line))
            }
        }
        if (divider) Box(Modifier.height(1.dp).width(widths.fold(0.dp) { a, b -> a + b } + (widths.size - 1).coerceAtLeast(0).dp).background(line))
    }
}
