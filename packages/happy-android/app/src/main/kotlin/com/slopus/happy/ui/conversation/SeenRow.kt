package com.slopus.happy.ui.conversation

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.agent.decode
import com.slopus.happy.chat.str
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.ui.chat.PeerSpec
import com.slopus.happy.ui.chat.formatLastSeen
import com.slopus.happy.ui.components.HappyDropdownMenu
import com.slopus.happy.ui.components.HappyMenuItem
import com.slopus.happy.ui.components.HappyMenuSection
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle

object SeenRowTags {
    const val ROW = "seenRow"
    const val LIST = "seenRow.list"
}

object SeenRowSpec {
    val text = happyTextStyle(fontSize = 12, lineHeight = 16)
    val over = 2.dp
}

/**
 * Who has seen the reader's newest message (happy-cluster's §5), under it against the end as the
 * message is: "Seen by Ann · 5 minutes ago" for one, "Seen by Ann and 2 others" for more, 12/16 in
 * the secondary colour, [PeerSpec.far] from the end and 2 under the message. A tap lists each
 * reader with when they last looked, as the bar's viewers list says it ([formatLastSeen]); a name
 * opens the person.
 */
@Composable
internal fun SeenRow(row: ConversationRow.Seen, onOpenPerson: ((String) -> Unit)?, modifier: Modifier) {
    val colors = HappyTheme.colors
    val resources = LocalResources.current
    val now = remember(row) { System.currentTimeMillis() }
    val first = row.readers.first()
    var open by remember { mutableStateOf(false) }
    val words = if (row.readers.size == 1) {
        stringResource(R.string.conversation_seen_by_one, first.name, first.seenAt?.let { formatLastSeen(resources, it, now) } ?: stringResource(R.string.conversation_seen))
    } else {
        pluralStringResource(R.plurals.conversation_seen_by_many, row.readers.size - 1, first.name, row.readers.size - 1)
    }
    Box(modifier.fillMaxWidth().padding(start = PeerSpec.side, end = PeerSpec.far, top = SeenRowSpec.over), contentAlignment = Alignment.CenterEnd) {
        Text(
            words, style = SeenRowSpec.text, color = colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis,
            modifier = Modifier.clickable(role = Role.Button) { open = true }.testTag(SeenRowTags.ROW),
        )
        HappyDropdownMenu(expanded = open, onDismissRequest = { open = false }, modifier = Modifier.testTag(SeenRowTags.LIST)) {
            HappyMenuSection(stringResource(R.string.conversation_seen))
            for (reader in row.readers) {
                HappyMenuItem(
                    label = reader.name,
                    supporting = reader.seenAt?.let { formatLastSeen(resources, it, now) },
                    onClick = {
                        open = false
                        onOpenPerson?.invoke(reader.userId)
                    },
                )
            }
        }
    }
}

/** An agent conversation's reads, through [session]'s client and events. */
internal fun agentReads(session: com.slopus.happy.agent.AgentSession, agentId: String) = com.slopus.happy.conversation.ReadBoard(
    "/v0/agents/${com.slopus.happy.conversation.ConversationApi.escape(agentId)}",
    { method, path, body -> session.client.decode<kotlinx.serialization.json.JsonObject>(method, path, body) },
    session.events,
    names = { it.data["agentId"].str == agentId },
)

/** A channel's or DM's reads, as [agentReads]. */
internal fun channelReads(session: com.slopus.happy.agent.AgentSession, channelId: String) = com.slopus.happy.conversation.ReadBoard(
    com.slopus.happy.messaging.ClusterMessaging.channelPath(channelId),
    { method, path, body -> session.client.decode<kotlinx.serialization.json.JsonObject>(method, path, body) },
    session.events,
    names = { it.data["channelId"].str == channelId },
)

/** The reader's newest message the server holds among [rows] (newest first), for [com.slopus.happy.conversation.SeenBy]. */
internal fun newestOwn(rows: List<ConversationRow>, self: String?): ConversationRow.User? = rows.firstNotNullOfOrNull { row ->
    (row as? ConversationRow.User)?.takeIf { (it.author == null || it.author == self) && (it.delivery == com.slopus.happy.conversation.Delivery.Sent || it.delivery == com.slopus.happy.conversation.Delivery.Pending) }
}
