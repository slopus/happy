package com.slopus.happy.ui.chat

import androidx.compose.foundation.clickable

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.drawOutline
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.withStyle
import com.slopus.happy.R
import com.slopus.happy.ui.theme.HappyTheme
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.offset
import androidx.compose.ui.unit.constrainWidth
import androidx.compose.ui.unit.constrainHeight
import androidx.compose.ui.unit.dp
import com.slopus.happy.ui.theme.happyTextStyle

object PeerTags {
    /** The room at a row's start that the run's face stands in. */
    const val FACE_SLOT = "message.peer.faceSlot"
    /** A picture-only message's bubble: its pictures themselves. */
    const val MEDIA = "message.peer.media"
    const val MEDIA_NAME = "message.peer.media.name"
    /** The time over a picture-only message. */
    const val PILL = "message.peer.media.time"
}

/**
 * A message between people (a channel, a DM), as the desktop and iOS draw
 * it too (Telegram's groups, without the tails):
 *
 *     12 │ face 28 │ 8 │ bubble …                    … bubble │ 12
 *
 * - **Sides.** Where names and faces show (a channel, a group DM) another
 *   person's bubble starts 48 in, after the face's lane; in a DM with one
 *   person, 20 in. The reader's own ends 12 in, everywhere: every own
 *   bubble, picture and file ends on that one line, and no lane is kept
 *   at that side.
 * - **Width.** A bubble is at most 76% of the row, and never past 480,
 *   and as wide as its longest line and its padding: it never fills that
 *   share with its words short of its end.
 * - **Box.** The agent chat's text, 5 above and below and 11 at the sides,
 *   with none of a paragraph's own margins: one line is 35 high.
 * - **Corners.** 16; inside a run the corners facing a neighbour of the
 *   run tighten to 6 on the author's side only (the start side for
 *   another person, the end side for the reader). Alone, 16 all round.
 * - **Depth.** No outline: the bubble's shape again a dp under it, black
 *   at 8% (35% in the dark).
 * - **Runs.** Consecutive messages of one person are a run: 2 between its
 *   bubbles, 8 between runs, 16 around a day's or the unread pill
 *   ([com.slopus.happy.ui.conversation.SeparatorSpec]). Each row has its
 *   gap above it and nothing under, so none is counted twice.
 * - **Name.** Another person's, on the first bubble of their run, inside
 *   it: 13/18 semibold in their own colour ([PersonColors]) on one line,
 *   the words 2 under it. Never above the bubble.
 * - **Face.** Another person's, 28 round, in the lane beside the last
 *   bubble of their run, its foot level with that bubble's.
 * - **Time.** In every bubble, 11, at its bottom end: 11 in and 7 up. The
 *   words are laid out without it and break where they would alone; then
 *   it stands on their last line where that line, 12 and the time fit
 *   the bubble's widest ([BubbleFoot]), else on a line of its own under
 *   them. The reader's own is white at 75% with the
 *   delivery mark after it; an edited message says so before it.
 * - **Ink.** The words stand evenly in the bubble by their ink, not their
 *   boxes (`BubbleInkTest` measures the pixels): the first line's
 *   capitals are 11.8 under the bubble's top and the last baseline 12 over
 *   its foot (desktop's numbers; a line is 24, one line's bubble 35, with
 *   a name 55), the words' ink starts 11 to 12.3 in (the first letter's own
 *   side bearing) and the time's, or the mark's after it, ends 12 short of
 *   the end. A time on the words' line stands on their baseline; on a line
 *   of its own its baseline is 16 under theirs and 12 over the foot. A
 *   name's capitals are as far under the top as the words' would be.
 * - **Pictures alone** are their own bubble ([PeerMediaBubble]).
 *
 * The reader's own bubbles have no name and no face. A DM with one other
 * person has neither for anybody, nor the face's lane.
 */
