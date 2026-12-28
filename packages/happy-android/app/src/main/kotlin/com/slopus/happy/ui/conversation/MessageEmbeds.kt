package com.slopus.happy.ui.conversation

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.MediaRef
import com.slopus.happy.spaces.SpaceResult
import com.slopus.happy.ui.chat.PeerSpec
import com.slopus.happy.ui.chat.peerDepth
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.picturePlace
import com.slopus.happy.ui.components.rememberPicturePlace
import com.slopus.happy.ui.connection.RowTile
import com.slopus.happy.ui.genui.GenUiHost
import com.slopus.happy.ui.genui.GenUiState
import com.slopus.happy.ui.genui.GenUiView
import com.slopus.happy.ui.genui.rememberExpandedPlots
import com.slopus.happy.ui.stickers.LocalStickerArt
import com.slopus.happy.ui.stickers.StickerPicture
import com.slopus.happy.ui.stickers.StickerView
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle

object MessageEmbedTags {
    const val REPLY = "message.reply"
    const val REPLY_PICTURE = "message.reply.picture"
    const val FORWARDED = "message.forwarded"
    /** A forwarded original over the sender's own words. */
    const val ORIGINAL = "message.original"
    const val SPACE = "message.space"
    const val GENUI = "message.genui"
}

/**
 * What a channel's message carries besides its words (docs/channel-agents.md
 * §2), drawn in its bubble as Telegram draws a reply and as the bubble's
 * artifact card is drawn ([PeerSpec]):
 *
 * - **Reply**: one line at the bubble's top, over its words: a 2 bar in the
 *   author's colour, 8 from the quoted author's name (13/18 semibold, that
 *   colour) and the quoted message's first words (13/18, textSecondary), cut
 *   at the bubble's width, the words' paragraph 8 under it. An original with no words says what
 *   it is ("Photo", "Video", a file's name, "Card"), and one with a picture or a recording shows
 *   it 28 square (radius 4) before the name, 8 apart; "Earlier message" where the original isn't
 *   read. A tap brings the original on screen. "Deleted message", its bar textSecondary, where
 *   it is gone, and a tap does nothing.
 * - **Forwarded**: "Forwarded from <name>" ("Happy (for Ann)" for an agent's; " in #channel"
 *   where the reader knows it) in the quote's place, 13/18 textSecondary, at most two lines.
 *   Where it names the channel, a tap opens the original there. From a task it says the task's
 *   name instead, a tap opening it there, or "a task" of a private one. With the sender's own words in
 *   the same message (one sent to an agent), the original stands over them as a quote
 *   ([ForwardedOriginal]).
 * - **Space**: the artifact card's box (at most 340 wide, padded 8, radius
 *   10, on the words' colour at 6%), a 40 square with the layers glyph, its
 *   title on one line over "Space".
 * - **Gen UI**: the card under the bubble, as wide as the row lets it be, on
 *   the bubble's ground with its depth and radius 16, display-only: nothing
 *   in it acts, and an input is read-only.
 */
object MessageEmbedSpec {
    val replyBar = 2.dp
    val replyGap = 8.dp
    /** The words' first paragraph keeps its own 8 above it. */
    val replyUnder = 0.dp
    val replyText = happyTextStyle(fontSize = 13, lineHeight = 18)
    val replyPicture = 28.dp
    val replyPictureRadius = 4.dp
    val cardGap = 6.dp
    val genUiRadius = 16.dp
}

/** What a quote says after its author: the original's first words, else what it is ("Photo", a card); null for neither. */
@Composable
internal fun quoteWords(quote: ConversationRow.ReplyQuote): String? = quoteWords(quote, androidx.compose.ui.platform.LocalResources.current)

/** [quoteWords] outside a composition. */
internal fun quoteWords(quote: ConversationRow.ReplyQuote, resources: android.content.res.Resources): String? = quote.text ?: when (quote.kind) {
    ConversationRow.QuoteKind.Photo -> resources.getString(R.string.messaging_reply_photo)
    ConversationRow.QuoteKind.Video -> resources.getString(R.string.messaging_reply_video)
    ConversationRow.QuoteKind.Card -> resources.getString(R.string.messaging_reply_card)
    // Its main emoji and the word, as the server's own excerpts say it, never its description.
    ConversationRow.QuoteKind.Sticker -> quote.emoji?.let { "$it ${resources.getString(R.string.stickers_sticker)}" } ?: resources.getString(R.string.stickers_excerpt)
    null -> null
}

/** A tap opens the original; a hold is the message's own, as anywhere on its bubble. */
@Composable
private fun Modifier.opensOriginal(onOpen: () -> Unit): Modifier = combinedClickable(
    role = Role.Button, onClickLabel = stringResource(R.string.messaging_reply_open),
    hapticFeedbackEnabled = false, onLongClick = com.slopus.happy.ui.chat.LocalMessageHold.current, onClick = onOpen,
)

