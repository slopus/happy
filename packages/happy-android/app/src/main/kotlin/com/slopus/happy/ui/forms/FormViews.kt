package com.slopus.happy.ui.forms

import androidx.compose.animation.AnimatedVisibility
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
import com.slopus.happy.forms.FormRef
import com.slopus.happy.forms.FormReply
import com.slopus.happy.forms.FormRequest
import com.slopus.happy.forms.FormSeverity
import com.slopus.happy.forms.FormSource
import com.slopus.happy.forms.FormStatus
import com.slopus.happy.forms.FormUrgency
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
import com.slopus.happy.ui.home.BlockedDotColor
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
    const val TRAY_HEADER = "forms.tray.header"
    const val TRAY_TOGGLE = "forms.tray.toggle"
    const val CARD = "forms.card"
    const val ORIGIN = "forms.card.origin"
    const val LABEL = "forms.card.label"
    const val COUNTDOWN = "forms.card.countdown"
    const val BLOCKED = "forms.card.blocked"
    const val ACTION = "forms.card.action."
    const val SECRET = "forms.card.secret"
    const val RECORD = "forms.record"
    const val LIST_LABEL = "forms.list.label"
    const val LIST_BADGE = "forms.list.badge"

    fun card(id: String) = "$CARD.$id"
}

/**
 * The tray and card measures. The card is a surfaceHigh block, radius 16,
 * 12 in; a security card has a 1.5 security-red outline and its header on
 * a 10% red band, every other card a hairline. 8 between cards; behind a
 * collapsed tray's first card, up to two 6 slivers, each 8 narrower a side.
 */
object FormSpec {
    val trayMargin = 8.dp
    val radius = 16.dp
    val padding = 12.dp
    val gap = 8.dp
    val sliver = 6.dp
    val sliverInset = 8.dp
    val tile = 22.dp
    val tileGlyph = 13.dp
    val pillHeight = 20.dp
    val button = 40.dp
    /** Up to this share of the screen, then the tray scrolls inside. */
    const val MAX_SHARE = 0.55f

    val label = happyTextStyle(fontSize = 12, lineHeight = 16, weight = FontWeight.SemiBold)
    val pill = happyTextStyle(fontSize = 11, lineHeight = 14, weight = FontWeight.SemiBold)
    val countdown = happyTextStyle(fontSize = 12, lineHeight = 16, weight = FontWeight.SemiBold).copy(fontFeatureSettings = "tnum")
    val title = happyTextStyle(fontSize = 16, lineHeight = 21, weight = FontWeight.SemiBold)
    val note = happyTextStyle(fontSize = 12, lineHeight = 16)
    val blocked = happyTextStyle(fontSize = 13, lineHeight = 18, weight = FontWeight.Medium)
    val action = happyTextStyle(fontSize = 15, lineHeight = 20, weight = FontWeight.SemiBold)
    val header = happyTextStyle(fontSize = 13, lineHeight = 18, weight = FontWeight.SemiBold)
    val recordTitle = happyTextStyle(fontSize = 13, lineHeight = 18, weight = FontWeight.Medium)
    val recordOutcome = happyTextStyle(fontSize = 12, lineHeight = 16)
}

/** The colours a form's look is drawn in: its category's ink and tile, and the security red's outline. */
object FormColors {
    fun tile(category: FormCategory): RowTile = when (category) {
        FormCategory.Security -> RowTile.Red
        FormCategory.Development -> RowTile.Indigo
        FormCategory.General -> RowTile.Blue
    }

    fun glyph(look: FormLook, kind: FormKind): Ionicon = when {
        look.security && kind == FormKind.Secret -> Ionicon.KeyOutline
        look.security -> Ionicon.ShieldCheckmarkOutline
        kind == FormKind.HandbookApply -> Ionicon.DocumentTextOutline
        look.category == FormCategory.Development -> Ionicon.CodeSlashOutline
        kind == FormKind.Secret -> Ionicon.KeyOutline
        else -> Ionicon.ChatbubbleEllipsesOutline
    }

    fun security(dark: Boolean) = RowTile.Red.ink(dark)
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
 * What one tray answers through: [source] and each form's edits, kept for
 * as long as the chat is open so collapsing the tray or a card scrolled
 * away keeps what was typed.
 */
@Stable
class FormTrayState(val source: FormSource) {
    private val states = mutableStateMapOf<String, GenUiState>()
    private val secrets = mutableStateMapOf<String, String>()
    var expanded by mutableStateOf(false)

