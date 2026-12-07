package com.slopus.happy.ui.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontStyle
import com.slopus.happy.R
import com.slopus.happy.ui.theme.HappyTheme
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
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
 * A message between people (a channel, a DM), drawn as Telegram's and
 * WhatsApp's groups draw them. The agent chat's bubble, with:
 *
 *     16 │ face 28 │ 8 │ bubble …
 *
 * - **Runs.** Consecutive messages of one person are a run: 3 between its
 *   bubbles (1 above, 2 below), 12 between runs (6 and 6).
 * - **Name.** Another person's, on the first bubble of their run, inside
 *   it: 13/18 semibold in their own colour ([PersonColors]) on one line,
 *   its top 8 from the bubble's and the words 2 under it. Never above the
 *   bubble.
 * - **Face.** Another person's, 28 round, at the row's start beside the
 *   last bubble of their run, its foot level with that bubble's. Every
 *   bubble of theirs starts 36 further in, face or not.
 * - **Time.** In every bubble's foot, on its last line where it fits (the
 *   agent chat's [BubbleFoot]); the reader's own have the delivery mark
 *   after it, an edited message says so before it.
 * - **Pictures alone** are their own bubble ([PeerMediaBubble]).
 *
 * The reader's own bubbles have no name and no face. A DM with one other
 * person has neither for anybody, nor the face's room.
 */
object PeerSpec {
    val face = 28.dp
    val faceGap = 8.dp
    val name = happyTextStyle(fontSize = 13, lineHeight = 18, weight = FontWeight.SemiBold)
    /** Under the bubble's own 4. */
    val nameTop = 4.dp
    /** Between the name's line and the words' first. */
    val nameGap = 2.dp
    val runTop = 6.dp
    val runBottom = 6.dp
    val lineTop = 1.dp
    val lineBottom = 2.dp
    /** Pictures and files under a bubble. */
    val attachmentsGap = 4.dp
    /** A file's row inside a bubble is at most this wide. */
    val cardWidth = 280.dp
    val cardVertical = 8.dp
    val mediaNameHorizontal = 12.dp
    val mediaNameVertical = 6.dp
    val pillInset = 6.dp
    val pillVertical = 2.dp
    val pillStart = 1.dp
    val pillEnd = 6.dp
    val pillScrim = Color(0x8C000000)
}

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
    val edited: Boolean = false,
    val deleted: Boolean = false,
    /** Pictures and recordings with no words: they are the bubble. */
    val mediaOnly: Boolean = false,
)

/**
 * A person's name inside their bubble, over its words: one line, cut at
 * the bubble's width. [tight], what follows starts with a paragraph's own 8
 * above it, and the name takes all of that but [PeerSpec.nameGap].
 */
@Composable
internal fun PeerName(name: String, color: Color, tight: Boolean) {
    Text(
        name,
        style = PeerSpec.name,
        color = color,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        modifier = Modifier
            .layout { measurable, constraints ->
                val placeable = measurable.measure(constraints)
                val top = PeerSpec.nameTop.roundToPx()
                val under = if (tight) (MarkdownSpec.textMarginTop - PeerSpec.nameGap).roundToPx() else 0
                layout(placeable.width, (top + placeable.height - under).coerceAtLeast(0)) { placeable.place(0, top) }
            }
            .testTag(MessageTags.USER_AUTHOR),
    )
}

/** "This message was deleted.": a paragraph's place and size, italic and secondary, the time on its line. */
@Composable
internal fun PeerDeleted() {
    val slot = LocalTrailingSlot.current
    val density = LocalDensity.current
    Text(
        stringResource(R.string.messaging_deleted),
        style = MarkdownSpec.text,
        color = HappyTheme.colors.textSecondary,
        fontStyle = FontStyle.Italic,
        onTextLayout = { layout -> slot?.report(layout, with(density) { MarkdownSpec.textMarginBottom.toPx() }) },
        modifier = Modifier.padding(top = MarkdownSpec.textMarginTop, bottom = MarkdownSpec.textMarginBottom),
    )
}

/** What a bubble's foot says: [time], after "(edited)" on an edited message. */
@Composable
internal fun peerTime(time: String, peer: PeerBubble?): String =
    if (peer?.edited == true && !peer.deleted) stringResource(R.string.messaging_edited) + " " + time else time

/**
 * Another person's bubble's foot: the time alone, as [MessageStatus] sets
 * it (5 after the words, a dp under their line's box), with no mark and
 * no room for one.
 */
@Composable
internal fun PeerTime(time: String, ink: Color, modifier: Modifier = Modifier) {
    Text(
        time,
        style = DeliverySpec.time,
        color = ink,
        maxLines = 1,
        modifier = modifier
            .layout { measurable, _ ->
                val placeable = measurable.measure(Constraints())
                val gap = DeliverySpec.gap.roundToPx()
                layout(gap + placeable.width, placeable.height) { placeable.place(gap, 1.dp.roundToPx()) }
            }
            .testTag(DeliveryTags.TIME),
    )
}

/**
 * Pictures and recordings sent with no words: they are the bubble. Spec:
 * [media] edge to edge, clipped to the bubble's 12 corners with its
 * hairline, no frame or gutter around it; the time ([status]) in white on
 * a dark capsule 6 in from its bottom end; and, on the first of another
 * person's run, their name in a bar of the bubble's colour over the
 * pictures (12 in, 6 above and below), as wide as they are, so a name
 * stands where every bubble's does.
 */
@Composable
internal fun PeerMediaBubble(
    name: String?,
    nameColor: Color,
    bubble: BubblePalette,
    status: @Composable () -> Unit,
    modifier: Modifier = Modifier,
    media: @Composable () -> Unit,
) {
    val shape = RoundedCornerShape(MessageSpec.bubbleRadius)
    val hairline = with(LocalDensity.current) { 1f.toDp() }
    Layout(
        contents = listOf(
            media,
            {
                if (name != null) {
                    Box(Modifier.padding(horizontal = PeerSpec.mediaNameHorizontal, vertical = PeerSpec.mediaNameVertical)) {
                        Text(name, style = PeerSpec.name, color = nameColor, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.testTag(PeerTags.MEDIA_NAME))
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
            .clip(shape)
            .background(bubble.background)
            .border(hairline, bubble.border, shape),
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
