package com.slopus.happy.ui.spaces

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.spaces.Space
import com.slopus.happy.spaces.SpaceMemoryAccess
import com.slopus.happy.spaces.SpaceTarget
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.HappyDropdownMenu
import com.slopus.happy.ui.components.HappyMenuItem
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.StartedEffect
import com.slopus.happy.ui.connection.BarIconButton
import kotlinx.coroutines.CancellationException

/** The catalog's overflow keeps all management and permission changes outside the full-screen app. */
@Composable
internal fun SpaceMenu(
    space: Space, people: Map<String, TeamUser>, busy: Boolean,
    preview: () -> Unit, share: (Set<String>?) -> Unit, draft: (Boolean) -> Unit,
    fork: (SpaceTarget) -> Unit, memory: (SpaceTarget) -> Unit,
    /** Share… with people on the server; null where the server has no shares or the reader may not. */
    shareWith: (() -> Unit)? = null,
    /** Its link to the Android sharesheet; null where it has none. */
    shareLink: (() -> Unit)? = null,
    /** Change icon… and Remove icon (desktop's Space menu); null where neither is offered. */
    changeIcon: (() -> Unit)? = null,
    removeIcon: (() -> Unit)? = null,
) {
    var menu by remember { mutableStateOf(false) }
    var sharing by remember { mutableStateOf(false) }
    var publish by remember { mutableStateOf<Boolean?>(null) }
    val hasLive = space.publishedVersion != null
    val hasDraft = space.draftVersion != null
    Box {
        BarIconButton(Ionicon.EllipsisVertical, stringResource(R.string.cloud_team_more), { if (!busy) menu = true })
        HappyDropdownMenu(menu, { menu = false }) {
            if (shareWith != null) HappyMenuItem(stringResource(R.string.shares_share), { menu = false; shareWith() })
            if (shareLink != null) HappyMenuItem(stringResource(R.string.share_sheet_share), { menu = false; shareLink() })
            if (hasDraft) HappyMenuItem(stringResource(R.string.spaces_open_draft), { menu = false; preview() })
            if (hasLive) HappyMenuItem(stringResource(R.string.spaces_memory), { menu = false; memory(SpaceTarget(space, false)) })
            if (hasDraft) HappyMenuItem(stringResource(R.string.spaces_memory_preview), { menu = false; memory(SpaceTarget(space, true)) })
            if (hasLive || hasDraft) {
                HappyMenuItem(stringResource(R.string.spaces_fork), { menu = false; fork(SpaceTarget(space, space.previewOnly)) })
            }
            if (hasLive && hasDraft) {
                HappyMenuItem(stringResource(R.string.spaces_fork) + " · " + spaceVersion(true, requireNotNull(space.draftVersion)),
                    { menu = false; fork(SpaceTarget(space, true)) })
            }
            if (changeIcon != null) HappyMenuItem(stringResource(R.string.entity_icon_change), { menu = false; changeIcon() })
            if (removeIcon != null) HappyMenuItem(stringResource(R.string.entity_icon_remove), { menu = false; removeIcon() })
            if (space.managed) {
                HappyMenuItem(stringResource(R.string.spaces_sharing), { menu = false; sharing = true })
                if (hasDraft) {
                    HappyMenuItem(stringResource(R.string.spaces_publish), { menu = false; publish = true })
                    HappyMenuItem(stringResource(R.string.pins_discard_draft), { menu = false; publish = false }, destructive = true)
                }
            }
        }
    }
    publish?.let { action ->
        val title = stringResource(if (action) R.string.spaces_publish else R.string.pins_discard_draft)
        HappyAlert(Alert(title, stringResource(if (action) R.string.spaces_confirm_publish else R.string.spaces_confirm_discard, space.title),
            listOf(AlertButton(stringResource(R.string.common_cancel)), AlertButton(title, destructive = !action) { draft(action) })),
            onDismiss = { publish = null })
    }
    if (sharing) SharingDialog(space, people, { sharing = false }) { sharing = false; share(it) }
}

