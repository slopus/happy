package com.slopus.happy.ui.conversation

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.DisableSelection
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.Measurable
import androidx.compose.ui.layout.Placeable
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.offset
import com.slopus.happy.chat.markdown.MarkdownBlock
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.messageId
import com.slopus.happy.conversation.saidIn
import com.slopus.happy.ui.chat.DeliverySpec
import com.slopus.happy.ui.chat.DeliveryTags
import com.slopus.happy.ui.chat.LiftSource
import com.slopus.happy.ui.chat.LocalLinkGround
import com.slopus.happy.ui.chat.MarkdownBlockView
import com.slopus.happy.ui.chat.MarkdownSpec
import com.slopus.happy.ui.chat.MarkdownView
import com.slopus.happy.ui.chat.MessageCallbacks
import com.slopus.happy.ui.chat.MessageTags
import com.slopus.happy.ui.chat.PeerSpec
import com.slopus.happy.ui.chat.TableCard
import com.slopus.happy.ui.chat.TextReveal
import com.slopus.happy.ui.chat.liftSource
import com.slopus.happy.ui.chat.peerBubblePalette
import com.slopus.happy.ui.chat.peerDepth
import com.slopus.happy.ui.chat.peerPadding
import com.slopus.happy.ui.chat.peerWidth
import com.slopus.happy.ui.chat.rememberLiftSource
import com.slopus.happy.ui.chat.rememberMessageTime
import com.slopus.happy.ui.chat.revealHeight
import com.slopus.happy.ui.chat.revealRoot
import com.slopus.happy.ui.chat.shown
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.WindowLayout
import com.slopus.happy.ui.layout.contentColumn
import com.slopus.happy.ui.theme.HappyColors
import com.slopus.happy.ui.theme.HappyTheme

object AgentBubbleTags {
    /** The agent's words, or a card that is its reply. */
    const val WORDS = "conversation.bubble.words"
    /** Its work: a tool call, a run of them, a fold control. */
    const val WORK = "conversation.bubble.work"
    /** A finished activity's card or an artifact's, in no bubble. */
    const val CARD = "conversation.card"
    /** An agent's pictures, recordings and files, in no bubble. */
    const val ATTACHMENTS = "conversation.attachments"
    /** The Chief of Staff's face beside the last of its bubbles. */
    const val FACE = "conversation.bubble.face"
}

