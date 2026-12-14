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
import androidx.compose.foundation.layout.offset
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
import androidx.compose.ui.graphics.Shadow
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
}

/**
 * Happy Desktop, small: its welcome (the Self Hosted / Cloud toggle and
 * Self host on this computer) or, after Setup Happy Cloud, the rainbow
 * Continue mobile onboarding alone, with room around it. Fixed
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
    /** Round the Cloud guide's one button: the sky's room above and below it. */
    val cloudSkyPadding = 40.dp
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
    /** Desktop's secondary pills and its toggle's track: foreground at 6%, its edge at 16%. */
    val quiet = Color(0x0FFFFFFF)
    val quietLine = Color(0x29FFFFFF)
    val white = Color(0xFFFFFFFF)
    /** Desktop's action label on its white fill. */
    val ink = Color(0xFF14112E)
    val beta = Color(0xFF7C3AED)
    /** Continue mobile onboarding's rainbow, Desktop's at 100°, still. */
    val rainbow = listOf(
        Color(0xFFE11D48), Color(0xFFEA580C), Color(0xFFB45309), Color(0xFF15803D),
        Color(0xFF0369A1), Color(0xFF6D28D9), Color(0xFFBE185D), Color(0xFFE11D48),
    )
}

/**
 * Happy on the computer, small, dark and still, as wide as the guide's
 * words: a window titled "Happy desktop app on your computer" (its three
 * coloured dots before it) over Desktop's dark sky. [DesktopGuide.SelfHosted]
 * shows its welcome, the Self Hosted / Cloud toggle (Self Hosted chosen,
 * Cloud's Beta) over a white Self host on this computer;
 * [DesktopGuide.Cloud] the rainbow Continue mobile onboarding alone, roomy
 * in the sky. Every control one width, hugging the widest label; what
 * isn't to be clicked is faded, and a desktop arrow
 * rests in the end of the one that is, past its words. A picture only:
 * nothing in it can be tapped, and a screen reader hears it as one ("Happy
 * desktop app on your computer, Self host on this computer").
 */
@Composable
fun DesktopMiniature(guide: DesktopGuide, modifier: Modifier = Modifier) {
    val spec = DesktopMiniatureSpec
    val shape = RoundedCornerShape(spec.radius)
    val title = stringResource(R.string.start_desktop_preview)
    val selfHost = stringResource(R.string.start_desktop_self_host)
    val resume = stringResource(R.string.start_desktop_continue)
    val selfHosted = stringResource(R.string.start_toggle_self_hosted)
    val cloud = stringResource(R.string.start_toggle_cloud)
    // Sized in dp, as a picture is: the phone's text size doesn't grow the computer's.
    val density = LocalDensity.current
    fun type(size: Int, weight: FontWeight = FontWeight.Normal) = with(density) { happyTextStyle(fontSize = 1, lineHeight = 1, weight = weight).copy(fontSize = size.dp.toSp(), lineHeight = (size + 3).dp.toSp()) }
    val caption = type(10)
    val label = type(12, FontWeight.SemiBold)
    val measurer = rememberTextMeasurer()
    val selfHosting = guide == DesktopGuide.SelfHosted
    Column(
        modifier
            .fillMaxWidth()
            .clip(shape)
            .background(spec.ground)
            .border(1.dp, spec.line, shape)
            .clearAndSetSemantics { contentDescription = "$title, ${if (selfHosting) selfHost else resume}" },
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
                val labels = if (selfHosting) listOf(text(selfHost), (maxOf(text(selfHosted), text(cloud)) + spec.side) * 2 - spec.side * 2)
                else listOf(text(resume))
                minOf(labels.max() + spec.side * 2, maxWidth - spec.margin * 2)
            }
            Column(
                Modifier.width(width).padding(vertical = if (selfHosting) spec.skyPadding else spec.cloudSkyPadding),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(spec.controlGap),
            ) {
                if (selfHosting) {
                    MiniToggle(selfHosted, cloud, label, Modifier.fillMaxWidth().alpha(spec.FADED))
                    MiniButton(selfHost, label, Modifier.background(spec.white), spec.ink)
                } else {
                    MiniButton(
                        resume, label.copy(shadow = Shadow(Color(0x73000000), Offset(0f, 2f), 4f)),
                        // Desktop's rainbow at 100°, its top sheen over it.
                        Modifier
                            .background(Brush.linearGradient(spec.rainbow, start = Offset.Zero, end = Offset(Float.POSITIVE_INFINITY, 300f)))
                            .background(Brush.verticalGradient(0f to Color.White.copy(alpha = 0.28f), 0.6f to Color.Transparent)),
                        spec.white,
                    )
                }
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

/** Desktop's Self Hosted / Cloud toggle, small, with Self Hosted chosen and Cloud's Beta tag. */
@Composable
private fun MiniToggle(selfHosted: String, cloud: String, style: TextStyle, modifier: Modifier = Modifier) {
    val spec = DesktopMiniatureSpec
    val pill = RoundedCornerShape(percent = 50)
    // Room over it for Cloud's Beta, inside the fade's layer, which clips.
    Box(modifier.padding(top = 7.dp)) {
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = spec.controlHeight)
                .clip(pill)
                .background(spec.quiet)
                .border(1.dp, spec.quietLine, pill)
                .padding(2.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.weight(1f).heightIn(min = spec.controlHeight - 4.dp).clip(pill).background(spec.white), contentAlignment = Alignment.Center) {
                Text(selfHosted, style = style, color = spec.ink, maxLines = 1)
            }
            Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
                Text(cloud, style = style, color = spec.white, maxLines = 1)
            }
        }
        Text(
            stringResource(R.string.start_toggle_beta),
            style = style.copy(fontSize = style.fontSize * 0.75f, lineHeight = style.lineHeight * 0.75f, fontWeight = FontWeight.Bold),
            color = spec.white,
            modifier = Modifier.align(Alignment.TopEnd).offset(x = (-8).dp, y = (-7).dp).clip(pill).background(spec.beta).padding(horizontal = 5.dp, vertical = 1.dp),
        )
    }
}
