package com.slopus.happy.ui.start

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.union
import com.slopus.happy.ui.components.HeaderTags
import com.slopus.happy.ui.components.RoundButtonDisplay
import com.slopus.happy.ui.components.Ionicon
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.unit.Dp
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
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.text.style.TextDecoration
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
import com.slopus.happy.ui.home.EmptyStateSpec
import com.slopus.happy.ui.onboarding.OnboardingContentSpec
import com.slopus.happy.ui.onboarding.cappedScale

object InstallDesktopTags {
    const val BACKGROUND = "installDesktop.background"
    const val CONTENT = "installDesktop.content"
    const val ART = "installDesktop.art"
    const val TITLE = "installDesktop.title"
    const val DESCRIPTION = "installDesktop.description"
    const val SCAN = "installDesktop.scan"
    const val SITE = "installDesktop.site"
    const val MORE = "installDesktop.more"
    /** Continue on this phone: Happy Cloud's sign-in, on the phone alone. */
    /** Happy on the computer, small, with the button to click there ([DesktopMiniature]). */
    const val MINIATURE = "installDesktop.miniature"
    /** The still robot in the room over the TV, and the still sparkles in the room under the steps ([InstallFillers]). */
    const val ROBOT = "installDesktop.robot"
    const val SPARKLES = "installDesktop.sparkles"
}

/** Which desktop guide: Self Hosted's (the first screen's Pair self hosted agent) or Happy Cloud's (onboarding's Continue on your computer). */
enum class DesktopGuide { SelfHosted, Cloud }

/**
 * After the first screen's Pair self hosted agent: get Happy on the
 * computer, keep Self Hosted and click Self host on this computer there;
 * then scan its code. In the first screen's frame ([DesktopGuidePage]), so
 * the two read as one, with the first screen's top row: back where its ✕
 * is and its ⋮ ([StartMore]) where its ⋮ is. Scan QR code, where its Scan
 * QR code is, is the app's Add flow.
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
    val text = heroText()
    Box(modifier.fillMaxSize()) {
        DesktopGuidePage(
            guide = DesktopGuide.SelfHosted,
            title = stringResource(R.string.start_computer_action),
            onOpenSite = onOpenSite,
            primary = { place ->
                RoundButton(
                    title = stringResource(R.string.onboarding_scan_button),
                    onClick = onScan,
                    loading = scanning,
                    modifier = place.fillMaxWidth().testTag(InstallDesktopTags.SCAN),
                )
            },
            secondary = null,
        )
        // The first screen's top row, its controls in the very places of that screen's.
        Box(Modifier.windowInsetsPadding(WindowInsets.systemBars.union(WindowInsets.displayCutout).only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal))) {
            Row(Modifier.fillMaxWidth().padding(StartSpec.controlsPadding).testTag(HeaderTags.BAR)) {
                StartControl(Ionicon.ArrowBack, stringResource(R.string.common_back), text, onBack, Modifier.testTag(HeaderTags.LEFT))
                Spacer(Modifier.weight(1f))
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

/**
 * A desktop guide, Self Hosted's or Happy Cloud's, laid out alike so the
 * two line up ([HeroStep], keeping the taller guide's words' room,
 * [GuideWordsRoom]): the still TV, [title] and any [body], the numbered
 * steps ([InstallSteps]), and [DesktopMiniature], Happy on the computer
 * with the button to click there; [below] under it. The actions sit low in
 * the first screen's group's room: [primary] (filled) alone in its Scan QR
 * code's very bounds, or over [secondary] (a quiet line), which takes that
 * place instead. The robot and the sparkles stand still in the room the
 * words leave ([InstallFillers]).
 */