    fun state(formId: String): GenUiState = states.getOrPut(formId) { GenUiState() }

    fun secret(formId: String): String = secrets[formId].orEmpty()

    fun setSecret(formId: String, value: String) {
        secrets[formId] = value
    }
}

/**
 * The forms waiting in a chat, above its composer and never in the
 * transcript (the transcript keeps one line per form once it is settled,
 * [FormRecordRow]). The most urgent first ([com.slopus.happy.forms.FormOrder.tray]).
 * One form is its card alone. More are the first card with up to two
 * slivers behind it and a header over it: "3 waiting" and Show all, which
 * lays every card out, the tray scrolling inside past [FormSpec.MAX_SHARE]
 * of the screen, and Collapse. 8 from the sides and over the composer, in
 * the composer's column.
 */
@Composable
fun FormTray(forms: List<FormRequest>, tray: FormTrayState, modifier: Modifier = Modifier) {
    AnimatedVisibility(forms.isNotEmpty(), enter = expandVertically() + fadeIn(), exit = shrinkVertically() + fadeOut()) {
        val shown = remember(forms) { forms }.ifEmpty { return@AnimatedVisibility }
        val now = rememberNow(shown.any { it.expiresAt != null })
        val maxHeight = LocalConfiguration.current.screenHeightDp.dp * FormSpec.MAX_SHARE
        Column(
            modifier
                .contentMaxWidth(LocalWindowLayout.current)
                .padding(horizontal = FormSpec.trayMargin)
                .padding(bottom = FormSpec.trayMargin)
                .animateContentSize()
                .testTag(FormTags.TRAY),
        ) {
            if (shown.size > 1) TrayHeader(shown, tray)
            val expanded = tray.expanded && shown.size > 1
            Column(
                Modifier.heightIn(max = maxHeight).verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(FormSpec.gap),
            ) {
                if (expanded) {
                    for (form in shown) FormCard(form, tray, now)
                } else {
                    FormCard(shown.first(), tray, now)
                }
            }
            if (!expanded) Slivers(shown.size - 1)
        }
    }
}

@Composable
private fun TrayHeader(forms: List<FormRequest>, tray: FormTrayState) {
    val colors = HappyTheme.colors
    val security = forms.any { FormLook.of(it).security }
    val waiting = com.slopus.happy.text.pluralResource(R.plurals.forms_waiting, forms.size, forms.size)
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 32.dp)
            .clip(RoundedCornerShape(10.dp))
            .clickable(role = Role.Button) { tray.expanded = !tray.expanded }
            .padding(horizontal = 4.dp)
            .testTag(FormTags.TRAY_HEADER),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(8.dp).clip(CircleShape).background(if (security) FormColors.security(colors.dark) else BlockedDotColor))
        Spacer(Modifier.width(8.dp))
        Text(waiting, style = FormSpec.header, color = colors.text, modifier = Modifier.weight(1f))
        Text(
            stringResource(if (tray.expanded) R.string.forms_collapse else R.string.forms_show_all),
            style = FormSpec.header, color = colors.textLink, modifier = Modifier.testTag(FormTags.TRAY_TOGGLE),
        )
        Spacer(Modifier.width(2.dp))
        Icon(if (tray.expanded) Ionicon.ChevronDown else Ionicon.ChevronUp, 14.dp, colors.textLink)
    }
    Spacer(Modifier.height(4.dp))
}

/** The cards under the first, told by their edges: one sliver each, at most two, each narrower than the one above. */
@Composable
private fun Slivers(behind: Int) {
    val colors = HappyTheme.colors
    for (i in 1..minOf(behind, 2)) {
        Box(
            Modifier
                .fillMaxWidth()
                .padding(horizontal = FormSpec.sliverInset * i)
                .height(FormSpec.sliver)
                .clip(RoundedCornerShape(bottomStart = 10.dp, bottomEnd = 10.dp))
                .background(if (colors.dark) colors.surfaceHighest.copy(alpha = 1f - 0.3f * i) else colors.surfaceHighest.copy(alpha = 1f - 0.25f * i))
                .border(0.5.dp, colors.divider, RoundedCornerShape(bottomStart = 10.dp, bottomEnd = 10.dp)),
        )
    }
}

