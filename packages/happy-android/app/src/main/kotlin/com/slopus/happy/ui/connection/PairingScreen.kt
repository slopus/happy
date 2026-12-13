package com.slopus.happy.ui.connection

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import com.slopus.happy.ui.components.PageProgressIndicator as CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.connection.PairingState
import com.slopus.happy.ui.components.RoundButton
import com.slopus.happy.ui.components.RoundButtonDisplay
import com.slopus.happy.ui.start.GrainGradient
import com.slopus.happy.ui.start.StartSpec
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle

object PairingTags {
    const val SPINNER = "agentPairing.spinner"
    const val EMOJI = "agentPairing.emoji"
    const val MATCH = "agentPairing.match"
    const val MISMATCH = "agentPairing.mismatch"
    const val DONE = "agentPairing.done"
}

/** Sizes of [PairingScreen], iOS's `AgentPairingLayout`'s. */
internal object PairingSpec {
    val columnMaxWidth = 440.dp
    val sidePadding = 24.dp
    /** Under the bar and over the navigation bar, at least. */
    val edgePadding = 24.dp
    /** The words over the middle, to it. */
    val overMiddle = 16.dp
    /** The middle, to what is under it. */
    val underMiddle = 32.dp
    val gap = 16.dp
}

/**
 * Pairing an agent over Happy Protocol V2, on the first screen's Grain
 * Gradient as the onboarding steps before it are, under a clear bar (back
 * rejects an unfinished pairing). By [state]: a spinner while the keys are
 * exchanged; the four emoji at 40 under "Check that … shows the same four
 * emoji", with "They match" and "They don't match"; the emoji with a
 * spinner under them while the agent confirms; the paired agent's name over
 * a spinner while it opens (by itself: there is no Done to press, and
 * Back, the bar's and the system's, does nothing until it has, so the
 * person is never left on the screen the code was scanned from), or with
 * Done if it didn't; or why it failed with Done. The middle (the emoji, else the spinner or
 * the outcome) is centred on the screen, what leads into it over it and the
 * rest under it ([AroundMiddle]), in a column at most 440 wide, 24 in from
 * the sides.
 */
@Composable
fun PairingScreen(
    state: PairingState?,
    onConfirm: () -> Unit,
    onReject: () -> Unit,
    onBack: () -> Unit,
    onDone: () -> Unit,
) {
    val dark = HappyTheme.colors.dark
    val ink = if (dark) StartSpec.darkText else StartSpec.lightText
    val secondaryInk = ink.copy(alpha = StartSpec.SECONDARY_ALPHA)
    val title = happyTextStyle(fontSize = 20, lineHeight = 28, weight = FontWeight.SemiBold)
    val body = happyTextStyle(fontSize = 16, lineHeight = 24)
    val note = happyTextStyle(fontSize = 13, lineHeight = 18)

    @Composable
    fun Line(text: String, style: androidx.compose.ui.text.TextStyle, secondary: Boolean = false) = Text(
        text,
        style = style,
        color = if (secondary) secondaryInk else ink,
        textAlign = TextAlign.Center,
        modifier = Modifier.fillMaxWidth(),
    )

    @Composable
    fun Spinner() = CircularProgressIndicator(
        color = secondaryInk,
        strokeWidth = 2.dp,
        modifier = Modifier.size(24.dp).testTag(PairingTags.SPINNER),
    )

    @Composable
    fun Emoji(emoji: List<String>) = Row(
        horizontalArrangement = Arrangement.spacedBy(16.dp),
        modifier = Modifier
            .testTag(PairingTags.EMOJI)
            .semantics { contentDescription = emoji.joinToString(" ") },
    ) {
        emoji.forEach { Text(it, style = happyTextStyle(fontSize = 40, lineHeight = 52)) }
    }

    var above: @Composable ColumnScope.() -> Unit = {}
    var middle: @Composable ColumnScope.() -> Unit = {}
    var below: @Composable ColumnScope.() -> Unit = {}
    when (state) {
        null -> middle = { Spinner() }
        is PairingState.Connecting -> {
            middle = { Spinner() }
            below = {
                Line(stringResource(R.string.pairing_connecting, state.agentName), body)
                Line(stringResource(R.string.pairing_unverified), note, secondary = true)
            }
        }
        is PairingState.Compare -> {
            above = { Line(stringResource(R.string.pairing_compare, state.agentName), body) }
            middle = { Emoji(state.emoji) }
            below = {
                RoundButton(
                    stringResource(R.string.pairing_match),
                    onConfirm,
                    Modifier.testTag(PairingTags.MATCH),
                )
                RoundButton(
                    stringResource(R.string.pairing_mismatch),
                    onReject,
                    Modifier.testTag(PairingTags.MISMATCH),
                    display = RoundButtonDisplay.Inverted,
                )
            }
        }
        is PairingState.Confirming -> {
            // The question stays over the emoji, so nothing moves from Compare.
            above = { Line(stringResource(R.string.pairing_compare, state.agentName), body) }
            middle = { Emoji(state.emoji) }
            below = {
                Spinner()
                Line(stringResource(R.string.pairing_confirming, state.agentName), body)
            }
        }
        is PairingState.Paired -> {
            middle = { Line(stringResource(R.string.pairing_paired, state.account.name), title) }
            below = if (state.opening) {
                // Nothing to press: confirmed on both sides, the connection opens by itself (PairingFlow's open).
                { Spinner() }
            } else {
                // It didn't open by itself: Done opens it.
                {
                    Line(stringResource(R.string.pairing_paired_detail), body, secondary = true)
                    RoundButton(stringResource(R.string.pairing_done), onDone, Modifier.testTag(PairingTags.DONE))
                }
            }
        }
        is PairingState.Failed -> {
            middle = { Line(stringResource(R.string.pairing_failed), title) }
            below = {
                Line(state.reason?.let { stringResource(it.text) } ?: state.message, body, secondary = true)
                RoundButton(stringResource(R.string.pairing_done), onDone, Modifier.testTag(PairingTags.DONE))
            }
        }
    }

    // Kept and opening: there is nothing to go back to but the screen the code was scanned from.
    val opening = (state as? PairingState.Paired)?.opening == true
    BackHandler(enabled = opening) {}
    Box(Modifier.fillMaxSize()) {
        GrainGradient(palette = if (dark) StartSpec.darkPalette else StartSpec.lightPalette, modifier = Modifier.fillMaxSize())
        val bars = WindowInsets.systemBars.union(WindowInsets.displayCutout)
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val top = bars.asTop() + CloudServersSpec.barHeight + PairingSpec.edgePadding
            val bottom = bars.asBottom() + PairingSpec.edgePadding
            AroundMiddle(
                screen = maxHeight,
                top = top,
                bottom = bottom,
                modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
                above = { Part(above) },
                middle = { Part(middle) },
                below = { Part(below) },
            )
        }
        // The onboarding steps' bar: back in a round glass control, over the gradient, with the screen's name.
        Box(Modifier.windowInsetsPadding(bars.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal))) {
            CloudBar(ink = ink, onBack = onBack.takeUnless { opening }, end = null)
            Text(
                stringResource(R.string.pairing_title),
                style = happyTextStyle(fontSize = 17, lineHeight = 22, weight = FontWeight.SemiBold),
                color = ink,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier
                    .align(Alignment.Center)
                    .padding(horizontal = CloudServersSpec.barInset + CloudServersSpec.barControl + 8.dp)
                    .semantics { heading() },
            )
        }
    }
}