object PeerSpec {
    val face = 28.dp
    val faceGap = 8.dp
    /** Before the face: with it and [faceGap], the 48 another's bubble starts at. */
    val lane = 12.dp
    /** Where names and faces show: another's bubble starts here. */
    val side = 48.dp
    /** A DM with one person: theirs starts here, on the composer's edge. */
    val sideDirect = 12.dp
    /** The reader's own ends here in every conversation, on the composer's edge; the agent's cards and work may reach it from the other side. */
    val far = 12.dp
    /** The least room a bubble of words leaves across from its own side, anybody's (iOS `messagingOpposite`). */
    val opposite = 36.dp
    val widthMax = 480.dp
    val paddingHorizontal = 11.dp
    /** Over and under the words together, the half over them the one rounded up ([peerPadding]): a 24 line makes a bubble 35. */
    val paddingBlock = 11.dp
    /** The fly-in's, which has one number for both. */
    val paddingVertical = 5.5.dp
    /** A bubble's words: the chat's 16, on desktop's 24 line, so every further line adds 24. */
    val text = happyTextStyle(fontSize = 16, lineHeight = 24)
    val radius = 16.dp
    val radiusInRun = 6.dp
    val depth = 1.dp
    const val DEPTH_LIGHT = 0.08f
    const val DEPTH_DARK = 0.35f
    /** A baseline, the words' last or the time's, over the bubble's padding: with it, 12 over the bubble's foot. */
    val footBaseline = 6.5.dp
    /** A time on a line of its own: its baseline this far under the words' last. */
    val timeLine = 16.dp
    /** After the reader's own mark, which draws past its box into the padding: its ink ends where a time's does. */
    val markInset = 3.dp
    /** A name's line stands this far down its box, its capitals as far under the bubble's top as the words' are. */
    val nameDrop = 2.dp
    /** Between a bubble's last word and the time on its line. */
    val timeGap = 12.dp
    const val OWN_TIME = 0.75f
    val name = happyTextStyle(fontSize = 13, lineHeight = 18, weight = FontWeight.SemiBold)
    /** Between the name's line and the words' first. */
    val nameGap = 2.dp
    val runGap = 8.dp
    val lineGap = 2.dp
    /** Pictures and files under a bubble. */
    val attachmentsGap = 2.dp
    /** A file's row inside a bubble is at most this wide. */
    val cardWidth = 280.dp
    val cardVertical = 8.dp
    /**
     * An artifact's card closing a bubble (desktop's LinkPreviewCard
     * `artifact` layout): at most 340 wide, 8 under the words and padded 8,
     * its 40 square 10 from its title (13/18 semibold, one line) over its
     * summary (12/16, two lines), on the words' colour at 6%, radius 10.
     */
    val closingGap = 8.dp
    val linkCardWidth = 340.dp
    val linkCardPadding = 8.dp
    val linkCardThumb = 40.dp
    val linkCardThumbGap = 10.dp
    val linkCardRadius = 10.dp
    const val LINK_CARD_GROUND = 0.06f
    val linkCardTitle = happyTextStyle(fontSize = 13, lineHeight = 18, weight = FontWeight.SemiBold)
    val linkCardSummary = happyTextStyle(fontSize = 12, lineHeight = 16)
    val mediaNameHorizontal = 11.dp
    val mediaNameVertical = 6.dp
    val pillInset = 6.dp
    val pillVertical = 2.dp
    val pillStart = 1.dp
    val pillEnd = 6.dp
    val pillScrim = Color(0x8C000000)

    /** How wide a bubble may be in a row [column] pixels wide: from its own edge, after the face's lane where [faced], to [opposite] short of the other. */
    fun bubbleWidth(column: Int, density: androidx.compose.ui.unit.Density, faced: Boolean): Int = with(density) {
        minOf(column - (if (faced) side else far).roundToPx() - opposite.roundToPx(), widthMax.roundToPx()).coerceAtLeast(1)
    }

    /** A bubble's corners where it stands in its run, on its author's side ([own]: the end side). */
    fun shape(own: Boolean, startsRun: Boolean, endsRun: Boolean): RoundedCornerShape {
        val top = if (startsRun) radius else radiusInRun
        val bottom = if (endsRun) radius else radiusInRun
        return if (own) RoundedCornerShape(topStart = radius, topEnd = top, bottomEnd = bottom, bottomStart = radius)
        else RoundedCornerShape(topStart = top, topEnd = radius, bottomEnd = radius, bottomStart = bottom)
    }
}

/** A bubble's depth on the wallpaper ([PeerSpec]): its [shape] again, a dp lower. */
internal fun Modifier.peerDepth(shape: androidx.compose.ui.graphics.Shape, dark: Boolean): Modifier = drawBehind {
    val outline = shape.createOutline(size, layoutDirection, this)
    translate(top = PeerSpec.depth.toPx()) { drawOutline(outline, Color.Black, alpha = if (dark) PeerSpec.DEPTH_DARK else PeerSpec.DEPTH_LIGHT) }
}

