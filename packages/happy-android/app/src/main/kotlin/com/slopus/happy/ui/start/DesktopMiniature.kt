package com.slopus.happy.ui.start

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.slopus.happy.R
import com.slopus.happy.ui.theme.happyTextStyle

object DesktopMiniatureTags {
    /** The button the guide says to click, the cursor on it. */
    const val BUTTON = "desktopMiniature.button"
    const val CURSOR = "desktopMiniature.cursor"
    const val CODE = "desktopMiniature.code"
}

/** Which of Happy Desktop's screens a [DesktopMiniature] shows, and the button on it to click. */
enum class DesktopView {
    /** The welcome's Self-host Happy card: Self host on this computer, to click. */
    SelfHosted,
    /** The welcome's I started from mobile card: its live code, to scan from this phone. */
    StartedFromMobile,
}

/**
 * Happy Desktop's welcome, small: its Self-host Happy card or its I
 * started from mobile card with the code. Fixed
 * colours and sizes: a picture of the computer's screen, not of this
 * phone's theme or text size.
 */
object DesktopMiniatureSpec {
    /** Under the steps. */
    val gap = 16.dp
    val radius = 12.dp
    val titleBar = 24.dp
    val dot = 7.dp
    val controlHeight = 28.dp
    val controlGap = 8.dp
    val skyPadding = 22.dp
    /** The Cloud guide's window, inside its steps: less sky over and under. */
    val compactSkyPadding = 14.dp
    /** Desktop's Happy code on I started from mobile: a white disc this wide, its modules across, and the share of the disc they span. */
    val code = 76.dp
    const val CODE_MODULES = 21
    const val CODE_SPAN = 0.62f
    /** The code's middle: Happy's H, in Desktop's violet, over this many clear modules. */
    val mark = Color(0xFF6D28D9)
    const val MARK_MODULES = 5
    /** The controls' one width: the widest label with [side] at each end (room for the cursor), never past the window less [margin]. */
    val side = 20.dp
    val margin = 16.dp
    /** The cursor's tip, this far in from its button's end and [TIP_DOWN] of its height down: past the words. */
    val tipInset = 15.dp
    const val TIP_DOWN = 0.62f
    val cursor = 18.dp
    /** What isn't to be clicked. */
    const val FADED = 0.55f
    val ground = Color(0xFF07060F)
    val bar = Color(0xFF15141F)
    val line = Color(0xFF2A2940)
    val violet = Color(0xCC7A35F0)
    val blue = Color(0xB31E46F0)
    val caption = Color(0xFFD1D1E8)
    val dots = listOf(Color(0xFFFF5F57), Color(0xFFFEBC2E), Color(0xFF28C840))
    val white = Color(0xFFFFFFFF)
    /** Desktop's action label on its white fill. */
    val ink = Color(0xFF14112E)
}

/**
 * Happy on the computer, small, dark and still, as wide as the guide's
 * words: a window titled "Happy desktop app on your computer" (its three
 * coloured dots before it) over Desktop's dark sky, showing one card of its
 * welcome. [DesktopView.SelfHosted]: "Self-host Happy", faded, over a white
 * Self host on this computer with a desktop arrow resting in its end.
 * [DesktopView.StartedFromMobile]: "I started from mobile" over Desktop's round
 * Happy code (a drawing, not a code anything reads). [compact] keeps less sky round
 * them. A picture only: nothing in it can be tapped, and a screen reader
 * hears it as one ("Happy desktop app on your computer, Self host on this
 * computer").
 */
@Composable
fun DesktopMiniature(view: DesktopView, modifier: Modifier = Modifier, compact: Boolean = false) {
    val spec = DesktopMiniatureSpec
    val shape = RoundedCornerShape(spec.radius)
    val title = stringResource(R.string.start_desktop_preview)
    val selfHost = stringResource(R.string.start_desktop_self_host)
    val heading = stringResource(if (view == DesktopView.SelfHosted) R.string.start_desktop_self_host_card else R.string.start_desktop_from_mobile)
    // Sized in dp, as a picture is: the phone's text size doesn't grow the computer's.
    val density = LocalDensity.current
    fun type(size: Int, weight: FontWeight = FontWeight.Normal) = with(density) { happyTextStyle(fontSize = 1, lineHeight = 1, weight = weight).copy(fontSize = size.dp.toSp(), lineHeight = (size + 3).dp.toSp()) }
    val caption = type(10)
    val label = type(12, FontWeight.SemiBold)
    val measurer = rememberTextMeasurer()
    val selfHosting = view == DesktopView.SelfHosted
    val action = if (selfHosting) selfHost else heading
    Column(
        modifier
            .fillMaxWidth()
            .clip(shape)
            .background(spec.ground)
            .border(1.dp, spec.line, shape)
            .clearAndSetSemantics { contentDescription = "$title, $action" },
    ) {
        Box(Modifier.fillMaxWidth().height(spec.titleBar).background(spec.bar).padding(horizontal = 9.dp)) {
            Row(Modifier.align(Alignment.CenterStart), horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                spec.dots.forEach { Box(Modifier.size(spec.dot).clip(CircleShape).background(it)) }
            }
            Text(
                title, style = caption, color = spec.caption, textAlign = TextAlign.Center, maxLines = 1, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.align(Alignment.Center).fillMaxWidth().padding(horizontal = 40.dp),
            )
        }
        BoxWithConstraints(
            Modifier
                .fillMaxWidth()
                // Desktop's sky: violet and blue from the top right and the bottom left over near-black.
                .background(Brush.radialGradient(listOf(spec.violet, spec.blue.copy(alpha = 0.35f), Color.Transparent), center = Offset(Float.POSITIVE_INFINITY, 0f), radius = 420f))
                .background(Brush.radialGradient(listOf(spec.blue, spec.violet.copy(alpha = 0.3f), Color.Transparent), center = Offset(0f, Float.POSITIVE_INFINITY), radius = 420f)),
            contentAlignment = Alignment.Center,
        ) {
            val width = with(density) {
                val text = { s: String -> measurer.measure(s, label).size.width.toDp() }
                minOf(maxOf(text(action), text(heading)) + spec.side * 2, maxWidth - spec.margin * 2)
            }
            Column(
                Modifier.width(width).padding(vertical = if (compact) spec.compactSkyPadding else spec.skyPadding),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(spec.controlGap),
            ) {
                Text(heading, style = label, color = spec.white, textAlign = TextAlign.Center, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.alpha(if (selfHosting) spec.FADED else 1f))
                if (selfHosting) MiniButton(selfHost, label, Modifier.background(spec.white), spec.ink) else MiniCode(Modifier.size(spec.code))
            }
        }
    }
}

