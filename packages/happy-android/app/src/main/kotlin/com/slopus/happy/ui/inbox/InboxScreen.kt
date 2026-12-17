package com.slopus.happy.ui.inbox

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.inbox.InboxEntry
import com.slopus.happy.inbox.InboxStore
import com.slopus.happy.ui.artifacts.PlaceScaffold
import com.slopus.happy.ui.cards.CardBlock
import com.slopus.happy.ui.cards.CardHeading
import com.slopus.happy.ui.cards.CardListSpec
import com.slopus.happy.ui.cards.CardNote
import com.slopus.happy.ui.cards.cardPlaces
import com.slopus.happy.ui.components.HomeCardPlace
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.connection.BarIconButton
import com.slopus.happy.ui.connection.RowTile
import com.slopus.happy.ui.theme.HappyTheme

/** One slot of the inbox: New's or Earlier's heading, an entry in its card, or a note in their place. */
@Immutable
sealed interface InboxListItem {
    val key: String

    data class Heading(val text: String, val afterCard: Boolean) : InboxListItem {
        override val key get() = "heading:$text"
    }

    data class Entry(val entry: InboxEntry, val place: HomeCardPlace, val title: String, val excerpt: String?, val time: String) : InboxListItem {
        override val key get() = entry.id
    }

    data class Note(override val key: String, val text: String) : InboxListItem

    /** An older page that failed, read again only on a tap. */
    data class More(val text: String) : InboxListItem {
        override val key get() = "more"
    }
}

/** What the inbox says in the person's language: its headings and notes, and each entry's sentence. */
class InboxWords(
    val new: String,
    val earlier: String,
    val loading: String,
    val failed: String,
    val empty: String,
    /** An older page that failed, to read again (iOS's "Show older"). */
    val more: String,
    /** The sentence of [entry] (iOS `Strings.Inbox`): who did what, and where. */
    val title: (entry: InboxEntry) -> String,
    val excerpt: (entry: InboxEntry) -> String?,
    val time: (millis: Long) -> String,
)

/**
 * The inbox's slots (iOS `InboxViewController.makeRows`): the unread under New and the rest under
 * Earlier, each a card, newest first; a note while it loads, where it failed, or where it is empty;
 * and a loading note under them while an older page is read.
 */
fun inboxListItems(state: InboxStore.State, words: InboxWords): List<InboxListItem> {
    if (!state.loaded) return listOf(InboxListItem.Note("note", if (state.failed) words.failed else words.loading))
    if (state.entries.isEmpty()) return listOf(InboxListItem.Note("note", words.empty))
    val out = ArrayList<InboxListItem>(state.entries.size + 3)
    val (fresh, earlier) = state.entries.partition { !it.read }
    for ((heading, group) in listOf(words.new to fresh, words.earlier to earlier)) {
        if (group.isEmpty()) continue
        out += InboxListItem.Heading(heading, afterCard = out.isNotEmpty())
        group.zip(cardPlaces(group.size)).forEach { (entry, place) ->
            out += InboxListItem.Entry(entry, place, words.title(entry), words.excerpt(entry), words.time(entry.createdAt))
        }
    }
    when {
        state.loadingMore -> out += InboxListItem.Note("loading", words.loading)
        state.moreFailed && state.hasMore -> out += InboxListItem.More(words.more)
    }
    return out
}

object InboxTags {
    const val SCREEN = "inbox.screen"
    const val LIST = "inbox.list"
    const val READ_ALL = "inbox.readAll"
    const val DOT = "inbox.dot"
    const val MORE = "inbox.more"
    const val TITLE = "inbox.title"
    fun entry(id: String) = "inbox.entry.$id"
}

/**
 * The person's inbox (happy-cluster's §12, iOS `InboxViewController`): what concerns them
 * directly, newest first, the unread under New and the rest under Earlier. A tap reads the entry
 * and opens it; the bar's ✓✓ reads them all. Kept live by the store while it is shown, and the
 * next page read at the list's end.
 */
