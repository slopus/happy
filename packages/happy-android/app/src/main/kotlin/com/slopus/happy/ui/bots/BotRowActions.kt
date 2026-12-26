package com.slopus.happy.ui.bots

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.stringResource
import com.slopus.happy.R
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.BotEditForm
import com.slopus.happy.agent.BotEditor
import com.slopus.happy.agent.ConversationKind
import com.slopus.happy.agent.botCanEdit
import com.slopus.happy.agent.botCanRename
import com.slopus.happy.agent.EntityIconLook
import com.slopus.happy.agent.string
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.connection.EntityIconPicker
import com.slopus.happy.ui.connection.EntityIconTarget
import com.slopus.happy.ui.connection.HoldAction
import com.slopus.happy.ui.connection.rememberSquarePhotoPicker
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/**
 * A held bot row's Edit, where its name is the person's to change
 * ([AgentFeedRow.Conversation.canRename], happy-cluster's `canRename`): the
 * picker tasks, Spaces and channels open, the built-in icons in it where the
 * server draws them for bots (`capabilities.entityPictures`). Each goes through [BotEditor] over the catalog's
 * copy, and its answer to the catalog, so the row wears it at once.
 */
@Stable
class BotRowActions internal constructor(
    private val session: AgentSession,
    private val scope: CoroutineScope,
    private val edit: String,
) {
    /** The bot the picker is open on. */
    internal var picking by mutableStateOf<EntityIconTarget?>(null)
    /** Why the name last saved in the picker couldn't be. */
    internal var renameProblem by mutableStateOf<BotEditForm.Problem?>(null)
    /** The bot whose picture the photo picker is to be opened for. */
    internal var photoFor by mutableStateOf<String?>(null)
    internal var failed by mutableStateOf(false)

    /** Opens the picker on [botId], as its row's Edit does: its page's picture opens it too. */
    fun edit(botId: String, name: String, icon: com.slopus.happy.agent.EntityIcon?, wears: (@androidx.compose.runtime.Composable (androidx.compose.ui.unit.Dp, androidx.compose.ui.unit.Dp) -> Unit)? = null) {
        picking = EntityIconTarget(botId, name, icon, wears = wears)
    }

    fun actions(row: AgentFeedRow.Conversation): List<HoldAction> {
        // Every bot's, the Chief of Staff's too: greyed, never hidden, for whoever may not change it.
        val botId = row.botId?.takeIf { row.kind == ConversationKind.Bot } ?: return emptyList()
        val bot = session.catalog.value.bots[botId]
        val editable = bot?.let(::botCanEdit) ?: row.canRename
        return listOf(
            HoldAction(edit, Ionicon.CreateOutline, enabled = editable) {
                picking = EntityIconTarget(botId, row.title.orEmpty(), row.icon) { size, radius ->
                    com.slopus.happy.ui.connection.ConversationMark(row.copy(icon = null), size, radius)
                }
            },
        )
    }

    /** Saves [name] as [botId]'s; its problem, when it can't be saved, and nothing is sent. */
    internal fun rename(botId: String, name: String): BotEditForm.Problem? {
        val bot = session.catalog.value.bots[botId] ?: return null
        val form = BotEditForm(name, "", bot.string("name").orEmpty(), "")
        form.problem?.let { return it }
        if (form.canSave) change(botId) { editor, version -> editor.save(form, version) }
        return null
    }

    internal fun setPhoto(botId: String, jpeg: ByteArray) = change(botId) { editor, version -> editor.setAvatar(jpeg, version) }

    internal fun setIcon(botId: String, look: EntityIconLook) = change(botId) { editor, version -> editor.setIcon(look, version) }

    internal fun removePhoto(botId: String) = change(botId) { editor, version -> editor.removeAvatar(version) }

    private fun change(botId: String, call: suspend (BotEditor, String) -> kotlinx.serialization.json.JsonObject) {
        val version = session.catalog.value.bots[botId]?.string("version") ?: return
        scope.launch {
            try {
                session.upsertBot(call(BotEditor(session.client, botId), version))
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                failed = true
            }
        }
    }
}

/** [BotRowActions] for [session]'s home, with the picker, the photo picker and the alerts it opens. */
@Composable
fun rememberBotRowActions(session: AgentSession, icons: Boolean): BotRowActions {
    val scope = rememberCoroutineScope()
    val edit = stringResource(R.string.entity_icon_edit)
    val actions = remember(session) { BotRowActions(session, scope, edit) }
    val choose = rememberSquarePhotoPicker(onPicked = actions::setPhoto, onFailed = { actions.failed = true })
    LaunchedEffect(actions.photoFor) {
        val botId = actions.photoFor ?: return@LaunchedEffect
        actions.photoFor = null
        choose(botId)
    }
    actions.picking?.let { target ->
        EntityIconPicker(
            session,
            target,
            // The name reads only where the person may change the picture alone (the Chief of Staff's after onboarding).
            onRename = if (session.catalog.value.bots[target.id]?.let(::botCanRename) != false) ({ actions.renameProblem = actions.rename(target.id, it) }) else null,
            onIcon = if (icons) ({ actions.setIcon(target.id, it) }) else null,
            onUpload = { actions.photoFor = target.id },
            onRemove = { actions.removePhoto(target.id) },
            onDismiss = { actions.picking = null },
        )
    }
    botNameProblem(actions.renameProblem)?.let { problem ->
        HappyAlert(Alert(problem, buttons = listOf(AlertButton(stringResource(R.string.common_ok))))) { actions.renameProblem = null }
    }
    if (actions.failed) {
        HappyAlert(Alert(stringResource(R.string.sidebar_bot_change_failed), buttons = listOf(AlertButton(stringResource(R.string.common_ok))))) { actions.failed = false }
    }
    return actions
}
