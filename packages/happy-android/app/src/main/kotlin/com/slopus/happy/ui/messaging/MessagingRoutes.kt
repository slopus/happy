package com.slopus.happy.ui.messaging

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.Permission
import com.slopus.happy.agent.ServerPermissions
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.messaging.Channel
import com.slopus.happy.messaging.ChannelChange
import com.slopus.happy.messaging.ChannelFeed
import com.slopus.happy.messaging.ClusterMessaging
import com.slopus.happy.messaging.MessagingException
import com.slopus.happy.messaging.MessagingRefusal
import com.slopus.happy.messaging.MessagingSource
import com.slopus.happy.ui.connection.LocalAgentPictures
import com.slopus.happy.ui.connection.currentNetworkProblem
import com.slopus.happy.ui.conversation.linkState
import com.slopus.happy.ui.conversation.openConversation
import com.slopus.happy.ui.conversation.openMessage
import com.slopus.happy.ui.spaces.openSpace
import com.slopus.happy.ui.page
import kotlinx.coroutines.CancellationException
import com.slopus.happy.ui.conversation.newTabEntry
import com.slopus.happy.ui.conversation.openFromNewTab
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable

/** One channel or DM of a connection's Happy Messaging; with [messageId], opened at that message ([com.slopus.happy.ui.conversation.openMessage]). */
@Serializable data class ChannelRoute(
    val connectionId: String,
    val channelId: String,
    val messageId: String? = null,
)

/** A channel's or DM's details and settings. */
@Serializable data class ChannelSettingsRoute(val connectionId: String, val channelId: String)

/** People to add to a channel. */
@Serializable data class ChannelAddPeopleRoute(val connectionId: String, val channelId: String)


@Serializable data class CreateChannelRoute(val connectionId: String)

@Serializable data class NewDirectMessageRoute(val connectionId: String)

@Serializable data class BrowseChannelsRoute(val connectionId: String)

/** Where home's messaging rows go: the stack's own pushes, or the tablet's main panel. */
@Stable
class MessagingHomeNavigation(
    val onOpen: (channelId: String) -> Unit,
    val onCreate: () -> Unit,
    val onBrowse: () -> Unit,
    val onNewDm: () -> Unit,
)

/** Opens [channelId] of [connectionId] (at [messageId]), one already on top replaced rather than piled behind. */
fun NavHostController.openChannel(connectionId: String, channelId: String, messageId: String? = null) {
    val current = currentBackStackEntry
    if (current?.destination?.hasRoute<ChannelRoute>() == true) {
        navigate(ChannelRoute(connectionId, channelId, messageId)) { popUpTo(current.destination.id) { inclusive = true } }
    } else {
        navigate(ChannelRoute(connectionId, channelId, messageId))
    }
}

/** [channelId] in the place of the page on top, which found or made it, and of the New Tab's list that page was opened from. */
private fun NavHostController.openChannelInPlace(connectionId: String, channelId: String) {
    if (newTabEntry() != null) return openFromNewTab(ChannelRoute(connectionId, channelId))
    popBackStack()
    openChannel(connectionId, channelId)
}

/** [refusal] in the person's words; the server's own sentence as it came, and one that couldn't be asked the network's. */
fun Context.messagingRefusalText(refusal: MessagingRefusal): String = when (refusal) {
    MessagingRefusal.Offline -> currentNetworkProblem(R.string.messaging_error_offline)
    MessagingRefusal.Forbidden -> getString(R.string.problem_forbidden)
    MessagingRefusal.NotFound -> getString(R.string.messaging_error_missing)
    is MessagingRefusal.Conflict -> when {
        refusal.code == ClusterMessaging.REPLY_DELETED -> getString(R.string.messaging_reply_gone)
        refusal.code == ClusterMessaging.DELETED -> getString(R.string.messaging_forward_gone)
        refusal.code == ClusterMessaging.UNFINISHED -> getString(R.string.messaging_forward_unfinished)
        refusal.code?.contains("name") == true -> getString(R.string.messaging_channel_name_taken)
        else -> refusal.said ?: getString(R.string.messaging_error_failed)
    }
    is MessagingRefusal.Said -> refusal.text
    is MessagingRefusal.FileTooLarge -> getString(if (refusal.photo) R.string.image_upload_photos_at_most else R.string.image_upload_files_at_most, (refusal.maxBytes / (1024 * 1024)).toInt())
    is MessagingRefusal.PosterRequired -> getString(R.string.messaging_error_poster)
    MessagingRefusal.StickerGone -> getString(R.string.stickers_gone)
    MessagingRefusal.Failed -> getString(R.string.messaging_error_failed)
}

/** Whether the person may make channels: granted, or a server that gates no such thing. */
fun ServerPermissions.mayCreateChannels(): Boolean =
    allows(Permission.MESSAGING_CHANNELS_CREATE) || (known.isNotEmpty() && !knows(Permission.MESSAGING_CHANNELS_CREATE))

