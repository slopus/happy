package com.slopus.happy.ui.connection

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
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
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.slopus.happy.R
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.Folder
import com.slopus.happy.agent.FolderAudience
import com.slopus.happy.agent.FolderChange
import com.slopus.happy.agent.FolderItemRef
import com.slopus.happy.agent.IconChange
import com.slopus.happy.agent.PinIcon
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.agent.folderId
import com.slopus.happy.agent.folderItem
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.Item
import com.slopus.happy.ui.call.SheetStatusIcons
import com.slopus.happy.ui.messaging.PeoplePickerScreen
import com.slopus.happy.ui.layout.ContentTokens
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.launch

object FolderTags {
    const val SHEET = "folder.sheet"
    fun sheetFolder(id: String) = "folder.sheet.$id"
    const val SHEET_NEW = "folder.sheet.new"
}

/** What is open over home for the folders: the folder picker for an item, the editor, sharing, or a deletion to confirm. */
private sealed interface FolderDialog {
    /** Pick a folder for [item]; [from] is the folder it moves out of, null to add it. */
    data class Pick(val item: FolderItemRef, val from: String?) : FolderDialog
    /** Make a folder, with [item] in it (out of [from]) or empty. */
    data class New(val item: FolderItemRef?, val from: String?) : FolderDialog
    data class Edit(val folderId: String) : FolderDialog
    data class Share(val folderId: String) : FolderDialog
    data class Delete(val folderId: String) : FolderDialog
}

/**
 * Home's folder actions over [folders] (the feed's, changes made here
 * shown; docs/sidebar-folders-mentions-presence.md §1.3): a folder title's
 * menu (its manager's name, icon, sharing and deletion; everyone's fold
 * and place among the folders), a held item's (add, move, reorder, take
 * out), the section's New folder, and the sheets and dialogs they open
 * ([Dialogs]). Every change goes through [change].
 */
