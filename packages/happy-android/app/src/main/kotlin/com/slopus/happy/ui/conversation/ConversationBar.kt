package com.slopus.happy.ui.conversation

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.ui.chat.LinkSpinner
import com.slopus.happy.ui.chat.LinkStatusSpec
import com.slopus.happy.ui.components.MaterialSymbols
import com.slopus.happy.ui.components.RecomposeProbe
import com.slopus.happy.ui.components.ShimmerSpec
import com.slopus.happy.ui.components.ShimmerText
import com.slopus.happy.ui.components.StatusDot
import com.slopus.happy.ui.components.TitleWithStatus
import com.slopus.happy.ui.components.TopBar
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.tablet.BackOrSidebarToggle
import com.slopus.happy.ui.theme.HappyTheme

/** The header of a chat that doesn't exist yet (iOS 323fb2e9f, ConversationHeader). */
object ConversationHeaderSpec {
    /** Its name and status fade in with the first send, ease-out, mostly over early. */
    const val FADE_MILLIS = 250
    val easing = androidx.compose.animation.core.CubicBezierEasing(0f, 0f, 0.58f, 1f)
}

/** The bar's status line: its words, dot, whether the dot pulses and whether the words shimmer. */
internal data class BarStatus(val text: String, val dot: Color?, val pulsing: Boolean = false, val shimmer: Boolean = false, val spins: Boolean = false)

/**
 * A conversation's top bar, the one every conversation has: an agent's
 * chat ([ConversationScreen]) and a channel's or DM's
 * ([com.slopus.happy.ui.messaging.ChannelScreen]) alike. Spec: [TopBar] on
 * the content column, so Back and the actions' glyphs sit on the messages'
 * keyline; Back (the sidebar's toggle on a tablet panel's root); [title]
 * in title large on one line over one [status] line in body small,
 * secondary, whose room is always kept, so neither the title nor the
 * transcript moves when the status changes; then [actions], icon buttons
 * with 24 glyphs. The title and the status are one button that opens the
 * details ([onDetails]: the agent's page, a channel's people and
 * settings). No ground and no divider of its own: the screen's glass is
 * its ground ([com.slopus.happy.ui.components.GlassBarLayout]).
 *
 * [shown] false, the bar is Back alone and the name and status fade in
 * when it turns (a chat not made yet). [running], the title shimmers.
 */
@Composable
internal fun ConversationBar(
    title: String,
    status: BarStatus,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
    onDetails: (() -> Unit)? = null,
    detailsLabel: String = stringResource(R.string.conversation_details),
    shown: Boolean = true,
    running: Boolean = false,
    /** A private task's: a lock before the title. */
    locked: Boolean = false,
    /** [title] is a draft's placeholder, "New Tab": italic and secondary, in the same line, so nothing moves when it gets one. */
    placeholder: Boolean = false,
    /** Over a clear header, what scrolls passes under Back: it sits on its own raised round, lightly shadowed. */
    floating: Boolean = false,
    /** After [title] and never cut with it: the emoji of a person's status. */
    mark: String? = null,
    actions: @Composable RowScope.() -> Unit = {},
) {
    val colors = HappyTheme.colors
    TopBar(
        title = {
            RecomposeProbe.mark(ConversationScreenTags.PROBE_BAR)
            val style = MaterialTheme.typography.bodySmall
            // Until the chat exists the bar is Back alone: it is plainly the empty chat. Its name
            // and status fade in with the first send (iOS 323fb2e9f, ConversationHeader).
            val alpha by animateFloatAsState(
                if (shown) 1f else 0f,
                tween(ConversationHeaderSpec.FADE_MILLIS, easing = ConversationHeaderSpec.easing),
                label = "title",
            )
            // The title opens the details, as iOS's header capsule and Telegram's do.
            Box(
                Modifier
                    .graphicsLayer { this.alpha = alpha }
                    .then(if (shown) Modifier else Modifier.clearAndSetSemantics {})
                    .clip(MaterialTheme.shapes.small)
                    .then(
                        if (onDetails != null) {
                            Modifier.clickable(enabled = shown, role = Role.Button, onClickLabel = detailsLabel, onClick = onDetails)
                        } else {
                            Modifier
                        },
                    )
                    .testTag(ConversationScreenTags.TITLE_BUTTON),
            ) {
                TitleWithStatus(
                    status = status,
                    statusStyle = style,
                    title = {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            if (locked) {
                                com.slopus.happy.ui.components.Icon(
                                    com.slopus.happy.ui.components.Ionicon.LockClosed, 16.dp, colors.text,
                                    Modifier.testTag(ConversationScreenTags.TITLE_LOCK),
                                )
                            }
                            ShimmerText(
                                title,
                                style = LocalTextStyle.current.let { if (placeholder) it.copy(fontStyle = androidx.compose.ui.text.font.FontStyle.Italic) else it },
                                baseColor = if (placeholder) colors.textSecondary else colors.text,
                                highlightColor = ShimmerSpec.sheen(colors.text, colors.surface),
                                shimmering = running,
                                // The bar stays while the agent works: its sweep runs on the RenderThread, the main thread idle.
                                onRenderThread = true,
                                modifier = Modifier.then(if (mark != null) Modifier.weight(1f, fill = false) else Modifier).testTag(ConversationScreenTags.TITLE),
                            )
                            if (mark != null) androidx.compose.material3.Text(mark, maxLines = 1, softWrap = false, modifier = Modifier.testTag(ConversationScreenTags.TITLE_MARK))
                        }
                    },
                ) { line ->
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(if (line.spins) LinkStatusSpec.gap else 6.dp),
                        modifier = Modifier
                            .testTag(ConversationScreenTags.SUBTITLE)
                            .semantics { liveRegion = LiveRegionMode.Polite },
                    ) {
                        if (line.spins) LinkSpinner(colors.textSecondary)
                        line.dot?.let { StatusDot(it, pulsing = line.pulsing, onRenderThread = true) }
                        ShimmerText(
                            line.text,
                            style = style,
                            baseColor = colors.textSecondary,
                            highlightColor = ShimmerSpec.sheen(colors.textSecondary, colors.surface),
                            shimmering = line.shimmer,
                            onRenderThread = true,
                            modifier = Modifier.testTag(ConversationScreenTags.STATUS),
                        )
                    }
                }
            }
        },
        navigationIcon = {
            BackOrSidebarToggle {
                IconButton(
                    onClick = onBack,
                    modifier = (if (floating) Modifier.padding(4.dp).shadow(4.dp, CircleShape, ambientColor = Color.Black.copy(alpha = 0.25f), spotColor = Color.Black.copy(alpha = 0.25f)).background(colors.surfaceHigh, CircleShape) else Modifier)
                        .testTag(ConversationScreenTags.BACK),
                ) {
                    Icon(MaterialSymbols.ArrowBack, stringResource(R.string.common_back))
                }
            }
        },
        actions = actions,
        // On the content column, so back and the actions' glyphs sit on the messages' keyline.
        modifier = modifier.contentMaxWidth(LocalWindowLayout.current).testTag(ConversationScreenTags.BAR),
    )
}
