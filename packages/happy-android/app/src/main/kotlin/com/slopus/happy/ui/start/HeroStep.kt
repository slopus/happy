package com.slopus.happy.ui.start

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.text.style.TextAlign
import com.slopus.happy.R
import com.slopus.happy.ui.components.RoundButtonSize
import com.slopus.happy.ui.components.SceneAnimation
import com.slopus.happy.ui.onboarding.OnboardingContentSpec
import com.slopus.happy.ui.onboarding.cappedScale
import com.slopus.happy.ui.connection.CloudSpec
import androidx.compose.ui.unit.Dp
import com.slopus.happy.ui.theme.HappyTheme

object HeroStepTags {
    /** The still TV every hero step stands under. */
    const val ART = "heroStep.art"
    const val TITLE = "heroStep.title"
}

/**
 * "Open Happy on your computer"'s frame, for the steps that follow it to
 * stand in the same place: on the first screen's Grain Gradient, the still
 * TV and the title where the first screen has its art and title
 * ([HeroColumn]), whatever the [words], and the [actions] where that
 * screen's two buttons are, in its group ([StartGroup]), their room kept; [oneRow],
 * what is there is one row on the bottom line ([com.slopus.happy.ui.connection.NeutralPair] or [com.slopus.happy.ui.connection.NeutralWait] after it), with no room over it.
 * The actions stay while words too long for the window scroll over them. The window's bars are left clear; the step draws
 * its own bar over the top row ([CloudSpec.barHeight]). [after] comes last in
 * the column, for what takes no room of its own. The TV is still: it never
 * plays, on arrival or on a tap; migration has its own [art].
 */
@Composable
internal fun HeroStep(
    words: @Composable ColumnScope.() -> Unit,
    actions: @Composable ColumnScope.() -> Unit,
    modifier: Modifier = Modifier,
    oneRow: Boolean = false,
    contentModifier: Modifier = Modifier,
    artModifier: Modifier = Modifier,
    /** The still TV, or another step's own art, at the window's size. */
    art: @Composable (Dp) -> Unit = { SceneAnimation(R.raw.state_tv, requested = 0, onReplay = null, size = it) },
    after: @Composable (HeroFrame) -> Unit = {},
) {
    Box(modifier.fillMaxSize()) {
        GrainGradient(palette = if (HappyTheme.colors.dark) StartSpec.darkPalette else StartSpec.lightPalette, modifier = Modifier.fillMaxSize())
        // The first screen's frame (StartScreen): what is in it falls where that screen's is.
        BoxWithConstraints(
            Modifier
                .fillMaxSize()
                .windowInsetsPadding(WindowInsets.systemBars.union(WindowInsets.displayCutout)),
        ) {
            val frame = HeroFrame.of(maxWidth, maxHeight)
            HeroColumn(
                frame,
                constraints.maxHeight,
                modifier = contentModifier,
                pinned = true,
                hero = {
                    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                        Box(artModifier) {
                            Box(Modifier.testTag(HeroStepTags.ART).size(frame.art), contentAlignment = Alignment.Center) { art(frame.art) }
                        }
                        Spacer(Modifier.height(frame.artGap))
                        Column(
                            Modifier
                                .padding(horizontal = StartGallerySpec.sidePadding)
                                .widthIn(max = StartGallerySpec.columnMaxWidth)
                                .fillMaxWidth(),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            content = words,
                        )
                    }
                },
                actions = {
                    // Two buttons' room, whatever the step has: its first action falls where Scan QR code is. One row is on the bottom line.
                    val room = if (oneRow) RoundButtonSize.Large.height else RoundButtonSize.Large.height * 2 + StartSpec.buttonGap
                    StartGroup(Modifier.padding(bottom = CloudSpec.bottomLine)) {
                        Column(Modifier.fillMaxWidth().heightIn(min = room), verticalArrangement = if (oneRow) Arrangement.Center else Arrangement.Top, content = actions)
                    }
                },
                after = { after(frame) },
            )
        }
    }
}

/** A hero step's title, in a slide's title type, [StartGallerySpec.titleGap] over what follows. */
@Composable
internal fun HeroTitle(title: String, modifier: Modifier = Modifier) {
    Text(
        text = title,
        style = cappedScale(StartGallerySpec.title.copy(lineBreak = LineBreak.Heading), OnboardingContentSpec.TITLE_MAX_SCALE),
        color = heroText(),
        textAlign = TextAlign.Center,
        // The gap is outside: the title's box is its words.
        modifier = Modifier
            .padding(bottom = StartGallerySpec.titleGap)
            .then(modifier)
            .fillMaxWidth()
            .semantics { heading() }
            .testTag(HeroStepTags.TITLE),
    )
}

/** The gradient's text colour, and its secondary. */
@Composable
internal fun heroText(secondary: Boolean = false): Color {
    val text = if (HappyTheme.colors.dark) StartSpec.darkText else StartSpec.lightText
    return if (secondary) text.copy(alpha = StartSpec.SECONDARY_ALPHA) else text
}
