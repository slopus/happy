package com.slopus.happy.ui.conversation

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.agent.decode
import com.slopus.happy.chat.str
import com.slopus.happy.conversation.ConversationApi
import com.slopus.happy.conversation.MessagePin
import com.slopus.happy.conversation.PinBoard
import com.slopus.happy.conversation.Reactor
import com.slopus.happy.ui.chat.CopyMenuAction
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.TrackOverlay
import com.slopus.happy.ui.components.hairline
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject

object PinnedBarTags {
    const val BAR = "pinnedBar"
    const val TITLE = "pinnedBar.title"
    const val TEXT = "pinnedBar.text"
    const val ALL = "pinnedBar.all"
    const val SHEET = "pinnedBar.sheet"
    fun row(messageId: String) = "pinnedBar.sheet.$messageId"
}

object PinnedBarSpec {
    val height = 48.dp
    val inset = 16.dp
    /** The link-coloured line at its start, as Telegram's. */
    val line = 2.dp
    val lineHeight = 32.dp
    val lineGap = 10.dp
    val button = 40.dp
    val icon = 20.dp
    val title = happyTextStyle(fontSize = 13, lineHeight = 18, weight = FontWeight.SemiBold)
    val text = happyTextStyle(fontSize = 14, lineHeight = 20)
    val sheetTitle = happyTextStyle(fontSize = 17, lineHeight = 22, weight = FontWeight.SemiBold)
    val sheetRow = 64.dp
}

/** What a conversation's pins do: [onOpen] brings a message on screen, [nameOf] names a message's author. */
class PinActions(val onOpen: (messageId: String) -> Unit, val nameOf: (Reactor?) -> String)

/**
 * The conversation's pins under its bar, Telegram's pinned bar: 48 high, a 2 by 32 link-coloured
 * line 16 in, 10 on "Pinned" (13/18 semibold, link-coloured; "Pinned · 1 of 3" with more than one)
 * over the pinned words on one line (14/20), and at the end a 40 button listing them all
 * ([PinsSheet]). A tap opens the one shown and shows the next older, round to the newest again.
 * Nothing shows without pins.
 */
@Composable
fun PinnedBar(pins: List<MessagePin>, actions: PinActions, modifier: Modifier = Modifier) {
    if (pins.isEmpty()) return
    val colors = HappyTheme.colors
    var index by remember { mutableIntStateOf(0) }
    var listing by remember { mutableStateOf(false) }
    val at = index.coerceIn(0, pins.lastIndex)
    val pin = pins[at]
    Row(
        modifier
            .fillMaxWidth()
            .height(PinnedBarSpec.height)
            .clickable {
                actions.onOpen(pin.messageId)
                index = (at + 1) % pins.size
            }
            .padding(start = PinnedBarSpec.inset, end = 4.dp)
            .testTag(PinnedBarTags.BAR),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(PinnedBarSpec.line, PinnedBarSpec.lineHeight).background(colors.textLink, RoundedCornerShape(50)))
        Column(Modifier.weight(1f).padding(start = PinnedBarSpec.lineGap)) {
            Text(
                if (pins.size == 1) stringResource(R.string.conversation_pinned) else stringResource(R.string.conversation_pinned_of, at + 1, pins.size), // i18n-ignore: a lone pin has no position, not a count
                style = PinnedBarSpec.title, color = colors.textLink, maxLines = 1, modifier = Modifier.testTag(PinnedBarTags.TITLE),
            )
            Text(pin.text.oneLine(), style = PinnedBarSpec.text, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.testTag(PinnedBarTags.TEXT))
        }
        IconButton(onClick = { listing = true }, modifier = Modifier.size(PinnedBarSpec.button).testTag(PinnedBarTags.ALL)) {
            Icon(Ionicon.ListOutline, PinnedBarSpec.icon, colors.textSecondary, contentDescription = stringResource(R.string.conversation_pins_title))
        }
    }
    if (listing) PinsSheet(pins, actions) { listing = false }
}

/** Every pin, newest first: its author's name over its words (two lines at most); a tap opens the message. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PinsSheet(pins: List<MessagePin>, actions: PinActions, onDismiss: () -> Unit) {
    val colors = HappyTheme.colors
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()
    TrackOverlay(true, onDismiss)
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheet, containerColor = colors.surface, modifier = Modifier.testTag(PinnedBarTags.SHEET)) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(bottom = 8.dp)) {
            Text(stringResource(R.string.conversation_pins_title), style = PinnedBarSpec.sheetTitle, color = colors.text, modifier = Modifier.padding(horizontal = 24.dp).padding(bottom = 8.dp))
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState())) {
                pins.forEachIndexed { i, pin ->
                    key(pin.messageId) {
                        if (i > 0) Box(Modifier.padding(start = 24.dp).fillMaxWidth().height(hairline()).background(colors.divider))
                        Column(
                            Modifier
                                .fillMaxWidth()
                                .clickable {
                                    scope.launch {
                                        sheet.hide()
                                        onDismiss()
                                        actions.onOpen(pin.messageId)
                                    }
                                }
                                .heightIn(min = PinnedBarSpec.sheetRow)
                                .padding(horizontal = 24.dp, vertical = 10.dp)
                                .testTag(PinnedBarTags.row(pin.messageId)),
                            verticalArrangement = Arrangement.spacedBy(2.dp),
                        ) {
                            Text(actions.nameOf(pin.authorId?.let { Reactor(pin.authorAgent, it) }), style = PinnedBarSpec.title, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(pin.text, style = PinnedBarSpec.text, color = colors.textSecondary, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
            }
        }
    }
}

private fun String.oneLine() = replace('\n', ' ')


/** "Pin" or "Unpin" for [messageId] as [pins] stand, where the server keeps pins; [onSet] pins or unpins it. */
@Composable
internal fun pinAction(messageId: String, pins: List<MessagePin>, tag: String, onSet: (String, Boolean) -> Unit): CopyMenuAction? {
    if (!LocalConversationFeatures.current.pins) return null
    val pinned = pins.any { it.messageId == messageId }
    return CopyMenuAction(stringResource(if (pinned) R.string.pins_unpin else R.string.pins_pin), Ionicon.PinOutline, tag) { onSet(messageId, !pinned) }
}

/** An agent conversation's pins, read through [session]'s client and told of by its events. */
internal fun agentPins(session: com.slopus.happy.agent.AgentSession, agentId: String) = PinBoard(
    "/v0/agents/${ConversationApi.escape(agentId)}",
    { method, path, body -> session.client.decode<JsonObject>(method, path, body) },
    session.events,
) { it.data["agentId"].str == agentId }

/** A pinned message's author by name ([reactorNames]); one the server names nobody for is [someone]. */
internal fun pinAuthors(session: com.slopus.happy.agent.AgentSession, you: String, someone: String): (Reactor?) -> String {
    val names = reactorNames(session, you, someone)
    return { author -> author?.let(names) ?: someone }
}

/** A channel's or DM's pins, as [agentPins]. */
internal fun channelPins(session: com.slopus.happy.agent.AgentSession, channelId: String) = PinBoard(
    com.slopus.happy.messaging.ClusterMessaging.channelPath(channelId),
    { method, path, body -> session.client.decode<JsonObject>(method, path, body) },
    session.events,
) { it.data["channelId"].str == channelId }
