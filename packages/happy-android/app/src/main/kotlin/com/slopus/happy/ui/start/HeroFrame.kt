package com.slopus.happy.ui.start

import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import com.slopus.happy.ui.components.RoundButtonSize
import com.slopus.happy.ui.connection.CloudSpec
import com.slopus.happy.ui.connection.LoginActionsRoom
import com.slopus.happy.ui.connection.fadedEdges

/**
 * A window's onboarding art and gaps, one answer for every screen that
 * stands its art and title where the first screen does ([HeroColumn],
 * [HeroLead]), so neither moves from one to the next. Four ways to sign in
 * under four slides
 * ([com.slopus.happy.ui.connection.LoginScreen]) leave the least room, so
 * they decide: in a window short of it every screen has the one smaller art.
 */
internal data class HeroFrame(
    /** The art's square: every Hero's, a Status's and the Letter's. */
    val art: Dp,
    val artGap: Dp,
    val dotsGap: Dp,
    /** Between two ways to sign in. */
    val waysGap: Dp,
) {
    companion object {
        /** For what is left of the window inside its bars; larger on a tablet, in a window that has the room. */
        fun of(width: Dp, height: Dp): HeroFrame = with(StartGallerySpec) {
            when {
                height < shortHeight -> HeroFrame(artShort, artGapShort, dotsGapShort, waysGapShort)
                else -> HeroFrame(if (width >= tabletWidth) artTablet else art, artGap, dotsGap, StartSpec.buttonGap)
            }
        }
    }
}

/**
 * As tall as the art's top is down the window, on every screen alike, and
 * nothing seen: the slides' words and two buttons are measured, and the
 * slides centred between the ⋮'s row and the buttons, or as near it as the
 * sign-in's four ways ([LoginActionsRoom]) leave them room for. In a window
 * short of that they rise beside the ⋮ as far as those need. [viewport] is
 * the window's height inside its bars, in pixels.
 */
@Composable
internal fun HeroLead(frame: HeroFrame, viewport: Int) {
    val ink = heroText()
    Layout(
        contents = listOf(
            { SlideWordsRoom(StartSlides, own = null, textColor = ink, secondaryColor = ink) },
            { LoginActionsRoom(frame) },
        ),
        modifier = Modifier.clearAndSetSemantics {},
    ) { (words, ways), constraints ->
        val loose = Constraints(maxWidth = constraints.maxWidth)
        val slides = listOf(frame.art, frame.artGap, frame.dotsGap, StartGallerySpec.dotTarget).sumOf { it.roundToPx() } +
            words.single().measure(loose).height
        val margin = StartGallerySpec.margin.roundToPx()
        // Under the ⋮'s row, kept clear (no logotype, Steve).
        val top = CloudSpec.barHeight.roundToPx() + margin
        val two = (RoundButtonSize.Large.height * 2 + StartSpec.buttonGap + CloudSpec.bottomLine).roundToPx()
        val room = viewport - margin - slides
        val lowest = room - ways.single().measure(loose).height
        layout(constraints.maxWidth, if (lowest >= top) minOf(top + (room - two - top) / 2, lowest) else maxOf(lowest, margin)) {}
    }
}

/**
 * A screen on the gradient: its [hero], the art first, at [HeroLead], and
 * its [actions] at the bottom of the window. What is under the art only
 * grows down. Words too tall to stay [StartGallerySpec.margin] clear of the
 * actions there (large text, a note over the buttons) rise as far as that
 * takes and never past the bar; past that it all scrolls or, [pinned], the
 * hero alone, fading at the foot, and the actions stay where they are. What
 * scrolls goes on under the bar and the system's, never faded there.
 * [after] comes last and takes no room.
 *
 * [pinned], the actions ride [lift] pixels up over the keyboard, and what
 * scrolls ends [margin] over them wherever they are: the art's line is the
 * one it has with the keyboard down. [more]: whether there is anything to
 * see past the foot, where the scroll has room there that holds nothing.
 */