/**
 * One form. Its header: the category's tile and glyph, the server's top
 * label verbatim, and who raised it, "Happy · Verified" on a solid pill
 * for a system form, "Agent" on an outlined one for any other, so a
 * model's words never pass for Happy's own. A security form (system and
 * `security` only, [FormLook]) is outlined and banded in red. Then
 * Critical, Urgent or Low priority, and the time left (red in its last
 * 30 s); what is blocked; the title; the body, Markdown with ```diff
 * fences drawn as the chat's diff; the document's fields and buttons
 * (or the actions alone, and a write-only field for a secret); and what
 * happens if no one answers.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun FormCard(form: FormRequest, tray: FormTrayState, now: Long, modifier: Modifier = Modifier) {
    val colors = HappyTheme.colors
    val look = FormLook.of(form)
    val tile = FormColors.tile(look.category)
    val red = FormColors.security(colors.dark)
    val shape = RoundedCornerShape(FormSpec.radius)
    val left = FormClock.left(form, now)
    Column(
        modifier
            .fillMaxWidth()
            .testTag(FormTags.card(form.id))
            .clip(shape)
            .background(colors.surfaceHigh)
            .border(if (look.security) 1.5.dp else 1.dp, if (look.security) red else colors.divider, shape),
    ) {
        // The header: its band only on a security form.
        Row(
            Modifier
                .fillMaxWidth()
                .background(if (look.security) red.copy(alpha = if (colors.dark) 0.18f else 0.08f) else Color.Transparent)
                .padding(horizontal = FormSpec.padding, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.size(FormSpec.tile).clip(RoundedCornerShape(6.dp)).background(tile.fill(colors.dark)), contentAlignment = Alignment.Center) {
                Icon(FormColors.glyph(look, form.kind), FormSpec.tileGlyph, tile.ink(colors.dark))
            }
            Spacer(Modifier.width(8.dp))
            Text(
                form.topLabel ?: fallbackLabel(look, form.kind),
                style = FormSpec.label,
                color = if (look.security) red else tile.ink(colors.dark),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f).semantics { heading() }.testTag(FormTags.LABEL),
            )
            Spacer(Modifier.width(8.dp))
            OriginBadge(look.trusted)
        }
        Column(Modifier.padding(start = FormSpec.padding, end = FormSpec.padding, bottom = FormSpec.padding, top = 4.dp)) {
            val pills = form.severity != FormSeverity.Normal || form.urgency == FormUrgency.Urgent || left != null
            if (pills) {
                Row(Modifier.fillMaxWidth().padding(bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    FlowRow(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        // Critical's red is a system form's alone; an agent's says it in the neutral pill.
                        if (form.severity == FormSeverity.Critical) Pill(stringResource(R.string.forms_severity_critical), if (look.critical) red else colors.textSecondary, solid = look.critical)
                        if (form.urgency == FormUrgency.Urgent) Pill(stringResource(R.string.forms_urgent), BlockedDotColor, solid = false)
                        if (form.severity == FormSeverity.Low) Pill(stringResource(R.string.forms_severity_low), colors.textSecondary, solid = false)
                    }
                    if (left != null) Countdown(left)
                }
            }
            if (form.blocking) Blocked(form, look)
            Text(form.title, style = FormSpec.title, color = colors.text, modifier = Modifier.padding(top = 2.dp))
            form.bodyMarkdown?.takeIf { it.isNotBlank() }?.let { Body(it) }
            Spacer(Modifier.height(10.dp))
            if (!form.canAnswer) {
                Text(stringResource(R.string.forms_waiting_for), style = FormSpec.note, color = colors.textSecondary)
            } else if (left == 0L) {
                Text(stringResource(R.string.forms_expiring), style = FormSpec.note, color = colors.textSecondary)
            } else {
                Answer(form, tray)
            }
            timeoutNote(form)?.let { note ->
                Spacer(Modifier.height(8.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Ionicon.TimeOutline, 12.dp, colors.textSecondary)
                    Spacer(Modifier.width(4.dp))
                    Text(note, style = FormSpec.note, color = colors.textSecondary)
                }
            }
        }
    }
}

/** Who raised the form: Happy's own on a solid pill with its shield, an agent's outlined, never alike. */
@Composable
fun OriginBadge(trusted: Boolean, modifier: Modifier = Modifier) {
    val colors = HappyTheme.colors
    val shape = RoundedCornerShape(50)
    if (trusted) {
        val happy = stringResource(R.string.forms_origin_happy)
        val verified = stringResource(R.string.forms_origin_verified)
        Row(
            modifier
                .testTag(FormTags.ORIGIN)
                .semantics(mergeDescendants = true) { contentDescription = "$happy, $verified" }
                .height(FormSpec.pillHeight)
                .clip(shape)
                .background(colors.text)
                .padding(horizontal = 7.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Ionicon.ShieldCheckmarkOutline, 12.dp, colors.surface)
            Spacer(Modifier.width(4.dp))
            Text("$happy · $verified", style = FormSpec.pill, color = colors.surface, maxLines = 1)
        }
    } else {
        Row(
            modifier
                .testTag(FormTags.ORIGIN)
                .height(FormSpec.pillHeight)
                .border(1.dp, colors.divider, shape)
                .padding(horizontal = 7.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Ionicon.SparklesOutline, 11.dp, colors.textSecondary)
            Spacer(Modifier.width(4.dp))
            Text(stringResource(R.string.forms_origin_agent), style = FormSpec.pill, color = colors.textSecondary, maxLines = 1)
        }
    }
}

