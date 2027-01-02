package com.slopus.happy.ui.plugins

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.error
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.plugins.EndpointOption
import com.slopus.happy.plugins.EndpointProblem
import com.slopus.happy.plugins.EndpointsState
import com.slopus.happy.plugins.PluginField
import com.slopus.happy.plugins.PluginFieldKind
import com.slopus.happy.plugins.PluginRefusal
import com.slopus.happy.ui.call.SheetStatusIcons
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.LocalPageActive
import com.slopus.happy.ui.components.PickerSheetSpec
import com.slopus.happy.ui.components.TrackOverlay
import com.slopus.happy.ui.layout.ContentTokens
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.launch

object EndpointPickerTags {
    const val SHEET = "endpointPicker"
    const val SEARCH = "endpointPicker.search"
    const val SEARCH_FIELD = "endpointPicker.searchField"
    const val LIST = "endpointPicker.list"
    const val EMPTY = "endpointPicker.empty"
    const val ADD = "endpointPicker.add"
    fun option(secretId: String) = "endpointPicker.option.$secretId"
}

object EndpointPickerSpec {
    /** More endpoints than this and the list has a search. */
    const val SEARCH_OVER = 8
    val inset = PickerSheetSpec.rowInset
    val optionMinHeight = 64.dp
    val dot = 8.dp
    /** With a search the sheet keeps its height, whatever is found. */
    const val SEARCH_HEIGHT = 0.9f
}

/**
 * What a setup form needs to draw its endpoint fields: the endpoints as they
 * stand, which one each field is connected through now ([current], by field
 * key), and reading them again ([onRefresh], each time the list opens and
 * after a failure). A server without the list draws the plain text field.
 */
@Immutable
class EndpointChoices(
    val state: EndpointsState,
    val current: Map<String, String> = emptyMap(),
    val onRefresh: () -> Unit = {},
) {
    /** Whether [field] is picked from the list rather than typed. */
    fun picks(field: PluginField): Boolean = field.kind == PluginFieldKind.Endpoint && state != EndpointsState.Unsupported

    /** The endpoint [field] shows: the one picked, else the one it is connected through; null when neither is listed any more. */
    fun shown(field: PluginField, picked: String?): EndpointOption? =
        (state as? EndpointsState.Loaded)?.options?.firstOrNull { it.secretId == (picked ?: current[field.key]) }

    /** What the form sends for [field]. */
    fun value(field: PluginField, values: Map<String, String>): String =
        if (picks(field)) shown(field, values[field.key])?.takeIf { it.usable }?.secretId.orEmpty() else values[field.key].orEmpty().trim()

    /** Whether the person filled [field] in, rather than finding it so. */
    fun entered(field: PluginField, values: Map<String, String>): Boolean = values[field.key] != null && value(field, values).isNotEmpty()

    companion object {
        /** No endpoints to pick: every field is typed. */
        val None = EndpointChoices(EndpointsState.Unsupported)
    }
}

/** Where it is: its host, with the port unless it is 443. */
internal fun address(option: EndpointOption): String = if (option.port == 443) option.host else "${option.host}:${option.port}"

/** How it is reached: "via Office · Online", or "Direct". */
@Composable
private fun way(option: EndpointOption): String = option.tunnel?.let {
    stringResource(R.string.browser_via, it.name) + " · " + stringResource(if (it.online) R.string.compute_status_online else R.string.compute_status_offline)
} ?: stringResource(R.string.plugins_endpoint_direct)

@Composable
private fun problemWords(problem: EndpointProblem): String = stringResource(
    when (problem) {
        EndpointProblem.Personal -> R.string.plugins_endpoint_personal
        EndpointProblem.SeveralHosts -> R.string.plugins_endpoint_several_hosts
        EndpointProblem.TunnelRemoved -> R.string.plugins_endpoint_tunnel_removed
        EndpointProblem.Other -> R.string.plugins_endpoint_unusable
    },
)

