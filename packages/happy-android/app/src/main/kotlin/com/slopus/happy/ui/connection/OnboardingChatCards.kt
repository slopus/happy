package com.slopus.happy.ui.connection

import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.constrainHeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.unit.em
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.foundation.text.BasicText
import com.slopus.happy.R
import com.slopus.happy.analytics.Control
import com.slopus.happy.chat.markdown.MarkdownBlock
import com.slopus.happy.chat.markdown.MarkdownSpan
import com.slopus.happy.chat.markdown.isHttpMarkdownLink
import com.slopus.happy.connection.ChatAvatar
import com.slopus.happy.connection.ChatLook
import com.slopus.happy.ui.chat.MarkdownProse
import com.slopus.happy.ui.chat.MarkdownView
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.RoundButton
import com.slopus.happy.ui.components.RoundButtonSize
import com.slopus.happy.ui.components.SceneAnimation
import com.slopus.happy.ui.components.hairline
import com.slopus.happy.ui.start.StartSpec
import androidx.compose.ui.platform.LocalUriHandler
import com.slopus.happy.ui.components.RoundButtonDisplay
import com.slopus.happy.ui.onboarding.DESKTOP_URL
import com.slopus.happy.ui.start.InstallSteps
import com.slopus.happy.ui.start.emphasized
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.WithHappyColors
import com.slopus.happy.ui.theme.happyTextStyle

/**
 * A setup step's card, and the theme input, in the onboarding chat's own
 * numbers ([OnboardingChatSpec]): a card is a bigger bubble from the agent.
 */
internal object SetupStepCardSpec {
    val padding = 16.dp
    val tile = 40.dp
    val tileRadius = 12.dp
    val tileGap = 12.dp
    val glyph = 22.dp
    val title = happyTextStyle(fontSize = 17, lineHeight = 22, weight = FontWeight.SemiBold)
    val status = happyTextStyle(fontSize = 13, lineHeight = 18)
    val body = happyTextStyle(fontSize = 15, lineHeight = 21)
    /** The body's room, whatever it says: three lines. */
    const val BODY_LINES = 3
    val bodyGap = 10.dp
    val footGap = 12.dp
    /** The foot: the buttons, or what the step came to, in the same box. */
    val foot = 44.dp
    /** Between the two actions of a card that stacks them ([SetupStepWords.stacked]). */
    val stackGap = 2.dp
    /** The agent's Markdown in the body's own type, a paragraph's room between its blocks. */
    val prose = MarkdownProse(body, listGap = 4.dp, gap = 8.dp)
    /** The quiet word beside the action. */
    val word = happyTextStyle(fontSize = 15, lineHeight = 20, weight = FontWeight.Medium)
    val wordStart = 14.dp
    val wordEnd = 6.dp
    val result = happyTextStyle(fontSize = 15, lineHeight = 20, weight = FontWeight.Medium)
    /** [result]'s line height by its size, for words that shrink to fit. */
    const val RESULT_LEADING = 20f / 15f
    val resultLong = happyTextStyle(fontSize = 13, lineHeight = 17)
    val resultGlyph = 18.dp
    val resultInset = 14.dp
    /** Over and under a stacked foot's result, so one line of it makes the same 44 as [foot]. */
    val resultInsetTall = 12.dp
    val resultGap = 8.dp
    /** How much of an earlier card's words shows, once its step is offered again below. */
    const val DIMMED = 0.55f
    /** The agent's face beside the first bubble of its turn, and the room every agent row keeps for it. */
    val face = 28.dp
    val faceGap = 8.dp
    val faceTop = 8.dp
    /** The theme input: a disc for each look, its name under it, the one on now ringed. */
    val swatch = 52.dp
    val ring = 3.dp
    val nameGap = 6.dp
    val name = happyTextStyle(fontSize = 14, lineHeight = 19)
    val lookPadding = 14.dp
    val pickGap = 10.dp
    /** A found sign-in's row: its mark, what it is and where, and its Import, one height in every state. */
    val foundGap = 8.dp
    val foundRow = 52.dp
    val foundMark = 32.dp
    val foundMarkRadius = 9.dp
    val foundGlyph = 18.dp
    val importWidth = 100.dp
    val foundTitle = happyTextStyle(fontSize = 15, lineHeight = 20, weight = FontWeight.SemiBold)
    val foundNote = happyTextStyle(fontSize = 13, lineHeight = 17)
}

object SetupStepCardTags {
    fun card(item: String) = "onboarding-chat-card-$item"
    const val TITLE = "onboarding-chat-card-title"
    const val STATUS = "onboarding-chat-card-status"
    const val BODY = "onboarding-chat-card-body"
    const val FOOT = "onboarding-chat-card-foot"
    const val PRIMARY = "onboarding-chat-card-primary"
    const val SECONDARY = "onboarding-chat-card-secondary"
    const val SKIP = "onboarding-chat-card-skip"
    const val RESULT = "onboarding-chat-card-result"
    /** The computer step's numbered instructions, in its message's bubble. */
    const val LIST = "onboarding-chat-computer-steps"
    const val FACE = "onboarding-chat-face"
    const val THEMES = "onboarding-chat-themes"
    fun look(id: String) = "onboarding-chat-theme-$id"
    const val PICK = "onboarding-chat-theme-pick"
    /** The AI step's sign-ins found on the person's own computers ([FoundSignInRow]). */
    const val FOUND = "onboarding-chat-found"
    fun found(id: String) = "onboarding-chat-found-$id"
    const val IMPORT = "onboarding-chat-found-import"
}

/** A card's words, as it stands. */
internal class SetupStepWords(
    val title: String,
    /** How the step is done: three lines at most on a small phone. */
    val body: String,
    val primary: String,
    /** Beside the spinner while the step works: one short word, so it never truncates. */
    val busy: String,
    /** Beside the primary while the step is open; null: none. */
    val secondary: String?,
    val secondaryAction: SetupStepAction,
    /** Under the title. */
    val status: String,
    /** The foot once the step is the server's to finish, or over. */
    val result: String,
    /** A second quiet word after [secondary] while the step is open (Skip beside the AI step's Other); it always skips. */
    val extra: String? = null,
)

/**
 * The computer's card stacks its actions, Continue on desktop over Continue here: two long labels, which never fit
 * beside each other on a phone. Its foot is as tall as the two in every phase.
 */
