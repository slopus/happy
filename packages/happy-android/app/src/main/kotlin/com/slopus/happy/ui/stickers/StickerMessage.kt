package com.slopus.happy.ui.stickers

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.conversation.MediaRef
import com.slopus.happy.stickers.StickerArt
import com.slopus.happy.stickers.StickerMark
import com.slopus.happy.ui.chat.CopyMenuAction
import com.slopus.happy.ui.chat.LocalMessageHold
import com.slopus.happy.ui.chat.PeerSpec
import com.slopus.happy.ui.chat.liftSource
import com.slopus.happy.ui.chat.light
import com.slopus.happy.ui.chat.opensPerson
import com.slopus.happy.ui.chat.peerNameText
import com.slopus.happy.ui.chat.rememberLiftSource
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.conversation.ConversationRowSpec
import com.slopus.happy.ui.theme.HappyTheme

object StickerMessageSpec {
    /** A sent sticker's longest side. */
    const val LONGEST = 180f
    /** The author's name over their sticker, on a pill of a bubble's ground. */
    val nameGap = 4.dp
    val nameRadius = 14.dp
    val nameVertical = 4.dp
    /** The widest that pill is. */
    val nameMax = 280.dp
}

/** The sticker a message is, when it is one and nothing else. */
internal fun List<MediaRef>.sticker(): MediaRef? = singleOrNull()?.takeIf { it.item.sticker != null }

/** "View pack" on a sent sticker, where its pack may be opened; null else. */
@Composable
internal fun viewPackAction(mark: StickerMark?): CopyMenuAction? {
    val pack = mark?.packId ?: return null
    val open = LocalStickers.current?.onOpenPack ?: return null
    return CopyMenuAction(stringResource(R.string.stickers_view_pack), Ionicon.AlbumsOutline, StickerTags.MENU_VIEW_PACK) { open(pack) }
}

/** [ref]'s sticker as messages draw it: 180 on its longest side, outlined, playing once when first seen here and again as [play] asks. */
@Composable
private fun SentSticker(art: StickerArt, ref: MediaRef, place: String, play: StickerPlay, load: suspend (MediaRef) -> ByteArray, modifier: Modifier = Modifier) {
    val picture = remember(ref) { StickerPicture.of(ref.item, ref.key) { load(ref) } }
    val label = stickerLabel(ref.item.sticker?.description.orEmpty())
    StickerView(
        picture, art, picture.size(StickerMessageSpec.LONGEST), modifier.semantics { contentDescription = label }.testTag(StickerTags.MESSAGE),
        place = place, play = play,
    )
}

/**
 * A person's sticker, a message of its own: no bubble, 180 on its longest
 * side, laid out from its stated shape before its bytes come. The time
 * ([status]) is on a dark capsule in its bottom end corner, as on a picture
 * sent alone. Over the first of another person's run, their name in their
 * colour on a pill of a bubble's ground, 4 over the sticker; whose it was
 * before it was forwarded ([forwarded]) and what it answers ([reply]) stand
 * in the same pill, 280 wide at most.
 */
@Composable
internal fun StickerBubble(
    art: StickerArt,
    ref: MediaRef,
    place: String,
    play: StickerPlay,
    load: suspend (MediaRef) -> ByteArray,
    own: Boolean,
    name: String?,
    nameColor: Color,
    ground: Color,
    onOpenName: (() -> Unit)? = null,
    nameNote: String? = null,
    forwarded: (@Composable () -> Unit)? = null,
    reply: (@Composable () -> Unit)? = null,
    status: @Composable () -> Unit,
) {
    Column(horizontalAlignment = if (own) Alignment.End else Alignment.Start) {
        if (name != null || forwarded != null || reply != null) Column(
            Modifier
                .padding(bottom = StickerMessageSpec.nameGap)
                .widthIn(max = StickerMessageSpec.nameMax)
                .clip(RoundedCornerShape(StickerMessageSpec.nameRadius))
                .background(ground)
                .padding(horizontal = PeerSpec.mediaNameHorizontal, vertical = StickerMessageSpec.nameVertical),
        ) {
            if (name != null) Text(
                peerNameText(name, nameNote, HappyTheme.colors.textSecondary), style = PeerSpec.name, color = nameColor, maxLines = 1, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.opensPerson(onOpenName).testTag(StickerTags.NAME),
            )
            forwarded?.invoke()
            reply?.invoke()
        }
        Box {
            SentSticker(art, ref, place, play, load)
            Box(
                Modifier
                    .align(Alignment.BottomEnd)
                    .clip(RoundedCornerShape(percent = 50))
                    .background(PeerSpec.pillScrim)
                    .padding(start = PeerSpec.pillStart, end = PeerSpec.pillEnd, top = PeerSpec.pillVertical, bottom = PeerSpec.pillVertical)
                    .testTag(StickerTags.TIME),
            ) { status() }
        }
    }
}

/**
 * A forwarded sticker over its sender's own words, in their bubble: as a
 * sticker sent alone is, playing once and on a tap; a hold is the message's.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun OriginalSticker(art: StickerArt, ref: MediaRef, load: suspend (MediaRef) -> ByteArray) {
    val play = remember(ref.key) { StickerPlay() }
    SentSticker(
        art, ref, ref.key, play, load,
        Modifier.combinedClickable(
            interactionSource = remember { MutableInteractionSource() }, indication = null, hapticFeedbackEnabled = false,
            onLongClick = LocalMessageHold.current, onClick = play::play,
        ),
    )
}

/**
 * A sticker an agent sent: 180 on its longest side where its words start,
 * 16 in and 6 above and below, with no bubble, time or tool line. A tap
 * plays it; held, it lifts with View pack, the reactions and the message's
 * own actions. [bare], with Always use bubbles, its place is the
 * bubbles' lane's ([com.slopus.happy.ui.conversation.StickerLane]).
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun AgentSticker(art: StickerArt, key: String, ref: MediaRef, load: suspend (MediaRef) -> ByteArray, modifier: Modifier = Modifier, bare: Boolean = false) {
    val play = remember(ref.key) { StickerPlay() }
    val lift = rememberLiftSource("$key/${ref.index}")
    val haptics = LocalHapticFeedback.current
    val actions = listOfNotNull(viewPackAction(ref.item.sticker))
    Box(if (bare) modifier else modifier.fillMaxWidth().padding(horizontal = ConversationRowSpec.marginHorizontal, vertical = ConversationRowSpec.marginVertical)) {
        SentSticker(
            art, ref, ref.key, play, load,
            Modifier.liftSource(lift).combinedClickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                hapticFeedbackEnabled = false,
                onLongClick = {
                    if (lift?.offers(actions) == true) {
                        haptics.light()
                        lift.lift("", actions, words = false) {}
                    }
                },
                onClick = play::play,
            ),
        )
    }
}
