package com.slopus.happy.ui.feedback

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import androidx.navigation.compose.currentBackStackEntryAsState
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.connection.AgentConnection
import com.slopus.happy.feedback.FeedbackContext
import com.slopus.happy.feedback.FeedbackFailure
import com.slopus.happy.feedback.FeedbackPhase
import com.slopus.happy.feedback.FeedbackPlaceKind
import com.slopus.happy.feedback.FeedbackState
import com.slopus.happy.feedback.FeedbackStore
import com.slopus.happy.ui.browser.LocalLinkOpener
import com.slopus.happy.ui.call.SheetStatusIcons
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.Octicon
import com.slopus.happy.ui.components.RoundButton
import com.slopus.happy.ui.components.RoundButtonDisplay
import com.slopus.happy.ui.components.RoundButtonSize
import com.slopus.happy.ui.components.SceneAnimation
import com.slopus.happy.ui.components.StateArt
import com.slopus.happy.ui.components.TrackOverlay
import com.slopus.happy.ui.components.WarmScenes
import com.slopus.happy.ui.layout.ContentTokens
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.settings.openExternalUrl
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

object FeedbackTags {
    const val SHEET = "feedback"
    const val FIELD = "feedback.field"
    const val SENT_ALONG = "feedback.sentAlong"
    const val PROBLEM = "feedback.problem"
    const val SEND = "feedback.send"
    const val THANKS = "feedback.thanks"
    const val ANOTHER = "feedback.another"
    const val DISCORD = "feedback.discord"
    const val X = "feedback.x"
    /** The megaphone in a chat's header. */
    const val HEADER = "feedback.header"
    /** "Send feedback" in a list: a chat's details, Settings. */
    const val ROW = "feedback.row"
    /** "Send feedback" in a signed-out screen's ⋮. */
    const val MENU = "feedback.menu"
}

/** Desktop's card (C-341) at a phone's sizes. */
object FeedbackSpec {
    val inset = 24.dp
    val gap = 12.dp
    val radius = 12.dp
    val fieldPadding = 12.dp
    /** About five lines, and ten before the field scrolls by itself. */
    val fieldMin = 132.dp
    val fieldMax = 240.dp
    val sendMin = 88.dp
    /** Two lines of what went wrong fit beside Send without the row growing. */
    val actionsMin = 48.dp
    val link = 48.dp
    val art = 96.dp
    /** From this text size on, what went wrong has a line of its own above Send. */
    const val STACKED_FONT_SCALE = 1.5f
    val title = happyTextStyle(fontSize = 17, lineHeight = 22, weight = FontWeight.SemiBold)
    val text = happyTextStyle(fontSize = 16, lineHeight = 22)
    val line = happyTextStyle(fontSize = 13, lineHeight = 18)
    val linkName = happyTextStyle(fontSize = 15, lineHeight = 20, weight = FontWeight.SemiBold)

    const val DISCORD_URL = "https://discord.gg/fX9WBAhyfD"
    const val X_URL = "https://x.com/intent/post?text=%40happy__eng%20"
}

/** Opens the feedback sheet over whatever is on screen; null where there is none (most layout tests), and then no way to it is drawn. */
val LocalFeedback = staticCompositionLocalOf<FeedbackSheetState?> { null }

@Stable
class FeedbackSheetState(shown: Boolean = false) {
    var shown by mutableStateOf(shown)
        private set

    fun open() {
        shown = true
    }

    internal fun close() {
        shown = false
    }
}

/** This stack's [FeedbackSheetState], open again after a recreation. */
@Composable
fun rememberFeedbackSheet(): FeedbackSheetState = rememberSaveable(
    saver = androidx.compose.runtime.saveable.Saver(save = { it.shown }, restore = { FeedbackSheetState(it) }),
) { FeedbackSheetState() }

