package com.slopus.happy.ui.forms

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.VisibilityThreshold
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import com.slopus.happy.genui.Action
import com.slopus.happy.genui.BoxRole
import com.slopus.happy.genui.ButtonVariant
import com.slopus.happy.genui.Element
import com.slopus.happy.genui.RenderDocument
import com.slopus.happy.genui.Tone
import com.slopus.happy.ui.components.rememberReduceMotion
import com.slopus.happy.ui.conversation.ConversationComposerSpec
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.offset
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.chat.markdown.parseMarkdown
import com.slopus.happy.forms.AnsweredBy
import com.slopus.happy.forms.FormAction
import com.slopus.happy.forms.FormActionStyle
import com.slopus.happy.forms.FormCategory
import com.slopus.happy.forms.FormClock
import com.slopus.happy.forms.FormKind
import com.slopus.happy.forms.FormLook
import com.slopus.happy.forms.FormOutcome
import com.slopus.happy.forms.FormRef
import com.slopus.happy.forms.FormReply
import com.slopus.happy.forms.FormRequest
import com.slopus.happy.forms.FormSeverity
import com.slopus.happy.forms.FormSource
import com.slopus.happy.forms.FormStatus
import com.slopus.happy.forms.FormUrgency
import com.slopus.happy.forms.FormWire
import com.slopus.happy.forms.PendingSummary
import com.slopus.happy.forms.TimeoutAction
import com.slopus.happy.genui.FormAnswer
import com.slopus.happy.genui.FormState
import com.slopus.happy.genui.FormSubmission
import com.slopus.happy.genui.GenUiForm
import com.slopus.happy.genui.GenUiForms
import com.slopus.happy.ui.chat.DiffChunk
import com.slopus.happy.ui.chat.DiffSource
import com.slopus.happy.ui.chat.MarkdownView
import com.slopus.happy.ui.components.HappyTextField
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.ShimmerSpec
import com.slopus.happy.ui.components.ShimmerText
import com.slopus.happy.ui.connection.RowTile
import com.slopus.happy.ui.genui.FormDraft
import com.slopus.happy.ui.genui.GenUiFormHost
import com.slopus.happy.ui.genui.GenUiHost
import com.slopus.happy.ui.genui.GenUiState
import com.slopus.happy.ui.genui.GenUiView
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.util.Date

object FormTags {
    const val TRAY = "forms.tray"
    const val CARD = "forms.card"
    const val LABEL = "forms.card.label"
    const val PAGE = "forms.card.page"
    const val PREVIOUS = "forms.card.previous"
    const val NEXT = "forms.card.next"
    const val COUNTDOWN = "forms.card.countdown"
    const val CHANGES = "forms.card.changes"
    const val ACTION = "forms.card.action."
    const val SECRET = "forms.card.secret"
    const val SCROLL = "forms.card.scroll"
    const val RECORD = "forms.record"
    const val LIST_LABEL = "forms.list.label"
    const val LIST_BADGE = "forms.list.badge"

    fun card(id: String) = "$CARD.$id"
}

/**
 * The tray's one card (Steve, 2026-12-19: calm, one at a time): surfaceHigh
 * with a hairline in the composer's own edges and corners, 12 in. No frame colour, pill or stack: what a form
 * is reads from its top label alone.
 */
object FormSpec {
    val padding = 12.dp
    /** The card's most height, as a share of the chat less the keyboard; past it the middle scrolls. */
    const val MAX_SHARE = 0.55f
    val arrow = 28.dp
    val button = 36.dp
    /** Under this many milliseconds the countdown turns red: the only red the card has. */
    const val LAST_MS = 10_000L
    /** How far a swipe goes before it turns the page. */
    val swipe = 56.dp

    val label = happyTextStyle(fontSize = 12, lineHeight = 16, weight = FontWeight.Medium)
    val page = happyTextStyle(fontSize = 12, lineHeight = 16, weight = FontWeight.Medium).copy(fontFeatureSettings = "tnum")
    val title = happyTextStyle(fontSize = 15, lineHeight = 20, weight = FontWeight.SemiBold)
    val note = happyTextStyle(fontSize = 12, lineHeight = 16)
    val foot = happyTextStyle(fontSize = 12, lineHeight = 16).copy(fontFeatureSettings = "tnum")
    val link = happyTextStyle(fontSize = 13, lineHeight = 18, weight = FontWeight.Medium)
    val action = happyTextStyle(fontSize = 14, lineHeight = 18, weight = FontWeight.SemiBold)
    val recordTitle = happyTextStyle(fontSize = 13, lineHeight = 18, weight = FontWeight.Medium)
    val recordOutcome = happyTextStyle(fontSize = 12, lineHeight = 16)
}

