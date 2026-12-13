package com.slopus.happy.ui.start

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.semantics.role
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Constraints
import androidx.compose.foundation.layout.Arrangement
import kotlin.math.ceil
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.text.style.TextDecoration
import com.slopus.happy.ui.components.LocalBarOnGlass
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.RoundButton
import com.slopus.happy.ui.components.SceneAnimation
import com.slopus.happy.ui.components.StackHeader
import com.slopus.happy.ui.home.EmptyStateSpec
import com.slopus.happy.ui.onboarding.OnboardingContentSpec
import com.slopus.happy.ui.onboarding.cappedScale
import com.slopus.happy.ui.theme.HappyTheme

object InstallDesktopTags {
    const val BACKGROUND = "installDesktop.background"
    const val CONTENT = "installDesktop.content"
    const val ART = "installDesktop.art"
    const val TITLE = "installDesktop.title"
    const val DESCRIPTION = "installDesktop.description"
    const val SCAN = "installDesktop.scan"
    const val SITE = "installDesktop.site"
    const val MORE = "installDesktop.more"
}

/**
 * After the first screen's Start: get Happy on the computer and follow its
 * setup to the QR code; then scan the code. Kirill's words, laid out as iOS's
 * InstallDesktopViewController (InstallDesktopLayout), on the first
 * screen's Grain Gradient and in its frame, so the two read as one: the
 * art in the slides' square at the slides' place, Scan QR code where Start
 * was, and the words where the slides' words and dots were (their room is
 * kept, unseen: [SlideWordsRoom]; words that need more move it all up, as
 * the first screen centres its slides):
 *
 *   TV scene           the slides' square, still: it doesn't play on
 *                      arrival or on a tap (res/raw/state_tv.json, the
 *                      📺 sticker Kirill supplied: happy-ios
 *                      Resources/Animations/PROVENANCE.md)
 *   title              "Open Happy on your computer", 24 under it, in a
 *                      slide's title type
 *   the two steps      14 under, in a slide's line type: "1." and "2." in
 *                      one column, each step's words starting on one
 *                      line and wrapping under themselves, the block as
 *                      wide as its longest line and centred
 *                      ([InstallSteps]). "Download Happy from
 *                      happy.engineering", the domain underlined in the
 *                      title's colour, opens the site; "Follow setup
 *                      until you see a QR code."
 *   Scan QR code       as wide as its label (at least 280), where Start is:
 *                      the toggle's room over it and the "or" and quiet
 *                      Scan's under it ([SecondaryWay]) kept, unseen; the app's
 *                      Add flow, the scanner as ever
 *
 * The standard bar, clear over the gradient, with back and the
 * self-hosted flow's ⋮ ([StartMenu]): the other ways in, and Get help. If
 * it outgrows the window it scrolls, as the first screen does.
 */
@Composable
fun InstallDesktopScreen(
    scanning: Boolean,
    customServerLabel: String?,
    onBack: () -> Unit,
    onScan: () -> Unit,
    onOpenSite: () -> Unit,
    onEnterLink: () -> Unit,
    onRestore: () -> Unit,
    onServer: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val dark = HappyTheme.colors.dark
    val text = if (dark) StartSpec.darkText else StartSpec.lightText
    val secondary = text.copy(alpha = StartSpec.SECONDARY_ALPHA)
    Box(modifier.fillMaxSize()) {
        GrainGradient(
            palette = if (dark) StartSpec.darkPalette else StartSpec.lightPalette,
            modifier = Modifier.fillMaxSize().testTag(InstallDesktopTags.BACKGROUND),
        )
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
                    .testTag(InstallDesktopTags.CONTENT),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                // Under the bar, as the first screen's logo row.
                Spacer(Modifier.height(StartSpec.controlsPadding + StartSpec.control))
                Spacer(Modifier.height(StartGallerySpec.margin))
                Spacer(Modifier.weight(1f))
                Box(Modifier.testTag(InstallDesktopTags.ART)) {
                    // Still: it never plays here, on arrival or on a tap.
                    SceneAnimation(R.raw.state_tv, requested = 0, onReplay = null, size = art)
                }
                Spacer(Modifier.height(if (compact) StartGallerySpec.artGapCompact else StartGallerySpec.artGap))
                // The slides' words and dots, unseen, keep their room: these words take it.
                Box(contentAlignment = Alignment.TopCenter) {
                    Column(Modifier.fillMaxWidth()) {
                        SlideWordsRoom(StartSlides, own = null, textColor = text, secondaryColor = secondary)
                        Spacer(Modifier.height((if (compact) StartGallerySpec.dotsGapCompact else StartGallerySpec.dotsGap) + StartGallerySpec.dotTarget))
                    }
                    // A slide's title and line, in the slides' column.
                    Column(
                        Modifier
                            .padding(horizontal = StartGallerySpec.sidePadding)
                            .widthIn(max = StartGallerySpec.columnMaxWidth)
                            .fillMaxWidth(),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Text(
                            text = stringResource(R.string.onboarding_offline_open_step),
                            style = cappedScale(StartGallerySpec.title.copy(lineBreak = LineBreak.Heading), OnboardingContentSpec.TITLE_MAX_SCALE),
                            color = text,
                            textAlign = TextAlign.Center,
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(bottom = StartGallerySpec.titleGap)
                                .semantics { heading() }
                                .testTag(InstallDesktopTags.TITLE),
                        )
                        InstallSteps(text, secondary, onOpenSite, Modifier.padding(top = InstallStepsSpec.titleGap))
                    }
                }
                Spacer(Modifier.weight(1f))
                Spacer(Modifier.height(StartGallerySpec.margin))
                Column(Modifier.widthIn(min = StartSpec.connectMinWidth).width(IntrinsicSize.Max)) {
                    Spacer(Modifier.height(ConnectToggleSpec.height + ConnectToggleSpec.gap))
                    RoundButton(
                        title = stringResource(R.string.onboarding_scan_button),
                        onClick = onScan,
                        loading = scanning,
                        modifier = Modifier.testTag(InstallDesktopTags.SCAN),
                    )
                    SecondaryWay(text, {}, enabled = false, tagged = false, modifier = Modifier.alpha(0f).clearAndSetSemantics {})
                }
            }
        }
        // Clear: the gradient shows through the bar, over the first screen's top row, its ⋮ where that screen's is.
        Box(Modifier.windowInsetsPadding(WindowInsets.displayCutout.only(WindowInsetsSides.Horizontal))) {
            CompositionLocalProvider(LocalBarOnGlass provides true) {
                StackHeader(title = "", onBack = onBack, fullWidth = true) {
                    StartMore(
                        tint = text,
                        modifier = Modifier.testTag(InstallDesktopTags.MORE),
                        enabled = !scanning,
                        customServerLabel = customServerLabel,
                        onEnterLink = onEnterLink,
                        onRestore = onRestore,
                        onServer = onServer,
                    )
                }
            }
        }
    }
}

