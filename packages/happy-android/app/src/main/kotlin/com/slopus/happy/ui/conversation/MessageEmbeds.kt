package com.slopus.happy.ui.conversation

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.spaces.SpaceResult
import com.slopus.happy.ui.chat.PeerSpec
import com.slopus.happy.ui.chat.peerDepth
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.connection.RowTile
import com.slopus.happy.ui.genui.GenUiHost
import com.slopus.happy.ui.genui.GenUiState
import com.slopus.happy.ui.genui.GenUiView
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle

object MessageEmbedTags {
    const val REPLY = "message.reply"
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
 *   at the bubble's width, the words' paragraph 8 under it; "Replying to a message" where the
 *   original isn't read. A tap brings the original on screen.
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
    val cardGap = 6.dp
    val genUiRadius = 16.dp
}

/** [quote] at the top of its bubble, in [accent]; [onOpen] brings the original on screen. */
@Composable
internal fun ReplyQuoteLine(quote: ConversationRow.ReplyQuote, accent: Color, onOpen: ((String) -> Unit)?) {
    val colors = HappyTheme.colors
    // An original that isn't read (or is gone) is only said to be one.
    val label = quote.author?.let { stringResource(R.string.messaging_replying_to, it) } ?: stringResource(R.string.messaging_replying_to_message)
    Row(
        Modifier
            .padding(bottom = MessageEmbedSpec.replyUnder)
            .height(IntrinsicSize.Min)
            .then(if (onOpen != null) Modifier.clickable(role = Role.Button, onClickLabel = label) { onOpen(quote.messageId) } else Modifier)
            .semantics { contentDescription = listOfNotNull(label, quote.text).joinToString(": ") }
            .testTag(MessageEmbedTags.REPLY),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.width(MessageEmbedSpec.replyBar).fillMaxHeight().clip(RoundedCornerShape(1.dp)).background(accent))
        Spacer(Modifier.width(MessageEmbedSpec.replyGap))
        Text(
            buildAnnotatedString {
                if (quote.author == null) append(label) else {
                    withStyle(androidx.compose.ui.text.SpanStyle(color = accent, fontWeight = FontWeight.SemiBold)) { append(quote.author) }
                    quote.text?.let { append("  "); append(it) }
                }
            },
            style = MessageEmbedSpec.replyText,
            color = colors.textSecondary,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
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
 * Its pictures are messaging files read by digest through [load].
 */
@Composable
internal fun EmbeddedGenUiCard(card: ConversationRow.EmbeddedCard, ground: Color, load: (suspend (digest: String) -> ByteArray)?, modifier: Modifier = Modifier) {
    val read by rememberUpdatedState(load)
    val host = remember(card) {
        GenUiHost(
            supports = { false },
            cached = { null },
            load = { file -> card.digests[file]?.let { digest -> read?.let { runCatching { it(digest) }.getOrNull() } } },
            key = { file -> card.digests[file] },
        )
    }
    val state = remember(card.key) { GenUiState() }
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
