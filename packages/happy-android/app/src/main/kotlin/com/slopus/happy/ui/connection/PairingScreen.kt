package com.slopus.happy.ui.connection

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.windowInsetsPadding
import com.slopus.happy.ui.components.PageProgressIndicator as CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import com.slopus.happy.ui.components.RoundButtonSize
import com.slopus.happy.ui.start.StartSpec
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.connection.PairingState
import com.slopus.happy.ui.components.RoundButton
import com.slopus.happy.ui.components.RoundButtonDisplay
import com.slopus.happy.ui.start.HeroStep
import com.slopus.happy.ui.start.HeroTitle
import com.slopus.happy.ui.start.StartGallerySpec
import com.slopus.happy.ui.start.heroText
import com.slopus.happy.ui.theme.happyTextStyle

object PairingTags {
    const val SPINNER = "agentPairing.spinner"
    const val EMOJI = "agentPairing.emoji"
    const val MATCH = "agentPairing.match"
    const val MISMATCH = "agentPairing.mismatch"
    const val DONE = "agentPairing.done"
}

/**
 * Pairing an agent over Happy Protocol V2, in "Open Happy on your
 * computer"'s frame ([HeroStep]), so the still TV and the title stand
 * where they stood on the screen the code was scanned from: "Link your
 * computer" in its title type, the computer's name right under it, then
 * by [state]: a spinner while the keys are exchanged; "Check that … shows
 * the same four emoji" and the four emoji at 40, with "They don't match"
 * and "They match" side by side on the bottom line ([NeutralPair]), both the
 * same neutral pill ([NeutralAction]), neither a default; the emoji with a
 * spinner under them while the agent confirms; "Connected to …" over a
 * spinner while it opens (by itself: there is no Done to press, and Back,
 * the bar's and the system's, does nothing until it has, so the person is
 * never left on the screen the code was scanned from), or with Done if it
 * didn't; or why it failed with Done. The bar is the onboarding steps':
 * back in a round glass control, clear over the gradient (back rejects an
 * unfinished pairing).
 */
@Composable
fun PairingScreen(
    state: PairingState?,
    onConfirm: () -> Unit,
    onReject: () -> Unit,
    onBack: () -> Unit,
    onDone: () -> Unit,
) {
    val ink = heroText()
    val secondaryInk = heroText(secondary = true)
    val body = StartGallerySpec.body
    val note = happyTextStyle(fontSize = 13, lineHeight = 18)

    @Composable
    fun Line(text: String, style: androidx.compose.ui.text.TextStyle = body, secondary: Boolean = true, modifier: Modifier = Modifier) = Text(
        text,
        style = style,
        color = if (secondary) secondaryInk else ink,
        textAlign = TextAlign.Center,
        modifier = modifier.fillMaxWidth(),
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

    /** The title, and the computer's name under it. */
    @Composable
    fun Heading(title: String, name: String?) {
        HeroTitle(title)
        if (name != null) Line(name, StartGallerySpec.body.copy(fontWeight = FontWeight.SemiBold), secondary = false)
    }

    var words: @Composable ColumnScope.() -> Unit = {}
    var actions: @Composable ColumnScope.() -> Unit = {}
    when (state) {
        null -> words = {
            Heading(stringResource(R.string.pairing_link_title), null)
            Spacer(Modifier.height(CloudSpec.contentGap))
            Spinner()
        }
        is PairingState.Connecting -> words = {
            Heading(stringResource(R.string.pairing_link_title), state.agentName)
            Spacer(Modifier.height(CloudSpec.contentGap))
            Spinner()
            Spacer(Modifier.height(CloudSpec.contentGap))
            Line(stringResource(R.string.pairing_unverified), note)
        }
        is PairingState.Compare -> {
            words = {
                Heading(stringResource(R.string.pairing_link_title), state.agentName)
                Spacer(Modifier.height(CloudSpec.contentGap))
                Line(stringResource(R.string.pairing_compare, state.agentName))
                Spacer(Modifier.height(CloudSpec.contentGap))
                Emoji(state.emoji)
            }
            actions = {
                // Neither is the default (Kirill): the same neutral pill, width and weight, so the emoji decide, not the button.
                NeutralPair(
                    { NeutralAction(stringResource(R.string.pairing_mismatch), { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.PairEmojiMismatch); onReject() }, Modifier.testTag(PairingTags.MISMATCH), paddingHorizontal = PAIR_PADDING) },
                    { NeutralAction(stringResource(R.string.pairing_match), { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.PairEmojiMatch); onConfirm() }, Modifier.testTag(PairingTags.MATCH), paddingHorizontal = PAIR_PADDING) },
                )
            }
        }
        is PairingState.Confirming -> {
            // The question and the emoji stay, so nothing moves from Compare.
            words = {
                Heading(stringResource(R.string.pairing_link_title), state.agentName)
                Spacer(Modifier.height(CloudSpec.contentGap))
                Line(stringResource(R.string.pairing_compare, state.agentName))
                Spacer(Modifier.height(CloudSpec.contentGap))
                Emoji(state.emoji)
            }
            actions = {
                NeutralWait {
                    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(CloudSpec.pillGap)) {
                        Spinner()
                        Line(stringResource(R.string.pairing_confirming, state.agentName))
                    }
                }
            }
        }
        is PairingState.Paired -> {
            words = {
                Heading(stringResource(R.string.pairing_paired, state.account.name), null)
                if (!state.opening) Line(stringResource(R.string.pairing_paired_detail))
            }
            actions = if (state.opening) {
                // Nothing to press: confirmed on both sides, the connection opens by itself (PairingFlow's open).
                { Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { Spinner() } }
            } else {
                // It didn't open by itself: Done opens it.
                { RoundButton(stringResource(R.string.pairing_done), onDone, Modifier.testTag(PairingTags.DONE)) }
            }
        }
        is PairingState.Failed -> {
            words = {
                Heading(stringResource(R.string.pairing_failed), null)
                Line(
                    state.reason?.let {
                        // Out of reach: what the network is doing first, where it says.
                        if (it == com.slopus.happy.connection.AgentConnectionException.Reason.Unavailable) networkProblem(it.text) else stringResource(it.text)
                    } ?: state.message,
                )
            }
            actions = { RoundButton(stringResource(R.string.pairing_done), onDone, Modifier.testTag(PairingTags.DONE)) }
        }
    }

    // Kept and opening: there is nothing to go back to but the screen the code was scanned from.
    val opening = (state as? PairingState.Paired)?.opening == true
    BackHandler(enabled = opening) {}
    Box(Modifier.fillMaxSize()) {
        HeroStep(words = words, actions = actions, oneRow = state is PairingState.Compare || state is PairingState.Confirming)
        // The onboarding steps' bar: back in a round glass control, over the gradient; the title is the step's own.
        val bars = WindowInsets.systemBars.union(WindowInsets.displayCutout)
        Box(Modifier.windowInsetsPadding(bars.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal))) {
            CloudBar(ink = ink, onBack = onBack.takeUnless { opening }, end = null)
        }
    }
}

