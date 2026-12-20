package com.slopus.happy.ui.genui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.error
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.genui.Element
import com.slopus.happy.genui.FieldError
import com.slopus.happy.genui.FormState
import com.slopus.happy.genui.FormValue
import com.slopus.happy.genui.GenUiForm
import com.slopus.happy.genui.GenUiForms
import com.slopus.happy.genui.IconName
import com.slopus.happy.genui.ImageRole
import com.slopus.happy.genui.InputKind
import com.slopus.happy.genui.InputOption
import com.slopus.happy.genui.OtherOption
import com.slopus.happy.genui.SelectLayout
import com.slopus.happy.genui.Tone
import com.slopus.happy.text.pluralResource
import com.slopus.happy.ui.components.HappySwitch
import com.slopus.happy.ui.components.HappyTextField
import com.slopus.happy.ui.components.hairline
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import kotlinx.serialization.json.JsonObject

/**
 * Where a document's form lives (a `gen_ui` tool call's, FORMS.md): the
 * call's `form` as the server says it ([form], read in composition),
 * whether the computer takes submissions ([served], `capabilities.forms`),
 * and sending one: [send] gets the element, every input's answer, and the
 * draft to settle with what it hears.
 */
@Stable
class GenUiFormHost(
    val form: () -> GenUiForm?,
    val served: () -> Boolean,
    val send: (element: String, values: JsonObject, draft: FormDraft) -> Unit,
)

object GenUiFormTags {
    /** An input, by name: `genui.input.city`. */
    const val INPUT = "genui.input."
    /** A field's error line, by name. */
    const val ERROR = "genui.input.error."
    /** An option, by input name and value: `genui.option.city.lisbon`; Other is `…city.__other`. */
    const val OPTION = "genui.option."
    const val OTHER = "__other"
    /** The line under a form's card: expired, cancelled, or a send that didn't go. */
    const val NOTE = "genui.form.note"
}

/** The form as the person should see it now: the call's own, unless an answer this device heard is newer. */
internal fun GenUiScope.formNow(): GenUiForm? = shownForm(host.form?.form?.invoke(), state.form)

/** [server]'s form, or the one [draft]'s last answer gave while the server's still reads open. */
internal fun shownForm(server: GenUiForm?, draft: FormDraft): GenUiForm? {
    val answered = draft.answered
    return if (answered != null && (server == null || server.open)) answered else server
}

/** Whether inputs take edits and `submit` sends: the computer takes forms, the call's form is open, nothing is in flight. */
internal fun GenUiScope.editable(): Boolean {
    val form = host.form ?: return false
    return form.served() && formNow()?.open == true && state.form.sending == null
}

/** What [input] shows: the recorded answer once submitted, the first value once closed, else the person's edits. */
internal fun GenUiScope.value(input: Element.Input): FormValue {
    val form = formNow()
    return when (form?.state) {
        FormState.Submitted -> form.submission?.let { GenUiForms.submitted(input, it.values) } ?: GenUiForms.initial(input)
        FormState.Expired, FormState.Cancelled, FormState.Unknown -> GenUiForms.initial(input)
        else -> state.form.values[input.name] ?: GenUiForms.initial(input)
    }
}

/** A `submit` element's state: chosen once it is the recorded (or in-flight) one, enabled while the form takes edits. */
@Composable
internal fun submitState(key: String): ChoiceState {
    val scope = LocalGenUi.current ?: return ChoiceState(false, false)
    val form = scope.formNow()
    val chosen = form?.state == FormState.Submitted && form.submission?.element == key || scope.state.form.sending == key
    return ChoiceState(scope.editable(), chosen)
}

/** Checks every input and sends them for [element]; a field that fails is marked and nothing goes. */
internal fun GenUiScope.submit(element: String) {
    val form = host.form ?: return
    if (!form.served() || formNow()?.open != true || state.form.sending != null) return
    val inputs = inputs.map { it.second }
    val values = inputs.associate { it.name to (state.form.values[it.name] ?: GenUiForms.initial(it)) }
    val errors = GenUiForms.check(inputs, values)
    state.form.mark(errors, inputs.map { it.name })
    if (errors.isNotEmpty()) return
    form.send(element, GenUiForms.values(inputs, values), state.form)
}

