package com.slopus.happy.ui.connection

import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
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
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextStyle
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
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
import com.slopus.happy.ui.components.SceneAnimation
import com.slopus.happy.ui.components.hairline
import com.slopus.happy.ui.start.StartSpec
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.WithHappyColors
import com.slopus.happy.ui.theme.happyTextStyle

/**
 * A setup step's card, and the theme input: bigger bubbles of the agent's, on its surface and corners ([chatShape]),
 * [OnboardingChatSpec]'s for what they share. Its bands ([band] apart): the tile and the title over the status, the
 * body, the rows, the foot.
 */
internal object SetupStepCardSpec {
    val padding = 16.dp
    val band = 12.dp
    val tile = 40.dp
    val tileRadius = 12.dp
    val glyph = 20.dp
    /** From the tile, or a row's mark, to the words. */
    val tileGap = 12.dp
    val title = happyTextStyle(fontSize = 17, lineHeight = 22, weight = FontWeight.SemiBold)
    /** Everything a card says under its title: the status, the body, a row's detail, a look's name. */
    val secondary = happyTextStyle(fontSize = 13, lineHeight = 18)
    /** The body's room, whatever it says: three lines. */
    const val BODY_LINES = 3
    /** The agent's Markdown in the body's own type, a paragraph's room between its blocks. */
    val prose = MarkdownProse(secondary, listGap = 4.dp, gap = 8.dp)
    /** The foot: the actions, or what the step came to, in the same box. */
    val foot = OnboardingChatSpec.option
    /** Between the quiet words, and from them to the action. */
    val wordGap = 16.dp
    val result = happyTextStyle(fontSize = 15, lineHeight = 20, weight = FontWeight.Medium)
    /** [result]'s line height by its size, for words that shrink to fit. */
    const val RESULT_LEADING = 20f / 15f
    val resultGlyph = 18.dp
    val resultInset = 14.dp
    /** Over and under a stacked foot's result, so one line of it makes the same 44 as [foot]. */
    val resultInsetTall = 12.dp
    val resultGap = 8.dp
    /** How much of an earlier card's words shows, once its step is offered again below. */
    const val DIMMED = 0.55f
    /** The agent's face beside the first row of its turn, and the room every agent row keeps for it. */
    val face = 28.dp
    val faceGap = 8.dp
    /** The theme input: a disc for each look, its name under it, the one on now ringed. */
    val swatch = 52.dp
    val ring = 3.dp
    val nameGap = 6.dp
    /** A row (a found sign-in, a link, a file): its mark, its label over its detail, and one box at its end in every state. */
    val row = 56.dp
    val rowMark = 32.dp
    val rowMarkRadius = 9.dp
    val rowGlyph = 18.dp
    val rowTitle = happyTextStyle(fontSize = 15, lineHeight = 20, weight = FontWeight.SemiBold)
    /** A found sign-in's end box: Import, Try again, Imported. */
    val rowEnd = 96.dp
    val rowEndGap = 8.dp
    /** The row's longest state, in heights of its type. */
    const val ROW_END_TEXT = 4.4f
    /** The hairline between two rows, of the ink. */
    const val LINE_ALPHA = 0.14f
}

/** The ground of every glyph's tile: the [ink], faint. */
@Composable
internal fun neutralTile(ink: Color): Color = ink.copy(alpha = if (HappyTheme.colors.dark) 0.14f else 0.07f)