@Stable
class FolderControls internal constructor(
    folders: List<Folder>,
    private val change: (FolderChange) -> Unit,
    private val words: FolderWords,
    /** Archives a draft task; null offers no Discard draft. */
    private val discard: ((taskId: String) -> Unit)?,
) : GroupHeaderControls {
    /** The feed's, set as home composes; read by the menus when they open and by [Dialogs], which follow it. */
    var folders: List<Folder> by mutableStateOf(folders)
        internal set

    /** The team, for sharing with chosen people, and the person, who is always in a folder they share. */
    internal var people: List<TeamUser> by mutableStateOf(emptyList())
    internal var me: String? by mutableStateOf(null)

    private var dialog by mutableStateOf<FolderDialog?>(null)

    private fun folder(id: String?): Folder? = folders.firstOrNull { it.id == id }

    override fun toggle(row: AgentFeedRow.PinGroupHeader) =
        change(FolderChange.Place(row.id, collapsed = !row.collapsed, mutationId = FolderChange.newId()))

    /**
     * A folder title's: its place among the folders, everyone's; Edit,
     * Remove icon, sharing and Delete for its manager ([Folder.canManage]).
     */
    override fun groupActions(row: AgentFeedRow.PinGroupHeader): List<HoldAction> {
        val ids = folders.map { it.id }
        val at = ids.indexOf(row.id)
        val folder = folders.getOrNull(at) ?: return emptyList()
        fun place(after: String?) = change(FolderChange.Place(folder.id, move = true, afterFolderId = after, mutationId = FolderChange.newId()))
        return buildList {
            if (folder.canManage) {
                add(HoldAction(words.edit, Ionicon.CreateOutline) { dialog = FolderDialog.Edit(folder.id) })
                folder.icon?.let { icon ->
                    add(HoldAction(if (icon is PinIcon.Image) words.removeImage else words.removeIcon, Ionicon.ImageOutline) {
                        change(FolderChange.Update(folder.id, icon = IconChange.Clear, mutationId = FolderChange.newId()))
                    })
                }
            }
            if (at > 0) add(HoldAction(words.moveUp, Ionicon.ArrowUp) { place(ids.getOrNull(at - 2)) })
            if (at < ids.lastIndex) add(HoldAction(words.moveDown, Ionicon.ArrowDown) { place(ids[at + 1]) })
            if (folder.canManage) {
                if (folder.audience != FolderAudience.Everyone) add(HoldAction(words.shareEveryone, Ionicon.PeopleOutline) { share(folder, FolderAudience.Everyone) })
                add(HoldAction(words.sharePeople, Ionicon.PersonAddOutline) { dialog = FolderDialog.Share(folder.id) })
                if (folder.audience.shared) add(HoldAction(words.makePrivate, Ionicon.LockClosedOutline) { share(folder, FolderAudience.Private) })
                add(HoldAction(words.delete, Ionicon.TrashOutline, destructive = true) { dialog = FolderDialog.Delete(folder.id) })
            }
        }
    }

    private fun share(folder: Folder, audience: FolderAudience) =
        change(FolderChange.Update(folder.id, audience = audience, mutationId = FolderChange.newId()))

    /**
     * A held row's, for what a folder can hold (a task's or bot's own row, a
     * channel, a DM): in a folder, Move up and Move down there, Move to
     * folder…, Remove from it and, in several, from all; anywhere, Add to
     * folder…. A draft's Discard draft last.
     */
    fun itemActions(row: AgentFeedRow): List<HoldAction> {
        val item = row.folderItem ?: return emptyList()
        val discarding = (row as? AgentFeedRow.Conversation)?.takeIf { it.draft && it.taskId != null }?.let { draft ->
            discard?.let { HoldAction(words.discardDraft, Ionicon.TrashOutline, destructive = true) { it(draft.taskId!!) } }
        }
        val inFolder = folder(row.folderId)
        return buildList {
            if (inFolder != null) {
                val items = inFolder.items
                val at = items.indexOf(item)
                fun putAfter(after: FolderItemRef?) = change(FolderChange.Add(inFolder.id, item, after, mutationId = FolderChange.newId()))
                if (at > 0) add(HoldAction(words.moveUp, Ionicon.ArrowUp) { putAfter(items.getOrNull(at - 2)) })
                if (at in 0 until items.lastIndex) add(HoldAction(words.moveDown, Ionicon.ArrowDown) { putAfter(items[at + 1]) })
                add(HoldAction(words.moveTo, Ionicon.MoveOutline) { dialog = FolderDialog.Pick(item, inFolder.id) })
                add(HoldAction(words.removeFrom(inFolder.name), Ionicon.Close) { remove(inFolder, item) })
                val holding = folders.filter { it.holds(item) }
                if (holding.size > 1) add(HoldAction(words.removeAll, Ionicon.CloseCircle) { holding.forEach { remove(it, item) } })
            }
            add(HoldAction(words.addTo, Ionicon.FolderOutline) { dialog = FolderDialog.Pick(item, null) })
            discarding?.let(::add)
        }
    }

    private fun remove(folder: Folder, item: FolderItemRef) = change(FolderChange.Remove(folder.id, item, FolderChange.newId()))

    /** The Folders title's +: a new folder, empty. */
    fun newFolder() {
        dialog = FolderDialog.New(null, null)
    }

    /** [item] last in [target], out of [from] when moving. */
    private fun put(item: FolderItemRef, target: Folder, from: String?) {
        val last = target.items.lastOrNull { it != item }
        change(FolderChange.Add(target.id, item, last, fromFolderId = from, mutationId = FolderChange.newId()))
    }

    /** The picker, the editor, sharing and the confirmation, whichever is open. */
    @Composable
    fun Dialogs() {
        when (val open = dialog) {
            null -> Unit
            is FolderDialog.Pick -> FolderPickerSheet(
                folders = folders.filter { !it.holds(open.item) },
                moving = open.from != null,
                onPick = { target ->
                    dialog = null
                    folder(target)?.let { put(open.item, it, open.from) }
                },
                onNew = { dialog = FolderDialog.New(open.item, open.from) },
                onDismiss = { dialog = null },
            )
            is FolderDialog.New -> PinGroupEditor(
                title = stringResource(R.string.folders_new),
                groupId = null,
                name = "",
                icon = null,
                onDismiss = { dialog = null },
                namePlaceholder = stringResource(R.string.folders_name),
            ) { name, icon, photo ->
                dialog = null
                val id = FolderChange.newId()
                // The new folder goes last, under the others, holding what it was made for; a picture follows.
                // A move takes the item out of its folder only once the new one is made ([FolderChange.Create.from]).
                change(
                    FolderChange.Create(
                        id, name, (icon as? IconChange.Set)?.glyph, FolderAudience.Private, folders.lastOrNull()?.id,
                        listOfNotNull(open.item), FolderChange.newId(), from = open.from.takeIf { open.item != null },
                    ),
                )
                photo?.let { change(FolderChange.Image(id, it, "image/jpeg", FolderChange.newId())) }
            }
            is FolderDialog.Edit -> {
                val folder = folder(open.folderId)
                if (folder == null) {
                    LaunchedEffect(Unit) { dialog = null }
                    return
                }
                PinGroupEditor(
                    title = stringResource(R.string.folders_edit),
                    groupId = folder.id,
                    name = folder.name,
                    icon = folder.icon,
                    onDismiss = { dialog = null },
                    imagePath = folderImagePath(folder.id),
                    namePlaceholder = stringResource(R.string.folders_name),
                ) { name, icon, photo ->
                    dialog = null
                    if (name != folder.name || icon != IconChange.Keep) {
                        change(FolderChange.Update(folder.id, name = name.takeIf { it != folder.name }, icon = icon, mutationId = FolderChange.newId()))
                    }
                    photo?.let { change(FolderChange.Image(folder.id, it, "image/jpeg", FolderChange.newId())) }
                }
            }
            is FolderDialog.Share -> {
                val folder = folder(open.folderId)
                if (folder == null) {
                    LaunchedEffect(Unit) { dialog = null }
                    return
                }
                val self = me
                Dialog(
                    onDismissRequest = { dialog = null },
                    properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
                ) {
                    Box(Modifier.fillMaxSize()) {
                        PeoplePickerScreen(
                            title = stringResource(R.string.folders_share_title),
                            people = people.filter { it.id != self },
                            initial = (folder.audience as? FolderAudience.Users)?.userIds.orEmpty().filter { it != self },
                            action = stringResource(R.string.folders_share),
                            onDone = { ids ->
                                dialog = null
                                // The owner is always among those it is shared with.
                                share(folder, FolderAudience.Users((ids + listOfNotNull(self)).distinct()))
                            },
                            onBack = { dialog = null },
                        )
                    }
                }
            }
            is FolderDialog.Delete -> {
                val folder = folder(open.folderId)
                if (folder == null) {
                    LaunchedEffect(Unit) { dialog = null }
                    return
                }
                HappyAlert(
                    Alert(
                        title = stringResource(R.string.folders_delete_title, folder.name),
                        message = stringResource(R.string.folders_delete_message),
                        buttons = listOf(
                            AlertButton(stringResource(R.string.common_cancel)),
                            AlertButton(stringResource(R.string.common_delete), destructive = true) {
                                change(FolderChange.Delete(folder.id, FolderChange.newId()))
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
internal data class FolderWords(
    val edit: String,
    val removeIcon: String,
    val removeImage: String,
    val moveUp: String,
    val moveDown: String,
    val shareEveryone: String,
    val sharePeople: String,
    val makePrivate: String,
    val delete: String,
    val addTo: String,
    val moveTo: String,
    val removeFromFormat: String,
    val removeAll: String,
    val discardDraft: String,
) {
    fun removeFrom(name: String) = removeFromFormat.replace("%1\$s", name)
}

/**
 * Home's folder controls while the server has folders ([AgentFeed.folders])
 * and the person may change them ([change]); null otherwise.
 */
@Composable
fun rememberFolderControls(
    feed: AgentFeed,
    change: ((FolderChange) -> Unit)?,
    discard: ((taskId: String) -> Unit)? = null,
    people: List<TeamUser> = emptyList(),
    me: String? = null,
): FolderControls? {
    val folders = feed.folders ?: return null
    change ?: return null
    val words = FolderWords(
        edit = stringResource(R.string.folders_edit),
        removeIcon = stringResource(R.string.folders_remove_icon),
        removeImage = stringResource(R.string.pins_remove_image),
        moveUp = stringResource(R.string.pins_move_up),
        moveDown = stringResource(R.string.pins_move_down),
        shareEveryone = stringResource(R.string.folders_share_everyone),
        sharePeople = stringResource(R.string.folders_share_people),
        makePrivate = stringResource(R.string.folders_make_private),
        delete = stringResource(R.string.folders_delete),
        addTo = stringResource(R.string.folders_add_to),
        moveTo = stringResource(R.string.folders_move_to),
        removeFromFormat = stringResource(R.string.folders_remove_from),
        removeAll = stringResource(R.string.folders_remove_all),
        discardDraft = stringResource(R.string.pins_discard_draft),
    )
    val changed by rememberUpdatedState(change)
    val discarded by rememberUpdatedState(discard)
    val controls = remember(words, discard != null) { FolderControls(folders, { changed(it) }, words, discard?.let { { taskId: String -> discarded?.invoke(taskId) } }) }
    controls.folders = folders
    controls.people = people
    controls.me = me
    return controls
}

/** The folders to add an item to, or move it to, each with its icon and how many it holds; then New folder…. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun FolderPickerSheet(folders: List<Folder>, moving: Boolean, onPick: (String) -> Unit, onNew: () -> Unit, onDismiss: () -> Unit) {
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
        LazyColumn(Modifier.fillMaxWidth().navigationBarsPadding().padding(bottom = 8.dp).testTag(FolderTags.SHEET)) {
            item { Text(
                stringResource(if (moving) R.string.folders_move_title else R.string.folders_add_title),
                style = happyTextStyle(fontSize = 17, lineHeight = 22, weight = FontWeight.SemiBold),
                color = colors.text,
                modifier = Modifier.padding(start = 24.dp, end = 24.dp, bottom = 8.dp),
            ) }
            items(folders, key = { it.id }) { folder ->
                Item(
                    title = folder.name,
                    detail = folder.items.size.toString(),
                    icon = {
                        Box(Modifier.size(28.dp), contentAlignment = Alignment.Center) {
                            PinGroupIconView(folder.id, folder.icon ?: PinIcon.Glyph("folder-outline"), 24.dp, colors.text, folderImagePath(folder.id))
                        }
                    },
                    showChevron = false,
                    onClick = { close { onPick(folder.id) } },
                    modifier = Modifier.testTag(FolderTags.sheetFolder(folder.id)),
                )
            }
            item { Item(
                title = stringResource(R.string.folders_new_item),
                icon = { Box(Modifier.size(28.dp), contentAlignment = Alignment.Center) { Icon(Ionicon.AddOutline, 24.dp, colors.textLink) } },
                titleColor = colors.textLink,
                showChevron = false,
                onClick = { close(onNew) },
                modifier = Modifier.testTag(FolderTags.SHEET_NEW),
            ) }
        }
    }
}
