package com.slopus.happy.ui.picker

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.ui.components.HomeCardPlace
import com.slopus.happy.ui.components.HomeCardRow
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.Screen
import com.slopus.happy.ui.components.StackHeader
import com.slopus.happy.ui.components.Toast
import com.slopus.happy.ui.connection.AgentHomeSpec
import com.slopus.happy.ui.connection.AgentSearchEntryRow
import com.slopus.happy.ui.connection.ConversationMark
import com.slopus.happy.ui.connection.PersonMark
import com.slopus.happy.ui.connection.SearchHeading
import com.slopus.happy.ui.connection.SearchNothingFound
import com.slopus.happy.ui.connection.SharedMark
import com.slopus.happy.ui.conversation.LocalNow
import com.slopus.happy.ui.home.FlatRowSpec
import com.slopus.happy.ui.home.FlatSessionPickRow
import com.slopus.happy.ui.messaging.ChannelMark
import com.slopus.happy.ui.messaging.DirectMessageMark
import com.slopus.happy.ui.messaging.FormField
import com.slopus.happy.ui.theme.HappyTheme

object ChatPickerTags {
    const val SEARCH = "chatPicker.search"
    const val LIST = "chatPicker.list"
    const val EMPTY = "chatPicker.empty"
    fun chat(destination: ChatDestination) = when (destination) {
        is ChatDestination.Channel -> "chatPicker.channel.${destination.channelId}"
        is ChatDestination.Person -> "chatPicker.person.${destination.userId}"
        is ChatDestination.Agent -> "chatPicker.agent.${destination.agentId}"
        is ChatDestination.Session -> "chatPicker.session.${destination.sessionId}"
    }
}

/**
 * The chat picker: one destination from the person's own sidebar, for a
 * message forwarded and for what another app shares. It knows nothing of
 * either; its owner gives it a [title] and what it offers ([content]), and
 * hears the one row tapped ([onPick]). Spec:
 *
 * - On the surface home's search is drawn on, so its cards stand out.
 * - The standard bar with Back and [title], and [actions] at its end.
 * - 8 under it the filled search field (48 high at least, 16 in), which
 *   does not take the focus as the page opens: the list is what is wanted.
 * - Then one list of home's cards, each row home's search row: the chat's
 *   own mark (30), its name (17/22), its last message under it (13/18
 *   secondary) and that one's time at the end of the name's line. A row
 *   whose last message isn't known has its name alone, centred, in the same
 *   height, so nothing moves as it comes.
 * - Pinned, then Recent, each under its title, in the order the sidebar had
 *   as the page opened: it is held still while it is up. One with nothing
 *   in it isn't there.
 * - Typing finds every chat, wherever it is, best first in one card with no
 *   title, then under People those with no direct message yet; or "No
 *   chats found".
 * - A Happy CLI account's sessions are home's own session rows in the same
 *   card, with neither their swipe nor their menu.
 * - Each row is one button. While the one tapped is being made ready
 *   ([working]) it shows a spinner in its time's place and no row answers.
 */
@Composable
fun ChatPickerScreen(
    title: String,
    content: ChatPickerContent,
    onPick: (ChatDestination) -> Unit,
    onBack: () -> Unit,
    working: ChatDestination? = null,
    notice: String? = null,
    onNoticeClosed: () -> Unit = {},
    actions: @Composable RowScope.() -> Unit = {},
) {
    Screen(header = { StackHeader(title, onBack, actions = actions) }, avoidKeyboard = true, ground = HappyTheme.colors.surface) {
        ChatPickerBody(content, onPick, Modifier.fillMaxSize(), working)
        Toast(notice, onNoticeClosed)
    }
}

/**
 * The picker under its bar: the search field and the list of chats, as [ChatPickerScreen] has
 * them, for a page or a sheet (the share sheet's) to put where it wants.
 */
