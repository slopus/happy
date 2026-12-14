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
import androidx.compose.ui.geometry.Offset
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
    const val TOGGLE = "desktopMiniature.toggle"
    /** The button the guide says to click, the cursor on it. */
    const val BUTTON = "desktopMiniature.button"
    /** The other action, faded. */
    const val OTHER = "desktopMiniature.other"
    const val CURSOR = "desktopMiniature.cursor"
}

/**
 * Happy Desktop's welcome, small (desktop's dark first screen, its toggle
 * and both its actions, as /vault/files/onboarding-review-qr/desktop
 * 01-welcome-self-hosted.png shows them). Fixed colours and sizes, since it
 * is a picture of the computer's screen, not of this phone's theme or text
 * size.
 */
object DesktopMiniatureSpec {
    /** Under the steps, and from the miniature to the note under it. */
    val gap = 16.dp
    val noteGap = 12.dp
    val radius = 12.dp
    val titleBar = 24.dp
    val dot = 7.dp
    val toggleHeight = 28.dp
    val buttonHeight = 30.dp
    /** Over and under the controls in the sky, and between them. */
    val skyPadding = 24.dp
    val controlGap = 10.dp
    /**
     * The controls' one width: the widest of desktop's labels with [side]
     * at each end (room for the cursor past the words), the toggle's
     * halves holding theirs too, and never past the window less [margin].
     */
    val side = 20.dp
    val margin = 16.dp
    /** The cursor's tip, this far in from its button's end (inside [side], clear of the words) and [TIP_DOWN] of its height down. */
    val tipInset = 15.dp
    const val TIP_DOWN = 0.62f
    val cursor = 18.dp
    /** What isn't to be clicked: the toggle and the other action. */
    const val FADED = 0.55f
    val ground = Color(0xFF07060F)
    val bar = Color(0xFF15141F)
    val line = Color(0xFF2A2940)
    val violet = Color(0xCC7A35F0)
    val blue = Color(0xB31E46F0)
    val caption = Color(0xFFD1D1E8)
    val dots = listOf(Color(0xFFFF5F57), Color(0xFFFEBC2E), Color(0xFF28C840))
    val track = Color(0xFF15141C)
    val trackLine = Color(0x30FFFFFF)
    val thumb = Color(0xFFFFFFFF)
    val thumbText = Color(0xFF121217)
    val offText = Color(0xFFFFFFFF)
    /** Self host on this computer: desktop's white primary. */
    val primary = Color(0xFFFFFFFF)
    val primaryText = Color(0xFF121217)
    /** Resume mobile onboarding: desktop's quiet secondary. */
    val quiet = Color(0xFF16151D)
    val quietLine = Color(0x33FFFFFF)
    val quietText = Color(0xFFE4E4EE)
    val or = Color(0x80FFFFFF)
}

/**
 * Happy on the computer, small, dark and still, as wide as the guide's
 * words: a window titled "Happy desktop app on your computer" (three window
 * dots before it), and in it desktop's welcome, the dark sky, the Self
 * Hosted / Cloud toggle with Self Hosted chosen, and both actions, a white
 * "Self host on this computer", "or", and a quiet "Resume mobile
 * onboarding", all one width hugging the widest label. The one [guide] says
 * to click is whole, a desktop arrow resting in its end past the words; the
 * toggle and the other action are faded. A picture only: nothing in it can
 * be tapped, and a screen reader hears it as one ("Happy desktop app on
 * your computer, Self host on this computer").
 */