/** A bubble's padding ([PeerSpec.paddingHorizontal], [PeerSpec.paddingBlock]): whole pixels that add up, whatever the screen. */
internal fun Modifier.peerPadding(): Modifier = layout { measurable, constraints ->
    val side = PeerSpec.paddingHorizontal.roundToPx()
    val block = PeerSpec.paddingBlock.roundToPx()
    val placeable = measurable.measure(constraints.offset(-2 * side, -block))
    layout(constraints.constrainWidth(placeable.width + 2 * side), constraints.constrainHeight(placeable.height + block)) {
        placeable.placeRelative(side, (block + 1) / 2)
    }
}

/** No wider than [max] pixels. */
internal fun Modifier.peerWidth(max: Int): Modifier = layout { measurable, constraints ->
    val width = minOf(constraints.maxWidth, max)
    val placeable = measurable.measure(constraints.copy(minWidth = minOf(constraints.minWidth, width), maxWidth = width))
    layout(placeable.width, placeable.height) { placeable.place(0, 0) }
}

/** A person's name or face that opens them when tapped ([PeerBubble.onOpen]); as it was where [onOpen] is null. */
internal fun Modifier.opensPerson(onOpen: (() -> Unit)?): Modifier =
    if (onOpen == null) this
    else this.clickable(
        interactionSource = null, indication = null, role = androidx.compose.ui.semantics.Role.Button, onClick = onOpen,
    )

/** How one message between people stands in its run ([PeerSpec]). */
@Immutable
class PeerBubble(
    /** Another person's name on the first bubble of their run; null where none shows. */
    val name: String?,
    val nameColor: Color,
    /** Another person's message where faces show: it keeps the face's room. */
    val faced: Boolean,
    /** Their face, on the last bubble of their run. */
    val face: (@Composable () -> Unit)?,
    val startsRun: Boolean,
    val endsRun: Boolean,
    /** The reader's own. */
    val own: Boolean = false,
    /** Names and faces show here (a channel, a group DM): another's bubble starts at [PeerSpec.side]. */
    val named: Boolean = true,
    /** The widest a bubble may be here, in pixels ([PeerSpec.bubbleWidth]). */
    val maxWidth: Int = Int.MAX_VALUE,
    val edited: Boolean = false,
    val deleted: Boolean = false,
    /** Pictures and recordings with no words: they are the bubble. */
    val mediaOnly: Boolean = false,
    /** A sticker and nothing else: it has no bubble, and no words to copy or select. */
    val sticker: Boolean = false,
    /** Opens the author (their name or face tapped); null where nothing opens a person. */
    val onOpen: (() -> Unit)? = null,
    /** After the name, in the quiet colour: whom an @happy agent acts for ("for Ann"). */
    val note: String? = null,
    /** Sent as this person by their agent: "with AI" stands before the time, in every bubble of the run. */
    val withAi: Boolean = false,
) {
    val shape: RoundedCornerShape get() = PeerSpec.shape(own, startsRun, endsRun)
}

/**
 * A person's name inside their bubble, over its words: one line, cut at
 * the bubble's width. [tight], what follows starts with a paragraph's own 8
 * above it, and the name takes all of that but [PeerSpec.nameGap].
 */
@Composable
internal fun PeerName(name: String, color: Color, tight: Boolean, onOpen: (() -> Unit)? = null, note: String? = null) {
    Text(
        peerNameText(name, note, HappyTheme.colors.textSecondary),
        style = PeerSpec.name,
        color = color,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        modifier = Modifier
            .layout { measurable, constraints ->
                val placeable = measurable.measure(constraints)
                val under = if (tight) (MarkdownSpec.textMarginTop - PeerSpec.nameGap).roundToPx() else -PeerSpec.nameGap.roundToPx()
                layout(placeable.width, (placeable.height - under).coerceAtLeast(0)) { placeable.place(0, PeerSpec.nameDrop.roundToPx()) }
            }
            .opensPerson(onOpen)
            .testTag(MessageTags.USER_AUTHOR),
    )
}

/** [name], then [note] after a space in [quiet] and the regular weight: Happy's "for Ann". */
internal fun peerNameText(name: String, note: String?, quiet: Color): androidx.compose.ui.text.AnnotatedString =
    androidx.compose.ui.text.buildAnnotatedString {
        append(name)
        if (note != null) withStyle(androidx.compose.ui.text.SpanStyle(color = quiet, fontWeight = FontWeight.Normal)) { append(" "); append(note) }
    }

