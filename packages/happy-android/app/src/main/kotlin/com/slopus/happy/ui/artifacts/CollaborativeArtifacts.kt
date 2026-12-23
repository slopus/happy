package com.slopus.happy.ui.artifacts

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.size
import androidx.compose.material3.IconButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.slopus.happy.R
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.artifacts.ArtifactClient
import com.slopus.happy.artifacts.CollaborativeType
import com.slopus.happy.calendar.CalendarDraft
import com.slopus.happy.calendar.CalendarEvent
import com.slopus.happy.calendar.CalendarItem
import com.slopus.happy.calendar.CalendarRoutes
import com.slopus.happy.calendar.forSeries
import com.slopus.happy.chat.obj
import com.slopus.happy.todos.TodoListState
import com.slopus.happy.ui.calendar.CalendarEventEditor
import com.slopus.happy.ui.calendar.CalendarModel
import com.slopus.happy.ui.calendar.CalendarScreen
import com.slopus.happy.ui.calendar.calendarEventDetails
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.HappyDropdownMenu
import com.slopus.happy.ui.components.HappyMenuDivider
import com.slopus.happy.ui.components.HappyMenuItem
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.Prompt
import com.slopus.happy.ui.components.PromptModal
import com.slopus.happy.ui.connection.rememberEntityAvatarEdits
import com.slopus.happy.ui.connection.rememberProfilePhotoPicker
import com.slopus.happy.ui.documents.DocumentScreen
import com.slopus.happy.ui.home.copyToClipboard
import com.slopus.happy.ui.surfaces.surfaceTitle
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.todos.TodoDeletedRoute
import com.slopus.happy.ui.todos.TodoListContent
import com.slopus.happy.ui.todos.rememberTodoActions
import com.slopus.happy.ui.viewers.ViewersSlot
import com.slopus.happy.viewers.ViewerTarget
import com.slopus.happy.ui.surfaces.DocumentHistoryRoute
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.ZoneId

object ArtifactMenuTags {
    const val SHARE = "artifact.menu.share"
    const val MORE = "artifact.more"
    const val RENAME = "artifact.menu.rename"
    const val PICTURE = "artifact.menu.picture"
    const val EDIT = "artifact.menu.edit"
    const val PICTURE_REMOVE = "artifact.menu.pictureRemove"
    const val LINK = "artifact.menu.link"
    const val DELETE = "artifact.menu.delete"
}

/** An editor's bar ends with the artifact's menu, its own items ([ArtifactMenu]'s `extra`) first. */
typealias ArtifactMenuSlot = @Composable (extra: (@Composable ColumnScope.(close: () -> Unit) -> Unit)?) -> Unit

/**
 * A todo list, document or calendar artifact ([CollaborativeType]), open
 * in its live editor (desktop 52d4dab55): its content is read and changed
 * through the artifact's own routes, its title is the catalog's, and its
 * bar holds who else is on it ([ViewerTarget.artifact]) and the artifact's
 * menu. [title] stands until the catalog names it; [shareLink] is its
 * link.happy.page address, null where the server has no instance id.
 */
@Composable
internal fun CollaborativeArtifactScreen(
    session: AgentSession,
    artifactId: String,
    type: String,
    title: String,
    shareLink: String?,
    onBack: () -> Unit,
    open: (Any) -> Unit,
) {
    val catalog by session.artifacts.state.collectAsStateWithLifecycle()
    val artifact = catalog.items.firstOrNull { it.id == artifactId }
    val name = artifact?.title?.takeIf { it.isNotBlank() } ?: title
    val menu: ArtifactMenuSlot = { extra -> ArtifactMenu(session, artifactId, name, artifact?.image != null, shareLink, onBack, extra) }
    when (type) {
        CollaborativeType.TODO -> TodoArtifactScreen(session, artifactId, name, onBack, open, menu)
        CollaborativeType.DOCUMENT -> DocumentScreen(session, artifactId, name, onBack, onHistory = { open(DocumentHistoryRoute(session.connectionId, artifactId)) }, menu = menu)
        CollaborativeType.CALENDAR -> CalendarArtifactScreen(session, artifactId, name, onBack, menu)
    }
}