@Composable
private fun Pill(text: String, ink: Color, solid: Boolean) {
    val shape = RoundedCornerShape(50)
    Box(
        Modifier
            .height(FormSpec.pillHeight)
            .clip(shape)
            .background(if (solid) ink else ink.copy(alpha = 0.12f))
            .padding(horizontal = 7.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(text, style = FormSpec.pill, color = if (solid) Color.White else ink, maxLines = 1)
    }
}

/** The time left, ticking; red in its last 30 s. TalkBack hears it as "1:42 left to answer", politely. */
@Composable
private fun Countdown(leftMs: Long) {
    val colors = HappyTheme.colors
    val close = leftMs < FormClock.CLOSE_MS
    val ink = if (close) FormColors.security(colors.dark) else colors.textSecondary
    val said = if (leftMs == 0L) stringResource(R.string.forms_time_up) else stringResource(R.string.forms_time_left, FormClock.countdown(leftMs))
    Row(
        Modifier
            .testTag(FormTags.COUNTDOWN)
            .semantics(mergeDescendants = true) { contentDescription = said; liveRegion = LiveRegionMode.Polite }
            .height(FormSpec.pillHeight)
            .clip(RoundedCornerShape(50))
            .background(ink.copy(alpha = 0.12f))
            .padding(horizontal = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Ionicon.TimerOutline, 12.dp, ink)
        Spacer(Modifier.width(4.dp))
        Text(FormClock.countdown(leftMs), style = FormSpec.countdown, color = ink)
    }
}

/**
 * What waits on the answer. A system form names the action it holds
 * ("Action blocked: join private computer “core”", from its server
 * action) on a warning band with a lock; an agent's only says the agent
 * waits, on a quiet one: no model can claim to hold something of Happy's.
 */
@Composable
private fun Blocked(form: FormRequest, look: FormLook) {
    val colors = HappyTheme.colors
    val ink = if (look.trusted) BlockedDotColor else colors.textSecondary
    val text = if (look.trusted) {
        blockedAction(form)?.let { stringResource(R.string.forms_blocked, it) } ?: stringResource(R.string.forms_blocked_until)
    } else stringResource(R.string.forms_agent_waiting)
    Row(
        Modifier
            .fillMaxWidth()
            .padding(bottom = 8.dp)
            .clip(RoundedCornerShape(8.dp))
            .background(ink.copy(alpha = if (colors.dark) 0.16f else 0.10f))
            .padding(horizontal = 8.dp, vertical = 6.dp)
            .testTag(FormTags.BLOCKED),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(if (look.trusted) Ionicon.LockClosed else Ionicon.HourglassOutline, 13.dp, ink)
        Spacer(Modifier.width(6.dp))
        Text(text, style = FormSpec.blocked, color = if (look.trusted) colors.text else colors.textSecondary)
    }
}

@Composable
private fun blockedAction(form: FormRequest): String? = when (form.serverAction) {
    "join_computer" -> form.serverActionTarget?.let { stringResource(R.string.forms_blocked_join, it) }
    else -> null
}

/** Markdown, with each ```diff fence drawn as the chat's own diff (syntax, word emphasis, +/− counts). */
@Composable
private fun Body(markdown: String) {
    val parts = remember(markdown) { FormBody.split(markdown) }
    for (part in parts) {
        Spacer(Modifier.height(6.dp))
        when (part) {
            is FormBody.Part.Prose -> MarkdownView(remember(part.text) { parseMarkdown(part.text) }, modifier = Modifier.fillMaxWidth())
            is FormBody.Part.Diff -> Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp))) {
                DiffChunk(DiffSource.Patch(part.patch), showLineNumbers = false)
            }
        }
    }
}

