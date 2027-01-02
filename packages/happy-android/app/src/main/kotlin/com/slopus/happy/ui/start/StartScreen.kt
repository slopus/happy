package com.slopus.happy.ui.start

import android.content.res.Configuration
import androidx.annotation.StringRes
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.IntrinsicSize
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
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import com.slopus.happy.ui.components.isPhone
import com.slopus.happy.ui.connection.BarControl
import com.slopus.happy.ui.connection.CloudAction
import com.slopus.happy.ui.connection.CloudBar
import com.slopus.happy.ui.connection.CloudSpec
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.background
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.analytics.WelcomeVariant
import com.slopus.happy.ui.components.HappyDropdownMenu
import com.slopus.happy.ui.components.HappyMenuDivider
import com.slopus.happy.ui.components.HappyMenuItem
import com.slopus.happy.ui.components.HappyMenuSection
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.RoundButton
import com.slopus.happy.ui.components.RoundButtonDisplay
import com.slopus.happy.ui.components.RoundButtonSize
import com.slopus.happy.ui.onboarding.GetHelpAlert
import com.slopus.happy.ui.theme.HappyTheme

object StartTags {
    const val BACKGROUND = "start.background"
    const val CONTENT = "start.content"
    /** The ⋮ at the top right ([StartMore]). */
    const val MORE = "start.more"
    /** Add's ✕, at the top left. */
    const val CLOSE = "start.close"
    /** The slides' filled button ([IntroScreen]). */
    const val CONTINUE = "start.continue"
    /** The ⋮ drop-down ([StartMenu]) and its rows. */
    const val MENU = "start.menu"
    const val SCAN = "start.scan"
    const val ENTER_LINK = "start.enterLink"
    const val RESTORE = "start.restore"
    const val ADD_ACCOUNT = "start.addAccount"
    const val GET_HELP = "start.getHelp"
    fun signOut(account: Int) = "start.signOut.$account"
    fun account(index: Int) = "start.account.$index"
    fun test(variant: WelcomeVariant) = "start.test.${variant.wire}"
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
    /** The least kept beside the group of buttons, where larger or longer words widen it. */
    val groupMargin = 16.dp
    /** Between two buttons of the group. */
    val buttonGap = CloudSpec.pillGap
    val control = 48.dp
    val controlIcon = 24.dp
    val menuMinWidth = 220.dp
    val menuIcon = 22.dp
}

/**
 * The first screen (`computer-first`; the other is
 * [com.slopus.happy.ui.connection.LoginScreen]): what Happy is
 * ([StartSlides]) over Continue, which goes to Open Happy on your computer
 * ([InstallDesktopScreen]).
 *
 *   ⋮ (top right)  in every step's bar ([StartBar])
 *   slides         [StartGallery], where every onboarding screen has its
 *                  art and title ([HeroLead])
 *   Continue       where that screen's first button is, the room of its
 *                  second kept under it, so nothing jumps between the two
 *
 * If it outgrows the window (large text, a phone on its side) it scrolls.
 */
@Composable
internal fun IntroScreen(scanning: Boolean, onContinue: () -> Unit, menu: StartMenuItems, onClose: (() -> Unit)? = null) {
    StartFrame(
        controls = { tint -> StartBar(tint, menu, enabled = !scanning, onClose = onClose) },
        actions = { _, _ ->
            StartGroup(Modifier.padding(bottom = CloudSpec.bottomLine)) {
                RoundButton(
                    title = stringResource(R.string.common_continue),
                    onClick = onContinue,
                    loading = scanning,
                    modifier = Modifier.testTag(StartTags.CONTINUE),
                )
                Spacer(Modifier.height(StartSpec.buttonGap + RoundButtonSize.Large.height))
            }
        },
    )
}

/**
 * The bar of the first screens, Open Happy on your computer and Your servers: every step's ([CloudBar]), under the
 * window's own bars: Back or Close, where there is one, and the ⋮ with [menu].
 */
@Composable
internal fun StartBar(tint: Color, menu: StartMenuItems, enabled: Boolean, onBack: (() -> Unit)? = null, onClose: (() -> Unit)? = null, moreTag: String = StartTags.MORE) {
    Box(Modifier.windowInsetsPadding(WindowInsets.systemBars.union(WindowInsets.displayCutout).only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal))) {
        CloudBar(
            ink = tint,
            onBack = onBack?.let { back -> { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.Back); back() } },
            leadingClose = if (onBack == null && onClose != null) CloudAction(stringResource(R.string.start_close), onClose, tag = StartTags.CLOSE) else null,
        ) {
            Box {
                var open by remember { mutableStateOf(false) }
                BarControl(Ionicon.EllipsisVertical, stringResource(R.string.start_more), tint, { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.More); open = true }, Modifier.testTag(moreTag))
                StartMenu(open, menu, enabled, onDismiss = { open = false })
            }
        }
    }
}

