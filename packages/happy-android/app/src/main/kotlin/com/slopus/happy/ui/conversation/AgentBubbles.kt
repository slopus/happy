package com.slopus.happy.ui.conversation

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.selection.DisableSelection
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.offset
import com.slopus.happy.chat.markdown.MarkdownBlock
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.ui.chat.DeliverySpec
import com.slopus.happy.ui.chat.DeliveryTags
import com.slopus.happy.ui.chat.LiftSource
import com.slopus.happy.ui.chat.LocalLinkGround
import com.slopus.happy.ui.chat.MarkdownSpec
import com.slopus.happy.ui.chat.MarkdownView
import com.slopus.happy.ui.chat.MessageCallbacks
import com.slopus.happy.ui.chat.MessageTags
import com.slopus.happy.ui.chat.PeerSpec
import com.slopus.happy.ui.chat.TextReveal
import com.slopus.happy.ui.chat.liftSource
import com.slopus.happy.ui.chat.peerBubblePalette
import com.slopus.happy.ui.chat.peerDepth
import com.slopus.happy.ui.chat.peerPadding
import com.slopus.happy.ui.chat.peerWidth
import com.slopus.happy.ui.chat.rememberLiftSource
import com.slopus.happy.ui.chat.rememberMessageTime
import com.slopus.happy.ui.chat.revealHeight
import com.slopus.happy.ui.theme.HappyColors
import com.slopus.happy.ui.theme.HappyTheme

object AgentBubbleTags {
    /** The agent's words, or a card that is its reply. */
    const val WORDS = "conversation.bubble.words"
    /** Its work: a tool call, a run of them, a fold control. */
    const val WORK = "conversation.bubble.work"
    /** The Chief of Staff's face beside the last of its bubbles. */
    const val FACE = "conversation.bubble.face"
}

/**
 * The agent's side of a chat with Always use bubbles (iOS
 * `AgentBubblePlan`, `QuietBubbleLayout`). Its words stand in another
 * person's bubble ([PeerSpec]: a DM's, white or #2C2C2E, raised off the
 * wallpaper), its work in quieter ones: flat, sunk into the wallpaper,
 * outlined, its ink greyer. Both start where a DM's other person's do, end
 * at least [PeerSpec.far] short of the far side and are never past 480; as
 * wide as what is in them, but a live section's line, which keeps the
 * widest so it stays put as its calls come and go.
 */
object AgentBubbleSpec {
    fun workFill(colors: HappyColors) = if (colors.dark) Color(0xFF1F1F21) else Color(0xFFE6EAF0)
    fun workEdge(colors: HappyColors) = if (colors.dark) Color(0xFF343437) else Color(0xFFD3D9E2)
    fun workInk(colors: HappyColors) = if (colors.dark) Color(0xFFA1A1A8) else Color(0xFF666B75)
    val edge = 1.dp

    /** The foot's line, 4 under the words. */
    val footGap = 4.dp

    /** The narrowest column the Chief of Staff's face shows in ([LocalAgentFace]; iOS `AgentReplyLayout.faceWidth`): under it, its lane is the words'. */
    val faceWidth = 380.dp

    fun faces(column: Int, density: Density, faced: Boolean): Boolean = faced && with(density) { column >= faceWidth.roundToPx() }

    /** Where the agent's bubbles start: after the face's lane where it shows. */
    fun side(column: Int, density: Density, faced: Boolean): Int = with(density) { (if (faces(column, density, faced)) PeerSpec.side else PeerSpec.sideDirect).roundToPx() }

    /** How wide a bubble's inside may be in a row [column] pixels wide. */
    fun inner(column: Int, density: Density, faced: Boolean = false): Int = with(density) {
        (minOf(column - side(column, density, faced) - PeerSpec.far.roundToPx(), PeerSpec.widthMax.roundToPx()) - 2 * PeerSpec.paddingHorizontal.roundToPx()).coerceAtLeast(1)
    }
}

