package com.slopus.happy.ui.start

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.Constraints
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
 * they decide: in a window short of it every screen has the smaller art.
 */
internal data class HeroFrame(
    /** The art, and the square it is centred in. */
    val art: Dp,
    val slot: Dp,
    val artGap: Dp,
    val dotsGap: Dp,
    /** The least kept over the art, and between the words and the buttons. */
    val margin: Dp,
    /** Between two ways to sign in. */
    val waysGap: Dp,
) {
    companion object {
        /** For what is left of the window inside its bars. */
        fun of(height: Dp): HeroFrame = with(StartGallerySpec) {
            when {
                height < compactHeight -> HeroFrame(artTight, artTight, artGapTight, dotsGapTight, marginTight, waysGapTight)
                height < tightHeight -> HeroFrame(artCompact, artCompact, artGapCompact, dotsGapCompact, marginTight, waysGapTight)
                else -> HeroFrame(art, artSlot, artGap, dotsGap, margin, StartSpec.buttonGap)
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
        val slides = listOf(frame.slot, frame.artGap, frame.dotsGap, StartGallerySpec.dotTarget).sumOf { it.roundToPx() } +
            words.single().measure(loose).height
        val margin = frame.margin.roundToPx()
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
 * grows down. Words too tall to clear the actions there (large text, a note
 * over the buttons) rise as far as that takes; past the window it all
 * scrolls or, [pinned], the hero alone, fading at both ends, and the
 * actions stay where they are. [after] comes last and takes no room.
 */
@Composable
internal fun HeroColumn(
    frame: HeroFrame,
    viewport: Int,
    hero: @Composable () -> Unit,
    actions: @Composable () -> Unit,
    modifier: Modifier = Modifier,
    pinned: Boolean = false,
    after: @Composable () -> Unit = {},
) {
    val scroll = rememberScrollState()
    if (pinned) return Layout(
        contents = listOf(
            {
                Layout(contents = listOf({ HeroLead(frame, viewport) }, hero), modifier = Modifier.fadedEdges(scroll).verticalScroll(scroll)) { (lead, heroes), constraints ->
                    val width = constraints.maxWidth
                    val loose = Constraints(maxWidth = width)
                    val words = heroes.single().measure(loose)
                    val margin = frame.margin.roundToPx()
                    val aligned = lead.single().measure(loose).height
                    // The window's room over the actions, their margin already taken: it is this scroll's own height.
                    val lowest = constraints.minHeight - words.height
                    val bar = CloudSpec.barHeight.roundToPx() + margin
                    val y = if (lowest >= margin) minOf(aligned, lowest) else minOf(aligned, bar)
                    layout(width, maxOf(constraints.minHeight, y + words.height + if (lowest >= margin) 0 else margin)) {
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
        val room = (viewport - buttons.height - frame.margin.roundToPx()).coerceAtLeast(0)
        val words = scrolls.single().measure(Constraints.fixed(width, room))
        layout(width, viewport) {
            words.place(0, 0)
            buttons.place(Alignment.CenterHorizontally.align(buttons.width, width, layoutDirection), viewport - buttons.height)
            rest.forEach { it.place(0, viewport) }
        }
    }
    Layout(
        contents = listOf({ HeroLead(frame, viewport) }, hero, actions, after),
        modifier = Modifier.fillMaxSize().verticalScroll(scroll).then(modifier),
    ) { (lead, heroes, groups, last), constraints ->
        val width = constraints.maxWidth
        val loose = Constraints(maxWidth = width)
        val words = heroes.single().measure(loose)
        val buttons = groups.single().measure(loose)
        val rest = last.map { it.measure(loose) }
        val margin = frame.margin.roundToPx()
        val aligned = lead.single().measure(loose).height
        val lowest = viewport - buttons.height - margin - words.height
        val y = if (lowest >= margin) minOf(aligned, lowest) else aligned
        val height = maxOf(viewport, y + words.height + margin + buttons.height)
        layout(width, height) {
            words.place(Alignment.CenterHorizontally.align(words.width, width, layoutDirection), y)
            buttons.place(Alignment.CenterHorizontally.align(buttons.width, width, layoutDirection), height - buttons.height)
            rest.forEach { it.place(0, height) }
        }
    }
}