/** One part of [PairingScreen]'s column: centred, at most 440 wide, 24 in. */
@Composable
private fun Part(content: @Composable ColumnScope.() -> Unit) = Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
    Column(
        Modifier.padding(horizontal = PairingSpec.sidePadding).widthIn(max = PairingSpec.columnMaxWidth).fillMaxWidth(),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(PairingSpec.gap),
        content = content,
    )
}

@Composable
private fun WindowInsets.asTop(): Dp = with(androidx.compose.ui.platform.LocalDensity.current) { getTop(this).toDp() }

@Composable
private fun WindowInsets.asBottom(): Dp = with(androidx.compose.ui.platform.LocalDensity.current) { getBottom(this).toDp() }

/**
 * [middle] centred on a [screen] this tall, [above] ending
 * [PairingSpec.overMiddle] over it and [below] starting
 * [PairingSpec.underMiddle] under it. When [above] would reach past [top],
 * all three move down until it doesn't; the column is as tall as the
 * screen, or taller to keep [bottom] under [below], and then scrolls.
 */
@Composable
private fun AroundMiddle(
    screen: Dp,
    top: Dp,
    bottom: Dp,
    modifier: Modifier,
    above: @Composable () -> Unit,
    middle: @Composable () -> Unit,
    below: @Composable () -> Unit,
) {
    Layout(contents = listOf(above, middle, below), modifier = modifier) { (aboves, middles, belows), constraints ->
        val loose = constraints.copy(minWidth = 0, minHeight = 0, maxHeight = Int.MAX_VALUE)
        val a = aboves.map { it.measure(loose) }
        val m = middles.map { it.measure(loose) }
        val b = belows.map { it.measure(loose) }
        val aboveHeight = a.maxOfOrNull { it.height } ?: 0
        val middleHeight = m.maxOfOrNull { it.height } ?: 0
        val belowHeight = b.maxOfOrNull { it.height } ?: 0
        val overGap = if (aboveHeight > 0) PairingSpec.overMiddle.roundToPx() else 0
        val underGap = if (belowHeight > 0) PairingSpec.underMiddle.roundToPx() else 0
        val screenPx = screen.roundToPx()
        val middleTop = maxOf(screenPx / 2 - middleHeight / 2, top.roundToPx() + aboveHeight + overGap)
        val belowTop = middleTop + middleHeight + underGap
        val height = maxOf(screenPx, belowTop + belowHeight + bottom.roundToPx())
        val width = constraints.maxWidth
        layout(width, height) {
            a.forEach { it.place((width - it.width) / 2, middleTop - overGap - it.height) }
            m.forEach { it.place((width - it.width) / 2, middleTop) }
            b.forEach { it.place((width - it.width) / 2, belowTop) }
        }
    }
}
