package com.slopus.happy.ui.share

import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.RowScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.OpenAccount
import com.slopus.happy.R
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.Permission
import com.slopus.happy.attachments.AttachAccepts
import com.slopus.happy.attachments.AttachmentPreview
import com.slopus.happy.attachments.AttachmentStaging
import com.slopus.happy.attachments.MAX_IMAGES_PER_MESSAGE
import com.slopus.happy.attachments.PickedKind
import com.slopus.happy.attachments.PickedMedia
import com.slopus.happy.attachments.Staged
import com.slopus.happy.attachments.StagingProblem
import com.slopus.happy.connection.AgentConnection
import com.slopus.happy.conversation.Conversation
import com.slopus.happy.messaging.MAX_MESSAGING_FILES
import com.slopus.happy.messaging.MESSAGING_FILE_LIMIT
import com.slopus.happy.messaging.MESSAGING_PHOTO_LIMIT
import com.slopus.happy.messaging.MessagingSource
import com.slopus.happy.share.IncomingShare
import com.slopus.happy.share.ShareReport
import com.slopus.happy.share.ShareTargets
import com.slopus.happy.share.SharedContent
import com.slopus.happy.share.SharedForAgent
import com.slopus.happy.share.SharedInbox
import com.slopus.happy.text.plural
import com.slopus.happy.ui.LocalAccountSwitcher
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.HappyDropdownMenu
import com.slopus.happy.ui.components.HappyMenuItem
import com.slopus.happy.ui.components.LocalOverlays
import com.slopus.happy.ui.components.LocalPageActive
import com.slopus.happy.ui.connection.LocalAgentPictures
import com.slopus.happy.ui.conversation.SharedIn
import com.slopus.happy.ui.conversation.openConversation
import com.slopus.happy.ui.home.AccountAvatarButton
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.rememberAccountMenu
import com.slopus.happy.ui.messaging.WorkHolder
import com.slopus.happy.ui.messaging.openChannel
import com.slopus.happy.ui.page
import com.slopus.happy.ui.picker.ChatDestination
import com.slopus.happy.ui.picker.ChatPickerKinds
import com.slopus.happy.ui.picker.ChatPickerScreen
import com.slopus.happy.ui.picker.rememberChatPickerContent
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import java.io.File

/** Where what another app shared goes: the chat picker over [connectionId]'s chats. */
@Serializable data class ShareRoute(val connectionId: String)

object ShareTags {
    const val SERVER = "share.server"
    fun server(id: String) = "share.server.$id"
}

fun NavGraphBuilder.shareRoutes(graph: AppGraph, nav: NavHostController) {
    page<ShareRoute> { entry -> SharePage(graph, nav, entry, entry.toRoute<ShareRoute>().connectionId) }
}

/**
 * Takes [SharedInbox]'s share once there is somewhere for it: the picker
 * opens over the stack as soon as the open connection's home may show, and a
 * share held through signing in or setting up opens there then. On a Happy
 * CLI account, which has no chats to share to, the first server signed in to
 * opens. It also says what a share can't do, over whatever is up.
 */
@Composable
internal fun ShareEffect(graph: AppGraph, nav: NavHostController, open: OpenAccount, opened: AgentConnection?, onboarding: AgentSession?) {
    val share by SharedInbox.pending.collectAsStateWithLifecycle()
    val connections by graph.agentConnections.accounts.collectAsStateWithLifecycle()
    val flow = onboarding?.onboarding?.flow?.collectAsStateWithLifecycle()?.value
    val overlays = LocalOverlays.current
    val usable = opened?.takeIf { it.takesShares }
    val ready = usable != null && (flow == null || !flow.covered && !flow.stepping)
    val elsewhere = if (open is OpenAccount.Happy) connections.firstOrNull { it.takesShares }?.id else null
    LaunchedEffect(share?.id, usable?.id, ready, elsewhere) {
        val incoming = share ?: return@LaunchedEffect
        when {
            usable != null && ready -> {
                overlays?.clear()
                if (SharedInbox.pending.value === incoming) nav.navigate(ShareRoute(usable.id)) { popUpTo<ShareRoute> { inclusive = true } }
            }
            elsewhere != null -> graph.open(elsewhere)
        }
    }
    ShareAlerts(share, signedOut = usable == null && elsewhere == null && opened?.awaitsSetup != true && opened?.needsKeptCloudProfile != true) {
        if (nav.currentBackStackEntry?.destination?.hasRoute<ShareRoute>() == true) nav.popBackStack()
    }
}

