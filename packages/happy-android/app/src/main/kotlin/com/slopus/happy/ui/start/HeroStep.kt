package com.slopus.happy.ui.start

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.text.style.TextAlign
import com.slopus.happy.R
import com.slopus.happy.ui.components.SceneAnimation
import com.slopus.happy.ui.onboarding.OnboardingContentSpec
import com.slopus.happy.ui.onboarding.cappedScale
import com.slopus.happy.ui.theme.HappyTheme

object HeroStepTags {
    /** The still TV every hero step stands under. */
    const val ART = "heroStep.art"
    const val TITLE = "heroStep.title"
}

/**
 * "Open Happy on your computer"'s frame, for the steps that follow it to
 * stand in the same place: on the first screen's Grain Gradient, the still
 * TV in the slides' square at the slides' place, the [words] in the slides'
 * column where the slides' words and dots were, and the [actions] where
 * Start is, as wide as the widest of them (at least Start's). The slides'
 * words and that screen's own words and actions keep their room, unseen
 * ([SlideWordsRoom], [InstallWordsRoom], [InstallActionsRoom]), so the TV
 * stands where it stood there on every step; words that need more move it
 * all up, as the first screen centres its slides, and past the window it
 * scrolls. The window's bars are left clear; the step draws its own bar
 * over the top row ([StartSpec.control]). [after] comes last in the column,
 * for what takes no room of its own. The TV is still: it never plays, on
 * arrival or on a tap.
 */
@Composable
internal fun HeroStep(
    words: @Composable ColumnScope.() -> Unit,
    actions: @Composable ColumnScope.() -> Unit,
    modifier: Modifier = Modifier,
    contentModifier: Modifier = Modifier,
    artModifier: Modifier = Modifier,
    after: @Composable ColumnScope.(compact: Boolean) -> Unit = {},
    /** The words' room kept, unseen, so the TV stands alike on every step that keeps the same: the self-hosted guide's by default. */
    wordsRoom: @Composable ColumnScope.() -> Unit = { InstallWordsRoom() },
    /** The actions' room kept, unseen: the first screen's group's by default; the actions sit at its bottom, the lowest where its Scan QR code is. */
    actionsRoom: @Composable ColumnScope.() -> Unit = { InstallActionsRoom() },
) {
    val dark = HappyTheme.colors.dark
    val text = if (dark) StartSpec.darkText else StartSpec.lightText
    val secondary = text.copy(alpha = StartSpec.SECONDARY_ALPHA)
    Box(modifier.fillMaxSize()) {
        GrainGradient(palette = if (dark) StartSpec.darkPalette else StartSpec.lightPalette, modifier = Modifier.fillMaxSize())
        // The first screen's frame (StartScreen): what is in it falls where that screen's is.
        BoxWithConstraints(
            Modifier
                .fillMaxSize()
                .windowInsetsPadding(WindowInsets.systemBars.union(WindowInsets.displayCutout)),
        ) {
            val viewport = maxHeight
            val art = StartGallerySpec.artFor(maxWidth, maxHeight)
            val compact = maxHeight < StartGallerySpec.compactHeight
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .heightIn(min = viewport)
                    .padding(bottom = StartSpec.cloudBottomPadding)
                    .then(contentModifier),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                // Under the bar, as the first screen's logo row.
                Spacer(Modifier.height(StartSpec.controlsPadding + StartSpec.control))
                Spacer(Modifier.height(StartGallerySpec.margin))
                Spacer(Modifier.weight(1f))
                Box(artModifier) {
                    Box(Modifier.testTag(HeroStepTags.ART)) {
                        SceneAnimation(R.raw.state_tv, requested = 0, onReplay = null, size = art)
                    }
                }
                Spacer(Modifier.height(if (compact) StartGallerySpec.artGapCompact else StartGallerySpec.artGap))
                // The slides' words and dots, unseen, keep their room: these words take it.
                Box(contentAlignment = Alignment.TopCenter) {
                    Column(Modifier.fillMaxWidth()) {
                        SlideWordsRoom(StartSlides, own = null, textColor = text, secondaryColor = secondary)
                        Spacer(Modifier.height((if (compact) StartGallerySpec.dotsGapCompact else StartGallerySpec.dotsGap) + StartGallerySpec.dotTarget))
                    }
                    val column = Modifier
                        .padding(horizontal = StartGallerySpec.sidePadding)
                        .widthIn(max = StartGallerySpec.columnMaxWidth)
                        .fillMaxWidth()
                    // "Open Happy on your computer"'s words keep their room too, so the TV stays where it was there.
                    Column(column, content = wordsRoom)
                    Column(column, horizontalAlignment = Alignment.CenterHorizontally, content = words)
                }
                Spacer(Modifier.weight(1f))
                Spacer(Modifier.height(StartGallerySpec.margin))
                // Its actions' room as well, so the TV stays put; the lowest action falls where Scan QR code is, 24 over the bottom.
                Box(Modifier.widthIn(min = StartSpec.connectMinWidth).width(IntrinsicSize.Max), contentAlignment = Alignment.BottomCenter) {
                    Column(content = actionsRoom)
                    Column(Modifier.fillMaxWidth(), content = actions)
                }
                after(compact)
            }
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
        modifier = modifier
            .fillMaxWidth()
            .padding(bottom = StartGallerySpec.titleGap)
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

/** The room of the first screen's toggle, kept over a hero step's first action so it falls where Start is. */
@Composable
internal fun HeroActionsTop() = Spacer(Modifier.height(ConnectToggleSpec.height + ConnectToggleSpec.gap))

/** [content]'s room, unseen and untouchable. */
@Composable
internal fun HeroRoom(content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.alpha(0f).clearAndSetSemantics {}, content = content)
}