private val SetupStepCard.stacked: Boolean get() = kind == SetupStepCard.Kind.Computer

/** Plain words, no cheer: what the step is, how it is done, and what it came to. */
@Composable
internal fun setupStepWords(card: SetupStepCard): SetupStepWords {
    @Composable fun s(id: Int) = stringResource(id)
    var name: String
    var body: String
    var primary: String
    val busy: String
    val waiting: String
    var skipped: String
    var extra: String? = null
    // Under the title once the step was passed by.
    var passed = s(R.string.cloud_chat_step_skipped)
    // Every card can be skipped, required or not, so its controls are the same from its first draw to its last:
    // nothing waits on the server's gates to appear or go (Steve, 2026-12-21).
    var other: Pair<String, SetupStepAction>? = s(R.string.cloud_chat_step_skip) to SetupStepAction.Skip
    when (card.kind) {
        // A handoff offer: Continue on desktop opens the steps over the chat ([ComputerHandoffPage]), which stays until
        // onboarding is over; Skip passes it by (Steve, 2026-12-21).
        SetupStepCard.Kind.Computer -> {
            name = s(R.string.cloud_chat_handoff_card_title)
            body = s(R.string.cloud_chat_handoff_card_body)
            primary = s(R.string.cloud_chat_handoff_continue)
            busy = s(R.string.cloud_chat_step_computer_busy)
            // Approved here: waiting for it to sign in, then joining, each by its name where the phone knows it.
            val named = card.subject
            waiting = when {
                card.linking && named != null -> stringResource(R.string.cloud_chat_step_computer_linking_named, named)
                card.linking -> s(R.string.cloud_chat_step_computer_linking)
                named != null -> stringResource(R.string.cloud_chat_step_computer_waiting_named, named)
                else -> s(R.string.cloud_chat_step_computer_waiting)
            }
            // Not skipped: they go on here (Kirill, 2026-12-24).
            skipped = s(R.string.cloud_chat_handoff_mobile_result)
            passed = skipped
            other = s(R.string.cloud_chat_handoff_mobile) to SetupStepAction.Skip
        }
        SetupStepCard.Kind.Inference -> {
            val claude = card.aiFocus == "claude"
            val focused = card.focusedFound
            name = s(R.string.cloud_chat_step_inference_title)
            body = s(if (claude) R.string.cloud_chat_step_inference_body_claude else R.string.cloud_chat_step_inference_body)
            primary = when {
                focused != null -> stringResource(R.string.cloud_chat_found_import_named, foundWhat(focused))
                claude -> s(R.string.cloud_chat_step_inference_primary_claude)
                else -> s(R.string.cloud_chat_step_inference_primary)
            }
            busy = if (focused != null) s(R.string.cloud_chat_found_importing) else s(R.string.cloud_chat_step_inference_busy)
            waiting = s(if (claude) R.string.cloud_chat_step_inference_waiting_claude else R.string.cloud_chat_step_inference_waiting)
            skipped = s(R.string.cloud_chat_step_inference_skipped)
            other = s(R.string.tools_ask_user_question_other) to SetupStepAction.More
            extra = s(R.string.cloud_chat_step_skip)
        }
        SetupStepCard.Kind.GitHub -> {
            name = s(R.string.cloud_chat_step_github_title)
            body = s(R.string.cloud_chat_step_github_body)
            primary = s(R.string.cloud_chat_step_github_primary)
            busy = s(R.string.cloud_chat_step_connecting)
            waiting = s(R.string.cloud_chat_step_github_waiting)
            skipped = s(R.string.cloud_chat_step_connect_later)
        }
        SetupStepCard.Kind.GitLab -> {
            name = s(R.string.cloud_chat_step_gitlab_title)
            body = s(R.string.cloud_chat_step_gitlab_body)
            primary = s(R.string.cloud_chat_step_gitlab_primary)
            busy = s(R.string.cloud_chat_step_connecting)
            waiting = s(R.string.cloud_chat_step_gitlab_waiting)
            skipped = s(R.string.cloud_chat_step_connect_later)
        }
        SetupStepCard.Kind.Plugins -> {
            name = s(R.string.cloud_chat_step_plugins_title)
            body = s(R.string.cloud_chat_step_plugins_body)
            primary = s(R.string.cloud_chat_step_plugins_primary)
            busy = s(R.string.cloud_chat_step_connecting)
            waiting = s(R.string.cloud_chat_step_connecting)
            skipped = s(R.string.cloud_chat_step_plugins_skipped)
        }
        SetupStepCard.Kind.Teammates -> {
            name = s(R.string.cloud_chat_step_teammates_title)
            body = s(R.string.cloud_chat_step_teammates_body)
            primary = s(R.string.cloud_chat_step_teammates_primary)
            busy = s(R.string.cloud_chat_step_teammates_busy)
            waiting = s(R.string.cloud_chat_step_teammates_waiting)
            skipped = s(R.string.cloud_chat_step_teammates_skipped)
        }
        // The walk's own screens for these, opened from the card ([com.slopus.happy.ui.gates.ChatGateRoute]).
        SetupStepCard.Kind.Profile -> {
            name = s(R.string.cloud_chat_step_profile_title)
            body = s(R.string.cloud_chat_step_profile_body)
            primary = s(R.string.cloud_chat_step_profile_primary)
            busy = s(R.string.cloud_chat_step_working)
            waiting = s(R.string.cloud_chat_step_working)
            skipped = s(R.string.cloud_chat_step_other_skipped)
        }
        SetupStepCard.Kind.Card -> {
            name = s(R.string.cloud_onboarding_card_title)
            body = s(R.string.cloud_onboarding_card_body)
            primary = s(R.string.cloud_chat_step_card_primary)
            busy = s(R.string.cloud_chat_step_payment_waiting)
            waiting = s(R.string.cloud_chat_step_payment_waiting)
            skipped = s(R.string.cloud_chat_step_other_skipped)
        }
        SetupStepCard.Kind.Credit -> {
            name = s(R.string.cloud_onboarding_credit_title)
            body = s(if (card.required) R.string.cloud_onboarding_credit_body_required else R.string.cloud_onboarding_credit_body)
            primary = s(R.string.cloud_chat_step_credit_primary)
            busy = s(R.string.cloud_chat_step_payment_waiting)
            waiting = s(R.string.cloud_chat_step_payment_waiting)
            skipped = s(R.string.cloud_chat_step_other_skipped)
        }
        // This phone is the app, so the step is done here ([setupCards]): what it came to, one line ([SetupStepResultLine]).
        SetupStepCard.Kind.MobileApp -> {
            name = s(R.string.cloud_onboarding_step_mobile_app)
            body = ""
            primary = ""
            busy = ""
            waiting = s(R.string.cloud_chat_step_working)
            skipped = s(R.string.cloud_chat_step_other_skipped)
        }
        // The same words on every platform's card (Steve, 2026-12-21).
        SetupStepCard.Kind.Notifications -> {
            name = s(R.string.cloud_onboarding_step_notifications)
            body = s(R.string.cloud_onboarding_notifications_body)
            primary = s(R.string.cloud_chat_step_notifications_primary)
            busy = s(R.string.cloud_chat_step_working)
            waiting = s(R.string.cloud_chat_step_working)
            skipped = s(R.string.cloud_chat_step_notifications_skipped)
        }
        SetupStepCard.Kind.Other -> {
            name = card.step.replaceFirstChar(Char::uppercase)
            body = s(R.string.cloud_chat_step_other_body)
            primary = ""
            busy = ""
            waiting = s(R.string.cloud_chat_step_working)
            skipped = s(R.string.cloud_chat_step_other_skipped)
        }
    }
    // The agent's own words over the app's, each where it wrote one; amounts and prices are never among them.
    val custom = card.custom
    if (custom != null) {
        name = custom.title ?: name
        body = custom.body ?: body
        if (primary.isNotEmpty()) primary = custom.primaryLabel ?: primary
        skipped = custom.skippedText ?: skipped
        custom.skipLabel?.let { label ->
            if (other?.second == SetupStepAction.Skip) other = label to SetupStepAction.Skip
            if (extra != null) extra = label
        }
    }
    val done = s(R.string.cloud_chat_step_done)
    // The computer's card says where setup went on, by the computer's name where the phone knows it: the agent's own
    // words first, and never the server's "Paired …".
    val connected = card.kind == SetupStepCard.Kind.Computer
    val came = when {
        connected -> custom?.doneText ?: card.subject?.let { stringResource(R.string.cloud_chat_handoff_done_named, it) } ?: s(R.string.cloud_chat_handoff_done)
        card.kind == SetupStepCard.Kind.MobileApp && (card.phase as? SetupStepCard.Phase.Done)?.label.isNullOrEmpty() -> s(R.string.cloud_chat_step_mobile_done)
        else -> null
    }
    return when (val phase = card.phase) {
        // The phone isn't in yet: its one action spins while it gets there, or is Try again once that failed.
        SetupStepCard.Phase.Pending if !card.acts -> SetupStepWords(
            name, body, if (card.trouble) s(R.string.team_server_try_again) else primary, s(R.string.cloud_chat_step_connecting), other?.first, other?.second ?: SetupStepAction.Skip,
            status = s(if (card.trouble) R.string.cloud_chat_step_offline else R.string.cloud_chat_step_optional),
            result = "", extra = extra,
        )
        SetupStepCard.Phase.Pending -> SetupStepWords(
            name, body, primary, busy, other?.first, other?.second ?: SetupStepAction.Skip,
            status = s(R.string.cloud_chat_step_optional), result = "", extra = extra,
        )
        // Their part is done: the foot says what it waits on.
        SetupStepCard.Phase.Waiting -> SetupStepWords(name, body, primary, busy, null, SetupStepAction.Skip, status = s(R.string.cloud_chat_step_approved), result = "$waiting…")
        SetupStepCard.Phase.Working -> SetupStepWords(name, body, primary, busy, s(R.string.common_cancel), SetupStepAction.Cancel, status = waiting, result = "")
        is SetupStepCard.Phase.Done -> SetupStepWords(name, body, primary, busy, null, SetupStepAction.Skip, status = if (connected) s(R.string.cloud_onboarding_connected) else done, result = came ?: phase.label.ifEmpty { custom?.doneText ?: done })
        SetupStepCard.Phase.Skipped -> SetupStepWords(name, body, primary, busy, null, SetupStepAction.Skip, status = passed, result = skipped)
        // The earlier of two cards for one step: what it is, and where it went on.
        SetupStepCard.Phase.Continued -> SetupStepWords(
            name, body, primary, busy, null, SetupStepAction.Skip,
            status = s(R.string.cloud_chat_step_optional), result = s(R.string.cloud_chat_step_continued),
        )
    }
}