/** Signed in, let in and set up: its chats can be shared to. */
private val AgentConnection.takesShares: Boolean get() = !revoked && !signInRequired && !waitlisted && !awaitsSetup && !needsKeptCloudProfile && access == com.slopus.happy.connection.ServerAccess.Active

/**
 * What is said of a share: that nothing of it can be opened, which ends it;
 * that signing in comes first, once, the share waiting meanwhile; and, with
 * its chat open, what didn't come along and why. [onGivenUp] leaves the
 * picker; the app it came from is in front again then.
 */
@Composable
internal fun ShareAlerts(share: IncomingShare?, signedOut: Boolean, onGivenUp: () -> Unit) {
    val activity = LocalActivity.current
    val resources = LocalResources.current
    var nothing by remember(share?.id) { mutableStateOf<SharedContent?>(null) }
    LaunchedEffect(share?.id) { share?.content?.await()?.takeIf { it.isEmpty }?.let { nothing = it } }
    var told by rememberSaveable { mutableStateOf<String?>(null) }
    val ok = stringResource(R.string.common_ok)
    fun giveUp(incoming: IncomingShare) {
        // A newer share may have put this away: that one stays in front.
        if (SharedInbox.pending.value !== incoming) return
        onGivenUp()
        SharedInbox.giveUp(incoming)
        activity?.moveTaskToBack(true)
    }
    val empty = nothing
    if (share != null && empty != null) {
        HappyAlert(Alert(stringResource(R.string.share_nothing), shareProblems(empty.problems, resources).ifEmpty { null }, listOf(AlertButton(ok)))) { giveUp(share) }
    } else if (share != null && signedOut && told != share.id) {
        HappyAlert(
            Alert(
                stringResource(R.string.share_sign_in_title), stringResource(R.string.share_sign_in_message),
                listOf(AlertButton(stringResource(R.string.common_cancel)) { giveUp(share) }, AlertButton(ok)),
            ),
        ) { told = share.id }
    }
    val report by SharedInbox.report.collectAsStateWithLifecycle()
    report?.let { said -> HappyAlert(Alert(stringResource(R.string.share_partial_title), shareReport(said, resources), listOf(AlertButton(ok)))) { SharedInbox.report.value = null } }
}

private fun shareProblems(problems: List<StagingProblem>, resources: android.content.res.Resources): String = problems.joinToString("\n") { problem ->
    when (problem) {
        is StagingProblem.TooLarge -> resources.getString(R.string.image_upload_file_too_large_message, problem.name, ((if (problem.photo) MESSAGING_PHOTO_LIMIT else MESSAGING_FILE_LIMIT) / 1024 / 1024).toInt())
        is StagingProblem.Unreadable -> resources.getString(R.string.attach_unreadable_message, problem.name)
    }
}

internal fun shareReport(report: ShareReport, resources: android.content.res.Resources): String = listOfNotNull(
    shareProblems(report.problems, resources).ifEmpty { null },
    if (report.leftOut > 0) resources.plural(R.plurals.share_left_out, report.leftOut, report.leftOut, report.limit) else null,
).joinToString("\n")

/**
 * The chat picker for a share ("Send to…"), up at once while it is still
 * being copied; the chat tapped spins until it is. The chat then opens with
 * everything in its own composer and nothing sent. A direct target from the
 * system's sheet is that same tap, on a chat this connection really has, and
 * otherwise nothing. The other servers are behind the open one's picture in
 * the bar. Back gives the share up, to the app it came from.
 */
