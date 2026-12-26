package com.slopus.happy.ui.conversation

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.VerticalAlignmentLine
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.Reaction
import com.slopus.happy.conversation.ReactionSide
import com.slopus.happy.conversation.Reactions
import com.slopus.happy.conversation.Reactor
import com.slopus.happy.ui.chat.BubblePalette
import com.slopus.happy.ui.chat.BubbleTokens
import com.slopus.happy.ui.chat.PeerSpec
import com.slopus.happy.ui.chat.ownPeerBubble
import com.slopus.happy.ui.components.HappyDropdownMenu
import com.slopus.happy.ui.components.HappyMenuItem
import com.slopus.happy.ui.components.HappyMenuSection
import com.slopus.happy.ui.components.hairline
import com.slopus.happy.ui.theme.HappyColors
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.WithHappyColors
import com.slopus.happy.ui.theme.happyTextStyle
import com.slopus.happy.ui.theme.legible

object ReactionBarTags {
    const val BAR = "reactionBar"
    const val WHO = "reactionBar.who"
    fun chip(emoji: String) = "reactionBar.chip.$emoji"
}

object ReactionBarSpec {
    val chipHeight = 28.dp
    val chipPadding = 8.dp
    val gap = 4.dp
    val over = 4.dp
    val under = 2.dp
    val emoji = happyTextStyle(fontSize = 15, lineHeight = 20)
    val count = happyTextStyle(fontSize = 13, lineHeight = 18, weight = FontWeight.SemiBold).copy(fontFeatureSettings = "tnum")
    const val MINE_FILL = 0.14f
}

/** A message's reactions in its bubble ([BubbleReactions]). */
object BubbleReactionSpec {
    val chipHeight = 26.dp
    /** Between chips and between their lines. */
    val gap = 4.dp
    /** Under the words, or whatever ends the bubble over them. */
    val over = 6.dp
    /** Under the last line, past the bubble's own padding: as far from its foot as from its sides. */
    val under = 6.dp
    /** An unchosen chip's fill: the accent in a neutral bubble, the ink in the reader's own filled one. */
    const val FILL = 0.12f
    const val FILL_OWN = 0.18f
}

/** What a message's reactions do: a chip's tap toggles the reader's emoji, and who reacted reads by [nameOf]. */
class ReactionActions(val onToggle: (messageId: String, emoji: String) -> Unit, val nameOf: (Reactor) -> String)

/** A chip's colours: [ring] only on the page, where no bubble is under it. */
@Immutable
internal class ReactionInk(val fill: Color, val count: Color, val ring: Color? = null)

/**
 * A chip's colours in [bubble], as iOS's. In a neutral one, the messaging blue at 12% with its count
 * in it ([BubbleTokens.reaction]), deepened where that doesn't read on the bubble, and the reader's
 * own ([mine]) in the colours of the reader's own bubble ([ownPeerBubble]). In the
 * reader's own filled one, the bubble's ink at 18%, and theirs solid ink with a count of the bubble's colour.
 */
internal fun bubbleReactionInk(bubble: BubblePalette, colors: HappyColors, mine: Boolean): ReactionInk = when {
    bubble.filled && mine -> ReactionInk(bubble.ink, bubble.background)
    bubble.filled -> ReactionInk(bubble.ink.copy(alpha = BubbleReactionSpec.FILL_OWN), bubble.ink)
    mine -> ownPeerBubble(colors).let { ReactionInk(it.background, it.ink) }
    else -> BubbleTokens.reaction.of(colors).copy(alpha = BubbleReactionSpec.FILL).compositeOver(bubble.background).let { ReactionInk(it, BubbleTokens.reactionCount.of(colors).legible(it, colors.text)) }
}

/** How far [BubbleReactions]' last line reaches from its start: the time stands after it where there is room. */
internal val LastReactionEnd = VerticalAlignmentLine { a, b -> maxOf(a, b) }

/**
 * A message's reactions, the last thing in its bubble, Telegram's chips: each a 26 high pill with no
 * outline ([bubbleReactionInk]), 8 in at its sides, the emoji 15/20, 4, then its count 13/18 semibold;
 * from the bubble's leading content edge for everyone, wrapped at its width, 4 between chips and
 * between lines. The bubble puts them [BubbleReactionSpec.over] under its words and its time on their
 * last line. A tap toggles the reader's emoji ([ReactionActions.onToggle]); a long press lists who
 * reacted, by name, "and N more" past the first the server names, in the [page]'s colours.
 */
@Composable
internal fun BubbleReactions(messageId: String, reactions: Reactions, bubble: BubblePalette, page: HappyColors, actions: ReactionActions?, onOpenPerson: ((String) -> Unit)?) {
    Layout(
        content = {
            for (reaction in reactions.list) key(reaction.emoji) {
                val mine = reaction.emoji in reactions.mine
                ReactionChip(reaction, mine, BubbleReactionSpec.chipHeight, bubbleReactionInk(bubble, page, mine), page, actions, onOpenPerson) { actions?.onToggle?.invoke(messageId, reaction.emoji) }
            }
        },
        modifier = Modifier.testTag(ReactionBarTags.BAR),
    ) { measurables, constraints ->
        val gap = BubbleReactionSpec.gap.roundToPx()
        val chips = measurables.map { it.measure(constraints.copy(minWidth = 0, minHeight = 0)) }
        val at = ArrayList<IntOffset>(chips.size)
        var x = 0
        var y = 0
        var line = 0
        var width = 0
        for (chip in chips) {
            if (x > 0 && x + chip.width > constraints.maxWidth) {
                x = 0
                y += line + gap
                line = 0
            }
            at += IntOffset(x, y)
            width = maxOf(width, x + chip.width)
            line = maxOf(line, chip.height)
            x += chip.width + gap
        }
        layout(width, y + line, mapOf(LastReactionEnd to (x - gap).coerceAtLeast(0))) {
            chips.forEachIndexed { index, chip -> chip.placeRelative(at[index]) }
        }
    }
}

