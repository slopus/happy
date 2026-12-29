package com.slopus.happy.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.theme.HappyTheme
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.LocalRippleConfiguration
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.graphicsLayer

object HomeCardTags {
    const val DIVIDER = "homeCard.divider"
}

/**
 * Home's inset cards, the same on an agent connection's home and a Happy
 * account's (iOS's GroupedSidebarTokens and HomeCardLayout): each card a
 * quiet rounded block on the page's own surface, 16 in from the window's
 * sides, 24 between two.
 */
object HomeCardSpec {
    val inset = 16.dp
    val radius = 26.dp
    val gap = 24.dp
    /** Above the first card. */
    val contentTop = 8.dp
    /** A row's corner dot: waiting or unread. */
    val dot = 10.dp
    /** How long a row takes to its place when its list changes, and its card's corners to theirs. */
    const val MOVE_MS = 220
}

private val OPAQUE: () -> Float = { 1f }

/** [amount] (0 to 1) of what it is on shows, read as it is drawn. */
fun Modifier.shows(amount: () -> Float): Modifier = graphicsLayer { alpha = amount() }

/**
 * [content], with no light of a press on it while it is [away]. One it had as
 * it went would wait undrawn, and flash as it comes back.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun Unlit(away: Boolean, content: @Composable () -> Unit) =
    CompositionLocalProvider(LocalRippleConfiguration provides if (away && false) null else LocalRippleConfiguration.current, content = content)

/**
 * Where a row stands in its card (iOS's HomeCardPlace): the [first]
 * rounds the card's top corners, the [last] its bottom ones; a [separated]
 * row has a hairline under it.
 */
@Immutable
data class HomeCardPlace(val first: Boolean, val last: Boolean, val separated: Boolean = !last)

/**
 * One row's part of its card: [height] high in the content column, the
 * card's ground ([HappyTheme] `surfaceHigh`) with its top corners rounded
 * on the first row and its bottom ones on the last, a pressed row's
 * highlight clipped to them, and, when [HomeCardPlace.separated], a
 * hairline under the row from [dividerStart] (where its text starts, from
 * the card's edge) to the card's edge. [tag] marks the whole row. Where the
 * list's rows glide to their places ([glides]), a row that starts or stops
 * opening or closing its card rounds or squares its corners on the way.
 */
@Composable
fun HomeCardRow(
    place: HomeCardPlace,
    height: Dp,
    dividerStart: Dp,
    modifier: Modifier = Modifier,
    tag: String? = null,
    /** The row of what the tablet's main panel shows: its ground is the selected one. */
    selected: Boolean = false,
    glides: Boolean = false,
    /** It fills the room it is given, a card with neither the column nor its inset around it. */
    bare: Boolean = false,
    /** How much of what stands on its ground shows, and of the ground (0 to 1), read as it is drawn. */
    shows: () -> Float = OPAQUE,
    ground: () -> Float = OPAQUE,
    content: @Composable BoxScope.() -> Unit,
) {
    val colors = HappyTheme.colors
    val radius = HomeCardSpec.radius
    val spec = if (glides) tween<Float>(HomeCardSpec.MOVE_MS) else snap()
    val top = animateFloatAsState(if (place.first) 1f else 0f, spec, label = "card top")
    val foot = animateFloatAsState(if (place.last) 1f else 0f, spec, label = "card foot")
    val line = animateFloatAsState(if (place.separated) 1f else 0f, spec, label = "card divider")
    Box(
        modifier = modifier
            .then(if (bare) Modifier.fillMaxWidth() else Modifier.contentMaxWidth(LocalWindowLayout.current))
            .height(height)
            .then(if (tag != null) Modifier.testTag(tag) else Modifier)
            .then(if (selected) Modifier.semantics { this.selected = true } else Modifier)
            .padding(horizontal = if (bare) 0.dp else HomeCardSpec.inset),
    ) {
        Box(
            Modifier
                .fillMaxSize()
                .graphicsLayer {
                    shape = RoundedCornerShape(topStart = radius * top.value, topEnd = radius * top.value, bottomEnd = radius * foot.value, bottomStart = radius * foot.value)
                    clip = true
                    alpha = ground()
                }
                .background(if (selected) colors.surfaceSelected else colors.surfaceHigh),
        ) {
            Box(Modifier.fillMaxSize().shows(shows), content = content)
            if (place.separated || line.value > 0f) {
                Box(
                    modifier = Modifier
                        .graphicsLayer { alpha = line.value * shows() }
                        .align(Alignment.BottomStart)
                        .padding(start = dividerStart)
                        .fillMaxWidth()
                        .height(hairline())
                        .testTag(HomeCardTags.DIVIDER)
                        .background(colors.divider),
                )
            }
        }
    }
}