/** The two steps under the title. */
internal object InstallStepsSpec {
    /** Under the title's own 8. */
    val titleGap = 6.dp
    val numberGap = 8.dp
    val stepGap = 6.dp
    /** A step's words wrap at this, so the block stays a block. */
    val textMaxWidth = 320.dp
}

/**
 * "1." and "2." in one column, each step's words starting on one line down
 * the block and wrapping under themselves: as wide as its longest line, so
 * the block sits centred under the title. The first step opens the site
 * (the domain underlined, in the title's colour).
 */
@Composable
private fun InstallSteps(text: Color, secondary: Color, onOpenSite: () -> Unit, modifier: Modifier = Modifier) {
    val domain = stringResource(R.string.onboarding_install_body_link)
    val first = stringResource(R.string.start_install_step_download, domain)
    val second = stringResource(R.string.start_install_step_setup)
    val steps = listOf(
        buildAnnotatedString {
            append(first)
            val start = first.indexOf(domain)
            if (start >= 0) addStyle(SpanStyle(color = text, fontWeight = FontWeight.SemiBold, textDecoration = TextDecoration.Underline), start, start + domain.length)
        },
        AnnotatedString(second),
    )
    val numbers = listOf("1.", "2.")
    val style = StartGallerySpec.body.copy(lineBreak = LineBreak.Heading)
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    BoxWithConstraints(modifier.fillMaxWidth().testTag(InstallDesktopTags.DESCRIPTION), contentAlignment = Alignment.TopCenter) {
        val numberWidth = numbers.maxOf { measurer.measure(it, style).size.width }
        val gap = with(density) { InstallStepsSpec.numberGap.roundToPx() }
        val room = minOf(constraints.maxWidth - numberWidth - gap, with(density) { InstallStepsSpec.textMaxWidth.roundToPx() }).coerceAtLeast(1)
        val textWidth = steps.maxOf { step ->
            val laid = measurer.measure(step, style, constraints = Constraints(maxWidth = room))
            (0 until laid.lineCount).maxOf { ceil(laid.getLineRight(it) - laid.getLineLeft(it)).toInt() }
        }.plus(1).coerceAtMost(room)
        Column(verticalArrangement = Arrangement.spacedBy(InstallStepsSpec.stepGap)) {
            steps.forEachIndexed { index, step ->
                Row(
                    if (index == 0) {
                        Modifier
                            .testTag(InstallDesktopTags.SITE)
                            .clip(RoundedCornerShape(8.dp))
                            .clickable(role = Role.Button, onClick = onOpenSite)
                    } else Modifier,
                ) {
                    Text(numbers[index], style = style, color = secondary, modifier = Modifier.width(with(density) { numberWidth.toDp() }))
                    Spacer(Modifier.width(InstallStepsSpec.numberGap))
                    Text(step, style = style, color = secondary, modifier = Modifier.width(with(density) { textWidth.toDp() }))
                }
            }
        }
    }
}

/**
 * "Download from happy.engineering", [linked] (the domain) underlined in
 * [site], in the gradient's text colour (the link colour is under AA on its
 * light tints): a 40 tall target read out as it reads. The migration screen
 * uses it too, for the site and for Learn more (all of it underlined).
 */
@Composable
internal fun SiteLink(site: String, linked: String, color: Color, onClick: () -> Unit, modifier: Modifier = Modifier, tag: String = InstallDesktopTags.SITE) {
    val start = site.indexOf(linked)
    Row(
        modifier = modifier
            .testTag(tag)
            .heightIn(min = EmptyStateSpec.secondaryMinHeight)
            .clip(RoundedCornerShape(20.dp))
            .clickable(role = Role.Button, onClick = onClick)
            .clearAndSetSemantics { contentDescription = site; role = Role.Button }
            .padding(horizontal = SiteLinkSpec.padding),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = buildAnnotatedString {
                append(site)
                if (start >= 0) addStyle(SpanStyle(textDecoration = TextDecoration.Underline), start, start + linked.length)
            },
            style = EmptyStateSpec.secondaryAction,
            color = color,
        )
    }
}

/** A text action's target (iOS `TextActionLayout.Metrics`). */
internal object SiteLinkSpec {
    val padding = 14.dp
}