/**
 * Home's messaging row actions for [session], and what the last one that
 * didn't work said, for home's notice (gone after a few seconds); null
 * actions where the server has no Happy Messaging.
 */
@Composable
fun rememberMessagingRowActions(session: AgentSession, permissions: ServerPermissions, navigation: MessagingHomeNavigation?): Pair<MessagingRowActions?, String?> {
    val source = session.messaging
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var notice by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(notice) {
        if (notice != null) {
            delay(4_000)
            notice = null
        }
    }
    val canCreate = permissions.mayCreateChannels()
    // A channel's own icon, where the server keeps them; a refusal is said in home's notice, naming the channel.
    val icons = session.entityAvatarsAvailable.collectAsStateWithLifecycle().value
    val iconPicker = session.entityIconsAvailable.collectAsStateWithLifecycle().value
    var picking by remember(source) { mutableStateOf<com.slopus.happy.ui.connection.EntityIconTarget?>(null) }
    val iconNames = remember(source) { HashMap<String, String>() }
    fun setIcon(channelId: String, change: com.slopus.happy.agent.EntityAvatarChange?) {
        val source = source ?: return
        scope.launch {
            try {
                source.setIcon(channelId, change)
            } catch (e: CancellationException) {
                throw e
            } catch (e: MessagingException) {
                notice = context.getString(R.string.entity_icon_failed, "#" + iconNames[channelId].orEmpty()) + " " + context.messagingRefusalText(e.refusal)
            }
        }
    }
    val pickIcon = com.slopus.happy.ui.connection.rememberSquarePhotoPicker(
        onPicked = { channelId, jpeg -> setIcon(channelId, com.slopus.happy.agent.EntityAvatarChange.Image(jpeg)) },
        onFailed = { notice = context.getString(R.string.entity_icon_failed_unnamed) },
    )
    picking?.let { target ->
        com.slopus.happy.ui.connection.EntityIconPicker(
            session,
            target,
            onRename = { name ->
                val source = source ?: return@EntityIconPicker
                scope.launch {
                    try {
                        source.list.value[target.id]?.channel?.let { source.update(it, com.slopus.happy.messaging.ChannelChange(name = name)) }
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: MessagingException) {
                        notice = context.messagingRefusalText(e.refusal)
                    }
                }
            },
            onIcon = if (iconPicker) ({ setIcon(target.id, com.slopus.happy.agent.EntityAvatarChange.Icon(it)) }) else null,
            onUpload = { pickIcon(target.id) },
            onRemove = { setIcon(target.id, null) },
            onDismiss = { picking = null },
        )
    }
    val owner = permissions.owner
    val actions = remember(source, navigation, canCreate, icons, iconPicker, owner) {
        if (source == null || navigation == null) return@remember null
        fun run(block: suspend MessagingSource.() -> Unit) {
            scope.launch {
                try {
                    source.block()
                } catch (e: CancellationException) {
                    throw e
                } catch (e: MessagingException) {
                    notice = context.messagingRefusalText(e.refusal)
                }
            }
        }
        MessagingRowActions(
            onOpen = navigation.onOpen,
            onCreate = navigation.onCreate,
            onBrowse = navigation.onBrowse,
            onNewDm = navigation.onNewDm,
            onMarkRead = { id -> run { list.value[id]?.let { markRead(id, it.channel.lastSeq) } } },
            onMarkUnread = { id -> run { markUnread(id) } },
            onLeave = { id -> run { leave(id) } },
            onNotify = { id, level -> run { setNotify(id, level) } },
            canCreate = canCreate,
            onHide = { id -> run { setHidden(id, true) } },
            onEditIcon = if (icons) { id, name ->
                iconNames[id] = name
                val channel = source.list.value[id]?.channel
                // Without an icon of its own, its # mark (a lock when private), as its row draws it.
                picking = com.slopus.happy.ui.connection.EntityIconTarget(id, name, channel?.icon) { size, _ ->
                    com.slopus.happy.ui.connection.ScaledMark(size, com.slopus.happy.ui.connection.AgentHomeSpec.mark) {
                        ChannelMark(com.slopus.happy.agent.AgentFeedRow.Channel(id, name, private = channel?.isPrivate == true))
                    }
                }
            } else null,
            owner = owner,
        )
    }
    return actions to notice
}