/**
 * The reactions of a message with no bubble (a sticker, pictures alone, the agent's words on the
 * page), under it: 28 high chips, 4 apart, 4 over the bar and 2 under it. It stands as the message
 * does ([ReactionSide]): the agent's 16 in from the start as its words, the reader's own against the
 * end [PeerSpec.far] in, another person's [PeerSpec.side] in where faces show and
 * [PeerSpec.sideDirect] where none do. Others' chips are the surface with a divider hairline; the
 * reader's own a link tint over it, ringed and counted in the link colour. They do what
 * [BubbleReactions]' do.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ReactionBarRow(row: ConversationRow.ReactionBar, actions: ReactionActions?, onOpenPerson: ((String) -> Unit)?, modifier: Modifier) {
    val colors = HappyTheme.colors
    val start = when (row.side) {
        ReactionSide.Agent -> ConversationRowSpec.marginHorizontal
        ReactionSide.Own -> PeerSpec.far
        ReactionSide.Faced -> PeerSpec.side
        ReactionSide.Plain -> PeerSpec.sideDirect
    }
    val own = row.side == ReactionSide.Own
    FlowRow(
        modifier = modifier
            .fillMaxWidth()
            .padding(start = if (own) PeerSpec.side else start, end = PeerSpec.far, top = ReactionBarSpec.over, bottom = ReactionBarSpec.under)
            .testTag(ReactionBarTags.BAR),
        horizontalArrangement = Arrangement.spacedBy(ReactionBarSpec.gap, if (own) Alignment.End else Alignment.Start),
        verticalArrangement = Arrangement.spacedBy(ReactionBarSpec.gap),
    ) {
        for (reaction in row.reactions.list) {
            val mine = reaction.emoji in row.reactions.mine
            val ink = if (mine) ReactionInk(colors.textLink.copy(alpha = ReactionBarSpec.MINE_FILL).compositeOver(colors.surface), colors.textLink, colors.textLink)
            else ReactionInk(colors.surface, colors.textSecondary, colors.divider)
            ReactionChip(reaction, mine, ReactionBarSpec.chipHeight, ink, colors, actions, onOpenPerson) { actions?.onToggle?.invoke(row.messageId, reaction.emoji) }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ReactionChip(reaction: Reaction, mine: Boolean, height: Dp, ink: ReactionInk, page: HappyColors, actions: ReactionActions?, onOpenPerson: ((String) -> Unit)?, onToggle: () -> Unit) {
    val shape = RoundedCornerShape(50)
    var who by remember { mutableStateOf(false) }
    val described = pluralStringResource(R.plurals.conversation_reactions_count, reaction.count, reaction.count, reaction.emoji)
    Box {
        Row(
            modifier = Modifier
                .heightIn(min = height)
                .clip(shape)
                .background(ink.fill)
                .then(if (ink.ring != null) Modifier.border(hairline(), ink.ring, shape) else Modifier)
                .combinedClickable(onLongClick = { who = true }, onClick = onToggle)
                .padding(horizontal = ReactionBarSpec.chipPadding)
                .semantics(mergeDescendants = true) {
                    contentDescription = described
                    selected = mine
                }
                .testTag(ReactionBarTags.chip(reaction.emoji)),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(ReactionBarSpec.gap),
        ) {
            Text(reaction.emoji, style = ReactionBarSpec.emoji)
            Text(reaction.count.toString(), style = ReactionBarSpec.count, color = ink.count)
        }
        // A menu of the page's, not of a filled bubble's ink.
        WithHappyColors(page) {
            HappyDropdownMenu(expanded = who, onDismissRequest = { who = false }, modifier = Modifier.testTag(ReactionBarTags.WHO)) {
                HappyMenuSection("${reaction.emoji} ${reaction.count}")
                for (reactor in reaction.reactors) {
                    val open = onOpenPerson?.takeUnless { reactor.agent }
                    HappyMenuItem(actions?.nameOf?.invoke(reactor) ?: reactor.id, onClick = {
                        who = false
                        open?.invoke(reactor.id)
                    })
                }
                val more = reaction.count - reaction.reactors.size
                if (more > 0) HappyMenuSection(pluralStringResource(R.plurals.conversation_reactions_more, more, more))
            }
        }
    }
}

/** Who reacted, by name: the reader as [you], a team member by theirs, an agent by its chat's title, anyone else as [someone]. */
internal fun reactorNames(session: com.slopus.happy.agent.AgentSession, you: String, someone: String): (Reactor) -> String = { reactor ->
    when {
        reactor.agent -> session.feed.value.title(reactor.id)
        reactor.id == session.catalog.value.userId -> you
        else -> session.team.users.value[reactor.id]?.name?.takeIf(String::isNotBlank)
    } ?: someone
}

/** The long-press menu's emoji row for [messageId], whose reactions now are [current]'s; null where the server keeps none. */
@Composable
internal fun liftReactions(messageId: String, current: (String) -> Reactions?, onToggle: (String, String) -> Unit): com.slopus.happy.ui.chat.LiftReactions? =
    if (!LocalConversationFeatures.current.reactions) null
    else com.slopus.happy.ui.chat.LiftReactions(Reactions.QUICK, { current(messageId)?.mine.orEmpty() }) { emoji -> onToggle(messageId, emoji) }
