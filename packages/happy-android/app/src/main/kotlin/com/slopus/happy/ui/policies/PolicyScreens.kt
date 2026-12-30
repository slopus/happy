package com.slopus.happy.ui.policies

import android.content.ClipData
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.analytics.Analytics
import com.slopus.happy.analytics.Control
import com.slopus.happy.chat.prettyJson
import com.slopus.happy.policies.ApplicablePolicies
import com.slopus.happy.policies.ApplicablePolicy
import com.slopus.happy.policies.Policy
import com.slopus.happy.policies.PolicyAuthor
import com.slopus.happy.policies.PolicyCategories
import com.slopus.happy.policies.PolicyList
import com.slopus.happy.policies.PolicyOutcome
import com.slopus.happy.policies.label
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.Item
import com.slopus.happy.ui.components.ItemGroup
import com.slopus.happy.ui.components.ItemGroupSpec
import com.slopus.happy.ui.components.ItemList
import com.slopus.happy.ui.components.ItemSpec
import com.slopus.happy.ui.components.Screen
import com.slopus.happy.ui.components.StackHeader
import com.slopus.happy.ui.components.barInsetTop
import com.slopus.happy.ui.connection.networkProblem
import com.slopus.happy.ui.knowledge.Live
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.plugins.SearchPill
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import com.slopus.happy.ui.vaults.vaultDateTime
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

object PolicyTags {
    /** The Policies row in an agent's Settings. */
    const val ROW = "policies.settingsRow"
    const val LIST = "policies.list"
    const val STATE = "policies.state"
    const val DESCRIPTION = "policies.description"
    const val REASON = "policies.reason"
    const val CHANGED = "policies.changed"
    const val JSON_TOGGLE = "policies.jsonToggle"
    const val JSON = "policies.json"
    const val COPY = "policies.copy"
    const val DENY = "policies.deny"
    const val OFF = "policies.off"
    const val SEARCH = "policies.search"
    const val SEARCH_FIELD = "policies.searchField"
    fun policy(id: String) = "policies.policy.$id"
    fun tool(name: String) = "policies.tool.$name"
    fun outcome(id: String) = "policies.outcome.$id"
    /** The Policies row of an installation, on its plugin's page and its own. */
    fun entry(installationId: String) = "policies.entry.$installationId"
}

/** Sizes of the policy pages, beside [ItemSpec]'s. */
object PolicySpec {
    /** The most of a description a list shows; its page has it whole. */
    const val rowLines = 3
    /** The most of why a policy is ignored a list shows: the server's reason can run to a paragraph. */
    const val reasonLines = 2
    val mark = happyTextStyle(fontSize = 12, lineHeight = 16, weight = FontWeight.Medium)
    val markPaddingH = 6.dp
    val markPaddingV = 2.dp
    val markRadius = 6.dp
    val markGap = 4.dp
    val json = happyTextStyle(fontSize = 13, lineHeight = 18, family = FontFamily.Monospace)
    val jsonPadding = 16.dp
}

/**
 * A Happy Cloud server's policies, read-only: a card per category under the
 * server's name for it, in its order, then the categories it doesn't name
 * and the policies it ignores, with why. A row is the settings row: the
 * description, up to three lines, and small Deny and Off marks before the
 * chevron. Never their JSON, which each one's page has.
 */
@Composable
fun PoliciesScreen(state: Live<PolicyList>, categories: Live<PolicyCategories>, onOpen: (policyId: String) -> Unit, onBack: () -> Unit) {
    Screen(header = { StackHeader(stringResource(R.string.policies_title), onBack) }) {
        ItemList(Modifier.testTag(PolicyTags.LIST)) {
            // Waits for the names too, so no group is headed by an ID and then renamed.
            val list = state.shown(ready = categories != Live.Loading, missing = R.string.policies_unsupported) ?: return@ItemList
            if (list.policies.isEmpty() && list.ignored.isEmpty()) {
                StateItem(stringResource(R.string.policies_empty))
                return@ItemList
            }
            for (group in list.groups(categories.value)) {
                ItemGroup(title = group.label) { group.policies.forEach { PolicyItem(it, onOpen) } }
            }
            if (list.ignored.isNotEmpty()) {
                ItemGroup(title = stringResource(R.string.policies_ignored), footer = stringResource(R.string.policies_ignored_about)) {
                    list.ignored.forEach { PolicyItem(it, onOpen, note = it.ignored?.takeIf(String::isNotBlank), noteLines = PolicySpec.reasonLines) }
                }
            }
        }
    }
}