/**
 * The agent's side of a chat with Always use bubbles (iOS
 * `AgentBubblePlan`, `QuietBubbleLayout`). Its words stand in another
 * person's bubble ([PeerSpec]: a DM's, white or #2C2C2E, raised off the
 * wallpaper), its work in quieter ones: flat, sunk into the wallpaper,
 * outlined, its ink greyer. Both start where a DM's other person's do and
 * are never past 480: its words end at least [PeerSpec.opposite] short of
 * the far side, its work and cards may reach the composer's edge there; as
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

    /** On the reactions' last line, its middle this far over their foot. */
    val footMiddle = 5.dp

    /** Between a table's card and what is over or under it (iOS `AgentReplyLayout.tableGap`). */
    val tableGap = 8.dp

    /** The narrowest column the Chief of Staff's face shows in ([LocalAgentFace]; iOS `AgentReplyLayout.faceWidth`): under it, its lane is the words'. */
    val faceWidth = 380.dp

    fun faces(column: Int, density: Density, faced: Boolean): Boolean = faced && with(density) { column >= faceWidth.roundToPx() }

    /** Where the agent's bubbles start: after the face's lane where it shows. */
    fun side(column: Int, density: Density, faced: Boolean): Int = with(density) { (if (faces(column, density, faced)) PeerSpec.side else PeerSpec.sideDirect).roundToPx() }

    /** How wide a bubble's inside may be in a row [column] pixels wide: its words', or its [work]'s. */
    fun inner(column: Int, density: Density, faced: Boolean = false, work: Boolean = false): Int = with(density) {
        (minOf(column - side(column, density, faced) - (if (work) PeerSpec.far else PeerSpec.opposite).roundToPx(), PeerSpec.widthMax.roundToPx()) - 2 * PeerSpec.paddingHorizontal.roundToPx()).coerceAtLeast(1)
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
    /** A sticker it sent: neither [work] nor words, on the wallpaper with no bubble. */
    val sticker: Boolean = false,
    /** A finished activity's card or an artifact's: a card of its own on the wallpaper, with no bubble ([AgentCardLane]). */
    val card: Boolean = false,
    /** Pictures, recordings and files: on the wallpaper with no bubble ([AttachmentLane]), their call's line in its own. */
    val attachments: Boolean = false,
    /** Its message's reactions, on the last of its words' bubbles. */
    val reactions: ConversationRow.ReactionBar? = null,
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
         * when each of the agent's messages was written. [stickers]: they are
         * shown, so one the agent sent has no bubble, and parts the runs
         * around it. A finished activity's card and an artifact's have none
         * either, nor have pictures, recordings and files, and part them the same way. A message's reactions move into the last of its
         * words' bubbles; one with none keeps its row.
         */
        fun of(rows: List<ConversationRow>, times: Map<String, Long>, stickers: Boolean = false): AgentBubbles {
            fun ConversationRow.isSticker() = stickers && this is ConversationRow.Media && items.any { it.item.sticker != null }
            fun ConversationRow.side(): Side? = if (isSticker()) Side.Sticker else if (standsAlone()) Side.Card else if (isAttachments()) Side.Attachments else when (isWork()) { true -> Side.Work; false -> Side.Words; null -> null }
            fun ConversationRow.says() = !isSticker() && !standsAlone() && !isAttachments() && isAnswer()
            val ended = HashMap<String, ConversationRow.TurnEnd>()
            val moved = HashSet<String>()
            rows.forEachIndexed { index, row ->
                if (row !is ConversationRow.TurnEnd) return@forEachIndexed
                var at = index + 1
                while (rows.getOrNull(at).let { it is ConversationRow.ReactionBar || (it is ConversationRow.Trace && it.turn == row.turn) }) at++
                val answer = rows.getOrNull(at) ?: return@forEachIndexed
                if (answer.says()) {
                    ended[answer.key] = row
                    moved += row.key
                }
            }
            val reacted = HashMap<String, ConversationRow.ReactionBar>()
            rows.forEachIndexed { index, bar ->
                if (bar !is ConversationRow.ReactionBar) return@forEachIndexed
                for (at in index + 1..rows.lastIndex) {
                    val row = rows[at]
                    val id = row.messageId ?: (row as? ConversationRow.Artifact)?.key?.substringBefore(':') ?: continue
                    if (id != bar.messageId) break
                    if (row.side() != Side.Words) continue
                    reacted[row.key] = bar
                    moved += bar.key
                    break
                }
            }
            val shown = if (moved.isEmpty()) rows else rows.filter { it.key !in moved }
            // Reactions under a message with no bubble don't part its run.
            fun near(index: Int, step: Int): ConversationRow? {
                var at = index + step
                while (shown.getOrNull(at) is ConversationRow.ReactionBar) at += step
                return shown.getOrNull(at)
            }
            val runs = HashMap<String, AgentRun>()
            shown.forEachIndexed { index, row ->
                val side = row.side() ?: return@forEachIndexed
                val newer = near(index, -1)
                // Pictures among its words part them into bubbles: the last says when.
                val more = row is ConversationRow.Text && generateSequence(index - 1) { it - 1 }.map(shown::getOrNull)
                    .takeWhile { it?.saidIn == row.block }.any { it is ConversationRow.Text }
                val time = if (row.says() && newer?.says() != true && !more) times[row.key.substringBefore(':')] else null
                runs[row.key] = AgentRun(side == Side.Work, near(index, 1)?.side() != side, newer?.side() != side, time, ended[row.key], closes = newer?.side() == null, sticker = side == Side.Sticker, card = side == Side.Card, attachments = side == Side.Attachments, reactions = reacted[row.key])
            }
            return AgentBubbles(shown, runs)
        }

        private enum class Side { Words, Work, Sticker, Card, Attachments }

        /** A card already, so with no bubble around it: a finished activity's, or an artifact's. */
        private fun ConversationRow.standsAlone() = this is ConversationRow.Artifact || (this is ConversationRow.GenUi && activity)

        private fun ConversationRow.isAttachments() = this is ConversationRow.Media || this is ConversationRow.Picture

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

/** A row whose bubble starts at the left, apart from the run over it, and ends no nearer than [far] to the other side, and which tells the typesetter its column ([ProseKind.reportsColumn]). */
@Composable
private fun BubbleLane(run: AgentRun, modifier: Modifier, far: Dp = PeerSpec.far, content: @Composable () -> Unit) {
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
        val bubble = bubbles.single().measure(constraints.copy(minWidth = 0, minHeight = 0, maxWidth = (column - side - far.roundToPx()).coerceAtLeast(0)))
        val shown = if (AgentBubbleSpec.faces(column, density, face != null)) faces.firstOrNull()?.measure(constraints.copy(minWidth = 0, minHeight = 0)) else null
        layout(column, bubble.height) {
            bubble.placeRelative(side, 0)
            shown?.placeRelative(PeerSpec.lane.roundToPx(), bubble.height - shown.height)
        }
    }
}