/** The sheet [state] opens over [nav]'s page, with [connection], the open agent connection, or none. */
@Composable
internal fun FeedbackHost(graph: AppGraph, state: FeedbackSheetState, nav: NavHostController, connection: AgentConnection?) {
    if (!state.shown) return
    val page by nav.currentBackStackEntryAsState()
    val context = remember(connection, page) { feedbackContext(connection, page) }
    // Its first use reads the kept draft, which the form opens on.
    val store by produceState<FeedbackStore?>(null, graph) { value = withContext(Dispatchers.IO) { graph.feedback } }
    store?.let { FeedbackSheet(it, context, onDismiss = state::close) }
}

/** The report to the Happy team in a sheet. Closing it keeps what is written, and a send on its way goes on; a thank-you seen is over. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun FeedbackSheet(store: FeedbackStore, context: FeedbackContext, onDismiss: () -> Unit) {
    val state by store.state.collectAsStateWithLifecycle()
    val dismiss = {
        store.restart()
        onDismiss()
    }
    TrackOverlay(true, dismiss)
    ModalBottomSheet(
        onDismissRequest = dismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        sheetMaxWidth = ContentTokens.sheetMaxWidth,
        containerColor = HappyTheme.colors.surface,
        modifier = Modifier.testTag(FeedbackTags.SHEET),
    ) {
        SheetStatusIcons()
        FeedbackForm(state, context, onEdit = store::edit, onSend = { store.send(context) }, onRestart = store::restart)
    }
}

private val WARM = listOf(StateArt.Reported.raw)

/**
 * [FeedbackSheet]'s content, apart from its sheet. Spec: "Send feedback"
 * (17/22 semibold) and a line on what to write; the field, focused, its
 * cursor at the draft's end, 132 tall and up to 240 before it scrolls; a line
 * naming everything sent along ([sentAlong]); what went wrong beside Send,
 * above it at a large text size; then, under a divider, Discord and X, 48
 * each. One size in every state, as desktop's card: the thank-you stands
 * over the form it replaces. It scrolls when the window is short.
 */
@Composable
internal fun FeedbackForm(state: FeedbackState, context: FeedbackContext, onEdit: (String) -> Unit, onSend: () -> Unit, onRestart: () -> Unit) {
    val colors = HappyTheme.colors
    val sent = state.phase == FeedbackPhase.Sent
    // Read while the person writes, so the crow is there in the thank-you's first frame.
    WarmScenes(WARM)
    Column(Modifier.fillMaxWidth().imePadding().verticalScroll(rememberScrollState()).navigationBarsPadding().padding(horizontal = FeedbackSpec.inset)) {
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
            Form(state, context, onEdit, onSend, if (sent) Modifier.alpha(0f).clearAndSetSemantics {} else Modifier)
            if (sent) Thanks(onRestart)
        }
        HorizontalDivider(Modifier.padding(top = 16.dp, bottom = 4.dp), color = colors.divider)
        LinkRow(Ionicon.LogoDiscord, "Discord", stringResource(R.string.feedback_discord_purpose), FeedbackSpec.DISCORD_URL, FeedbackTags.DISCORD)
        LinkRow(Ionicon.LogoX, "@happy__eng", stringResource(R.string.feedback_x_purpose), FeedbackSpec.X_URL, FeedbackTags.X)
        Spacer(Modifier.height(12.dp))
    }
}

