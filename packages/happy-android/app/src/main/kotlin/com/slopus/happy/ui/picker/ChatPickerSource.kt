package com.slopus.happy.ui.picker

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalResources
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.messaging.MessagingList
import com.slopus.happy.references.HappyReferences
import com.slopus.happy.ui.messaging.ChannelReferences
import kotlinx.coroutines.flow.MutableStateFlow

private val NoMessaging = MutableStateFlow(MessagingList(available = false, loaded = true))

/**
 * What the chat picker offers of [session], from the state its home already
 * holds: home's rows, the channels' last messages and the sidebar space
 * shown. Nothing is read for it but the names of what those messages link.
 */
@Composable
fun rememberChatPickerContent(session: AgentSession, kinds: ChatPickerKinds, leftOut: ChatDestination? = null): ChatPickerContent {
    val feed by session.feed.collectAsStateWithLifecycle()
    val messaging by (session.messaging?.list?.takeIf { kinds.messaging } ?: NoMessaging).collectAsStateWithLifecycle()
    val people by session.people.collectAsStateWithLifecycle()
    val catalog by session.catalog.collectAsStateWithLifecycle()
    val laysOut by session.sidebarLayoutAvailable.collectAsStateWithLifecycle()
    val layout by session.sidebarLayout.state.collectAsStateWithLifecycle()
    val read by session.references.references.collectAsStateWithLifecycle()
    val references = remember(read, session) { ChannelReferences(read, session::isHere) }
    LaunchedEffect(messaging) {
        for (channel in messaging.channels) channel.preview?.let { session.references.read(HappyReferences.linkTags(it.text, session::isHere)) }
    }
    val resources = LocalResources.current
    val me = catalog.userId
    val words = remember(resources, me, people, references) { ChatPickerWords(resources, me, people, references) }
    return remember(kinds, feed, messaging, laysOut, layout, words, leftOut) {
        chatPickerContent(kinds, feed, messaging, layout.space.takeIf { laysOut }, people, me, words, leftOut, laidOut = !laysOut || layout.loaded)
    }
}