/** How one of the agent's rows stands among its bubbles: [work] or words, its place in their run, and what its foot says. */
@Immutable
data class AgentRun(
    val work: Boolean,
    val starts: Boolean,
    val ends: Boolean,
    /** When its message was written, on the last of a message's bubbles. */
    val time: Long? = null,
    /** How its turn ended, on the answer it ended with. */
    val ended: ConversationRow.TurnEnd? = null,
    /** The last of the agent's bubbles before anyone else's: its face is beside it. */
    val closes: Boolean = false,
)

/** A transcript's rows and how each of the agent's stands, by key. */
@Immutable
class AgentBubbles(val rows: List<ConversationRow>, val runs: Map<String, AgentRun>) {
    companion object {
        /**
         * [rows] (newest first) in bubbles: how each turn ended moved into
         * the bubble of the answer it ended on, under which only its fold
         * control may stand (one that ended on anything else keeps its row),
         * and the words and the work each in runs of their own. [times]:
         * when each of the agent's messages was written.
         */
        fun of(rows: List<ConversationRow>, times: Map<String, Long>): AgentBubbles {
            val ended = HashMap<String, ConversationRow.TurnEnd>()
            val moved = HashSet<String>()
            rows.forEachIndexed { index, row ->
                if (row !is ConversationRow.TurnEnd) return@forEachIndexed
                var at = index + 1
                while (rows.getOrNull(at).let { it is ConversationRow.ReactionBar || (it is ConversationRow.Trace && it.turn == row.turn) }) at++
                val answer = rows.getOrNull(at) ?: return@forEachIndexed
                if (answer.isAnswer()) {
                    ended[answer.key] = row
                    moved += row.key
                }
            }
            val shown = if (moved.isEmpty()) rows else rows.filter { it.key !in moved }
            // A message's reactions stand under it without parting its run.
            fun near(index: Int, step: Int): ConversationRow? {
                var at = index + step
                while (shown.getOrNull(at) is ConversationRow.ReactionBar) at += step
                return shown.getOrNull(at)
            }
            val runs = HashMap<String, AgentRun>()
            shown.forEachIndexed { index, row ->
                val work = row.isWork() ?: return@forEachIndexed
                val newer = near(index, -1)
                val time = if (row.isAnswer() && newer?.isAnswer() != true) times[row.key.substringBefore(':')] else null
                runs[row.key] = AgentRun(work, near(index, 1)?.isWork() != work, newer?.isWork() != work, time, ended[row.key], closes = newer?.isWork() == null)
            }
            return AgentBubbles(shown, runs)
        }

        /** The agent's words or a card that is its reply: a bubble that can say when, and how its turn ended. */
        private fun ConversationRow.isAnswer(): Boolean =
            isWork() == false && this !is ConversationRow.Ask && this !is ConversationRow.Failure && this !is ConversationRow.Undisplayable

        /** The agent's work (true), its words or a card that is its reply (false), or neither (null). */
        private fun ConversationRow.isWork(): Boolean? = when (this) {
            is ConversationRow.Text, is ConversationRow.Picture, is ConversationRow.GenUi, is ConversationRow.Artifact -> false
            is ConversationRow.Ask, is ConversationRow.Failure, is ConversationRow.Undisplayable -> false
            is ConversationRow.Media -> tool != null
            is ConversationRow.Tool -> tool.space == null
            is ConversationRow.Section, is ConversationRow.Reasoning, is ConversationRow.Collaborator, is ConversationRow.Trace, is ConversationRow.TurnEnd -> true
            is ConversationRow.SelfNote -> if (pipeline == null) true else null
            else -> null
        }
    }
}

/** The Chief of Staff's picture in its own conversation, drawn at the size it is given ([AgentBubbleSpec.faceWidth]); null for any other agent. */
val LocalAgentFace = staticCompositionLocalOf<(@Composable (Dp) -> Unit)?> { null }

/** Set inside a [WorkBubble]: [hugs], its row is as wide as what it says. */
internal class WorkGround(val hugs: Boolean)

internal val LocalWorkBubble = staticCompositionLocalOf<WorkGround?> { null }

/** The whole width on the page and in a live section's bubble; as wide as it needs in any other [WorkBubble]. */
@Composable
internal fun Modifier.workWidth(): Modifier = if (LocalWorkBubble.current?.hugs == true) this else fillMaxWidth()