@Composable
internal fun DesktopGuidePage(
    guide: DesktopGuide,
    title: String,
    onOpenSite: () -> Unit,
    primary: @Composable (place: Modifier) -> Unit,
    secondary: (@Composable () -> Unit)?,
    body: String? = null,
    below: @Composable ColumnScope.() -> Unit = {},
) {
    val places = remember { InstallPlaces() }
    HeroStep(
        modifier = Modifier.testTag(InstallDesktopTags.BACKGROUND),
        contentModifier = Modifier.testTag(InstallDesktopTags.CONTENT),
        // Still: it never plays here, on arrival or on a tap.
        artModifier = Modifier.onPlaced { places.art = it }.testTag(InstallDesktopTags.ART),
        wordsRoom = { GuideWordsRoom() },
        // The actions are always two high (an absent quiet one keeps its room over the primary), so every guide's TV and title stand alike.
        actionsRoom = {},
        words = {
            Column(Modifier.fillMaxWidth().onPlaced { places.steps = it }, horizontalAlignment = Alignment.CenterHorizontally) {
                GuideWords(guide, title, body, onOpenSite, titleModifier = Modifier.testTag(InstallDesktopTags.TITLE))
                // Happy Cloud's windows are in its steps.
                if (guide == DesktopGuide.SelfHosted) {
                    DesktopMiniature(DesktopView.SelfHosted, Modifier.padding(top = DesktopMiniatureSpec.gap).testTag(InstallDesktopTags.MINIATURE))
                }
            }
            below()
        },
        actions = {
            val quiet: @Composable () -> Unit = secondary ?: { HeroRoom { GhostAction(stringResource(R.string.pairing_setup_here), {}, enabled = false) } }
            // The lowest action falls where the first screen's Scan QR code is, 24 over the bottom; the sparkles stay over both.
            Column(Modifier.fillMaxWidth().onPlaced { places.scan = it }) {
                if (secondary == null) {
                    quiet()
                    Spacer(Modifier.height(InstallActionsSpec.gap))
                    primary(Modifier)
                } else {
                    primary(Modifier)
                    Spacer(Modifier.height(InstallActionsSpec.gap))
                    quiet()
                }
            }
        },
        // Takes no room: everything above is where it was.
        after = { compact -> InstallFillers(places, size = if (compact) InstallFillerSpec.sizeCompact else InstallFillerSpec.size) },
    )
}

internal object InstallActionsSpec {
    /** A quiet line under the filled action, as onboarding's secondary under its primary. */
    val gap = 8.dp
}

/** A quiet action: plain words on the gradient in a whole button's target, no fill or outline (onboarding's secondary). */
@Composable
internal fun GhostAction(title: String, onClick: () -> Unit, enabled: Boolean = true, tag: String? = null) {
    RoundButton(
        title = title,
        onClick = onClick,
        enabled = enabled,
        display = RoundButtonDisplay.Inverted,
        contentColor = heroText(),
        modifier = Modifier.fillMaxWidth().then(if (tag != null) Modifier.testTag(tag) else Modifier),
    )
}

/** A guide's words: its title in a slide's title type, any [body] under it, then the numbered steps. */
@Composable
private fun GuideWords(
    guide: DesktopGuide,
    title: String,
    body: String?,
    onOpenSite: () -> Unit,
    titleModifier: Modifier = Modifier,
    unseenRoom: Boolean = false,
) {
    // As room, each text clears its own semantics: nothing of it is read out or found.
    val unseen = if (unseenRoom) Modifier.clearAndSetSemantics {} else Modifier
    Text(
        text = title,
        style = cappedScale(StartGallerySpec.title.copy(lineBreak = LineBreak.Heading), OnboardingContentSpec.TITLE_MAX_SCALE),
        color = heroText(),
        textAlign = TextAlign.Center,
        modifier = unseen
            .fillMaxWidth()
            .padding(bottom = StartGallerySpec.titleGap)
            .semantics { heading() }
            .then(titleModifier),
    )
    if (body != null) {
        Text(
            body,
            style = StartGallerySpec.body.copy(lineBreak = LineBreak.Paragraph),
            color = heroText(secondary = true),
            textAlign = TextAlign.Center,
            modifier = unseen.fillMaxWidth().padding(bottom = InstallStepsSpec.titleGap),
        )
    }
    InstallSteps(heroText(), heroText(secondary = true), onOpenSite, guide, Modifier.padding(top = InstallStepsSpec.titleGap), unseenRoom)
}