/** The agent's words' bubble: shaped as another person's ([PeerSpec]), in the agent's colour, with its foot. */
@Composable
private fun WordsGround(run: AgentRun, reactions: (@Composable () -> Unit)?, lift: LiftSource? = null, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val colors = HappyTheme.colors
    val shape = PeerSpec.shape(own = false, startsRun = run.starts, endsRun = run.ends)
    val ground = peerBubblePalette(colors, agent = true).background
    Box(
        modifier
            .liftSource(lift)
            .peerWidth(with(LocalDensity.current) { PeerSpec.widthMax.roundToPx() })
            .peerDepth(shape, colors.dark)
            .clip(shape)
            .background(ground)
            .peerPadding(),
    ) {
        CompositionLocalProvider(LocalLinkGround provides ground) { BubbleEnd(run, reactions, content) }
    }
}

/**
 * What a bubble says over its foot ([BubbleEndFoot]), the bubble wide enough for both.
 */
@Composable
private fun BubbleEnd(run: AgentRun, reactions: (@Composable () -> Unit)?, content: @Composable () -> Unit) {
    if (run.time == null && run.ended == null && reactions == null) return content()
    Layout(contents = listOf<@Composable () -> Unit>(content) + footContents(run, reactions)) { (body, ends, times, reacted), constraints ->
        val open = constraints.copy(minWidth = 0, minHeight = 0)
        val said = body.map { it.measure(open) }
        val foot = measureFoot(ends, times, reacted, open)
        val width = maxOf(said.maxOfOrNull { it.width } ?: 0, foot.width)
        val top = said.sumOf { it.height } + foot.over
        layout(width, top + foot.height) {
            var y = 0
            for (placeable in said) {
                placeable.placeRelative(0, y)
                y += placeable.height
            }
            with(foot) { place(0, top, width) }
        }
    }
}

/** [measureFoot]'s three: how the turn ended, the time, the reactions. */
private fun footContents(run: AgentRun, reactions: (@Composable () -> Unit)?): List<@Composable () -> Unit> = listOf(
    { if (run.ended != null) DisableSelection { TurnEndLabel(run.ended) } },
    { if (run.time != null) DisableSelection { FootTime(run.time) } },
    { if (reactions != null) DisableSelection { reactions() } },
)

/**
 * A words' bubble's foot: how the turn ended and the time in one line,
 * [AgentBubbleSpec.footGap] under the words, the one at the start and the
 * other at the end, the time whole where there isn't room for both. With
 * the message's reactions, those [BubbleReactionSpec.over] under the words,
 * and the line after the last of them, both at the end, or under them where
 * it doesn't fit.
 */
private class BubbleEndFoot(
    private val end: Placeable?, private val time: Placeable?, private val chips: Placeable?,
    private val gap: Int, private val shares: Boolean,
    /** Between the words and it. */
    val over: Int,
    val width: Int, val height: Int,
    /** The line's middle, from the foot's top. */
    private val middle: Int,
) {
    fun Placeable.PlacementScope.place(x: Int, y: Int, width: Int) {
        chips?.placeRelative(x, y)
        val timeX = width - (time?.width ?: 0)
        end?.placeRelative(x + if (shares) timeX - gap - end.width else 0, y + middle - end.height / 2)
        time?.placeRelative(x + timeX, y + middle - time.height / 2)
    }
}

