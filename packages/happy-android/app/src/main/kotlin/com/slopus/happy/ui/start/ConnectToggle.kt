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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layoutId
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.constrainHeight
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
    /**
     * A half's pill (Happy Cloud's Beta), as iOS's: straddling the track's
     * top edge, its end 12 in from the half's, white on the gradient's violet
     * (5.7:1).
     */
    val badge = happyTextStyle(fontSize = 12, lineHeight = 16, weight = FontWeight.SemiBold)
    val badgeInset = 12.dp
    val badgePadding = 8.dp
    val badgeFill = Color(0xFF7C3AED)
}

/**
 * The first screen's toggle (Connect's too), iOS's ConnectToggle: Happy
 * Self Hosted or Happy Cloud, two equal halves of a capsule as wide as
 * Start under it, a half's [badges] pill (Happy Cloud's Beta) on the
 * track's top edge over it. A tap on a half only chooses it ([onSelect]), sliding the thumb
 * there; nothing moves on until Start. The track is a sign-in pill's
 * ([CloudProviderSpec]'s fill and line), the thumb the gradient's ink with
 * the chosen words in the pill's colour, as the "Last used" badge is. Each
 * half is a radio button to TalkBack, the chosen one selected, read with
 * its badge ("Happy Cloud, Beta"). The track is at least 48 tall. Both
 * halves grow together to fit wrapped labels clear of the badge.
 */
@Composable
fun ConnectToggle(
    labels: List<String>,
    tags: List<String>,
    selected: Int,
    onSelect: (Int) -> Unit,
    modifier: Modifier = Modifier,
    badges: List<String?> = emptyList(),
    enabled: Boolean = true,
) {
    val dark = HappyTheme.colors.dark
    val ink = if (dark) StartSpec.darkText else StartSpec.lightText
    val onInk = if (dark) StartSpec.lightText else StartSpec.darkText
    val haptics = LocalHapticFeedback.current
    val reduceMotion = rememberReduceMotion()
    val track = RoundedCornerShape(ConnectToggleSpec.height / 2)
    val thumb = RoundedCornerShape(ConnectToggleSpec.height / 2 - ConnectToggleSpec.inset)
    val direction = if (LocalLayoutDirection.current == LayoutDirection.Rtl) -1 else 1
    val position by animateFloatAsState(
        selected.toFloat(),
        if (reduceMotion) snap() else spring(dampingRatio = 0.86f, stiffness = 600f),
        label = "thumb",
    )
    val count = labels.size.coerceAtLeast(1)
    Layout(modifier = modifier.fillMaxWidth(), content = {
        Box(
            Modifier
                .clip(track)
                .background(if (dark) CloudProviderSpec.darkFill else CloudProviderSpec.lightFill)
                .border(CloudProviderSpec.line, if (dark) CloudProviderSpec.darkLine else CloudProviderSpec.lightLine, track)
                .padding(ConnectToggleSpec.inset),
        ) {
            Box(
                Modifier
                    .fillMaxWidth(1f / count)
                    .fillMaxHeight()
                    .graphicsLayer { translationX = direction * size.width * position }
                    .clip(thumb)
                    .background(ink),
            )
            Row(Modifier.fillMaxWidth().fillMaxHeight().selectableGroup()) {
                labels.forEachIndexed { index, label ->
                    val chosen = index == selected
                    val badge = badges.getOrNull(index)
                    Box(
                        Modifier
                            .weight(1f)
                            .fillMaxHeight()
                            .clip(thumb)
                            .selectable(selected = chosen, enabled = enabled, role = Role.RadioButton) {
                                if (!chosen) {
                                    haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
                                    onSelect(index)
                                }
                            }
                            .testTag(tags[index])
                            .then(if (badge != null) Modifier.clearAndSetSemantics { contentDescription = "$label, $badge" } else Modifier),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            label,
                            style = ConnectToggleSpec.label,
                            color = if (chosen) onInk else ink,
                            textAlign = TextAlign.Center,
                            modifier = Modifier.padding(horizontal = ConnectToggleSpec.labelPadding),
                        )
                    }
                }
            }
        }
        // The badges over the track's top edge, outside its clip; they take no touch, so a press on one chooses its half.
        labels.indices.forEach { index ->
            badges.getOrNull(index)?.let { badge ->
                Text(
                    badge,
                    style = ConnectToggleSpec.badge,
                    color = Color.White,
                    textAlign = TextAlign.Center,
                    modifier = Modifier
                        .layoutId(index)
                        .testTag(ConnectToggleTags.badge(index))
                        .clearAndSetSemantics {}
                        .clip(RoundedCornerShape(ConnectToggleSpec.badgePadding * 2))
                        .background(ConnectToggleSpec.badgeFill)
                        .padding(horizontal = ConnectToggleSpec.badgePadding),
                )
            }
        }
    }) { children, constraints ->
        // Start's intrinsic-width column takes its width from the buttons. The toggle wraps to that width.
        if (!constraints.hasBoundedWidth) return@Layout layout(0, 0) {}
        val width = constraints.maxWidth
        val inset = ConnectToggleSpec.badgeInset.roundToPx()
        val badges = children.drop(1).map { child ->
            val index = child.layoutId as Int
            val end = width * (index + 1) / count - inset
            // A lone long Waitlist badge can use the whole top edge.
            val start = if (children.size == 2) inset else width * index / count + inset
            val pill = child.measure(Constraints(maxWidth = (end - start).coerceAtLeast(0)))
            pill to end - pill.width
        }
        val halfBadge = (badges.maxOfOrNull { it.first.height } ?: 0) / 2
        val extra = (halfBadge - StartGallerySpec.margin.roundToPx()).coerceAtLeast(0)
        val natural = children.first().minIntrinsicHeight(width) + 2 * halfBadge
        val height = constraints.constrainHeight(maxOf(ConnectToggleSpec.height.roundToPx(), natural) + extra)
        val body = children.first().measure(Constraints.fixed(width, (height - extra).coerceAtLeast(0)))
        layout(width, height) {
            body.placeRelative(0, extra)
            badges.forEach { (pill, x) -> pill.placeRelative(x, extra - pill.height / 2) }
        }
    }
}

object ConnectToggleTags {
    fun badge(index: Int) = "connectToggle.badge.$index"
}

/** Where the agents run: the toggle's two halves, in its order. */
enum class StartWay { SelfHosted, Cloud }
