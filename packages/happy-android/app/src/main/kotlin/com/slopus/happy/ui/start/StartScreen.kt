package com.slopus.happy.ui.start

import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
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
import androidx.compose.ui.layout.IntrinsicMeasurable
import androidx.compose.ui.layout.IntrinsicMeasureScope
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.Measurable
import androidx.compose.ui.layout.MeasurePolicy
import androidx.compose.ui.layout.MeasureResult
import androidx.compose.ui.layout.MeasureScope
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.Constraints
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.background
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.ui.components.HappyDropdownMenu
import com.slopus.happy.ui.components.HappyMenuDivider
import com.slopus.happy.ui.components.HappyMenuItem
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.RoundButton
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
    /** Happy Cloud's two quiet lines under Start ([CloudNotes]), their room kept on Self Hosted. */
    const val CLOUD_NOTES = "start.cloudNotes"
    /** The faint "or" between Start and Scan QR code. */
    const val OR = "start.or"
    const val SCAN = "start.scan"
    /** The ⋮ drop-down ([StartMenu]) and its rows; all but Get help only in the self-hosted flow's. */
    const val MENU = "start.menu"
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
    /** Between two buttons of the group stacked with no "or" (Happy Cloud's sign-in's four). */
    val buttonGap = 12.dp
    val or = happyTextStyle(fontSize = 15, lineHeight = 20)
    /** Happy Cloud's quiet lines (desktop's): under Start, and under the Cloud welcome's Join waitlist; 13, the ink at 72%, 8 under their button. */
    val cloudNote = happyTextStyle(fontSize = 13, lineHeight = 18)
    const val CLOUD_NOTE_ALPHA = 0.72f
    val cloudNoteGap = 8.dp
    val controlsPadding = 4.dp
    val control = 48.dp
    val controlIcon = 24.dp
    val menuMinWidth = 220.dp
    val menuIcon = 22.dp
}

/**
 * The first screen, shown while there is no Happy account and no agent
 * connection; also Connect's (the account menu's and Settings',
 * [com.slopus.happy.ui.connection.ConnectRoute]) with ✕ at the top left
 * ([onClose]): one screen asks where agents run, however the person comes
 * to it, as iOS's StartViewController. No header (Steve's exception,
 * AGENTS.md): the Grain Gradient fills the window behind the system bars;
 * everything else keeps out of the bars and the cutout. It ignores the
 * keyboard. Its ⋮ is the self-hosted flow's ([StartMore], as
 * [InstallDesktopScreen]'s and the scanner's): the other ways in, then Get
 * help.
 *
 *   ✕ (top left)   Connect's close, a 48 target 4 in; none on first launch
 *   ⋮ (top right)  [StartMore], a 48 target 4 in
 *   slides         [StartGallery], centred between the ⋮'s row (no logotype,
 *                  Steve) and the toggle:
 *                  what Happy is ([StartSlides]), whichever way is chosen
 *   toggle         [ConnectToggle], Self Hosted (chosen first) or Happy
 *                  Cloud with its Waitlist pill, as wide as Start, 16 over it
 *   Start          centred across, as wide as its label (at least 280):
 *                  Join the Happy Cloud waitlist or Pair my computer,
 *                  [onStart] with the way chosen
 *   lines          on Happy Cloud, its two quiet lines ([CloudNotes]), 8
 *                  under Start; their room kept on Self Hosted, so the
 *                  toggle moves nothing
 *   or             a faint "or", 12 under the lines and 12 over Scan QR code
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
) {
    val dark = HappyTheme.colors.dark
    val tint = if (dark) StartSpec.darkText else StartSpec.lightText
    var way by rememberSaveable { mutableStateOf(initialWay) }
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
            val viewport = maxHeight
            val art = StartGallerySpec.artFor(maxWidth, maxHeight)
            val compact = maxHeight < StartGallerySpec.compactHeight
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .heightIn(min = viewport),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                // The ⋮'s row, kept clear (no logotype, Steve).
                Spacer(Modifier.height(StartSpec.controlsPadding + StartSpec.control))
                Spacer(Modifier.height(StartGallerySpec.margin))
                Spacer(Modifier.weight(1f))
                StartGallery(
                    textColor = tint,
                    secondaryColor = tint.copy(alpha = StartSpec.SECONDARY_ALPHA),
                    dotColor = if (dark) StartSpec.darkDot else StartSpec.lightDot,
                    art = art,
                    compact = compact,
                    slides = StartSlides,
                )
                Spacer(Modifier.weight(1f))
                Spacer(Modifier.height(StartGallerySpec.margin))
                StartActions(way, { way = it }, connecting, { onStart(way) }, onScan, tint)
            }
            Row(modifier = Modifier.fillMaxWidth().padding(StartSpec.controlsPadding)) {
                if (onClose != null) {
                    StartControl(Ionicon.Close, stringResource(R.string.start_close), tint, onClose, Modifier.testTag(StartTags.CLOSE))
                }
                Spacer(Modifier.weight(1f))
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
        }
    }
}

/**
 * The first screen's group of buttons, at the bottom: the toggle, 16, Start,
 * Happy Cloud's lines' room ([CloudNotes]), then the "or" and Scan QR code
 * ([OrScan]), 24 above the bottom inset;
 * as wide as Start's label, at least 280. Happy Cloud's sign-in measures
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
) {
    fun Modifier.tag(tag: String) = if (tagged) testTag(tag) else this
    Column(Modifier.widthIn(min = StartSpec.connectMinWidth).width(IntrinsicSize.Max).padding(bottom = StartSpec.cloudBottomPadding)) {
        // As wide as Start's longer label whichever way is chosen, so choosing moves nothing.
        StartWidth()
        ConnectToggle(
            labels = listOf(stringResource(R.string.start_toggle_self_hosted), stringResource(R.string.cloud_title)),
            tags = if (tagged) listOf(StartTags.TOGGLE_SELF_HOSTED, StartTags.TOGGLE_CLOUD) else listOf("", ""),
            badges = listOf(null, stringResource(R.string.start_toggle_waitlist)),
            selected = way.ordinal,
            onSelect = { onWay(StartWay.entries[it]) },
            modifier = Modifier.tag(StartTags.TOGGLE),
        )
        Spacer(Modifier.height(ConnectToggleSpec.gap))
        RoundButton(
            title = stringResource(if (way == StartWay.Cloud) R.string.start_cloud_action else R.string.start_computer_action),
            onClick = onStart,
            loading = connecting,
            modifier = Modifier.tag(StartTags.CONNECT),
        )
        CloudNotes(tint, shown = way == StartWay.Cloud, tagged = tagged)
        OrScan(tint, onScan, enabled = !connecting, tagged = tagged)
    }
}

/**
 * Under Start on Happy Cloud, its two quiet lines (desktop's): what the
 * cloud adds, a sentence each, 13 in the ink at 72%, centred, 8 under
 * Start. Their room is kept when not [shown] (Self Hosted, and the next
 * screen, [InstallDesktopScreen]), unseen and unheard, so choosing a way
 * moves nothing. They wrap at the group's width and ask for none of their
 * own, so a long line never widens the buttons.
 */