/**
 * How the person answers. A document is drawn by Gen UI with its fields
 * and `submit` buttons (FORMS.md), each send going to [FormTrayState.source];
 * without one the [FormRequest.actions] are buttons, and a secret's form
 * gets a write-only field whose value goes in the answer's `secret` alone.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Answer(form: FormRequest, tray: FormTrayState) {
    val colors = HappyTheme.colors
    val state = tray.state(form.id)
    val scope = rememberCoroutineScope()
    val couldNotSend = stringResource(R.string.forms_send_failed)
    val document = form.document
    val draft = state.form
    val send: (String, JsonObject) -> Unit = { action, values ->
        if (draft.sending == null) {
            val order = document?.let { d -> GenUiForms.inputs(d).map { it.second.name } }.orEmpty()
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
        Spacer(Modifier.height(10.dp))
    }
    if (document != null && form.kind != FormKind.Secret) {
        val open = GenUiForm("wait", FormState.Open, form.expiresAt, null)
        val host = remember(form.id, document) {
            GenUiHost(form = GenUiFormHost(form = { open }, served = { true }, send = { element, values, _ -> send(element, values) }))
        }
        GenUiView(document, host = host, state = state, inset = 0.dp)
    } else {
        FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            for (action in form.actions) {
                val needsSecret = form.kind == FormKind.Secret && action.style == FormActionStyle.Primary
                ActionButton(
                    action,
                    sending = draft.sending == action.id,
                    enabled = draft.sending == null && (!needsSecret || tray.secret(form.id).isNotBlank()),
                ) { send(action.id, JsonObject(emptyMap())) }
            }
        }
    }
    draft.failure?.let { failure ->
        Spacer(Modifier.height(6.dp))
        Text(failure, style = FormSpec.note, color = colors.textDestructive)
    }
}

@Composable
private fun ActionButton(action: FormAction, sending: Boolean, enabled: Boolean, onClick: () -> Unit) {
    val colors = HappyTheme.colors
    val shape = RoundedCornerShape(FormSpec.button / 2)
    val red = FormColors.security(colors.dark)
    val (ground, ink, line) = when (action.style) {
        FormActionStyle.Primary -> Triple(colors.button.primaryBackground, colors.button.primaryTint, Color.Transparent)
        FormActionStyle.Destructive -> Triple(Color.Transparent, red, red.copy(alpha = 0.5f))
        FormActionStyle.Secondary -> Triple(Color.Transparent, colors.text, colors.divider)
    }
    Box(
        Modifier
            .testTag(FormTags.ACTION + action.id)
            .heightIn(min = FormSpec.button)
            .clip(shape)
            .background(if (enabled || sending) ground else ground.copy(alpha = ground.alpha * 0.4f))
            .border(1.dp, line, shape)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 18.dp),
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
            FormKind.HandbookApply -> R.string.forms_kind_handbook_apply
            FormKind.Secret -> R.string.forms_kind_secret
            else -> R.string.forms_kind_other
        },
    )
    return "$category · $need"
}

@Composable
private fun timeoutNote(form: FormRequest): String? {
    form.expiresAt ?: return null
    val timeout = form.onTimeout ?: return null
    return when (timeout.action) {
        TimeoutAction.Deny -> stringResource(R.string.forms_timeout_deny)
        TimeoutAction.Cancel -> stringResource(R.string.forms_timeout_cancel)
        TimeoutAction.Default -> stringResource(R.string.forms_timeout_default, defaultWords(form, timeout.values))
    }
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
    val outcome = form?.let { outcomeWords(it) } ?: ref?.outcome ?: statusWords(status, null)
    val approved = form?.response?.let { it.by == AnsweredBy.Person && pastTense(it.action, form) == R.string.forms_action_approved } == true
    val (glyph, ink) = when {
        status == FormStatus.Answered && approved -> Ionicon.CheckmarkCircle to colors.success
        status == FormStatus.Answered && form?.response?.let { pastTense(it.action, form) } == R.string.forms_action_denied -> Ionicon.CloseCircle to colors.textDestructive
        status == FormStatus.Answered -> Ionicon.CheckmarkCircleOutline to colors.textSecondary
        status == FormStatus.Expired -> Ionicon.TimeOutline to colors.textSecondary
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
            val did = stringResource(pastTense(response.action, form))
            val who = response.answeredBy?.name ?: "—"
            val context = LocalContext.current
            val time = remember(response.answeredAt) { android.text.format.DateFormat.getTimeFormat(context).format(Date(response.answeredAt)) }
            val device = response.device?.let { deviceWords(it.platform) }
            if (device != null) stringResource(R.string.forms_record_answered, did, who, time, device)
            else stringResource(R.string.forms_record_answered_no_device, did, who, time)
        }
        form.status == FormStatus.Expired || response?.by == AnsweredBy.Timeout -> when (form.onTimeout?.action) {
            TimeoutAction.Deny -> stringResource(R.string.forms_record_expired_deny)
            TimeoutAction.Cancel -> stringResource(R.string.forms_record_expired_cancel)
            TimeoutAction.Default -> stringResource(R.string.forms_record_expired_default, defaultWords(form, form.onTimeout.values ?: response?.values))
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
            else -> R.string.forms_record_canceled
        },
    )
    return if (reason.isNullOrBlank()) word else "$word — $reason"
}

/** "Approved", "Denied" or "Answered", by the pressed button's id and style. */
private fun pastTense(action: String, form: FormRequest): Int {
    val style = form.actions.firstOrNull { it.id == action }?.style
    return when {
        action in APPROVE || style == FormActionStyle.Primary && form.kind != FormKind.Question && form.kind != FormKind.Form -> R.string.forms_action_approved
        action in DENY || style == FormActionStyle.Destructive -> R.string.forms_action_denied
        else -> R.string.forms_record_answer
    }
}

