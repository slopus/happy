package com.slopus.happy.ui.messaging

import android.content.Context
import android.content.res.Resources
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.messaging.Channel
import com.slopus.happy.messaging.MessagingRefusal
import com.slopus.happy.text.list
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.Item
import com.slopus.happy.ui.components.ItemGroup
import com.slopus.happy.ui.components.Screen
import com.slopus.happy.ui.components.StackHeader
import com.slopus.happy.ui.components.Toast
import com.slopus.happy.ui.theme.HappyTheme

object ForwardTags {
    const val SEARCH = "forward.search"
    const val COMMENT = "forward.comment"
    fun chat(id: String) = "forward.chat.$id"
}

/** What a chat goes by in the picker and in what failed: "#name", or a DM's other people. */
internal fun forwardTitle(channel: Channel, me: String?, people: Map<String, TeamUser>, resources: Resources): String =
    if (!channel.isDm) "#${channel.name}"
    else channel.others(me).joinToString(", ") { id -> people[id]?.name?.ifBlank { null } ?: resources.getString(R.string.messaging_someone) }
        .ifEmpty { resources.getString(R.string.messaging_you) }

/** The chats a forward didn't reach by name, and why. */
internal fun Context.forwardFailureText(failed: Map<String, MessagingRefusal>, titleOf: (String) -> String): String =
    (listOf(getString(R.string.messaging_forward_failed, resources.list(failed.keys.map(titleOf)))) + failed.values.map(::messagingRefusalText).distinct()).joinToString(" ")

/**
 * Where a message is forwarded to. Spec: the standard bar, "Forward to…",
 * with Forward in it once a chat is picked; under it the people picker's
 * filled fields (48 high at least, 16 in), Search chats and, 8 under it,
 * Add a message, which goes before the forward; then one card of the
 * person's [chats], the latest one first, each its mark (32) and name with a
 * check on those [picked]. One that has the message already ([done]) says
 * so and can't be picked again.
 */
@Composable
internal fun ForwardScreen(
    chats: List<Channel>,
    me: String?,
    people: Map<String, TeamUser>,
    picked: List<String>,
    done: Set<String> = emptySet(),
    busy: Boolean = false,
    notice: String? = null,
    onPick: (channelId: String) -> Unit,
    onNoticeClosed: () -> Unit = {},
    onForward: (comment: String) -> Unit,
    onBack: () -> Unit,
) {
    var query by rememberSaveable { mutableStateOf("") }
    var comment by rememberSaveable { mutableStateOf("") }
    val resources = LocalResources.current
    val shown = remember(chats, me, people, query, resources) {
        chats.map { it to forwardTitle(it, me, people, resources) }
            .filter { (_, title) -> title.contains(query.trim(), ignoreCase = true) }
            .sortedByDescending { (chat, _) -> chat.lastMessageAt ?: chat.createdAt }
    }
    Screen(
        header = {
            StackHeader(stringResource(R.string.messaging_forward_to), onBack) {
                BarAction(stringResource(R.string.messaging_forward), picked.isNotEmpty(), busy) { onForward(comment) }
            }
        },
        avoidKeyboard = true,
    ) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
            Spacer(Modifier.height(8.dp))
            FormField(query, { query = it }, stringResource(R.string.messaging_forward_search), ForwardTags.SEARCH)
            Spacer(Modifier.height(8.dp))
            FormField(comment, { comment = it }, stringResource(R.string.messaging_forward_comment), ForwardTags.COMMENT, enabled = !busy, words = true, singleLine = false)
            ItemGroup {
                if (shown.isEmpty()) Item(title = stringResource(R.string.messaging_forward_empty), titleColor = HappyTheme.colors.textSecondary, showChevron = false)
                shown.forEach { (chat, title) ->
                    val checked = chat.id in picked
                    val reached = chat.id in done
                    Item(
                        title = title,
                        subtitle = if (reached) stringResource(R.string.messaging_forward_done) else null,
                        icon = { ChatMark(chat, me, people) },
                        rightElement = if (checked) ({ Icon(Ionicon.CheckmarkCircle, 24.dp, HappyTheme.colors.textLink) }) else null,
                        enabled = !busy && !reached,
                        onClick = { onPick(chat.id) },
                        showChevron = false,
                        modifier = Modifier.semantics { selected = checked }.testTag(ForwardTags.chat(chat.id)),
                    )
                }
            }
            Spacer(Modifier.height(32.dp))
        }
        Toast(notice, onNoticeClosed)
    }
}

/** A chat's mark as home's rows have it, 32: a channel's icon, `#` or lock, a DM's person or its people glyph. */
@Composable
private fun ChatMark(chat: Channel, me: String?, people: Map<String, TeamUser>) {
    val icon = chat.icon
    val others = chat.others(me)
    when {
        icon != null -> com.slopus.happy.ui.connection.AgentPicture(icon.path, icon.thumbhash, 32.dp)
        chat.isDm && others.size == 1 -> PersonFace(people[others[0]], others[0], 32.dp)
        chat.isDm -> MarkTile(size = 32.dp) { Icon(Ionicon.PeopleOutline, 18.dp, it) }
        chat.isPrivate -> MarkTile(size = 32.dp) { Icon(Ionicon.LockClosedOutline, 18.dp, it, contentDescription = stringResource(R.string.messaging_private_channel)) }
        else -> MarkTile(size = 32.dp) { Text("#", style = MessagingHomeSpec.markGlyph, color = it) }
    }
}