/** iOS TodoListViewController: kept editable cards, with deleted todos and history on the same navigation stack. */
@Composable
private fun TodoArtifactScreen(session: AgentSession, artifactId: String, name: String, onBack: () -> Unit, open: (Any) -> Unit, menu: ArtifactMenuSlot) {
    val state by remember(session, artifactId) { session.todos.states(artifactId) }.collectAsStateWithLifecycle(TodoListState())
    val actions = rememberTodoActions(session, artifactId, open)
    PlaceScaffold(surfaceTitle(session, name), onBack, tag = "todo.screen", actions = {
        ViewersSlot(session, ViewerTarget.artifact(artifactId))
        menu { close ->
            HappyMenuItem(stringResource(R.string.todo_deleted_todos), onClick = { close(); open(TodoDeletedRoute(session.connectionId, artifactId)) })
        }
    }) { TodoListContent(state, actions, readOnly = !session.permissions.collectAsStateWithLifecycle().value.canWrite) }
}

/** Desktop's range reader; journal reads pause beneath another page. */
@Composable
private fun CalendarArtifactScreen(session: AgentSession, artifactId: String, name: String, onBack: () -> Unit, menu: ArtifactMenuSlot) {
    val model = viewModel(key = "calendar:${session.connectionId}:$artifactId") { CalendarModel(session) }
    val state by model.feed.state.collectAsStateWithLifecycle()
    val zone = ZoneId.systemDefault()
    LifecycleResumeEffect(model) { model.resume(); onPauseOrDispose { model.pause() } }
    var selected by remember { mutableStateOf<CalendarItem?>(null) }
    var date by remember { mutableStateOf<LocalDate?>(null) }
    var moving by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    var conflicted by remember { mutableStateOf(false) }
    var current by remember { mutableStateOf<CalendarEvent?>(null) }
    val scope = rememberCoroutineScope()
    val routes = remember(session) { CalendarRoutes(session.client) }
    // A role that reads but doesn't write adds and moves no events.
    val writes = session.permissions.collectAsStateWithLifecycle().value.canWrite
    CalendarScreen(state, surfaceTitle(session, name), zone, onRange = { model.feed.show(it.range(artifactId, zone)) },
        onBack = onBack, onEvent = { if (!moving) { selected = it; date = LocalDate.now(zone) } }, onNewEvent = if (writes) ({ if (!moving) { selected = null; date = it } }) else null,
        onMove = if (moving || !writes) null else { item, timing ->
            moving = true
            scope.launch {
                try {
                    val draft = CalendarDraft.of(item.event.copy(timing = timing), zone).forSeries(item.event, item.occurrence.timing, zone)
                    routes.save(artifactId, item.event, AgentClient.newId(), draft)
                } catch (error: CancellationException) { throw error }
                catch (error: AgentApiException) {
                    if (error.status == 409) { current = CalendarEvent.parse(error.body.obj?.get("event")); conflicted = true }
                    else failed = true
                } catch (_: Exception) { failed = true }
                finally { moving = false; model.feed.invalidate() }
            }
        }) {
        ViewersSlot(session, ViewerTarget.artifact(artifactId))
        menu(null)
    }
    date?.let { day -> CalendarEventEditor(session, artifactId, selected, day, zone,
        onDismiss = { date = null; selected = null }, onChanged = { model.feed.invalidate() }) }
    if (failed) HappyAlert(Alert(stringResource(R.string.calendar_save_failed), buttons = listOf(AlertButton(stringResource(R.string.common_ok)))), { failed = false })
    if (conflicted) {
        val locale = LocalConfiguration.current.locales[0]
        val words = LocalContext.current.resources
        val details = current?.let { calendarEventDetails(it, zone, locale, words) } ?: stringResource(R.string.calendar_deleted_elsewhere)
        HappyAlert(Alert(stringResource(R.string.calendar_conflict), details, listOf(AlertButton(stringResource(R.string.common_ok)))), { conflicted = false; current = null })
    }
}