private fun GenUiScope.set(input: Element.Input, value: FormValue) {
    state.form.values[input.name] = value
    state.form.errors.remove(input.name)
}

/** Gen UI's form numbers on a phone. */
private object InputSpec {
    val label = happyTextStyle(14, 20, weight = FontWeight.Medium)
    val help = happyTextStyle(13, 18)
    val field = happyTextStyle(15, 22)
    val option = happyTextStyle(15, 20)
    val detail = happyTextStyle(13, 18)
    val fieldHeight = 44.dp
    val fieldRadius = 10.dp
    val fieldPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp)
    val rowHeight = 44.dp
    val tileRadius = 12.dp
}

/**
 * One input: its label, its help line, its control, and the reason it
 * can't be sent under it once a submit found one. Read-only (the form
 * submitted, closed, or not taken here) it draws the same control
 * disabled, at the same size, holding the answer it shows.
 */
@Composable
internal fun InputView(key: String, e: Element.Input, modifier: Modifier) {
    val scope = LocalGenUi.current ?: return
    val draft = scope.state.form
    val editable = scope.editable()
    val value = scope.value(e)
    val error = draft.errors[e.name]?.takeIf { scope.formNow()?.open == true }
    val bring = remember { BringIntoViewRequester() }
    val focus = remember { FocusRequester() }
    val takesText = e.kind != InputKind.Toggle && e.kind != InputKind.Select && e.kind != InputKind.Date
    LaunchedEffect(draft.reveal) {
        if (draft.reveal > 0 && draft.firstError == e.name) {
            bring.bringIntoView()
            if (takesText) runCatching { focus.requestFocus() }
        }
    }
    val message = error?.let { errorText(it, e) }
    Column(
        modifier.fillMaxWidth().bringIntoViewRequester(bring).testTag(GenUiFormTags.INPUT + e.name)
            .then(if (message != null) Modifier.semantics { error(message) } else Modifier),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (e.kind != InputKind.Toggle) Caption(e)
        when (e.kind) {
            InputKind.Toggle -> ToggleField(e, value as? FormValue.Toggle ?: FormValue.Toggle(false), editable) { scope.set(e, it) }
            InputKind.Select -> SelectField(key, e, value as? FormValue.Select ?: FormValue.Select(emptyList()), editable, error != null) { picked, submit ->
                scope.set(e, picked)
                if (submit) scope.submit(key)
            }
            InputKind.Date -> DateField(e, (value as? FormValue.Text)?.text.orEmpty(), editable, error != null) { scope.set(e, FormValue.Text(it)) }
            else -> TextInput(e, (value as? FormValue.Text)?.text.orEmpty(), editable, error != null, focus, last = scope.lastTextInput() == e.name) { scope.set(e, FormValue.Text(it)) }
        }
        message?.let {
            Text(it, style = InputSpec.help, color = LocalGenUiColors.current.text(Tone.Danger), modifier = Modifier.testTag(GenUiFormTags.ERROR + e.name))
        }
    }
}

/** The last input that takes typing, which says Done where the others say Next. */
private fun GenUiScope.lastTextInput(): String? =
    inputs.lastOrNull { (_, i) -> i.kind != InputKind.Toggle && i.kind != InputKind.Select && i.kind != InputKind.Date && i.kind != InputKind.Multiline }?.second?.name

@Composable
private fun Caption(e: Element.Input) {
    val colors = HappyTheme.colors
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(e.label, style = InputSpec.label, color = colors.text)
        e.help?.let { Text(it, style = InputSpec.help, color = colors.textSecondary) }
    }
}