@Composable
private fun SharePage(graph: AppGraph, nav: NavHostController, entry: NavBackStackEntry, connectionId: String) {
    val waiting by SharedInbox.pending.collectAsStateWithLifecycle()
    // Held as the page leaves, so it goes as it was.
    val held = remember { arrayOfNulls<IncomingShare>(1) }
    val share = waiting?.also { held[0] = it } ?: held[0]
    val session = remember(connectionId) { graph.agentSessions.session(connectionId) }
    LaunchedEffect(waiting, session) {
        // Come back to with nothing to share (Back from a page over it, a restored stack).
        if ((waiting == null || session == null) && nav.currentBackStackEntry === entry) nav.popBackStack()
    }
    if (share == null || session == null) return
    val activity = LocalActivity.current
    val context = LocalContext.current
    val source = session.messaging
    val permissions by session.permissions.collectAsStateWithLifecycle()
    val messaging = source != null && (!share.hasFiles || source.files != null)
    val agents = permissions.allows(Permission.CONTENT_WRITE)
    val content = rememberChatPickerContent(session, if (!messaging) ChatPickerKinds.Agents else if (agents) ChatPickerKinds.MessagingAndAgents else ChatPickerKinds.Messaging)
    val work = viewModel(key = "share") { WorkHolder() }.work
    var working by remember { mutableStateOf<ChatDestination?>(null) }
    val giveUp = {
        nav.popBackStack()
        SharedInbox.giveUp(share)
        activity?.moveTaskToBack(true)
        Unit
    }
    val pick: (ChatDestination) -> Unit = { destination ->
        working = destination
        work.run(context) {
            val shared = share.content.await()
            // ShareAlerts says so.
            if (shared.isEmpty) return@run
            when (destination) {
                is ChatDestination.Agent -> {
                    val staged = withContext(Dispatchers.IO) { forAgent(shared.files, AttachmentStaging(File(share.directory, "photos")) { File(android.net.Uri.parse(it.uri).path!!).inputStream() }) }
                    if (!SharedInbox.taken(share)) return@run
                    if (shared.text.isNotEmpty()) {
                        val before = session.sharedWords.text.value[destination.agentId].orEmpty()
                        session.sharedWords.change(destination.agentId, if (before.isEmpty()) shared.text else "${shared.text}\n\n$before")
                    }
                    nav.popBackStack()
                    nav.openConversation(connectionId, destination.agentId)
                    val id = nav.currentBackStackEntry?.id ?: return@run
                    SharedInbox.forAgent.value = SharedForAgent(id, staged.attachments, shared.problems + staged.problems, shared.leftOut)
                    SharedInbox.returning.value = id
                }
                else -> {
                    val channelId = if (destination is ChatDestination.Channel) destination.channelId else source!!.openDm(listOf((destination as ChatDestination.Person).userId)).id
                    if (!SharedInbox.taken(share)) return@run
                    val leftOut = source!!.compose(context, channelId, shared.text, shared.files) + shared.leftOut
                    nav.popBackStack()
                    nav.openChannel(connectionId, channelId)
                    SharedInbox.returning.value = nav.currentBackStackEntry?.id
                    SharedInbox.say(shared.problems, leftOut, MAX_MESSAGING_FILES)
                }
            }
        }
    }
    LaunchedEffect(share.id, content.settled) {
        val target = share.target ?: return@LaunchedEffect
        if (content.settled) content.chats.keys.firstOrNull { ShareTargets.idOf(connectionId, it) == target }?.let(pick)
    }
    BackHandler(onBack = giveUp)
    CompositionLocalProvider(LocalAgentPictures provides session.pictures) {
        ChatPickerScreen(
            title = stringResource(R.string.share_title),
            content = content,
            working = working.takeIf { work.busy },
            notice = work.notice,
            onNoticeClosed = { work.notice = null },
            onPick = pick,
            onBack = giveUp,
            actions = { ShareServers(rememberAccountMenu(graph), LocalAccountSwitcher.current?.let { switcher -> { id: String -> switcher.fromHome(id) } }) },
        )
    }
}