fun NavGraphBuilder.messagingRoutes(graph: AppGraph, nav: NavHostController) {
    page<ChannelRoute> { entry ->
        val route = entry.toRoute<ChannelRoute>()
        MessagingPage(graph, route.connectionId) { session, source ->
            val settings by graph.settings.settings.collectAsStateWithLifecycle()
            ChannelPage(session, source, route, nav, settings.userMessageBubbleColor, entry)
        }
    }
    page<ChannelSettingsRoute> { entry ->
        val route = entry.toRoute<ChannelSettingsRoute>()
        MessagingPage(graph, route.connectionId) { session, source -> ChannelSettingsPage(session, source, route, nav) }
    }
    page<ChannelAddPeopleRoute> { entry ->
        val route = entry.toRoute<ChannelAddPeopleRoute>()
        MessagingPage(graph, route.connectionId) { session, source -> AddPeoplePage(session, source, route, nav) }
    }
    page<CreateChannelRoute> { entry ->
        val route = entry.toRoute<CreateChannelRoute>()
        MessagingPage(graph, route.connectionId) { session, source -> CreatePage(session, source, route.connectionId, nav) }
    }
    page<NewDirectMessageRoute> { entry ->
        val route = entry.toRoute<NewDirectMessageRoute>()
        MessagingPage(graph, route.connectionId) { session, source -> NewDmPage(session, source, route.connectionId, nav) }
    }
    page<BrowseChannelsRoute> { entry ->
        val route = entry.toRoute<BrowseChannelsRoute>()
        MessagingPage(graph, route.connectionId) { session, source -> BrowsePage(source, route.connectionId, nav) }
    }
}

/** A messaging page of [connectionId], with its pictures; nothing where the connection is gone or has no messaging. */
@Composable
internal fun MessagingPage(graph: AppGraph, connectionId: String, content: @Composable (AgentSession, MessagingSource) -> Unit) {
    val session = remember(connectionId) { graph.agentSessions.session(connectionId) } ?: return
    val source = session.messaging ?: return
    CompositionLocalProvider(LocalAgentPictures provides session.pictures, LocalChannelAgent provides rememberChannelAgent(session)) { content(session, source) }
}

/** One write at a time from a page, and what the last refusal said. */
internal class PageWork(private val scope: CoroutineScope) {
    var busy by mutableStateOf(false)
        private set
    var notice by mutableStateOf<String?>(null)

    fun run(context: Context, block: suspend () -> Unit) {
        if (busy) return
        busy = true
        notice = null
        scope.launch {
            try {
                block()
            } catch (e: CancellationException) {
                throw e
            } catch (e: MessagingException) {
                notice = context.messagingRefusalText(e.refusal)
            } finally {
                busy = false
            }
        }
    }
}

/** The open channel's feed, for as long as its page is on the stack. */
internal class ChannelHolder(source: MessagingSource, channelId: String) : ViewModel() {
    val feed: ChannelFeed = source.feed(channelId, viewModelScope)
    val work = PageWork(viewModelScope)
}

@Composable
private fun people(session: AgentSession): Map<String, TeamUser> {
    val users by session.people.collectAsStateWithLifecycle()
    return users
}

@Composable
private fun me(session: AgentSession): String? {
    val catalog by session.catalog.collectAsStateWithLifecycle()
    return catalog.userId
}

