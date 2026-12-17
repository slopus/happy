package com.slopus.happy.ui.bots

import androidx.compose.runtime.Composable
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
import com.slopus.happy.ui.connection.rememberProfilePhotoPicker
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/**
 * A held bot row's own items, where its name is the person's to change
 * ([AgentFeedRow.Conversation.canRename], happy-cluster's `canRename`):
 * Rename, Change picture and, with one, Remove picture (Steve: "same as
 * renaming", docs/sidebar-folders-mentions-presence.md §7). Each goes through
 * [BotEditor] over the catalog's copy, and its answer to the catalog, so the
 * row wears it at once.
 */
@Stable
class BotRowActions internal constructor(
    private val session: AgentSession,
    private val scope: CoroutineScope,
    private val words: Words,
    private val pickPhoto: (String) -> Unit,
) {
    internal class Words(val rename: String, val changePicture: String, val removePicture: String)

    internal var renaming by mutableStateOf<AgentFeedRow.Conversation?>(null)
    internal var failed by mutableStateOf(false)

    fun actions(row: AgentFeedRow.Conversation): List<HoldAction> {
        val botId = row.botId?.takeIf { row.kind == ConversationKind.Bot && row.canRename } ?: return emptyList()
        return listOfNotNull(
            HoldAction(words.rename, Ionicon.CreateOutline) { renaming = row },
            HoldAction(words.changePicture, Ionicon.ImageOutline) { pickPhoto(botId) },
            row.picture?.let { HoldAction(words.removePicture, Ionicon.TrashOutline, destructive = true) { change(botId) { editor, version -> editor.removeAvatar(version) } } },
        )
    }

    internal fun rename(botId: String, name: String) {
        val bot = session.catalog.value.bots[botId] ?: return
        val saved = bot.string("name").orEmpty()
        val form = BotEditForm(name, "", saved, "")
        if (!form.canSave) return
        change(botId) { editor, version -> editor.save(form, version) }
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

/** [BotRowActions] for [session]'s home, with the rename prompt, the photo picker and the failure alert it opens. */
@Composable
fun rememberBotRowActions(session: AgentSession): BotRowActions {
    val scope = rememberCoroutineScope()
    val words = BotRowActions.Words(
        stringResource(R.string.sidebar_rename_bot),
        stringResource(R.string.settings_change_photo),
        stringResource(R.string.settings_remove_photo),
    )
    var picking by remember { mutableStateOf<String?>(null) }
    var holder by remember { mutableStateOf<BotRowActions?>(null) }
    val choose = rememberProfilePhotoPicker(
        onPicked = { jpeg -> picking?.let { holder?.setPhoto(it, jpeg) } },
        onFailed = { holder?.failed = true },
    )
    val actions = remember(session) { BotRowActions(session, scope, words) { botId -> picking = botId; choose() } }
    holder = actions
    actions.renaming?.let { row ->
        PromptModal(
            Prompt(
                title = stringResource(R.string.sidebar_rename_bot),
                placeholder = stringResource(R.string.settings_account_name),
                defaultValue = row.title,
                confirmText = stringResource(R.string.common_save),
                allowBlank = false,
                onResult = { text -> text?.trim()?.takeIf { it.isNotEmpty() }?.let { actions.rename(row.botId!!, it) } },
            ),
        ) { actions.renaming = null }
    }
    if (actions.failed) {
        HappyAlert(Alert(stringResource(R.string.sidebar_bot_change_failed), buttons = listOf(AlertButton(stringResource(R.string.common_ok))))) { actions.failed = false }
    }
    return actions
}