@Composable
internal fun CloudNotes(tint: Color, shown: Boolean, modifier: Modifier = Modifier, tagged: Boolean = true) {
    NoIntrinsicWidth(
        modifier
            .then(if (tagged) Modifier.testTag(StartTags.CLOUD_NOTES) else Modifier)
            .fillMaxWidth()
            .padding(top = StartSpec.cloudNoteGap)
            .then(if (shown) Modifier else Modifier.alpha(0f).clearAndSetSemantics {}),
    ) {
        Column(Modifier.fillMaxWidth()) {
            for (line in listOf(R.string.start_cloud_note_agents, R.string.start_cloud_note_team)) {
                Text(
                    text = stringResource(line),
                    style = StartSpec.cloudNote,
                    color = tint.copy(alpha = StartSpec.CLOUD_NOTE_ALPHA),
                    textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        }
    }
}

/** Start's two labels, Happy Cloud's and Self Hosted's: a group as wide as Start is as wide as the longer. */
@Composable
internal fun startTitles(): List<String> = listOf(stringResource(R.string.start_cloud_action), stringResource(R.string.start_computer_action))

/**
 * Takes no room and draws nothing, but asks for the width of Start with
 * its longer label ([startTitles]): in a group as wide as its widest
 * button ([IntrinsicSize.Max]), the buttons are that wide whichever way is
 * chosen. [InstallDesktopScreen]'s Scan takes it too, to be where Start is.
 */
@Composable
internal fun StartWidth() {
    Layout(
        content = { startTitles().forEach { RoundButton(title = it, onClick = {}, enabled = false) } },
        modifier = Modifier.clearAndSetSemantics {},
        measurePolicy = WidthOnlyPolicy,
    )
}

private object WidthOnlyPolicy : MeasurePolicy {
    // Never measured, so never placed or drawn: only their width is asked for.
    override fun MeasureScope.measure(measurables: List<Measurable>, constraints: Constraints): MeasureResult =
        layout(constraints.minWidth, 0) {}

    override fun IntrinsicMeasureScope.minIntrinsicWidth(measurables: List<IntrinsicMeasurable>, height: Int): Int =
        measurables.maxOfOrNull { it.minIntrinsicWidth(height) } ?: 0

    override fun IntrinsicMeasureScope.maxIntrinsicWidth(measurables: List<IntrinsicMeasurable>, height: Int): Int =
        measurables.maxOfOrNull { it.maxIntrinsicWidth(height) } ?: 0

    override fun IntrinsicMeasureScope.minIntrinsicHeight(measurables: List<IntrinsicMeasurable>, width: Int): Int = 0

    override fun IntrinsicMeasureScope.maxIntrinsicHeight(measurables: List<IntrinsicMeasurable>, width: Int): Int = 0
}

/**
 * Lays [content] out at the width it is given but asks for none
 * (intrinsically 0 wide), so a group as wide as its widest button
 * ([IntrinsicSize.Max]) isn't widened by a line of text.
 */
@Composable
internal fun NoIntrinsicWidth(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Layout(content = content, modifier = modifier, measurePolicy = NoIntrinsicWidthPolicy)
}

private object NoIntrinsicWidthPolicy : MeasurePolicy {
    override fun MeasureScope.measure(measurables: List<Measurable>, constraints: Constraints): MeasureResult {
        val placeables = measurables.map { it.measure(constraints) }
        val width = placeables.maxOfOrNull { it.width } ?: constraints.minWidth
        val height = placeables.maxOfOrNull { it.height } ?: constraints.minHeight
        return layout(width, height) { placeables.forEach { it.place(0, 0) } }
    }

    override fun IntrinsicMeasureScope.minIntrinsicWidth(measurables: List<IntrinsicMeasurable>, height: Int): Int = 0

    override fun IntrinsicMeasureScope.maxIntrinsicWidth(measurables: List<IntrinsicMeasurable>, height: Int): Int = 0

    override fun IntrinsicMeasureScope.minIntrinsicHeight(measurables: List<IntrinsicMeasurable>, width: Int): Int =
        measurables.maxOfOrNull { it.minIntrinsicHeight(width) } ?: 0

    override fun IntrinsicMeasureScope.maxIntrinsicHeight(measurables: List<IntrinsicMeasurable>, width: Int): Int =
        measurables.maxOfOrNull { it.maxIntrinsicHeight(width) } ?: 0
}

/**
 * Under Start, the faint "or" and Scan QR code, a secondary pill of Start's
 * size (Happy Cloud's steps' secondary, [CloudSpec.SURFACE_ALPHA]): the
 * first screen's. [InstallDesktopScreen] keeps its room, unseen, so its
 * Scan falls where Start is.
 */
@Composable
internal fun OrScan(tint: Color, onScan: () -> Unit, enabled: Boolean, modifier: Modifier = Modifier, tagged: Boolean = true) {
    Column(modifier) {
        // Quiet, so either way in reads as fine.
        Text(
            text = stringResource(R.string.start_or),
            style = StartSpec.or,
            color = tint.copy(alpha = StartSpec.OR_ALPHA),
            textAlign = TextAlign.Center,
            modifier = Modifier.then(if (tagged) Modifier.testTag(StartTags.OR) else Modifier).fillMaxWidth().padding(vertical = StartSpec.orGap),
        )
        RoundButton(
            title = stringResource(R.string.onboarding_scan_button),
            onClick = onScan,
            enabled = enabled,
            display = RoundButtonDisplay.Inverted,
            contentColor = tint,
            modifier = Modifier
                .fillMaxWidth()
                .then(if (tagged) Modifier.testTag(StartTags.SCAN) else Modifier)
                .clip(RoundedCornerShape(percent = 50))
                .background(HappyTheme.colors.surface.copy(alpha = CloudSpec.SURFACE_ALPHA)),
        )
    }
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

/**
 * A ⋮ in the palette's [tint] ([StartControl]) opening [StartMenu]: with
 * [onEnterLink], [onRestore] and [onServer], the first screen's and the
 * self-hosted flow's ([InstallDesktopScreen]), the other ways in then Get
 * help; without, Happy Cloud's sign-in's, Get help alone.
 */
@Composable
internal fun StartMore(
    tint: Color,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    customServerLabel: String? = null,
    onEnterLink: (() -> Unit)? = null,
    onRestore: (() -> Unit)? = null,
    onServer: (() -> Unit)? = null,
) {
    Box {
        var open by remember { mutableStateOf(false) }
        StartControl(Ionicon.EllipsisVertical, stringResource(R.string.start_more), tint, { open = true }, modifier)
        StartMenu(
            open = open,
            enabled = enabled,
            customServerLabel = customServerLabel,
            onDismiss = { open = false },
            onEnterLink = onEnterLink,
            onRestore = onRestore,
            onServer = onServer,
        )
    }
}

/**
 * The ⋮ drop-down ([StartMore]): the ways in besides scanning where the
 * screen has them (the first screen, [InstallDesktopScreen], as the
 * scanner's ⋮), then Get help ([GetHelpAlert]). Happy Cloud isn't here:
 * its way in is the first screen's toggle.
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
            )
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
        item(stringResource(R.string.onboarding_get_help), Ionicon.HelpCircleOutline, StartTags.GET_HELP, itemEnabled = true) { help = true }
    }
    if (help) GetHelpAlert(onDismiss = { help = false })
}