/** [least], or what [lines] tall words need with 4 over and under them, at the reader's text size. */
@Composable
internal fun tallEnough(least: Dp, vararg lines: TextStyle): Dp =
    maxOf(least, with(LocalDensity.current) { lines.fold(0.dp) { sum, style -> sum + oneLine(style) } } + 8.dp)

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
 * The computer's card stacks its actions, Continue over Continue here: two long labels, which never fit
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
        // Older chats may still offer a computer step. Continue locally using its existing skip answer.
        SetupStepCard.Kind.Computer -> {
            name = s(R.string.cloud_chat_step_computer_title)
            body = ""
            other = null
            primary = s(R.string.cloud_chat_continue_here)
            busy = s(R.string.cloud_chat_step_connecting)
            waiting = busy
            skipped = s(R.string.cloud_chat_step_skipped)
            passed = skipped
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
        if (primary.isNotEmpty() && card.kind != SetupStepCard.Kind.Computer) primary = custom.primaryLabel ?: primary
        skipped = custom.skippedText ?: skipped
        custom.skipLabel?.let { label ->
            if (other?.second == SetupStepAction.Skip) other = label to SetupStepAction.Skip
            if (extra != null) extra = label
        }
    }
    val done = s(R.string.cloud_chat_step_done)
    val came = when {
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
        is SetupStepCard.Phase.Done -> SetupStepWords(name, body, primary, busy, null, SetupStepAction.Skip, status = done, result = came ?: phase.label.ifEmpty { custom?.doneText ?: done })
        SetupStepCard.Phase.Skipped -> SetupStepWords(name, body, primary, busy, null, SetupStepAction.Skip, status = passed, result = skipped)
        // The earlier of two cards for one step: what it is, and where it went on.
        SetupStepCard.Phase.Continued -> SetupStepWords(
            name, body, primary, busy, null, SetupStepAction.Skip,
            status = s(R.string.cloud_chat_step_optional), result = s(R.string.cloud_chat_step_continued),
        )
    }
}

/**
 * One setup step's card: the agent's bubble, bigger. The same ground
 * ([agentBubble]) and corners ([chatShape]: 20, 6 where it [join]s its
 * message), padded 16; as wide as the agent's side of the column, to the
 * person's bubbles' trailing edge (Kirill), 560 at most.
 *
 * Spec: a 40 tile (radius 12, the ink at 7%, 14% in the dark; the step's
 * glyph at 20 in the ink, or a tool's own logo filling it), 12 on, the
 * title in 17/22 semibold over the status in 13/18; then, 12 apart, the
 * body in 13/18, always three lines of room, the found sign-ins' rows, 56
 * each, and the foot, 44: the quiet words from the card's leading edge
 * (Skip, Later, Other; Cancel while it works) and the step's action
 * ([ChatAction]) last, to the trailing edge, spinning with one short word
 * while it works; or, once the step is the server's or over, one box in the
 * action's shape (the ink at 6%, 12% in the dark) with what it came to: a
 * spinner while it waits, a green check when done, a quiet dash when
 * skipped.
 *
 * The computer's card has its scene, the TV, in place of a glyph and with
 * no ground of its own; a label too long for one line takes two, never an
 * ellipsis.
 *
 * What the agent wrote for the body shows in full in place of the three
 * lines, its Markdown as the chat's bubbles draw it, in the card's type;
 * its links open and press nothing else.
 *
 * Every state is the same size (the width and the words decide it, never
 * the phase), so a step that finishes changes nothing around it: the
 * foot cross-fades in place. Rows that come or go open or close their room
 * ([growing], told to [onRest]). The earlier card of a step offered again
 * stays as it is, all it says at 55% on the same ground, its foot's box
 * saying "Continued below" beside a down arrow.
 */