@Composable
private fun ChannelPage(session: AgentSession, source: MessagingSource, route: ChannelRoute, nav: NavHostController, bubbleColor: String?, entry: androidx.navigation.NavBackStackEntry) {
    val holder = viewModel(key = "channel:${route.channelId}") { ChannelHolder(source, route.channelId) }
    val view by holder.feed.view.collectAsStateWithLifecycle()
    com.slopus.happy.ui.share.ShareBack(nav, entry)
    val resources = LocalResources.current
    val feed = holder.feed
    val work = holder.work
    val draft = remember(source, route.channelId) { source.attachmentDraft(route.channelId) }
    val draftFlow = remember(draft) { draft?.items ?: flowOf(emptyList()) }
    val draftFiles by draftFlow.collectAsStateWithLifecycle(initialValue = emptyList())
    val drafts by source.drafts.text.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val onAttachmentError: (Int) -> Unit = { work.notice = resources.getString(it) }
    val media = remember(source, route.channelId) {
        source.files?.let { files ->
            // A forward's files are its original's chat's until it is posted here.
            MessagingMediaAccess(route.channelId, session.connectionId, session.pictureQueue) { digest, variant, range ->
                when (val from = feed.view.value.forwardedFileSource(digest)) {
                    null -> files.download(route.channelId, digest, variant, range)
                    else -> session.forwardedFile(files, from, digest, variant, range)
                }
            }
        }
    }
    val thumbnails = remember(session) { com.slopus.happy.ui.artifacts.ArtifactThumbnails(com.slopus.happy.artifacts.ArtifactClient(session.client), holder.viewModelScope) }
    // On the screen it is read, not heard ([com.slopus.happy.messaging.HumanSoundWatch]).
    androidx.lifecycle.compose.LifecycleResumeEffect(source, route.channelId) {
        source.onScreen = route.channelId
        onPauseOrDispose { if (source.onScreen == route.channelId) source.onScreen = null }
    }
    // A send the server refused says why; the message stays, to send again or drop.
    val refused = view.pending.lastOrNull { it.failed != null && it.failed != MessagingRefusal.Offline }
    LaunchedEffect(refused?.id, refused?.failed) {
        refused?.failed?.let { work.notice = context.messagingRefusalText(it) }
    }
    val goTo: suspend (String) -> Unit = { id ->
        val found = try { feed.goTo(id) } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (_: Exception) { false }
        if (!found) work.notice = resources.getString(R.string.conversation_message_unavailable)
    }
    val features by session.client.conversationFeatures.collectAsStateWithLifecycle()
    com.slopus.happy.ui.conversation.FocusRequests(entry, route.messageId, features.messageWindow, goTo)
    val pins = remember(session, route.channelId) { com.slopus.happy.ui.conversation.channelPins(session, route.channelId) }
    if (features.pins) LaunchedEffect(pins) { pins.follow() }
    val pinList by pins.pins.collectAsStateWithLifecycle()
    val typing = remember(session, route.channelId) { com.slopus.happy.ui.conversation.channelTyping(session, route.channelId, holder.viewModelScope) }
    if (features.typing) LaunchedEffect(typing) { typing.follow() }
    val typers by typing.typing.collectAsStateWithLifecycle()
    val receipts = remember(session, route.channelId) { com.slopus.happy.ui.conversation.channelReceipts(session, route.channelId) }
    val list by source.list.collectAsStateWithLifecycle()
    val channelNames = remember(list) { list.channels.mapNotNull { joined -> joined.channel.name?.let { joined.id to it } }.toMap() }
    // A message was just picked to forward here: the composer takes the focus, once.
    var composeAsks by remember { androidx.compose.runtime.mutableIntStateOf(0) }
    LaunchedEffect(source, route.channelId) {
        source.composing.collect { if (it == route.channelId) { composeAsks++; source.composing.compareAndSet(it, null) } }
    }
    LaunchedEffect(feed) { feed.forwardGone.collect { refusal ->
        work.notice = if (refusal == MessagingRefusal.NotFound) resources.getString(R.string.messaging_forward_unavailable) else context.messagingRefusalText(refusal)
    } }
    // The composer's reply goes with what it sends, only where the bar over it can show.
    val answering = { feed.view.value.replyToId.takeIf { features.channelReplies } }
    // Left, archived or removed elsewhere while open: the page goes.
    val listed = list[route.channelId] != null
    var wasListed by remember { mutableStateOf(false) }
    LaunchedEffect(listed) {
        if (listed) wasListed = true
        else if (wasListed && nav.currentBackStackEntry?.destination?.hasRoute<ChannelRoute>() == true) nav.popBackStack()
    }
    val spacesAvailable by session.spacesAvailable.collectAsStateWithLifecycle()
    val shareSheet = com.slopus.happy.ui.shares.LocalShareSheet.current
    val actions = remember(feed, work, resources, context, features.reactions, features.channelReplies, features.channelForwards, features.messageWindow, shareSheet, spacesAvailable) {
        ChannelScreenActions(
            onBack = { nav.popBackStack() },
            onDetails = { nav.navigate(ChannelSettingsRoute(route.connectionId, route.channelId)) },
            onSend = { text, mentions, everyone ->
                typing.stop()
                feed.send(text, mentions, mentionsChannel = everyone, replyToId = answering(), forward = feed.view.value.forward)
            },
            onEdit = { message, text, mentions -> work.run(context) { feed.edit(message, text, mentions) } },
            onDelete = { message -> work.run(context) { feed.delete(message) } },
            onReply = if (features.channelReplies) feed::reply else null,
            // The share sheet, whose chat chosen opens with the message over its composer.
            onForward = shareSheet?.takeIf { features.channelForwards }?.let { sheet ->
                { message: com.slopus.happy.messaging.ChannelMessage ->
                    val forward = com.slopus.happy.messaging.PendingForward.of(message, public = feed.view.value.channel?.isPrivate == false)
                    sheet.open(com.slopus.happy.ui.shares.Shareable.forward(forward, linked = features.messageWindow))
                }
            },
            onDropForward = feed::dropForward,
            onOpenForwarded = { from -> from.place?.let { nav.openMessage(route.connectionId, it) } },
            onMarkUnread = { message -> work.run(context) { feed.markUnread(message) } },
            onRetry = feed::retry,
            onDiscard = feed::discard,
            onLoadOlder = feed::loadOlder,
            onLoadNewer = feed::loadNewer,
            onJumpToLatest = feed::jumpToLatest,
            onSetPinned = { id, pinned ->
                holder.viewModelScope.launch {
                    try {
                        pins.setPinned(id, pinned)
                    } catch (e: kotlinx.coroutines.CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        work.notice = resources.getString(if (com.slopus.happy.conversation.PinBoard.tooMany(e)) R.string.conversation_pins_too_many else R.string.messaging_error_failed)
                    }
                }
            },
            reactions = if (!features.reactions) null else com.slopus.happy.ui.conversation.ReactionActions(
                feed::toggleReaction,
                com.slopus.happy.ui.conversation.reactorNames(session, resources.getString(R.string.messaging_you), resources.getString(R.string.messaging_someone)),
            ),
            onAtEnd = feed::atEnd,
            onRetryOpen = feed::retryOpen,
            onNoticeClosed = { work.notice = null },
            // Home's people open the same way, and only on Happy Cloud, where there is a profile.
            onOpenPerson = { userId: String -> nav.navigate(com.slopus.happy.ui.connection.MemberProfileRoute(route.connectionId, userId)) }.takeIf { session.client.cloud },
            onOpenArtifact = { row -> nav.navigate(com.slopus.happy.ui.artifacts.ArtifactRoute(route.connectionId, row.ref.id, row.ref.version, row.ref.type, row.ref.title, row.ref.followsLatest, row.ref.pinned)) },
            artifactCovers = session.feedCovers,
            artifactThumbnails = thumbnails,
            onJoin = { work.run(context) { source.join(route.channelId) } },
            onOpenMessage = { id -> holder.viewModelScope.launch { goTo(id) } },
            onOpenSpace = { space: com.slopus.happy.spaces.SpaceResult -> nav.openSpace(com.slopus.happy.ui.spaces.SpaceRoute(route.connectionId, space.id, space.preview)) }.takeIf { spacesAvailable },
            onOpenAgent = { agentId -> nav.openConversation(route.connectionId, agentId) },
        )
    }
    // A tag or a Happy link in a message reads as the agent chat's do: under the live name of what it
    // names, the first artifact as its card; the titles and names it needs are read once each.
    val reader = session.references
    com.slopus.happy.ui.references.ProvideReferenceWords(reader)
    val read by reader.references.collectAsStateWithLifecycle()
    val references = remember(read, session) { ChannelReferences(read, session::isHere) }
    LaunchedEffect(view.messages, view.pending, view.referenced) {
        for (text in view.messages.map { it.text } + view.referenced.values.map { it.text } + view.pending.map { it.text }) {
            reader.read(com.slopus.happy.references.HappyReferences.linkTags(text, session::isHere))
        }
        // The conversations messages were forwarded from, for what they are called where the reader can open them.
        reader.readOrigins(view.messages.mapNotNull { it.forwardedFrom?.origin } + view.pending.mapNotNull { it.forward?.from?.origin })
        // The artifacts agents posted, for their live titles and their cards' covers.
        val posted = view.messages.flatMap { it.embeds }.filterIsInstance<com.slopus.happy.messaging.MessageEmbed.Artifact>().map { it.artifactId }.distinct()
        if (posted.isNotEmpty()) reader.read(posted.joinToString("") { "<happy-artifact id=\"$it\"/>" })
    }
    // A link opens what it names here, as in an agent chat; anything else as the app opens links.
    val happyLinks = com.slopus.happy.ui.connection.LocalHappyLinks.current
    val opener = remember(nav, session, happyLinks) { com.slopus.happy.ui.references.ReferenceOpener(nav, route.connectionId, reader, happyLinks, session::isHere) }
    val outer = com.slopus.happy.ui.browser.LocalLinkOpener.current
    val links = remember(opener, outer) {
        outer?.let { com.slopus.happy.ui.browser.LinkOpener.within(it, app = opener::open, opens = opener::opens) }
            ?: com.slopus.happy.ui.browser.LinkOpener.legacy(context, androidx.compose.ui.platform.AndroidUriHandler(context), app = opener::open)
    }
    val (call, callActions) = rememberChannelCall(session, route.channelId)
    val callStore = session.calls
    // Its call messages' calls are read wherever the session has calls, offered now or not.
    val historyHolder = if (callStore != null) {
        viewModel(key = "channelCalls:${route.channelId}") { CallHistoryHolder(callStore, route.channelId, context.cacheDir) }
    } else null
    val callHistory = historyHolder?.history?.snapshot?.collectAsStateWithLifecycle()?.value
    // What the page's own store hears first (a call it started) shows on its card at once.
    LaunchedEffect(historyHolder, call?.live) { call?.live?.let { historyHolder?.history?.take(it) } }
    val people = people(session)
    val callCards = remember(historyHolder, callHistory?.playback, callHistory?.playbackFailed, people, callActions, call?.active == null) {
        ChannelCallCards(
            people = people,
            playback = callHistory?.playback,
            playbackFailed = callHistory?.playbackFailed,
            onPlay = { historyHolder?.history?.play(it) },
            onPause = { historyHolder?.history?.pause() },
            onJoin = callActions.onJoin,
            onWant = { historyHolder?.history?.want(it) },
        )
    }
    val stickers = com.slopus.happy.ui.stickers.rememberStickersUi(session, nav) { sticker ->
        typing.stop()
        feed.sendSticker(sticker, answering())
    }
    // A DM with one person is about them: their own presence and status, in place of who has the chat open.
    val other = view.channel?.takeIf { it.isDm }?.others(me(session))?.singleOrNull()
    val person = com.slopus.happy.ui.presence.rememberPersonNow(session, other)
    val linkStatus by session.status.collectAsStateWithLifecycle()
    val draining by session.draining.collectAsStateWithLifecycle()
    val link = com.slopus.happy.ui.chat.rememberShownLinkState(linkStatus.linkState(syncing = false, network = com.slopus.happy.ui.connection.rememberNetworkPath(), draining = draining))
    com.slopus.happy.ui.browser.ProvideLinks(links) { com.slopus.happy.ui.references.ProvideBusyLinks(opener, reader) { androidx.compose.runtime.CompositionLocalProvider(com.slopus.happy.ui.conversation.LocalConversationFeatures provides features, com.slopus.happy.ui.stickers.LocalStickers provides stickers, com.slopus.happy.ui.stickers.LocalStickerArt provides session.stickerArt, com.slopus.happy.ui.autocomplete.LocalMentionPlaces provides session.mentionPlaces, com.slopus.happy.ui.autocomplete.LocalLinksHere provides com.slopus.happy.ui.autocomplete.rememberLinksHere(session)) {
    ChannelScreen(
        view, me(session), people(session), actions, notice = work.notice, composeAsks = composeAsks, channelNames = channelNames, bubbleColor = bubbleColor, references = references,
        draftFiles = draftFiles, media = media,
        draftText = drafts[route.channelId].orEmpty(),
        onDraftChange = {
            source.drafts.change(route.channelId, it)
            if (features.typing) typing.typed(it)
        },
        onAddAttachments = draft?.let { queue -> { files -> queue.add(context, emptyList(), staged = files) } },
        onPasteAttachments = draft?.let { queue -> { uris -> queue.add(context, uris) } },
        onRemoveAttachment = { draft?.remove(it) }, onRetryAttachment = { draft?.retry(it) },
        onSendAttached = { text, mentions, everyone ->
            typing.stop()
            val files = draft?.takeReady()
            if (files.isNullOrEmpty()) false else {
                feed.send(text, mentions, files, everyone, answering(), feed.view.value.forward)
                true
            }
        },
        onAttachmentError = onAttachmentError,
        call = call,
        callActions = callActions,
        callHistory = callHistory,
        callCards = callCards,
        joining = work.busy && view.joined == null,
        person = person,
        link = link,
        viewers = {
            val target = com.slopus.happy.viewers.ViewerTarget.channel(route.channelId)
            if (other != null && features.presence) com.slopus.happy.ui.viewers.ViewersHold(session.viewers, target)
            else com.slopus.happy.ui.viewers.ViewersSlot(session, target)
        },
        pinned = {
            val names = remember(resources) { com.slopus.happy.ui.conversation.pinAuthors(session, resources.getString(R.string.messaging_you), resources.getString(R.string.messaging_someone)) }
            com.slopus.happy.ui.conversation.PinnedBar(pinList, remember(names) { com.slopus.happy.ui.conversation.PinActions({ id -> if (features.messageWindow) holder.viewModelScope.launch { goTo(id) } }, names) })
        },
        pins = pinList,
        receipts = receipts.takeIf { features.readReceipts },
        typing = remember(typers, resources) { typers.map { session.people.value[it]?.name?.takeIf(String::isNotBlank) ?: resources.getString(R.string.messaging_someone) } },
    )
    } } }
}