/** The ink of the agent's work: greyer than its words, darker in a bubble of its own. */
@Composable
internal fun workInk(): Color = if (LocalWorkBubble.current != null) AgentBubbleSpec.workInk(HappyTheme.colors) else HappyTheme.colors.textSecondary

@Composable
internal fun workKind(kind: ProseKind): ProseKind = if (LocalWorkBubble.current != null) kind.bubbled(LocalAgentFace.current != null) else kind

/** A row whose bubble starts at the left, apart from the run over it, and which tells the typesetter its column ([ProseKind.reportsColumn]). */
@Composable
private fun BubbleLane(run: AgentRun, modifier: Modifier, content: @Composable () -> Unit) {
    val typesetter = Typesetter.of(LocalContext.current)
    val density = LocalDensity.current
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val face = LocalAgentFace.current
    Layout(
        contents = listOf(content, { if (face != null && run.closes) Box(Modifier.testTag(AgentBubbleTags.FACE)) { face(PeerSpec.face) } }),
        modifier = modifier.fillMaxWidth().padding(top = if (run.starts) PeerSpec.runGap else PeerSpec.lineGap),
    ) { (bubbles, faces), constraints ->
        val column = constraints.maxWidth
        if (constraints.hasBoundedWidth) typesetter.reportColumn(column, density, rtl)
        val side = AgentBubbleSpec.side(column, density, face != null)
        val bubble = bubbles.single().measure(constraints.copy(minWidth = 0, minHeight = 0, maxWidth = (column - side - PeerSpec.far.roundToPx()).coerceAtLeast(0)))
        val shown = if (AgentBubbleSpec.faces(column, density, face != null)) faces.firstOrNull()?.measure(constraints.copy(minWidth = 0, minHeight = 0)) else null
        layout(column, bubble.height) {
            bubble.placeRelative(side, 0)
            shown?.placeRelative(PeerSpec.lane.roundToPx(), bubble.height - shown.height)
        }
    }
}

/** The agent's words' bubble: another person's ([PeerSpec]), with its foot. */
@Composable
private fun WordsGround(run: AgentRun, lift: LiftSource? = null, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val colors = HappyTheme.colors
    val shape = PeerSpec.shape(own = false, startsRun = run.starts, endsRun = run.ends)
    val ground = peerBubblePalette(colors).background
    Box(
        modifier
            .liftSource(lift)
            .peerWidth(with(LocalDensity.current) { PeerSpec.widthMax.roundToPx() })
            .peerDepth(shape, colors.dark)
            .clip(shape)
            .background(ground)
            .peerPadding(),
    ) {
        CompositionLocalProvider(LocalLinkGround provides ground) { BubbleEnd(run, content) }
    }
}

/**
 * What a bubble says over its foot: how the turn ended at the start and the
 * time at the end of one line [AgentBubbleSpec.footGap] under it, the bubble
 * wide enough for both, the time whole where there isn't room.
 */
@Composable
private fun BubbleEnd(run: AgentRun, content: @Composable () -> Unit) {
    if (run.time == null && run.ended == null) return content()
    Layout(
        contents = listOf(
            content,
            { if (run.ended != null) DisableSelection { TurnEndLabel(run.ended) } },
            {
                if (run.time != null) DisableSelection {
                    Text(rememberMessageTime(run.time), style = DeliverySpec.time, color = HappyTheme.colors.textSecondary, maxLines = 1, modifier = Modifier.testTag(DeliveryTags.TIME))
                }
            },
        ),
    ) { (body, ends, times), constraints ->
        val open = constraints.copy(minWidth = 0, minHeight = 0)
        val said = body.map { it.measure(open) }
        val time = times.firstOrNull()?.measure(open)
        val gap = if (time != null) PeerSpec.timeGap.roundToPx() else 0
        val end = ends.firstOrNull()?.measure(open.copy(maxWidth = (open.maxWidth - (time?.width ?: 0) - gap).coerceAtLeast(0)))
        val line = maxOf(time?.height ?: 0, end?.height ?: 0)
        val width = maxOf(said.maxOfOrNull { it.width } ?: 0, (time?.width ?: 0) + if (end != null) end.width + gap else 0)
        val top = said.sumOf { it.height } + AgentBubbleSpec.footGap.roundToPx()
        layout(width, top + line) {
            var y = 0
            for (placeable in said) {
                placeable.placeRelative(0, y)
                y += placeable.height
            }
            end?.placeRelative(0, top + (line - end.height) / 2)
            time?.placeRelative(width - time.width, top + (line - time.height) / 2)
        }
    }
}