object FormColors {
    /** A security form's one accent: its label's small glyph, in a muted red. */
    fun security(dark: Boolean) = RowTile.Red.ink(dark).copy(alpha = 0.85f)

    fun glyph(look: FormLook, kind: FormKind): Ionicon = when {
        look.security && kind == FormKind.Secret -> Ionicon.KeyOutline
        look.security -> Ionicon.ShieldCheckmarkOutline
        kind == FormKind.HandbookApply -> Ionicon.DocumentTextOutline
        look.category == FormCategory.Development -> Ionicon.CodeSlashOutline
        else -> Ionicon.ChatbubbleEllipsesOutline
    }
}

/** The wall clock the countdowns read; fixtures hold it still. */
val LocalFormClock = staticCompositionLocalOf<() -> Long> { System::currentTimeMillis }

/** Now, again each second while anything counts down. */
@Composable
private fun rememberNow(ticking: Boolean): Long {
    val clock = LocalFormClock.current
    val now by produceState(clock(), ticking, clock) {
        while (ticking) {
            value = clock()
            delay(1000 - value % 1000)
        }
    }
    return now
}

/**
 * One chat's tray: which form it shows, and each form's edits, kept while
 * the chat is open so paging away and back keeps what was typed. The shown
 * form is kept by its ID; once it is answered (gone from the list) the
 * form now in its place is shown, the next one, or the last when it was last.
 */
@Stable
class FormTrayState(val source: FormSource, start: Int = 0) {
    private val states = mutableStateMapOf<String, GenUiState>()
    private val secrets = mutableStateMapOf<String, String>()
    private var shownId by mutableStateOf<String?>(null)
    private var shownAt by mutableIntStateOf(start)

    fun state(formId: String): GenUiState = states.getOrPut(formId) { GenUiState() }

    fun secret(formId: String): String = secrets[formId].orEmpty()

    fun setSecret(formId: String, value: String) {
        secrets[formId] = value
    }

    fun index(forms: List<FormRequest>): Int =
        forms.indexOfFirst { it.id == shownId }.takeIf { it >= 0 } ?: shownAt.coerceIn(0, maxOf(0, forms.lastIndex))

    fun show(forms: List<FormRequest>, index: Int) {
        if (index !in forms.indices) return
        shownId = forms[index].id
        shownAt = index
    }
}

/**
 * The forms waiting in a chat, above its composer and never in the
 * transcript (which keeps one line per settled form, [FormRecordRow]):
 * one card at a time, in tray order ([com.slopus.happy.forms.FormOrder.tray]).
 * The card shares the composer's column, edges ([ConversationComposerSpec.inset])
 * and corners ([ConversationComposerSpec.cardShape]), and stands on the
 * composer's own top margin. With more than one form, "1 of 4" and ‹ › in
 * the card's corner, and a swipe, move between them.
 *
 * Motion (none with Remove animations, scaled with the system's animation
 * scale otherwise): the tray grows up out of the composer and fades in
 * when the first form arrives, and shrinks back into it with the last;
 * a new form slides in from the side it comes from, an answered one gives
 * way forwards, and the card's height follows on a spring.
 *
 * The card is never taller than [FormSpec.MAX_SHARE] of the chat (the
 * window less its bars and the keyboard); past that its middle scrolls and
 * its label, pager, buttons and foot stay put.
 */
