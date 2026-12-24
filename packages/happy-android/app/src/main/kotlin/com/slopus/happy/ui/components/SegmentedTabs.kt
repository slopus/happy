package com.slopus.happy.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import com.slopus.happy.ui.home.BotKindSpec
import com.slopus.happy.ui.theme.HappyColors
import com.slopus.happy.ui.theme.HappyTheme

/**
 * A segmented control's picked segment: [light] in light mode; in dark mode
 * the grey iOS's UISegmentedControl raises (#636366), which stands out on
 * any dark track where surfaceHighest (#282828) all but vanishes.
 */
fun HappyColors.segmentThumb(light: Color = surfaceHighest): Color = if (dark) Color(0xFF636366) else light

/** One segment of [SegmentedTabs]: what it says and its test tag; a disabled one is dimmed and can't be picked. */
data class Segment(val label: String, val tag: String, val enabled: Boolean = true)

/**
 * A few views of one thing, as the app's segmented control draws them
 * (the bot kind header's and new work's: a 32 high track, 2
 * in, radius 9; the picked segment radius 7, in the text
 * colour; the others secondary; 13 semibold). Each segment is as wide as
 * its label plus 14 a side, at least 64; a pick other than [selected]
 * ticks and goes to [onPick]. Like iOS's UISegmentedControl, an opaque grey
 * track and a raised light thumb distinguish the selection even on a white
 * file toolbar. Dark mode uses the system grey thumb, not a second near-black.
 *
 * With [equal], every segment is as wide as the widest one needs and the
 * track as wide as they are, no wider (onboarding's provider sheet,
 * Kirill): where that is more than the room, they share it evenly and a
 * label too long for its share takes a second line.
 */
@Composable
fun SegmentedTabs(segments: List<Segment>, selected: Int, onPick: (Int) -> Unit, modifier: Modifier = Modifier, equal: Boolean = false) {
    val colors = HappyTheme.colors
    val haptics = LocalHapticFeedback.current
    val track = modifier
        .heightIn(min = BotKindSpec.segmentHeight)
        .clip(RoundedCornerShape(BotKindSpec.segmentRadius))
        .background(if (colors.dark) Color(0xFF2C2C2E) else Color(0xFFE5E5EA))
        .padding(BotKindSpec.segmentPadding)
    val items: @Composable () -> Unit = {
        segments.forEachIndexed { index, segment ->
            val picked = index == selected
            Box(
                Modifier
                    .testTag(segment.tag)
                    .widthIn(min = 64.dp)
                    .heightIn(min = BotKindSpec.segmentHeight - BotKindSpec.segmentPadding * 2)
                    .clip(RoundedCornerShape(BotKindSpec.segmentItemRadius))
                    .background(if (picked) colors.segmentThumb(light = Color.White) else Color.Transparent)
                    .clickable(enabled = segment.enabled, role = Role.Tab) {
                        if (!picked) {
                            haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
                            onPick(index)
                        }
                    }
                    .semantics { this.selected = picked }
                    .padding(horizontal = 14.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    segment.label,
                    style = BotKindSpec.segmentLabel,
                    color = (if (picked) colors.text else colors.textSecondary).let { if (segment.enabled) it else it.copy(alpha = 0.4f) },
                    textAlign = TextAlign.Center,
                    maxLines = if (equal) 2 else 1,
                )
            }
        }
    }
    if (!equal) return Row(track) { items() }
    Layout(items, track) { measurables, constraints ->
        // The widest label's segment, unless that leaves the room: then the room's share.
        val widest = measurables.maxOfOrNull { it.maxIntrinsicWidth(Constraints.Infinity) } ?: 0
        val width = if (constraints.hasBoundedWidth && measurables.isNotEmpty()) minOf(widest, constraints.maxWidth / measurables.size) else widest
        // Every segment as tall as the tallest, so a thumb never changes size between them.
        val height = maxOf(constraints.minHeight, measurables.maxOfOrNull { it.minIntrinsicHeight(width) } ?: 0)
        val even = measurables.map { it.measure(Constraints.fixed(width, height)) }
        layout(width * even.size, height) { even.forEachIndexed { i, it -> it.place(i * width, 0) } }
    }
}