/**
 * One setup step's card: the agent's bubble, bigger. The same ground as its
 * bubbles ([agentBubble]: the surface at 96%, a soft shadow, a light
 * hairline), radius 22, padded 16; as wide as the agent's side of the
 * column, to the person's bubbles' trailing edge (Kirill).
 *
 * Spec: a 40 tile (radius 12, the ink at 7%, 14% in the dark; the step's
 * glyph at 22 in the ink, or a tool's own logo filling it), 12 on, the
 * title in 17/22 semibold over the status in 13/18 at 60%; 10 under, the
 * body in 15/21 at the secondary ink, always three lines of room; 12 under,
 * the foot, 44: the filled pill with the step's action and, beside it, the
 * quiet word in 15/20 medium, 14 before it and 6 after (Skip, Later, Other;
 * Cancel while it works, the pill spinning with one short word), or, once the step is the server's or over, one box
 * in the pills' shape (the ink at 6%, 12% in the dark) with what it came
 * to: a spinner while it waits, a green check when done, a quiet dash when
 * skipped.
 *
 * The computer's card has its scene, the TV, in place of a glyph and with
 * no ground of its own, and stacks its two actions, 2 apart; a label too
 * long for one line takes two, never an ellipsis.
 *
 * What the agent wrote for the body shows in full in place of the three
 * lines, its Markdown as the chat's bubbles draw it, in the card's type;
 * its links open and press nothing else.
 *
 * Every state is the same size (the width and the words decide it, never
 * the phase), so a step that finishes changes nothing around it: the
 * foot cross-fades in place. The earlier card of a step offered again
 * stays as it is, all it says at 55% on the same ground, its foot's box
 * saying "Continued below" beside a down arrow.
 */
