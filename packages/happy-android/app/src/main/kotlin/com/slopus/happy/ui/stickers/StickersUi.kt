package com.slopus.happy.ui.stickers

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import com.slopus.happy.R
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.stickers.EmojiKeyboard
import com.slopus.happy.stickers.Sticker
import com.slopus.happy.stickers.StickerArt
import com.slopus.happy.stickers.StickerLibrary
import com.slopus.happy.ui.conversation.openChiefOfStaff

/**
 * What picking and sending stickers reads and does, where a chat's server
 * has them (`capabilities.stickers`): the composer's panel and its offers,
 * both only while [available], and View pack. The app only picks, sends and shows:
 * making and organising them is the assistant's ([onOpenAssistant]).
 *
 * One object for as long as the chat is open: what changes ([available], [library],
 * [failed], [assistant]) is read through, so a sticker sent draws the panel
 * again and nothing of the transcript.
 */
@Stable
class StickersUi(
    private val libraryOf: () -> StickerLibrary?,
    val art: StickerArt,
    val emoji: EmojiKeyboard,
    /** Sends a sticker here at once; the draft and its attachments stay. */
    val onSend: (Sticker) -> Unit,
    val onOpenPack: ((packId: String) -> Unit)?,
    private val assistantOf: () -> String,
    val onOpenAssistant: () -> Unit,
    /** The panel opened with nothing read yet. */
    val onRefresh: () -> Unit = {},
    private val failedOf: () -> Boolean = { false },
    private val availableOf: () -> Boolean,
) {
    /** The member has a sticker to send, by the server's word: the smiley, the panel and the offers are there. */
    val available: Boolean get() = availableOf()

    /** What the member may send; null until read. */
    val library: StickerLibrary? get() = libraryOf()

    /** The stickers couldn't be read. */
    val failed: Boolean get() = failedOf()

    /** The Chief of Staff by its name on this server, who makes and adds stickers. */
    val assistant: String get() = assistantOf()
}

/** The open chat's stickers to pick and send; null while its server has none: no smiley, panel, offers or View pack. With one, the first three also need [StickersUi.available]. What was sent still draws ([LocalStickerArt]). */
val LocalStickers = staticCompositionLocalOf<StickersUi?> { null }

/** What draws the stickers messages carry, whatever `capabilities.stickers` says; null only outside a connection's chats, where one is a plain picture. */
val LocalStickerArt = staticCompositionLocalOf<StickerArt?> { null }

/** [session]'s stickers for one chat that sends with [onSend]; null while its server has none ([AgentSession.stickersAvailable]). */
@Composable
internal fun rememberStickersUi(session: AgentSession, nav: NavHostController, onSend: (Sticker) -> Unit): StickersUi? {
    val on by session.stickersAvailable.collectAsStateWithLifecycle()
    if (!on) return null
    val context = LocalContext.current
    val library = session.stickers.library.collectAsStateWithLifecycle()
    val failed = session.stickers.failed.collectAsStateWithLifecycle()
    val available = session.stickers.available.collectAsStateWithLifecycle()
    val chief by session.chiefOfStaffName.collectAsStateWithLifecycle()
    val name = rememberUpdatedState(chief?.takeIf { it.isNotBlank() } ?: stringResource(R.string.conversation_chief_of_staff))
    val send = rememberUpdatedState(onSend)
    // The panel's tab is known before it first opens.
    androidx.compose.runtime.LaunchedEffect(Unit) { EmojiKeyboard.get(context).loadKept() }
    return remember(session, nav, library, failed, available) {
        StickersUi(
            libraryOf = { library.value },
            art = session.stickerArt,
            emoji = EmojiKeyboard.get(context),
            onSend = { sticker ->
                send.value(sticker)
                session.stickers.used(sticker)
            },
            onOpenPack = { id -> nav.navigate(StickerPackRoute(session.connectionId, id)) },
            assistantOf = { name.value },
            onOpenAssistant = { nav.openChiefOfStaff(session.connectionId, "") },
            onRefresh = session.stickers::refresh,
            failedOf = { failed.value },
            availableOf = { available.value },
        )
    }
}
