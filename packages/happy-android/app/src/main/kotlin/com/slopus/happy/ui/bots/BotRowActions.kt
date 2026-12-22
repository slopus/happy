package com.slopus.happy.ui.bots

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
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.BotEditForm
import com.slopus.happy.agent.BotEditor
import com.slopus.happy.agent.ConversationKind
import com.slopus.happy.agent.string
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.Prompt
import com.slopus.happy.ui.components.PromptModal
import com.slopus.happy.ui.connection.HoldAction
import com.slopus.happy.ui.connection.rememberPhotoPickerFor
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/**
 * A held bot row's own items, where its name is the person's to change
 * ([AgentFeedRow.Conversation.canRename], happy-cluster's `canRename`):
 * Rename, Change picture and, with one, Remove picture (Steve: "same as
 * renaming", docs/sidebar-folders-mentions-presence.md §7). Each goes through
 * [BotEditor] over the catalog's copy, and its answer to the catalog, so the
 * row wears it at once. After them, on every bot where the person may write
 * to the Chief of Staff ([asks]), its two asks ([BotAsks]): a new picture and
 * a new name, its chat opening with the draft unsent.
 */
@Stable
class BotRowActions internal constructor(
    private val session: AgentSession,
    private val scope: CoroutineScope,
    private val words: Words,
) {
    internal class Words(val rename: String, val changePicture: String, val removePicture: String)

    internal var renaming by mutableStateOf<AgentFeedRow.Conversation?>(null)
    /** Why the name last typed in the rename prompt can't be saved; the prompt stays open saying so. */
    internal var renameProblem by mutableStateOf<BotEditForm.Problem?>(null)
    /** The bot whose picture the photo picker is to be opened for. */
    internal var photoFor by mutableStateOf<String?>(null)
    internal var failed by mutableStateOf(false)
    /** The Chief of Staff's asks and what opens its chat with a draft; null where the person can't write to it. */
    internal var asks by mutableStateOf<BotAsks?>(null)
    internal var onAsk by mutableStateOf<((String) -> Unit)?>(null)

    fun actions(row: AgentFeedRow.Conversation): List<HoldAction> {
        val botId = row.botId?.takeIf { row.kind == ConversationKind.Bot } ?: return emptyList()
        val own = if (!row.canRename) emptyList() else listOfNotNull(
            HoldAction(words.rename, Ionicon.CreateOutline) { renameProblem = null; renaming = row },
            HoldAction(words.changePicture, Ionicon.ImageOutline) { photoFor = botId },
            row.picture?.let { HoldAction(words.removePicture, Ionicon.TrashOutline, destructive = true) { change(botId) { editor, version -> editor.removeAvatar(version) } } },
        )
        val asks = asks
        val ask = onAsk
        if (asks == null || ask == null) return own
        return own + listOf(
            HoldAction(asks.picture, Ionicon.ImageOutline) { ask(asks.pictureDraft(row.title, row.agentId, row.happy)) },
            HoldAction(asks.rename, Ionicon.CreateOutline) { ask(asks.renameDraft(row.title, row.agentId, row.happy)) },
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

/**
 * [BotRowActions] for [session]'s home, with the rename prompt, the photo
 * picker and the failure alert it opens; [onAsk] opens the Chief of Staff's
 * chat with a draft, null where the person can't write to it.
 */
@Composable
fun rememberBotRowActions(session: AgentSession, asks: BotAsks? = null, onAsk: ((String) -> Unit)? = null): BotRowActions {
    val scope = rememberCoroutineScope()
    val words = BotRowActions.Words(
        stringResource(R.string.sidebar_rename_bot),
        stringResource(R.string.settings_change_photo),
        stringResource(R.string.settings_remove_photo),
    )
    val actions = remember(session) { BotRowActions(session, scope, words) }
    SideEffect {
        actions.asks = asks
        actions.onAsk = onAsk
    }
    val choose = rememberPhotoPickerFor(onPicked = actions::setPhoto, onFailed = { actions.failed = true })
    LaunchedEffect(actions.photoFor) {
        val botId = actions.photoFor ?: return@LaunchedEffect
        actions.photoFor = null
        choose(botId)
    }
    actions.renaming?.let { row ->
        PromptModal(
            Prompt(
                title = stringResource(R.string.sidebar_rename_bot),
                message = botNameProblem(actions.renameProblem),
                placeholder = stringResource(R.string.settings_account_name),
                defaultValue = row.title,
                confirmText = stringResource(R.string.common_save),
                allowBlank = false,
                onResult = { text ->
                    // Confirming closes the prompt; a name that can't be saved opens it again, as typed, saying why.
                    val problem = text?.let { actions.rename(row.botId!!, it) }
                    actions.renameProblem = problem
                    if (problem != null) actions.renaming = row
                },
            ),
        ) { actions.renaming = null }
    }
    if (actions.failed) {
        HappyAlert(Alert(stringResource(R.string.sidebar_bot_change_failed), buttons = listOf(AlertButton(stringResource(R.string.common_ok))))) { actions.failed = false }
    }
    return actions
}