@Composable
internal fun SetupStepCardView(card: SetupStepCard, ink: Color, onAction: (SetupStepAction) -> Unit, modifier: Modifier = Modifier, onImport: (FoundSignIn) -> Unit = {}) {
    val spec = SetupStepCardSpec
    val words = setupStepWords(card)
    val dark = HappyTheme.colors.dark
    val shape = RoundedCornerShape(OnboardingChatSpec.radius)
    val shown by animateFloatAsState(if (card.phase == SetupStepCard.Phase.Continued) spec.DIMMED else 1f, tween(220), label = "dim")
    Column(
        modifier
            // The agent's side of the column, to the person's bubbles' trailing edge.
            .fillMaxWidth()
            .testTag(SetupStepCardTags.card(card.item))
            .agentBubble(shape, ink)
            // The ground stays a bubble's; what is on it dims.
            .alpha(shown)
            .padding(spec.padding),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            StepTile(card.kind, ink, dark)
            Spacer(Modifier.width(spec.tileGap))
            Column(Modifier.weight(1f)) {
                // The agent's title, and the computer's, are never cut; the title is the same in every phase, so the card is one height.
                Text(words.title, style = spec.title, color = ink, maxLines = if (card.stacked || card.custom?.title != null) Int.MAX_VALUE else 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.testTag(SetupStepCardTags.TITLE))
                Text(
                    words.status, style = spec.status, color = ink.copy(alpha = 0.6f), maxLines = 1, overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.testTag(SetupStepCardTags.STATUS),
                )
            }
        }
        Spacer(Modifier.height(spec.bodyGap))
        val whole = card.stacked || card.custom?.body != null
        val markdown = card.custom?.bodyMarkdown
        if (markdown != null) StepMarkdown(markdown, ink.copy(alpha = StartSpec.SECONDARY_ALPHA), spec.prose, Modifier.testTag(SetupStepCardTags.BODY))
        else Text(
            words.body,
            style = spec.body,
            color = ink.copy(alpha = StartSpec.SECONDARY_ALPHA),
            // The app's own: three lines of room whatever it says, so no card is taller than another. The agent's, and the computer's: all of it.
            minLines = if (whole) 1 else spec.BODY_LINES,
            maxLines = if (whole) Int.MAX_VALUE else spec.BODY_LINES,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.fillMaxWidth().testTag(SetupStepCardTags.BODY),
        )
        // The AI step: what was found on the person's own computers, between how it is done and its own actions.
        if (card.found.isNotEmpty() && card.phase != SetupStepCard.Phase.Continued) {
            Spacer(Modifier.height(spec.foundGap))
            Column(Modifier.fillMaxWidth().testTag(SetupStepCardTags.FOUND), verticalArrangement = Arrangement.spacedBy(spec.foundGap)) {
                for (found in card.found) {
                    androidx.compose.runtime.key(found.id) { FoundSignInRow(found, ink, dark, enabled = card.open && card.acts, onImport = { onImport(found) }) }
                }
            }
        }
        Spacer(Modifier.height(spec.footGap))
        // What the foot holds: the actions, or the result's box.
        val acting = card.phase == SetupStepCard.Phase.Pending || card.phase == SetupStepCard.Phase.Working
        val faces = rememberFootFaces(card, acting)
        if (card.stacked) StackedFoot(card, acting, faces, ink, dark, onAction)
        else Crossfade(acting, animationSpec = tween(220), label = "foot", modifier = Modifier.fillMaxWidth().height(spec.foot).testTag(SetupStepCardTags.FOOT)) { actions ->
            // The face going out keeps what it showed: the pill spinning beside Cancel, never the finished step's words.
            @Suppress("NAME_SHADOWING") val card = if (actions) faces.acting else faces.over
            @Suppress("NAME_SHADOWING") val words = setupStepWords(card)
            if (actions) {
                Row(Modifier.fillMaxSize(), verticalAlignment = Alignment.CenterVertically) {
                    if (words.primary.isNotEmpty()) {
                        RoundButton(
                            title = words.primary,
                            onClick = { onAction(SetupStepAction.Primary) },
                            modifier = Modifier.weight(1f).testTag(SetupStepCardTags.PRIMARY),
                            size = RoundButtonSize.Normal,
                            // Never a dead control: spinning while the phone gets ready, Try again once that failed.
                            enabled = card.acts || card.trouble,
                            loading = card.phase == SetupStepCard.Phase.Working || !card.acts && !card.trouble,
                            loadingTitle = words.busy,
                        )
                    } else {
                        Spacer(Modifier.weight(1f))
                    }
                    words.secondary?.let { word ->
                        // The quiet word: closer than a pill's own padding, so the step's action keeps its words on a narrow phone.
                        Box(
                            Modifier
                                .height(spec.foot)
                                .alpha(if (card.acts || words.secondaryAction == SetupStepAction.Skip) 1f else 0.5f)
                                .clip(RoundedCornerShape(percent = 50))
                                .clickable(enabled = card.acts || words.secondaryAction == SetupStepAction.Skip, role = Role.Button) { onAction(words.secondaryAction) }
                                .padding(start = spec.wordStart, end = spec.wordEnd)
                                .testTag(SetupStepCardTags.SECONDARY),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(word, style = spec.word, color = ink.copy(alpha = StartSpec.SECONDARY_ALPHA), maxLines = 1)
                        }
                    }
                    words.extra?.let { word ->
                        Box(
                            Modifier
                                .height(spec.foot)
                                .clip(RoundedCornerShape(percent = 50))
                                .clickable(role = Role.Button) { onAction(SetupStepAction.Skip) }
                                .padding(start = spec.wordStart, end = spec.wordEnd)
                                .testTag(SetupStepCardTags.SKIP),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(word, style = spec.word, color = ink.copy(alpha = StartSpec.SECONDARY_ALPHA), maxLines = 1)
                        }
                    }
                }
            } else {
                StepResult(card.phase, words.result, ink, dark)
            }
        }
    }
}

/**
 * The agent's Markdown for a setup step, on its card or its screen: the chat's own ([chatMarkdown]) in [prose], in
 * [color]. A web link opens; any other is its words.
 */
@Composable
internal fun StepMarkdown(markdown: String, color: Color, prose: MarkdownProse, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val blocks = remember(markdown) { chatMarkdown(markdown).map(::webLinksOnly) }
    WithHappyColors(HappyTheme.colors.copy(text = color)) {
        MarkdownView(
            blocks,
            modifier.fillMaxWidth(),
            onLink = {
                chatControl(Control.ChatOpenLink)
                com.slopus.happy.ui.gates.openUrl(context, it)
            },
            prose = prose,
        )
    }
}