@Composable
private fun errorText(error: FieldError, e: Element.Input): String = when (error) {
    FieldError.Required -> stringResource(if (e.kind == InputKind.Toggle) R.string.genui_form_required_on else R.string.genui_form_required)
    is FieldError.TooShort -> pluralResource(R.plurals.genui_form_too_short, error.min, error.min)
    is FieldError.TooLong -> pluralResource(R.plurals.genui_form_too_long, error.max, error.max)
    FieldError.Email -> stringResource(R.string.genui_form_email)
    FieldError.Url -> stringResource(R.string.genui_form_url)
    FieldError.Number -> stringResource(R.string.genui_form_number)
    is FieldError.BelowMin -> stringResource(R.string.genui_form_below_min, error.min)
    is FieldError.AboveMax -> stringResource(R.string.genui_form_above_max, error.max)
    FieldError.Date -> stringResource(R.string.genui_form_date)
    is FieldError.TooFew -> stringResource(R.string.genui_form_too_few, error.min)
    is FieldError.TooMany -> stringResource(R.string.genui_form_too_many, error.max)
    FieldError.OtherEmpty -> stringResource(R.string.genui_form_other_empty)
    is FieldError.Server -> error.message.ifBlank { stringResource(R.string.genui_form_required) }
}

/** The field's outline: a hairline, the danger ink when it is marked wrong. */
@Composable
private fun Modifier.fieldBorder(error: Boolean): Modifier {
    val color = if (error) LocalGenUiColors.current.ink(Tone.Danger) else HappyTheme.colors.divider
    val shape = RoundedCornerShape(InputSpec.fieldRadius)
    return border(if (error) 1.5.dp else hairline(), color, shape)
}

/**
 * The chat's filled field: one line with the kind's keyboard (Next to the
 * next field, Done on the last), or a few growing lines for `multiline`.
 */
@Composable
private fun TextInput(e: Element.Input, text: String, editable: Boolean, error: Boolean, focus: FocusRequester, last: Boolean, onChange: (String) -> Unit) {
    val focusManager = LocalFocusManager.current
    val multiline = e.kind == InputKind.Multiline
    val keyboard = when (e.kind) {
        InputKind.Email -> KeyboardType.Email
        InputKind.Url -> KeyboardType.Uri
        InputKind.Number -> KeyboardType.Decimal
        else -> KeyboardType.Text
    }
    HappyTextField(
        value = text,
        onValueChange = onChange,
        placeholder = e.placeholder.orEmpty(),
        textStyle = InputSpec.field,
        contentPadding = InputSpec.fieldPadding,
        minHeight = if (multiline) InputSpec.fieldHeight * 2 else InputSpec.fieldHeight,
        cornerRadius = InputSpec.fieldRadius,
        modifier = Modifier.focusRequester(focus).fieldBorder(error).testTag(GenUiFormTags.INPUT + e.name + ".field"),
        singleLine = !multiline,
        enabled = editable,
        keyboardOptions = KeyboardOptions(
            capitalization = if (e.kind == InputKind.Text || multiline) KeyboardCapitalization.Sentences else KeyboardCapitalization.None,
            autoCorrectEnabled = e.kind == InputKind.Text || multiline,
            keyboardType = keyboard,
            imeAction = if (multiline) ImeAction.Default else if (last) ImeAction.Done else ImeAction.Next,
        ),
        keyboardActions = KeyboardActions(
            onNext = { focusManager.moveFocus(FocusDirection.Down) },
            onDone = { focusManager.clearFocus() },
        ),
    )
}

