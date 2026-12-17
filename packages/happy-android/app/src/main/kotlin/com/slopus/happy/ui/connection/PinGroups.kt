package com.slopus.happy.ui.connection

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import com.slopus.happy.R
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.ConversationKind
import com.slopus.happy.agent.IconChange
import com.slopus.happy.agent.NewPinGroup
import com.slopus.happy.agent.PinChange
import com.slopus.happy.agent.PinIcon
import com.slopus.happy.agent.TaskPins
import com.slopus.happy.ui.components.DialogWindowMotion
import com.slopus.happy.ui.components.GlyphIcon
import com.slopus.happy.ui.components.GlyphNames
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.IoniconsFamily
import com.slopus.happy.ui.components.Item
import com.slopus.happy.ui.components.OcticonsFamily
import com.slopus.happy.ui.components.PageDialog
import com.slopus.happy.ui.components.TrackOverlay
import com.slopus.happy.ui.call.SheetStatusIcons
import com.slopus.happy.ui.layout.ContentTokens
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.launch

/**
 * Home's pin groups (happy-cluster docs/pinned-tasks.md): each group's
 * title over its card, "Recent" over the tasks in none. A title stands on
 * the page, its icon on the rows' marks' keyline ([AgentHomeSpec.markInset]
 * in from the card's edge), 36 high at the default font scale; a tap folds
 * the card away or back, which the server keeps for every device.
 */
object PinGroupSpec {
    /** Where a title's icon starts: the cards' inset and their rows' mark inset. */
    val start = AgentHomeSpec.cardInset + AgentHomeSpec.markInset
    val end = AgentHomeSpec.cardInset + 4.dp
    val minHeight = 36.dp
    /** Under a title, before its card. */
    val bottom = 6.dp
    val icon = 20.dp
    val iconGap = 8.dp
    val iconRadius = 5.dp
    val chevron = 16.dp
    val title = happyTextStyle(fontSize = 15, lineHeight = 20, weight = FontWeight.SemiBold)
    /** The editor's glyph choices: one 44 square each. */
    val choice = 44.dp
    val choiceGlyph = 22.dp
}

object PinGroupTags {
    fun header(id: String) = "pinGroup.header.$id"
    fun more(id: String) = "pinGroup.more.$id"
    fun badge(id: String) = "pinGroup.badge.$id"
    fun shared(id: String) = "pinGroup.shared.$id"
    const val SHEET = "pinGroup.sheet"
    fun sheetGroup(id: String) = "pinGroup.sheet.$id"
    const val SHEET_NEW = "pinGroup.sheet.new"
    const val EDITOR = "pinGroup.editor"
    const val EDITOR_NAME = "pinGroup.editor.name"
    const val EDITOR_SAVE = "pinGroup.editor.save"
    const val EDITOR_PHOTO = "pinGroup.editor.photo"
    fun choice(name: String) = "pinGroup.editor.choice.$name"
}

/**
 * The glyphs the editor offers, by their wire names: bare Ionicons names,
 * as desktop and iOS write them. Any other name another app set draws too
 * ([pinGlyph]).
 */
val PIN_GLYPHS = listOf(
    "folder-outline", "star-outline", "heart-outline", "flag-outline", "bookmark-outline", "briefcase-outline",
    "rocket-outline", "bulb-outline", "flash-outline", "code-slash-outline", "bug-outline", "construct-outline",
    "people-outline", "home-outline", "calendar-outline", "trophy-outline", "school-outline", "musical-notes-outline",
)

/**
 * A glyph name on the wire as the font and codepoint that draw it: a bare
 * or `ionicons:` name from Ionicons, an `octicons:` name from Octicons
 * (the fonts happy-app bundles, so it draws what desktop draws); anything
 * else desktop's folder.
 */
fun pinGlyph(name: String): Pair<FontFamily, Int> {
    val folder = IoniconsFamily to Ionicon.FolderOutline.codepoint
    return when {
        name.startsWith("octicons:") -> GlyphNames.octicon(name.removePrefix("octicons:"))?.let { OcticonsFamily to it }
        else -> GlyphNames.ionicon(name.removePrefix("ionicons:"))?.let { IoniconsFamily to it }
    } ?: folder
}

