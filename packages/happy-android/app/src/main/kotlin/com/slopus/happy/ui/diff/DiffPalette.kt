package com.slopus.happy.ui.diff

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.slopus.happy.diff.DiffLayout
import com.slopus.happy.diff.DiffLineType
import com.slopus.happy.diff.SpanKind
import com.slopus.happy.ui.theme.HappyColors
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.RoleToken
import com.slopus.happy.ui.theme.AppMono
import com.slopus.happy.ui.theme.RnLineHeightStyle
import kotlin.math.ceil
import kotlin.math.roundToInt

object DiffTags {
    const val CHUNK = "diff.chunk"
    const val NEW_FILE = "diff.newFile"
    const val FILE = "diff.file"
    const val GUTTER = "diff.gutter"
    const val LINE = "diff.line"
    const val HUNK = "diff.hunk"
    const val MESSAGE = "diff.message"
    const val SHOW_MORE = "diff.showMore"
    const val HEADER = "diff.header"
    const val SPLIT_ROW = "diff.splitRow"
    const val IMAGE = "diff.image"
    const val CHEVRON = "diff.chevron"
    const val SIZE_HINT = "diff.sizeHint"
    const val OPEN_FILE = "diff.openFile"
    const val COPYABLE = "diff.copyable"
    const val COPY = "diff.copy"
    const val MARKDOWN_FACE = "diff.markdownFace"
    const val SPINNER = "diff.spinner"
    const val SYNTAX_PENDING = "diff.syntaxPending"
    const val SYNTAX_READY = "diff.syntaxReady"
}

/** DiffPalette.ts over theme.ts `diff.*`: the renderer's flat colour set. */
@Immutable
data class DiffPalette(
    val surface: Color,
    val rowAdd: Color,
    val rowDel: Color,
    val gutterAdd: Color,
    val gutterDel: Color,
    val gutterBorder: Color,
    val lineNumber: Color,
    val markerAdd: Color,
    val markerDel: Color,
    val wordAdd: Color,
    val wordDel: Color,
    val hunkBg: Color,
    val hunkText: Color,
    val sectionText: Color,
    val syntax: Map<SpanKind, Color>,
    val divider: Color,
    val text: Color,
    val textSecondary: Color,
) {
    val plain: Color get() = syntax.getValue(SpanKind.Plain)

    fun rowBg(type: DiffLineType) = when (type) {
        DiffLineType.Add -> rowAdd
        DiffLineType.Del -> rowDel
        DiffLineType.Ctx -> Color.Transparent
    }

    fun gutterBg(type: DiffLineType) = when (type) {
        DiffLineType.Add -> gutterAdd
        DiffLineType.Del -> gutterDel
        DiffLineType.Ctx -> Color.Transparent
    }

    fun marker(type: DiffLineType) = when (type) {
        DiffLineType.Add -> markerAdd
        DiffLineType.Del -> markerDel
        DiffLineType.Ctx -> lineNumber
    }
}

private fun c(hex: Long) = Color(hex or 0xFF000000)

/**
 * The renderer's colours that come from a theme role
 * ([com.slopus.happy.ui.theme.ThemeRoleMap]): theme.ts's light and dark
 * `diff` (tuned against GitHub's), unless a library theme names the role.
 */
object DiffTokens {
    private fun t(name: String, role: String, light: Long, dark: Long) = RoleToken("DiffPalette.$name", role, c(light), c(dark))

    val rowAdd = t("rowAdd", "diff-added-bg", 0xE6FFEC, 0x12261E)
    val rowDel = t("rowDel", "diff-removed-bg", 0xFFEBE9, 0x25171C)
    val gutterBorder = t("gutterBorder", "diff-outline", 0xD8DEE4, 0x21262D)
    val lineNumber = t("lineNumber", "diff-line-number-text", 0x959DA5, 0x6E7681)
    val markerAdd = t("markerAdd", "diff-success", 0x1A7F37, 0x3FB950)
    val markerDel = t("markerDel", "diff-error", 0xCF222E, 0xF85149)
    val wordAdd = t("wordAdd", "diff-inline-added-bg", 0xABF2BC, 0x1F6F2E)
    val wordDel = t("wordDel", "diff-inline-removed-bg", 0xFFC1C0, 0x8B2C2F)
    val hunkBg = t("hunkBg", "diff-hunk-header-bg", 0xF1F8FF, 0x161B22)
    val hunkText = t("hunkText", "diff-hunk-header-text", 0x005CC5, 0x58A6FF)
    val sectionText = t("sectionText", "diff-context-text", 0x6E7781, 0x8B949E)