/** A field showing the day as `YYYY-MM-DD`; a tap opens Material's date picker. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DateField(e: Element.Input, text: String, editable: Boolean, error: Boolean, onChange: (String) -> Unit) {
    val colors = HappyTheme.colors
    var picking by remember { mutableStateOf(false) }
    Row(
        Modifier.fillMaxWidth().heightIn(min = InputSpec.fieldHeight).clip(RoundedCornerShape(InputSpec.fieldRadius)).background(colors.surfaceHigh)
            .fieldBorder(error)
            .clickable(enabled = editable, role = Role.Button) { picking = true }
            .padding(InputSpec.fieldPadding)
            .testTag(GenUiFormTags.INPUT + e.name + ".field"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text.ifEmpty { e.placeholder ?: stringResource(R.string.genui_form_pick_date) }, Modifier.weight(1f),
            style = InputSpec.field, color = if (text.isEmpty()) colors.input.placeholder else colors.input.text, maxLines = 1,
        )
        GenUiIcon(IconName.Calendar, 18.dp, colors.textSecondary)
    }
    if (picking) {
        val initial = text.takeIf(GenUiForms::date)?.let { LocalDate.parse(it).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli() }
        val picker = rememberDatePickerState(initialSelectedDateMillis = initial)
        DatePickerDialog(
            onDismissRequest = { picking = false },
            confirmButton = {
                TextButton(onClick = {
                    picker.selectedDateMillis?.let { onChange(Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate().toString()) }
                    picking = false
                }) { Text(stringResource(android.R.string.ok)) }
            },
            dismissButton = {
                Row {
                    if (!e.required && text.isNotEmpty()) {
                        TextButton(onClick = { onChange(""); picking = false }) { Text(stringResource(R.string.genui_form_clear)) }
                    }
                    TextButton(onClick = { picking = false }) { Text(stringResource(android.R.string.cancel)) }
                }
            },
        ) { DatePicker(picker) }
    }
}

/** The label and its second line beside the app's switch; the whole row toggles it. */
@Composable
private fun ToggleField(e: Element.Input, value: FormValue.Toggle, editable: Boolean, onChange: (FormValue) -> Unit) {
    val colors = HappyTheme.colors
    Row(
        Modifier.fillMaxWidth().heightIn(min = InputSpec.rowHeight)
            .toggleable(value.on, enabled = editable, role = Role.Switch) { onChange(FormValue.Toggle(it)) }
            .testTag(GenUiFormTags.INPUT + e.name + ".field"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(e.label, style = InputSpec.label, color = colors.text)
            e.description?.let { Text(it, style = InputSpec.help, color = colors.textSecondary) }
            e.help?.let { Text(it, style = InputSpec.help, color = colors.textSecondary) }
        }
        Spacer(Modifier.size(8.dp))
        // The row is the control; the switch only draws its state.
        HappySwitch(value.on, null, enabled = editable)
    }
}

/**
 * A select in its resolved layout. [onPick] gets the new value and
 * whether it submits the form (a `submitOnPick` pick).
 */
@Composable
private fun SelectField(key: String, e: Element.Input, value: FormValue.Select, editable: Boolean, error: Boolean, onPick: (FormValue.Select, Boolean) -> Unit) {
    val pick: (String?) -> Unit = { option ->
        val next = GenUiForms.toggle(e, value, option)
        onPick(next, e.submitOnPick && option != null)
    }
    when (e.layout) {
        SelectLayout.List -> SelectList(e, value, editable, pick)
        SelectLayout.Chips -> SelectChips(e, value, editable, pick)
        SelectLayout.Dropdown -> SelectDropdown(e, value, editable, error, pick)
        SelectLayout.Cards -> SelectCards(key, e, value, editable, pick)
    }
    if (e.other != null && value.otherPicked) {
        HappyTextField(
            value = value.other,
            onValueChange = { onPick(value.copy(other = it), false) },
            placeholder = e.other.placeholder.orEmpty(),
            textStyle = InputSpec.field,
            contentPadding = InputSpec.fieldPadding,
            minHeight = InputSpec.fieldHeight,
            cornerRadius = InputSpec.fieldRadius,
            modifier = Modifier.fieldBorder(error && value.other.isBlank()).testTag(GenUiFormTags.INPUT + e.name + ".other"),
            singleLine = true,
            enabled = editable,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
        )
    }
}

/** One option a row: a radio or a check, its picture or glyph, its label and description. */
@Composable
private fun SelectList(e: Element.Input, value: FormValue.Select, editable: Boolean, pick: (String?) -> Unit) {
    Column {
        e.options.forEach { option -> OptionRow(e, option.label, option.description, option, option.value in value.selected, editable, GenUiFormTags.OPTION + e.name + "." + option.value) { pick(option.value) } }
        e.other?.let { other -> OptionRow(e, otherLabel(other), null, null, value.otherPicked, editable, GenUiFormTags.OPTION + e.name + "." + GenUiFormTags.OTHER) { pick(null) } }
    }
}