private fun Density.measureFoot(ends: List<Measurable>, times: List<Measurable>, reacted: List<Measurable>, open: Constraints): BubbleEndFoot {
    val time = times.firstOrNull()?.measure(open)
    val gap = if (time != null) PeerSpec.timeGap.roundToPx() else 0
    val end = ends.firstOrNull()?.measure(open.copy(maxWidth = (open.maxWidth - (time?.width ?: 0) - gap).coerceAtLeast(0)))
    val line = maxOf(time?.height ?: 0, end?.height ?: 0)
    val wide = (time?.width ?: 0) + if (end != null) end.width + gap else 0
    val chips = reacted.firstOrNull()?.measure(open)
        ?: return BubbleEndFoot(end, time, null, gap, false, AgentBubbleSpec.footGap.roundToPx(), wide, line, line / 2)
    val over = BubbleReactionSpec.over.roundToPx()
    val after = chips[LastReactionEnd] + PeerSpec.timeGap.roundToPx() + wide
    if (line == 0 || after <= open.maxWidth) {
        // The time's baseline as far over the bubble's foot as a person's is.
        return BubbleEndFoot(end, time, chips, gap, true, over, if (line == 0) chips.width else maxOf(chips.width, after), chips.height + BubbleReactionSpec.under.roundToPx(), chips.height - AgentBubbleSpec.footMiddle.roundToPx())
    }
    val top = chips.height + AgentBubbleSpec.footGap.roundToPx()
    return BubbleEndFoot(end, time, chips, gap, false, over, maxOf(chips.width, wide), top + line, top + line / 2)
}

@Composable
private fun FootTime(time: Long) {
    Text(rememberMessageTime(time), style = DeliverySpec.time, color = HappyTheme.colors.textSecondary, maxLines = 1, modifier = Modifier.testTag(DeliveryTags.TIME))
}

/** Takes a paragraph's own margins off the words' ends: a bubble has its padding there. */
private fun Modifier.trimmed(blocks: List<MarkdownBlock>): Modifier = trimmed(blocks.firstOrNull(), blocks.lastOrNull())

private fun Modifier.trimmed(first: MarkdownBlock?, last: MarkdownBlock?): Modifier {
    val over = if (first is MarkdownBlock.Text) MarkdownSpec.textMarginTop else 0.dp
    val under = if (last is MarkdownBlock.Text) MarkdownSpec.textMarginBottom else 0.dp
    return layout { measurable, constraints ->
        val placeable = measurable.measure(constraints)
        val top = over.roundToPx()
        layout(placeable.width, (placeable.height - top - under.roundToPx()).coerceAtLeast(0)) { placeable.place(0, -top) }
    }
}

/**
 * The agent's words in their bubble, drawn as [AnswerProse] draws them, each
 * table among them a card of its own that parts the bubble ([WordsStack]);
 * held, the message lifts whole. [column] holds the row to the content
 * column, which a table's strip crosses.
 */
@Composable
internal fun WordsBubble(source: ProseSource, run: AgentRun, callbacks: MessageCallbacks, column: Modifier, reveal: TextReveal?, reactions: (@Composable () -> Unit)? = null) {
    val lift = rememberLiftSource(source.key)
    val selectable = @Composable { WordsGround(run, reactions) { Box(Modifier.trimmed(source.blocks)) { MarkdownView(source.blocks, onOptionPress = callbacks.onOptionPress) } } }
    val tabled = source.blocks.any { it is MarkdownBlock.Table }
    val face = LocalAgentFace.current != null
    AnswerWords(
        source, callbacks, reveal,
        onLift = { at ->
            lift?.lift(source.text, select = at.lifted()) { if (tabled) LiftedLane(face, selectable) else selectable() } != null
        },
        selected = { words -> BubbleLane(run, column, PeerSpec.opposite) { WordsGround(run, reactions) { Box(Modifier.trimmed(source.blocks)) { words() } } } },
    ) { prose, revealed, onLongPress ->
        if (prose.source.blocks.any { it is MarkdownBlock.Table }) {
            WordsStack(prose, run, callbacks, reveal, revealed, lift, reactions, onLongPress)
        } else {
            BubbleLane(run, column, PeerSpec.opposite) {
                WordsGround(run, reactions, lift, Modifier.testTag(AgentBubbleTags.WORDS)) {
                    // The words' own height follows the reveal: the bubble and its foot go with them.
                    Box(Modifier.revealHeight(reveal).trimmed(prose.source.blocks).testTag(MessageTags.AGENT)) {
                        ProseColumn(prose, fill = false, reveal = revealed, onLongPress = onLongPress) { block -> MarkdownBlockView(block, callbacks.onOptionPress) }
                    }
                }
            }
        }
    }
}