/** Takes a paragraph's own margins off the words' ends: a bubble has its padding there. */
private fun Modifier.trimmed(blocks: List<MarkdownBlock>): Modifier {
    val over = if (blocks.firstOrNull() is MarkdownBlock.Text) MarkdownSpec.textMarginTop else 0.dp
    val under = if (blocks.lastOrNull() is MarkdownBlock.Text) MarkdownSpec.textMarginBottom else 0.dp
    return layout { measurable, constraints ->
        val placeable = measurable.measure(constraints)
        val top = over.roundToPx()
        layout(placeable.width, (placeable.height - top - under.roundToPx()).coerceAtLeast(0)) { placeable.place(0, -top) }
    }
}

/** The agent's words in their bubble, drawn as [AnswerProse] draws them; held, the bubble lifts whole. */
@Composable
internal fun WordsBubble(source: ProseSource, run: AgentRun, callbacks: MessageCallbacks, modifier: Modifier, reveal: TextReveal?) {
    val lift = rememberLiftSource(source.key)
    BubbleLane(run, modifier) {
        WordsGround(run, lift, Modifier.testTag(AgentBubbleTags.WORDS)) {
            // The words' own height follows the reveal: the bubble and its foot go with them.
            Box(Modifier.revealHeight(reveal).trimmed(source.blocks).testTag(MessageTags.AGENT)) {
                AnswerWords(source, callbacks, reveal, fill = false) { at ->
                    lift?.lift(source.text, select = at.lifted()) {
                        WordsGround(run) { Box(Modifier.trimmed(source.blocks)) { MarkdownView(source.blocks, onOptionPress = callbacks.onOptionPress) } }
                    } != null
                }
            }
        }
    }
}

/** A card or picture that is the reply itself, in the words' bubble; [content] keeps its own side margins, taken back here. */
@Composable
internal fun CardBubble(run: AgentRun, modifier: Modifier, content: @Composable () -> Unit) {
    BubbleLane(run, modifier) {
        WordsGround(run, modifier = Modifier.testTag(AgentBubbleTags.WORDS)) { Box(Modifier.unmargined(ConversationRowSpec.marginHorizontal)) { content() } }
    }
}

/** The agent's work, [content] being the row as it is on the page, in its quieter bubble. */
@Composable
internal fun WorkBubble(run: AgentRun, modifier: Modifier, hugs: Boolean = true, content: @Composable () -> Unit) {
    val colors = HappyTheme.colors
    val shape = PeerSpec.shape(own = false, startsRun = run.starts, endsRun = run.ends)
    BubbleLane(run, modifier) {
        Box(
            Modifier
                .testTag(AgentBubbleTags.WORK)
                .peerWidth(with(LocalDensity.current) { PeerSpec.widthMax.roundToPx() })
                .clip(shape)
                .background(AgentBubbleSpec.workFill(colors))
                .border(AgentBubbleSpec.edge, AgentBubbleSpec.workEdge(colors), shape)
                // The row's own 16 at the sides, less what is over the bubble's 11: its words start where a bubble's do.
                .unmargined(ConversationRowSpec.marginHorizontal - PeerSpec.paddingHorizontal),
        ) {
            CompositionLocalProvider(LocalWorkBubble provides WorkGround(hugs), LocalLinkGround provides AgentBubbleSpec.workFill(colors), content = content)
        }
    }
}

/** Lays what it holds out [margin] wider at each side, so that much of its own side margins falls outside. */
private fun Modifier.unmargined(margin: Dp): Modifier = layout { measurable, constraints ->
    val side = margin.roundToPx()
    val placeable = measurable.measure(constraints.offset(horizontal = 2 * side))
    layout((placeable.width - 2 * side).coerceAtLeast(0), placeable.height) { placeable.place(-side, 0) }
}