/**
 * The gradient, the [controls] over the top row and the [actions] at the
 * bottom, the gallery where every onboarding screen has its art
 * ([HeroColumn]). The actions are told the window's [HeroFrame].
 */
@Composable
internal fun StartFrame(
    modifier: Modifier = Modifier,
    /** Every press on the art, with its time. */
    onArtPress: ((Long) -> Unit)? = null,
    controls: @Composable (Color) -> Unit,
    actions: @Composable (tint: Color, frame: HeroFrame) -> Unit,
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
            val frame = HeroFrame.of(maxWidth, maxHeight)
            HeroColumn(
                frame,
                constraints.maxHeight,
                hero = {
                    StartGallery(
                        textColor = tint,
                        secondaryColor = tint.copy(alpha = StartSpec.SECONDARY_ALPHA),
                        dotColor = if (dark) StartSpec.darkDot else StartSpec.lightDot,
                        frame = frame,
                        onArtPress = onArtPress,
                    )
                },
                actions = { Box { actions(tint, frame) } },
            )
            controls(tint)
        }
    }
}

/**
 * The column of buttons at the bottom of the slides, Open Happy on your
 * computer, Your servers and every hero step ([HeroStep]). One width on all
 * of them, at least 280, and as wide as the longest of all their words needs
 * in this language, whichever of them a screen shows. So no button shifts
 * between two screens.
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
            for (title in GroupTitles + createFromHere(LocalConfiguration.current)) RoundButton(stringResource(title), onClick = {})
        }
        content()
    }
}

/** Every title a [StartGroup]'s first two buttons take. */
private val GroupTitles = listOf(
    R.string.common_continue, R.string.onboarding_scan_button, R.string.cloud_sign_in, R.string.cloud_continue_on_mobile,
    R.string.cloud_create_from_computer,
)

/** Your servers' second button's title ([GroupTitles]' last). The app has no word for a tablet, where it says this device. */
@StringRes
internal fun createFromHere(configuration: Configuration): Int =
    if (isPhone(configuration)) R.string.cloud_create_from_phone else R.string.cloud_create_from_device

/**
 * A screen's second button, [StartSpec.buttonGap] under its first: a
 * [SecondaryPill]. With [accounts] it asks which first, in a menu on the
 * button.
 */
@Composable
internal fun SecondaryWay(way: StartWay, tint: Color, enabled: Boolean, modifier: Modifier = Modifier) {
    var asking by remember { mutableStateOf(false) }
    Spacer(Modifier.height(StartSpec.buttonGap))
    Box(Modifier.fillMaxWidth()) {
        SecondaryPill(way.title, { if (way.accounts.isEmpty()) way.onClick() else asking = true }, modifier, enabled = enabled && !way.loading, loading = way.loading)
        HappyDropdownMenu(expanded = asking, onDismissRequest = { asking = false }, modifier = Modifier.widthIn(min = StartSpec.menuMinWidth)) {
            way.accounts.forEachIndexed { index, (name, choose) ->
                HappyMenuItem(label = name, onClick = { asking = false; choose() }, modifier = Modifier.testTag(StartTags.account(index)), labelMaxLines = 2)
            }
        }
    }
}

/** What a [SecondaryWay] says and does; [accounts], the names to choose from, with several. */
internal class StartWay(val title: String, val onClick: () -> Unit, val loading: Boolean = false, val accounts: List<Pair<String, () -> Unit>> = emptyList())