@Composable
fun InboxScreen(
    state: InboxStore.State,
    words: InboxWords,
    onBack: () -> Unit,
    onOpen: (InboxEntry) -> Unit,
    onMarkAllRead: () -> Unit,
    onLoadMore: () -> Unit,
) {
    val items = remember(state, words) { inboxListItems(state, words) }
    val list = rememberLazyListState()
    val atEnd by remember {
        derivedStateOf {
            val info = list.layoutInfo
            info.totalItemsCount > 0 && (info.visibleItemsInfo.lastOrNull()?.index ?: -1) >= info.totalItemsCount - 2
        }
    }
    // At the end, the next page once; one that failed waits for a tap on Show older.
    LaunchedEffect(atEnd, state.hasMore, state.loadingMore, state.moreFailed) { if (atEnd && state.hasMore && !state.loadingMore && !state.moreFailed) onLoadMore() }
    PlaceScaffold(
        title = stringResource(R.string.tabs_inbox),
        onBack = onBack,
        tag = InboxTags.SCREEN,
        actions = {
            if (state.unread > 0 || state.entries.any { !it.read }) {
                BarIconButton(Ionicon.CheckmarkDoneOutline, stringResource(R.string.inbox_mark_all_read), onMarkAllRead, Modifier.testTag(InboxTags.READ_ALL))
            }
        },
    ) {
        val bottom = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
        LazyColumn(
            Modifier.fillMaxSize().testTag(InboxTags.LIST),
            state = list,
            contentPadding = PaddingValues(top = CardListSpec.contentTop, bottom = CardListSpec.contentBottom + bottom),
        ) {
            items(items, key = { it.key }, contentType = { it::class }) { item ->
                when (item) {
                    is InboxListItem.Heading -> CardHeading(item.text, item.afterCard)
                    is InboxListItem.Note -> CardNote(item.text)
                    is InboxListItem.More -> CardBlock(HomeCardPlace(first = true, last = true), tag = InboxTags.MORE) {
                        Text(
                            item.text,
                            style = CardListSpec.title,
                            color = HappyTheme.colors.textLink,
                            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(role = Role.Button, onClick = onLoadMore)
                                .padding(horizontal = CardListSpec.inset, vertical = CardListSpec.padding),
                        )
                    }
                    is InboxListItem.Entry -> InboxEntryRow(item, stringResource(R.string.inbox_unread)) { onOpen(item.entry) }
                }
            }
        }
    }
}

/**
 * One entry, as the Feed's rows stand:
 *
 *     |16| tile |12| who did what, where ………… time |6| • |16|
 *                    the message's words, two lines …… |16|
 *
 * The tile is its kind's glyph, blue while unread; the sentence is heavier then.
 */
@Composable
private fun InboxEntryRow(item: InboxListItem.Entry, unreadWord: String, onClick: () -> Unit) {
    val colors = HappyTheme.colors
    val entry = item.entry
    val unread = !entry.read
    val tile = if (unread) RowTile.Blue else RowTile.Gray
    CardBlock(item.place.copy(separated = !item.place.last), dividerStart = CardListSpec.inset + CardListSpec.tile + CardListSpec.tileGap, tag = InboxTags.entry(entry.id)) {
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 64.dp)
                .clickable(role = Role.Button, onClick = onClick)
                .semantics(mergeDescendants = true) {
                    contentDescription = listOfNotNull(unreadWord.takeIf { unread }, item.title, item.excerpt, item.time).joinToString(", ")
                }
                .padding(horizontal = CardListSpec.inset, vertical = CardListSpec.padding),
            verticalAlignment = Alignment.Top,
        ) {
            Box(
                Modifier.size(CardListSpec.tile).clip(RoundedCornerShape(CardListSpec.tileRadius)).background(tile.fill(colors.dark)).clearAndSetSemantics { },
                contentAlignment = Alignment.Center,
            ) {
                Icon(glyph(entry.kind), CardListSpec.tileGlyph, tile.ink(colors.dark))
            }
            Spacer(Modifier.width(CardListSpec.tileGap))
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        item.title,
                        style = if (unread) CardListSpec.title.copy(fontWeight = FontWeight.SemiBold) else CardListSpec.title,
                        color = colors.text,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f).testTag(InboxTags.TITLE),
                    )
                    Spacer(Modifier.width(CardListSpec.trailingGap))
                    Text(item.time, style = CardListSpec.subtitle, color = colors.textSecondary, maxLines = 1)
                    Spacer(Modifier.width(6.dp))
                    Box(
                        Modifier
                            .size(8.dp)
                            .clip(CircleShape)
                            .background(if (unread) RowTile.Blue.ink(colors.dark) else Color.Transparent)
                            .then(if (unread) Modifier.testTag(InboxTags.DOT) else Modifier),
                    )
                }
                if (item.excerpt != null) {
                    Text(
                        item.excerpt,
                        style = CardListSpec.subtitle,
                        color = colors.textSecondary,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.padding(top = 2.dp),
                    )
                }
            }
        }
    }
}

/** A kind's glyph (iOS's): @ for a mention, a face for a reaction, a pin, a folder. */
private fun glyph(kind: InboxEntry.Kind): Ionicon = when (kind) {
    InboxEntry.Kind.Mention -> Ionicon.AtOutline
    InboxEntry.Kind.Reaction -> Ionicon.HappyOutline
    InboxEntry.Kind.Pin -> Ionicon.PinOutline
    InboxEntry.Kind.FolderShared -> Ionicon.FolderOutline
}