private fun webLinksOnly(block: MarkdownBlock): MarkdownBlock {
    fun List<MarkdownSpan>.web() = map { if (it.url == null || isHttpMarkdownLink(it.url)) it else it.copy(url = null) }
    return when (block) {
        is MarkdownBlock.Text -> MarkdownBlock.Text(block.content.web())
        is MarkdownBlock.BulletList -> MarkdownBlock.BulletList(block.items.map { it.copy(spans = it.spans.web()) })
        is MarkdownBlock.NumberedList -> MarkdownBlock.NumberedList(block.items.map { it.copy(spans = it.spans.web()) })
        else -> block
    }
}

/**
 * The foot of a card that stacks its actions ([SetupStepCard.stacked]): the filled pill, and under it the quiet one as
 * wide. Each label keeps the lines it needs. Room for the two as they stand while the step is the person's is kept in
 * every phase: the spinner and Cancel take the same two places, and what the step came to, one box over both.
 */
@Composable
private fun StackedFoot(card: SetupStepCard, acting: Boolean, faces: FootFaces, ink: Color, dark: Boolean, onAction: (SetupStepAction) -> Unit) {
    val spec = SetupStepCardSpec
    val open = setupStepWords(card.copy(phase = SetupStepCard.Phase.Pending, acts = true, trouble = false))
    @Composable
    fun actions(modifier: Modifier, primary: @Composable (Modifier) -> Unit, secondary: @Composable (Modifier) -> Unit) {
        Column(modifier, verticalArrangement = Arrangement.spacedBy(spec.stackGap)) {
            Box(Modifier.fillMaxWidth()) {
                RoundButton(open.primary, {}, Modifier.keptRoom(), size = RoundButtonSize.Normal, enabled = false, wraps = true)
                primary(Modifier.matchParentSize())
            }
            Box(Modifier.fillMaxWidth()) {
                RoundButton(open.secondary.orEmpty(), {}, Modifier.keptRoom(), size = RoundButtonSize.Normal, display = RoundButtonDisplay.Inverted, enabled = false)
                secondary(Modifier.matchParentSize())
            }
        }
    }
    Box(Modifier.fillMaxWidth().testTag(SetupStepCardTags.FOOT)) {
        actions(Modifier, {}, {})
        Crossfade(acting, Modifier.matchParentSize(), tween(220), label = "foot") { actions ->
            // The face going out keeps what it showed.
            @Suppress("NAME_SHADOWING") val card = if (actions) faces.acting else faces.over
            val words = setupStepWords(card)
            if (actions) {
                actions(
                    Modifier.fillMaxSize(),
                    primary = {
                        RoundButton(
                            title = words.primary,
                            onClick = { onAction(SetupStepAction.Primary) },
                            modifier = it.testTag(SetupStepCardTags.PRIMARY),
                            size = RoundButtonSize.Normal,
                            enabled = card.acts || card.trouble,
                            loading = card.phase == SetupStepCard.Phase.Working || !card.acts && !card.trouble,
                            loadingTitle = words.busy,
                            wraps = true,
                        )
                    },
                    secondary = {
                        RoundButton(
                            title = words.secondary.orEmpty(),
                            onClick = { onAction(words.secondaryAction) },
                            modifier = it.testTag(SetupStepCardTags.SECONDARY),
                            size = RoundButtonSize.Normal,
                            display = RoundButtonDisplay.Inverted,
                            enabled = card.acts || words.secondaryAction == SetupStepAction.Skip,
                            contentColor = ink.copy(alpha = StartSpec.SECONDARY_ALPHA),
                        )
                    },
                )
            } else {
                StepResult(card.phase, words.result, ink, dark, stacked = true)
            }
        }
    }
}

/** [room] over and under it, [min] tall at least; where there is less, the room gives way before the words do. */
private fun Modifier.roomAround(room: Dp, min: Dp): Modifier = layout { measurable, constraints ->
    val words = measurable.measure(constraints.copy(minHeight = 0))
    val height = constraints.constrainHeight(maxOf(min.roundToPx(), words.height + 2 * room.roundToPx()))
    layout(words.width, height) { words.placeRelative(0, (height - words.height) / 2) }
}

/** Takes its room and is neither seen, pressed nor read. */
private fun Modifier.keptRoom(): Modifier = alpha(0f).clearAndSetSemantics {}

/**
 * The computer's step in the agent's own bubble, under its words: main's "Continue on your computer" steps as that
 * screen draws them ([InstallSteps], the same strings: 1. download, the domain underlined and opening the site;
 * 2. switch to Happy Cloud and its rainbow button; 3. the scan button here), their numbers in one column, the
 * controls' names semibold in the ink, at the bubble's start, in the message's own 16/23.
 */
@Composable
internal fun ComputerStepList(ink: Color, modifier: Modifier = Modifier) {
    val uriHandler = LocalUriHandler.current
    val cloud = stringResource(R.string.computer_step_cloud)
    val desktopButton = stringResource(R.string.computer_step_desktop_button)
    val scan = stringResource(R.string.onboarding_scan_button)
    InstallSteps(
        ink,
        ink.copy(alpha = StartSpec.SECONDARY_ALPHA),
        onOpenSite = { uriHandler.openUri(DESKTOP_URL) },
        modifier = modifier.testTag(SetupStepCardTags.LIST),
        download = R.string.computer_step_download,
        second = emphasized(stringResource(R.string.computer_step_switch, cloud, desktopButton), ink, cloud, desktopButton),
        third = emphasized(stringResource(R.string.computer_step_scan, scan), ink, scan),
        alignment = Alignment.TopStart,
        // The message's own type, so the steps read as part of what the agent says.
        type = OnboardingChatSpec.text,
    )
}

/**
 * Under the computer step's bubble, where a card's foot would be: main's rainbow "Scan QR code" pill (the old
 * screen's own, [RoundButtonSize.Large]) with a quiet Later beside it (none where the step is required; Cancel while
 * the scanner is open, the pill spinning). Once the phone approved the computer the same box says it waits for it,
 * then what the step came to, a bubble's ground in the pills' shape: a spinner, a green check with the server's
 * words, a quiet dash and "Skipped". The earlier of two offers says "Continued below" at 55%.
 *
 * It is 50 tall in every state, so nothing around it moves when one turns into the next: they cross-fade in place.
 */
