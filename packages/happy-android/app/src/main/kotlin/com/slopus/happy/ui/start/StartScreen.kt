package com.slopus.happy.ui.start

import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.Text
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import com.slopus.happy.ui.connection.CloudSpec
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.background
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.ui.components.HappyDropdownMenu
import com.slopus.happy.ui.components.HappyMenuDivider
import com.slopus.happy.ui.components.HappyMenuItem
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.LocalBarOnGlass
import com.slopus.happy.ui.components.RoundButton
import com.slopus.happy.ui.components.StackHeader
import com.slopus.happy.ui.components.TopBar
import com.slopus.happy.ui.components.RoundButtonDisplay
import com.slopus.happy.ui.onboarding.GetHelpAlert
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle

object StartTags {
    const val BACKGROUND = "start.background"
    const val CONTENT = "start.content"
    const val CONNECT = "start.connect"
    /** The ⋮ at the top right, holding Get help ([StartMore]). */
    const val MORE = "start.more"
    /** Connect's ✕, at the top left. */
    const val CLOSE = "start.close"
    const val TOGGLE = "start.toggle"
    const val TOGGLE_CLOUD = "start.toggle.cloud"
    const val TOGGLE_SELF_HOSTED = "start.toggle.selfHosted"
    /** The faint "or" between Start and Scan QR code. */
    const val OR = "start.or"
    const val SCAN = "start.scan"
    /** The intro's filled button ([IntroScreen]), where [CONNECT] is. */
    const val CONTINUE = "start.continue"
    /** The ⋮ drop-down ([StartMenu]) and its rows. */
    const val MENU = "start.menu"
    const val SET_UP_SERVER = "start.setUpServer"
    const val ENTER_LINK = "start.enterLink"
    const val RESTORE = "start.restore"
    const val SERVER = "start.server"
    const val GET_HELP = "start.getHelp"
}

/**
 * The first screen. Steve's palette: deep blue and violet over near-black
 * in dark mode, their pale tints over lavender white in light mode. No
 * green or orange. Every colour behind the text keeps it at WCAG AA or
 * better (white on the dark colours 5.7:1 at least, #14112E on the light
 * ones 6.1:1 at least).
 */
object StartSpec {
    val darkPalette = GrainPalette(
        back = Color(0xFF06050F),
        colors = listOf(Color(0xFF4338CA), Color(0xFF7C3AED), Color(0xFF1D4ED8), Color(0xFF2A00FF)),
    )
    val lightPalette = GrainPalette(
        back = Color(0xFFF4F2FF),
        colors = listOf(Color(0xFF818CF8), Color(0xFFC4B5FD), Color(0xFF93C5FD), Color(0xFFA78BFA)),
    )
    val darkText = Color(0xFFFFFFFF)
    val lightText = Color(0xFF14112E)
    /** A slide's line: the text at 87%, still AA (4.6:1 at least) on every colour of the gradient. */
    const val SECONDARY_ALPHA = 0.87f
    /** The dots of the slides not showing. */
    val darkDot = Color(0x4DFFFFFF)
    val lightDot = Color(0x4014112E)

    /** The onboarding pills' least width, iOS's. */
    val connectMinWidth = 280.dp
    val bottomPadding = 48.dp
    /** Kept under a quiet second action (Scan QR code, the Cloud welcome's lower pills), above the bottom inset (iOS StartLayout's). */
    val cloudBottomPadding = 24.dp
    /** The "or" between Start and Scan QR code (iOS's): quiet, the text's ink at 50%, centred with 12 either side of its line. */
    const val OR_ALPHA = 0.5f
    val orGap = 12.dp
    /** The least kept beside the group of buttons, where larger or longer words widen it. */
    val groupMargin = 16.dp
    /** Between two buttons of the group stacked with no "or" (Happy Cloud's sign-in's four). */
    val buttonGap = 12.dp
    val or = happyTextStyle(fontSize = 15, lineHeight = 20)
    val controlsPadding = 4.dp
    val control = 48.dp
    val controlIcon = 24.dp
    val menuMinWidth = 220.dp
    val menuIcon = 22.dp
}

