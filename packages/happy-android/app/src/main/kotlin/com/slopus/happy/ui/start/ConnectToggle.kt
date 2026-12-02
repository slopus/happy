package com.slopus.happy.ui.start

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.slopus.happy.ui.components.rememberReduceMotion
import com.slopus.happy.ui.connection.CloudProviderSpec
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle

/** iOS's ConnectToggleLayout.Metrics, in dp. */
object ConnectToggleSpec {
    val height = 48.dp
    /** The thumb in from the track's edge. */
    val inset = 4.dp
    /** Kept clear either side of a label in its half. */
    val labelPadding = 12.dp
    /** Between the toggle and Start under it. */
    val gap = 16.dp
    val label = happyTextStyle(fontSize = 15, lineHeight = 20, weight = FontWeight.SemiBold)
}

/**
 * The first screen's toggle (Connect's too), iOS's ConnectToggle: Happy
 * Cloud or My computer, two equal halves of a capsule as wide as Start
 * under it. A tap on a half only chooses it ([onSelect]), sliding the thumb
 * there; nothing moves on until Start. The track is a sign-in pill's
 * ([CloudProviderSpec]'s fill and line), the thumb the gradient's ink with
 * the chosen words in the pill's colour, as the "Last used" badge is. Each
 * half is a radio button to TalkBack, the chosen one selected.
 */
@Composable
fun ConnectToggle(
    labels: List<String>,
    tags: List<String>,
    selected: Int,
    onSelect: (Int) -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    val dark = HappyTheme.colors.dark
    val ink = if (dark) StartSpec.darkText else StartSpec.lightText
    val onInk = if (dark) StartSpec.lightText else StartSpec.darkText
    val haptics = LocalHapticFeedback.current
    val reduceMotion = rememberReduceMotion()
    val track = RoundedCornerShape(percent = 50)
    val position by animateFloatAsState(
        selected.toFloat(),
        if (reduceMotion) snap() else spring(dampingRatio = 0.86f, stiffness = 600f),
        label = "thumb",
    )
    val count = labels.size.coerceAtLeast(1)
    // No BoxWithConstraints: Start's column asks the toggle for its intrinsic width.
    Box(
        modifier
            .fillMaxWidth()
            .height(ConnectToggleSpec.height)
            .clip(track)
            .background(if (dark) CloudProviderSpec.darkFill else CloudProviderSpec.lightFill)
            .border(CloudProviderSpec.line, if (dark) CloudProviderSpec.darkLine else CloudProviderSpec.lightLine, track)
            .padding(ConnectToggleSpec.inset),
    ) {
        Box(
            Modifier
                .fillMaxWidth(1f / count)
                .fillMaxHeight()
                .graphicsLayer { translationX = size.width * position }
                .clip(track)
                .background(ink),
        )
        Row(Modifier.fillMaxWidth().fillMaxHeight().selectableGroup()) {
            labels.forEachIndexed { index, label ->
                val chosen = index == selected
                Box(
                    Modifier
                        .weight(1f)
                        .fillMaxHeight()
                        .clip(track)
                        .selectable(selected = chosen, enabled = enabled, role = Role.RadioButton) {
                            if (!chosen) {
                                haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
                                onSelect(index)
                            }
                        }
                        .testTag(tags[index]),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        label,
                        style = ConnectToggleSpec.label,
                        color = if (chosen) onInk else ink,
                        textAlign = TextAlign.Center,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.padding(horizontal = ConnectToggleSpec.labelPadding),
                    )
                }
            }
        }
    }
}

/** Where the agents run: the toggle's two halves, in its order. */
enum class StartWay { Cloud, Computer }
