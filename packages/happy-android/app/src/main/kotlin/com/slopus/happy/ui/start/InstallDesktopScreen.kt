package com.slopus.happy.ui.start

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.only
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
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.neverEqualPolicy
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.Placeable
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.text.style.TextDecoration
import com.slopus.happy.ui.components.LocalBarOnGlass
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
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
import com.slopus.happy.ui.components.RoundButton
import com.slopus.happy.ui.components.RoundButtonSize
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
    /** Happy Cloud's Skip for now, under Scan QR code: the server, with no computer. */
    const val SKIP = "installDesktop.skip"
    const val SITE = "installDesktop.site"
    const val MORE = "installDesktop.more"
    /** The still, small likeness of Happy on the computer, with the button to click there ([DesktopMiniature]). */
    const val MINIATURE = "installDesktop.miniature"
    /** Happy Cloud's: what comes on the computer after that click. */
    const val NOTE = "installDesktop.note"
    /** The still robot in the room over the TV, and the still sparkles in the room under the steps ([InstallFillers]). */
    const val ROBOT = "installDesktop.robot"
    const val SPARKLES = "installDesktop.sparkles"
}

/**
 * Which computer step the guide shows: Self Hosted's (the first screen's
 * Pair self hosted agent: Self host on this computer, Self Hosted kept) or
 * Happy Cloud's (Setup desktop app, right after a server's onboarding on
 * the phone: Resume mobile onboarding, with Happy Cloud's mark).
 */