@Composable
internal fun SetupStepCardView(
    card: SetupStepCard,
    ink: Color,
    onAction: (SetupStepAction) -> Unit,
    modifier: Modifier = Modifier,
    join: ChatJoin = ChatJoin(),
    onRest: (Int) -> Unit = {},
    onImport: (FoundSignIn) -> Unit = {},
) {
    val spec = SetupStepCardSpec
    val words = setupStepWords(card)
    val dark = HappyTheme.colors.dark
    val quiet = ink.copy(alpha = StartSpec.SECONDARY_ALPHA)
    val shown by animateFloatAsState(if (card.phase == SetupStepCard.Phase.Continued) spec.DIMMED else 1f, OnboardingMotion.swapping(), label = "dim")
    Column(
        modifier
            .cardWidth()
            .testTag(SetupStepCardTags.card(card.item))
            .agentBubble(chatShape(join), ink)
            .growing(onRest)
            // The ground stays a bubble's; what is on it dims.
            .alpha(shown)
            .padding(spec.padding),
        verticalArrangement = Arrangement.spacedBy(spec.band),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            StepTile(card.kind, ink, dark)
            Spacer(Modifier.width(spec.tileGap))
            Column(Modifier.weight(1f)) {
                // The agent's title, and the computer's, are never cut; the title is the same in every phase, so the card is one height.
                Text(words.title, style = spec.title, color = ink, maxLines = if (card.stacked || card.custom?.title != null) Int.MAX_VALUE else 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.testTag(SetupStepCardTags.TITLE))
                Text(words.status, style = spec.secondary, color = quiet, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.testTag(SetupStepCardTags.STATUS))
            }
        }
        val whole = card.stacked || card.custom?.body != null
        val markdown = card.custom?.bodyMarkdown
        if (markdown != null) StepMarkdown(markdown, quiet, spec.prose, Modifier.testTag(SetupStepCardTags.BODY))
        else if (words.body.isNotEmpty()) Text(
            words.body,
            style = spec.secondary,
            color = quiet,
            // The app's own: three lines of room whatever it says, so no card is taller than another. The agent's, and the computer's: all of it.
            minLines = if (whole) 1 else spec.BODY_LINES,
            maxLines = if (whole) Int.MAX_VALUE else spec.BODY_LINES,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.fillMaxWidth().testTag(SetupStepCardTags.BODY),
        )
        // The AI step: what was found on the person's own computers, between how it is done and its own actions.
        if (card.found.isNotEmpty() && card.phase != SetupStepCard.Phase.Continued) {
            Column(Modifier.fillMaxWidth().testTag(SetupStepCardTags.FOUND)) {
                card.found.forEachIndexed { index, found ->
                    androidx.compose.runtime.key(found.id) {
                        Box {
                            FoundSignInRow(found, ink, dark, enabled = card.open && card.acts, onImport = { onImport(found) })
                            // Between two rows, from the label on; it takes no room.
                            if (index > 0) Box(Modifier.padding(start = spec.rowMark + spec.tileGap).fillMaxWidth().height(hairline()).background(ink.copy(alpha = spec.LINE_ALPHA)))
                        }
                    }
                }
            }
        }
        // What the foot holds: the actions, or the result's box.
        val acting = card.phase == SetupStepCard.Phase.Pending || card.phase == SetupStepCard.Phase.Working
        val faces = rememberFootFaces(card, acting)
        if (card.stacked) ComputerFoot(acting, faces, ink, dark, onAction)
        else Crossfade(acting, animationSpec = OnboardingMotion.swapping(), label = "foot", modifier = Modifier.fillMaxWidth().height(footHeight()).testTag(SetupStepCardTags.FOOT)) { actions ->
            // The face going out keeps what it showed: the pill spinning beside Cancel, never the finished step's words.
            @Suppress("NAME_SHADOWING") val card = if (actions) faces.acting else faces.over
            @Suppress("NAME_SHADOWING") val words = setupStepWords(card)
            if (actions) {
                // The step's action last, at the trailing edge; the quiet words before it.
                Row(Modifier.fillMaxSize(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(spec.wordGap)) {
                    words.extra?.let { word -> QuietWord(word, quiet, SetupStepCardTags.SKIP) { onAction(SetupStepAction.Skip) } }
                    words.secondary?.let { word ->
                        QuietWord(word, quiet, SetupStepCardTags.SECONDARY, enabled = card.acts || words.secondaryAction == SetupStepAction.Skip) { onAction(words.secondaryAction) }
                    }
                    if (words.primary.isNotEmpty()) {
                        ChatAction(
                            title = words.primary,
                            ink = ink,
                            onClick = { onAction(SetupStepAction.Primary) },
                            modifier = Modifier.weight(1f).fillMaxHeight().testTag(SetupStepCardTags.PRIMARY),
                            // Never a dead control: spinning while the phone gets ready, Try again once that failed.
                            enabled = card.acts || card.trouble,
                            loading = card.phase == SetupStepCard.Phase.Working || !card.acts && !card.trouble,
                            loadingTitle = words.busy,
                        )
                    }
                }
            } else {
                StepResult(card.phase, words.result, ink, dark)
            }
        }
    }
}

/** The foot's height: [SetupStepCardSpec.foot], or two of its small lines at a larger text size. */
@Composable
private fun footHeight(): Dp = tallEnough(SetupStepCardSpec.foot, SetupStepCardSpec.secondary, SetupStepCardSpec.secondary)