@Composable
private fun Form(state: FeedbackState, context: FeedbackContext, onEdit: (String) -> Unit, onSend: () -> Unit, modifier: Modifier) {
    val colors = HappyTheme.colors
    val writing = state.phase == FeedbackPhase.Writing
    val sent = state.phase == FeedbackPhase.Sent
    // The field's own: a typed letter never waits for the store to say it back.
    var typed by remember { mutableStateOf(TextFieldValue(state.text, TextRange(state.text.length))) }
    val focus = remember { FocusRequester() }
    val focuses = LocalFocusManager.current
    LaunchedEffect(sent) {
        if (sent) {
            typed = TextFieldValue()
            focuses.clearFocus()
        } else focus.requestFocus()
    }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(FeedbackSpec.gap)) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(stringResource(R.string.feedback_title), style = FeedbackSpec.title, color = colors.text, modifier = Modifier.semantics { heading() })
            Text(stringResource(R.string.feedback_lead), style = FeedbackSpec.line, color = colors.textSecondary)
        }
        val title = stringResource(R.string.feedback_title)
        BasicTextField(
            value = typed,
            onValueChange = {
                typed = it
                onEdit(it.text)
            },
            readOnly = !writing,
            enabled = !sent,
            textStyle = FeedbackSpec.text.copy(color = colors.input.text),
            cursorBrush = SolidColor(colors.text),
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = FeedbackSpec.fieldMin, max = FeedbackSpec.fieldMax)
                .focusRequester(focus)
                // A keyboard's Ctrl or Cmd with Enter sends, as on desktop.
                .onPreviewKeyEvent { event ->
                    val sends = (event.key == Key.Enter || event.key == Key.NumPadEnter) && (event.isCtrlPressed || event.isMetaPressed)
                    if (sends && event.type == KeyEventType.KeyDown && state.sendable) onSend()
                    sends
                }
                .clip(RoundedCornerShape(FeedbackSpec.radius))
                .background(colors.surfaceHigh)
                .semantics { contentDescription = title }
                .testTag(FeedbackTags.FIELD),
            decorationBox = { inner ->
                Box(Modifier.padding(FeedbackSpec.fieldPadding)) {
                    if (typed.text.isEmpty()) Text(stringResource(R.string.feedback_placeholder), style = FeedbackSpec.text, color = colors.input.placeholder)
                    inner()
                }
            },
        )
        Text(
            sentAlong(state.appVersion, state.os, state.context ?: context),
            style = FeedbackSpec.line, color = colors.textSecondary, modifier = Modifier.testTag(FeedbackTags.SENT_ALONG),
        )
        val problem = if (state.tooLong) stringResource(R.string.feedback_too_long) else state.failure?.let { failureText(it) }
        val send: @Composable (Modifier) -> Unit = { at ->
            RoundButton(
                stringResource(R.string.feedback_send), onSend, at.testTag(FeedbackTags.SEND),
                size = RoundButtonSize.Normal, enabled = state.sendable || state.phase == FeedbackPhase.Sending, loading = state.phase == FeedbackPhase.Sending, wraps = true,
            )
        }
        if (LocalDensity.current.fontScale >= FeedbackSpec.STACKED_FONT_SCALE) {
            if (problem != null) Problem(problem)
            send(Modifier)
        } else Row(
            Modifier.fillMaxWidth().heightIn(min = FeedbackSpec.actionsMin),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(FeedbackSpec.gap),
        ) {
            Box(Modifier.weight(1f)) { if (problem != null) Problem(problem) }
            Box(Modifier.widthIn(min = FeedbackSpec.sendMin).width(IntrinsicSize.Max)) { send(Modifier) }
        }
    }
}

/** Said aloud as it comes. */
@Composable
private fun Problem(words: String) = Text(
    words, style = FeedbackSpec.line, color = HappyTheme.colors.boxError.text,
    modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag(FeedbackTags.PROBLEM),
)

