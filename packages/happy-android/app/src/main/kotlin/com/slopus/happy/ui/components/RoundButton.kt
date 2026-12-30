package com.slopus.happy.ui.components

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import com.slopus.happy.ui.components.PageProgressIndicator as CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.TileMode
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.takeOrElse
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.slopus.happy.ui.theme.HappyColors
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin

object RoundButtonTags {
    const val CONTAINER = "roundButton.container"
    const val LABEL = "roundButton.label"
    const val SPINNER = "roundButton.spinner"
}

/** RoundButton.tsx sizes: height, label size, horizontal padding. */
/**
 * The default display's fill, pressed fill and ink: black on the light
 * theme, near-white on the dark. Also what draws as a [RoundButton] with a
 * mark beside its words (Happy Cloud's Sign in with Apple).
 */
class RoundButtonFill(val background: Color, val pressed: Color, val text: Color, val disabled: Color) {
    companion object {
        fun of(colors: HappyColors) = RoundButtonFill(
            background = if (colors.dark) Color(0xFFF5F5F5) else colors.button.primaryBackground,
            pressed = if (colors.dark) Color(0xFFD9D9D9) else Color(0xFF333333),
            text = if (colors.dark) Color(0xFF111111) else colors.button.primaryTint,
            // The half-faded pill's grey over a white row, opaque (iOS's roundButtonFillDisabled).
            disabled = if (colors.dark) Color(0xFF7B7B7B) else Color(0xFF808080),
        )
    }
}

enum class RoundButtonSize(val height: Dp, val fontSize: Int, val paddingHorizontal: Dp) {
    Large(50.dp, 17, 24.dp),
    Normal(44.dp, 15, 20.dp),
    Small(32.dp, 13, 14.dp);

    /** Math.round(fontSize * 1.3) */
    val lineHeight: Int get() = (fontSize * 1.3).roundToInt()
}

/**
 * `Default` is the one filled action on a screen; `Inverted` is the quiet text
 * action under it; `Ghost` is a second action that is still a pill (iOS's
 * regular glass): the theme's surface, a little see-through, under the words
 * in the text colour, as easy to hit as the filled one. `Rainbow` is
 * the rainbow pill ([RainbowSpec]), for the one
 * action a step has the person find on the computer too.
 */
enum class RoundButtonDisplay { Default, Inverted, Ghost, Rainbow }

/**
 * Desktop's rainbow pill (cloud-connect.css's rainbow button, theme.css's
 * colours): a 100° gradient through [colors] over a tile twice the pill's
 * width, sliding one tile every [PERIOD_MS] (still while animations are
 * off), a soft white sheen from above ([sheen] in a 120% × 90% ellipse at
 * 50% −20%, gone by [SHEEN_FADE]), no border, and a white bold label with a
 * 0 1 2 shadow at 45% black.
 */
object RainbowSpec {
    val colors = listOf(0xFFE11D48, 0xFFEA580C, 0xFFB45309, 0xFF15803D, 0xFF0369A1, 0xFF6D28D9, 0xFFBE185D, 0xFFE11D48).map { Color(it) }
    /** CSS degrees: 0 points up, 90 right. */
    const val ANGLE = 100.0
    const val PERIOD_MS = 6_000
    val sheen = Color.White.copy(alpha = 0.28f)
    const val SHEEN_FADE = 0.6f
    val shadow = Color.Black.copy(alpha = 0.45f)
    val shadowOffset = 1.dp
    val shadowBlur = 2.dp
    /** Over the pill while pressed. */
    val pressed = Color.Black.copy(alpha = 0.12f)
}

/** [RainbowSpec]'s fill at [phase] (0 to 1) of its slide. */
private fun DrawScope.drawRainbow(phase: Float, pressed: Boolean) {
    val w = size.width
    val h = size.height
    val dx = sin(Math.toRadians(RainbowSpec.ANGLE)).toFloat()
    val dy = -cos(Math.toRadians(RainbowSpec.ANGLE)).toFloat()
    // CSS's gradient line for the double-width tile, through its centre; repeated, one period along x loops without a seam.
    val length = 2 * w * abs(dx) + h * abs(dy)
    val period = length / dx
    val centre = Offset(w - phase * period, h / 2)
    val half = Offset(dx * length / 2, dy * length / 2)
    drawRect(Brush.linearGradient(RainbowSpec.colors, start = centre - half, end = centre + half, tileMode = TileMode.Repeated))
    val sheen = Offset(w / 2, -0.2f * h)
    val ry = 0.9f * h
    scale(scaleX = 1.2f * w / ry, scaleY = 1f, pivot = sheen) {
        drawCircle(
            Brush.radialGradient(0f to RainbowSpec.sheen, RainbowSpec.SHEEN_FADE to RainbowSpec.sheen.copy(alpha = 0f), center = sheen, radius = ry),
            radius = ry,
            center = sheen,
        )
    }
    if (pressed) drawRect(RainbowSpec.pressed)
}

/** Over and under a filled label that may wrap; within the pill's own height while it is one line. */
private val WRAPPED_PADDING = 6.dp

/** [RoundButtonDisplay.Ghost]'s surface, see-through as Happy Cloud's cards are over their gradient. */
const val GHOST_SURFACE_ALPHA = 0.92f