@Composable
internal fun ComputerStepFoot(card: SetupStepCard, ink: Color, onAction: (SetupStepAction) -> Unit, modifier: Modifier = Modifier) {
    val spec = SetupStepCardSpec
    val dark = HappyTheme.colors.dark
    val shown by animateFloatAsState(if (card.phase == SetupStepCard.Phase.Continued) spec.DIMMED else 1f, tween(220), label = "dim")
    val acting = card.phase == SetupStepCard.Phase.Pending || card.phase == SetupStepCard.Phase.Working
    val faces = rememberFootFaces(card, acting)
    val quiet = listOf(stringResource(R.string.cloud_chat_step_later), stringResource(R.string.common_cancel))
    Crossfade(
        acting,
        animationSpec = tween(220),
        label = "computer",
        modifier = modifier.fillMaxWidth().height(RoundButtonSize.Large.height).alpha(shown).testTag(SetupStepCardTags.card(card.item)),
    ) { actions ->
        // The face going out keeps what it showed: the pill spinning beside Cancel, never the next state's words.
        @Suppress("NAME_SHADOWING") val card = if (actions) faces.acting else faces.over
        val words = setupStepWords(card)
        if (actions) {
            Row(Modifier.fillMaxSize(), verticalAlignment = Alignment.CenterVertically) {
                RoundButton(
                    title = words.primary,
                    onClick = { onAction(SetupStepAction.Primary) },
                    modifier = Modifier.weight(1f).testTag(SetupStepCardTags.PRIMARY),
                    display = RoundButtonDisplay.Rainbow,
                    enabled = card.acts || card.trouble,
                    loading = card.phase == SetupStepCard.Phase.Working || !card.acts && !card.trouble,
                    loadingTitle = words.busy.takeIf { !card.acts },
                )
                words.secondary?.let { word ->
                    Box(
                        Modifier
                            .height(RoundButtonSize.Large.height)
                            .alpha(if (card.acts || words.secondaryAction == SetupStepAction.Skip) 1f else 0.5f)
                            .clip(RoundedCornerShape(percent = 50))
                            .clickable(enabled = card.acts || words.secondaryAction == SetupStepAction.Skip, role = Role.Button) { onAction(words.secondaryAction) }
                            .padding(start = spec.wordStart, end = spec.wordEnd)
                            .testTag(SetupStepCardTags.SECONDARY),
                        contentAlignment = Alignment.Center,
                    ) {
                        // Later and Cancel in one room, the wider's: the pill beside them is one width while the scanner opens.
                        for (other in quiet) if (other != word) Text(other, style = spec.word, maxLines = 1, modifier = Modifier.alpha(0f).clearAndSetSemantics {})
                        Text(word, style = spec.word, color = ink.copy(alpha = StartSpec.SECONDARY_ALPHA), maxLines = 1)
                    }
                }
            }
        } else {
            StepResult(card.phase, words.result, ink, dark, bubble = true)
        }
    }
}

/**
 * A step that was over when its card first showed, as one line on the agent's side: what it came to, in the result's
 * own box on a bubble's ground (a green check with the server's words, a quiet dash and "Skipped"). Never the whole
 * card for something already done.
 */
@Composable
internal fun SetupStepResultLine(card: SetupStepCard, ink: Color) {
    val words = setupStepWords(card)
    Box(Modifier.fillMaxWidth().height(SetupStepCardSpec.foot).testTag(SetupStepCardTags.card(card.item))) {
        StepResult(card.phase, words.result, ink, HappyTheme.colors.dark, bubble = true)
    }
}

/**
 * A foot's two faces as each last stood: its actions while the step was the person's, and what it said once it was
 * not. The one fading out keeps what it showed (the pill still spinning beside Cancel), never the other's words.
 */
private class FootFaces(card: SetupStepCard) {
    var acting = card
    var over = card
}

@Composable
private fun rememberFootFaces(card: SetupStepCard, acting: Boolean): FootFaces {
    val faces = remember { FootFaces(card) }
    if (acting) faces.acting = card else faces.over = card
    return faces
}

/**
 * What the step came to, in the foot's own box: the pills' shape, the ink faint, as the tile's; on the gradient
 * itself ([bubble]: the computer's step, which has no card around it) the agent's bubbles' own ground. In a stacked
 * foot ([stacked]) it is the same 44 dp box, in the middle of the two actions' room, taller only for words that need lines.
 */