/**
 * One policy: its whole description, then its category, whether it is on
 * and who changed it when, then its JSON behind Show JSON, closed each time
 * the page opens. A server that sends no document has no such row.
 */
@Composable
fun PolicyScreen(state: Live<PolicyList>, categories: Live<PolicyCategories>, policyId: String, people: Map<String, TeamUser>, onBack: () -> Unit) {
    Screen(header = { StackHeader(stringResource(R.string.policies_policy), onBack) }) {
        ItemList {
            val list = state.shown(ready = categories != Live.Loading, missing = R.string.policies_unsupported) ?: return@ItemList
            val policy = list.find(policyId)
            if (policy == null) {
                StateItem(stringResource(R.string.policies_gone))
                return@ItemList
            }
            ItemGroup {
                Item(
                    title = policy.words(),
                    titleLines = 0,
                    rightElement = if (policy.denies) ({ Marks(policy, off = false) }) else null,
                    modifier = Modifier.testTag(PolicyTags.DESCRIPTION),
                )
            }
            ItemGroup {
                categories.value.label(policy.category)?.let { Item(title = stringResource(R.string.policies_category), detail = it) }
                val on = when {
                    policy.ignored != null -> R.string.policies_state_ignored
                    policy.enabled -> R.string.policies_state_on
                    else -> R.string.policies_off
                }
                Item(title = stringResource(R.string.policies_state), detail = stringResource(on), modifier = Modifier.testTag(PolicyTags.STATE))
                policy.ignored?.takeIf(String::isNotBlank)?.let {
                    Item(title = stringResource(R.string.policies_reason), subtitle = it, subtitleLines = 0, modifier = Modifier.testTag(PolicyTags.REASON))
                }
                val changed = listOfNotNull(policy.updatedBy?.words(people), policy.updatedAt?.let { vaultDateTime(it) }).filter { it.isNotEmpty() }
                if (changed.isNotEmpty()) {
                    Item(title = stringResource(R.string.policies_changed), subtitle = changed.joinToString(" · "), subtitleLines = 0, modifier = Modifier.testTag(PolicyTags.CHANGED))
                }
            }
            policy.document?.let { document ->
                var open by rememberSaveable(policy.id) { mutableStateOf(false) }
                ItemGroup {
                    Item(
                        title = stringResource(if (open) R.string.policies_hide_json else R.string.policies_show_json),
                        rightElement = { Icon(if (open) Ionicon.ChevronUp else Ionicon.ChevronDown, 20.dp, HappyTheme.colors.grouped.chevron) },
                        onClick = { Analytics.control(Control.More); open = !open },
                        modifier = Modifier.testTag(PolicyTags.JSON_TOGGLE),
                    )
                    if (open) Json(remember(document) { prettyJson(document) })
                }
            }
        }
    }
}

/** The document as it came, pretty-printed to be read and selected, and Copy under it. */
@Composable
private fun Json(text: String) {
    val colors = HappyTheme.colors
    var copied by remember(text) { mutableStateOf(false) }
    if (copied) {
        LaunchedEffect(Unit) {
            delay(2_000)
            copied = false
        }
    }
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    SelectionContainer(Modifier.fillMaxWidth().background(colors.surfaceHighest).padding(PolicySpec.jsonPadding)) {
        Text(text, style = PolicySpec.json, color = colors.text, modifier = Modifier.testTag(PolicyTags.JSON))
    }
    Item(
        title = stringResource(if (copied) R.string.common_copied else R.string.common_copy),
        titleColor = if (copied) colors.textSecondary else colors.textLink,
        showChevron = false,
        onClick = {
            Analytics.control(Control.Copy)
            scope.launch {
                clipboard.setClipEntry(ClipEntry(ClipData.newPlainText(null, text)))
                copied = true
            }
        },
        modifier = Modifier.testTag(PolicyTags.COPY),
    )
}