@Composable
private fun OptionRow(e: Element.Input, label: String, description: String?, option: InputOption?, picked: Boolean, editable: Boolean, tag: String, onClick: () -> Unit) {
    val colors = HappyTheme.colors
    val role = if (e.multiple) Role.Checkbox else Role.RadioButton
    Row(
        Modifier.fillMaxWidth().heightIn(min = InputSpec.rowHeight).clip(RoundedCornerShape(8.dp))
            .selectable(picked, enabled = editable, role = role, onClick = onClick).testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (e.multiple) {
            Checkbox(picked, null, enabled = editable, colors = CheckboxDefaults.colors(checkedColor = colors.text, checkmarkColor = colors.surface, disabledCheckedColor = colors.textSecondary))
        } else {
            RadioButton(picked, null, enabled = editable, colors = RadioButtonDefaults.colors(selectedColor = colors.text, disabledSelectedColor = colors.textSecondary))
        }
        option?.image?.let { image ->
            Box(Modifier.size(40.dp).clip(RoundedCornerShape(8.dp))) { ImageView("option.${e.name}.${option.value}", image.copy(role = ImageRole.Thumb, viewer = null), Modifier) }
        } ?: option?.icon?.let { GenUiIcon(it, 20.dp, LocalGenUiColors.current.ink(Tone.Neutral)) }
        Column(Modifier.weight(1f).padding(vertical = 6.dp)) {
            Text(label, style = InputSpec.option, color = colors.text)
            description?.let { Text(it, style = InputSpec.detail, color = colors.textSecondary) }
        }
    }
}