@Composable
fun FormTray(forms: List<FormRequest>, tray: FormTrayState, modifier: Modifier = Modifier) {
    val reduce = rememberReduceMotion()
    // What the tray last showed, so it can leave with its card in place.
    var last by remember { mutableStateOf(forms) }
    if (forms.isNotEmpty()) last = forms
    AnimatedVisibility(
        forms.isNotEmpty(),
        modifier,
        enter = if (reduce) EnterTransition.None else expandVertically(spring(stiffness = Spring.StiffnessMediumLow), expandFrom = Alignment.Bottom) + fadeIn(tween(220, 60)),
        exit = if (reduce) ExitTransition.None else shrinkVertically(spring(stiffness = Spring.StiffnessMediumLow), shrinkTowards = Alignment.Bottom) + fadeOut(tween(160)),
    ) {
        val shown = last
        val index = tray.index(shown)
        SideEffect { tray.show(shown, index) }
        val now = rememberNow(shown.any { it.expiresAt != null })
        val density = LocalDensity.current
        val swipe = with(density) { FormSpec.swipe.toPx() }
        // The chat: the window less its bars and, while it is up, the keyboard.
        val window = LocalWindowInfo.current.containerSize.height
        val safe = WindowInsets.safeDrawing
        val cap = with(density) { ((window - safe.getTop(density) - safe.getBottom(density)).coerceAtLeast(0) * FormSpec.MAX_SHARE).toDp() }
        val order by rememberUpdatedState(shown)
        Box(
            Modifier
                .contentMaxWidth(LocalWindowLayout.current)
                .padding(horizontal = ConversationComposerSpec.inset)
                .pointerInput(Unit) {
                    var dragged = 0f
                    detectHorizontalDragGestures(
                        onDragStart = { dragged = 0f },
                        onDragEnd = {
                            val at = tray.index(order)
                            if (dragged < -swipe) tray.show(order, at + 1) else if (dragged > swipe) tray.show(order, at - 1)
                        },
                    ) { change, amount ->
                        dragged += amount
                        change.consume()
                    }
                }
                .testTag(FormTags.TRAY),
        ) {
            AnimatedContent(
                targetState = shown[index],
                contentKey = { it.id },
                contentAlignment = Alignment.BottomCenter,
                transitionSpec = {
                    if (reduce) {
                        EnterTransition.None togetherWith ExitTransition.None using SizeTransform(clip = false) { _, _ -> snap() }
                    } else {
                        // Forwards when the old form went (answered) or the new one is after it.
                        val from = order.indexOfFirst { it.id == initialState.id }
                        val to = order.indexOfFirst { it.id == targetState.id }
                        val dir = if (from < 0 || to > from) 1 else -1
                        val slide = spring(stiffness = Spring.StiffnessMediumLow, visibilityThreshold = IntOffset.VisibilityThreshold)
                        (slideInHorizontally(slide) { it * dir / 3 } + fadeIn(tween(220, 60))) togetherWith
                            (slideOutHorizontally(slide) { -it * dir / 3 } + fadeOut(tween(150))) using
                            SizeTransform(clip = false) { _, _ -> spring(stiffness = Spring.StiffnessMediumLow, visibilityThreshold = IntSize.VisibilityThreshold) }
                    }
                },
                label = "form",
            ) { form ->
                FormCard(form, tray, now, maxHeight = cap, page = order.indexOfFirst { it.id == form.id }.coerceAtLeast(0), pages = order.size, onPage = { tray.show(order, it) })
            }
        }
    }
}

/**
 * One form, calm: a line with its glyph and the server's top label
 * verbatim (a security form's glyph alone in a muted red; "Critical" or
 * "Urgent" are words of the label, never pills), "1 of 4" ‹ › at its end;
 * the title, the body (Markdown whose ```diff fences fold behind "Show
 * changes") and the fields, which scroll past [maxHeight]; then, pinned,
 * the buttons and, where it expires, the time left in plain figures, red
 * only in its last 10 s. A hairline over the buttons says there is more
 * above them. No word says who raised it (Steve): the only mark of the
 * server's own is the label's shield or key, which [FormLook] gives a
 * system form with `security` alone, so a model can't draw one.
 */
@Composable
fun FormCard(
    form: FormRequest,
    tray: FormTrayState,
    now: Long,
    modifier: Modifier = Modifier,
    maxHeight: Dp = Dp.Infinity,
    page: Int = 0,
    pages: Int = 1,
    onPage: (Int) -> Unit = {},
) {
    val colors = HappyTheme.colors
    val look = FormLook.of(form)
    val shape = ConversationComposerSpec.cardShape
    val left = FormClock.left(form, now)
    val answer = rememberFormAnswer(form, tray)
    val scroll = rememberScrollState()
    val inset = Modifier.padding(horizontal = FormSpec.padding)
    Column(
        modifier
            .fillMaxWidth()
            .heightIn(max = maxHeight)
            .testTag(FormTags.card(form.id))
            .clip(shape)
            .background(colors.surfaceHigh)
            .border(1.dp, colors.divider, shape),
    ) {
        Row(inset.padding(top = 6.dp).fillMaxWidth().heightIn(min = FormSpec.arrow), verticalAlignment = Alignment.CenterVertically) {
            Icon(FormColors.glyph(look, form.kind), 13.dp, if (look.security) FormColors.security(colors.dark) else colors.textSecondary)
            Spacer(Modifier.width(6.dp))
            Text(
                form.topLabel ?: fallbackLabel(look, form.kind),
                style = FormSpec.label,
                color = colors.textSecondary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f).semantics { heading() }.testTag(FormTags.LABEL),
            )
            if (pages > 1) Pager(page, pages, onPage)
        }
        Column(
            Modifier
                .weight(1f, fill = false)
                .verticalScroll(scroll)
                .then(inset)
                .padding(top = 4.dp)
                .testTag(FormTags.SCROLL),
        ) {
            Text(form.title, style = FormSpec.title, color = colors.text)
            form.bodyMarkdown?.takeIf { it.isNotBlank() }?.let { Body(form.id, it) }
            Spacer(Modifier.height(10.dp))
            when {
                // Nobody's answer is needed for an old handbook review.
                !form.canAnswer -> if (form.kind != FormKind.HandbookApply) Text(stringResource(R.string.forms_waiting_for), style = FormSpec.note, color = colors.textSecondary)
                left == 0L -> Text(stringResource(R.string.forms_expiring), style = FormSpec.note, color = colors.textSecondary)
                else -> answer.Fields()
            }
        }
        if (form.canAnswer && left != 0L && answer.actions.isNotEmpty()) {
            if (scroll.maxValue > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(colors.divider))
            answer.Actions(inset.padding(top = 10.dp))
        }
        if (left != null && left > 0) {
            Box(inset.fillMaxWidth().padding(top = 8.dp), contentAlignment = Alignment.CenterEnd) { Countdown(form, left) }
        }
        Spacer(Modifier.height(FormSpec.padding))
    }
}