/**
 * Two equal answers side by side, across the words' column on the bottom line ([HeroStep]'s `oneRow`): [first],
 * the one that stops, then [last]. Where either's words don't fit on one line in its half (large text, a longer
 * language), one over the other, [last] on top, as wide as the longer needs and at least a step's button's 280.
 * One as tall as the other either way.
 */
@Composable
internal fun NeutralPair(first: @Composable () -> Unit, last: @Composable () -> Unit) {
    // The column, in the group's own narrower margins.
    val margin = CloudSpec.sidePadding - StartSpec.groupMargin
    Layout(
        contents = listOf(first, last),
        modifier = Modifier.width(CloudSpec.columnMaxWidth + margin * 2).padding(horizontal = margin),
    ) { (stops, goes), constraints ->
        val answers = listOf(stops.single(), goes.single())
        val gap = CloudSpec.pillGap.roundToPx()
        val longest = answers.maxOf { it.maxIntrinsicWidth(Constraints.Infinity) }
        // Unbounded where the group asks how wide it would be.
        val whole = if (constraints.hasBoundedWidth) constraints.maxWidth else longest * 2 + gap
        val half = (whole - gap) / 2
        val stacked = longest > half
        val width = if (stacked) longest.coerceIn(minOf(StartSpec.connectMinWidth.roundToPx(), whole), whole) else half
        val height = answers.maxOf { it.minIntrinsicHeight(width) }
        val (no, yes) = answers.map { it.measure(Constraints.fixed(width, height)) }
        if (stacked) {
            layout(whole, height * 2 + gap) {
                yes.placeRelative((whole - width) / 2, 0)
                no.placeRelative((whole - width) / 2, height + gap)
            }
        } else {
            layout(whole, height) {
                no.placeRelative(0, 0)
                yes.placeRelative(whole - width, 0)
            }
        }
    }
}

/** What stands in the pairing's [NeutralPair]'s place once it is answered, in the room that had, so the words stay where they are. */
@Composable
internal fun NeutralWait(content: @Composable () -> Unit) = Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
    Unseen {
        NeutralPair(
            { NeutralAction(stringResource(R.string.pairing_mismatch), {}, paddingHorizontal = PAIR_PADDING) },
            { NeutralAction(stringResource(R.string.pairing_match), {}, paddingHorizontal = PAIR_PADDING) },
        )
    }
    content()
}

/** At an answer's sides in a [NeutralPair]: "They don't match" is one line on a small phone. */
internal val PAIR_PADDING = 6.dp

/** One of two equal answers: the steps' second pill, as wide as the other. */
@Composable
internal fun NeutralAction(title: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, paddingHorizontal: Dp = RoundButtonSize.Large.paddingHorizontal) =
    RoundButton(title, onClick, modifier.fillMaxWidth(), enabled = enabled, display = RoundButtonDisplay.Ghost, wraps = true, paddingHorizontal = paddingHorizontal)
