package com.slopus.happy.ui.conversation

import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.res.stringResource
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.R
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.HappyUrls
import com.slopus.happy.conversation.ConversationFeatures
import com.slopus.happy.ui.chat.CopyMenuAction
import com.slopus.happy.ui.chat.rememberCopyText
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.messaging.ChannelRoute
import com.slopus.happy.ui.messaging.openChannel
import kotlinx.coroutines.flow.filterNotNull

/**
 * The one way to a message (happy-cluster's §9): a link, a mention, a pin or an inbox entry opens
 * its conversation at it. The conversation on top takes it in place ([FocusRequests]); any other is
 * pushed with the message in its route, scrolled to and flashed once it is read.
 */
fun NavHostController.openMessage(connectionId: String, link: HappyLink.Message) {
    val top = currentBackStackEntry
    val here = when (val at = link.conversation) {
        is HappyLink.MessagePlace.Agent -> top?.takeIf { it.destination.hasRoute<ConversationRoute>() }?.toRoute<ConversationRoute>()
            ?.takeIf { it.connectionId == connectionId && it.agentId == at.agentId }
        is HappyLink.MessagePlace.Channel -> top?.takeIf { it.destination.hasRoute<ChannelRoute>() }?.toRoute<ChannelRoute>()
            ?.takeIf { it.connectionId == connectionId && it.channelId == at.channelId }
    }
    if (here != null) {
        top!!.savedStateHandle[FOCUS] = link.messageId
        return
    }
    when (val at = link.conversation) {
        is HappyLink.MessagePlace.Agent -> navigate(ConversationRoute(connectionId, at.agentId, messageId = link.messageId))
        is HappyLink.MessagePlace.Channel -> openChannel(connectionId, at.channelId, link.messageId)
    }
}

/**
 * The messages [entry]'s conversation is asked to show: its route's [routed] once (not again after
 * a rotation), then each one [openMessage] hands the conversation on top. Only while the server
 * reads a window around a message ([enabled], `messageWindow`): without it the conversation opens
 * as it always does, and nothing is asked that the server doesn't answer.
 */
@Composable
internal fun FocusRequests(entry: NavBackStackEntry, routed: String?, enabled: Boolean, onFocus: suspend (String) -> Unit) {
    val focus by rememberUpdatedState(onFocus)
    LaunchedEffect(entry, enabled) {
        if (!enabled) return@LaunchedEffect
        val handle = entry.savedStateHandle
        if (routed != null && handle.get<Boolean>(ROUTED) != true) {
            handle[ROUTED] = true
            focus(routed)
        }
        handle.getStateFlow<String?>(FOCUS, null).filterNotNull().collect { id ->
            handle[FOCUS] = null
            focus(id)
        }
    }
}

/** "Copy link" for [link]: the message's share link on the clipboard, else (no instance) its Happy URL. */
@Composable
internal fun copyLinkAction(link: HappyLink.Message, tag: String): CopyMenuAction {
    val copy = rememberCopyText()
    val sheet = com.slopus.happy.ui.shares.LocalShareSheet.current
    val url = sheet?.linkOf(com.slopus.happy.ui.shares.Shareable(link, "")) ?: HappyUrls.format(link)
    return CopyMenuAction(stringResource(R.string.link_menu_copy), Ionicon.LinkOutline, tag) { copy(url) }
}

/**
 * "Share" for [link]: the share sheet on the message, whose link opens it, scrolled to and
 * marked, on every client; a picture's, a video's or a file's link is its message's. Null outside
 * an account's stack.
 */
@Composable
internal fun shareMessageAction(link: HappyLink.Message, tag: String): CopyMenuAction? {
    val sheet = com.slopus.happy.ui.shares.LocalShareSheet.current ?: return null
    val title = stringResource(R.string.share_kind_message)
    return CopyMenuAction(stringResource(R.string.media_export_share), Ionicon.Share, tag) { sheet.open(com.slopus.happy.ui.shares.Shareable(link, title)) }
}

/** The saved state key of a message a conversation's page is handed to go to ([FocusRequests]). */
internal const val FOCUS = "happy.focus"
private const val ROUTED = "happy.focus.routed"

/** What the open conversation's server keeps of its people side ([ConversationFeatures]); nothing where none is provided. */
val LocalConversationFeatures = staticCompositionLocalOf { ConversationFeatures() }