/** The open server's picture at the picker's end, and behind it the others signed in to; nothing with no other. */
@Composable
internal fun RowScope.ShareServers(menu: AccountMenu, onSwitch: ((String) -> Unit)?) {
    val servers = menu.entries.filter { it.agent && (!it.attention || it.active) }
    if (servers.size < 2 || onSwitch == null) return
    var expanded by remember { mutableStateOf(false) }
    Box {
        AccountAvatarButton(menu, stringResource(R.string.share_server), ShareTags.SERVER) { expanded = true }
        HappyDropdownMenu(expanded, { expanded = false }) {
            servers.forEach { server ->
                HappyMenuItem(
                    server.name.orEmpty(), supporting = server.detail, selected = server.active, modifier = Modifier.testTag(ShareTags.server(server.id)),
                    onClick = { expanded = false; if (!server.active) onSwitch(server.id) },
                )
            }
        }
    }
}

/** The photos as an agent's composer sends them ([AttachmentStaging]); recordings and files are the app's own copies already. In order. */
internal fun forAgent(files: List<AttachmentPreview>, staging: AttachmentStaging): Staged {
    val problems = ArrayList<StagingProblem>()
    val ready = files.flatMap { file ->
        if (!file.mimeType.startsWith("image/")) return@flatMap listOf(file)
        val staged = staging.stage(listOf(PickedMedia(file.uri, PickedKind.Photo, file.name, file.mimeType, file.size)), AttachAccepts.Agent)
        problems += staged.problems
        staged.attachments
    }
    return Staged(ready, problems)
}

/** Puts [text] over [channelId]'s draft and [files] with what waits there; how many there was no room for. */
internal fun MessagingSource.compose(context: android.content.Context, channelId: String, text: String, files: List<AttachmentPreview>): Int {
    if (text.isNotEmpty()) {
        val draft = drafts.text.value[channelId].orEmpty()
        drafts.change(channelId, if (draft.isBlank()) text else "$text\n\n$draft")
    }
    composing.value = channelId
    if (files.isEmpty()) return 0
    val waiting = attachmentDraft(channelId) ?: return files.size
    val taken = files.take((MAX_MESSAGING_FILES - waiting.items.value.size).coerceAtLeast(0))
    waiting.add(context, emptyList(), staged = taken)
    return files.size - taken.size
}

/** The words shared with [conversation]'s agent, into its draft; held on disk until they are there, however often the chat is left meanwhile. */
@Composable
internal fun SharedWords(session: AgentSession, conversation: Conversation) {
    val words by session.sharedWords.text.collectAsStateWithLifecycle()
    val here = words[conversation.agentId] ?: return
    LaunchedEffect(conversation, here) {
        conversation.putInDraft(here) {
            if (session.sharedWords.text.value[conversation.agentId] == here) session.sharedWords.change(conversation.agentId, "")
        }
    }
}

/** The files shared with the agent whose page [entry] is, for its composer, which holds them as it holds picked ones. */
@Composable
internal fun rememberSharedIn(entry: NavBackStackEntry): SharedIn? {
    val waiting by SharedInbox.forAgent.collectAsStateWithLifecycle()
    val here = waiting?.takeIf { it.entryId == entry.id } ?: return null
    return remember(here) {
        SharedIn(here.files) { leftOut ->
            if (SharedInbox.forAgent.compareAndSet(here, null)) {
                SharedInbox.say(here.problems, here.leftOut + leftOut, MAX_IMAGES_PER_MESSAGE)
            }
        }
    }
}

/** Back from the chat a share opened goes to the app it came from. Said before the page's own, which come first. */
@Composable
internal fun ShareBack(nav: NavHostController, entry: NavBackStackEntry) {
    val returning by SharedInbox.returning.collectAsStateWithLifecycle()
    val activity = LocalActivity.current
    BackHandler(enabled = returning == entry.id && activity != null && LocalPageActive.current) {
        SharedInbox.returning.value = null
        nav.popBackStack()
        activity?.moveTaskToBack(true)
    }
}