@Composable
private fun Thanks(onRestart: () -> Unit) {
    val colors = HappyTheme.colors
    Column(
        Modifier.fillMaxWidth().testTag(FeedbackTags.THANKS),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        // Desktop's crow, as its card has it: it plays once and holds its last frame, only a picture, not a button.
        SceneAnimation(StateArt.Reported.raw, requested = 1, onReplay = null, size = FeedbackSpec.art)
        Column(
            Modifier.semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            Text(stringResource(R.string.feedback_thanks), style = FeedbackSpec.title, color = colors.text, textAlign = TextAlign.Center)
            Text(stringResource(R.string.feedback_thanks_detail), style = FeedbackSpec.line, color = colors.textSecondary, textAlign = TextAlign.Center)
        }
        Box(Modifier.width(IntrinsicSize.Max)) {
            RoundButton(
                stringResource(R.string.feedback_another), onRestart, Modifier.background(colors.surfaceHighest, RoundedCornerShape(percent = 50)).testTag(FeedbackTags.ANOTHER),
                size = RoundButtonSize.Normal, display = RoundButtonDisplay.Inverted, contentColor = colors.text,
            )
        }
    }
}

/** Everything that goes along with the text, named as it is sent. */
@Composable
internal fun sentAlong(appVersion: String?, os: String?, context: FeedbackContext): String {
    val place = context.place
    val details = listOfNotNull(
        appVersion?.let { stringResource(R.string.feedback_app_version, it) },
        os,
        context.agentVersion?.let { stringResource(R.string.feedback_agent_version, it) },
        place?.serverName?.let { stringResource(R.string.feedback_cloud_server, it) },
    ).joinToString(" · ")
    return stringResource(
        when (place?.kind) {
            null -> R.string.feedback_sent_along_none
            FeedbackPlaceKind.Chat -> R.string.feedback_sent_along_chat
            FeedbackPlaceKind.Page -> R.string.feedback_sent_along_page
        },
        details,
    )
}

@Composable
private fun failureText(failure: FeedbackFailure): String = when (failure) {
    FeedbackFailure.Unreachable -> stringResource(R.string.feedback_failed_unreachable)
    is FeedbackFailure.Busy -> stringResource(R.string.feedback_failed_busy, failure.minutes)
    FeedbackFailure.TooLong -> stringResource(R.string.feedback_too_long)
    FeedbackFailure.Refused -> stringResource(R.string.feedback_failed)
}

@Composable
private fun LinkRow(icon: Ionicon, name: String, purpose: String, url: String, tag: String) {
    val colors = HappyTheme.colors
    val links = LocalLinkOpener.current
    val system = LocalUriHandler.current
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(FeedbackSpec.radius))
            // Always outside the app, where the person is signed in to either.
            .clickable(role = Role.Button) { links?.openExternal(url) ?: openExternalUrl(system, url) }
            .heightIn(min = FeedbackSpec.link)
            .padding(vertical = 6.dp)
            .testTag(tag),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(FeedbackSpec.gap),
    ) {
        Box(Modifier.width(24.dp), contentAlignment = Alignment.Center) {
            // Sized by eye to read alike: the X is a tall, solid glyph.
            Icon(icon, if (icon == Ionicon.LogoX) 18.dp else 22.dp, colors.text)
        }
        Column(Modifier.weight(1f)) {
            Text(name, style = FeedbackSpec.linkName, color = colors.text)
            Text(purpose, style = FeedbackSpec.line, color = colors.textSecondary)
        }
    }
}

/**
 * The megaphone in a chat's header, leftmost of its trailing buttons, on a
 * tablet alone: on a phone it would crowd the title, whose details page has
 * "Send feedback" instead. Nothing where there is no sheet to open.
 */
@Composable
fun FeedbackHeaderButton() {
    val feedback = LocalFeedback.current ?: return
    if (!LocalWindowLayout.current.isTablet) return
    IconButton(onClick = feedback::open, modifier = Modifier.testTag(FeedbackTags.HEADER)) {
        Icon(Octicon.Megaphone, 22.dp, HappyTheme.colors.header.tint, contentDescription = stringResource(R.string.feedback_title))
    }
}

/** What a chat's details page on a phone has for its header's missing [FeedbackHeaderButton]; null on a tablet, and where there is no sheet. */
@Composable
internal fun detailsFeedback(): (() -> Unit)? = LocalFeedback.current?.takeUnless { LocalWindowLayout.current.isTablet }?.let { it::open }