/** Where the server serves a folder's picture (§1.4). */
fun folderImagePath(folderId: String) = "/v0/folders/${com.slopus.happy.agent.AgentClient.escape(folderId)}/image"

/** Where the server serves a group's picture. */
fun pinGroupImagePath(groupId: String) = "/v0/task-pin-groups/${com.slopus.happy.agent.AgentClient.escape(groupId)}/image"

/** A group's icon at [size]: its glyph in [color], or its picture (at [imagePath]) over its ThumbHash; nothing for none. */
@Composable
fun PinGroupIconView(groupId: String, icon: PinIcon?, size: Dp, color: Color, imagePath: String = pinGroupImagePath(groupId)) {
    when (icon) {
        is PinIcon.Glyph -> pinGlyph(icon.name).let { (family, codepoint) -> GlyphIcon(codepoint, family, size, color) }
        // A new picture comes with a new ThumbHash, so it is read anew.
        is PinIcon.Image -> AgentPicture(imagePath, icon.thumbhash, size, PinGroupSpec.iconRadius)
        null -> Unit
    }
}

/** What a group's title does: fold it, and its menu's items (a pin group's, or a folder's). */
interface GroupHeaderControls {
    fun toggle(row: AgentFeedRow.PinGroupHeader)
    fun groupActions(row: AgentFeedRow.PinGroupHeader): List<HoldAction>
}

/** One thing a held row's or a group title's menu does. */
@Immutable
data class HoldAction(val title: String, val icon: Ionicon, val destructive: Boolean = false, val run: () -> Unit)

/**
 * A group's title: its icon, its name, then ⋯ (its menu, also a hold's) and
 * the chevron, down while open, sideways while folded. A tap folds or unfolds it.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun PinGroupHeaderRow(row: AgentFeedRow.PinGroupHeader, modifier: Modifier, controls: GroupHeaderControls?) {
    val colors = HappyTheme.colors
    var menu by remember { mutableStateOf(false) }
    val actions = controls?.groupActions(row).orEmpty()
    // Folded, a folder says what waits inside (§1.8): the mentions of the person, else how many are unread.
    val waiting = when {
        !row.collapsed -> null
        row.mentions > 0 -> pluralStringResource(R.plurals.messaging_mention_count, row.mentions, row.mentions)
        row.unread > 0 -> pluralStringResource(R.plurals.messaging_unread_count, row.unread, row.unread)
        else -> null
    }
    val state = listOfNotNull(stringResource(if (row.collapsed) R.string.pins_collapsed else R.string.pins_expanded), waiting).joinToString(", ")
    val more = stringResource(R.string.pins_group_actions)
    Row(
        modifier
            .contentMaxWidth(LocalWindowLayout.current)
            .heightIn(min = PinGroupSpec.minHeight)
            .testTag(PinGroupTags.header(row.id))
            .combinedClickable(
                enabled = controls != null,
                role = Role.Button,
                onLongClick = { if (actions.isNotEmpty()) menu = true },
            ) { controls?.toggle(row) }
            .semantics {
                heading()
                stateDescription = state
                customActions = actions.map { action -> CustomAccessibilityAction(action.title) { action.run(); true } }
            }
            .padding(start = PinGroupSpec.start, end = PinGroupSpec.end, bottom = PinGroupSpec.bottom),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // A folder with no icon wears desktop's folder; a pin group none.
        val icon = row.icon ?: PinIcon.Glyph("folder-outline").takeIf { row.folder }
        if (icon != null) {
            Box(Modifier.padding(end = PinGroupSpec.iconGap).size(PinGroupSpec.icon), contentAlignment = Alignment.Center) {
                PinGroupIconView(row.id, icon, PinGroupSpec.icon, colors.textSecondary, if (row.folder) folderImagePath(row.id) else pinGroupImagePath(row.id))
            }
        }
        // The name, and a shared folder's mark right after it; both give way to the controls at the end.
        Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
            Text(
                row.name,
                style = PinGroupSpec.title,
                color = colors.textSecondary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f, fill = false),
            )
            if (row.shared) {
                Icon(Ionicon.PeopleOutline, 16.dp, colors.textSecondary, contentDescription = stringResource(R.string.folders_shared), modifier = Modifier.padding(start = 6.dp).testTag(PinGroupTags.shared(row.id)))
            }
        }
        if (row.collapsed && (row.mentions > 0 || row.unread > 0)) {
            com.slopus.happy.ui.messaging.UnreadBadge(
                if (row.mentions > 0) row.mentions else row.unread, mentioned = row.mentions > 0, at = row.mentions > 0,
                modifier = Modifier.padding(horizontal = 4.dp).testTag(PinGroupTags.badge(row.id)),
            )
        }
        if (actions.isNotEmpty()) {
            Box {
                IconButton(onClick = { menu = true }, modifier = Modifier.size(28.dp).testTag(PinGroupTags.more(row.id))) {
                    Icon(Ionicon.EllipsisHorizontal, 18.dp, colors.textSecondary, contentDescription = more)
                }
                ActionMenu(menu, actions) { menu = false }
            }
        }
        Box(Modifier.size(28.dp), contentAlignment = Alignment.Center) {
            Icon(Ionicon.ChevronDown, PinGroupSpec.chevron, colors.textSecondary, modifier = Modifier.rotate(if (row.collapsed) -90f else 0f))
        }
    }
}

/** [actions] as a Material drop-down. */
@Composable
internal fun ActionMenu(expanded: Boolean, actions: List<HoldAction>, onDismiss: () -> Unit) {
    val colors = HappyTheme.colors
    DropdownMenu(expanded = expanded, onDismissRequest = onDismiss) {
        for (action in actions) {
            val tint = if (action.destructive) colors.textDestructive else colors.text
            DropdownMenuItem(
                text = { Text(action.title, color = tint) },
                leadingIcon = { Icon(action.icon, 20.dp, tint) },
                onClick = {
                    onDismiss()
                    action.run()
                },
            )
        }
    }
}

