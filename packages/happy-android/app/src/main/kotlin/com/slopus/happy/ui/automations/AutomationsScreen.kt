package com.slopus.happy.ui.automations

import android.content.res.Resources
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.Permission
import com.slopus.happy.shares.AutomatonInfo
import com.slopus.happy.shares.AutomatonOutcome
import com.slopus.happy.shares.AutomatonState
import com.slopus.happy.shares.AutomatonStatus
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.Item
import com.slopus.happy.ui.components.ItemGroup
import com.slopus.happy.ui.components.ItemList
import com.slopus.happy.ui.components.ItemSpec
import com.slopus.happy.ui.components.Screen
import com.slopus.happy.ui.components.StackHeader
import com.slopus.happy.ui.components.StartedEffect
import com.slopus.happy.ui.components.StateArt
import com.slopus.happy.ui.components.StatePage
import com.slopus.happy.ui.components.avatar.PlaceholderAvatar
import com.slopus.happy.ui.connection.ActionMenu
import com.slopus.happy.ui.connection.EntityAvatarEdits
import com.slopus.happy.ui.connection.EntityIconTarget
import com.slopus.happy.ui.connection.HoldAction
import com.slopus.happy.ui.connection.rememberEntityAvatarEdits
import com.slopus.happy.ui.connection.LocalAgentPictures
import com.slopus.happy.ui.connection.RowTile
import com.slopus.happy.ui.conversation.openChiefOfStaff
import com.slopus.happy.ui.conversation.openConversation
import com.slopus.happy.ui.page
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.delay
import kotlinx.serialization.Serializable

/** The automata a Happy Cloud server's person sees, home's Automations row (desktop's Automations page). */
@Serializable data class AutomationsRoute(val connectionId: String)

object AutomationsTags {
    const val LIST = "automations.list"
    const val EMPTY = "automations.empty"
    fun automation(id: String) = "automations.automation.$id"
    fun lock(id: String) = "automations.automation.$id.lock"
    fun pill(id: String) = "automations.automation.$id.pill"
}

/** Sizes of the Automations page, on [Item]'s metrics. */
object AutomationsSpec {
    val lock = 14.dp
    val lockGap = 4.dp
    val avatarRadius = 8.dp
    val pill = happyTextStyle(fontSize = 12, lineHeight = 16, weight = FontWeight.SemiBold)
    val pillPaddingH = 8.dp
    val pillPaddingV = 2.dp
    val pillGap = 4.dp
    /** "Updated 5m ago" moves on each half minute while the page shows. */
    const val TICK = 30_000L
}

/** The Automations page. AgentConnectionRoutes registers it with the agent's other places. */
fun NavGraphBuilder.automationRoutes(graph: AppGraph, nav: NavHostController) {
    page<AutomationsRoute> { entry -> AutomationsPage(graph, nav, entry.toRoute()) }
}

@Composable
private fun AutomationsPage(graph: AppGraph, nav: NavHostController, route: AutomationsRoute) {
    val session = remember(route.connectionId) { graph.agentSessions.session(route.connectionId) }
    // Live from the session's shares: read again on every `automaton.*` event.
    val listed = session?.shares?.state?.collectAsStateWithLifecycle()?.value?.listed
    val askChief = session?.permissions?.collectAsStateWithLifecycle()?.value?.allows(Permission.BOTS_MANAGE) == true
    val draft = stringResource(R.string.automations_ask_chief_draft)
    val chief = session?.chiefOfStaffName?.collectAsStateWithLifecycle()?.value
    // Edit, where the server gives automata every avatar kind: greyed for whoever may not change one.
    val everywhere = session?.entityAvatarsEverywhereAvailable?.collectAsStateWithLifecycle()?.value == true
    val writes = session?.permissions?.collectAsStateWithLifecycle()?.value?.canWrite == true
    val edits = session?.let { rememberEntityAvatarEdits(it) }
    androidx.compose.runtime.CompositionLocalProvider(LocalAgentPictures provides session?.pictures) {
        AutomationsScreen(
            automata = if (session == null) emptyList() else listed,
            onBack = { nav.popBackStack() },
            onOpen = { agentId -> nav.openConversation(route.connectionId, agentId) },
            onAskChief = if (askChief) ({ nav.openChiefOfStaff(route.connectionId, draft) }) else null,
            chiefName = chief,
            onEdit = if (everywhere && session != null && edits != null) ({ automaton -> editAutomaton(session, edits, automaton) }) else null,
            // Its picture or its name: greyed only where neither is the person's.
            editable = { automatonEditable(it, writes) },
        )
    }
}