/**
 * One plugin installation's tools to check one, found by name in the 48
 * search pill: a card of a row each, its own name over what kind of tool
 * the server says it is. Then the policies that apply to the installation
 * as descriptions, always after the tools, or alone where there are none.
 * The server decides what applies; an older one, which can't check a tool,
 * has no tools here.
 */
@Composable
fun PluginPoliciesScreen(state: Live<PluginPolicies>, title: String, onOpen: (policyId: String) -> Unit, onTool: (name: String) -> Unit, onBack: () -> Unit) {
    var query by rememberSaveable { mutableStateOf("") }
    Screen(header = { StackHeader(stringResource(R.string.policies_title), onBack) }, avoidKeyboard = true) {
        val shown = state.value
        if (shown == null) {
            ItemList { state.shown(missing = R.string.policies_plugin_gone) }
            return@Screen
        }
        val tools = shown.applicable?.tools.orEmpty()
        val found = remember(tools, query) { tools.filter { it.name.foundBy(query) } }
        LazyColumn(Modifier.fillMaxSize().testTag(PolicyTags.LIST), contentPadding = PaddingValues(top = barInsetTop(), bottom = ItemGroupSpec.listPaddingBottom)) {
            val name = shown.applicable?.label ?: title.takeIf { it.isNotEmpty() }
            if (shown.applicable != null) {
                val heading = @Composable { listOfNotNull(name, stringResource(R.string.policies_check_tool)).joinToString(" · ") }
                if (tools.isEmpty()) {
                    // The server answers none too while the plugin can't list them.
                    item { ItemGroup(title = heading()) { Item(title = stringResource(R.string.policies_no_tools_now), titleLines = 0, titleColor = HappyTheme.colors.textSecondary) } }
                } else {
                    item { GroupTitle(heading()) }
                    item {
                        Box(Modifier.contentMaxWidth(LocalWindowLayout.current).padding(bottom = 12.dp)) {
                            SearchPill(query, { query = it }, stringResource(R.string.policies_search_tools), PolicyTags.SEARCH, PolicyTags.SEARCH_FIELD)
                        }
                    }
                    if (found.isEmpty()) item { CardPart(first = true, last = true) { Item(title = stringResource(R.string.policies_no_tools, query.trim()), titleColor = HappyTheme.colors.textSecondary) } }
                    itemsIndexed(found) { index, tool ->
                        CardPart(first = index == 0, last = index == found.lastIndex) {
                            Item(title = tool.name, subtitle = classWords(tool.toolClass), onClick = { onTool(tool.name) }, modifier = Modifier.testTag(PolicyTags.tool(tool.name)))
                        }
                    }
                }
            }
            item {
                // Alone on the page of a server that can't check a tool, they are headed by the plugin.
                ItemGroup(title = if (shown.applicable != null) stringResource(R.string.policies_applying) else name) {
                    if (shown.policies.isEmpty()) Item(title = stringResource(R.string.policies_none_plugin), titleLines = 0, titleColor = HappyTheme.colors.textSecondary)
                    shown.policies.forEach { ApplicableItem(it, onOpen) }
                }
            }
        }
    }
}

/** Every word of [query] in the name, whose `_` and `-` read as spaces too: "merge pull" finds `merge_pull_request`. */
internal fun String.foundBy(query: String): Boolean {
    val spaced = replace('_', ' ').replace('-', ' ')
    return query.trim().split(' ').all { spaced.contains(it, ignoreCase = true) || contains(it, ignoreCase = true) }
}

/**
 * One tool: what the server says happens when the reader's agents call it,
 * each kind of agent a row with its answer at the end and the server's
 * reason under it; then the policies behind it as descriptions.
 */
