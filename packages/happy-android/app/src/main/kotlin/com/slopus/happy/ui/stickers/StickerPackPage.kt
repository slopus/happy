package com.slopus.happy.ui.stickers

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.stickers.Sticker
import com.slopus.happy.stickers.StickerArt
import com.slopus.happy.stickers.StickerPack
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.LoadingIndicator
import com.slopus.happy.ui.components.Screen
import com.slopus.happy.ui.components.StackHeader
import com.slopus.happy.ui.components.StatePage
import com.slopus.happy.ui.components.barInsetTop
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.page
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.Serializable

/** One pack, as a sent sticker's "View pack" opens it: only read. */
@Serializable data class StickerPackRoute(val connectionId: String, val packId: String)

object StickerPackTags {
    const val GRID = "stickerPack.grid"
    const val AUTHOR = "stickerPack.author"
    const val STATE = "stickerPack.state"
    const val LOADING = "stickerPack.loading"
}

object StickerPackSpec {
    val cell = 104.dp
    /** A sticker in its cell, its longest side: room for its shadow round it. */
    const val STICKER = 84f
    val side = 12.dp
    val author = happyTextStyle(fontSize = 14, lineHeight = 20)
}

/** What the pack's page shows. */
@Immutable
sealed interface StickerPackState {
    data object Loading : StickerPackState
    /** The server has no such pack for this member. */
    data object Gone : StickerPackState
    data object Failed : StickerPackState
    data class Shown(val pack: StickerPack) : StickerPackState
}

fun NavGraphBuilder.stickerRoutes(graph: AppGraph, nav: NavHostController) {
    page<StickerPackRoute> { entry ->
        val route = entry.toRoute<StickerPackRoute>()
        val session = remember(route.connectionId) { graph.agentSessions.session(route.connectionId) }
        val back = { nav.popBackStack(); Unit }
        if (session == null) {
            StickerPackPage(StickerPackState.Gone, null, back, {})
            return@page
        }
        var attempt by remember { mutableIntStateOf(0) }
        // One of the member's own is there at once, and read again all the same.
        val known = remember(session, route.packId) { session.stickers.library.value?.packs?.firstOrNull { it.id == route.packId } }
        val state by produceState(known?.let(StickerPackState::Shown) ?: StickerPackState.Loading, session, route.packId, attempt) {
            if (value !is StickerPackState.Shown) value = StickerPackState.Loading
            value = try {
                StickerPackState.Shown(session.stickers.pack(route.packId))
            } catch (e: CancellationException) {
                throw e
            } catch (e: AgentApiException) {
                if (e.status == 404 || e.status == 403) StickerPackState.Gone else value as? StickerPackState.Shown ?: StickerPackState.Failed
            } catch (_: Exception) {
                value as? StickerPackState.Shown ?: StickerPackState.Failed
            }
        }
        StickerPackPage(state, session.stickerArt, back) { attempt++ }
    }
}

/**
 * A sticker pack, only read: its title in the bar, "By Ann" (14/20
 * secondary) over its stickers where it names an author, and the stickers in
 * columns at least 104 wide, each 84 on its longest side with its outline and
 * shadow. A tap plays one where it stands; held, it shows large and plays.
 * Nothing here sends, adds or edits.
 */
@Composable
internal fun StickerPackPage(state: StickerPackState, art: StickerArt?, onBack: () -> Unit, onRetry: () -> Unit) {
    val pack = (state as? StickerPackState.Shown)?.pack
    Screen(header = { StackHeader(pack?.title?.takeIf { it.isNotBlank() } ?: stringResource(R.string.stickers_pack), onBack) }) {
        when (state) {
            StickerPackState.Loading -> LoadingIndicator(Modifier.testTag(StickerPackTags.LOADING))
            StickerPackState.Gone -> StatePage(title = null, body = stringResource(R.string.stickers_pack_unavailable), icon = Ionicon.AlertCircleOutline, tag = StickerPackTags.STATE)
            StickerPackState.Failed -> StatePage(
                title = null, body = stringResource(R.string.stickers_load_failed), icon = Ionicon.CloudOfflineOutline,
                action = stringResource(R.string.common_retry) to onRetry, tag = StickerPackTags.STATE,
            )
            is StickerPackState.Shown -> if (art != null) Stickers(state.pack, art)
        }
    }
}

@Composable
private fun Stickers(pack: StickerPack, art: StickerArt) {
    val hold = remember { StickerHold() }
    val top = barInsetTop()
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        LazyVerticalGrid(
            GridCells.Adaptive(StickerPackSpec.cell),
            Modifier.contentMaxWidth(LocalWindowLayout.current).fillMaxSize().testTag(StickerPackTags.GRID),
            contentPadding = PaddingValues(start = StickerPackSpec.side, end = StickerPackSpec.side, top = top, bottom = 24.dp),
        ) {
            if (pack.authorName != null) item(key = "#author", span = { GridItemSpan(maxLineSpan) }) {
                Text(
                    stringResource(R.string.stickers_pack_author, pack.authorName), style = StickerPackSpec.author, color = HappyTheme.colors.textSecondary,
                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 8.dp).testTag(StickerPackTags.AUTHOR),
                )
            }
            items(pack.stickers, key = { it.id }) { sticker -> PackSticker(sticker, art, hold) }
        }
    }
    StickerPreview(hold, art)
}

/** A pack's sticker plays where it stands on a tap, and large while it is held. */
@Composable
private fun PackSticker(sticker: Sticker, art: StickerArt, hold: StickerHold) {
    val play = remember(sticker.id) { StickerPlay() }
    StickerCell(sticker, art, StickerPackSpec.STICKER, hold, outlined = true, play = play, onTap = play::play)
}
