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
import com.slopus.happy.R
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.ConversationKind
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
 * A held task row's Change icon… and, with one, Remove icon (desktop's task
 * menu), where the server says `capabilities.entityAvatars` ([offered]).
 * Offered to everyone in the task, as desktop does; the server refuses
 * whoever may not and says why. Nothing changes on the row until the
 * computer answers ([AgentSession.setTaskIcon]). A draft offers none.
 */
@Stable
class TaskIconActions internal constructor(
    private val session: AgentSession,
    private val scope: CoroutineScope,
    private val words: Words,
) {
    internal class Words(val change: String, val remove: String)

    internal var offered by mutableStateOf(false)
    /** The task whose picture the photo picker is to be opened for. */
    internal var photoFor by mutableStateOf<String?>(null)
    internal var failure by mutableStateOf<EntityIconFailure?>(null)
    private val names = HashMap<String, String>()

    fun actions(row: AgentFeedRow.Conversation): List<HoldAction> {
        val taskId = row.taskId?.takeIf { offered && row.kind == ConversationKind.Task && row.depth == 0 && !row.draft } ?: return emptyList()
        names[taskId] = row.title.orEmpty()
        return listOfNotNull(
            HoldAction(words.change, Ionicon.ImageOutline) { photoFor = taskId },
            if (row.ownIcon) HoldAction(words.remove, Ionicon.TrashOutline) { set(taskId, null) } else null,
        )
    }

    internal fun set(taskId: String, jpeg: ByteArray?) {
        scope.launch {
            try {
                session.setTaskIcon(taskId, jpeg)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                failure = entityIconFailure(names[taskId].orEmpty(), e)
            }
        }
    }
}

/** [TaskIconActions] for [session]'s home, with the photo picker and the refusal it opens. */
@Composable
fun rememberTaskIconActions(session: AgentSession, offered: Boolean): TaskIconActions {
    val scope = rememberCoroutineScope()
    val words = TaskIconActions.Words(stringResource(R.string.entity_icon_change), stringResource(R.string.entity_icon_remove))
    val actions = remember(session) { TaskIconActions(session, scope, words) }
    SideEffect { actions.offered = offered }
    val choose = rememberPhotoPickerFor(onPicked = actions::set, onFailed = { actions.failure = EntityIconFailure("", null) })
    LaunchedEffect(actions.photoFor) {
        val taskId = actions.photoFor ?: return@LaunchedEffect
        actions.photoFor = null
        choose(taskId)
    }
    actions.failure?.let { EntityIconFailureAlert(it) { actions.failure = null } }
    return actions
}
