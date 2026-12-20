package com.slopus.happy.ui.conversation

import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.agent.HomeCard
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.connection.AgentPicture
import com.slopus.happy.ui.components.rememberReduceMotion
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle

object HomeCardsTags {
    const val PANEL = "homeCards"
    const val GREETING = "homeCards.greeting"
    /** The collapsed stack: the first card, the others peeking under it. */
    const val STACK = "homeCards.stack"
    fun behind(level: Int) = "homeCards.behind.$level"
    const val LIST = "homeCards.list"
    const val CLOSE = "homeCards.close"
    fun card(id: String) = "homeCards.card.$id"
    fun action(id: String) = "homeCards.action.$id"
    fun icon(id: String) = "homeCards.icon.$id"
}

/**
 * The home suggestion cards' metrics (iOS's and Desktop's, after Steve's
 * reference): a dark rounded card on [HappyColors.surfaceHigh] with a
 * hairline edge, its picture on the left.
 */
object HomeCardsSpec {
    val radius = 28.dp
    val padding = 16.dp
    val icon = 48.dp
    val imageRadius = 12.dp
    /** An emoji's glyph in the [icon] box. */
    val emoji = 32.dp
    val iconGap = 12.dp
    val border = 1.dp
    /** How far each card behind the first shows under it. */
    val peek = 8.dp
    /** How much narrower each card behind is, on either side. */
    val behindInset = 12.dp
    /** At most this many cards peek under the first. */
    const val MAX_BEHIND = 2
    val behindAlpha = floatArrayOf(0.9f, 0.7f)
    val greetingToCards = 24.dp
    val listGap = 12.dp
    val textGap = 6.dp
    val textToAction = 16.dp
    val actionHeight = 44.dp
    val close = 40.dp
    val closeGlyph = 20.dp
    /** The least room kept over and under the collapsed block, as new work's. */
    val margin = 12.dp
    const val FADE_MILLIS = 200
    val greeting = happyTextStyle(fontSize = 24, lineHeight = 30, weight = FontWeight.SemiBold)
    val prompt = happyTextStyle(fontSize = 17, lineHeight = 22)
    val title = happyTextStyle(fontSize = 16, lineHeight = 21, weight = FontWeight.SemiBold)
    val text = happyTextStyle(fontSize = 14, lineHeight = 19)
    val action = happyTextStyle(fontSize = 15, lineHeight = 20, weight = FontWeight.SemiBold)
}

/** What new work shows of the server's home cards, and what starting one does. */
@Immutable
class HomeCardsShown(
    val cards: List<HomeCard>,
    /** The card being started, its button spinning; every other button waits. */
    val starting: String? = null,
    val onStart: (HomeCard) -> Unit = {},
)

/**
 * New work's home cards, in the magic wand's and note's place while the
 * server has some. Collapsed (as it opens) it is "Hello again 👋" and
 * "What can I help with?" over a stack: the first card's pill, its title
 * and text one line each, with up to two narrower cards peeking under it,
 * centred between the bar and the composer as new work's block is
 * (standing 12 over the composer when short of room). Tapping the stack
 * opens every card as a list, each with its whole title and text and its
 * action as a full-width outlined pill; the list fills the room from under
 * the bar, scrolls under the composer ([bottomPadding] keeps its last card
 * clear of it), and its ✕ closes it again.
 */
@Composable
fun HomeCardsRoom(
    shown: HomeCardsShown,
    bottomPadding: Dp,
    modifier: Modifier = Modifier,
    collapsedModifier: Modifier = Modifier,
    /** The New Tab's cards, [footerGap] under the stack and centred with it, while collapsed. */
    footer: (@Composable () -> Unit)? = null,
    footerGap: Dp = 0.dp,
    /** False keeps the greeting's and the stack's room, unseen and untouchable, so the footer stays put. */
    blockShown: Boolean = true,
) {
    var expanded by rememberSaveable { mutableStateOf(false) }
    val reduceMotion = rememberReduceMotion()
    Crossfade(
        expanded,
        modifier.fillMaxSize().testTag(HomeCardsTags.PANEL),
        animationSpec = if (reduceMotion) snap() else tween(HomeCardsSpec.FADE_MILLIS),
        label = "home cards",
    ) { open ->
        if (open) {
            HomeCardsList(shown, bottomPadding, onClose = { expanded = false })
        } else {
            CenteredBlock(collapsedModifier) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Column(if (blockShown) Modifier else Modifier.inert(), horizontalAlignment = Alignment.CenterHorizontally) {
                        HomeCardsGreeting()
                        Spacer(Modifier.height(HomeCardsSpec.greetingToCards))
                        HomeCardsStack(shown.cards, onExpand = { expanded = true })
                    }
                    if (footer != null) {
                        Spacer(Modifier.height(footerGap))
                        Box(Modifier.widthIn(max = com.slopus.happy.ui.chat.NewWorkSpec.maxWidth).fillMaxWidth()) { footer() }
                    }
                }
            }
        }
    }
}