/** A lifted message's words where its bubbles stood: the lift is as wide as the row. */
@Composable
private fun LiftedLane(face: Boolean, content: @Composable () -> Unit) {
    val window = LocalWindowLayout.current
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    Layout(content) { measurables, constraints ->
        val (start, column) = window.lane(constraints.maxWidth, this, rtl, face)
        val placeable = measurables.single().measure(constraints.copy(minWidth = 0, minHeight = 0, maxWidth = AgentBubbleSpec.inner(column, this, face) + 2 * PeerSpec.paddingHorizontal.roundToPx()))
        layout(constraints.maxWidth, placeable.height) { placeable.placeRelative(start, 0) }
    }
}

/** A stretch of an answer: a table alone, or the segments of [Prose] between two; empty, only the foot. */
private class WordsPart(val table: MarkdownBlock.Table?, val segments: IntRange) {
    companion object {
        fun of(prose: Prose, foot: Boolean): List<WordsPart> {
            val parts = ArrayList<WordsPart>()
            var from = 0
            prose.segments.forEachIndexed { index, segment ->
                val table = (segment as? ComposedSegment)?.block as? MarkdownBlock.Table ?: return@forEachIndexed
                if (index > from) parts += WordsPart(null, from until index)
                parts += WordsPart(table, index..index)
                from = index + 1
            }
            if (from < prose.segments.size || foot) parts += WordsPart(null, from until prose.segments.size)
            return parts
        }
    }
}

private fun ProseSegment.first(): MarkdownBlock? = when (this) {
    is DrawnSegment -> parts.firstOrNull()?.block
    is ComposedSegment -> block
}

private fun ProseSegment.last(): MarkdownBlock? = when (this) {
    is DrawnSegment -> parts.lastOrNull()?.block
    is ComposedSegment -> block
}

/** What shows of a part the caret is in: its top [height] pixels, as wide as it is. */
private class CutShape(private val height: Int) : Shape {
    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density): Outline = Outline.Rectangle(Rect(0f, 0f, size.width, height.toFloat()))
}

/** Where the agent's bubbles start in a pane [width] pixels wide, from its start edge, and how wide the content column in it is. */
private fun WindowLayout.lane(width: Int, density: Density, rtl: Boolean, face: Boolean): Pair<Int, Int> {
    val (left, column) = contentColumn(width, density)
    return (if (rtl) width - left - column else left) + AgentBubbleSpec.side(column, density, face) to column
}

/**
 * An answer its tables part (iOS `AgentReplyLayout(tables:)`): bubbles as
 * wide as their own words, and between them, [AgentBubbleSpec.tableGap]
 * apart, each table a card that scrolls across the whole pane; the foot in
 * the last bubble, alone there under a table that ends the answer. The row
 * takes the pane's width and finds the column in it.
 */
@Composable
private fun WordsStack(prose: Prose, run: AgentRun, callbacks: MessageCallbacks, reveal: TextReveal?, revealed: ProseReveal?, lift: LiftSource?, reactions: (@Composable () -> Unit)?, onLongPress: ((SelectionStart) -> Unit)?) {
    val window = LocalWindowLayout.current
    val face = LocalAgentFace.current
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    Layout(
        contents = listOf(
            { if (face != null && run.closes) Box(Modifier.testTag(AgentBubbleTags.FACE)) { face(PeerSpec.face) } },
            { Box(Modifier.liftSource(lift)) { WordsParts(prose, run, callbacks, reveal, revealed, reactions, onLongPress) } },
        ),
        modifier = Modifier.fillMaxWidth().padding(top = if (run.starts) PeerSpec.runGap else PeerSpec.lineGap),
    ) { (faces, stacks), constraints ->
        val (start, column) = window.lane(constraints.maxWidth, this, rtl, face != null)
        val stack = stacks.single().measure(constraints.copy(minHeight = 0))
        val shown = if (AgentBubbleSpec.faces(column, this, face != null)) faces.firstOrNull()?.measure(constraints.copy(minWidth = 0, minHeight = 0)) else null
        layout(constraints.maxWidth, stack.height) {
            // Under the stack: a table beside it slides over it.
            shown?.placeRelative(start - AgentBubbleSpec.side(column, this@Layout, true) + PeerSpec.lane.roundToPx(), stack.height - shown.height)
            stack.place(0, 0)
        }
    }
}

/**
 * [WordsStack]'s bubbles and cards, top to bottom. While the words are
 * revealed what the caret hasn't reached is placed but cut away, with no
 * bubble under it, and the bubble it is in is as tall as it has come.
 */