/** A card's other way on, words only, as tall to press as its action. */
@Composable
private fun QuietWord(word: String, color: Color, tag: String, enabled: Boolean = true, onClick: () -> Unit) {
    Box(
        Modifier
            .fillMaxHeight()
            .alpha(if (enabled) 1f else 0.5f)
            .clickable(remember { MutableInteractionSource() }, indication = null, enabled = enabled, role = Role.Button, onClick = onClick)
            .testTag(tag),
        contentAlignment = Alignment.Center,
    ) { Text(word, style = SetupStepCardSpec.result, color = color, maxLines = 1) }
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

/** An older chat may ask for a computer. Its one local answer and its result occupy the same row. */
@Composable
private fun ComputerFoot(acting: Boolean, faces: FootFaces, ink: Color, dark: Boolean, onAction: (SetupStepAction) -> Unit) {
    val title = stringResource(R.string.cloud_chat_continue_here)
    Box(Modifier.fillMaxWidth().testTag(SetupStepCardTags.FOOT)) {
        ChatAction(title, ink, {}, Modifier.fillMaxWidth().keptRoom(), enabled = false)
        Crossfade(acting, Modifier.matchParentSize(), OnboardingMotion.swapping(), label = "foot") { actions ->
            if (actions) {
                ChatAction(
                    title, ink, { onAction(SetupStepAction.Skip) },
                    Modifier.fillMaxSize().testTag(SetupStepCardTags.PRIMARY),
                    enabled = faces.acting.phase == SetupStepCard.Phase.Pending,
                    loading = faces.acting.phase == SetupStepCard.Phase.Working,
                )
            } else {
                val over = faces.over
                StepResult(over.phase, setupStepWords(over).result, ink, dark, stacked = true)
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
 * A step that was over when its card first showed, as one line on the agent's side: what it came to, in the result's
 * own box as a card's ground (a green check with the server's words, a quiet dash and "Skipped"). Never the whole
 * card for something already done.
 */
@Composable
internal fun SetupStepResultLine(card: SetupStepCard, ink: Color, join: ChatJoin = ChatJoin(), modifier: Modifier = Modifier) {
    val words = setupStepWords(card)
    Box(modifier.cardWidth().height(footHeight()).testTag(SetupStepCardTags.card(card.item))) {
        StepResult(card.phase, words.result, ink, HappyTheme.colors.dark, bubble = chatShape(join))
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
 * What the step came to, in the foot's own box: the pills' shape, the ink faint, as the tile's; with
 * no card around it ([bubble]: its corners) the agent's bubbles' own ground. In a stacked
 * foot ([stacked]) it is the same 44 dp box, in the middle of the two actions' room, taller only for words that need lines.
 */
@Composable
private fun StepResult(phase: SetupStepCard.Phase, text: String, ink: Color, dark: Boolean, bubble: Shape? = null, stacked: Boolean = false) {
    val spec = SetupStepCardSpec
    val shape = bubble ?: RoundedCornerShape(spec.foot / 2)
    Row(
        Modifier
            .then(if (stacked) Modifier.fillMaxSize().wrapContentHeight() else Modifier.fillMaxSize())
            .testTag(SetupStepCardTags.RESULT)
            .then(if (bubble != null) Modifier.agentBubble(shape, ink) else Modifier.clip(shape).background(ink.copy(alpha = if (dark) 0.12f else 0.06f)))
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
            style = if (long) spec.secondary.copy(lineBreak = LineBreak.Heading) else spec.result,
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
 * One found sign-in on the AI step's card, [SetupStepCardSpec.row] tall in every state so nothing moves as it
 * turns: the provider's mark, "Claude Max on MacBook", and in the box at its end Import, spinning while it goes, then a green
 * check and Imported; one that failed says why under it, with Try again. A computer being looked on has a spinner and
 * says so; one with nothing found, a quiet dash.
 */
@Composable
internal fun FoundSignInRow(found: FoundSignIn, ink: Color, dark: Boolean, enabled: Boolean, onImport: () -> Unit) {
    val spec = SetupStepCardSpec
    val shape = RoundedCornerShape(spec.rowMarkRadius)
    // One width in every state, wider only where larger text needs it for "Imported".
    val end = with(LocalDensity.current) { maxOf(spec.rowEnd, spec.rowGlyph + 4.dp + spec.secondary.fontSize.toDp() * spec.ROW_END_TEXT) }
    Row(
        Modifier.fillMaxWidth().height(tallEnough(spec.row, spec.rowTitle, spec.secondary)).testTag(SetupStepCardTags.found(found.id)),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        when (found.state) {
            FoundSignIn.State.Looking, FoundSignIn.State.NoneFound -> Box(
                Modifier.size(spec.rowMark).clip(shape).background(neutralTile(ink)),
                contentAlignment = Alignment.Center,
            ) {
                if (found.state == FoundSignIn.State.Looking) {
                    CircularProgressIndicator(modifier = Modifier.size(spec.rowGlyph - 2.dp), color = ink.copy(alpha = 0.7f), strokeWidth = 2.dp)
                } else {
                    Icon(Ionicon.RemoveCircleOutline, spec.rowGlyph, ink.copy(alpha = 0.5f))
                }
            }
            else -> com.slopus.happy.ui.gates.AiMark(foundMark(found.provider), size = spec.rowMark, radius = spec.rowMarkRadius, glyph = spec.rowGlyph, ink = ink)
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
                style = if (quiet) spec.secondary else spec.rowTitle,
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
                    style = spec.secondary,
                    color = if (failed != null) HappyTheme.colors.textDestructive else ink.copy(alpha = StartSpec.SECONDARY_ALPHA),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        when (found.state) {
            FoundSignIn.State.Ready, FoundSignIn.State.Importing, is FoundSignIn.State.Failed -> {
                Spacer(Modifier.width(spec.rowEndGap))
                Box(Modifier.width(end), contentAlignment = Alignment.CenterEnd) {
                    ChatAction(
                        title = stringResource(if (found.state is FoundSignIn.State.Failed) R.string.team_server_try_again else R.string.cloud_chat_found_import),
                        ink = ink,
                        onClick = onImport,
                        // One width in every state (Import, importing, Try again): the title beside it never moves.
                        modifier = Modifier.fillMaxWidth().testTag(SetupStepCardTags.IMPORT),
                        enabled = enabled && found.state != FoundSignIn.State.Importing,
                        loading = found.state == FoundSignIn.State.Importing,
                        small = true,
                    )
                }
            }
            FoundSignIn.State.Imported -> {
                Spacer(Modifier.width(spec.rowEndGap))
                Row(Modifier.width(end), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.End) {
                    Icon(Ionicon.CheckmarkCircle, spec.rowGlyph, HappyTheme.colors.success)
                    Spacer(Modifier.width(4.dp))
                    Text(stringResource(R.string.cloud_chat_found_imported), style = spec.secondary, color = ink.copy(alpha = StartSpec.SECONDARY_ALPHA), maxLines = 1)
                }
            }
            else -> Unit
        }
    }
}

/** A step's picture on its tile: the tool's own logo, the computer's TV, else a glyph in the ink. */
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
    Box(Modifier.size(spec.tile).clip(shape).background(neutralTile(ink)), contentAlignment = Alignment.Center) {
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
 * The theme input, where the options go: a card ([agentBubble], [cardWidth]) of one row of equal cells, each a 52 disc
 * of the look (the system's split in two) with its name under it in 13/18, and the one on now ringed in the ink, 3
 * thick and 3 off; a tap tries a look at once. Under the card, as far as what the agent offers is from its words, the
 * action "Use Dark" on its leading edge, as wide as its label, keeps the look tried and answers with it.
 */
@Composable
internal fun ChatThemePicker(looks: List<ChatLook>, tried: String, ink: Color, onTry: (ChatLook) -> Unit, onPick: (ChatLook) -> Unit, modifier: Modifier = Modifier) {
    val spec = SetupStepCardSpec
    val current = looks.firstOrNull { it.id == tried } ?: looks.first()
    Column(modifier, verticalArrangement = Arrangement.spacedBy(OnboardingChatSpec.gapOffer)) {
        // The cards' own ground, opaque: glass let the gradient's bands show through behind the looks (Kirill's artefact).
        Row(Modifier.cardWidth().testTag(SetupStepCardTags.THEMES).agentBubble(chatShape(), ink).padding(spec.padding).selectableGroup()) {
            looks.forEach { look ->
                val on = look.id == current.id
                val ring by animateDpAsState(if (on) spec.ring else 0.dp, OnboardingMotion.swapping(), label = "ring")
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
                        look.label, style = spec.secondary.copy(fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal),
                        color = ink.copy(alpha = if (on) 1f else StartSpec.SECONDARY_ALPHA), maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center,
                    )
                }
            }
        }
        ChatAction(
            title = stringResource(R.string.cloud_chat_theme_use, current.label),
            ink = ink,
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