/** "Hello again 👋" over "What can I help with?", centred. */
@Composable
fun HomeCardsGreeting(modifier: Modifier = Modifier) {
    val colors = HappyTheme.colors
    Column(modifier.fillMaxWidth().testTag(HomeCardsTags.GREETING), horizontalAlignment = Alignment.CenterHorizontally) {
        Text(
            stringResource(R.string.home_cards_greeting),
            style = HomeCardsSpec.greeting,
            color = colors.text,
            textAlign = TextAlign.Center,
            modifier = Modifier.semantics { heading() },
        )
        Text(stringResource(R.string.home_cards_prompt), style = HomeCardsSpec.prompt, color = colors.textSecondary, textAlign = TextAlign.Center)
    }
}

/**
 * The collapsed stack: the first card's pill ([HomeCardsSpec.radius]), its
 * picture, one-line title and one-line text, and under it a card for each
 * other one (two at most), each [HomeCardsSpec.behindInset] narrower a side
 * and showing [HomeCardsSpec.peek] below the one over it. No button: the
 * whole stack opens the list.
 */
@Composable
fun HomeCardsStack(cards: List<HomeCard>, onExpand: () -> Unit, modifier: Modifier = Modifier) {
    val first = cards.firstOrNull() ?: return
    val colors = HappyTheme.colors
    val behind = (cards.size - 1).coerceIn(0, HomeCardsSpec.MAX_BEHIND)
    val shape = RoundedCornerShape(HomeCardsSpec.radius)
    val expand = stringResource(R.string.home_cards_expand)
    Box(
        modifier
            .testTag(HomeCardsTags.STACK)
            .semantics(mergeDescendants = true) {
                role = Role.Button
                contentDescription = expand
            }
            .fillMaxWidth()
            .padding(bottom = HomeCardsSpec.peek * behind),
    ) {
        // Deepest first, so each is drawn under the one over it.
        for (level in behind downTo 1) {
            Box(
                Modifier
                    .matchParentSize()
                    .offset(y = HomeCardsSpec.peek * level)
                    .padding(horizontal = HomeCardsSpec.behindInset * level)
                    .testTag(HomeCardsTags.behind(level))
                    .clip(shape)
                    .background(colors.surfaceHigh.copy(alpha = HomeCardsSpec.behindAlpha[level - 1]))
                    .border(HomeCardsSpec.border, colors.divider, shape),
            )
        }
        Row(
            Modifier
                .testTag(HomeCardsTags.card(first.id))
                .fillMaxWidth()
                .clip(shape)
                .background(colors.surfaceHigh)
                .border(HomeCardsSpec.border, colors.divider, shape)
                .clickable(onClick = onExpand)
                .padding(HomeCardsSpec.padding),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            HomeCardIcon(first)
            Spacer(Modifier.width(HomeCardsSpec.iconGap))
            Column(Modifier.weight(1f)) {
                Text(first.title, style = HomeCardsSpec.title, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (first.text.isNotBlank()) {
                    Text(first.text, style = HomeCardsSpec.text, color = colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        }
    }
}

/**
 * Every card, in the server's order, as a list that fills the room and
 * scrolls under the composer, a ✕ at its top end closing it.
 */
@Composable
private fun HomeCardsList(shown: HomeCardsShown, bottomPadding: Dp, onClose: () -> Unit) {
    val colors = HappyTheme.colors
    val layout = LocalWindowLayout.current
    LazyColumn(
        Modifier.fillMaxSize().testTag(HomeCardsTags.LIST),
        contentPadding = PaddingValues(top = HomeCardsSpec.margin, bottom = bottomPadding + HomeCardsSpec.margin),
        verticalArrangement = Arrangement.spacedBy(HomeCardsSpec.listGap),
    ) {
        item(key = "close") {
            Row(Modifier.contentMaxWidth(layout).padding(horizontal = 16.dp), horizontalArrangement = Arrangement.End) {
                Box(
                    Modifier
                        .testTag(HomeCardsTags.CLOSE)
                        .size(HomeCardsSpec.close)
                        .clip(CircleShape)
                        .background(colors.surfaceHigh)
                        .clickable(role = Role.Button, onClick = onClose),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(Ionicon.Close, HomeCardsSpec.closeGlyph, colors.text, contentDescription = stringResource(R.string.home_cards_close))
                }
            }
        }
        items(shown.cards, key = { it.id }) { card ->
            HomeCardFull(card, starting = shown.starting, onStart = { shown.onStart(card) }, modifier = Modifier.contentMaxWidth(layout).padding(horizontal = 16.dp))
        }
    }
}

/**
 * One card in the list: its picture and whole title on top, its text under
 * them, then its action, a full-width outlined pill
 * ([HomeCardsSpec.actionHeight] high, growing with the text), spinning
 * while this card starts and dimmed while another does.
 */
@Composable
fun HomeCardFull(card: HomeCard, starting: String?, onStart: () -> Unit, modifier: Modifier = Modifier) {
    val colors = HappyTheme.colors
    val shape = RoundedCornerShape(HomeCardsSpec.radius)
    Column(
        modifier
            .testTag(HomeCardsTags.card(card.id))
            .fillMaxWidth()
            .clip(shape)
            .background(colors.surfaceHigh)
            .border(HomeCardsSpec.border, colors.divider, shape)
            .padding(HomeCardsSpec.padding),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            HomeCardIcon(card)
            Spacer(Modifier.width(HomeCardsSpec.iconGap))
            Text(card.title, style = HomeCardsSpec.title, color = colors.text, modifier = Modifier.weight(1f))
        }
        if (card.text.isNotBlank()) {
            Spacer(Modifier.height(HomeCardsSpec.textGap))
            Text(card.text, style = HomeCardsSpec.text, color = colors.textSecondary)
        }
        Spacer(Modifier.height(HomeCardsSpec.textToAction))
        val busy = starting == card.id
        val enabled = starting == null
        Box(
            Modifier
                .testTag(HomeCardsTags.action(card.id))
                .fillMaxWidth()
                .heightIn(min = HomeCardsSpec.actionHeight)
                .clip(CircleShape)
                .border(HomeCardsSpec.border, colors.textSecondary.copy(alpha = if (enabled || busy) 0.5f else 0.2f), CircleShape)
                .clickable(enabled = enabled, role = Role.Button, onClick = onStart)
                .padding(horizontal = HomeCardsSpec.padding, vertical = 10.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                card.actionLabel,
                style = HomeCardsSpec.action,
                color = colors.text.copy(alpha = if (enabled) 1f else 0.4f),
                textAlign = TextAlign.Center,
            )
            if (busy) {
                CircularProgressIndicator(
                    Modifier.align(Alignment.CenterEnd).size(18.dp),
                    color = colors.textSecondary,
                    strokeWidth = 2.dp,
                )
            }
        }
    }
}

/** The card's picture in a [HomeCardsSpec.icon] box: its image (over its ThumbHash), else its emoji; nothing without either. */
@Composable
private fun HomeCardIcon(card: HomeCard) {
    val icon = card.icon ?: return
    val colors = HappyTheme.colors
    Box(Modifier.size(HomeCardsSpec.icon).testTag(HomeCardsTags.icon(card.id)).clearAndSetSemantics {}, contentAlignment = Alignment.Center) {
        when (icon) {
            is HomeCard.Icon.Emoji -> {
                val size = with(LocalDensity.current) { HomeCardsSpec.emoji.toSp() }
                Text(icon.text, style = TextStyle(fontSize = size, lineHeight = size), maxLines = 1, softWrap = false, color = colors.text)
            }
            // The server's image, read once with the member's bearer over its ThumbHash, transparency kept.
            is HomeCard.Icon.Image -> AgentPicture(
                icon.path,
                icon.thumbhash,
                Modifier.size(HomeCardsSpec.icon),
                RoundedCornerShape(HomeCardsSpec.imageRadius),
                background = Color.Transparent,
            )
        }
    }
}

/**
 * [content] in the content column (16 in), centred in the room this fills,
 * at least [HomeCardsSpec.margin] over and under it; short of room it
 * stands that far over the room's foot (the composer) and runs up under
 * the bar, as new work's block does.
 */
@Composable
private fun CenteredBlock(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val layout = LocalWindowLayout.current
    Layout({ Box(Modifier.contentMaxWidth(layout).padding(horizontal = 16.dp)) { content() } }, modifier.fillMaxSize()) { measurables, constraints ->
        val width = constraints.maxWidth
        val height = constraints.maxHeight
        val block = measurables.single().measure(Constraints(minWidth = width, maxWidth = width))
        val margin = HomeCardsSpec.margin.roundToPx()
        layout(width, height) {
            val top = if (height >= block.height + 2 * margin) (height - block.height) / 2 else height - margin - block.height
            block.place(0, top)
        }
    }
}