@Composable
fun ToolPoliciesScreen(state: Live<ApplicablePolicies>, tool: String, onOpen: (policyId: String) -> Unit, onBack: () -> Unit) {
    Screen(header = { StackHeader(tool, onBack) }) {
        ItemList(Modifier.testTag(PolicyTags.LIST)) {
            val shown = state.shown(missing = R.string.policies_tool_gone) ?: return@ItemList
            if (shown.outcomes.isNotEmpty()) {
                ItemGroup(title = listOfNotNull(shown.label, classWords(shown.toolClass)).joinToString(" · ").ifEmpty { null }) { shown.outcomes.forEach { OutcomeItem(it) } }
            }
            ItemGroup(title = stringResource(R.string.policies_applying)) {
                if (shown.policies.isEmpty()) Item(title = stringResource(R.string.policies_none_tool), titleLines = 0, titleColor = HappyTheme.colors.textSecondary)
                shown.policies.forEach { ApplicableItem(it, onOpen) }
            }
        }
    }
}

@Composable
private fun OutcomeItem(outcome: PolicyOutcome) {
    val colors = HappyTheme.colors
    val (words, color) = when (outcome.status) {
        "allowed" -> stringResource(R.string.policies_allowed) to colors.success
        "denied" -> stringResource(R.string.policies_denied) to colors.textDestructive
        ApplicablePolicies.ON_USE -> stringResource(R.string.policies_on_use) to colors.textSecondary
        // An answer this app doesn't know is shown as the server says it.
        else -> outcome.status to colors.textSecondary
    }
    Item(
        title = outcome.label,
        titleLines = 0,
        subtitle = outcome.message ?: if (outcome.status == ApplicablePolicies.ON_USE) stringResource(R.string.policies_on_use_about) else null,
        subtitleLines = 0,
        rightElement = { Text(words, style = ItemSpec.title, color = color) },
        modifier = Modifier.testTag(PolicyTags.outcome(outcome.id)),
    )
}

/** What kind of tool it is; a kind this app doesn't know is the server's own word. */
@Composable
private fun classWords(toolClass: String?): String? = when (toolClass) {
    null, "" -> null
    "read" -> stringResource(R.string.policies_class_read)
    "safe" -> stringResource(R.string.policies_class_safe)
    "destructive" -> stringResource(R.string.policies_class_destructive)
    "paid" -> stringResource(R.string.policies_class_paid)
    else -> toolClass
}

/** A policy where it applies: what the server says of it there, under its description. */
@Composable
private fun ApplicableItem(applicable: ApplicablePolicy, onOpen: (String) -> Unit) {
    val notes = listOfNotNull(
        stringResource(R.string.policies_code_decides).takeIf { applicable.effect == ApplicablePolicies.ON_USE },
        stringResource(R.string.policies_not_you).takeIf { !applicable.appliesToYou },
    )
    PolicyItem(applicable.policy, onOpen, note = notes.joinToString(" · ").ifEmpty { null })
}

@Composable
private fun PolicyItem(policy: Policy, onOpen: (String) -> Unit, note: String? = null, noteLines: Int = PolicySpec.rowLines) {
    Item(
        title = policy.words(),
        titleLines = PolicySpec.rowLines,
        subtitle = note,
        subtitleLines = noteLines,
        rightElement = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Marks(policy)
                Icon(Ionicon.ChevronForward, ItemSpec.chevronSize, HappyTheme.colors.grouped.chevron, Modifier.padding(start = ItemSpec.chevronGap))
            }
        },
        onClick = { onOpen(policy.id) },
        modifier = Modifier.testTag(PolicyTags.policy(policy.id)),
    )
}

@Composable
private fun Policy.words(): String = description.ifBlank { stringResource(R.string.policies_no_description) }

/** Deny in the destructive ink and Off in grey, each a small word on its own tint; an allowing policy that is on wears none. */
@Composable
private fun Marks(policy: Policy, off: Boolean = true) {
    val colors = HappyTheme.colors
    Row(horizontalArrangement = Arrangement.spacedBy(PolicySpec.markGap)) {
        if (policy.denies) Mark(R.string.policies_deny, colors.textDestructive, PolicyTags.DENY)
        if (off && !policy.enabled) Mark(R.string.policies_off, colors.textSecondary, PolicyTags.OFF)
    }
}