/** Whether [automaton]'s Edit is the person's: its picture or its name, as the server says; [writes] where an older one doesn't. */
internal fun automatonEditable(automaton: AutomatonInfo, writes: Boolean): Boolean =
    if (automaton.canEdit == null && automaton.canRename == null) writes else automaton.canEdit == true || automaton.canRename == true

/**
 * An automaton's Edit: its picture, icon, art or emoji, and its name (`PATCH /v0/automata/:id`)
 * where the server says it is the person's (`canRename`); read only where not. Its name alone where its
 * picture isn't theirs (`canEdit` no).
 */
internal fun editAutomaton(session: com.slopus.happy.agent.AgentSession, edits: EntityAvatarEdits, automaton: AutomatonInfo) {
    val target = EntityIconTarget(automaton.id, automaton.name, automaton.icon) { size, radius ->
        PlaceholderAvatar(automaton.id, size, shape = RoundedCornerShape(radius))
    }
    edits.edit(target, change = if (automaton.canEdit == false) null else ({ change ->
        com.slopus.happy.agent.EntityAvatarChange.send(session.client, com.slopus.happy.agent.EntityIcon.automatonPath(automaton.id), change)
        // Its row wears it once the list is read again, as `automaton.updated` has it read.
        session.shares.askAutomata()
    }), rename = if (automaton.canRename == true) ({ name ->
        val trimmed = name.trim()
        if (trimmed.isNotEmpty() && trimmed != automaton.name) {
            session.client.send("PATCH", "/v0/automata/${com.slopus.happy.agent.AgentClient.escape(automaton.id)}", kotlinx.serialization.json.buildJsonObject { put("name", kotlinx.serialization.json.JsonPrimitive(trimmed)) })
            session.shares.askAutomata()
        }
    }) else null)
}

/**
 * Every automaton the person sees but the archived, in the server's order,
 * live ([automata] null while the first read is on its way). A row is its
 * picture (or its placeholder), its name with a lock where only named
 * people see it, its status's title under it, and on the right where it
 * stands as a pill over when that last changed. A row opens its
 * conversation. Empty, the Chief of Staff is offered where [onAskChief], by
 * its name as the server calls it ([chiefName]; the generic words until known).
 */
@Composable
fun AutomationsScreen(
    automata: List<AutomatonInfo>?,
    onBack: () -> Unit,
    onOpen: (agentId: String) -> Unit,
    onAskChief: (() -> Unit)? = null,
    chiefName: String? = null,
    now: Long = rememberNow(),
    /** A held row's Edit (`capabilities.entityAvatarsEverywhere`); null offers none. */
    onEdit: ((AutomatonInfo) -> Unit)? = null,
    /** Whether the person may change an automaton: its Edit is greyed where not, never hidden. */
    editable: (AutomatonInfo) -> Boolean = { true },
) {
    val chief = chiefName ?: stringResource(R.string.conversation_chief_of_staff)
    val shown = remember(automata) { automata?.filter { !it.archived } }
    Screen(header = { StackHeader(stringResource(R.string.automations_title), onBack) }) {
        when {
            shown == null -> ItemList(modifier = Modifier.testTag(AutomationsTags.LIST)) {
                ItemGroup { Item(title = stringResource(R.string.automations_loading), loading = true, showChevron = false) }
            }
            shown.isEmpty() -> StatePage(
                tag = AutomationsTags.EMPTY,
                art = StateArt.Make,
                title = stringResource(R.string.automations_empty),
                body = stringResource(R.string.automations_empty_body, chief),
                action = onAskChief?.let { stringResource(R.string.automations_ask_chief, chief) to it },
            )
            else -> ItemList(modifier = Modifier.testTag(AutomationsTags.LIST)) {
                ItemGroup {
                    shown.forEach { automaton ->
                        AutomationRow(automaton, now, automaton.agentId?.let { agentId -> { onOpen(agentId) } }, onEdit?.let { edit -> { edit(automaton) } }, editable(automaton))
                    }
                }
            }
        }
    }
}