/** The calls a channel's call messages stand for, for its transcript's cards, read while its page is open; null without calls here. */
private class CallHistoryHolder(store: com.slopus.happy.calls.CallsStore, channelId: String, cacheDir: java.io.File) : ViewModel() {
    val player = com.slopus.happy.calls.MediaCallRecordingPlayer(store::recordingTrack, java.io.File(cacheDir, "call-recordings"))
    val history = store.history(channelId, viewModelScope, player)
    override fun onCleared() = history.close()
}

/**
 * The channel's call for its page, from the session's calls
 * ([AgentSession.calls]); null where calls aren't offered and no call of
 * this channel's goes on here. Starting asks for the microphone first; a
 * refusal leaves the phone in the call, listening.
 */
@Composable
private fun rememberChannelCall(session: AgentSession, channelId: String): Pair<ChannelCall?, ChannelCallActions> {
    val store = session.calls ?: return null to ChannelCallActions()
    val snapshot by store.snapshot.collectAsStateWithLifecycle()
    // A call already going on shows its banner as the page opens, and after a reconnect.
    androidx.compose.runtime.DisposableEffect(store, channelId, snapshot.offered) {
        val close = store.channelOpen(channelId)
        onDispose { close() }
    }
    val context = LocalContext.current
    val scope = androidx.compose.runtime.rememberCoroutineScope()
    var pending by remember { mutableStateOf<(suspend () -> Unit)?>(null) }
    val microphone = androidx.activity.compose.rememberLauncherForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.RequestPermission(),
    ) { _ ->
        // Granted or not, the call goes on; without the microphone it listens, and says so.
        pending?.let { run -> scope.launch { run() } }
        pending = null
    }
    fun withMicrophone(run: suspend () -> Unit) {
        val granted = androidx.core.content.ContextCompat.checkSelfPermission(context, android.Manifest.permission.RECORD_AUDIO) ==
            android.content.pm.PackageManager.PERMISSION_GRANTED
        if (granted) scope.launch { run() } else {
            pending = run
            microphone.launch(android.Manifest.permission.RECORD_AUDIO)
        }
    }
    val actions = remember(store, channelId) {
        fun attempt(run: suspend () -> Unit): suspend () -> Unit = {
            try { run() } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (_: com.slopus.happy.calls.CallException) {
                // The store says why ([com.slopus.happy.calls.CallsSnapshot.failure]).
            }
        }
        ChannelCallActions(
            onStart = { withMicrophone(attempt { store.start(channelId) }) },
            onJoin = { callId -> withMicrophone(attempt { store.join(callId, channelId) }) },
            onLeave = store::leave,
            onMuted = store::muted,
            onSpeaker = store::speaker,
            onMicrophoneRetry = { withMicrophone { store.microphoneRetry() } },
            onFailureClosed = store::failureDismiss,
        )
    }
    val call = ChannelCall.of(snapshot, channelId).takeIf { snapshot.offered || it.active != null }
    return call to actions
}