@Composable
private fun WordsParts(prose: Prose, run: AgentRun, callbacks: MessageCallbacks, reveal: TextReveal?, revealed: ProseReveal?, reactions: (@Composable () -> Unit)?, onLongPress: ((SelectionStart) -> Unit)?) {
    val typesetter = Typesetter.of(LocalContext.current)
    val window = LocalWindowLayout.current
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val face = LocalAgentFace.current != null
    val colors = HappyTheme.colors
    val ground = peerBubblePalette(colors, agent = true).background
    val hasFoot = run.time != null || run.ended != null || reactions != null
    val parts = remember(prose, hasFoot) { WordsPart.of(prose, hasFoot) }
    Layout(
        contents = listOf<@Composable () -> Unit>(
            {
                parts.forEachIndexed { index, part ->
                    if (part.table != null) return@forEachIndexed
                    // Next to a table it is as round as at its run's end.
                    val shape = PeerSpec.shape(own = false, startsRun = index > 0 || run.starts, endsRun = index < parts.lastIndex || run.ends)
                    Box(Modifier.testTag(AgentBubbleTags.WORDS).peerDepth(shape, colors.dark).clip(shape).background(ground))
                }
            },
            {
                parts.forEachIndexed { index, part ->
                    key(index) {
                        val root = if (index == 0) Modifier.revealRoot(reveal) else Modifier
                        when {
                            part.table != null -> TableCard(part.table, root) { pane -> window.lane(pane, this, rtl, face).first to PeerSpec.far.roundToPx() }
                            part.segments.isEmpty() -> Box(root)
                            else -> CompositionLocalProvider(LocalLinkGround provides ground) {
                                Box(root.trimmed(prose.segments[part.segments.first].first(), prose.segments[part.segments.last].last()).testTag(MessageTags.AGENT)) {
                                    ProseColumn(prose, fill = false, reveal = revealed, onLongPress = onLongPress, segments = part.segments) { block -> MarkdownBlockView(block, callbacks.onOptionPress) }
                                }
                            }
                        }
                    }
                }
            },
        ) + footContents(run, reactions),
        modifier = Modifier.fillMaxWidth(),
    ) { (grounds, words, ends, times, reacted), constraints ->
        val pane = constraints.maxWidth
        val (start, column) = window.lane(pane, this, rtl, face)
        typesetter.reportColumn(column, this, rtl)
        val open = constraints.copy(minWidth = 0, minHeight = 0)
        val room = open.copy(maxWidth = AgentBubbleSpec.inner(column, this, face))
        val said = words.mapIndexed { index, it -> it.measure(if (parts[index].table != null) open.copy(minWidth = pane) else room) }
        val foot = measureFoot(ends, times, reacted, room)
        val side = PeerSpec.paddingHorizontal.roundToPx()
        val block = PeerSpec.paddingBlock.roundToPx()
        val over = (block + 1) / 2
        val between = AgentBubbleSpec.tableGap.roundToPx()

        // Each part's words from the first's, everything shown.
        val tops = IntArray(parts.size)
        var y = 0
        parts.forEachIndexed { index, part ->
            if (index > 0) y += between
            tops[index] = if (part.table != null) y else y + over
            y += said[index].height + if (part.table != null) 0 else block
        }
        val first = tops.firstOrNull() ?: 0
        val natural = if (parts.isEmpty()) 0 else tops.last() + said.last().height - first
        val shown = reveal?.shown(natural) ?: natural
        fun height(index: Int) = (shown - (tops[index] - first)).coerceIn(0, said[index].height)
        val last = parts.indices.lastOrNull { it == 0 || shown > tops[it] - first || shown >= natural } ?: -1
        val foots = hasFoot && last == parts.lastIndex && last >= 0
        // Alone under a table, reactions are as far from the bubble's top as from its foot.
        val footGap = if (foots && (reactions != null || !parts[last].segments.isEmpty())) foot.over else 0

        val bubbles = ArrayList<Triple<Placeable, Int, Int>>()
        var next = 0
        parts.forEachIndexed { index, part ->
            if (part.table != null) return@forEachIndexed
            val measurable = grounds[next++]
            if (index > last) return@forEachIndexed
            val footed = foots && index == last
            val inside = maxOf(said[index].width, if (footed) foot.width else 0)
            val height = block + height(index) + if (footed) footGap + foot.height else 0
            bubbles += Triple(measurable.measure(Constraints.fixed(inside + 2 * side, height)), tops[index] - over, inside)
        }
        val total = if (last < 0) 0 else if (parts[last].table != null) tops[last] + height(last) else bubbles.last().let { (bubble, top) -> top + bubble.height }
        layout(pane, total) {
            for ((bubble, top) in bubbles) bubble.placeRelative(start, top)
            // Every part is placed: the caret finds those it hasn't reached by where they are.
            for (index in parts.indices) {
                val x = if (parts[index].table != null) 0 else start + side
                val height = height(index)
                if (height == said[index].height) said[index].placeRelative(x, tops[index])
                else said[index].placeRelativeWithLayer(x, tops[index]) {
                    clip = true
                    shape = CutShape(height)
                }
            }
            if (foots) {
                with(foot) { place(start + side, tops[last] + said[last].height + footGap, bubbles.last().third) }
            }
        }
    }
}

