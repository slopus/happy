package com.slopus.happy.ui.bots

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.res.stringResource
import com.slopus.happy.R
import com.slopus.happy.agent.Permission
import com.slopus.happy.agent.ServerPermissions

/**
 * A bot's two asks of the Chief of Staff, the same words on every platform:
 * its chat opens with a draft naming the bot as a link, unsent, the caret at
 * its end. For the Chief of Staff itself, its own "Change your avatar to " and
 * "Change your name to ". [picture] and [rename] are the items' labels.
 */
@Immutable
class BotAsks(val picture: String, val rename: String, private val ownAvatar: String, private val ownName: String) {
    /** The draft asking for a new picture of the bot [name] whose conversation is [agentId]; [chief] when it is the Chief of Staff. */
    fun pictureDraft(name: String?, agentId: String, chief: Boolean): String =
        if (chief) ownAvatar else "Change the picture of the bot ${link(name, agentId)} to "

    /** The draft asking for the bot [name] whose conversation is [agentId] to be renamed; [chief] when it is the Chief of Staff. */
    fun renameDraft(name: String?, agentId: String, chief: Boolean): String =
        if (chief) ownName else "Rename the bot ${link(name, agentId)} to "

    companion object {
        /** The bot as a Markdown link its `happy://agents/` opens. */
        internal fun link(name: String?, agentId: String) = "[${plainName(name)}](happy://agents/$agentId)"

        /** [name] on one plain line for a link's text: control, format and line or paragraph separators become spaces, brackets go. */
        internal fun plainName(name: String?): String = buildString {
            name.orEmpty().forEach { c ->
                when {
                    c == '[' || c == ']' -> Unit
                    Character.getType(c).let { it == Character.CONTROL.toInt() || it == Character.FORMAT.toInt() || it == Character.LINE_SEPARATOR.toInt() || it == Character.PARAGRAPH_SEPARATOR.toInt() } -> append(' ')
                    else -> append(c)
                }
            }
        }.trim()

        /** Whether the person may write to the Chief of Staff (iOS's `allowsSending(toChiefOfStaff:)`), and there is one. */
        fun allowed(permissions: ServerPermissions, hasChief: Boolean) =
            hasChief && permissions.canWrite && permissions.allows(Permission.BOTS_MANAGE)
    }
}

/** [BotAsks] in the phone's words, the labels naming the Chief of Staff as the computer calls it ([chiefName]) where known. */
@Composable
fun rememberBotAsks(chiefName: String?): BotAsks {
    val chief = chiefName ?: stringResource(R.string.conversation_chief_of_staff)
    return BotAsks(
        stringResource(R.string.sidebar_ask_chief_picture, chief),
        stringResource(R.string.sidebar_ask_chief_rename, chief),
        stringResource(R.string.agent_settings_edit_avatar_prefix),
        stringResource(R.string.agent_settings_edit_name_prefix),
    )
}