/** Audience picker. 48-minimum rows in a scrollable dialog. Existing members stay selected even if the directory hasn't caught up. */
@Composable
private fun SharingDialog(space: Space, people: Map<String, TeamUser>, close: () -> Unit, save: (Set<String>?) -> Unit) {
    val policy = requireNotNull(space.sharing)
    var server by remember { mutableStateOf(policy.kind == "server") }
    var selected by remember { mutableStateOf(policy.userIds.toSet() - space.ownerUserId) }
    val users = remember(people, policy) { (people.keys + policy.userIds - space.ownerUserId).sortedBy { people[it]?.name ?: it } }
    AlertDialog(
        onDismissRequest = close,
        title = { Text(stringResource(R.string.spaces_sharing)) },
        text = {
            LazyColumn(Modifier.fillMaxWidth().heightIn(max = 420.dp)) {
                item {
                    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(stringResource(R.string.spaces_everyone), Modifier.weight(1f))
                        Switch(server, { server = it })
                    }
                }
                if (!server) {
                    if (selected.isEmpty()) item { Text(stringResource(R.string.spaces_only_owner)) }
                    items(users, key = { it }) { id ->
                        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable {
                            selected = if (id in selected) selected - id else selected + id
                        }, verticalAlignment = Alignment.CenterVertically) {
                            Text(people[id]?.name?.takeIf(String::isNotBlank) ?: id, Modifier.weight(1f))
                            Checkbox(id in selected, null)
                        }
                    }
                }
            }
        },
        confirmButton = { TextButton({ save(if (server) null else selected) }) { Text(stringResource(R.string.common_save)) } },
        dismissButton = { TextButton(close) { Text(stringResource(R.string.common_cancel)) } },
    )
}

/** The catalog’s native Memory alert, rechecked each time it opens. A preview can write to the real team Memory. */
@Composable
internal fun SpaceMemoryDialog(page: SpaceTarget, read: suspend () -> SpaceMemoryAccess, dismiss: () -> Unit, change: (Boolean) -> Unit) {
    var access by remember(page.dataPath) { mutableStateOf<SpaceMemoryAccess?>(null) }
    var failed by remember(page.dataPath) { mutableStateOf(false) }
    StartedEffect(page.dataPath) {
        access = null
        failed = false
        try {
            access = read()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            failed = true
        }
    }
    val current = access
    val name = page.space.title.lineSequence().first().take(64)
    val detail = when {
        failed -> stringResource(R.string.cloud_failed)
        current == null -> stringResource(R.string.messaging_loading)
        !current.enabled -> stringResource(R.string.spaces_memory_missing)
        current.writeGranted -> stringResource(R.string.spaces_memory_granted, name)
        !current.maySeekWrite -> stringResource(R.string.spaces_memory_read_only, name)
        else -> stringResource(R.string.spaces_memory_request, name)
    }
    val message = if (page.preview && current?.enabled == true && (current.maySeekWrite || current.writeGranted)) {
        stringResource(R.string.spaces_memory_warning) + "\n\n" + detail
    } else detail
    val buttons = buildList {
        when {
            current?.writeGranted == true -> {
                add(AlertButton(stringResource(R.string.common_cancel)))
                add(AlertButton(stringResource(R.string.spaces_memory_revoke), destructive = true) { change(false) })
            }
            current?.enabled == true && current.maySeekWrite -> {
                add(AlertButton(stringResource(R.string.common_cancel)))
                add(AlertButton(stringResource(R.string.spaces_memory_allow)) { change(true) })
            }
            else -> add(AlertButton(stringResource(R.string.common_ok)))
        }
    }
    val title = stringResource(if (page.preview) R.string.spaces_memory_preview else R.string.spaces_memory)
    HappyAlert(Alert(title, message, buttons), onDismiss = dismiss)
}