/** [quote] at the top of its bubble, in [accent]; [onOpen] brings the original on screen, and [loadMedia] reads its picture. */
@Composable
internal fun ReplyQuoteLine(quote: ConversationRow.ReplyQuote, accent: Color, onOpen: ((String) -> Unit)?, loadMedia: (suspend (MediaRef) -> ByteArray)? = null) {
    val colors = HappyTheme.colors
    val words = quoteWords(quote)
    val author = quote.author?.let { markedWithAi(it, quote.withAi) }
    // An original that isn't read is only said to be one, and one that is gone that it is.
    val label = when {
        quote.deleted -> stringResource(R.string.messaging_reply_deleted)
        author != null -> stringResource(R.string.messaging_replying_to, author)
        else -> stringResource(R.string.messaging_reply_earlier)
    }
    Row(
        Modifier
            .padding(bottom = MessageEmbedSpec.replyUnder)
            .height(IntrinsicSize.Min)
            .then(if (onOpen != null && !quote.deleted) Modifier.opensOriginal { onOpen(quote.messageId) } else Modifier)
            .testTag(MessageEmbedTags.REPLY)
            // One stop: whom it answers, then the words.
            .clearAndSetSemantics { contentDescription = listOfNotNull(label, words).joinToString(": ") },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.width(MessageEmbedSpec.replyBar).fillMaxHeight().clip(RoundedCornerShape(1.dp)).background(if (quote.deleted) colors.textSecondary else accent))
        Spacer(Modifier.width(MessageEmbedSpec.replyGap))
        if (quote.media != null && loadMedia != null) {
            QuotePicture(quote.media, loadMedia)
            Spacer(Modifier.width(MessageEmbedSpec.replyGap))
        }
        Text(
            buildAnnotatedString {
                if (author == null || quote.deleted) append(label) else {
                    withStyle(androidx.compose.ui.text.SpanStyle(color = accent, fontWeight = FontWeight.SemiBold)) { append(author) }
                    words?.let { append("  "); append(it) }
                }
            },
            style = MessageEmbedSpec.replyText,
            color = colors.textSecondary,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/** The quoted message's first picture, or its recording's first frame, covering a small square; its thumbhash until it is read. A sticker stands in the square whole and still, with nothing behind it. */
@Composable
internal fun QuotePicture(ref: MediaRef, load: suspend (MediaRef) -> ByteArray) {
    val art = LocalStickerArt.current
    if (art != null && ref.item.sticker != null) {
        val picture = remember(ref) { StickerPicture.of(ref.item, ref.key) { load(ref) } }
        Box(Modifier.size(MessageEmbedSpec.replyPicture).testTag(MessageEmbedTags.REPLY_PICTURE), contentAlignment = Alignment.Center) {
            StickerView(picture, art, picture.size(MessageEmbedSpec.replyPicture.value), outlined = false)
        }
        return
    }
    val place = rememberPicturePlace()
    val read = rememberMediaBytes(ref, load, place)
    val placeholder = com.slopus.happy.ui.components.rememberThumbHash(ref.item.thumbhash)
    Box(
        Modifier
            .size(MessageEmbedSpec.replyPicture)
            .clip(RoundedCornerShape(MessageEmbedSpec.replyPictureRadius))
            .background(HappyTheme.colors.surfacePressed)
            .testTag(MessageEmbedTags.REPLY_PICTURE)
            .then(if (read == null) Modifier.picturePlace(place) else Modifier),
    ) {
        com.slopus.happy.ui.components.RemoteImage(
            model = read?.getOrNull()?.bytes, contentDescription = null, cacheKey = ref.key, placeholder = placeholder,
            modifier = Modifier.matchParentSize(),
        )
    }
}

/**
 * A forwarded message over the sender's own words in one bubble: [ForwardedLine],
 * then the original as it was ([content]: its words, its files), all of it
 * [MessageEmbedSpec.replyGap] from a 2 bar in textSecondary down its start
 * edge, a quote's. Where the original [endsInWords] the bar ends with their last line, not
 * their paragraph's margin. The sender's words follow under it, as in any bubble.
 */
@Composable
internal fun ForwardedOriginal(forwarded: ConversationRow.Forwarded, onOpen: ((ConversationRow.Forwarded) -> Unit)?, endsInWords: Boolean, content: @Composable () -> Unit) {
    val bar = HappyTheme.colors.textSecondary
    androidx.compose.foundation.layout.Column(
        Modifier
            .testTag(MessageEmbedTags.ORIGINAL)
            .drawBehind {
                val width = MessageEmbedSpec.replyBar.toPx()
                val x = if (layoutDirection == androidx.compose.ui.unit.LayoutDirection.Rtl) size.width - width else 0f
                drawRoundRect(bar, topLeft = androidx.compose.ui.geometry.Offset(x, 0f), size = androidx.compose.ui.geometry.Size(width, size.height - if (endsInWords) com.slopus.happy.ui.chat.MarkdownSpec.textMarginBottom.toPx() else 0f), cornerRadius = androidx.compose.ui.geometry.CornerRadius(width / 2))
            }
            .padding(start = MessageEmbedSpec.replyBar + MessageEmbedSpec.replyGap),
    ) {
        ForwardedLine(forwarded, onOpen)
        content()
    }
}

/** Whose words [forwarded] holds, as its line and the composer's bar say it: a bot's name, "Happy (for Ann)" or a person's. */
@Composable
internal fun forwardedName(forwarded: ConversationRow.Forwarded): String =
    markedWithAi(forwarded.agentFor?.let { stringResource(R.string.messaging_agent_name, it, forwarded.author) } ?: forwarded.author, forwarded.withAi)

/** [name], and "with AI" after it where their agent sent the message as them. */
@Composable
internal fun markedWithAi(name: String, withAi: Boolean): String =
    if (withAi) stringResource(R.string.messaging_name_with_ai, name) else name

/** Whose words a forwarded message holds, at the top of its bubble; [onOpen] opens the original where the reader can. */
@Composable
internal fun ForwardedLine(forwarded: ConversationRow.Forwarded, onOpen: ((ConversationRow.Forwarded) -> Unit)?) {
    val author = forwardedName(forwarded)
    Text(
        when {
            forwarded.fromTask -> stringResource(R.string.messaging_forwarded_from_task)
            forwarded.conversation != null -> stringResource(R.string.messaging_forwarded_from, if (forwarded.authored) "$author · ${forwarded.conversation}" else forwarded.conversation)
            forwarded.channelName != null -> stringResource(R.string.messaging_forwarded_from_in, author, forwarded.channelName)
            else -> stringResource(R.string.messaging_forwarded_from, author)
        },
        style = MessageEmbedSpec.replyText,
        color = HappyTheme.colors.textSecondary,
        maxLines = 2,
        overflow = TextOverflow.Ellipsis,
        modifier = Modifier
            .then(if (onOpen != null && forwarded.opens) Modifier.opensOriginal { onOpen(forwarded) } else Modifier)
            .testTag(MessageEmbedTags.FORWARDED),
    )
}

/** A Space an agent posted, closing its bubble as an artifact's card does; [onOpen] null where Spaces don't open here, and it is only read. */
@Composable
internal fun SpaceLinkCard(space: SpaceResult, onOpen: ((SpaceResult) -> Unit)?) {
    val colors = HappyTheme.colors
    val title = space.title.ifBlank { stringResource(R.string.spaces_space) }
    Row(
        Modifier
            .widthIn(max = PeerSpec.linkCardWidth)
            .fillMaxWidth()
            .clip(RoundedCornerShape(PeerSpec.linkCardRadius))
            .background(colors.text.copy(alpha = PeerSpec.LINK_CARD_GROUND))
            .then(if (onOpen != null) Modifier.clickable(role = Role.Button, onClickLabel = title) { onOpen(space) } else Modifier)
            .padding(PeerSpec.linkCardPadding)
            .testTag(MessageEmbedTags.SPACE),
        horizontalArrangement = Arrangement.spacedBy(PeerSpec.linkCardThumbGap),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val square = RoundedCornerShape(PeerSpec.linkCardRadius - PeerSpec.linkCardPadding)
        Box(Modifier.size(PeerSpec.linkCardThumb).clip(square).background(RowTile.Blue.fill(colors.dark)), contentAlignment = Alignment.Center) {
            Icon(Ionicon.LayersOutline, 18.dp, RowTile.Blue.ink(colors.dark))
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = PeerSpec.linkCardTitle, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(stringResource(R.string.spaces_space), style = PeerSpec.linkCardSummary, color = colors.textSecondary, maxLines = 1)
        }
    }
}

/**
 * An agent's Gen UI card under its bubble, display-only: no action is
 * offered and no form is kept, so buttons are disabled and inputs read-only.
 * Its pictures are messaging files read by digest through [load], or an agent conversation's media through [loadMedia].
 */
@Composable
internal fun EmbeddedGenUiCard(card: ConversationRow.EmbeddedCard, ground: Color, load: (suspend (digest: String) -> ByteArray)?, modifier: Modifier = Modifier, loadMedia: (suspend (com.slopus.happy.conversation.MediaRef) -> ByteArray)? = null) {
    val read by rememberUpdatedState(load)
    val media by rememberUpdatedState(loadMedia)
    val host = remember(card) {
        GenUiHost(
            supports = { false },
            cached = { null },
            load = { file ->
                val ref = card.refs[file]
                if (ref != null) media?.let { runCatching { it(ref) }.getOrNull() }
                else card.digests[file]?.let { digest -> read?.let { runCatching { it(digest) }.getOrNull() } }
            },
            key = { file ->
                val ref = card.refs[file]
                if (ref != null) media?.let { card.digests[file] ?: ref.key } else read?.let { card.digests[file] }
            },
        )
    }
    val expanded = rememberExpandedPlots(card.key)
    val state = remember(card.key, expanded) { GenUiState(expanded) }
    val shape = RoundedCornerShape(MessageEmbedSpec.genUiRadius)
    Box(
        modifier
            .fillMaxWidth()
            .peerDepth(shape, HappyTheme.colors.dark)
            .clip(shape)
            .background(ground)
            .testTag(MessageEmbedTags.GENUI),
    ) {
        GenUiView(card.document, Modifier.fillMaxWidth(), host, state, inset = 0.dp, framed = true)
    }
}