/**
 * The original welcome and Add's ✕, also opened from [IntroScreen]'s
 * Set up a server with Back instead of the original controls.
 *
 *   ⋮ (top right)  [StartMore], a 48 target 4 in
 *   slides         [StartGallery], centred between the ⋮'s row (no logotype,
 *                  Steve) and the toggle:
 *                  what Happy is ([StartSlides]), whichever way is chosen
 *   toggle         [ConnectToggle], Self Hosted (chosen first) or Happy
 *                  Cloud with its Beta pill, as wide as Start, 16 over it
 *   Start          centred across, as wide as its label (at least 280):
 *                  Sign up (Happy Cloud) or Pair my computer, [onStart]
 *                  with the way chosen
 *   or             a faint "or", 12 under Start and 12 over Scan QR code
 *   Scan QR code   Start's size, the secondary pill (Happy Cloud's steps'
 *                  secondary: the surface under the ink), 24 above the
 *                  bottom inset: Add's scanner ([onScan]),
 *                  which routes any code, either way (Steve: the choice
 *                  isn't important)
 *
 * A tap on the toggle only chooses; Start moves on. If it all outgrows the
 * window (large text, a phone on its side) it scrolls, 16 kept above and
 * below the slides.
 */
@Composable
fun StartScreen(
    connecting: Boolean,
    onStart: (StartWay) -> Unit,
    onScan: () -> Unit,
    modifier: Modifier = Modifier,
    initialWay: StartWay = StartWay.SelfHosted,
    onClose: (() -> Unit)? = null,
    /** The ⋮'s ways in ([StartMenu]); with none, it holds Get help alone. */
    customServerLabel: String? = null,
    onEnterLink: (() -> Unit)? = null,
    onRestore: (() -> Unit)? = null,
    onServer: (() -> Unit)? = null,
    /** A Happy Cloud server keeps this phone on its waitlist: its toggle's tag says so. */
    waitlist: Boolean = false,
    onBack: (() -> Unit)? = null,
) {
    var way by rememberSaveable { mutableStateOf(initialWay) }
    StartFrame(
        modifier = modifier,
        controls = { tint ->
            val more: @Composable () -> Unit = {
                StartMore(
                    tint = tint,
                    modifier = Modifier.testTag(StartTags.MORE),
                    enabled = !connecting,
                    customServerLabel = customServerLabel,
                    onEnterLink = onEnterLink,
                    onRestore = onRestore,
                    onServer = onServer,
                )
            }
            if (onBack != null) {
                CompositionLocalProvider(LocalBarOnGlass provides true) {
                    StackHeader(title = "", onBack = onBack, fullWidth = true) { more() }
                }
            } else {
                Row(modifier = Modifier.fillMaxWidth().padding(StartSpec.controlsPadding)) {
                    if (onClose != null) StartClose(tint, onClose)
                    Spacer(Modifier.weight(1f))
                    more()
                }
            }
        },
        actions = { tint, _ ->
            StartActions(way, { way = it }, connecting, { onStart(way) }, onScan, tint, waitlist = waitlist)
        },
    )
}

@Composable
private fun StartClose(tint: Color, onClose: () -> Unit) {
    StartControl(Ionicon.Close, stringResource(R.string.start_close), tint, {
        com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.Close)
        onClose()
    }, Modifier.testTag(StartTags.CLOSE))
}

/**
 * The intro ([com.slopus.happy.analytics.WelcomeVariant.ComputerFirst] and
 * `AccountFirstThenComputer`): [StartScreen] with no toggle, whose room is
 * kept, and Continue where its Start is. So the slides, the filled button,
 * the "or" and Scan QR code stand where they stand there, and the computer
 * screen's button ([InstallDesktopScreen]) lands on Continue.
 */
@Composable
internal fun IntroScreen(scanning: Boolean, onContinue: () -> Unit, onScan: () -> Unit, onSetUpServer: () -> Unit, onClose: (() -> Unit)? = null) {
    StartFrame(
        controls = { tint -> IntroControls(tint, enabled = !scanning, onSetUpServer, onClose) },
        actions = { tint, _ ->
            StartGroup(Modifier.padding(bottom = StartSpec.cloudBottomPadding)) {
                HeroActionsTop()
                RoundButton(
                    title = stringResource(R.string.common_continue),
                    onClick = onContinue,
                    enabled = !scanning,
                    modifier = Modifier.testTag(StartTags.CONTINUE),
                )
                SecondaryWay(tint, onScan, loading = scanning)
            }
        },
    )
}

/** The bar of a first screen with no toggle: Set up a server and Get help in the ⋮, and Close on Add alone. */
@Composable
internal fun IntroControls(tint: Color, enabled: Boolean, onSetUpServer: () -> Unit, onClose: (() -> Unit)?) = TopBar(
    navigationIcon = { if (onClose != null) StartClose(tint, onClose) },
    title = {},
) {
    StartMore(tint = tint, modifier = Modifier.testTag(StartTags.MORE), enabled = enabled, onSetUpServer = onSetUpServer)
}