/** A second way on: every step's second pill. */
@Composable
internal fun SecondaryPill(title: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, loading: Boolean = false) {
    RoundButton(
        title = title,
        onClick = onClick,
        enabled = enabled,
        loading = loading,
        display = RoundButtonDisplay.Ghost,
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

/** What a screen's ⋮ holds over Get help: the ways in it has no button for, and its accounts. */
internal class StartMenuItems(
    val onScan: (() -> Unit)? = null,
    val onEnterLink: (() -> Unit)? = null,
    val onRestore: (() -> Unit)? = null,
    val onAddAccount: (() -> Unit)? = null,
    /** Each account by name, with its Sign out: where no card on the screen has it. */
    val accounts: List<Pair<String, () -> Unit>> = emptyList(),
    val test: FirstScreenTest? = null,
)

/** Debug and preview builds only ([testsFirstScreen]): either of the experiment's first screens, kept as this phone's and shown at once. */
internal class FirstScreenTest(val kept: WelcomeVariant, val choose: (WelcomeVariant) -> Unit) {
    companion object {
        /** Never translated: nobody but the team sees them. */
        const val TITLE = "First screen (test)"
        val names = listOf(WelcomeVariant.ComputerFirst to "A: computer first", WelcomeVariant.LoginFirst to "B: login first")
    }
}

/** The ⋮ and its drop-down. */
@Composable
internal fun StartMore(tint: Color, items: StartMenuItems, modifier: Modifier = Modifier, enabled: Boolean = true) {
    Box {
        var open by remember { mutableStateOf(false) }
        StartControl(Ionicon.EllipsisVertical, stringResource(R.string.start_more), tint, { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.More); open = true }, modifier)
        StartMenu(open, items, enabled, onDismiss = { open = false })
    }
}

/** The ⋮ drop-down ([StartMore]): [items], then Send feedback and Get help ([GetHelpAlert]). */
@Composable
internal fun StartMenu(open: Boolean, items: StartMenuItems, enabled: Boolean, onDismiss: () -> Unit) {
    var help by remember { mutableStateOf(false) }
    HappyDropdownMenu(
        expanded = open,
        onDismissRequest = onDismiss,
        modifier = Modifier.widthIn(min = StartSpec.menuMinWidth).testTag(StartTags.MENU),
    ) {
        @Composable
        fun item(label: String, icon: Ionicon?, tag: String, itemEnabled: Boolean = enabled, selected: Boolean = false, onClick: () -> Unit) {
            HappyMenuItem(
                label = label,
                leading = icon?.let { { Icon(it, StartSpec.menuIcon, LocalContentColor.current) } },
                enabled = itemEnabled,
                selected = selected,
                onClick = {
                    onDismiss()
                    onClick()
                },
                modifier = Modifier.testTag(tag),
                // The menu's max width cuts longer languages' labels (ru's Restore) on one line.
                labelMaxLines = 2,
            )
        }
        items.onScan?.let { item(stringResource(R.string.onboarding_scan_button), Ionicon.QrCodeOutline, StartTags.SCAN, onClick = it) }
        items.onEnterLink?.let { item(stringResource(R.string.start_enter_link), Ionicon.LinkOutline, StartTags.ENTER_LINK, onClick = it) }
        items.onRestore?.let { item(stringResource(R.string.account_kind_restore_cli_account), Ionicon.KeyOutline, StartTags.RESTORE, onClick = it) }
        if (items.onScan != null || items.onEnterLink != null || items.onRestore != null) HappyMenuDivider()
        items.onAddAccount?.let {
            item(stringResource(R.string.cloud_add_account), Ionicon.PersonAddOutline, StartTags.ADD_ACCOUNT, onClick = it)
            HappyMenuDivider()
        }
        items.accounts.forEachIndexed { index, (name, signOut) ->
            HappyMenuSection(name)
            item(stringResource(R.string.cloud_account_sign_out), Ionicon.LogOutOutline, StartTags.signOut(index), onClick = signOut)
            HappyMenuDivider()
        }
        com.slopus.happy.ui.feedback.LocalFeedback.current?.let { feedback ->
            HappyMenuItem(
                label = stringResource(R.string.feedback_title),
                leading = { Icon(com.slopus.happy.ui.components.Octicon.Megaphone, StartSpec.menuIcon, LocalContentColor.current) },
                // As Get help: whatever the screen is busy with.
                onClick = {
                    onDismiss()
                    feedback.open()
                },
                modifier = Modifier.testTag(com.slopus.happy.ui.feedback.FeedbackTags.MENU),
                labelMaxLines = 2,
            )
        }
        item(stringResource(R.string.onboarding_get_help), Ionicon.HelpCircleOutline, StartTags.GET_HELP, itemEnabled = true) { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.Help); help = true }
        items.test?.let { test ->
            HappyMenuDivider()
            HappyMenuSection(FirstScreenTest.TITLE)
            for ((variant, name) in FirstScreenTest.names) item(name, null, StartTags.test(variant), selected = test.kept == variant) { test.choose(variant) }
        }
    }
    if (help) GetHelpAlert(onDismiss = { help = false })
}