/** A card or picture that is the reply itself, in the words' bubble; [content] keeps its own side margins, taken back here. */
@Composable
internal fun CardBubble(run: AgentRun, modifier: Modifier, reactions: (@Composable () -> Unit)? = null, content: @Composable () -> Unit) {
    BubbleLane(run, modifier, PeerSpec.opposite) {
        WordsGround(run, reactions, modifier = Modifier.testTag(AgentBubbleTags.WORDS)) { Box(Modifier.unmargined(ConversationRowSpec.marginHorizontal)) { content() } }
    }
}

/**
 * A finished activity's card or an artifact's (iOS `AgentCardLayout`): a card of its own where the agent's bubbles start, as far as the
 * composer's other edge and raised as they are. [content] keeps its own margins, taken back here.
 */
@Composable
internal fun AgentCardLane(run: AgentRun, modifier: Modifier, content: @Composable () -> Unit) {
    val colors = HappyTheme.colors
    val ground = peerBubblePalette(colors, agent = true).background
    val shape = RoundedCornerShape(PeerSpec.radius)
    BubbleLane(run, modifier) {
        Box(
            Modifier
                .testTag(AgentBubbleTags.CARD)
                .peerWidth(with(LocalDensity.current) { PeerSpec.widthMax.roundToPx() })
                .peerDepth(shape, colors.dark)
                .clip(shape)
                .background(ground)
                .unmargined(ConversationRowSpec.marginHorizontal, ConversationRowSpec.marginVertical),
        ) {
            CompositionLocalProvider(LocalLinkGround provides ground, content = content)
        }
    }
}

/**
 * Pictures, recordings and files the agent showed or sent (iOS `AgentCardLayout.attachments`): on the wallpaper itself
 * where its bubbles start, as wide as its cards. [content] keeps its own margins, taken back here.
 */
@Composable
internal fun AttachmentLane(run: AgentRun, modifier: Modifier, content: @Composable () -> Unit) {
    val ground = peerBubblePalette(HappyTheme.colors, agent = true).background
    BubbleLane(run, modifier) {
        Box(
            Modifier
                .testTag(AgentBubbleTags.ATTACHMENTS)
                .peerWidth(with(LocalDensity.current) { PeerSpec.widthMax.roundToPx() })
                .unmargined(ConversationRowSpec.marginHorizontal, ConversationRowSpec.marginVertical),
        ) {
            CompositionLocalProvider(LocalAttachmentGround provides ground, content = content)
        }
    }
}

/** A file's card's ground where it stands on the wallpaper ([AttachmentLane]): the bubbles'; null, the page's. */
internal val LocalAttachmentGround = staticCompositionLocalOf<Color?> { null }

/** Stickers the agent sent, one under another where its bubbles start, on the wallpaper itself. */
@Composable
internal fun StickerLane(run: AgentRun, modifier: Modifier, content: @Composable () -> Unit) {
    BubbleLane(run, modifier) { Column(verticalArrangement = Arrangement.spacedBy(PeerSpec.lineGap)) { content() } }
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

/** Lays what it holds out [margin] wider at each side, and [vertical] taller over and under, so that much of its own margins falls outside. */
private fun Modifier.unmargined(margin: Dp, vertical: Dp = 0.dp): Modifier = layout { measurable, constraints ->
    val side = margin.roundToPx()
    val block = vertical.roundToPx()
    val placeable = measurable.measure(constraints.offset(horizontal = 2 * side, vertical = 2 * block))
    layout((placeable.width - 2 * side).coerceAtLeast(0), (placeable.height - 2 * block).coerceAtLeast(0)) { placeable.place(-side, -block) }
}