/**
 * An editor's 48 dp More target: [extra] (the editor's own: deleted
 * todos, a document's history), then Rename (`PATCH /v0/artifacts/:id`),
 * its icon (Change icon… and Remove icon, where health says
 * `capabilities.artifactImages` or `entityAvatars`; desktop's), Copy link to
 * artifact where it has one, and Delete, asked first. A role that only
 * reads gets [extra] and the link. The viewer of any other artifact has
 * the picture here ([renames] and [deletes] false) between its own Copy
 * link and History ([extra]) and, past a divider, its Delete ([end]),
 * and no menu where it has nothing. Each change shows at once through the
 * catalog ([com.slopus.happy.artifacts.ArtifactCatalogFeed.known]); one
 * refused says so.
 */
@Composable
internal fun ArtifactMenu(
    session: AgentSession,
    artifactId: String,
    title: String,
    hasPicture: Boolean,
    shareLink: String?,
    onBack: () -> Unit,
    extra: (@Composable ColumnScope.(close: () -> Unit) -> Unit)? = null,
    renames: Boolean = true,
    deletes: Boolean = true,
    end: (@Composable ColumnScope.(close: () -> Unit) -> Unit)? = null,
) {
    val catalog by session.artifacts.state.collectAsStateWithLifecycle()
    val artifact = catalog.items.firstOrNull { it.id == artifactId }
    val writes = session.permissions.collectAsStateWithLifecycle().value.canWrite
    // One Edit for its name and avatar where the server gives artifacts every kind: greyed, never hidden, for whoever may not.
    val everywhere = session.entityAvatarsEverywhereAvailable.collectAsStateWithLifecycle().value
    val editable = artifact?.canEdit ?: writes
    val pictures = session.artifactImagesAvailable.collectAsStateWithLifecycle().value || session.entityAvatarsAvailable.collectAsStateWithLifecycle().value
    if (extra == null && end == null && shareLink == null && !everywhere && !(writes && (renames || deletes || pictures))) return
    val client = remember(session) { ArtifactClient(session.client) }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val haptics = LocalHapticFeedback.current
    var expanded by remember { mutableStateOf(false) }
    var renaming by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf<Int?>(null) }
    fun change(failure: Int, call: suspend () -> kotlinx.serialization.json.JsonObject) {
        busy = true
        scope.launch {
            try {
                session.artifacts.known(call())
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                failed = failure
            } finally {
                busy = false
            }
        }
    }
    val edits = rememberEntityAvatarEdits(session)
    val pick = rememberProfilePhotoPicker(
        onPicked = { jpeg -> change(R.string.artifact_picture_failed) { client.setImage(artifactId, jpeg) } },
        onFailed = { failed = R.string.artifact_picture_failed },
    )
    Box {
        IconButton(onClick = { expanded = true }, enabled = !busy, modifier = Modifier.size(48.dp).testTag(ArtifactMenuTags.MORE)) {
            Icon(Ionicon.EllipsisVertical, 24.dp, HappyTheme.colors.text, contentDescription = stringResource(R.string.conversation_composer_more))
        }
        HappyDropdownMenu(expanded, onDismissRequest = { expanded = false }) {
            val close = { expanded = false }
            extra?.invoke(this, close)
            if (everywhere) {
                HappyMenuItem(
                    stringResource(R.string.entity_icon_edit),
                    onClick = { close(); editArtifact(session, edits, client, artifactId, artifact?.title ?: title, artifact) },
                    enabled = editable,
                    modifier = Modifier.testTag(ArtifactMenuTags.EDIT),
                )
            }
            if (writes && renames && !everywhere) {
                HappyMenuItem(stringResource(R.string.common_rename), onClick = { close(); renaming = true }, modifier = Modifier.testTag(ArtifactMenuTags.RENAME))
            }
            if (writes && pictures && !everywhere) {
                HappyMenuItem(
                    stringResource(R.string.entity_icon_change),
                    onClick = { close(); pick() },
                    modifier = Modifier.testTag(ArtifactMenuTags.PICTURE),
                )
                if (hasPicture) {
                    HappyMenuItem(
                        stringResource(R.string.entity_icon_remove),
                        onClick = { close(); change(R.string.artifact_picture_failed) { client.removeImage(artifactId) } },
                        modifier = Modifier.testTag(ArtifactMenuTags.PICTURE_REMOVE),
                    )
                }
            }
            if (shareLink != null) {
                // Share: the Share menu (Copy link, Send to…, Share); Copy link alone outside an account's stack.
                val sheet = com.slopus.happy.ui.shares.LocalShareSheet.current
                val shareable = com.slopus.happy.ui.shares.ShareSheet.shareableOf(shareLink, title)?.takeIf { sheet != null }
                if (shareable != null) {
                    HappyMenuItem(stringResource(R.string.media_export_share), onClick = { close(); sheet?.open(shareable) }, modifier = Modifier.testTag(ArtifactMenuTags.SHARE))
                } else {
                    HappyMenuItem(
                        stringResource(R.string.share_link_copy_artifact),
                        onClick = { close(); if (copyToClipboard(context, shareLink)) haptics.performHapticFeedback(HapticFeedbackType.Confirm) },
                        modifier = Modifier.testTag(ArtifactMenuTags.LINK),
                    )
                }
            }
            if (end != null) {
                if (extra != null || shareLink != null || everywhere || (writes && (renames || pictures))) HappyMenuDivider()
                end(close)
            }
            if (writes && deletes) {
                HappyMenuItem(stringResource(R.string.common_delete), onClick = { close(); deleting = true }, destructive = true, modifier = Modifier.testTag(ArtifactMenuTags.DELETE))
            }
        }
    }
    if (renaming) {
        PromptModal(
            Prompt(
                title = stringResource(R.string.common_rename),
                placeholder = stringResource(R.string.artifact_name),
                defaultValue = title,
                confirmText = stringResource(R.string.common_save),
                allowBlank = false,
                onResult = { text ->
                    val trimmed = text?.trim().orEmpty()
                    if (trimmed.isNotEmpty() && trimmed != title) change(R.string.artifact_rename_failed) { client.rename(artifactId, trimmed) }
                },
            ),
            onDismiss = { renaming = false },
        )
    }
    if (deleting) {
        val named = title.ifBlank { stringResource(R.string.artifact_untitled) }
        HappyAlert(
            Alert(
                stringResource(R.string.artifact_delete_title, named),
                stringResource(R.string.artifact_delete_message),
                listOf(
                    AlertButton(stringResource(R.string.common_cancel)),
                    AlertButton(stringResource(R.string.common_delete), destructive = true) {
                        busy = true
                        scope.launch {
                            try {
                                client.delete(artifactId)
                                // Gone: the screen goes with it.
                                onBack()
                            } catch (e: CancellationException) {
                                throw e
                            } catch (_: Exception) {
                                failed = R.string.artifact_delete_failed
                            } finally {
                                busy = false
                            }
                        }
                    },
                ),
            ),
            onDismiss = { deleting = false },
        )
    }
    failed?.let { words ->
        HappyAlert(Alert(stringResource(words), null, listOf(AlertButton(stringResource(R.string.common_ok)))), onDismiss = { failed = null })
    }
}