/** What is open over home for the pins: the group picker for a task, the editor, or a deletion to confirm. */
private sealed interface PinDialog {
    /** Pick a group for [taskId]; [from] is the group it is in when moving. */
    data class Pick(val taskId: String, val from: String?) : PinDialog
    /** Make a group with [taskId] in it. */
    data class New(val taskId: String) : PinDialog
    data class Edit(val groupId: String) : PinDialog
    data class Delete(val groupId: String) : PinDialog
}

/**
 * Home's pin actions over [pins] (the feed's, changes made here shown):
 * a held task's menu, a group title's, folding, and the sheets and dialogs
 * they open ([Dialogs]). Every change goes through [change].
 */
@Stable
class PinControls internal constructor(
    pins: TaskPins,
    private val change: (PinChange) -> Unit,
    private val words: PinWords,
    /** Archives a draft task; null offers no Discard draft. */
    private val discard: ((taskId: String) -> Unit)? = null,
) : GroupHeaderControls {
    /** The feed's, set as home composes; read by the menus when they open and by [Dialogs] after it. */
    var pins: TaskPins = pins
        internal set
    private var dialog by mutableStateOf<PinDialog?>(null)

    override fun toggle(row: AgentFeedRow.PinGroupHeader) =
        change(PinChange.Update(row.id, collapsed = !row.collapsed, mutationId = PinChange.newGroupId()))

    /**
     * A held task row's: Pin (to a group, or a new one) while in Recent; in
     * a group, Move up and Move down within it, Move to group…, and Unpin.
     * Nothing for a row that is no task's own.
     */
    fun taskActions(row: AgentFeedRow.Conversation): List<HoldAction> {
        val taskId = row.taskId ?: return emptyList()
        if (row.kind != ConversationKind.Task || row.depth != 0) return emptyList()
        // A draft's last action throws it away (archives it), as any other task's archive would.
        val discarding = discard?.takeIf { row.draft }?.let { HoldAction(words.discardDraft, Ionicon.TrashOutline, destructive = true) { it(taskId) } }
        val group = row.pinGroupId?.let(pins::group)
            ?: return listOfNotNull(HoldAction(words.pin, Ionicon.PinOutline) { dialog = PinDialog.Pick(taskId, null) }, discarding)
        val tasks = group.tasks.map { it.taskId }
        val at = tasks.indexOf(taskId)
        return buildList {
            if (at > 0) add(HoldAction(words.moveUp, Ionicon.ArrowUp) { pinAt(taskId, group.id, tasks.getOrNull(at - 2)) })
            if (at in 0 until tasks.lastIndex) add(HoldAction(words.moveDown, Ionicon.ArrowDown) { pinAt(taskId, group.id, tasks[at + 1]) })
            add(HoldAction(words.moveToGroup, Ionicon.MoveOutline) { dialog = PinDialog.Pick(taskId, group.id) })
            add(HoldAction(words.unpin, Ionicon.Pin) { change(PinChange.Unpin(taskId, PinChange.newGroupId())) })
            discarding?.let(::add)
        }
    }

    /** A group title's: Edit, Remove image (one set), Move up and down among the groups, Delete group. */
    override fun groupActions(row: AgentFeedRow.PinGroupHeader): List<HoldAction> {
        val ids = pins.groups.map { it.id }
        val at = ids.indexOf(row.id)
        if (at < 0) return emptyList()
        return buildList {
            add(HoldAction(words.edit, Ionicon.CreateOutline) { dialog = PinDialog.Edit(row.id) })
            if (row.icon is PinIcon.Image) add(HoldAction(words.removeImage, Ionicon.ImageOutline) { change(PinChange.Update(row.id, icon = IconChange.Clear, mutationId = PinChange.newGroupId())) })
            if (at > 0) add(HoldAction(words.moveUp, Ionicon.ArrowUp) { change(PinChange.Reorder(row.id, ids.getOrNull(at - 2), PinChange.newGroupId())) })
            if (at < ids.lastIndex) add(HoldAction(words.moveDown, Ionicon.ArrowDown) { change(PinChange.Reorder(row.id, ids[at + 1], PinChange.newGroupId())) })
            add(HoldAction(words.delete, Ionicon.TrashOutline, destructive = true) { dialog = PinDialog.Delete(row.id) })
        }
    }

    private fun pinAt(taskId: String, groupId: String, afterTaskId: String?) =
        change(PinChange.Pin(taskId, groupId, afterTaskId, PinChange.newGroupId()))

    /** Into [groupId], last there; a move within its own group goes last too. */
    private fun pinInto(taskId: String, groupId: String) {
        val last = pins.group(groupId)?.tasks?.lastOrNull { it.taskId != taskId }?.taskId
        pinAt(taskId, groupId, last)
    }

    /** The picker, the editor and the confirmation, whichever is open. */
    @Composable
    fun Dialogs() {
        when (val open = dialog) {
            null -> Unit
            is PinDialog.Pick -> PinToGroupSheet(
                pins = pins,
                moving = open.from != null,
                current = open.from,
                onPick = { groupId ->
                    dialog = null
                    if (groupId != open.from) pinInto(open.taskId, groupId)
                },
                onNew = { dialog = PinDialog.New(open.taskId) },
                onDismiss = { dialog = null },
            )
            is PinDialog.New -> PinGroupEditor(
                title = stringResource(R.string.pins_new_group_title),
                groupId = null,
                name = "",
                icon = null,
                onDismiss = { dialog = null },
            ) { name, icon, photo ->
                dialog = null
                val id = PinChange.newGroupId()
                // The new group goes last, under the others; a picture follows the pin that makes it.
                val glyph = (icon as? IconChange.Set)?.glyph
                change(PinChange.PinNew(open.taskId, NewPinGroup(id, name, glyph, pins.groups.lastOrNull()?.id), PinChange.newGroupId()))
                photo?.let { change(PinChange.Image(id, it, "image/jpeg", PinChange.newGroupId())) }
            }
            is PinDialog.Edit -> {
                val group = pins.group(open.groupId)
                if (group == null) {
                    LaunchedEffect(Unit) { dialog = null }
                    return
                }
                PinGroupEditor(
                    title = stringResource(R.string.pins_edit_group_title),
                    groupId = group.id,
                    name = group.name,
                    icon = group.icon,
                    onDismiss = { dialog = null },
                ) { name, icon, photo ->
                    dialog = null
                    if (name != group.name || icon != IconChange.Keep) {
                        change(PinChange.Update(group.id, name = name.takeIf { it != group.name }, icon = icon, mutationId = PinChange.newGroupId()))
                    }
                    photo?.let { change(PinChange.Image(group.id, it, "image/jpeg", PinChange.newGroupId())) }
                }
            }
            is PinDialog.Delete -> {
                val group = pins.group(open.groupId)
                if (group == null) {
                    LaunchedEffect(Unit) { dialog = null }
                    return
                }
                com.slopus.happy.ui.components.HappyAlert(
                    com.slopus.happy.ui.components.Alert(
                        title = stringResource(R.string.pins_delete_group_title, group.name),
                        message = stringResource(R.string.pins_delete_group_message),
                        buttons = listOf(
                            com.slopus.happy.ui.components.AlertButton(stringResource(R.string.common_cancel)),
                            com.slopus.happy.ui.components.AlertButton(stringResource(R.string.common_delete), destructive = true) {
                                change(PinChange.Delete(group.id, PinChange.newGroupId()))
                            },
                        ),
                    ),
                    onDismiss = { dialog = null },
                )
            }
        }
    }
}