@Composable
fun DesktopMiniature(guide: DesktopGuide, modifier: Modifier = Modifier) {
    val spec = DesktopMiniatureSpec
    val shape = RoundedCornerShape(spec.radius)
    val title = stringResource(R.string.start_desktop_preview)
    val selfHost = stringResource(R.string.start_desktop_self_host)
    val resume = stringResource(R.string.start_desktop_resume)
    val selfHosted = stringResource(R.string.start_toggle_self_hosted)
    val cloud = stringResource(R.string.start_toggle_cloud)
    // Sized in dp, as a picture is: the phone's text size doesn't grow the computer's.
    val density = LocalDensity.current
    fun type(size: Int, weight: FontWeight = FontWeight.Normal) = with(density) { happyTextStyle(fontSize = 1, lineHeight = 1, weight = weight).copy(fontSize = size.dp.toSp(), lineHeight = (size + 3).dp.toSp()) }
    val caption = type(10)
    val label = type(12, FontWeight.SemiBold)
    val measurer = rememberTextMeasurer()
    val clicks = guide == DesktopGuide.SelfHosted
    Column(
        modifier
            .fillMaxWidth()
            .clip(shape)
            .background(spec.ground)
            .border(1.dp, spec.line, shape)
            .clearAndSetSemantics { contentDescription = "$title, ${if (clicks) selfHost else resume}" },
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
                val actions = maxOf(text(selfHost), text(resume)) + spec.side * 2
                val toggle = (maxOf(text(selfHosted), text(cloud)) + spec.side) * 2
                minOf(maxOf(actions, toggle), maxWidth - spec.margin * 2)
            }
            Column(Modifier.width(width).padding(vertical = spec.skyPadding), horizontalAlignment = Alignment.CenterHorizontally) {
                MiniToggle(selfHosted, cloud, label, Modifier.fillMaxWidth().alpha(spec.FADED).testTag(DesktopMiniatureTags.TOGGLE))
                Spacer(Modifier.height(spec.controlGap))
                MiniButton(selfHost, label, spec.primary, spec.primaryText, null, clicks)
                Text(stringResource(R.string.start_or), style = caption, color = spec.or, modifier = Modifier.padding(vertical = 6.dp))
                MiniButton(resume, label, spec.quiet, spec.quietText, spec.quietLine, !clicks)
            }
        }
    }
}

/** One of desktop's two actions, small: [fill] with an optional [outline]; the arrow on it when it is the one to click, faded when not. */
@Composable
private fun MiniButton(text: String, style: TextStyle, fill: Color, ink: Color, outline: Color?, clicked: Boolean) {
    val spec = DesktopMiniatureSpec
    val pill = RoundedCornerShape(percent = 50)
    Box(Modifier.fillMaxWidth().then(if (clicked) Modifier.testTag(DesktopMiniatureTags.BUTTON) else Modifier.alpha(spec.FADED).testTag(DesktopMiniatureTags.OTHER))) {
        Box(
            Modifier
                .fillMaxWidth()
                .heightIn(min = spec.buttonHeight)
                .clip(pill)
                .background(fill)
                .then(if (outline != null) Modifier.border(1.dp, outline, pill) else Modifier)
                .padding(horizontal = spec.side),
            contentAlignment = Alignment.Center,
        ) {
            // A longer translation gets smaller rather than cut, and stays clear of the cursor.
            BasicText(
                text, style = style.copy(color = ink, textAlign = TextAlign.Center), maxLines = 1, overflow = TextOverflow.Ellipsis,
                autoSize = TextAutoSize.StepBased(minFontSize = style.fontSize * 0.7f, maxFontSize = style.fontSize, stepSize = 0.25.sp),
            )
        }
        if (clicked) Cursor(Modifier.matchParentSize().testTag(DesktopMiniatureTags.CURSOR))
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

/** Desktop's Self Hosted / Cloud toggle, small, with Self Hosted chosen. */
@Composable
private fun MiniToggle(selfHosted: String, cloud: String, style: TextStyle, modifier: Modifier = Modifier) {
    val spec = DesktopMiniatureSpec
    val pill = RoundedCornerShape(percent = 50)
    Row(
        modifier
            .heightIn(min = spec.toggleHeight)
            .clip(pill)
            .background(spec.track)
            .border(1.dp, spec.trackLine, pill)
            .padding(2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.weight(1f).heightIn(min = spec.toggleHeight - 4.dp).clip(pill).background(spec.thumb), contentAlignment = Alignment.Center) {
            Text(selfHosted, style = style, color = spec.thumbText, maxLines = 1)
        }
        Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
            Text(cloud, style = style, color = spec.offText, maxLines = 1)
        }
    }
}