/**
 * The gradient, the [controls] over the top row and the [actions] at the
 * bottom, the gallery centred in the room between, 16 kept from each. Too
 * tall for the window (large text, a phone on its side), it scrolls.
 *
 * [tall]: the actions are the login buttons too. In a window
 * short of room for them the art and the gaps shrink first, then the slides
 * rise beside the ⋮, before a button leaves the window. The actions are told
 * the window is tight.
 */
@Composable
internal fun StartFrame(
    modifier: Modifier = Modifier,
    tall: Boolean = false,
    slides: List<StartSlide> = StartSlides,
    controls: @Composable (Color) -> Unit,
    actions: @Composable (tint: Color, tight: Boolean) -> Unit,
) {
    val dark = HappyTheme.colors.dark
    val tint = if (dark) StartSpec.darkText else StartSpec.lightText
    Box(modifier = modifier.fillMaxSize()) {
        GrainGradient(
            palette = if (dark) StartSpec.darkPalette else StartSpec.lightPalette,
            modifier = Modifier.fillMaxSize().testTag(StartTags.BACKGROUND),
        )
        BoxWithConstraints(
            modifier = Modifier
                .fillMaxSize()
                // Bars and cutout, never the keyboard: nothing here takes text, so a dialog's keyboard leaves it still.
                .windowInsetsPadding(WindowInsets.systemBars.union(WindowInsets.displayCutout))
                .testTag(StartTags.CONTENT),
        ) {
            val viewport = constraints.maxHeight
            val tight = tall && maxHeight < StartGallerySpec.tightHeight
            val compact = tight || maxHeight < StartGallerySpec.compactHeight
            val tightest = tight && maxHeight < StartGallerySpec.compactHeight
            val art = when {
                tightest -> StartGallerySpec.artTight
                tight -> StartGallerySpec.artCompact
                else -> StartGallerySpec.artFor(maxWidth, maxHeight)
            }
            val space = if (tight) StartGallerySpec.marginTight else StartGallerySpec.margin
            Layout(
                contents = listOf(
                    {
                        StartGallery(
                            textColor = tint,
                            secondaryColor = tint.copy(alpha = StartSpec.SECONDARY_ALPHA),
                            dotColor = if (dark) StartSpec.darkDot else StartSpec.lightDot,
                            art = art,
                            compact = compact,
                            slides = slides,
                            tightest = tightest,
                        )
                    },
                    { Box { actions(tint, tight) } },
                ),
                modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()),
            ) { (gallery, group), constraints ->
                val loose = Constraints(maxWidth = constraints.maxWidth)
                val words = gallery.single().measure(loose)
                val buttons = group.single().measure(loose)
                val margin = space.roundToPx()
                // Under the ⋮'s row, kept clear (no logotype, Steve).
                val top = (StartSpec.controlsPadding + StartSpec.control).roundToPx() + margin
                val lowest = viewport - buttons.height - margin - words.height
                val y = when {
                    lowest >= top -> top + (lowest - top) / 2
                    tall -> maxOf(lowest, margin)
                    else -> top
                }
                val height = maxOf(viewport, y + words.height + margin + buttons.height)
                layout(constraints.maxWidth, height) {
                    words.place(Alignment.CenterHorizontally.align(words.width, constraints.maxWidth, layoutDirection), y)
                    buttons.place(Alignment.CenterHorizontally.align(buttons.width, constraints.maxWidth, layoutDirection), height - buttons.height)
                }
            }
            controls(tint)
        }
    }
}

/**
 * The column of buttons every first screen and hero step ([HeroStep]) has at
 * its bottom, its first and second action in two fixed rows: the first where
 * Start is, the second where Scan QR code is ([SecondaryWay], [QuietWay]).
 * One width on all of them, at least 280, and as wide as the longest of all
 * their words needs in this language, whichever of them a screen shows. So
 * no button shifts between two screens.
 */
@Composable
internal fun StartGroup(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Column(modifier.padding(horizontal = StartSpec.groupMargin).widthIn(min = StartSpec.connectMinWidth).width(IntrinsicSize.Max)) {
        // Measured for its width alone, never placed.
        Column(
            Modifier.clearAndSetSemantics {}.layout { measurable, constraints ->
                val width = measurable.measure(constraints).width
                layout(width, 0) {}
            },
        ) {
            ConnectToggle(toggleLabels(), tags = listOf("", ""), selected = 0, onSelect = {})
            for (first in listOf(R.string.start_computer_action, R.string.onboarding_scan_button)) RoundButton(stringResource(first), onClick = {})
            for (second in listOf(R.string.start_no_computer, R.string.onboarding_continue_without_account)) TextAction(stringResource(second), Color.Unspecified, onClick = {})
        }
        content()
    }
}