/** "2 of 4" between ‹ and ›, each a 28 target, faint where there is nowhere to go. */
@Composable
private fun Pager(page: Int, pages: Int, onPage: (Int) -> Unit) {
    val colors = HappyTheme.colors
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.offset(x = 8.dp)) {
        PagerArrow(Ionicon.ChevronBack, page > 0, stringResource(R.string.forms_previous), FormTags.PREVIOUS) { onPage(page - 1) }
        Text(stringResource(R.string.forms_page, page + 1, pages), style = FormSpec.page, color = colors.textSecondary, modifier = Modifier.testTag(FormTags.PAGE))
        PagerArrow(Ionicon.ChevronForward, page < pages - 1, stringResource(R.string.forms_next), FormTags.NEXT) { onPage(page + 1) }
    }
}

@Composable
private fun PagerArrow(glyph: Ionicon, enabled: Boolean, said: String, tag: String, onClick: () -> Unit) {
    val colors = HappyTheme.colors
    Box(
        Modifier
            .size(FormSpec.arrow)
            .clip(CircleShape)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = said }
            .testTag(tag),
        contentAlignment = Alignment.Center,
    ) {
        Icon(glyph, 14.dp, colors.textSecondary.copy(alpha = if (enabled) 1f else 0.3f))
    }
}

/** The time left in plain figures with what happens then ("Denied in 1:42 if no one answers"); red in the last 10 s. */
@Composable
private fun Countdown(form: FormRequest, leftMs: Long) {
    val colors = HappyTheme.colors
    val time = FormClock.countdown(leftMs)
    val timeout = form.onTimeout
    val text = when (timeout?.action) {
        TimeoutAction.Deny -> stringResource(R.string.forms_deny_in, time)
        TimeoutAction.Cancel -> stringResource(R.string.forms_cancel_in, time)
        TimeoutAction.Default -> stringResource(R.string.forms_default_in, time, defaultWords(form, timeout.values))
        null -> stringResource(R.string.forms_time_left, time)
    }
    Text(
        text,
        style = FormSpec.foot,
        color = if (leftMs < FormSpec.LAST_MS) colors.textDestructive else colors.textSecondary,
        maxLines = 2,
        textAlign = TextAlign.End,
        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag(FormTags.COUNTDOWN),
    )
}

/** Markdown, each ```diff fence folded behind "Show changes" (with its +/− counts) and drawn as the chat's diff when opened. */
@Composable
private fun Body(formId: String, markdown: String) {
    val colors = HappyTheme.colors
    val parts = remember(markdown) { FormBody.split(markdown) }
    for ((i, part) in parts.withIndex()) {
        Spacer(Modifier.height(4.dp))
        when (part) {
            is FormBody.Part.Prose -> MarkdownView(remember(part.text) { parseMarkdown(part.text) }, modifier = Modifier.fillMaxWidth())
            is FormBody.Part.Diff -> Column(Modifier.fillMaxWidth()) {
                var open by rememberSaveable(formId, i) { mutableStateOf(false) }
                val (added, removed) = remember(part.patch) { FormBody.counts(part.patch) }
                Row(
                    Modifier
                        .clip(RoundedCornerShape(6.dp))
                        .clickable(role = Role.Button) { open = !open }
                        .padding(vertical = 4.dp)
                        .testTag(FormTags.CHANGES),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(stringResource(if (open) R.string.forms_hide_changes else R.string.forms_show_changes), style = FormSpec.link, color = colors.textLink)
                    Spacer(Modifier.width(6.dp))
                    Text("+$added −$removed", style = FormSpec.foot, color = colors.textSecondary)
                    Spacer(Modifier.width(2.dp))
                    Icon(if (open) Ionicon.ChevronUp else Ionicon.ChevronDown, 12.dp, colors.textLink)
                }
                AnimatedVisibility(open) {
                    Box(Modifier.fillMaxWidth().padding(top = 4.dp).clip(RoundedCornerShape(10.dp))) {
                        DiffChunk(DiffSource.Patch(part.patch), showLineNumbers = false)
                    }
                }
            }
        }
    }
}