/**
 * Spec: stretches to the parent's width, min width 64, min height from the
 * size, fully rounded. Filled: label semibold, one line, light pill with dark
 * text in the dark theme. Inverted: no fill, 8 vertical padding so the label
 * can wrap, label regular in the secondary text colour. Ghost: the filled
 * one's measures and label, on the surface at [GHOST_SURFACE_ALPHA] (the
 * pressed surface while pressed), the label in the text colour. Rainbow: the
 * filled one's measures on [RainbowSpec]'s fill, the label bold, white and
 * shadowed, darkened while pressed. Disabled, the filled pill is an opaque
 * grey ([RoundButtonFill.disabled]) and the others 50% opacity. While
 * loading the label keeps its space but is hidden under a spinner;
 * with a [loadingTitle] the spinner sits 10 before that title instead.
 * [wraps], a filled label takes the lines it needs and the pill grows with it.
 * [contentColor] replaces an Inverted label's secondary colour, for one on
 * a ground of its own (the first screen's gradient).
 */
@Composable
fun RoundButton(
    title: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    size: RoundButtonSize = RoundButtonSize.Large,
    display: RoundButtonDisplay = RoundButtonDisplay.Default,
    enabled: Boolean = true,
    loading: Boolean = false,
    loadingTitle: String? = null,
    contentColor: Color = Color.Unspecified,
    wraps: Boolean = false,
    /** At its label's sides; less than its size's only where two pills share a row. */
    paddingHorizontal: Dp = size.paddingHorizontal,
) {
    val colors = HappyTheme.colors
    val interactionSource = remember { MutableInteractionSource() }
    val pressed by interactionSource.collectIsPressedAsState()
    val inverted = display == RoundButtonDisplay.Inverted
    val rainbow = display == RoundButtonDisplay.Rainbow
    // Read only while drawing, so the slide redraws the pill and composes nothing.
    val phase = if (rainbow && !rememberReduceMotion()) {
        rememberInfiniteTransition(label = "rainbow").animateFloat(
            initialValue = 0f,
            targetValue = 1f,
            animationSpec = infiniteRepeatable(tween(RainbowSpec.PERIOD_MS, easing = LinearEasing)),
            label = "rainbowPhase",
        )
    } else null

    val background: Color
    val pressedBackground: Color
    val textColor: Color
    if (rainbow) {
        background = Color.Transparent
        pressedBackground = Color.Transparent
        textColor = Color.White
    } else if (inverted) {
        background = Color.Transparent
        pressedBackground = colors.surfacePressedOverlay
        textColor = contentColor.takeOrElse { colors.textSecondary }
    } else if (display == RoundButtonDisplay.Ghost) {
        background = colors.surface.copy(alpha = GHOST_SURFACE_ALPHA)
        pressedBackground = colors.surfacePressed.copy(alpha = GHOST_SURFACE_ALPHA)
        textColor = colors.text
    } else {
        val filled = RoundButtonFill.of(colors)
        background = if (enabled) filled.background else filled.disabled
        pressedBackground = filled.pressed
        textColor = filled.text
    }

    val density = LocalDensity.current
    val shadow = if (rainbow) {
        with(density) { Shadow(RainbowSpec.shadow, Offset(0f, RainbowSpec.shadowOffset.toPx()), RainbowSpec.shadowBlur.toPx()) }
    } else null
    Box(
        modifier = modifier
            .fillMaxWidth()
            // The filled pill greys out opaque ([RoundButtonFill.disabled]): nothing scrolling under it shows through.
            .alpha(if (enabled || display == RoundButtonDisplay.Default) 1f else 0.5f)
            .defaultMinSize(minWidth = 64.dp, minHeight = size.height)
            .testTag(RoundButtonTags.CONTAINER)
            .clip(RoundedCornerShape(percent = 50))
            .then(
                if (rainbow) Modifier.drawBehind { drawRainbow(phase?.value ?: 0f, pressed) }
                else Modifier.background(if (pressed) pressedBackground else background),
            )
            .clickable(
                interactionSource = interactionSource,
                indication = null,
                enabled = enabled && !loading,
                role = Role.Button,
                onClick = onClick,
            )
            .padding(horizontal = paddingHorizontal, vertical = if (inverted) 8.dp else if (wraps) WRAPPED_PADDING else 0.dp),
        contentAlignment = Alignment.Center,
    ) {
        val label = @Composable { text: String, visible: Boolean ->
            Text(
                text = text,
                style = happyTextStyle(
                    fontSize = size.fontSize,
                    lineHeight = size.lineHeight,
                    weight = if (inverted) FontWeight.Medium else if (rainbow) FontWeight.Bold else FontWeight.SemiBold,
                ).copy(shadow = shadow),
                color = textColor,
                textAlign = TextAlign.Center,
                maxLines = if (inverted || wraps) Int.MAX_VALUE else 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier
                    .alpha(if (visible) 1f else 0f)
                    .testTag(RoundButtonTags.LABEL),
            )
        }
        if (loading && loadingTitle != null) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                CircularProgressIndicator(modifier = Modifier.size(20.dp).testTag(RoundButtonTags.SPINNER), color = textColor, strokeWidth = 2.dp)
                label(loadingTitle, true)
            }
        } else {
            label(title, !loading)
            if (loading) {
                CircularProgressIndicator(modifier = Modifier.size(20.dp).testTag(RoundButtonTags.SPINNER), color = textColor, strokeWidth = 2.dp)
            }
        }
    }
}