@Composable
private fun toggleLabels() = listOf(stringResource(R.string.start_toggle_self_hosted), stringResource(R.string.start_toggle_cloud))

/**
 * The first screen's group of buttons, at the bottom: the toggle, 16, Start,
 * then the "or" and Scan QR code ([SecondaryWay]), 24 above the bottom inset;
 * [StartGroup] wide. Happy Cloud's sign-in measures
 * it, unseen ([tagged] false), to put its slides where these put the
 * first screen's.
 */
@Composable
internal fun StartActions(
    way: StartWay,
    onWay: (StartWay) -> Unit,
    connecting: Boolean,
    onStart: () -> Unit,
    onScan: () -> Unit,
    tint: Color,
    tagged: Boolean = true,
    waitlist: Boolean = false,
) {
    fun Modifier.tag(tag: String) = if (tagged) testTag(tag) else this
    StartGroup(Modifier.padding(bottom = StartSpec.cloudBottomPadding)) {
        ConnectToggle(
            labels = toggleLabels(),
            tags = if (tagged) listOf(StartTags.TOGGLE_SELF_HOSTED, StartTags.TOGGLE_CLOUD) else listOf("", ""),
            badges = listOf(null, stringResource(if (waitlist) R.string.start_toggle_beta_waitlist else R.string.start_toggle_beta)),
            selected = way.ordinal,
            onSelect = {
                com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.WelcomeToggle)
                onWay(StartWay.entries[it])
            },
            modifier = Modifier.tag(StartTags.TOGGLE),
        )
        Spacer(Modifier.height(ConnectToggleSpec.gap))
        RoundButton(
            title = stringResource(if (way == StartWay.Cloud) R.string.common_continue else R.string.start_computer_action),
            onClick = onStart,
            loading = connecting,
            modifier = Modifier.tag(StartTags.CONNECT),
        )
        SecondaryWay(tint, onScan, enabled = !connecting, tagged = tagged)
    }
}

/** The second row, with the faint "or" over it: Scan QR code, a secondary pill of the first button's size ([SecondaryPill]). Every first screen's. */
@Composable
internal fun SecondaryWay(tint: Color, onClick: () -> Unit, enabled: Boolean = true, tagged: Boolean = true, loading: Boolean = false) {
    // Quiet, so either way in reads as fine.
    Or(tint, if (tagged) Modifier.testTag(StartTags.OR) else Modifier)
    SecondaryPill(
        stringResource(R.string.onboarding_scan_button), tint, onClick, enabled = enabled, loading = loading,
        modifier = if (tagged) Modifier.testTag(StartTags.SCAN) else Modifier,
    )
}

/** The second row as a way out few want ([TextAction]), in [SecondaryWay]'s frame: the "or" keeps its room, unseen. */
@Composable
internal fun QuietWay(title: String, tint: Color, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) {
    Or(tint, Modifier.alpha(0f).clearAndSetSemantics {})
    TextAction(title, tint, onClick, modifier, enabled)
}

@Composable
private fun Or(tint: Color, modifier: Modifier) = Text(
    text = stringResource(R.string.start_or),
    style = StartSpec.or,
    color = tint.copy(alpha = StartSpec.OR_ALPHA),
    textAlign = TextAlign.Center,
    modifier = modifier.fillMaxWidth().padding(vertical = StartSpec.orGap),
)

/** A second way on: Happy Cloud's steps' secondary, the see-through surface ([CloudSpec.SURFACE_ALPHA]) under the ink. */
@Composable
internal fun SecondaryPill(title: String, tint: Color, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, loading: Boolean = false) {
    RoundButton(
        title = title,
        onClick = onClick,
        enabled = enabled,
        loading = loading,
        display = RoundButtonDisplay.Inverted,
        contentColor = tint,
        modifier = Modifier
            .fillMaxWidth()
            .then(modifier)
            .clip(RoundedCornerShape(percent = 50))
            .background(HappyTheme.colors.surface.copy(alpha = CloudSpec.SURFACE_ALPHA)),
    )
}