private val APPROVE = setOf("approve", "allow", "apply", "accept", "join")
private val DENY = setOf("deny", "reject", "decline", "refuse")

@Composable
private fun deviceWords(platform: String): String? = when (platform) {
    "ios" -> stringResource(R.string.forms_device_ios)
    "android" -> stringResource(R.string.forms_device_android)
    "desktop" -> stringResource(R.string.forms_device_desktop)
    "web" -> stringResource(R.string.forms_device_web)
    else -> null
}

/**
 * A chat's forms in the chat list: the server's top label on the row's
 * second line, in security red with a shield for a security form, in the
 * warning orange with an hourglass where something waits on it, else quiet; and
 * the count at the row's end on the same colour.
 */
@Composable
fun FormListLabel(summary: PendingSummary, modifier: Modifier = Modifier) {
    val colors = HappyTheme.colors
    val look = FormLook.of(summary)
    val ink = formListInk(summary)
    val text = summary.topLabel ?: stringResource(
        when {
            summary.blocking && look.trusted -> R.string.forms_list_blocked
            look.security -> R.string.forms_list_security
            else -> R.string.forms_list_general
        },
    )
    Row(modifier.testTag(FormTags.LIST_LABEL), verticalAlignment = Alignment.CenterVertically) {
        Icon(
            // The summary doesn't say who raised the form, so only security wears a mark of Happy's own; a lock never shows here.
            when {
                look.security -> Ionicon.ShieldCheckmarkOutline
                summary.blocking -> Ionicon.HourglassOutline
                else -> Ionicon.ChatbubbleEllipsesOutline
            },
            12.dp, ink,
        )
        Spacer(Modifier.width(4.dp))
        Text(text, style = happyTextStyle(fontSize = 13, lineHeight = 18, weight = FontWeight.Medium), color = if (ink == colors.textSecondary) colors.textSecondary else ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** The count of forms waiting, on [formListInk]'s colour. */
@Composable
fun FormListBadge(summary: PendingSummary, modifier: Modifier = Modifier, size: Dp = 20.dp) {
    val ink = formListInk(summary)
    Box(
        modifier
            .testTag(FormTags.LIST_BADGE)
            .heightIn(min = size)
            .widthIn(min = size)
            .clip(RoundedCornerShape(50))
            .background(if (ink == HappyTheme.colors.textSecondary) HappyTheme.colors.textSecondary.copy(alpha = 0.7f) else ink)
            .padding(horizontal = 6.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(summary.count.toString(), style = happyTextStyle(fontSize = 12, lineHeight = 16, weight = FontWeight.SemiBold), color = Color.White)
    }
}

@Composable
private fun formListInk(summary: PendingSummary): Color {
    val colors = HappyTheme.colors
    return when {
        summary.security -> FormColors.security(colors.dark)
        summary.blocking || summary.urgent -> BlockedDotColor
        else -> colors.textSecondary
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
}
