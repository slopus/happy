package com.slopus.happy.ui.connection

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.slopus.happy.R
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.ConversationKind
import com.slopus.happy.agent.EntityAvatarChange
import com.slopus.happy.agent.EntityIcon
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.Ionicon
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** An icon change the server refused: what it was for ([name], blank for something unnamed) and its own words, if it gave any. */
internal data class EntityIconFailure(val name: String, val reason: String?)

/** [error]'s refusal of an icon change for [name]: the server's own sentence where it said one. */
internal fun entityIconFailure(name: String, error: Exception) =
    EntityIconFailure(name, (error as? AgentApiException)?.message?.takeIf { it.isNotBlank() })

/** Says an icon change was refused, as desktop's sidebar notice does: what for, then the server's reason. */
@Composable
internal fun EntityIconFailureAlert(failure: EntityIconFailure, onDismiss: () -> Unit) {
    val title = if (failure.name.isBlank()) stringResource(R.string.entity_icon_failed_unnamed) else stringResource(R.string.entity_icon_failed, failure.name)
    HappyAlert(Alert(title, failure.reason, listOf(AlertButton(stringResource(R.string.common_ok)))), onDismiss = onDismiss)
}

/**
 * A held task row's Edit name and icon…, where the server says
 * `capabilities.entityAvatars` ([offered]): the picker, with the built-in icons
 * where it also says `capabilities.entityIcons` ([icons]). Offered to everyone in the task, as desktop does; the server refuses
 * whoever may not and says why. Nothing changes on the row until the
 * computer answers ([AgentSession.setTaskIcon]). A draft offers none.
 */
@Stable
class TaskIconActions internal constructor(
    private val session: AgentSession,
    private val scope: CoroutineScope,
    private val words: Words,
) {
    internal class Words(val edit: String)

    internal var offered by mutableStateOf(false)
    /** The picker offers the built-in icons (`capabilities.entityIcons`), else pictures alone. */
    internal var icons by mutableStateOf(false)
    /** The task whose picture the photo picker is to be opened for. */
    internal var photoFor by mutableStateOf<String?>(null)
    /** The task the icon picker is open on. */
    internal var picking by mutableStateOf<EntityIconTarget?>(null)
    internal var failure by mutableStateOf<EntityIconFailure?>(null)
    private val names = HashMap<String, String>()

    fun actions(row: AgentFeedRow.Conversation): List<HoldAction> {
        val taskId = row.taskId?.takeIf { offered && row.kind == ConversationKind.Task && row.depth == 0 && !row.draft } ?: return emptyList()
        names[taskId] = row.title.orEmpty()
        // The task's `canEdit` (`capabilities.entityCanEdit`): greyed, never hidden, where it says no; an older server's offers it to everyone in it.
        val editable = (session.catalog.value.tasks[taskId]?.get("canEdit") as? kotlinx.serialization.json.JsonPrimitive)?.content?.toBooleanStrictOrNull() ?: true
        return listOf(
            HoldAction(words.edit, Ionicon.CreateOutline, enabled = editable) {
                picking = EntityIconTarget(taskId, row.title.orEmpty(), session.catalog.value.tasks[taskId]?.let(EntityIcon::task)) { size, radius ->
                    ConversationMark(row.copy(icon = null), size, radius)
                }
            },
        )
    }

    internal fun set(taskId: String, change: EntityAvatarChange?) {
        scope.launch {
            try {
                session.setTaskIcon(taskId, change)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                failure = entityIconFailure(names[taskId].orEmpty(), e)
            }
        }
    }

    internal fun rename(taskId: String, title: String) {
        scope.launch { session.rename("task", taskId, title) }
    }
}