/** The menus' words, read once where the controls are made. */
@Immutable
internal data class PinWords(
    val pin: String,
    val unpin: String,
    val moveToGroup: String,
    val moveUp: String,
    val moveDown: String,
    val edit: String,
    val removeImage: String,
    val delete: String,
    val discardDraft: String,
)

/**
 * Home's pin controls while the server keeps pins ([AgentFeed.pins]) and
 * the person may change them ([change]); null otherwise, and home offers
 * no Pin.
 */
@Composable
fun rememberPinControls(feed: AgentFeed, change: ((PinChange) -> Unit)?, discard: ((taskId: String) -> Unit)? = null): PinControls? {
    val pins = feed.pins ?: return null
    change ?: return null
    val words = PinWords(
        pin = stringResource(R.string.pins_pin),
        unpin = stringResource(R.string.pins_unpin),
        moveToGroup = stringResource(R.string.pins_move_to_group),
        moveUp = stringResource(R.string.pins_move_up),
        moveDown = stringResource(R.string.pins_move_down),
        edit = stringResource(R.string.pins_edit_group),
        removeImage = stringResource(R.string.pins_remove_image),
        delete = stringResource(R.string.pins_delete_group),
        discardDraft = stringResource(R.string.pins_discard_draft),
    )
    val changed by rememberUpdatedState(change)
    val discarded by rememberUpdatedState(discard)
    val controls = remember(words, discard != null) { PinControls(pins, { changed(it) }, words, discard?.let { { taskId: String -> discarded?.invoke(taskId) } }) }
    controls.pins = pins
    return controls
}