@Composable
private fun StepResult(phase: SetupStepCard.Phase, text: String, ink: Color, dark: Boolean, bubble: Boolean = false, stacked: Boolean = false) {
    val spec = SetupStepCardSpec
    val shape = if (stacked) RoundedCornerShape(spec.foot / 2) else RoundedCornerShape(percent = 50)
    Row(
        Modifier
            .then(if (stacked) Modifier.fillMaxSize().wrapContentHeight() else Modifier.fillMaxSize())
            .testTag(SetupStepCardTags.RESULT)
            .then(if (bubble) Modifier.agentBubble(shape, ink) else Modifier.clip(shape).background(ink.copy(alpha = if (dark) 0.12f else 0.06f)))
            .then(if (stacked) Modifier.roomAround(spec.resultInsetTall, spec.foot) else Modifier)
            .padding(horizontal = spec.resultInset),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        when (phase) {
            is SetupStepCard.Phase.Done -> Icon(Ionicon.CheckmarkCircle, spec.resultGlyph, HappyTheme.colors.success)
            SetupStepCard.Phase.Skipped -> Icon(Ionicon.RemoveCircleOutline, spec.resultGlyph, ink.copy(alpha = 0.5f))
            SetupStepCard.Phase.Continued -> Icon(Ionicon.ArrowDownCircleOutline, spec.resultGlyph, ink.copy(alpha = 0.5f))
            else -> CircularProgressIndicator(modifier = Modifier.size(spec.resultGlyph - 2.dp), color = ink.copy(alpha = 0.7f), strokeWidth = 2.dp)
        }
        Spacer(Modifier.width(spec.resultGap))
        // One line in the result's own size; what is longer (a tool's own words) takes two smaller ones, in the same box,
        // of about the same length: never a last word alone on the second.
        val long = text.length > 34
        // In a stacked foot the words take the lines they need, at the size at which those fit it.
        if (stacked) BasicText(
            text,
            style = spec.result.copy(color = ink.copy(alpha = if (phase is SetupStepCard.Phase.Done) 1f else StartSpec.SECONDARY_ALPHA), lineHeight = spec.RESULT_LEADING.em),
            autoSize = TextAutoSize.StepBased(minFontSize = 8.sp, maxFontSize = spec.result.fontSize, stepSize = 0.5.sp),
            modifier = Modifier.weight(1f),
        ) else Text(
            text,
            style = if (long) spec.resultLong.copy(lineBreak = LineBreak.Heading) else spec.result,
            color = ink.copy(alpha = if (phase is SetupStepCard.Phase.Done) 1f else StartSpec.SECONDARY_ALPHA),
            maxLines = if (long) 2 else 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
    }
}

/** The provider row whose mark a found sign-in wears, by its vendor as the runner names it. */
internal fun foundMark(provider: String): com.slopus.happy.ui.gates.AiProvider = when (provider) {
    "codex", "openai" -> com.slopus.happy.ui.gates.AiProvider.ChatGpt
    "claude-code", "anthropic" -> com.slopus.happy.ui.gates.AiProvider.Claude
    "grok", "xai" -> com.slopus.happy.ui.gates.AiProvider.Xai
    "bedrock" -> com.slopus.happy.ui.gates.AiProvider.Bedrock
    else -> com.slopus.happy.ui.gates.AiProvider.Custom
}

/** What a found sign-in is: "Claude Max", "OpenAI API key", "ChatGPT sign-in". */
@Composable
internal fun foundWhat(found: FoundSignIn): String = when {
    found.key -> stringResource(R.string.cloud_chat_found_key, found.service)
    found.plan != null -> "${found.service} ${found.plan.replaceFirstChar(Char::uppercase)}"
    else -> stringResource(R.string.cloud_chat_found_sign_in, found.service)
}

/** What a found sign-in is, where: "Claude Max on MacBook", "OpenAI API key on your computer". */
@Composable
internal fun foundTitle(found: FoundSignIn): String {
    val what = foundWhat(found)
    return found.computer?.let { stringResource(R.string.cloud_chat_found_on, what, it) } ?: stringResource(R.string.cloud_chat_found_on_yours, what)
}

/**
 * One found sign-in on the AI step's card, [SetupStepCardSpec.foundRow] tall in every state so nothing moves as it
 * turns: the provider's mark, "Claude Max on MacBook", and at its end Import, spinning while it goes, then a green
 * check and Imported; one that failed says why under it, with Try again. A computer being looked on has a spinner and
 * says so; one with nothing found, a quiet dash.
 */
@Composable
internal fun FoundSignInRow(found: FoundSignIn, ink: Color, dark: Boolean, enabled: Boolean, onImport: () -> Unit) {
    val spec = SetupStepCardSpec
    val shape = RoundedCornerShape(spec.foundMarkRadius)
    Row(
        Modifier.fillMaxWidth().height(spec.foundRow).testTag(SetupStepCardTags.found(found.id)),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        when (found.state) {
            FoundSignIn.State.Looking, FoundSignIn.State.NoneFound -> Box(
                Modifier.size(spec.foundMark).clip(shape).background(ink.copy(alpha = if (dark) 0.14f else 0.07f)),
                contentAlignment = Alignment.Center,
            ) {
                if (found.state == FoundSignIn.State.Looking) {
                    CircularProgressIndicator(modifier = Modifier.size(spec.foundGlyph - 2.dp), color = ink.copy(alpha = 0.7f), strokeWidth = 2.dp)
                } else {
                    Icon(Ionicon.RemoveCircleOutline, spec.foundGlyph, ink.copy(alpha = 0.5f))
                }
            }
            else -> com.slopus.happy.ui.gates.AiMark(foundMark(found.provider), size = spec.foundMark, radius = spec.foundMarkRadius, glyph = spec.foundGlyph)
        }
        Spacer(Modifier.width(spec.tileGap))
        Column(Modifier.weight(1f)) {
            val title = when (found.state) {
                FoundSignIn.State.Looking -> found.computer?.let { stringResource(R.string.cloud_chat_found_looking, it) } ?: stringResource(R.string.cloud_chat_found_looking_yours)
                FoundSignIn.State.NoneFound -> found.computer?.let { stringResource(R.string.cloud_chat_found_none, it) } ?: stringResource(R.string.cloud_chat_found_none_yours)
                else -> foundWhat(found)
            }
            val quiet = found.state == FoundSignIn.State.Looking || found.state == FoundSignIn.State.NoneFound
            Text(
                title,
                style = if (quiet) spec.foundNote else spec.foundTitle,
                color = if (quiet) ink.copy(alpha = StartSpec.SECONDARY_ALPHA) else ink,
                maxLines = if (quiet) 2 else 1,
                overflow = TextOverflow.Ellipsis,
            )
            // Where it was found, under what it is; why it failed, in its place.
            if (!quiet) {
                val failed = found.state as? FoundSignIn.State.Failed
                Text(
                    failed?.let { it.message ?: stringResource(R.string.cloud_chat_found_failed) }
                        ?: found.computer?.let { stringResource(R.string.cloud_chat_found_where, it) } ?: stringResource(R.string.cloud_chat_found_where_yours),
                    style = spec.foundNote,
                    color = if (failed != null) HappyTheme.colors.textDestructive else ink.copy(alpha = StartSpec.SECONDARY_ALPHA),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        when (found.state) {
            FoundSignIn.State.Ready, FoundSignIn.State.Importing, is FoundSignIn.State.Failed -> {
                Spacer(Modifier.width(spec.foundGap))
                RoundButton(
                    title = stringResource(if (found.state is FoundSignIn.State.Failed) R.string.team_server_try_again else R.string.cloud_chat_found_import),
                    onClick = onImport,
                    // One width in every state (Import, Importing, Try again): the title beside it never moves.
                    modifier = Modifier.width(spec.importWidth).testTag(SetupStepCardTags.IMPORT),
                    size = RoundButtonSize.Small,
                    enabled = enabled && found.state != FoundSignIn.State.Importing,
                    loading = found.state == FoundSignIn.State.Importing,
                    // The spinner alone: the row says what it is.
                )
            }
            FoundSignIn.State.Imported -> Row(verticalAlignment = Alignment.CenterVertically) {
                Spacer(Modifier.width(spec.foundGap))
                Icon(Ionicon.CheckmarkCircle, spec.foundGlyph, HappyTheme.colors.success)
                Spacer(Modifier.width(4.dp))
                Text(stringResource(R.string.cloud_chat_found_imported), style = spec.foundNote, color = ink.copy(alpha = StartSpec.SECONDARY_ALPHA), maxLines = 1)
            }
            else -> Unit
        }
    }
}

/** A step's picture on its tile: the tool's own logo, the handoff's TV, else a glyph in the ink. */
@Composable
private fun StepTile(kind: SetupStepCard.Kind, ink: Color, dark: Boolean) {
    val spec = SetupStepCardSpec
    val logo = when (kind) {
        SetupStepCard.Kind.GitHub -> R.drawable.plugin_logo_github
        SetupStepCard.Kind.GitLab -> R.drawable.plugin_logo_gitlab
        else -> null
    }
    // The scene its screen opens on, held still, on nothing: it is a picture, not a glyph.
    if (kind == SetupStepCard.Kind.Computer) return SceneAnimation(R.raw.state_tv, requested = 0, onReplay = null, size = spec.tile, immediate = true)
    val shape = RoundedCornerShape(spec.tileRadius)
    if (logo != null) {
        Image(painterResource(logo), contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.size(spec.tile).clip(shape))
        return
    }
    Box(Modifier.size(spec.tile).clip(shape).background(ink.copy(alpha = if (dark) 0.14f else 0.07f)), contentAlignment = Alignment.Center) {
        Icon(
            when (kind) {
                SetupStepCard.Kind.Inference -> Ionicon.SparklesOutline
                SetupStepCard.Kind.Plugins -> Ionicon.ExtensionPuzzleOutline
                SetupStepCard.Kind.Teammates -> Ionicon.PeopleOutline
                SetupStepCard.Kind.Profile -> Ionicon.PersonOutline
                SetupStepCard.Kind.MobileApp -> Ionicon.PhonePortraitOutline
                SetupStepCard.Kind.Notifications -> Ionicon.NotificationsOutline
                SetupStepCard.Kind.Card, SetupStepCard.Kind.Credit -> Ionicon.CardOutline
                else -> Ionicon.CheckboxOutline
            },
            spec.glyph,
            ink,
        )
    }
}

/** The agent's face: the founder's portrait or Happy's own, a 28 disc. */
@Composable
internal fun ChatFace(avatar: ChatAvatar, modifier: Modifier = Modifier) {
    Image(
        painterResource(if (avatar == ChatAvatar.Happy) R.drawable.chief_of_staff else R.drawable.happy_team),
        contentDescription = null,
        contentScale = ContentScale.Crop,
        modifier = modifier.size(SetupStepCardSpec.face).clip(CircleShape).testTag(SetupStepCardTags.FACE),
    )
}

/**
 * The theme input, where the options go: one row on a card's ground
 * ([agentBubble]) at the options' radius of equal cells, each a 52 disc of the look (the
 * system's split in two) with its name under it in 14/19, and the one on
 * now ringed in the ink, 3 thick and 3 off; a tap tries a look at once.
 * 10 under, the filled pill "Use Dark" keeps the look tried and answers
 * with it. The row and the pill are the same size whatever is picked.
 */
@Composable
internal fun ChatThemePicker(looks: List<ChatLook>, tried: String, ink: Color, onTry: (ChatLook) -> Unit, onPick: (ChatLook) -> Unit, modifier: Modifier = Modifier) {
    val spec = SetupStepCardSpec
    val current = looks.firstOrNull { it.id == tried } ?: looks.first()
    Column(modifier.fillMaxWidth().testTag(SetupStepCardTags.THEMES), verticalArrangement = Arrangement.spacedBy(spec.pickGap)) {
        // The cards' own ground, opaque: glass let the gradient's bands show through behind the looks (Kirill's artefact).
        Row(Modifier.fillMaxWidth().agentBubble(RoundedCornerShape(CloudSpec.rowRadius), ink).padding(vertical = spec.lookPadding).selectableGroup()) {
            looks.forEach { look ->
                val on = look.id == current.id
                val ring by animateDpAsState(if (on) spec.ring else 0.dp, tween(180), label = "ring")
                Column(
                    Modifier
                        .weight(1f)
                        .selectable(selected = on, role = Role.RadioButton, onClick = { onTry(look) })
                        .testTag(SetupStepCardTags.look(look.id)),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Box(Modifier.size(spec.swatch + (spec.ring * 2) * 2), contentAlignment = Alignment.Center) {
                        if (ring > 0.dp) Box(Modifier.fillMaxSize().border(ring, ink, CircleShape))
                        LookDisc(look.id, spec.swatch)
                    }
                    Spacer(Modifier.height(spec.nameGap))
                    Text(
                        look.label, style = spec.name.copy(fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal),
                        color = ink.copy(alpha = if (on) 1f else StartSpec.SECONDARY_ALPHA), maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center,
                    )
                }
            }
        }
        RoundButton(
            title = stringResource(R.string.cloud_chat_theme_use, current.label),
            onClick = { onPick(current) },
            modifier = Modifier.testTag(SetupStepCardTags.PICK),
        )
    }
}

/**
 * A look in small, as on iPhone: its ground with a dot in its ink and one
 * in the accent beside it; the system's is light with its right half dark.
 */
@Composable
private fun LookDisc(id: String, size: Dp) {
    val edge = hairline()
    Box(
        Modifier
            .size(size)
            .clip(CircleShape)
            .drawBehind {
                val dark = id == "dark"
                drawRect(if (dark) LOOK_DARK else LOOK_LIGHT)
                if (id != "light" && !dark) drawRect(LOOK_DARK, Offset(this.size.width / 2, 0f), Size(this.size.width / 2, this.size.height))
                val dot = this.size.width * 0.26f
                val gap = 2.dp.toPx()
                drawCircle(if (dark) Color.White else LOOK_INK, dot / 2, Offset(center.x - gap - dot / 2, center.y))
                drawCircle(LOOK_ACCENT, dot / 2, Offset(center.x + gap + dot / 2, center.y))
            }
            .border(edge, Color(0x59808080), CircleShape),
    )
}

private val LOOK_LIGHT = Color(0xFFFAFAFF)
private val LOOK_DARK = Color(0xFF12121C)
private val LOOK_INK = Color(0xFF14122E)
private val LOOK_ACCENT = Color(0xFF7D3BED)