/**
 * An artifact's Edit (`capabilities.entityAvatarsEverywhere`): its name and its picture, icon, art or
 * emoji in the picker, each change over its version; the catalog wears the answer at once.
 */
internal fun editArtifact(
    session: AgentSession,
    edits: com.slopus.happy.ui.connection.EntityAvatarEdits,
    client: ArtifactClient,
    artifactId: String,
    title: String,
    artifact: com.slopus.happy.artifacts.ArtifactSummary?,
) {
    // Its own avatar now: an older server's picture is its `image` alone.
    val own = artifact?.avatar ?: artifact?.image?.let { com.slopus.happy.agent.EntityIcon(com.slopus.happy.artifacts.artifactImagePath(artifactId), it.ifEmpty { null }) }
    val target = com.slopus.happy.ui.connection.EntityIconTarget(artifactId, title, own) { size, radius ->
        val shape = androidx.compose.foundation.shape.RoundedCornerShape(radius)
        androidx.compose.foundation.layout.Box(Modifier.size(size).clip(shape)) {
            if (artifact != null) ArtifactSlot(artifact.copy(avatar = null, image = null), null, null, shape, size * 0.6f, size * 0.5f)
        }
    }
    edits.edit(
        target,
        change = { change -> session.artifacts.known(client.setAvatar(artifactId, change)) },
        rename = { name -> name.trim().takeIf { it.isNotEmpty() && it != title }?.let { session.artifacts.known(client.rename(artifactId, it)) } },
    )
}