/**
 * How the person answers one form, in two parts so the card can scroll the
 * first and pin the second: [Fields] (the document's inputs, or a secret's
 * write-only field) and [Actions] (the buttons). A document's own `submit`
 * buttons are taken out of it and drawn as [actions], pinned; each checks
 * the inputs as Gen UI's submit does and sends to [FormTrayState.source].
 */
@Stable
private class FormAnswering(val form: FormRequest, val tray: FormTrayState, val send: (String, JsonObject) -> Unit) {
    val draft get() = tray.state(form.id).form

    private val submits = form.document?.let(FormDocuments::submits).orEmpty()

    /**
     * The buttons: the form's actions, else its document's submits. An old
     * handbook review is only read and put away: its edits took effect by
     * themselves, so what applies them isn't offered.
     */
    val actions: List<FormAction> = form.actions.ifEmpty { submits }
        .filterNot { form.kind == FormKind.HandbookApply && (it.id == "apply" || it.style == FormActionStyle.Primary) }

    /** The document without the submits [actions] draws, and without any of a handbook review's. */
    val document = form.document?.let {
        FormDocuments.withoutSubmits(it, (if (form.kind == FormKind.HandbookApply) submits else actions).map { a -> a.id }.toSet())
    }

    fun press(action: String) {
        val doc = form.document
        if (doc == null || form.kind == FormKind.Secret) return send(action, JsonObject(emptyMap()))
        val inputs = GenUiForms.inputs(doc).map { it.second }
        val values = inputs.associate { it.name to (draft.values[it.name] ?: GenUiForms.initial(it)) }
        val errors = GenUiForms.check(inputs, values)
        draft.mark(errors, inputs.map { it.name })
        if (errors.isEmpty()) send(action, GenUiForms.values(inputs, values))
    }

    @Composable
    fun Fields() {
        val colors = HappyTheme.colors
        if (form.kind == FormKind.Secret) {
            HappyTextField(
                value = tray.secret(form.id),
                onValueChange = { tray.setSecret(form.id, it) },
                placeholder = stringResource(R.string.forms_secret_placeholder),
                textStyle = happyTextStyle(fontSize = 15, lineHeight = 20),
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp),
                minHeight = 44.dp,
                cornerRadius = 10.dp,
                singleLine = true,
                visualTransformation = PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                modifier = Modifier.fillMaxWidth().border(1.dp, colors.divider, RoundedCornerShape(10.dp)).testTag(FormTags.SECRET),
            )
            Spacer(Modifier.height(4.dp))
            Text(stringResource(R.string.forms_secret_note), style = FormSpec.note, color = colors.textSecondary)
            return
        }
        val doc = document ?: return
        if (!doc.drawable) return
        val state = tray.state(form.id)
        val open = GenUiForm("wait", FormState.Open, form.expiresAt, null)
        val host = remember(form.id, doc) {
            GenUiHost(form = GenUiFormHost(form = { open }, served = { true }, send = { element, values, _ -> send(element, values) }))
        }
        GenUiView(doc, host = host, state = state, inset = 0.dp)
    }

    @OptIn(ExperimentalLayoutApi::class)
    @Composable
    fun Actions(modifier: Modifier) {
        val colors = HappyTheme.colors
        val draft = draft
        Column(modifier.fillMaxWidth()) {
            FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                // The primary action last, at the end where the thumb is: Deny, then Approve.
                for (action in actions.sortedBy { if (it.style == FormActionStyle.Primary) 1 else 0 }) {
                    val needsSecret = form.kind == FormKind.Secret && action.style == FormActionStyle.Primary
                    ActionButton(
                        action,
                        sending = draft.sending == action.id,
                        enabled = draft.sending == null && (!needsSecret || tray.secret(form.id).isNotBlank()),
                    ) { press(action.id) }
                }
            }
            draft.failure?.let { failure ->
                Spacer(Modifier.height(6.dp))
                Text(failure, style = FormSpec.note, color = colors.textDestructive)
            }
        }
    }
}

