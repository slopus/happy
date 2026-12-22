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
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.Reaction
import com.slopus.happy.conversation.ReactionSide
import com.slopus.happy.conversation.Reactor
import com.slopus.happy.ui.chat.PeerSpec
import com.slopus.happy.ui.components.HappyDropdownMenu
import com.slopus.happy.ui.components.HappyMenuItem
import com.slopus.happy.ui.components.HappyMenuSection
import com.slopus.happy.ui.components.hairline
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle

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
    val count = happyTextStyle(fontSize = 13, lineHeight = 18, weight = FontWeight.SemiBold)
    const val MINE_FILL = 0.14f
}

/** What a message's reactions do: a chip's tap toggles the reader's emoji, and who reacted reads by [nameOf]. */
class ReactionActions(val onToggle: (messageId: String, emoji: String) -> Unit, val nameOf: (Reactor) -> String)

/**
 * A message's reactions under it, Telegram's chips: each a 28 high pill, 8 in at its sides, the
 * emoji 15/20, 4, then its count 13/18 semibold; 4 between chips and between their lines, 4 over
 * the bar and 2 under it. It stands as the message does ([ReactionSide]): the agent's 16 in from
 * the start as its words, the reader's own against the end [PeerSpec.far] in, another person's
 * [PeerSpec.side] in where faces show and [PeerSpec.sideDirect] where none do. Others' chips are
 * the surface with a divider hairline; the reader's own a link tint over it, ringed and counted
 * in the link colour. A tap toggles the reader's emoji ([ReactionActions.onToggle]); a long press
 * lists who reacted, by name, "and N more" past the first the server names.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ReactionBarRow(row: ConversationRow.ReactionBar, actions: ReactionActions?, onOpenPerson: ((String) -> Unit)?, modifier: Modifier) {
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
            ReactionChip(reaction, reaction.emoji in row.reactions.mine, actions, onOpenPerson) { actions?.onToggle?.invoke(row.messageId, reaction.emoji) }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ReactionChip(reaction: Reaction, mine: Boolean, actions: ReactionActions?, onOpenPerson: ((String) -> Unit)?, onToggle: () -> Unit) {
    val colors = HappyTheme.colors
    val shape = RoundedCornerShape(50)
    var who by remember { mutableStateOf(false) }
    val described = pluralStringResource(R.plurals.conversation_reactions_count, reaction.count, reaction.count, reaction.emoji)
    Box {
        Row(
            modifier = Modifier
                .height(ReactionBarSpec.chipHeight)
                .clip(shape)
                .background(if (mine) colors.textLink.copy(alpha = ReactionBarSpec.MINE_FILL).compositeOver(colors.surface) else colors.surface)
                .border(hairline(), if (mine) colors.textLink else colors.divider, shape)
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
            Text(reaction.count.toString(), style = ReactionBarSpec.count, color = if (mine) colors.textLink else colors.textSecondary)
        }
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
internal fun liftReactions(messageId: String, current: (String) -> com.slopus.happy.conversation.Reactions?, onToggle: (String, String) -> Unit): com.slopus.happy.ui.chat.LiftReactions? =
    if (!LocalConversationFeatures.current.reactions) null
    else com.slopus.happy.ui.chat.LiftReactions(com.slopus.happy.conversation.Reactions.QUICK, { current(messageId)?.mine.orEmpty() }) { emoji -> onToggle(messageId, emoji) }