@Composable
private fun ChannelSettingsPage(session: AgentSession, source: MessagingSource, route: ChannelSettingsRoute, nav: NavHostController) {
    val holder = viewModel(key = "channelSettings:${route.channelId}") { ChannelHolder(source, route.channelId) }
    val view by holder.feed.view.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val work = holder.work
    val leaveToHome = {
        // The channel's page goes with its settings.
        nav.popBackStack()
        if (nav.currentBackStackEntry?.destination?.hasRoute<ChannelRoute>() == true) nav.popBackStack()
    }
    val features by session.client.conversationFeatures.collectAsStateWithLifecycle()
    val receipts = remember(session, route.channelId) { com.slopus.happy.ui.conversation.channelReceipts(session, route.channelId) }
    if (features.readReceipts) LaunchedEffect(receipts) { receipts.askPolicy() }
    val receiptPolicy by receipts.policy.collectAsStateWithLifecycle()
    val actions = remember(work, context, view.channel) {
        ChannelSettingsActions(
            onBack = { nav.popBackStack() },
            onSave = { change ->
                com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.Save)
                view.channel?.let { channel -> work.run(context) { com.slopus.happy.analytics.configuring(com.slopus.happy.analytics.ConfigAction.SettingSave) { source.update(channel, change) } } }
            },
            onNotify = { level ->
                com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.SettingNotificationKind)
                work.run(context) { com.slopus.happy.analytics.configuring(com.slopus.happy.analytics.ConfigAction.SettingSave) { source.setNotify(route.channelId, level) } }
            },
            onAddPeople = { nav.navigate(ChannelAddPeopleRoute(route.connectionId, route.channelId)) },
            onRemove = { userId -> work.run(context) { source.removeMember(route.channelId, userId) } },
            onLeave = { work.run(context) { source.leave(route.channelId); leaveToHome() } },
            onArchive = { view.channel?.let { channel -> work.run(context) { source.update(channel, ChannelChange(archived = true)); leaveToHome() } } },
            onNoticeClosed = { work.notice = null },
            onReceipts = { on -> work.run(context) { receipts.setEnabled(on) } },
            onOpenAgent = { agentId -> nav.openConversation(route.connectionId, agentId) },
        )
    }
    val permissions by session.permissions.collectAsStateWithLifecycle()
    val icons by session.entityAvatarsAvailable.collectAsStateWithLifecycle()
    val edits = com.slopus.happy.ui.connection.rememberEntityAvatarEdits(session)
    CompositionLocalProvider(com.slopus.happy.ui.connection.LocalAgentPictures provides session.pictures) {
        ChannelSettingsScreen(
            view, me(session), people(session), work.busy, work.notice, actions, serverOwner = permissions.owner,
            onEdit = if (icons) ({ view.channel?.let { editChannel(edits, source, it, context) } }) else null,
            receipts = receiptPolicy.takeIf { features.readReceipts },
        )
    }
}