@Composable
private fun rememberFormAnswer(form: FormRequest, tray: FormTrayState): FormAnswering {
    val scope = rememberCoroutineScope()
    val couldNotSend = stringResource(R.string.forms_send_failed)
    return remember(form, tray) {
        lateinit var answering: FormAnswering
        answering = FormAnswering(form, tray) { action, values ->
            val draft = answering.draft
            if (draft.sending == null) {
                val order = form.document?.let { d -> GenUiForms.inputs(d).map { it.second.name } }.orEmpty()
                val answerId = draft.idFor(JsonObject(mapOf("element" to JsonPrimitive(action), "values" to values)))
                draft.begin(action)
                scope.launch {
                    val secret = tray.secret(form.id).takeIf { form.kind == FormKind.Secret && it.isNotEmpty() }
                    var reply: FormReply = FormReply.Retry
                    for (attempt in 0 until 3) {
                        if (attempt > 0) delay(500L shl attempt)
                        reply = try {
                            tray.source.answer(form.id, answerId, action, values, secret)
                        } catch (e: CancellationException) {
                            throw e
                        } catch (_: Exception) {
                            FormReply.Retry
                        }
                        if (reply != FormReply.Retry) break
                    }
                    if (reply is FormReply.Taken) tray.setSecret(form.id, "")
                    draft.settle(reply.toAnswer(action, values), order, couldNotSend)
                }
            }
        }
        answering
    }
}

/** A form's document as the tray draws it: its `submit` buttons lifted out, to be pinned under it. */
object FormDocuments {
    fun submits(document: RenderDocument): List<FormAction> = document.elements.mapNotNull { (key, e) ->
        (e as? Element.Button)?.takeIf { it.action is Action.Submit }?.let {
            FormAction(
                key, it.label,
                when {
                    it.variant == ButtonVariant.Primary -> FormActionStyle.Primary
                    it.tone == Tone.Danger || it.tone == Tone.Red -> FormActionStyle.Destructive
                    else -> FormActionStyle.Secondary
                },
            )
        }
    }

    /** [document] without the submit buttons named [ids], and any actions row they leave empty. */
    fun withoutSubmits(document: RenderDocument, ids: Set<String>): RenderDocument {
        val drop = document.elements.filter { (key, e) -> key in ids && e is Element.Button && e.action is Action.Submit }.keys
        if (drop.isEmpty()) return document
        fun prune(elements: Map<String, Element>, gone: Set<String>) =
            (elements - gone).mapValues { (_, e) -> if (e is Element.Box) e.copy(children = e.children - gone) else e }
        val kept = prune(document.elements, drop)
        val empty = kept.filter { (_, e) -> e is Element.Box && e.role == BoxRole.Actions && e.children.isEmpty() }.keys
        return document.copy(elements = prune(kept, empty))
    }
}

/** A button: the primary filled in the app's ink, any other on a hairline; no red. */
@Composable
private fun ActionButton(action: FormAction, sending: Boolean, enabled: Boolean, onClick: () -> Unit) {
    val colors = HappyTheme.colors
    val shape = RoundedCornerShape(FormSpec.button / 2)
    val primary = action.style == FormActionStyle.Primary
    val ground = if (primary) colors.button.primaryBackground else Color.Transparent
    val ink = if (primary) colors.button.primaryTint else colors.text
    Box(
        Modifier
            .testTag(FormTags.ACTION + action.id)
            .heightIn(min = FormSpec.button)
            .clip(shape)
            .background(if (enabled || sending) ground else ground.copy(alpha = ground.alpha * 0.4f))
            .border(1.dp, if (primary) Color.Transparent else colors.divider, shape)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 16.dp),
        contentAlignment = Alignment.Center,
    ) {
        ShimmerText(
            action.label,
            style = FormSpec.action,
            baseColor = ShimmerSpec.rest(ink, ground),
            highlightColor = ink,
            shimmering = sending,
            stillColor = if (enabled || sending) ink else ink.copy(alpha = 0.45f),
        )
    }
}

private fun FormReply.toAnswer(action: String, values: JsonObject): FormAnswer {
    val submitted = GenUiForm("wait", FormState.Submitted, null, FormSubmission(action, values, null, null))
    return when (this) {
        is FormReply.Taken -> FormAnswer.Taken(submitted)
        is FormReply.Closed -> FormAnswer.Closed(submitted.copy(state = if (form?.status == FormStatus.Expired) FormState.Expired else FormState.Submitted))
        is FormReply.Invalid -> FormAnswer.Invalid(fields, error)
        is FormReply.Refused -> FormAnswer.Refused(error)
        FormReply.Retry -> FormAnswer.Retry
    }
}