/** Options as capsules that wrap; a picked one is filled. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SelectChips(e: Element.Input, value: FormValue.Select, editable: Boolean, pick: (String?) -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        e.options.forEach { option -> Chip(option.label, option.icon, option.value in value.selected, editable, GenUiFormTags.OPTION + e.name + "." + option.value) { pick(option.value) } }
        e.other?.let { Chip(otherLabel(it), null, value.otherPicked, editable, GenUiFormTags.OPTION + e.name + "." + GenUiFormTags.OTHER) { pick(null) } }
    }
}

/** A 36 high capsule: outlined, or filled in the text colour once picked; picking never changes its size. */
@Composable
private fun Chip(label: String, icon: IconName?, picked: Boolean, editable: Boolean, tag: String, onClick: () -> Unit) {
    val colors = HappyTheme.colors
    val onFill = if (colors.dark) Color.Black else Color.White
    val fg = if (picked) onFill else colors.text
    Row(
        Modifier.heightIn(min = 36.dp).clip(CircleShape)
            .then(if (picked) Modifier.background(colors.text) else Modifier.border(BorderStroke(1.dp, colors.text.copy(alpha = if (colors.dark) 0.2f else 0.14f)), CircleShape))
            .selectable(picked, enabled = editable, role = Role.Checkbox, onClick = onClick)
            .alpha(if (editable || picked) 1f else 0.6f)
            .padding(horizontal = 14.dp, vertical = 8.dp)
            .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        icon?.let { GenUiIcon(it, 16.dp, fg) }
        Text(label, style = GenUiSpec.button, color = fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** A field naming the pick, a menu of the options (and Other) under it. Single choice only. */
@Composable
private fun SelectDropdown(e: Element.Input, value: FormValue.Select, editable: Boolean, error: Boolean, pick: (String?) -> Unit) {
    val colors = HappyTheme.colors
    var open by remember { mutableStateOf(false) }
    val shown = when {
        value.otherPicked -> e.other?.let { otherLabel(it) }
        else -> value.selected.firstOrNull()?.let { v -> e.options.firstOrNull { it.value == v }?.label }
    }
    Box {
        Row(
            Modifier.fillMaxWidth().heightIn(min = InputSpec.fieldHeight).clip(RoundedCornerShape(InputSpec.fieldRadius)).background(colors.surfaceHigh)
                .fieldBorder(error)
                .clickable(enabled = editable, role = Role.DropdownList) { open = true }
                .padding(InputSpec.fieldPadding)
                .testTag(GenUiFormTags.INPUT + e.name + ".field"),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                shown ?: e.placeholder ?: stringResource(R.string.genui_form_choose), Modifier.weight(1f),
                style = InputSpec.field, color = if (shown == null) colors.input.placeholder else colors.input.text, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
            GenUiIcon(IconName.ChevronRight, 16.dp, colors.textSecondary, Modifier.padding(start = 8.dp).rotate(90f))
        }
        DropdownMenu(open, onDismissRequest = { open = false }) {
            e.options.forEach { option ->
                DropdownMenuItem(
                    text = { Text(option.label, style = InputSpec.option) },
                    onClick = { open = false; pick(option.value) },
                    modifier = Modifier.testTag(GenUiFormTags.OPTION + e.name + "." + option.value),
                )
            }
            e.other?.let { other ->
                DropdownMenuItem(
                    text = { Text(otherLabel(other), style = InputSpec.option) },
                    onClick = { open = false; pick(null) },
                    modifier = Modifier.testTag(GenUiFormTags.OPTION + e.name + "." + GenUiFormTags.OTHER),
                )
            }
        }
    }
}

/**
 * Tiles two a row, each its picture above its label: a picked one takes a
 * 2 outline in the text colour and a check over its picture, the outline
 * drawn on every tile so picking never moves anything. Once the form is
 * submitted, the tiles not picked fade.
 */
@Composable
private fun SelectCards(key: String, e: Element.Input, value: FormValue.Select, editable: Boolean, pick: (String?) -> Unit) {
    val scope = LocalGenUi.current ?: return
    val submitted = scope.formNow()?.state == FormState.Submitted
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        e.options.chunked(2).forEach { pair ->
            Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                pair.forEach { option ->
                    val picked = option.value in value.selected
                    Tile(key, e, option, picked, editable, faded = submitted && !picked, Modifier.weight(1f).fillMaxHeight()) { pick(option.value) }
                }
                if (pair.size == 1) Spacer(Modifier.weight(1f))
            }
        }
        e.other?.let { other ->
            OptionRow(e, otherLabel(other), null, null, value.otherPicked, editable, GenUiFormTags.OPTION + e.name + "." + GenUiFormTags.OTHER) { pick(null) }
        }
    }
}

@Composable
private fun Tile(key: String, e: Element.Input, option: InputOption, picked: Boolean, editable: Boolean, faded: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val colors = HappyTheme.colors
    val shape = RoundedCornerShape(InputSpec.tileRadius)
    Column(
        modifier.clip(shape)
            .border(if (picked) 2.dp else hairline(), if (picked) colors.text else colors.divider, shape)
            .selectable(picked, enabled = editable, role = if (e.multiple) Role.Checkbox else Role.RadioButton, onClick = onClick)
            .alpha(if (faded) 0.4f else 1f)
            .testTag(GenUiFormTags.OPTION + e.name + "." + option.value),
    ) {
        Box(Modifier.fillMaxWidth().aspectRatio(4f / 3f).background(colors.surfaceHigh), contentAlignment = Alignment.Center) {
            val image = option.image
            if (image != null) ImageView("$key.${option.value}", image.copy(role = ImageRole.Tile, shape = com.slopus.happy.genui.Shape.Landscape, viewer = null), Modifier)
            else option.icon?.let { GenUiIcon(it, 28.dp, LocalGenUiColors.current.ink(Tone.Muted)) }
            if (picked) {
                Box(
                    Modifier.align(Alignment.TopEnd).padding(8.dp).size(24.dp).clip(CircleShape).background(colors.text),
                    contentAlignment = Alignment.Center,
                ) { GenUiIcon(IconName.Check, 14.dp, colors.surface) }
            }
        }
        Column(Modifier.padding(horizontal = 10.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(option.label, style = InputSpec.option.copy(fontWeight = FontWeight.Medium), color = colors.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
            option.description?.let { Text(it, style = InputSpec.detail, color = colors.textSecondary, maxLines = 2, overflow = TextOverflow.Ellipsis) }
        }
    }
}

/** Under a form's card: why it takes no answer now (expired, cancelled), or why the last send didn't go. Null: nothing to say. */
@Composable
internal fun formNote(form: GenUiForm?, draft: FormDraft): String? = when {
    form?.state == FormState.Expired -> stringResource(R.string.genui_form_expired)
    form?.state == FormState.Cancelled -> stringResource(R.string.genui_form_cancelled)
    form?.state == FormState.Unknown -> stringResource(R.string.genui_form_closed)
    form?.open == true -> draft.failure
    else -> null
}

/** An Other option's words: the form's, else the app's own. */
@Composable
private fun otherLabel(other: OtherOption): String = other.label ?: stringResource(R.string.tools_ask_user_question_other)