/** Words alone, no outline and no fill, as tall as the pills. */
@Composable
private fun TextAction(title: String, tint: Color, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) {
    RoundButton(
        title = title,
        onClick = onClick,
        enabled = enabled,
        display = RoundButtonDisplay.Inverted,
        contentColor = tint.copy(alpha = StartSpec.SECONDARY_ALPHA),
        modifier = modifier,
    )
}

/** A 48 round touch target with a 24 glyph in the palette's text colour, straight on the gradient. */
@Composable
internal fun StartControl(icon: Ionicon, description: String, tint: Color, onClick: () -> Unit, modifier: Modifier = Modifier) {
    Box(
        modifier = modifier
            .size(StartSpec.control)
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = ripple(bounded = false, radius = StartSpec.control / 2, color = tint),
                role = Role.Button,
                onClick = onClick,
            ),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon = icon, size = StartSpec.controlIcon, color = tint, contentDescription = description)
    }
}

/** [IntroScreen] offers setup, [StartScreen] and [InstallDesktopScreen] offer recovery. All have help. */
@Composable
internal fun StartMore(
    tint: Color,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    customServerLabel: String? = null,
    onEnterLink: (() -> Unit)? = null,
    onRestore: (() -> Unit)? = null,
    onServer: (() -> Unit)? = null,
    onSetUpServer: (() -> Unit)? = null,
) {
    Box {
        var open by remember { mutableStateOf(false) }
        StartControl(Ionicon.EllipsisVertical, stringResource(R.string.start_more), tint, { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.More); open = true }, modifier)
        StartMenu(
            open = open,
            enabled = enabled,
            customServerLabel = customServerLabel,
            onDismiss = { open = false },
            onEnterLink = onEnterLink,
            onRestore = onRestore,
            onServer = onServer,
            onSetUpServer = onSetUpServer,
        )
    }
}

/**
 * The ⋮ drop-down ([StartMore]): the ways in besides scanning where the
 * screen has them ([StartScreen], [InstallDesktopScreen], as the
 * scanner's ⋮), then Get help ([GetHelpAlert]). Happy Cloud isn't here:
 * its way in is the setup screen's toggle.
 */
@Composable
internal fun StartMenu(
    open: Boolean,
    enabled: Boolean,
    customServerLabel: String?,
    onDismiss: () -> Unit,
    onEnterLink: (() -> Unit)?,
    onRestore: (() -> Unit)?,
    onServer: (() -> Unit)?,
    onSetUpServer: (() -> Unit)?,
) {
    var help by remember { mutableStateOf(false) }
    HappyDropdownMenu(
        expanded = open,
        onDismissRequest = onDismiss,
        modifier = Modifier.widthIn(min = StartSpec.menuMinWidth).testTag(StartTags.MENU),
    ) {
        @Composable
        fun item(label: String, icon: Ionicon, tag: String, detail: String? = null, itemEnabled: Boolean = enabled, onClick: () -> Unit) {
            HappyMenuItem(
                label = label,
                supporting = detail,
                leading = { Icon(icon, StartSpec.menuIcon, LocalContentColor.current) },
                enabled = itemEnabled,
                onClick = {
                    onDismiss()
                    onClick()
                },
                modifier = Modifier.testTag(tag),
                // The menu's max width cuts longer languages' labels (ru's Restore) on one line.
                labelMaxLines = 2,
            )
        }
        if (onSetUpServer != null) {
            item(stringResource(R.string.onboarding_set_up_server), Ionicon.ServerOutline, StartTags.SET_UP_SERVER, onClick = onSetUpServer)
            HappyMenuDivider()
        }
        if (onEnterLink != null) {
            item(stringResource(R.string.start_enter_link), Ionicon.LinkOutline, StartTags.ENTER_LINK, onClick = onEnterLink)
            HappyMenuDivider()
        }
        if (onRestore != null) item(stringResource(R.string.account_kind_restore_cli_account), Ionicon.KeyOutline, StartTags.RESTORE, onClick = onRestore)
        if (onServer != null) {
            item(
                stringResource(R.string.account_kind_cli_server),
                Ionicon.ServerOutline,
                StartTags.SERVER,
                detail = customServerLabel,
                onClick = onServer,
            )
        }
        if (onRestore != null || onServer != null) HappyMenuDivider()
        item(stringResource(R.string.onboarding_get_help), Ionicon.HelpCircleOutline, StartTags.GET_HELP, itemEnabled = true) { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.Help); help = true }
    }
    if (help) GetHelpAlert(onDismiss = { help = false })
}