@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
private fun AutomationRow(automaton: AutomatonInfo, now: Long, onOpen: (() -> Unit)?, onEdit: (() -> Unit)? = null, editable: Boolean = true) {
    val colors = HappyTheme.colors
    val resources = LocalResources.current
    val interaction = remember { MutableInteractionSource() }
    val status = automaton.status
    var held by remember { androidx.compose.runtime.mutableStateOf(false) }
    val edit = stringResource(R.string.entity_icon_edit)
    Box {
        if (onEdit != null) {
            ActionMenu(held, listOf(HoldAction(edit, Ionicon.CreateOutline, enabled = editable) { onEdit() }), onDismiss = { held = false })
        }
        Row(
            Modifier
                .fillMaxWidth()
                .testTag(AutomationsTags.automation(automaton.id))
                .then(
                    if (onOpen != null || onEdit != null) Modifier.combinedClickable(
                        interactionSource = interaction, indication = ripple(color = colors.text), role = Role.Button,
                        onLongClick = onEdit?.let { { held = true } },
                        onClick = { onOpen?.invoke() },
                    )
                    else Modifier,
                )
                .defaultMinSize(minHeight = ItemSpec.minHeight)
                .padding(horizontal = ItemSpec.paddingHorizontal, vertical = ItemSpec.paddingVertical),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            com.slopus.happy.ui.automata.AutomatonFace(com.slopus.happy.ui.automata.AutomatonSign.of(automaton), ItemSpec.iconSize, AutomationsSpec.avatarRadius)
            Spacer(Modifier.width(ItemSpec.iconGap))
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        automaton.name.ifBlank { stringResource(R.string.search_kind_automaton) },
                        style = ItemSpec.title,
                        color = colors.text,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                    if (automaton.restricted) {
                        Icon(
                            Ionicon.LockClosed,
                            AutomationsSpec.lock,
                            colors.textSecondary,
                            Modifier.padding(start = AutomationsSpec.lockGap).testTag(AutomationsTags.lock(automaton.id)),
                            contentDescription = stringResource(R.string.automations_restricted),
                        )
                    }
                }
                status?.title?.takeIf { it.isNotBlank() }?.let {
                    Text(it, style = ItemSpec.subtitle, color = colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            if (status != null) {
                Spacer(Modifier.width(ItemSpec.rightSectionGap))
                Column(horizontalAlignment = Alignment.End) {
                    AutomatonStatusPill(status, Modifier.testTag(AutomationsTags.pill(automaton.id)))
                    Spacer(Modifier.size(AutomationsSpec.pillGap))
                    Text(updatedText(resources, status.updatedAt, now), style = ItemSpec.subtitle, color = colors.textSecondary, maxLines = 1)
                }
            }
            if (onOpen != null) {
                Icon(Ionicon.ChevronForward, ItemSpec.chevronSize, colors.grouped.chevron, Modifier.padding(start = ItemSpec.chevronGap))
            }
        }
    }
}

/**
 * Where an automaton stands, in one pill (desktop's activity pill): ongoing
 * blue, blocked orange, paused grey; completed green for a success, red for
 * a failure, grey when canceled. Its words are the agent's own where it set
 * them, else the state's, a completed one's with how it ended.
 */
@Composable
internal fun AutomatonStatusPill(status: AutomatonStatus, modifier: Modifier = Modifier) {
    val dark = HappyTheme.colors.dark
    val tone = when (status.state) {
        AutomatonState.Ongoing -> RowTile.Blue
        AutomatonState.Blocked -> RowTile.Orange
        AutomatonState.Paused -> RowTile.Gray
        AutomatonState.Completed -> when (status.outcome) {
            AutomatonOutcome.Success -> RowTile.Green
            AutomatonOutcome.Failure -> RowTile.Red
            AutomatonOutcome.Canceled, null -> RowTile.Gray
        }
    }
    val words = status.label ?: stateWords(status)
    Box(modifier.clip(RoundedCornerShape(50)).background(tone.fill(dark)).padding(horizontal = AutomationsSpec.pillPaddingH, vertical = AutomationsSpec.pillPaddingV)) {
        Text(words, style = AutomationsSpec.pill, color = tone.ink(dark), maxLines = 1)
    }
}

@Composable
private fun stateWords(status: AutomatonStatus): String {
    val state = stringResource(
        when (status.state) {
            AutomatonState.Ongoing -> R.string.automations_state_ongoing
            AutomatonState.Blocked -> R.string.automations_state_blocked
            AutomatonState.Paused -> R.string.automations_state_paused
            AutomatonState.Completed -> R.string.automations_state_completed
        },
    )
    val outcome = when (status.outcome) {
        AutomatonOutcome.Success -> R.string.automations_outcome_success
        AutomatonOutcome.Failure -> R.string.automations_outcome_failure
        AutomatonOutcome.Canceled -> R.string.automations_outcome_canceled
        null -> null
    }
    return if (status.state == AutomatonState.Completed && outcome != null) "$state · ${stringResource(outcome)}" else state
}

/** "Updated 5m ago", or "Updated just now" within the minute. */
private fun updatedText(resources: Resources, at: Long, now: Long): String =
    if (now - at < 60_000) resources.getString(R.string.automations_updated_now)
    else resources.getString(R.string.automations_updated, com.slopus.happy.ui.chat.compactAgo(resources, at, now))

/** Now, ticking each half minute while the page shows. */
@Composable
private fun rememberNow(): Long {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    StartedEffect(Unit) {
        while (true) {
            now = System.currentTimeMillis()
            delay(AutomationsSpec.TICK)
        }
    }
    return now
}