/** "This message was deleted.": a paragraph's place and size, italic and secondary, the time on its line. */
@Composable
internal fun PeerDeleted() {
    val slot = LocalTrailingSlot.current
    val density = LocalDensity.current
    Text(
        stringResource(R.string.messaging_deleted),
        style = PeerSpec.text,
        color = HappyTheme.colors.textSecondary,
        fontStyle = FontStyle.Italic,
        onTextLayout = { layout -> slot?.report(layout, with(density) { MarkdownSpec.textMarginBottom.toPx() }) },
        modifier = Modifier.padding(top = MarkdownSpec.textMarginTop, bottom = MarkdownSpec.textMarginBottom),
    )
}

/** What a bubble's foot says: [time], after "(edited)" on an edited message, all after "with AI" on one an agent sent as its author. */
@Composable
internal fun peerTime(time: String, peer: PeerBubble?): String {
    val said = if (peer?.edited == true && !peer.deleted) stringResource(R.string.messaging_edited) + " " + time else time
    return if (peer?.withAi == true) stringResource(R.string.messaging_with_ai) + " · " + said else said
}

/**
 * Another person's bubble's foot: the time alone, as [MessageStatus] sets
 * it (5 after the words, a dp under their line's box), with no mark and
 * no room for one.
 */
@Composable
internal fun PeerTime(time: String, ink: Color, modifier: Modifier = Modifier, before: androidx.compose.ui.unit.Dp = DeliverySpec.gap) {
    Text(
        time,
        style = DeliverySpec.time,
        color = ink,
        maxLines = 1,
        modifier = modifier
            .layout { measurable, _ ->
                val placeable = measurable.measure(Constraints())
                val gap = before.roundToPx()
                layout(gap + placeable.width, placeable.height) { placeable.place(gap, 1.dp.roundToPx()) }
            }
            .testTag(DeliveryTags.TIME),
    )
}

/**
 * Pictures and recordings sent with no words: they are the bubble. Spec:
 * [media] edge to edge, clipped to the bubble's own corners ([shape]: 16,
 * and 6 where a neighbour of its run is), no frame or gutter around it and
 * the bubble's depth under it; the time ([status]) in white on a dark
 * capsule 6 in from its bottom end; and, on the first of another person's
 * run, their name in a bar of the bubble's colour over the pictures (11
 * in, 6 above and below), as wide as they are and square where it meets
 * them, so a name stands where every bubble's does.
 */
@Composable
internal fun PeerMediaBubble(
    name: String?,
    nameColor: Color,
    bubble: BubblePalette,
    shape: androidx.compose.ui.graphics.Shape,
    status: @Composable () -> Unit,
    modifier: Modifier = Modifier,
    onOpenName: (() -> Unit)? = null,
    /** After the name: whom an @happy agent acts for. */
    nameNote: String? = null,
    media: @Composable () -> Unit,
) {
    Layout(
        contents = listOf(
            media,
            {
                if (name != null) {
                    Box(Modifier.padding(horizontal = PeerSpec.mediaNameHorizontal, vertical = PeerSpec.mediaNameVertical)) {
                        Text(peerNameText(name, nameNote, HappyTheme.colors.textSecondary), style = PeerSpec.name, color = nameColor, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.opensPerson(onOpenName).testTag(PeerTags.MEDIA_NAME))
                    }
                }
            },
            {
                Box(
                    Modifier
                        .testTag(PeerTags.PILL)
                        .clip(RoundedCornerShape(percent = 50))
                        .background(PeerSpec.pillScrim)
                        .padding(start = PeerSpec.pillStart, end = PeerSpec.pillEnd, top = PeerSpec.pillVertical, bottom = PeerSpec.pillVertical),
                ) { status() }
            },
        ),
        modifier = modifier
            .testTag(PeerTags.MEDIA)
            .peerDepth(shape, HappyTheme.colors.dark)
            .clip(shape)
            .background(bubble.background),
    ) { (medias, names, pills), constraints ->
        val open = constraints.copy(minWidth = 0, minHeight = 0)
        val flow = medias.map { it.measure(open) }
        val width = flow.maxOfOrNull { it.width } ?: 0
        val bar = names.firstOrNull()?.measure(Constraints(minWidth = 0, maxWidth = width))
        val pill = pills.first().measure(open)
        val top = bar?.height ?: 0
        val height = top + flow.sumOf { it.height }
        val inset = PeerSpec.pillInset.roundToPx()
        layout(width, height) {
            bar?.place(0, 0)
            var y = top
            for (placeable in flow) {
                placeable.place(0, y)
                y += placeable.height
            }
            pill.place((width - pill.width - inset).coerceAtLeast(0), (height - pill.height - inset).coerceAtLeast(top))
        }
    }
}