/** A channel's Edit from its details: the name and icon its row's Edit changes, a refusal in Messaging's words. */
private fun editChannel(edits: com.slopus.happy.ui.connection.EntityAvatarEdits, source: MessagingSource, channel: com.slopus.happy.messaging.Channel, context: Context) {
    suspend fun said(call: suspend () -> Unit) = try {
        call()
    } catch (e: MessagingException) {
        throw com.slopus.happy.ui.connection.EntityEditRefused(context.messagingRefusalText(e.refusal))
    }
    val name = channel.name.orEmpty()
    edits.edit(
        com.slopus.happy.ui.connection.EntityIconTarget(channel.id, name, channel.icon) { size, _ ->
            com.slopus.happy.ui.connection.ScaledMark(size, com.slopus.happy.ui.connection.AgentHomeSpec.mark) {
                ChannelMark(com.slopus.happy.agent.AgentFeedRow.Channel(channel.id, name, private = channel.isPrivate))
            }
        },
        change = { said { source.setIcon(channel.id, it) } },
        rename = { said { source.update(channel, ChannelChange(name = it)) } },
    )
}

@Composable
private fun AddPeoplePage(session: AgentSession, source: MessagingSource, route: ChannelAddPeopleRoute, nav: NavHostController) {
    val holder = viewModel(key = "channelAdd:${route.channelId}") { ChannelHolder(source, route.channelId) }
    val view by holder.feed.view.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val me = me(session)
    val everyone = people(session).values.filter { it.id != me }
    PeoplePickerScreen(
        title = androidx.compose.ui.res.stringResource(R.string.messaging_add_people),
        people = everyone,
        excluded = view.members.map { it.userId }.toSet(),
        action = androidx.compose.ui.res.stringResource(R.string.messaging_add),
        busy = holder.work.busy,
        notice = holder.work.notice,
        onNoticeClosed = { holder.work.notice = null },
        onDone = { ids -> holder.work.run(context) { source.addMembers(route.channelId, ids); nav.popBackStack() } },
        onBack = { nav.popBackStack() },
    )
}