enum class DesktopGuide { SelfHosted, Cloud }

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
 *   title              "Pair self hosted agent", or Happy Cloud's "Setup
 *                      desktop app", 24 under it, in a slide's title type
 *   the two steps      14 under, in a slide's line type: "1." and "2." in
 *                      one column, each step's words starting on one
 *                      line and wrapping under themselves, the block as
 *                      wide as its longest line and centred
 *                      ([InstallSteps]). "Download Happy on your
 *                      computer from happy.engineering", the domain
 *                      underlined in the title's colour, opens the
 *                      site; "Install and open Happy.", with Self Hosted's
 *                      "Keep Self Hosted selected." ([guide]), and to click the
 *                      button shown under the steps
 *   miniature          [DesktopMiniature], 16 under the steps, as wide as
 *                      the words: desktop's window, small, dark and still,
 *                      its welcome's toggle and both actions, an arrow on
 *                      the one to click there (Self host on this computer,
 *                      or Resume mobile onboarding). A picture: no tap,
 *                      read out as one
 *   note               Happy Cloud's only, 12 under it: a QR code will
 *                      appear on the computer
 *   robot, sparkles    two more of Happy's scenes, small and still, in the
 *                      room the words leave: the robot over the TV to
 *                      the left, tilted 12 back (beside the TV, a little
 *                      higher, where there is no room over it), the
 *                      sparkles under the steps to the right, tilted 11
 *                      on; each only while its room holds it
 *                      ([InstallFillers]). Pictures and nothing else: no
 *                      play, no tap, nothing read out
 *   Scan QR code       the first screen's Scan QR code in its very bounds
 *                      (Kirill: no jump), now the filled primary; the
 *                      toggle's, Start's and the "or"'s room over it kept,
 *                      unseen; the app's Add flow, the scanner saying
 *                      where the desktop app shows its code. Self Hosted
 *                      has nothing under it: Happy Cloud on the phone alone
 *                      is the first screen's toggle. Happy Cloud's has Skip
 *                      for now ([onSkip], the server with no computer) in
 *                      that place instead, plain words, and Scan QR code
 *                      right over it
 *
 * Self Hosted's has the standard bar, clear over the gradient, with back
 * and the self-hosted flow's ⋮ ([StartMenu]): the other ways in, and Get
 * help. Happy Cloud's has no bar: Skip for now is its way on. If it
 * outgrows the window it scrolls, as the first screen does.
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
    guide: DesktopGuide = DesktopGuide.SelfHosted,
    onSkip: (() -> Unit)? = null,
) {
    val dark = HappyTheme.colors.dark
    val text = if (dark) StartSpec.darkText else StartSpec.lightText
    val places = remember { InstallPlaces() }
    Box(modifier.fillMaxSize()) {
        HeroStep(
            modifier = Modifier.testTag(InstallDesktopTags.BACKGROUND),
            contentModifier = Modifier.testTag(InstallDesktopTags.CONTENT),
            // Still: it never plays here, on arrival or on a tap.
            artModifier = Modifier.onPlaced { places.art = it }.testTag(InstallDesktopTags.ART),
            words = {
                InstallWords(onOpenSite, guide, titleModifier = Modifier.testTag(InstallDesktopTags.TITLE))
                // The sparkles' room starts under the last words: the miniature's, or Happy Cloud's note under it.
                val cloud = guide == DesktopGuide.Cloud
                DesktopMiniature(
                    guide,
                    Modifier
                        .padding(top = DesktopMiniatureSpec.gap)
                        .then(if (cloud) Modifier else Modifier.onPlaced { places.steps = it })
                        .testTag(InstallDesktopTags.MINIATURE),
                )
                if (cloud) {
                    Text(
                        stringResource(R.string.start_guide_note_cloud),
                        style = StartGallerySpec.body,
                        color = heroText(secondary = true),
                        textAlign = TextAlign.Center,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(top = DesktopMiniatureSpec.noteGap)
                            .onPlaced { places.steps = it }
                            .testTag(InstallDesktopTags.NOTE),
                    )
                }
            },
            actions = {
                HeroActionsTop()
                // Low in Start's and the first screen's Scan QR code's room: Scan QR code where that one was, the
                // same bounds, now filled; Happy Cloud's Skip for now takes that place instead, Scan QR code over it.
                Box(contentAlignment = Alignment.BottomCenter) {
                    HeroRoom {
                        Spacer(Modifier.height(RoundButtonSize.Large.height))
                        SecondaryWay(text, {}, enabled = false, tagged = false)
                    }
                    Column(Modifier.fillMaxWidth()) {
                        RoundButton(
                            title = stringResource(R.string.onboarding_scan_button),
                            onClick = onScan,
                            loading = scanning,
                            modifier = Modifier.fillMaxWidth().onPlaced { places.scan = it }.testTag(InstallDesktopTags.SCAN),
                        )
                        if (onSkip != null) SkipForNow(text, onSkip, enabled = !scanning)
                    }
                }
            },
            // Takes no room: everything above is where it was.
            after = { compact -> InstallFillers(places, size = if (compact) InstallFillerSpec.sizeCompact else InstallFillerSpec.size) },
        )
        // Clear: the gradient shows through the bar, over the first screen's top row, its ⋮ where that screen's is.
        // Happy Cloud's has none: Skip for now is its way on, as the system back is.
        if (guide == DesktopGuide.SelfHosted) Box(Modifier.windowInsetsPadding(WindowInsets.displayCutout.only(WindowInsetsSides.Horizontal))) {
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

/** The step's words: its title, in a slide's title type, over the two steps. */
@Composable
private fun InstallWords(
    onOpenSite: () -> Unit,
    guide: DesktopGuide,
    titleModifier: Modifier = Modifier,
    stepsModifier: Modifier = Modifier,
    unseenRoom: Boolean = false,
) {
    // As room, each text clears its own semantics: nothing of it is read out or found.
    val unseen = if (unseenRoom) Modifier.clearAndSetSemantics {} else Modifier
    Text(
        text = stringResource(if (guide == DesktopGuide.SelfHosted) R.string.start_guide_title else R.string.setup_desktop_title),
        style = cappedScale(StartGallerySpec.title.copy(lineBreak = LineBreak.Heading), OnboardingContentSpec.TITLE_MAX_SCALE),
        color = heroText(),
        textAlign = TextAlign.Center,
        modifier = unseen
            .fillMaxWidth()
            .padding(bottom = StartGallerySpec.titleGap)
            .semantics { heading() }
            .then(titleModifier),
    )
    InstallSteps(heroText(), heroText(secondary = true), onOpenSite, guide, Modifier.padding(top = InstallStepsSpec.titleGap).then(stepsModifier), unseenRoom)
}

/**
 * This step's words and actions, unseen and untouchable, for [HeroStep] to keep
 * their room on every hero step: the TV and the first action stand where
 * they stood here, whatever a step says.
 */
@Composable
internal fun InstallWordsRoom() = HeroRoom { InstallWords(onOpenSite = {}, guide = DesktopGuide.SelfHosted, unseenRoom = true) }

@Composable
internal fun InstallActionsRoom() = HeroRoom {
    HeroActionsTop()
    Spacer(Modifier.height(RoundButtonSize.Large.height))
    SecondaryWay(heroText(), {}, enabled = false, tagged = false)
}

/** Skip for now right under Scan QR code: onboarding's quiet secondary (CloudFrame's), plain words on the gradient in a whole button's target. */
@Composable
private fun SkipForNow(tint: Color, onClick: () -> Unit, enabled: Boolean) {
    RoundButton(
        title = stringResource(R.string.cloud_onboarding_skip),
        onClick = onClick,
        enabled = enabled,
        display = com.slopus.happy.ui.components.RoundButtonDisplay.Inverted,
        contentColor = tint,
        modifier = Modifier
            .padding(top = InstallActionsSpec.skipGap)
            .fillMaxWidth()
            .testTag(InstallDesktopTags.SKIP),
    )
}

internal object InstallActionsSpec {
    /** Skip for now under Scan QR code, as onboarding's secondary under its primary. */
    val skipGap = 8.dp
}

/** Where the screen's parts were placed, for [InstallFillers], which comes after them in the column. */
private class InstallPlaces {
    var art by mutableStateOf<LayoutCoordinates?>(null, neverEqualPolicy())
    var steps by mutableStateOf<LayoutCoordinates?>(null, neverEqualPolicy())
    var scan by mutableStateOf<LayoutCoordinates?>(null, neverEqualPolicy())
}

/** The two still scenes in the screen's free room ([InstallFillers]). */
internal object InstallFillerSpec {
    /** A filler's square: under the TV's 96, and under a short window's 56, so the TV stays the picture. */
    val size = 62.dp
    val sizeCompact = 48.dp
    /** A room too short for its filler shows it smaller, down to this; shorter still, not at all. */
    val sizeLeast = 44.dp
    /** Clockwise, in degrees. */
    const val ROBOT_TILT = -12f
    const val SPARKLES_TILT = 11f
    /** A filler's centre across the words' column (at most [columnMaxWidth] wide, centred): the robot's, the sparkles'. */
    const val ROBOT_ACROSS = 0.166f
    const val SPARKLES_ACROSS = 0.872f
    /** A filler's centre down its room: the robot's from the bar to the TV, the sparkles' from the steps to Scan QR code. */
    const val ROBOT_DOWN = 0.626f
    const val SPARKLES_DOWN = 0.43f
    /** Beside the TV, the robot's centre is this much of the TV's height over the TV's own. */
    const val ROBOT_BESIDE_UP = 0.3f
    /** Kept clear between a tilted filler and what its room lies between. */
    val clearance = 12.dp
    /** The same over and under the robot beside the TV: the bar's glyphs and the title stand further off than its room's ends. */
    val besideClearance = 6.dp
    /** Kept clear between a tilted filler and the column's sides. */
    val side = 16.dp
    /** The words' column with its side padding. */
    val columnMaxWidth = StartGallerySpec.columnMaxWidth + StartGallerySpec.sidePadding * 2

    /** How much taller and wider than itself a square is once tilted by [degrees]. */
    fun spread(degrees: Float): Float {
        val radians = Math.toRadians(degrees.toDouble())
        return (abs(cos(radians)) + abs(sin(radians))).toFloat()
    }

    /** A filler's square and its centre down the window. */
    data class Fit(val size: Float, val centre: Float)

    /**
     * A filler in the room from [top] to [bottom]: its square, [size] or as
     * much of it as the room holds [clearance] off both ends once tilted by
     * [tilt], and its centre, at [aim] or as near it as keeps that
     * clearance. Null when the room holds less than [least]: the filler is
     * left out.
     */
    fun fit(top: Float, bottom: Float, aim: Float, size: Float, least: Float, tilt: Float, clearance: Float): Fit? {
        val spread = spread(tilt)
        val square = minOf(size, (bottom - top - clearance * 2) / spread)
        if (square < least) return null
        val first = top + clearance + square * spread / 2
        val last = bottom - clearance - square * spread / 2
        return Fit(square, aim.coerceIn(first, maxOf(first, last)))
    }
}

/**
 * The robot and the sparkles, still, in the room the screen's words leave
 * (Kirill's choice of the three tried): the robot between the bar and the
 * TV, towards the start; the sparkles between the steps and Scan QR code,
 * towards the end. The column's last child, taking no room, so nothing
 * above moves: each is placed from where the TV, the steps and the button
 * were ([places]), smaller in a room that is short for it and not at all
 * in one too short ([InstallFillerSpec.fit]), one without the other. Where
 * the room over the TV is too short for the robot (a small phone, large
 * text), it stands beside the TV instead, in the column's free side, a
 * little higher than the TV. Pictures only: they hold their resting frame,
 * can't be tapped, and say nothing to a screen reader.
 */
@Composable
private fun InstallFillers(places: InstallPlaces, size: Dp) {
    Layout(
        content = {
            InstallFiller(R.raw.state_robot, size, InstallDesktopTags.ROBOT)
            InstallFiller(R.raw.state_sparkles, size, InstallDesktopTags.SPARKLES)
        },
    ) { measurables, _ ->
        val (robot, sparkles) = measurables.map { it.measure(Constraints()) }
        layout(0, 0) {
            val here = coordinates ?: return@layout
            val column = here.parentLayoutCoordinates ?: return@layout
            val art = places.art?.takeIf { it.isAttached } ?: return@layout
            val steps = places.steps?.takeIf { it.isAttached } ?: return@layout
            val scan = places.scan?.takeIf { it.isAttached } ?: return@layout
            val origin = here.localPositionOf(column, Offset.Zero)
            val across = minOf(column.size.width.toFloat(), InstallFillerSpec.columnMaxWidth.toPx())
            val start = origin.x + (column.size.width - across) / 2
            val least = InstallFillerSpec.sizeLeast.toPx()
            val clearance = InstallFillerSpec.clearance.toPx()
            val side = InstallFillerSpec.side.toPx()
            /** [filler] as [fit] has it, its centre [along] the column and its tilted box ending by [until]; not at all without a fit or the width. */
            fun place(filler: Placeable, tilt: Float, fit: InstallFillerSpec.Fit?, along: Float, until: Float = start + across - side) {
                fit ?: return
                val half = fit.size * InstallFillerSpec.spread(tilt) / 2
                val first = start + side + half
                val last = until - half
                if (last < first) return
                val x = (start + across * along).coerceIn(first, last)
                val scale = fit.size / filler.height
                // Scaled and tilted about its centre.
                filler.placeWithLayer((x - filler.width / 2f).roundToInt(), (fit.centre - filler.height / 2f).roundToInt()) {
                    scaleX = scale
                    scaleY = scale
                    rotationZ = tilt
                }
            }
            // Under the bar (the column's first spacer) and over the TV; or, with no room there, beside the TV and a little higher.
            val bar = origin.y + (StartSpec.controlsPadding + StartSpec.control).toPx()
            val tv = here.localPositionOf(art, Offset.Zero)
            val robotSize = robot.height.toFloat()
            val over = InstallFillerSpec.fit(bar, tv.y, bar + (tv.y - bar) * InstallFillerSpec.ROBOT_DOWN, robotSize, least, InstallFillerSpec.ROBOT_TILT, clearance)
            if (over != null) {
                place(robot, InstallFillerSpec.ROBOT_TILT, over, InstallFillerSpec.ROBOT_ACROSS)
            } else {
                val beside = InstallFillerSpec.fit(
                    bar, tv.y + art.size.height,
                    tv.y + art.size.height * (0.5f - InstallFillerSpec.ROBOT_BESIDE_UP),
                    robotSize, least, InstallFillerSpec.ROBOT_TILT, InstallFillerSpec.besideClearance.toPx(),
                )
                place(robot, InstallFillerSpec.ROBOT_TILT, beside, InstallFillerSpec.ROBOT_ACROSS, until = tv.x - clearance)
            }
            // Under the steps and over Scan QR code.
            val stepsEnd = here.localPositionOf(steps, Offset(0f, steps.size.height.toFloat())).y
            val scanTop = here.localPositionOf(scan, Offset.Zero).y
            place(
                sparkles, InstallFillerSpec.SPARKLES_TILT,
                InstallFillerSpec.fit(stepsEnd, scanTop, stepsEnd + (scanTop - stepsEnd) * InstallFillerSpec.SPARKLES_DOWN, sparkles.height.toFloat(), least, InstallFillerSpec.SPARKLES_TILT, clearance),
                InstallFillerSpec.SPARKLES_ACROSS,
            )
        }
    }
}

/** One still scene: its resting frame, never played, with no tap and nothing for a screen reader. */
@Composable
internal fun InstallFiller(raw: Int, size: Dp, tag: String) {
    Box(Modifier.testTag(tag).clearAndSetSemantics {}) {
        SceneAnimation(raw, requested = 0, onReplay = null, size = size)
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
private fun InstallSteps(text: Color, secondary: Color, onOpenSite: () -> Unit, guide: DesktopGuide, modifier: Modifier = Modifier, unseenRoom: Boolean = false) {
    val unseen = if (unseenRoom) Modifier.clearAndSetSemantics {} else Modifier
    val domain = stringResource(R.string.onboarding_install_body_link)
    val first = stringResource(R.string.start_guide_download, domain)
    val second = stringResource(if (guide == DesktopGuide.SelfHosted) R.string.start_guide_open_local else R.string.start_guide_open_cloud)
    // Self Hosted's step names the toggle's half to keep, in the words' own weight on the computer.
    val kept = stringResource(R.string.start_toggle_self_hosted)
    val steps = listOf(
        buildAnnotatedString {
            append(first)
            val start = first.indexOf(domain)
            if (start >= 0) addStyle(SpanStyle(color = text, fontWeight = FontWeight.SemiBold, textDecoration = TextDecoration.Underline), start, start + domain.length)
        },
        buildAnnotatedString {
            append(second)
            val start = if (guide == DesktopGuide.SelfHosted) second.indexOf(kept) else -1
            if (start >= 0) addStyle(SpanStyle(color = text, fontWeight = FontWeight.SemiBold), start, start + kept.length)
        },
    )
    val numbers = listOf("1.", "2.")
    val style = StartGallerySpec.body.copy(lineBreak = LineBreak.Heading)
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    BoxWithConstraints(modifier.fillMaxWidth().then(if (unseenRoom) Modifier else Modifier.testTag(InstallDesktopTags.DESCRIPTION)), contentAlignment = Alignment.TopCenter) {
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
                    if (index == 0 && !unseenRoom) {
                        Modifier
                            .testTag(InstallDesktopTags.SITE)
                            .clip(RoundedCornerShape(8.dp))
                            .clickable(role = Role.Button, onClick = onOpenSite)
                    } else Modifier,
                ) {
                    Text(numbers[index], style = style, color = secondary, modifier = unseen.width(with(density) { numberWidth.toDp() }))
                    Spacer(Modifier.width(InstallStepsSpec.numberGap))
                    Text(step, style = style, color = secondary, modifier = unseen.width(with(density) { textWidth.toDp() }))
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