@Composable
private fun fallbackLabel(look: FormLook, kind: FormKind): String {
    val category = stringResource(
        when (look.category) {
            FormCategory.Security -> R.string.forms_category_security
            FormCategory.Development -> R.string.forms_category_development
            FormCategory.General -> R.string.forms_category_general
        },
    )
    val need = stringResource(
        when (kind) {
            FormKind.Question, FormKind.Form -> R.string.forms_kind_question
            FormKind.Permission -> R.string.forms_kind_permission
            FormKind.JoinComputer, FormKind.Purchase -> R.string.forms_kind_join_computer
            FormKind.HandbookApply -> R.string.handbook_title
            FormKind.Secret -> R.string.forms_kind_secret
            else -> R.string.forms_kind_other
        },
    )
    return "$category · $need"
}

/** A timeout's default answer in words: the option's label where the document has one, else the value. */
private fun defaultWords(form: FormRequest, values: JsonObject?): String {
    val value = values?.values?.firstOrNull()?.let { (it as? JsonPrimitive)?.content ?: it.toString() }.orEmpty()
    val option = form.document?.let { d -> GenUiForms.inputs(d).flatMap { it.second.options }.firstOrNull { it.value == value } }
    return option?.label ?: value
}

/**
 * A settled form in the transcript, one compact block where the tool
 * call's line is: its status glyph, the form's title (a system form's
 * with Happy's shield), and how it ended under it, "Approved by Steve ·
 * 3:41 PM · iPhone", "Expired — denied automatically". From the form
 * itself where the phone has it, else from the call's `formRef`.
 */
@Composable
fun FormRecordRow(form: FormRequest?, ref: FormRef?, modifier: Modifier = Modifier) {
    val colors = HappyTheme.colors
    val title = form?.title ?: ref?.title ?: return
    val status = form?.status ?: ref?.status ?: FormStatus.Pending
    // Without the form (another device answered it, or the tray hasn't read it), the call's own projection says how it ended.
    val outcomeKind = form?.outcome ?: ref?.outcome?.let(FormWire::outcome)
    val outcome = form?.let { outcomeWords(it) } ?: when (outcomeKind) {
        FormOutcome.Approved, FormOutcome.Denied, FormOutcome.Applied, FormOutcome.Dismissed -> stringResource(pastTense(outcomeKind))
        else -> statusWords(status, null)
    }
    val (glyph, ink) = when {
        outcomeKind == FormOutcome.Approved || outcomeKind == FormOutcome.Applied -> Ionicon.CheckmarkCircle to colors.success
        outcomeKind == FormOutcome.Denied || outcomeKind == FormOutcome.Dismissed -> Ionicon.CloseCircle to colors.textSecondary
        status == FormStatus.Answered -> Ionicon.CheckmarkCircleOutline to colors.textSecondary
        status == FormStatus.Expired -> Ionicon.TimeOutline to colors.textSecondary
        status == FormStatus.Pending -> Ionicon.HourglassOutline to colors.textSecondary
        else -> Ionicon.RemoveCircleOutline to colors.textSecondary
    }
    val trusted = form?.let { FormLook.of(it).trusted } == true
    Row(
        modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 6.dp)
            .testTag(FormTags.RECORD),
        verticalAlignment = Alignment.Top,
    ) {
        Box(Modifier.size(18.dp), contentAlignment = Alignment.Center) { Icon(glyph, 16.dp, ink) }
        Spacer(Modifier.width(8.dp))
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (trusted) {
                    Icon(Ionicon.ShieldCheckmarkOutline, 12.dp, colors.textSecondary)
                    Spacer(Modifier.width(4.dp))
                }
                Text(title, style = FormSpec.recordTitle, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Text(outcome, style = FormSpec.recordOutcome, color = colors.textSecondary)
        }
    }
}

@Composable
private fun outcomeWords(form: FormRequest): String {
    val response = form.response
    return when {
        form.status == FormStatus.Answered && response != null && response.by == AnsweredBy.Person -> {
            val did = stringResource(pastTense(form.outcome))
            val who = response.answeredBy?.name ?: "—"
            val context = LocalContext.current
            val time = remember(response.answeredAt) { android.text.format.DateFormat.getTimeFormat(context).format(Date(response.answeredAt)) }
            val device = response.device?.let { deviceWords(it.platform) }
            if (device != null) stringResource(R.string.forms_record_answered, did, who, time, device)
            else stringResource(R.string.forms_record_answered_no_device, did, who, time)
        }
        form.status == FormStatus.Expired || response?.by == AnsweredBy.Timeout -> when (form.onTimeout?.action ?: response?.action?.takeIf { it == "deny" }?.let { TimeoutAction.Deny }) {
            TimeoutAction.Deny -> stringResource(R.string.forms_record_expired_deny)
            TimeoutAction.Cancel -> stringResource(R.string.forms_record_expired_cancel)
            TimeoutAction.Default -> stringResource(R.string.forms_record_expired_default, defaultWords(form, form.onTimeout?.values ?: response?.values))
            null -> stringResource(R.string.forms_record_expired)
        }
        else -> statusWords(form.status, form.resolution)
    }
}