@Composable
internal fun HeroColumn(
    frame: HeroFrame,
    viewport: Int,
    hero: @Composable () -> Unit,
    actions: @Composable () -> Unit,
    modifier: Modifier = Modifier,
    pinned: Boolean = false,
    scroll: ScrollState = rememberScrollState(),
    /** On what scrolls, from the screen's top. */
    page: Modifier = Modifier,
    margin: Dp = StartGallerySpec.margin,
    lift: () -> Int = { 0 },
    more: () -> Boolean = { true },
    after: @Composable () -> Unit = {},
) {
    val density = LocalDensity.current
    val over = WindowInsets.systemBars.union(WindowInsets.displayCutout).getTop(density)
    val under = with(density) { over.toDp() }
    if (pinned) return Layout(
        contents = listOf(
            {
                Layout(
                    contents = listOf({ HeroLead(frame, viewport) }, hero),
                    modifier = Modifier.fadedEdges(scroll, top = false, more = more).verticalScroll(scroll).then(page).padding(top = under),
                ) { (lead, heroes), constraints ->
                    val width = constraints.maxWidth
                    val loose = Constraints(maxWidth = width)
                    val words = heroes.single().measure(loose)
                    // The window's room over the actions, their margin already taken: it is this scroll's own height.
                    val y = heroTop(lead.single().measure(loose).height, constraints.minHeight + lift() - words.height)
                    layout(width, maxOf(constraints.minHeight, y + words.height)) {
                        words.place(Alignment.CenterHorizontally.align(words.width, width, layoutDirection), y)
                    }
                }
            },
            actions, after,
        ),
        modifier = Modifier.fillMaxSize().then(modifier),
    ) { (scrolls, groups, last), constraints ->
        val width = constraints.maxWidth
        val loose = Constraints(maxWidth = width)
        val buttons = groups.single().measure(loose)
        val rest = last.map { it.measure(loose) }
        val up = lift()
        val room = (viewport - buttons.height - margin.roundToPx() - up).coerceAtLeast(0)
        val words = scrolls.single().measure(Constraints.fixed(width, room + over))
        layout(width, viewport) {
            words.place(0, -over)
            buttons.place(Alignment.CenterHorizontally.align(buttons.width, width, layoutDirection), viewport - buttons.height - up)
            rest.forEach { it.place(0, viewport) }
        }
    }
    Layout(
        contents = listOf({ HeroLead(frame, viewport) }, hero, actions, after),
        modifier = Modifier.fillMaxSize().upBy(over).verticalScroll(scroll).padding(top = under).then(modifier),
    ) { (lead, heroes, groups, last), constraints ->
        val width = constraints.maxWidth
        val loose = Constraints(maxWidth = width)
        val words = heroes.single().measure(loose)
        val buttons = groups.single().measure(loose)
        val rest = last.map { it.measure(loose) }
        val clear = margin.roundToPx()
        val y = heroTop(lead.single().measure(loose).height, viewport - buttons.height - clear - words.height)
        val height = maxOf(viewport, y + words.height + clear + buttons.height)
        layout(width, height) {
            words.place(Alignment.CenterHorizontally.align(words.width, width, layoutDirection), y)
            buttons.place(Alignment.CenterHorizontally.align(buttons.width, width, layoutDirection), height - buttons.height)
            rest.forEach { it.place(0, height) }
        }
    }
}

/** The art's top: on the [line] every hero has, or as far over it as the words need ([lowest]), and never past the bar for them. */
private fun Density.heroTop(line: Int, lowest: Int): Int = minOf(line, maxOf(lowest, CloudSpec.barHeight.roundToPx()))

/** Taller by [px] at its top, over what is above it, taking no more room. */
private fun Modifier.upBy(px: Int) = layout { measurable, constraints ->
    val placed = measurable.measure(constraints.copy(minHeight = constraints.minHeight + px, maxHeight = constraints.maxHeight + px))
    layout(placed.width, placed.height - px) { placed.place(0, -px) }
}
