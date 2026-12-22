package com.slopus.happy.ui.stickers

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.ui.components.GlassColors
import com.slopus.happy.ui.components.GlassSource
import com.slopus.happy.ui.components.glass
import com.slopus.happy.ui.components.rememberGlassBlur
import com.slopus.happy.ui.conversation.ConversationComposerSpec
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.theme.HappyTheme

object StickerOffersSpec {
    val cell = 72.dp
    val padding = 6.dp
}

/**
 * The stickers that stand for the one emoji the draft is, over the composer
 * in its width as its other lists are ([com.slopus.happy.ui.conversation.ComposerSuggestionDock]):
 * one row on the same glass, 72 cells, the member's recent ones first. A
 * tap sends that sticker and [onChosen] takes the emoji out of the
 * composer. Nothing where the draft is anything else or no sticker stands
 * for it, or the member has none to send ([StickersUi.available]).
 */
@Composable
internal fun StickerOffersDock(draft: String, backdrop: GlassSource?, onChosen: () -> Unit) {
    val ui = LocalStickers.current?.takeIf { it.available } ?: return
    val library = ui.library ?: return
    val offered = remember(library, draft) { library.forDraft(draft) }
    if (offered.isEmpty()) return
    val hold = remember { StickerHold() }
    val label = stringResource(R.string.stickers_offers)
    Box(
        Modifier
            .contentMaxWidth(LocalWindowLayout.current)
            .fillMaxWidth()
            .height(0.dp)
            .offset(y = ConversationComposerSpec.margin.calculateTopPadding())
            .padding(horizontal = ConversationComposerSpec.inset)
            .wrapContentHeight(Alignment.Bottom, unbounded = true),
    ) {
        LazyRow(
            Modifier
                .padding(bottom = 8.dp)
                .fillMaxWidth()
                .glass(backdrop, ConversationComposerSpec.cardShape, GlassColors.of(HappyTheme.colors.dark), rememberGlassBlur())
                .clip(ConversationComposerSpec.cardShape)
                .semantics { contentDescription = label }
                .testTag(StickerPanelTags.OFFERS),
            contentPadding = PaddingValues(StickerOffersSpec.padding),
        ) {
            items(offered, key = { it.id }) { sticker ->
                StickerCell(sticker, ui.art, StickerPanelSpec.STICKER, hold, Modifier.size(StickerOffersSpec.cell).testTag(StickerPanelTags.sticker("offer", sticker.id))) {
                    ui.onSend(sticker)
                    onChosen()
                }
            }
        }
    }
    StickerPreview(hold, ui.art)
}