@Composable
fun ChatPickerBody(content: ChatPickerContent, onPick: (ChatDestination) -> Unit, modifier: Modifier = Modifier, working: ChatDestination? = null) {
    var query by rememberSaveable { mutableStateOf("") }
    // Held from when it is first known: a message coming in moves nothing under the finger.
    val held = remember { arrayOfNulls<ChatPickerOrder>(1) }
    val order = held[0] ?: content.order.also { if (content.settled) held[0] = it }
    val searching = query.isNotBlank()
    val found = remember(content, order, query) { if (searching) content.found(query, order) else null }
    val pinned = order.pinned.mapNotNull(content.chats::get)
    val recent = order.recent.mapNotNull(content.chats::get)
    val configuration = LocalConfiguration.current
    val context = LocalContext.current
    val times = remember(configuration) { ChatTimes(configuration.locales[0], android.text.format.DateFormat.is24HourFormat(context)) }
    val now = LocalNow.current()
    val listState = rememberLazyListState()
    LaunchedEffect(query) { listState.scrollToItem(0) }
    val pinnedTitle = stringResource(R.string.conversation_pinned)
    val recentTitle = stringResource(R.string.pins_recent)
    val peopleTitle = stringResource(R.string.messaging_people)
    fun LazyListScope.section(title: String?, chats: List<ChatPickerChat>) {
        if (chats.isEmpty()) return
        if (title != null) item(key = "title:$title", contentType = "title") { SearchHeading(title) }
        itemsIndexed(chats, key = { _, chat -> chat.destination.toString() }, contentType = { _, _ -> "chat" }) { index, chat ->
            ChatPickerRow(
                chat, HomeCardPlace(index == 0, index == chats.lastIndex), chat.at?.let { times.words(it, now) },
                working = working == chat.destination, onPick = { if (working == null) onPick(chat.destination) },
            )
        }
    }
    Column(modifier) {
        Spacer(Modifier.height(8.dp))
        FormField(query, { query = it }, stringResource(R.string.chat_picker_search), ChatPickerTags.SEARCH)
        Box(Modifier.fillMaxWidth().weight(1f)) {
            LazyColumn(Modifier.fillMaxSize().testTag(ChatPickerTags.LIST), listState, contentPadding = PaddingValues(bottom = 32.dp)) {
                if (found != null) {
                    item(key = "top") { Spacer(Modifier.height(AgentHomeSpec.contentTop)) }
                    section(null, found.first)
                    section(peopleTitle, found.second)
                } else {
                    section(pinnedTitle, pinned)
                    section(recentTitle, recent)
                }
            }
            val none = if (found != null) found.first.isEmpty() && found.second.isEmpty() else content.settled && pinned.isEmpty() && recent.isEmpty()
            if (none) SearchNothingFound(stringResource(R.string.chat_picker_empty), ChatPickerTags.EMPTY, Modifier.align(Alignment.TopCenter))
        }
    }
}

/** One chat, as home's search draws a found thing, with home's own mark for it. */
@Composable
private fun ChatPickerRow(chat: ChatPickerChat, place: HomeCardPlace, time: String?, working: Boolean, onPick: () -> Unit) {
    if (chat.session != null) {
        HomeCardRow(place, FlatRowSpec.cardRowHeight(), FlatRowSpec.paddingLeft + FlatRowSpec.cardAvatar + FlatRowSpec.avatarGap, tag = ChatPickerTags.chat(chat.destination)) {
            FlatSessionPickRow(chat.session, working, onPick)
        }
        return
    }
    AgentSearchEntryRow(
        title = chat.title,
        glyph = Ionicon.ChatbubblesOutline,
        place = place,
        tag = ChatPickerTags.chat(chat.destination),
        detail = chat.detail,
        time = time,
        twoLines = true,
        working = working,
        mark = {
            when (val row = chat.row) {
                is AgentFeedRow.Channel -> ChannelMark(row)
                is AgentFeedRow.DirectMessage -> DirectMessageMark(row)
                is AgentFeedRow.Conversation -> ConversationMark(row, AgentHomeSpec.mark)
                is AgentFeedRow.Shared -> SharedMark(row.item)
                else -> chat.person?.let { PersonMark(it.id, it.photo, AgentHomeSpec.mark) }
            }
        },
        onClick = onPick,
    )
}