/** [TaskIconActions] for [session]'s home, with the photo picker and the refusal it opens. */
@Composable
fun rememberTaskIconActions(session: AgentSession, offered: Boolean, icons: Boolean): TaskIconActions {
    val scope = rememberCoroutineScope()
    val words = TaskIconActions.Words(stringResource(R.string.entity_icon_edit))
    val actions = remember(session) { TaskIconActions(session, scope, words) }
    SideEffect {
        actions.offered = offered
        actions.icons = icons
    }
    val choose = rememberSquarePhotoPicker(onPicked = { taskId, jpeg -> actions.set(taskId, EntityAvatarChange.Image(jpeg)) }, onFailed = { actions.failure = EntityIconFailure("", null) })
    LaunchedEffect(actions.photoFor) {
        val taskId = actions.photoFor ?: return@LaunchedEffect
        actions.photoFor = null
        choose(taskId)
    }
    actions.picking?.let { target ->
        EntityIconPicker(
            session,
            target,
            onRename = { actions.rename(target.id, it) },
            onIcon = if (actions.icons) ({ actions.set(target.id, EntityAvatarChange.Icon(it)) }) else null,
            onUpload = { actions.photoFor = target.id },
            onRemove = { actions.set(target.id, null) },
            onDismiss = { actions.picking = null },
        )
    }
    actions.failure?.let { EntityIconFailureAlert(it) { actions.failure = null } }
    return actions
}

/**
 * Edit for an automaton, an artifact or the server itself (`capabilities.entityAvatarsEverywhere`):
 * the picker on its [EntityAvatarEdit.target], each change put through its own route
 * ([EntityAvatarEdit.change]), its name changed where it has one that can be ([EntityAvatarEdit.rename]).
 * Nothing changes on screen until the server answers.
 */
@Stable
class EntityAvatarEdits internal constructor(private val scope: CoroutineScope) {
    internal var open by mutableStateOf<EntityAvatarEdit?>(null)
    /** The edit whose photo is being picked. */
    internal var photoFor by mutableStateOf<EntityAvatarEdit?>(null)
    internal var failure by mutableStateOf<EntityIconFailure?>(null)

    /** Opens the picker on [target]. */
    fun edit(target: EntityIconTarget, change: suspend (EntityAvatarChange?) -> Unit, rename: (suspend (String) -> Unit)? = null, icons: Boolean = true) {
        open = EntityAvatarEdit(target, change, rename, icons)
    }

    internal fun run(edit: EntityAvatarEdit, call: suspend () -> Unit) {
        scope.launch {
            try {
                call()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                failure = entityIconFailure(edit.target.name, e)
            }
        }
    }
}

/** What [EntityAvatarEdits] has the picker open on. */
internal class EntityAvatarEdit(val target: EntityIconTarget, val change: suspend (EntityAvatarChange?) -> Unit, val rename: (suspend (String) -> Unit)?, val icons: Boolean = true)

/** [EntityAvatarEdits] for [session], with the picker, the photo picker and the refusal it opens. */
@Composable
fun rememberEntityAvatarEdits(session: AgentSession): EntityAvatarEdits {
    val scope = rememberCoroutineScope()
    val edits = remember(session) { EntityAvatarEdits(scope) }
    val icons by session.entityIconsAvailable.collectAsStateWithLifecycle()
    val choose = rememberSquarePhotoPicker(
        onPicked = { id, jpeg -> edits.photoFor?.takeIf { it.target.id == id }?.let { edit -> edits.photoFor = null; edits.run(edit) { edit.change(EntityAvatarChange.Image(jpeg)) } } },
        onFailed = { edits.failure = EntityIconFailure(edits.photoFor?.target?.name.orEmpty(), null) },
    )
    edits.open?.let { edit ->
        EntityIconPicker(
            session,
            edit.target,
            onRename = edit.rename?.let { rename -> { name: String -> edits.run(edit) { rename(name) } } },
            onIcon = if (icons && edit.icons) ({ look -> edits.run(edit) { edit.change(EntityAvatarChange.Icon(look)) } }) else null,
            onUpload = { edits.photoFor = edit; choose(edit.target.id) },
            onRemove = { edits.run(edit) { edit.change(null) } },
            onDismiss = { edits.open = null },
        )
    }
    edits.failure?.let { EntityIconFailureAlert(it) { edits.failure = null } }
    return edits
}