/**
 * The groups to pin a task into, or move it to, each with its icon and
 * how many it holds, the one it is in checked; then New group….
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PinToGroupSheet(pins: TaskPins, moving: Boolean, current: String?, onPick: (String) -> Unit, onNew: () -> Unit, onDismiss: () -> Unit) {
    val colors = HappyTheme.colors
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()
    fun close(then: () -> Unit) {
        scope.launch {
            sheet.hide()
            then()
        }
    }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheet, containerColor = colors.surface, sheetMaxWidth = ContentTokens.sheetMaxWidth) {
        SheetStatusIcons()
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).navigationBarsPadding().padding(bottom = 8.dp).testTag(PinGroupTags.SHEET)) {
            Text(
                stringResource(if (moving) R.string.pins_move_title else R.string.pins_pin_title),
                style = happyTextStyle(fontSize = 17, lineHeight = 22, weight = FontWeight.SemiBold),
                color = colors.text,
                modifier = Modifier.padding(start = 24.dp, end = 24.dp, bottom = 8.dp),
            )
            for (group in pins.groups) {
                Item(
                    title = group.name,
                    detail = group.tasks.size.toString(),
                    icon = {
                        Box(Modifier.size(28.dp), contentAlignment = Alignment.Center) {
                            PinGroupIconView(group.id, group.icon ?: PinIcon.Glyph("folder-outline"), 24.dp, colors.text)
                        }
                    },
                    rightElement = if (group.id == current) ({ Icon(Ionicon.Checkmark, 22.dp, colors.textLink) }) else null,
                    showChevron = false,
                    onClick = { close { onPick(group.id) } },
                    modifier = Modifier.testTag(PinGroupTags.sheetGroup(group.id)),
                )
            }
            Item(
                title = stringResource(R.string.pins_new_group),
                icon = { Box(Modifier.size(28.dp), contentAlignment = Alignment.Center) { Icon(Ionicon.AddOutline, 24.dp, colors.textLink) } },
                titleColor = colors.textLink,
                showChevron = false,
                onClick = { close(onNew) },
                modifier = Modifier.testTag(PinGroupTags.SHEET_NEW),
            )
        }
    }
}

/**
 * A group's name and icon (PromptModal's dialog, laid out as Material's
 * alert): the name, then the glyphs to choose from, None, and Choose photo,
 * which the photo picker fills ([rememberProfilePhotoPicker]: a square JPEG).
 * [onSave] gets the trimmed name, the icon's change and the photo's bytes.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun PinGroupEditor(
    title: String,
    groupId: String?,
    name: String,
    icon: PinIcon?,
    onDismiss: () -> Unit,
    /** Where the group's picture is served (a folder's own route). */
    imagePath: String? = groupId?.let(::pinGroupImagePath),
    namePlaceholder: String = stringResource(R.string.pins_group_name),
    onSave: (name: String, icon: IconChange, photo: ByteArray?) -> Unit,
) {
    val colors = HappyTheme.colors
    var value by remember { mutableStateOf(name) }
    // What the icon is now: the group's, a glyph picked, none, or a photo picked.
    var chosen by remember { mutableStateOf<PinIcon?>(icon) }
    var photo by remember { mutableStateOf<ByteArray?>(null) }
    var failed by remember { mutableStateOf(false) }
    val focus = remember { FocusRequester() }
    val picker = rememberProfilePhotoPicker(
        onPicked = { bytes ->
            photo = bytes
            failed = false
        },
        onFailed = { failed = true },
    )
    val valid = PinChange.groupName(value)
    val save = save@{
        val trimmed = valid ?: return@save
        val change = when {
            // The picture's PUT replaces whatever icon it had.
            photo != null -> IconChange.Keep
            chosen == icon -> IconChange.Keep
            chosen == null -> IconChange.Clear
            else -> (chosen as? PinIcon.Glyph)?.let(IconChange::Set) ?: IconChange.Keep
        }
        onSave(trimmed, change, photo)
    }
    TrackOverlay(true, onDismiss)
    PageDialog(onDismissRequest = onDismiss, properties = DialogProperties(dismissOnClickOutside = false, usePlatformDefaultWidth = false)) {
        DialogWindowMotion()
        Surface(
            shape = MaterialTheme.shapes.extraLarge,
            color = MaterialTheme.colorScheme.surfaceContainerHigh,
            tonalElevation = 6.dp,
            modifier = Modifier.padding(horizontal = 24.dp).widthIn(min = 280.dp, max = ContentTokens.dialogMaxWidth).testTag(PinGroupTags.EDITOR),
        ) {
            Column(Modifier.verticalScroll(rememberScrollState()).padding(24.dp)) {
                Text(title, style = MaterialTheme.typography.headlineSmall, color = MaterialTheme.colorScheme.onSurface, modifier = Modifier.padding(bottom = 16.dp))
                OutlinedTextField(
                    value = value,
                    onValueChange = { value = it.take(PinChange.NAME_MAX) },
                    singleLine = true,
                    shape = RoundedCornerShape(12.dp),
                    placeholder = { Text(namePlaceholder, maxLines = 1) },
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { save() }),
                    modifier = Modifier.fillMaxWidth().focusRequester(focus).testTag(PinGroupTags.EDITOR_NAME),
                )
                Text(
                    stringResource(R.string.pins_icon),
                    style = MaterialTheme.typography.labelLarge,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(top = 20.dp, bottom = 8.dp),
                )
                FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    val selectedBorder = colors.textLink
                    @Composable
                    fun Choice(tag: String, label: String, selected: Boolean, onClick: () -> Unit, content: @Composable () -> Unit) {
                        Box(
                            Modifier
                                .size(PinGroupSpec.choice)
                                .clip(RoundedCornerShape(12.dp))
                                .background(if (selected) colors.surfaceSelected else Color.Transparent)
                                .then(if (selected) Modifier.border(2.dp, selectedBorder, RoundedCornerShape(12.dp)) else Modifier)
                                .clickable(role = Role.RadioButton, onClick = onClick)
                                .semantics {
                                    contentDescription = label
                                    if (selected) stateDescription = label
                                }
                                .testTag(PinGroupTags.choice(tag)),
                            contentAlignment = Alignment.Center,
                        ) { content() }
                    }
                    val none = stringResource(R.string.pins_no_icon)
                    Choice("none", none, photo == null && chosen == null, { chosen = null; photo = null }) {
                        Text("—", color = colors.textSecondary)
                    }
                    // The picture the group has, and one just picked.
                    if (icon is PinIcon.Image && groupId != null) {
                        Choice("image", stringResource(R.string.pins_current_image), photo == null && chosen == icon, { chosen = icon; photo = null }) {
                            PinGroupIconView(groupId, icon, PinGroupSpec.choiceGlyph + 6.dp, colors.text, imagePath ?: pinGroupImagePath(groupId))
                        }
                    }
                    if (photo != null) {
                        Choice("photo", stringResource(R.string.pins_choose_photo), true, {}) {
                            Icon(Ionicon.ImageOutline, PinGroupSpec.choiceGlyph, colors.textLink)
                        }
                    }
                    for (glyph in PIN_GLYPHS) {
                        val selected = photo == null && (chosen as? PinIcon.Glyph)?.name == glyph
                        Choice(glyph, glyph, selected, { chosen = PinIcon.Glyph(glyph); photo = null }) {
                            pinGlyph(glyph).let { (family, codepoint) -> GlyphIcon(codepoint, family, PinGroupSpec.choiceGlyph, if (selected) colors.textLink else colors.text) }
                        }
                    }
                }
                TextButton(onClick = picker, modifier = Modifier.padding(top = 8.dp).testTag(PinGroupTags.EDITOR_PHOTO)) {
                    Icon(Ionicon.ImageOutline, 18.dp, colors.textLink)
                    Text(stringResource(R.string.pins_choose_photo), modifier = Modifier.padding(start = 8.dp))
                }
                if (failed) Text(stringResource(R.string.pins_photo_failed), style = MaterialTheme.typography.bodySmall, color = colors.textDestructive)
                Row(Modifier.fillMaxWidth().padding(top = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
                    TextButton(onClick = onDismiss) { Text(stringResource(R.string.common_cancel)) }
                    TextButton(onClick = save, enabled = valid != null, modifier = Modifier.testTag(PinGroupTags.EDITOR_SAVE)) {
                        Text(stringResource(if (groupId == null) R.string.common_create else R.string.common_save))
                    }
                }
            }
        }
    }
    LaunchedEffect(Unit) { if (groupId == null) focus.requestFocus() }
}