@Composable
private fun statusWords(status: FormStatus, reason: String?): String {
    val word = stringResource(
        when (status) {
            FormStatus.Answered -> R.string.forms_record_answer
            FormStatus.Expired -> R.string.forms_record_expired
            FormStatus.Superseded -> R.string.forms_record_superseded
            // Its card waits in the tray; the line only says so.
            FormStatus.Pending -> R.string.forms_record_pending
            else -> R.string.forms_record_canceled
        },
    )
    return if (reason.isNullOrBlank()) word else "$word — $reason"
}

/** The record's verb, from the server's [FormOutcome]: never guessed from a button. */
private fun pastTense(outcome: FormOutcome?): Int = when (outcome) {
    FormOutcome.Approved -> R.string.forms_action_approved
    FormOutcome.Denied -> R.string.forms_action_denied
    FormOutcome.Applied -> R.string.forms_action_applied
    FormOutcome.Dismissed -> R.string.forms_action_dismissed
    else -> R.string.forms_record_answer
}

@Composable
private fun deviceWords(platform: String): String? = when (platform) {
    "ios" -> stringResource(R.string.forms_device_ios)
    "android" -> stringResource(R.string.forms_device_android)
    "desktop" -> stringResource(R.string.forms_device_desktop)
    "web" -> stringResource(R.string.forms_device_web)
    else -> null
}

/**
 * A chat's forms in the chat list, quiet: the server's top label verbatim
 * under the title in textSecondary, a small glyph before it (a shield only
 * where the summary says security), and the count at the row's end. No red.
 */
@Composable
fun FormListLabel(summary: PendingSummary, modifier: Modifier = Modifier) {
    val colors = HappyTheme.colors
    val text = summary.topLabel ?: stringResource(if (summary.security) R.string.forms_list_security else R.string.forms_list_general)
    Row(modifier.testTag(FormTags.LIST_LABEL), verticalAlignment = Alignment.CenterVertically) {
        Icon(if (summary.security) Ionicon.ShieldCheckmarkOutline else Ionicon.ChatbubbleEllipsesOutline, 12.dp, colors.textSecondary)
        Spacer(Modifier.width(4.dp))
        Text(text, style = happyTextStyle(fontSize = 13, lineHeight = 18), color = colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** How many forms wait: a small neutral pill. */
@Composable
fun FormListBadge(summary: PendingSummary, modifier: Modifier = Modifier, size: Dp = 20.dp) {
    val colors = HappyTheme.colors
    Box(
        modifier
            .testTag(FormTags.LIST_BADGE)
            .heightIn(min = size)
            .widthIn(min = size)
            .clip(RoundedCornerShape(50))
            .background(colors.text.copy(alpha = if (colors.dark) 0.16f else 0.08f))
            .padding(horizontal = 6.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(summary.count.toString(), style = happyTextStyle(fontSize = 12, lineHeight = 16, weight = FontWeight.Medium).copy(fontFeatureSettings = "tnum"), color = colors.textSecondary)
    }
}

/** A form body's parts: Markdown, and the ```diff fences between it. */
object FormBody {
    sealed interface Part {
        data class Prose(val text: String) : Part
        data class Diff(val patch: String) : Part
    }

    private val FENCE = Regex("```diff\\n(.*?)\\n```", RegexOption.DOT_MATCHES_ALL)

    fun split(markdown: String): List<Part> {
        val parts = ArrayList<Part>()
        var at = 0
        for (m in FENCE.findAll(markdown)) {
            markdown.substring(at, m.range.first).trim().takeIf { it.isNotEmpty() }?.let { parts += Part.Prose(it) }
            parts += Part.Diff(m.groupValues[1])
            at = m.range.last + 1
        }
        markdown.substring(at).trim().takeIf { it.isNotEmpty() }?.let { parts += Part.Prose(it) }
        return parts
    }

    /** A patch's added and removed lines, file headers left out. */
    fun counts(patch: String): Pair<Int, Int> {
        val lines = patch.lines()
        return lines.count { it.startsWith("+") && !it.startsWith("+++") } to lines.count { it.startsWith("-") && !it.startsWith("---") }
    }
}