/** An endpoint's words: its name, its address under it, then how it is reached, or why it can't be used. */
@Composable
private fun EndpointWords(option: EndpointOption, modifier: Modifier = Modifier) {
    val colors = HappyTheme.colors
    val faded = if (option.usable) Modifier else Modifier.alpha(0.5f)
    Column(modifier) {
        Text(option.name, style = PluginSetupSpec.label, color = colors.text, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = faded)
        Text(address(option), style = PluginSetupSpec.body, color = colors.textSecondary, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = faded)
        val problem = option.problem
        if (problem != null) {
            // Never faded with the rest: it is what the person needs to read.
            Text(problemWords(problem), style = PluginSetupSpec.body, color = colors.textSecondary)
        } else {
            Row(verticalAlignment = Alignment.CenterVertically) {
                option.tunnel?.let { tunnel ->
                    // Filled while it is online, a ring while it isn't: never told by colour alone.
                    Box(
                        Modifier.padding(end = 6.dp).size(EndpointPickerSpec.dot).clip(CircleShape)
                            .then(if (tunnel.online) Modifier.background(colors.success) else Modifier.border(1.5.dp, colors.textSecondary, CircleShape)),
                    )
                }
                Text(way(option), style = PluginSetupSpec.body, color = colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

/**
 * A setup field that is picked, not typed: a box like the text fields' (at
 * least 48 high, radius 12) with the endpoint's words, or what it waits for,
 * and a chevron. A tap opens the list, or reads it again after a failure.
 */
@Composable
internal fun EndpointField(field: PluginField, choices: EndpointChoices, values: MutableMap<String, String>, acts: PluginActs) {
    val colors = HappyTheme.colors
    val state = choices.state
    val picked = choices.shown(field, values[field.key])
    val refused = (acts.refusal as? PluginRefusal.Fields)?.fields?.get(field.key)
    var open by remember(field.key) { mutableStateOf(false) }
    val label = stringResource(if (state == EndpointsState.Failed) R.string.common_retry else R.string.plugins_endpoint_pick)
    Row(
        Modifier
            .fillMaxWidth()
            .testTag(PluginActionTags.field(field.key))
            .heightIn(min = PluginSetupSpec.fieldHeight)
            .clip(RoundedCornerShape(12.dp))
            .background(colors.surfaceHigh)
            .clickable(enabled = acts.pending == null && state != EndpointsState.Loading, onClickLabel = label, role = Role.Button) {
                choices.onRefresh()
                if (state is EndpointsState.Loaded) open = true
            }
            .semantics { if (refused != null) error(refused) }
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        when {
            state == EndpointsState.Loading -> Text(stringResource(R.string.plugins_endpoints_loading), style = StoreSpec.search, color = colors.input.placeholder, modifier = Modifier.weight(1f))
            state == EndpointsState.Failed -> Column(Modifier.weight(1f)) {
                Text(stringResource(R.string.plugins_endpoints_failed), style = PluginSetupSpec.label, color = colors.text)
                Text(stringResource(R.string.plugins_tap_to_retry), style = PluginSetupSpec.body, color = colors.textSecondary)
            }
            picked != null -> EndpointWords(picked, Modifier.weight(1f))
            else -> Text(stringResource(R.string.plugins_endpoint_pick), style = StoreSpec.search, color = colors.input.placeholder, modifier = Modifier.weight(1f))
        }
        Spacer(Modifier.width(8.dp))
        when (state) {
            EndpointsState.Loading -> CircularProgressIndicator(Modifier.size(18.dp), color = colors.textSecondary, strokeWidth = 2.dp)
            EndpointsState.Failed -> Unit
            else -> Icon(Ionicon.ChevronDown, 20.dp, colors.textSecondary)
        }
    }
    if (open && state is EndpointsState.Loaded) {
        EndpointSheet(field.label, state.options, picked?.secretId, onPick = {
            values[field.key] = it.secretId
            // What was said of the last one isn't about this one.
            (acts.refusal as? PluginRefusal.Fields)?.let { said -> acts.refusal = (said.fields - field.key).takeIf { left -> left.isNotEmpty() }?.let(PluginRefusal::Fields) }
        }, onClose = { open = false })
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun EndpointSheet(title: String, options: List<EndpointOption>, picked: String?, onPick: (EndpointOption) -> Unit, onClose: () -> Unit) {
    TrackOverlay(true, onClose)
    if (!LocalPageActive.current) return
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()
    ModalBottomSheet(
        onDismissRequest = onClose,
        sheetState = sheet,
        sheetMaxWidth = ContentTokens.sheetMaxWidth,
        containerColor = HappyTheme.colors.surface,
        modifier = Modifier.testTag(EndpointPickerTags.SHEET),
    ) {
        SheetStatusIcons()
        EndpointList(title, options, picked) { option ->
            onPick(option)
            scope.launch { sheet.hide() }.invokeOnCompletion { onClose() }
        }
    }
}

/**
 * The sheet's content. Spec: the field's name (17 semibold, 24 in), a search
 * over more than eight endpoints, then a row for each, at least 64 high, the
 * whole of it the target: a 20 radio, 16 on, the endpoint's words. One that
 * can't be used is faded with its reason readable. The list follows the
 * server while it is open. Under it, or alone with what an endpoint is when
 * there are none: where to add one, which the phone can't do itself.
 */
@Composable
internal fun EndpointList(title: String, options: List<EndpointOption>, picked: String?, onPick: (EndpointOption) -> Unit) {
    val colors = HappyTheme.colors
    var query by rememberSaveable { mutableStateOf("") }
    // Once there, the search stays while the sheet is up: an endpoint removed elsewhere never takes what is being typed.
    var searches by rememberSaveable { mutableStateOf(false) }
    if (options.size > EndpointPickerSpec.SEARCH_OVER) searches = true
    val found = remember(options, query) { options.filter { it.matches(query) } }
    val list = rememberLazyListState(initialFirstVisibleItemIndex = (options.indexOfFirst { it.secretId == picked } - 1).coerceAtLeast(0))
    Column(Modifier.fillMaxWidth().then(if (searches) Modifier.fillMaxHeight(EndpointPickerSpec.SEARCH_HEIGHT) else Modifier).imePadding().navigationBarsPadding()) {
        Text(title, style = PickerSheetSpec.title, color = colors.text, modifier = Modifier.padding(horizontal = EndpointPickerSpec.inset).padding(bottom = 8.dp).semantics { heading() })
        if (searches) SearchPill(query, { query = it }, stringResource(R.string.plugins_endpoints_search), EndpointPickerTags.SEARCH, EndpointPickerTags.SEARCH_FIELD)
        LazyColumn(Modifier.fillMaxWidth().weight(1f, fill = false).selectableGroup().testTag(EndpointPickerTags.LIST), state = list) {
            if (options.isEmpty()) {
                item(key = "empty") {
                    Column(Modifier.padding(horizontal = EndpointPickerSpec.inset, vertical = 8.dp).testTag(EndpointPickerTags.EMPTY), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(stringResource(R.string.plugins_endpoints_empty), style = PluginSetupSpec.label, color = colors.text)
                        Text(stringResource(R.string.plugins_endpoints_about), style = PluginSetupSpec.body, color = colors.textSecondary)
                    }
                }
            } else if (found.isEmpty()) {
                item(key = "none") {
                    Text(
                        stringResource(R.string.plugins_endpoints_search_empty, query.trim()),
                        style = PluginSetupSpec.body, color = colors.textSecondary,
                        modifier = Modifier.padding(horizontal = EndpointPickerSpec.inset, vertical = 16.dp),
                    )
                }
            }
            items(found, key = { "endpoint." + it.secretId }) { EndpointRow(it, it.secretId == picked) { onPick(it) } }
            item(key = "add") {
                Text(
                    stringResource(R.string.plugins_endpoints_add),
                    style = if (options.isEmpty()) PluginSetupSpec.body else StoreSpec.note,
                    color = colors.textSecondary,
                    modifier = Modifier.padding(horizontal = EndpointPickerSpec.inset).padding(top = 8.dp, bottom = 16.dp).testTag(EndpointPickerTags.ADD),
                )
            }
        }
    }
}

@Composable
private fun EndpointRow(option: EndpointOption, picked: Boolean, onPick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .testTag(EndpointPickerTags.option(option.secretId))
            .heightIn(min = EndpointPickerSpec.optionMinHeight)
            .selectable(picked, enabled = option.usable, role = Role.RadioButton, onClick = onPick)
            .padding(horizontal = EndpointPickerSpec.inset, vertical = 10.dp),
        verticalAlignment = Alignment.Top,
    ) {
        Box(if (option.usable) Modifier else Modifier.alpha(0.5f)) { Radio(picked) }
        Spacer(Modifier.width(PickerSheetSpec.radioGap))
        EndpointWords(option, Modifier.weight(1f))
    }
}
