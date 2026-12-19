package com.slopus.happy.ui.conversation

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import com.slopus.happy.references.LinkPreview
import com.slopus.happy.references.LinkPreviewReader
import com.slopus.happy.ui.components.MaterialSymbols
import com.slopus.happy.ui.components.RemoteImage
import com.slopus.happy.ui.components.rememberThumbHash
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlin.math.roundToInt

/**
 * A web link's preview inside a person's bubble, under their words, as
 * Telegram draws one and iOS's `LinkPreviewCardLayout` sizes it: a block
 * faintly in the bubble's ink with a 3 bar down its leading edge, radius 4,
 * padded 8 (11 after the bar), the site's name (14/18 semibold, one line, in
 * the accent), the page's title (14/18 semibold, two lines) and a few of its
 * words (14/18, three), 2 apart. A picture at least 400 wide and 1.2 times
 * wider than tall, or a recording's poster (with a 44 play badge), spans the
 * card 8 under the words, at most 320 high; a smaller or squarer one is a 64
 * square 12 beside them. A link straight to a picture is the picture alone,
 * no wider than it and at most 320 high. 10 under the words' last line
 * ([above]) and 6 over the time's line ([below]). Every box follows from
 * the preview and the width alone, so nothing moves when the picture lands:
 * its ThumbHash holds its place until then. A tap opens the link.
 */
object LinkPreviewSpec {
    val above = 10.dp
    val below = 6.dp
    val radius = 4.dp
    val bar = 3.dp
    val barGap = 8.dp
    val padding = 8.dp
    val imageGap = 8.dp
    val imageMaxHeight = 320.dp
    val imageMinWidth = 64.dp
    val thumb = 64.dp
    val thumbGap = 12.dp
    val textGap = 2.dp
    val siteHeight = 18.dp
    val play = 44.dp
    val playIcon = 22.dp
    /** A page's picture spans the card when it is at least this wide and this much wider than tall. */
    const val LARGE_MIN_WIDTH = 400.0
    const val LARGE_MIN_ASPECT = 1.2
    val site = happyTextStyle(fontSize = 14, lineHeight = 18, weight = FontWeight.SemiBold)
    val title = happyTextStyle(fontSize = 14, lineHeight = 18, weight = FontWeight.SemiBold)
    val description = happyTextStyle(fontSize = 14, lineHeight = 18)

    /** In the reader's own (filled) bubble: its white, faintly, the bar and site's name white. */
    val ownFill = Color(1f, 1f, 1f, 0.16f)
    val otherFillLight = Color(0f, 0.43f, 0.9f, 0.08f)
    val otherFillDark = Color(0.24f, 0.53f, 0.97f, 0.14f)
    val accentLight = Color(0xFF006EE6)
    val accentDark = Color(0xFF3E88F7)

    enum class Style { Image, Large, Compact, Text }

    fun style(preview: LinkPreview): Style {
        val picture = preview.image
        if (preview.kind == LinkPreview.Kind.Image && picture != null) return Style.Image
        if (picture == null) return Style.Text
        val large = preview.kind == LinkPreview.Kind.Video ||
            picture.width >= LARGE_MIN_WIDTH && picture.width / picture.height >= LARGE_MIN_ASPECT
        return if (large) Style.Large else Style.Compact
    }
}