/** One of Desktop's actions, small, on [fill]: whole with the arrow when it is the one to click, faded when not. */
@Composable
private fun MiniButton(text: String, style: TextStyle, fill: Modifier, ink: Color) {
    val spec = DesktopMiniatureSpec
    val pill = RoundedCornerShape(percent = 50)
    Box(Modifier.fillMaxWidth().testTag(DesktopMiniatureTags.BUTTON)) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = spec.controlHeight).clip(pill).then(fill).padding(horizontal = spec.side),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.Center,
        ) {
            // A longer translation gets smaller rather than cut, and stays clear of the cursor.
            BasicText(
                text, style = style.copy(color = ink, textAlign = TextAlign.Center), maxLines = 1, overflow = TextOverflow.Ellipsis,
                autoSize = TextAutoSize.StepBased(minFontSize = style.fontSize * 0.7f, maxFontSize = style.fontSize, stepSize = 0.25.sp),
            )
        }
        Cursor(Modifier.matchParentSize().testTag(DesktopMiniatureTags.CURSOR))
    }
}

/** Desktop's arrow, black with a white outline, its tip [DesktopMiniatureSpec.tipInset] in from the end of the button under it. */
@Composable
private fun Cursor(modifier: Modifier) {
    val spec = DesktopMiniatureSpec
    Canvas(modifier) {
        val tip = Offset(size.width - spec.tipInset.toPx(), size.height * spec.TIP_DOWN)
        val u = spec.cursor.toPx() / 18f
        // The classic arrow, 18 tall, from its tip.
        val arrow = Path().apply {
            moveTo(tip.x, tip.y)
            listOf(0f to 15f, 3.6f to 11.6f, 6.2f to 17.4f, 8.8f to 16.3f, 6.3f to 10.7f, 11.2f to 10.7f).forEach { (x, y) -> lineTo(tip.x + x * u, tip.y + y * u) }
            close()
        }
        drawPath(arrow, Color.White, style = Stroke(width = 2.4f * u, join = StrokeJoin.Round))
        drawPath(arrow, Color.Black)
    }
}

/**
 * Desktop's welcome code, drawn: round dots and three rounded finders on
 * white. A fixed pattern, not a code anything reads.
 */
@Composable
private fun MiniCode(modifier: Modifier) {
    val spec = DesktopMiniatureSpec
    Canvas(modifier.testTag(DesktopMiniatureTags.CODE)) {
        val radius = size.minDimension / 2
        val middle = Offset(size.width / 2, size.height / 2)
        // Desktop's disc: a faint violet rim, white inside, the code square with its quiet space round it.
        drawCircle(spec.violet.copy(alpha = 0.5f), radius = radius, center = middle)
        drawCircle(spec.white, radius = radius * 0.96f, center = middle)
        val n = spec.CODE_MODULES
        val cell = radius * 2 * spec.CODE_SPAN / n
        val corner = middle - Offset(cell * n / 2, cell * n / 2)
        val finders = listOf(0 to 0, n - 7 to 0, 0 to n - 7)
        val clear = (n - spec.MARK_MODULES) / 2 until (n + spec.MARK_MODULES) / 2 + 1
        fun inFinder(x: Int, y: Int) = finders.any { (fx, fy) -> x in fx - 1..fx + 7 && y in fy - 1..fy + 7 }
        for (y in 0 until n) for (x in 0 until n) {
            // A steady scatter, about half the modules.
            if (inFinder(x, y) || x in clear && y in clear || (x * 7 + y * 13 + x * y) % 5 >= 2) continue
            drawCircle(spec.ink, radius = cell * 0.42f, center = corner + Offset((x + 0.5f) * cell, (y + 0.5f) * cell))
        }
        for ((fx, fy) in finders) {
            val origin = corner + Offset(fx * cell, fy * cell)
            drawRoundRect(spec.ink, origin + Offset(cell / 2, cell / 2), Size(cell * 6, cell * 6), CornerRadius(cell * 2), style = Stroke(width = cell))
            drawRoundRect(spec.ink, origin + Offset(cell * 2, cell * 2), Size(cell * 3, cell * 3), CornerRadius(cell))
        }
        // Happy's H: three squares a side and one between, in the clear middle.
        val square = cell * spec.MARK_MODULES / 3.4f
        val step = square * 1.2f
        val start = middle - Offset(step * 1.5f - (step - square) / 2, step * 1.5f - (step - square) / 2)
        for ((col, row) in listOf(0 to 0, 0 to 1, 0 to 2, 1 to 1, 2 to 0, 2 to 1, 2 to 2)) {
            drawRoundRect(spec.mark, start + Offset(col * step, row * step), Size(square, square), CornerRadius(square * 0.2f))
        }
    }
}
