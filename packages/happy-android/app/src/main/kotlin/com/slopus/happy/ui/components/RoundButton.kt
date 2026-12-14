package com.slopus.happy.ui.components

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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.takeOrElse
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.slopus.happy.ui.theme.HappyColors
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlin.math.roundToInt

object RoundButtonTags {
    const val CONTAINER = "roundButton.container"
    const val LABEL = "roundButton.label"
}

/** RoundButton.tsx sizes: height, label size, horizontal padding. */
/**
 * The default display's fill, pressed fill and ink: black on the light
 * theme, near-white on the dark. Also what draws as a [RoundButton] with a
 * mark beside its words (Happy Cloud's Sign in with Apple).
 */
class RoundButtonFill(val background: Color, val pressed: Color, val text: Color) {
    companion object {
        fun of(colors: HappyColors) = RoundButtonFill(
            background = if (colors.dark) Color(0xFFF5F5F5) else colors.button.primaryBackground,
            pressed = if (colors.dark) Color(0xFFD9D9D9) else Color(0xFF333333),
            text = if (colors.dark) Color(0xFF111111) else colors.button.primaryTint,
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

/** `Default` is the one filled action on a screen; `Inverted` is the quiet text action under it. */
enum class RoundButtonDisplay { Default, Inverted }

/** A [RoundButton]'s mark before its title. */
object RoundButtonSpec {
    val icon = 22.dp
    val iconGap = 8.dp
}

/**
 * Spec: stretches to the parent's width, min width 64, min height from the
 * size, fully rounded. Filled: label semibold, one line, light pill with dark
 * text in the dark theme. Inverted: no fill, 8 vertical padding so the label
 * can wrap, label regular in the secondary text colour. Disabled is 50%
 * opacity. While loading the label keeps its space but is hidden under a spinner;
 * with a [loadingTitle] the spinner sits 10 before that title instead.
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
    /** A mark before the title in its colour, [RoundButtonSpec.icon] square (Setup Happy Cloud's Cloud mark). */
    icon: androidx.compose.ui.graphics.painter.Painter? = null,
) {
    val colors = HappyTheme.colors
    val interactionSource = remember { MutableInteractionSource() }
    val pressed by interactionSource.collectIsPressedAsState()
    val inverted = display == RoundButtonDisplay.Inverted

    val background: Color
    val pressedBackground: Color
    val textColor: Color
    if (inverted) {
        background = Color.Transparent
        pressedBackground = colors.surfacePressedOverlay
        textColor = contentColor.takeOrElse { colors.textSecondary }
    } else {
        val filled = RoundButtonFill.of(colors)
        background = filled.background
        pressedBackground = filled.pressed
        textColor = filled.text
    }

    Box(
        modifier = modifier
            .fillMaxWidth()
            .alpha(if (enabled) 1f else 0.5f)
            .defaultMinSize(minWidth = 64.dp, minHeight = size.height)
            .testTag(RoundButtonTags.CONTAINER)
            .clip(RoundedCornerShape(percent = 50))
            .background(if (pressed) pressedBackground else background)
            .clickable(
                interactionSource = interactionSource,
                indication = null,
                enabled = enabled && !loading,
                role = Role.Button,
                onClick = onClick,
            )
            .padding(horizontal = size.paddingHorizontal, vertical = if (inverted) 8.dp else 0.dp),
        contentAlignment = Alignment.Center,
    ) {
        val label = @Composable { text: String, visible: Boolean ->
            Text(
                text = text,
                style = happyTextStyle(
                    fontSize = size.fontSize,
                    lineHeight = size.lineHeight,
                    weight = if (inverted) FontWeight.Medium else FontWeight.SemiBold,
                ),
                color = textColor,
                textAlign = TextAlign.Center,
                maxLines = if (inverted) Int.MAX_VALUE else 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier
                    .alpha(if (visible) 1f else 0f)
                    .testTag(RoundButtonTags.LABEL),
            )
        }
        if (loading && loadingTitle != null) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                CircularProgressIndicator(modifier = Modifier.size(20.dp), color = textColor, strokeWidth = 2.dp)
                label(loadingTitle, true)
            }
        } else if (icon != null) {
            Row(
                modifier = Modifier.alpha(if (loading) 0f else 1f),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(RoundButtonSpec.iconGap),
            ) {
                androidx.compose.foundation.Image(
                    painter = icon,
                    contentDescription = null,
                    colorFilter = androidx.compose.ui.graphics.ColorFilter.tint(textColor),
                    modifier = Modifier.size(RoundButtonSpec.icon),
                )
                label(title, true)
            }
            if (loading) {
                CircularProgressIndicator(modifier = Modifier.size(20.dp), color = textColor, strokeWidth = 2.dp)
            }
        } else {
            label(title, !loading)
            if (loading) {
                CircularProgressIndicator(modifier = Modifier.size(20.dp), color = textColor, strokeWidth = 2.dp)
            }
        }
    }
}