/** [preview] closing a bubble ([LinkPreviewSpec]); [own], in the reader's own filled bubble. */
@Composable
internal fun LinkPreviewCard(preview: LinkPreview, own: Boolean, reader: LinkPreviewReader?) {
    val S = LinkPreviewSpec
    val colors = HappyTheme.colors
    val uri = LocalUriHandler.current
    val open = Modifier.clickable(role = Role.Button, onClickLabel = preview.title ?: preview.site) { runCatching { uri.openUri(preview.url) } }
    val style = S.style(preview)
    val picture = preview.image
    if (style == LinkPreviewSpec.Style.Image && picture != null) {
        LinkPicture(
            picture, reader,
            Modifier.pictureLink(picture).clip(RoundedCornerShape(S.radius)).then(open).testTag(com.slopus.happy.ui.conversation.ConversationRowTags.LINK_PREVIEW),
        )
        Spacer(Modifier.size(S.below))
        return
    }
    val accent = if (own) Color.White else if (colors.dark) S.accentDark else S.accentLight
    val fill = if (own) S.ownFill else if (colors.dark) S.otherFillDark else S.otherFillLight
    Column {
        Box(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(S.radius))
                .background(fill)
                .drawBehind { drawRect(accent, size = Size(S.bar.toPx(), size.height)) }
                .then(open)
                .padding(start = S.bar + S.barGap, top = S.padding, end = S.padding, bottom = S.padding)
                .testTag(com.slopus.happy.ui.conversation.ConversationRowTags.LINK_PREVIEW),
        ) {
            val words = @Composable { modifier: Modifier ->
                Column(modifier) {
                    Text(preview.site, style = S.site, color = accent, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.heightIn(min = S.siteHeight))
                    preview.title?.let {
                        Text(it, style = S.title, color = colors.text, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = S.textGap))
                    }
                    preview.description?.let {
                        Text(it, style = S.description, color = colors.text, maxLines = 3, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = S.textGap))
                    }
                }
            }
            when {
                style == LinkPreviewSpec.Style.Compact && picture != null -> Row {
                    words(Modifier.weight(1f))
                    Spacer(Modifier.size(S.thumbGap))
                    LinkPicture(picture, reader, Modifier.size(S.thumb).clip(RoundedCornerShape(S.radius)))
                }
                style == LinkPreviewSpec.Style.Large && picture != null -> Column {
                    words(Modifier)
                    Box(
                        Modifier.padding(top = S.imageGap).fillMaxWidth().spanning(picture).clip(RoundedCornerShape(S.radius)),
                        contentAlignment = Alignment.Center,
                    ) {
                        LinkPicture(picture, reader, Modifier.fillMaxSize())
                        if (preview.kind == LinkPreview.Kind.Video) {
                            Box(Modifier.size(S.play).clip(CircleShape).background(PlayFill), contentAlignment = Alignment.Center) {
                                androidx.compose.material3.Icon(MaterialSymbols.PlayArrow, null, tint = PlayGlyph, modifier = Modifier.size(S.playIcon))
                            }
                        }
                    }
                }
                else -> words(Modifier)
            }
        }
        Spacer(Modifier.size(S.below))
    }
}

/** The picture over its ThumbHash, its bytes read through [reader] and kept there. */
@Composable
private fun LinkPicture(image: LinkPreview.Image, reader: LinkPreviewReader?, modifier: Modifier) {
    val placeholder = rememberThumbHash(image.thumbhash)
    key(image.digest) {
        val bytes by produceState(reader?.kept(image), reader) {
            if (value == null) value = reader?.picture(image)
        }
        RemoteImage(
            bytes,
            contentDescription = null,
            modifier = modifier,
            contentScale = ContentScale.Crop,
            background = HappyTheme.colors.surfaceHighest,
            cacheKey = "link-preview/${image.digest}",
            placeholder = placeholder,
        )
    }
}

/** A picture link's box: as wide as the picture (64 at least) and the room, at its shape, at most 320 high. */
private fun Modifier.pictureLink(image: LinkPreview.Image): Modifier = layout { measurable, constraints ->
    val room = if (constraints.hasBoundedWidth) constraints.maxWidth else Int.MAX_VALUE
    val least = LinkPreviewSpec.imageMinWidth.toPx()
    val most = LinkPreviewSpec.imageMaxHeight.toPx()
    var w = minOf(room.toFloat(), maxOf(least, image.width.toFloat().dp.toPx()))
    var h = w * (image.height / image.width).toFloat()
    if (h > most) {
        h = most
        w = minOf(room.toFloat(), maxOf(least, most * (image.width / image.height).toFloat()))
    }
    val width = w.roundToInt()
    val height = h.roundToInt()
    val placeable = measurable.measure(Constraints.fixed(width, height))
    layout(width, height) { placeable.place(0, 0) }
}

/** A picture across the card: the card's width, at the picture's shape, at most 320 high. */
private fun Modifier.spanning(image: LinkPreview.Image): Modifier = layout { measurable, constraints ->
    val width = constraints.maxWidth
    val height = minOf(LinkPreviewSpec.imageMaxHeight.toPx(), width * (image.height / image.width).toFloat()).roundToInt()
    val placeable = measurable.measure(Constraints.fixed(width, height))
    layout(width, height) { placeable.place(0, 0) }
}
