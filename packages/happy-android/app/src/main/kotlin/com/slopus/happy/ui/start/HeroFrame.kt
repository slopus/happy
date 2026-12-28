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
import com.slopus.happy.ui.connection.LoginActionsRoom

/**
 * A window's onboarding art and gaps, one answer for every screen that
 * stands its art and title where the first screen does ([HeroColumn],
 * [HeroLead]), so neither moves from one to the next. Four ways to sign in
 * under four slides
 * ([com.slopus.happy.ui.connection.LoginScreen]) leave the least room, so
 * they decide: in a window short of it every screen has the smaller art.
 */
internal data class HeroFrame(
    /** The art's square. */
    val art: Dp,
    val artGap: Dp,
    val dotsGap: Dp,
    /** The least kept over the art, and between the words and the buttons. */
    val margin: Dp,
    /** Between two ways to sign in. */
    val waysGap: Dp,
) {
    companion object {
        /** For what is left of the window inside its bars. */
        fun of(width: Dp, height: Dp): HeroFrame = with(StartGallerySpec) {
            when {
                height < compactHeight -> HeroFrame(artTight, artGapTight, dotsGapTight, marginTight, waysGapTight)
                height < tightHeight -> HeroFrame(artCompact, artGapCompact, dotsGapCompact, marginTight, waysGapTight)
                else -> HeroFrame(artFor(width, height), artGap, dotsGap, margin, StartSpec.buttonGap)
            }
        }
    }
}

/**
 * As tall as the art's top is down the window, on every screen alike, and
 * nothing seen: [com.slopus.happy.ui.connection.LoginScreen]'s, measured off its own
 * slides' words and buttons ([LoginActionsRoom]). Its slides are centred
 * between the ⋮'s row and its buttons; in a window short of room they rise
 * beside the ⋮ as far as the buttons need. [viewport] is the window's
 * height inside its bars, in pixels.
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
        val margin = frame.margin.roundToPx()
        // Under the ⋮'s row, kept clear (no logotype, Steve).
        val top = (StartSpec.controlsPadding + StartSpec.control).roundToPx() + margin
        val lowest = viewport - ways.single().measure(loose).height - margin - slides
        layout(constraints.maxWidth, if (lowest >= top) top + (lowest - top) / 2 else maxOf(lowest, margin)) {}
    }
}

/**
 * A screen on the gradient: its [hero], the art first, at [HeroLead], and
 * its [actions] at the bottom of the window. What is under the art only
 * grows down. Words too tall to clear the actions there (large text, a note
 * over the buttons) rise as far as that takes; past the window it all
 * scrolls. [after] comes last and takes no room.
 */
@Composable
internal fun HeroColumn(
    frame: HeroFrame,
    viewport: Int,
    hero: @Composable () -> Unit,
    actions: @Composable () -> Unit,
    modifier: Modifier = Modifier,
    after: @Composable () -> Unit = {},
) {
    Layout(
        contents = listOf({ HeroLead(frame, viewport) }, hero, actions, after),
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).then(modifier),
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