@Composable
private fun Mark(@StringRes words: Int, ink: Color, tag: String) {
    Text(
        stringResource(words),
        style = PolicySpec.mark,
        color = ink,
        maxLines = 1,
        modifier = Modifier
            .testTag(tag)
            .clip(RoundedCornerShape(PolicySpec.markRadius))
            .background(ink.copy(alpha = 0.12f))
            .padding(horizontal = PolicySpec.markPaddingH, vertical = PolicySpec.markPaddingV),
    )
}

/** "Steve", "Steve, through an agent", or the server itself for a policy it came with. */
@Composable
private fun PolicyAuthor.words(people: Map<String, TeamUser>): String {
    val person = userId?.let { id -> people[id]?.name?.takeIf(String::isNotBlank) ?: stringResource(R.string.plugins_some_member) }
    return when {
        person != null && agentId != null -> stringResource(R.string.policies_by_agent, person)
        person != null -> person
        agentId != null -> stringResource(R.string.policies_by_an_agent)
        else -> stringResource(R.string.policies_by_server)
    }
}

/**
 * What was read; else null, with why there is nothing yet in its place:
 * loading, no permission, [missing] where the server has no such thing for
 * the reader (`404`), a plugin that can't list its tools just now, or the
 * network.
 */
@Composable
private fun <T> Live<T>.shown(ready: Boolean = true, @StringRes missing: Int): T? {
    when {
        this is Live.Failed -> {
            val status = (error as? AgentApiException)?.status
            StateItem(
                when {
                    ApplicablePolicies.toolsUnavailable(error) -> stringResource(R.string.policies_tools_unavailable)
                    status == 403 -> stringResource(R.string.policies_forbidden)
                    status == 404 || status == 405 || status == 501 -> stringResource(missing)
                    else -> networkProblem(R.string.policies_failed)
                },
            )
        }
        this is Live.Ready && ready -> return value
        else -> ItemGroup { Item(title = stringResource(R.string.common_loading), loading = true) }
    }
    return null
}

/** The one row of a page with nothing to list. */
@Composable
private fun StateItem(words: String) {
    ItemGroup { Item(title = words, titleLines = 0, titleColor = HappyTheme.colors.textSecondary, modifier = Modifier.testTag(PolicyTags.STATE)) }
}

/** [ItemGroup]'s heading, over a card the lazy list draws row by row. */
@Composable
private fun GroupTitle(title: String) {
    Text(
        title.uppercase(),
        style = ItemGroupSpec.header,
        color = HappyTheme.colors.grouped.sectionTitle,
        modifier = Modifier
            .fillMaxWidth()
            .contentMaxWidth(LocalWindowLayout.current)
            .padding(horizontal = ItemGroupSpec.paddingHorizontal + ItemGroupSpec.headerPaddingHorizontal)
            .padding(top = ItemGroupSpec.headerPaddingTop, bottom = ItemGroupSpec.headerPaddingBottom)
            .semantics { heading() },
    )
}

/** One row of [ItemGroup]'s card, its corners round only at the card's ends. */
@Composable
private fun CardPart(first: Boolean, last: Boolean, content: @Composable () -> Unit) {
    val top = if (first) ItemGroupSpec.cardRadius else 0.dp
    val bottom = if (last) ItemGroupSpec.cardRadius else 0.dp
    Box(
        Modifier
            .fillMaxWidth()
            .contentMaxWidth(LocalWindowLayout.current)
            .padding(horizontal = ItemGroupSpec.paddingHorizontal + ItemGroupSpec.cardMarginHorizontal)
            .clip(RoundedCornerShape(topStart = top, topEnd = top, bottomStart = bottom, bottomEnd = bottom))
            .background(HappyTheme.colors.surfaceHigh),
    ) { content() }
}