    /** Syntax colours by span, from the code roles; plain, tags and attributes keep their own. */
    val syntax: Map<SpanKind, RoleToken> = mapOf(
        SpanKind.Keyword to t("syntax.keyword", "code-keyword", 0xCF222E, 0xFF7B72),
        SpanKind.Str to t("syntax.string", "code-string", 0x0A3069, 0xA5D6FF),
        SpanKind.Comment to t("syntax.comment", "code-comment", 0x6E7781, 0x8B949E),
        SpanKind.Number to t("syntax.number", "code-number", 0x0550AE, 0x79C0FF),
        SpanKind.Function to t("syntax.function", "code-function", 0x8250DF, 0xD2A8FF),
        SpanKind.Operator to t("syntax.operator", "code-operator", 0x0550AE, 0x79C0FF),
        SpanKind.Punctuation to t("syntax.punctuation", "code-punctuation", 0x1F2328, 0xE6EDF3),
        SpanKind.Type to t("syntax.type", "code-type", 0x953800, 0xFFA657),
        SpanKind.Variable to t("syntax.variable", "code-variable", 0x953800, 0xFFA657),
    )

    val all: List<RoleToken> = listOf(rowAdd, rowDel, gutterBorder, lineNumber, markerAdd, markerDel, wordAdd, wordDel, hunkBg, hunkText, sectionText) + syntax.values
}

/** theme.ts light `diff`: what no role covers. */
private val lightSyntax = mapOf(
    SpanKind.Plain to c(0x1F2328), SpanKind.Tag to c(0x116329), SpanKind.Attr to c(0x0550AE),
)

private val darkSyntax = mapOf(
    SpanKind.Plain to c(0xE6EDF3), SpanKind.Tag to c(0x7EE787), SpanKind.Attr to c(0x79C0FF),
)

/** useDiffPalette, with the active theme's roles. */
@Composable
@ReadOnlyComposable
fun diffPalette(): DiffPalette = diffPalette(HappyTheme.colors)

fun diffPalette(colors: HappyColors): DiffPalette {
    val dark = colors.dark
    return DiffPalette(
        surface = colors.surface, rowAdd = DiffTokens.rowAdd.of(colors), rowDel = DiffTokens.rowDel.of(colors),
        gutterAdd = if (dark) c(0x1B4721) else c(0xCCFFD8), gutterDel = if (dark) c(0x78191B) else c(0xFFD7D5),
        gutterBorder = DiffTokens.gutterBorder.of(colors), lineNumber = DiffTokens.lineNumber.of(colors),
        markerAdd = DiffTokens.markerAdd.of(colors), markerDel = DiffTokens.markerDel.of(colors),
        wordAdd = DiffTokens.wordAdd.of(colors), wordDel = DiffTokens.wordDel.of(colors),
        hunkBg = DiffTokens.hunkBg.of(colors), hunkText = DiffTokens.hunkText.of(colors), sectionText = DiffTokens.sectionText.of(colors),
        syntax = (if (dark) darkSyntax else lightSyntax) + DiffTokens.syntax.mapValues { it.value.of(colors) },
        divider = colors.divider, text = colors.text, textSecondary = colors.textSecondary,
    )
}

/**
 * DiffMetrics.tsx: mono text at [fontSize] (12 on phones), lines
 * `round(fontSize x 1.5)` high, the font's measured advance width, and
 * layout.ts's gutter width from it.
 */
@Immutable
data class DiffMetrics(val fontSize: Float, val lineHeight: Dp, val charWidth: Dp) {
    /** Mono at [fontSize], every line [lineHeight] high. */
    val code: TextStyle get() = TextStyle(fontFamily = AppMono, fontSize = fontSize.sp, lineHeight = lineHeight.value.sp, lineHeightStyle = RnLineHeightStyle)

    /** Line numbers and hunk headers: one size down, same line height. */
    val small: TextStyle get() = code.copy(fontSize = (fontSize - 1).sp)

    fun gutterWidth(maxLineNo: Int, showLineNumbers: Boolean): Dp = DiffLayout.gutterWidth(charWidth.value, maxLineNo, showLineNumbers).dp

    /** Two characters, the marker column. */
    val markerWidth: Dp get() = ceil(charWidth.value * 2).dp

    companion object {
        const val DEFAULT_FONT_SIZE = 12f
    }
}

/** useDiffMetrics with MonoProbe: 50 Ms measured once per size. */
@Composable
fun rememberDiffMetrics(fontSize: Float = DiffMetrics.DEFAULT_FONT_SIZE): DiffMetrics {
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    return remember(fontSize, measurer, density) {
        val lineHeight = (fontSize * 1.5f).roundToInt().dp
        val probe = DiffMetrics(fontSize, lineHeight, 0.dp)
        val width = measurer.measure("M".repeat(50), probe.code).size.width / 50f
        val charWidth = with(density) { width.toDp() }.takeIf { it.value in fontSize * 0.35f..fontSize * 1.2f } ?: (fontSize * 0.6f).dp
        probe.copy(charWidth = charWidth)
    }
}
