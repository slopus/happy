package com.slopus.happy.ui.picker

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.slopus.happy.R
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.messaging.MessagingList
import com.slopus.happy.model.SessionListInputs
import com.slopus.happy.references.HappyReferences
import com.slopus.happy.ui.home.HomeServices
import com.slopus.happy.ui.messaging.ChannelReferences
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flowOn

/** What the picker offers of the open Happy CLI account, from the sessions its home already holds, worked out off the main thread. */
@Composable
internal fun rememberSessionPickerContent(home: HomeServices): ChatPickerContent {
    val untitled = stringResource(R.string.session_new_chat)
    val homeName = stringResource(R.string.common_home)
    val content = remember(home, untitled, homeName) {
        combine(home.snapshots, home.reads.unreadSessionIds, home.archiver.archiving) { snapshot, unread, archiving ->
            if (snapshot == null) return@combine ChatPickerContent()
            val inputs = SessionListInputs(snapshot.sessions, snapshot.machines.associateBy { it.id }, snapshot.projects, unread, archiving, snapshot.gitStatuses, homeName)
            sessionPickerContent(inputs, snapshot.ready, untitled)
        }.flowOn(Dispatchers.Default)
    }
    return content.collectAsStateWithLifecycle(ChatPickerContent()).value
}

private val NoMessaging = MutableStateFlow(MessagingList(available = false, loaded = true))

/**
 * What the chat picker offers of [session], from the state its home already
 * holds: home's rows, the channels' last messages and the sidebar space
 * shown. Nothing is read for it but the names of what those messages link.
 */
@Composable
fun rememberChatPickerContent(session: AgentSession, kinds: ChatPickerKinds, subtasks: Boolean = false): ChatPickerContent {
    val feed by session.feed.collectAsStateWithLifecycle()
    val messaging by (session.messaging?.list?.takeIf { kinds.messaging } ?: NoMessaging).collectAsStateWithLifecycle()
    val people by session.people.collectAsStateWithLifecycle()
    val catalog by session.catalog.collectAsStateWithLifecycle()
    val laysOut by session.sidebarLayoutAvailable.collectAsStateWithLifecycle()
    val layout by session.sidebarLayout.state.collectAsStateWithLifecycle()
    val read by session.references.references.collectAsStateWithLifecycle()
    val shares by session.shares.state.collectAsStateWithLifecycle()
    val references = remember(read, session) { ChannelReferences(read, session::isHere) }
    LaunchedEffect(messaging) {
        for (channel in messaging.channels) channel.preview?.let { session.references.read(HappyReferences.linkTags(it.text, session::isHere)) }
    }
    val resources = LocalResources.current
    val me = catalog.userId
    val agentName = com.slopus.happy.ui.messaging.rememberChannelAgent(session).name
    val words = remember(resources, me, people, references, agentName) { ChatPickerWords(resources, me, people, references, agentName) }
    return remember(kinds, feed, messaging, laysOut, layout, words, shares.listed, subtasks) {
        chatPickerContent(kinds, feed, messaging, layout.space.takeIf { laysOut }, people, me, words, laidOut = !laysOut || layout.loaded, automata = shares.listed.orEmpty(), subtasks = subtasks, folders = layout.folders)
    }
}