/** The taller guide's words, unseen: both guides keep this room, so their TV, title and steps line up. */
@Composable
private fun GuideWordsRoom() = HeroRoom {
    Box(Modifier.clearAndSetSemantics {}) {
        Column { GuideWords(DesktopGuide.Cloud, stringResource(R.string.computer_step_title), stringResource(R.string.computer_step_body_ai, "@acme-server"), {}, unseenRoom = true) }
        Column {
            GuideWords(DesktopGuide.SelfHosted, stringResource(R.string.start_computer_action), null, {}, unseenRoom = true)
            DesktopMiniature(DesktopView.SelfHosted, Modifier.padding(top = DesktopMiniatureSpec.gap))
        }
    }
}

/**
 * Self Hosted's guide's title and steps, unseen and untouchable, for
 * [HeroStep] to keep their room on every hero step: the TV and the first
 * action stand alike whatever a step says.
 */
@Composable
internal fun InstallWordsRoom() = HeroRoom { GuideWords(DesktopGuide.SelfHosted, stringResource(R.string.start_computer_action), null, {}, unseenRoom = true) }

@Composable
internal fun InstallActionsRoom() = HeroRoom {
    HeroActionsTop()
    Spacer(Modifier.height(RoundButtonSize.Large.height))
    SecondaryWay(heroText(), {}, enabled = false, tagged = false)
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

/** The numbered steps under the title. */
internal object InstallStepsSpec {
    /** Under the title's own 8. */
    val titleGap = 6.dp
    val numberGap = 8.dp
    val stepGap = 6.dp
    /** A step's words wrap at this, so the block stays a block. */
    val textMaxWidth = 320.dp
    /** A step's window under its words, in their column. */
    val pictureGap = 8.dp
}

/**
 * "1.", "2." (and Happy Cloud's "3.") in one column, each step's words
 * starting on one line down the block and wrapping under themselves: as
 * wide as its longest line, so the block sits centred under the title. The
 * first step opens the site (the domain underlined, in the title's colour).
 * Happy Cloud's second and third steps each show their Desktop window
 * ([DesktopMiniature], compact) under their words, as wide as the words'
 * column.
 */
@Composable
internal fun InstallSteps(text: Color, secondary: Color, onOpenSite: () -> Unit, guide: DesktopGuide, modifier: Modifier = Modifier, unseenRoom: Boolean = false) {
    val unseen = if (unseenRoom) Modifier.clearAndSetSemantics {} else Modifier
    val domain = stringResource(R.string.onboarding_install_body_link)
    val cloud = guide == DesktopGuide.Cloud
    val first = stringResource(if (cloud) R.string.start_guide_cloud_download else R.string.start_install_step_download, domain)
    // The words of Desktop's own controls to choose or click, in their weight.
    fun named(words: String, names: List<String>) = buildAnnotatedString {
        append(words)
        names.forEach { name ->
            val start = words.indexOf(name)
            if (start >= 0) addStyle(SpanStyle(color = text, fontWeight = FontWeight.SemiBold), start, start + name.length)
        }
    }
    val rest = if (cloud) {
        listOf(
            named(stringResource(R.string.start_guide_cloud_choose), listOf(stringResource(R.string.start_toggle_cloud), stringResource(R.string.start_cloud_action))),
            named(stringResource(R.string.start_guide_cloud_continue), listOf(stringResource(R.string.start_desktop_continue))),
        )
    } else {
        listOf(named(stringResource(R.string.start_guide_open_self_hosted), listOf(stringResource(R.string.start_toggle_self_hosted))))
    }
    val steps = listOf(
        buildAnnotatedString {
            append(first)
            val start = first.indexOf(domain)
            if (start >= 0) addStyle(SpanStyle(color = text, fontWeight = FontWeight.SemiBold, textDecoration = TextDecoration.Underline), start, start + domain.length)
        },
    ) + rest
    val pictures = if (cloud) listOf(null, DesktopView.CloudSetup, DesktopView.CloudContinue) else emptyList()
    val numbers = listOf("1.", "2.", "3.").take(steps.size)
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
                    Column(Modifier.width(with(density) { textWidth.toDp() })) {
                        Text(step, style = style, color = secondary, modifier = unseen.fillMaxWidth())
                        pictures.getOrNull(index)?.let { view ->
                            DesktopMiniature(view, Modifier.padding(top = InstallStepsSpec.pictureGap).testTag(InstallDesktopTags.MINIATURE), compact = true)
                        }
                    }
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
