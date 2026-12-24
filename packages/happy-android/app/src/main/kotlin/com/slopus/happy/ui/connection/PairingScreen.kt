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
import androidx.compose.foundation.background
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.windowInsetsPadding
import com.slopus.happy.ui.components.PageProgressIndicator as CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.connection.PairingState
import com.slopus.happy.ui.components.RoundButton
import com.slopus.happy.ui.components.RoundButtonDisplay
import com.slopus.happy.ui.start.HeroActionsTop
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

/** Sizes of [PairingScreen]. */
internal object PairingSpec {
    /** The computer's name, right under the title. */
    val nameGap = 2.dp
    /** Between the parts under the name: the guidance, the emoji, a spinner. */
    val gap = 16.dp
    /** "They match" over "They don't match". */
    val actionGap = 8.dp
}

/**
 * Pairing an agent over Happy Protocol V2, in "Open Happy on your
 * computer"'s frame ([HeroStep]), so the still TV and the title stand
 * where they stood on the screen the code was scanned from: "Link your
 * computer" in its title type, the computer's name right under it, then
 * by [state]: a spinner while the keys are exchanged; "Check that … shows
 * the same four emoji" and the four emoji at 40, with "They match" where
 * Scan QR code was and "They don't match" under it, both the same neutral
 * pill ([NeutralAction]), neither a default; the emoji with a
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
        if (name != null) Line(name, StartGallerySpec.body.copy(fontWeight = FontWeight.SemiBold), secondary = false, modifier = Modifier.padding(top = PairingSpec.nameGap))
    }

    var words: @Composable ColumnScope.() -> Unit = {}
    var actions: @Composable ColumnScope.() -> Unit = {}
    when (state) {
        null -> words = {
            Heading(stringResource(R.string.pairing_link_title), null)
            Spacer(Modifier.height(PairingSpec.gap))
            Spinner()
        }
        is PairingState.Connecting -> words = {
            Heading(stringResource(R.string.pairing_link_title), state.agentName)
            Spacer(Modifier.height(PairingSpec.gap))
            Spinner()
            Spacer(Modifier.height(PairingSpec.gap))
            Line(stringResource(R.string.pairing_unverified), note)
        }
        is PairingState.Compare -> {
            words = {
                Heading(stringResource(R.string.pairing_link_title), state.agentName)
                Spacer(Modifier.height(PairingSpec.gap))
                Line(stringResource(R.string.pairing_compare, state.agentName))
                Spacer(Modifier.height(PairingSpec.gap))
                Emoji(state.emoji)
            }
            actions = {
                HeroActionsTop()
                // Neither is the default (Kirill): the same neutral pill, width and weight, so the emoji decide, not the button.
                NeutralAction(stringResource(R.string.pairing_match), { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.PairEmojiMatch); onConfirm() }, ink, Modifier.testTag(PairingTags.MATCH))
                Spacer(Modifier.height(PairingSpec.actionGap))
                NeutralAction(stringResource(R.string.pairing_mismatch), { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.PairEmojiMismatch); onReject() }, ink, Modifier.testTag(PairingTags.MISMATCH))
            }
        }
        is PairingState.Confirming -> {
            // The question and the emoji stay, so nothing moves from Compare.
            words = {
                Heading(stringResource(R.string.pairing_link_title), state.agentName)
                Spacer(Modifier.height(PairingSpec.gap))
                Line(stringResource(R.string.pairing_compare, state.agentName))
                Spacer(Modifier.height(PairingSpec.gap))
                Emoji(state.emoji)
            }
            actions = {
                HeroActionsTop()
                Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(PairingSpec.actionGap)) {
                    Spinner()
                    Line(stringResource(R.string.pairing_confirming, state.agentName))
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
                { HeroActionsTop(); Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { Spinner() } }
            } else {
                // It didn't open by itself: Done opens it.
                { HeroActionsTop(); RoundButton(stringResource(R.string.pairing_done), onDone, Modifier.testTag(PairingTags.DONE)) }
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
            actions = { HeroActionsTop(); RoundButton(stringResource(R.string.pairing_done), onDone, Modifier.testTag(PairingTags.DONE)) }
        }
    }

    // Kept and opening: there is nothing to go back to but the screen the code was scanned from.
    val opening = (state as? PairingState.Paired)?.opening == true
    BackHandler(enabled = opening) {}
    Box(Modifier.fillMaxSize()) {
        HeroStep(words = words, actions = actions)
        // The onboarding steps' bar: back in a round glass control, over the gradient; the title is the step's own.
        val bars = WindowInsets.systemBars.union(WindowInsets.displayCutout)
        Box(Modifier.windowInsetsPadding(bars.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal))) {
            CloudBar(ink = ink, onBack = onBack.takeUnless { opening }, end = null)
        }
    }
}

/** One of two equal answers: the first screen's secondary pill (the surface under the ink), as wide as the column, its label regular. */
@Composable
internal fun NeutralAction(title: String, onClick: () -> Unit, ink: androidx.compose.ui.graphics.Color, modifier: Modifier = Modifier, enabled: Boolean = true) {
    RoundButton(
        title = title,
        onClick = onClick,
        display = RoundButtonDisplay.Inverted,
        contentColor = ink,
        enabled = enabled,
        modifier = modifier
            .fillMaxWidth()
            .clip(androidx.compose.foundation.shape.RoundedCornerShape(percent = 50))
            .background(com.slopus.happy.ui.theme.HappyTheme.colors.surface.copy(alpha = CloudSpec.SURFACE_ALPHA)),
    )
}