internal class WorkHolder : ViewModel() {
    val work = PageWork(viewModelScope)
}

@Composable
private fun CreatePage(session: AgentSession, source: MessagingSource, connectionId: String, nav: NavHostController) {
    val holder = viewModel { WorkHolder() }
    val context = LocalContext.current
    val me = me(session)
    // One create per page: a retry after a lost answer makes no second channel.
    val mutationId = remember { com.slopus.happy.agent.AgentClient.newId() }
    CreateChannelScreen(
        people = people(session).values.filter { it.id != me },
        busy = holder.work.busy,
        notice = holder.work.notice,
        onNoticeClosed = { holder.work.notice = null },
        onCreate = { name, topic, visibility, ids ->
            holder.work.run(context) {
                val made = source.create(name, topic, visibility, ids, mutationId)
                nav.openChannelInPlace(connectionId, made.id)
            }
        },
        onBack = { nav.popBackStack() },
    )
}

@Composable
private fun NewDmPage(session: AgentSession, source: MessagingSource, connectionId: String, nav: NavHostController) {
    val holder = viewModel { WorkHolder() }
    val context = LocalContext.current
    val me = me(session)
    PeoplePickerScreen(
        title = androidx.compose.ui.res.stringResource(R.string.messaging_new_dm),
        people = people(session).values.filter { it.id != me },
        max = MAX_DM_OTHERS,
        action = androidx.compose.ui.res.stringResource(R.string.messaging_start),
        busy = holder.work.busy,
        notice = holder.work.notice,
        onNoticeClosed = { holder.work.notice = null },
        onDone = { ids ->
            holder.work.run(context) {
                val dm = source.openDm(ids)
                nav.openChannelInPlace(connectionId, dm.id)
            }
        },
        onBack = { nav.popBackStack() },
    )
}

/** Browse's list, read when the page opens and on Retry. */
internal class BrowseHolder(private val source: MessagingSource) : ViewModel() {
    private val mutable = MutableStateFlow<BrowseState>(BrowseState.Loading)
    val state: StateFlow<BrowseState> = mutable.asStateFlow()
    var joining by mutableStateOf<String?>(null)
    var notice by mutableStateOf<String?>(null)

    init { load() }

    fun load() {
        mutable.value = BrowseState.Loading
        viewModelScope.launch {
            mutable.value = try { BrowseState.Loaded(source.browse()) } catch (e: CancellationException) { throw e } catch (_: Exception) { BrowseState.Failed }
        }
    }

    fun join(channel: Channel, context: Context, then: (Channel) -> Unit) {
        if (joining != null) return
        joining = channel.id
        viewModelScope.launch {
            try {
                source.join(channel.id)
                then(channel)
            } catch (e: CancellationException) {
                throw e
            } catch (e: MessagingException) {
                notice = context.messagingRefusalText(e.refusal)
            } finally {
                joining = null
            }
        }
    }
}

@Composable
private fun BrowsePage(source: MessagingSource, connectionId: String, nav: NavHostController) {
    val holder = viewModel { BrowseHolder(source) }
    val state by holder.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    BrowseChannelsScreen(
        state = state,
        joining = holder.joining,
        notice = holder.notice,
        onNoticeClosed = { holder.notice = null },
        onJoin = { channel ->
            holder.join(channel, context) { joined ->
                nav.popBackStack()
                nav.openChannel(connectionId, joined.id)
            }
        },
        onRetry = holder::load,
        onBack = { nav.popBackStack() },
    )
}

/** A DM's others: nine people in all, the reader one of them. */
const val MAX_DM_OTHERS = 8
