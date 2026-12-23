package com.slopus.happy.ui.share

import androidx.activity.compose.BackHandler
import androidx.annotation.StringRes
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
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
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
import com.slopus.happy.connection.ServerAccess
import com.slopus.happy.conversation.Conversation
import com.slopus.happy.messaging.MAX_MESSAGING_FILES
import com.slopus.happy.messaging.MESSAGING_FILE_LIMIT
import com.slopus.happy.messaging.MESSAGING_PHOTO_LIMIT
import com.slopus.happy.messaging.MessagingSource
import com.slopus.happy.model.isArchived
import com.slopus.happy.share.IncomingShare
import com.slopus.happy.share.NotTaken
import com.slopus.happy.share.Placed
import com.slopus.happy.share.ShareReport
import com.slopus.happy.share.ShareTargets
import com.slopus.happy.share.SharedContent
import com.slopus.happy.share.SharedForChat
import com.slopus.happy.share.SharedInbox
import com.slopus.happy.text.plural
import com.slopus.happy.ui.LocalAccountSwitcher
import com.slopus.happy.ui.attachments.ImagePicker
import com.slopus.happy.ui.attachments.canUseAttachments
import com.slopus.happy.ui.chat.SessionRoute
import com.slopus.happy.ui.chat.shownSessionId
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.Avatar
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.HappyDropdownMenu
import com.slopus.happy.ui.components.HappyMenuItem
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.LocalOverlays
import com.slopus.happy.ui.components.LocalPageActive
import com.slopus.happy.ui.connection.LocalAgentPictures
import com.slopus.happy.ui.connection.LocalCloudWaitlist
import com.slopus.happy.ui.conversation.SharedIn
import com.slopus.happy.ui.conversation.openConversation
import com.slopus.happy.ui.home.AccountAvatarButton
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuSpec
import com.slopus.happy.ui.home.HomeServices
import com.slopus.happy.ui.home.rememberAccountMenu
import com.slopus.happy.ui.messaging.WorkHolder
import com.slopus.happy.ui.messaging.openChannel
import com.slopus.happy.ui.page
import com.slopus.happy.ui.picker.ChatDestination
import com.slopus.happy.ui.picker.ChatPickerKinds
import com.slopus.happy.ui.picker.ChatPickerScreen
import com.slopus.happy.ui.picker.rememberChatPickerContent
import com.slopus.happy.ui.picker.rememberSessionPickerContent
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import java.io.File

/** Where what another app shared goes: the chat picker over the chats of [connectionId], a server, a paired computer or a Happy CLI account. */
@Serializable data class ShareRoute(val connectionId: String)

object ShareTags {
    const val SERVER = "share.server"
    fun server(id: String) = "share.server.$id"
}

fun NavGraphBuilder.shareRoutes(graph: AppGraph, nav: NavHostController) {
    page<ShareRoute> { entry -> SharePage(graph, nav, entry, entry.toRoute<ShareRoute>().connectionId) }
    page<com.slopus.happy.ui.shares.SendToRoute> { entry -> com.slopus.happy.ui.shares.SendToPage(graph, nav, entry.toRoute()) }
}

/**
 * Takes [SharedInbox]'s share once there is somewhere for it: the picker
 * opens over the stack as soon as the open connection's home may show, and a
 * share held through signing in or setting up opens there then. A Happy CLI
 * account is a place like any other. It also says what a share can't do,
 * over whatever is up.
 */
@Composable
internal fun ShareEffect(graph: AppGraph, nav: NavHostController, open: OpenAccount, opened: AgentConnection?, onboarding: AgentSession?) {
    val share by SharedInbox.pending.collectAsStateWithLifecycle()
    val flow = onboarding?.onboarding?.flow?.collectAsStateWithLifecycle()?.value
    val overlays = LocalOverlays.current
    val usable = if (open is OpenAccount.Happy) open.id else opened?.takeIf { it.takesShares }?.id
    val ready = usable != null && (flow == null || !flow.covered && !flow.stepping)
    LaunchedEffect(share?.id, usable, ready) {
        val incoming = share ?: return@LaunchedEffect
        if (usable == null || !ready) return@LaunchedEffect
        overlays?.clear()
        if (SharedInbox.pending.value === incoming) nav.navigate(ShareRoute(usable)) { popUpTo<ShareRoute> { inclusive = true } }
    }
    ShareAlerts(share, signedOut = usable == null && opened?.awaitsSetup != true && opened?.needsKeptCloudProfile != true) {
        if (nav.currentBackStackEntry?.destination?.hasRoute<ShareRoute>() == true) nav.popBackStack()
    }
}

/** Signed in, let in and set up: its chats can be shared to. */
internal val AgentConnection.takesShares: Boolean get() = !revoked && !signInRequired && !waitlisted && !awaitsSetup && !needsKeptCloudProfile && access == ServerAccess.Active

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

private fun shareProblems(problems: List<StagingProblem>, resources: android.content.res.Resources, fileLimit: Long? = null): String = problems.joinToString("\n") { problem ->
    when (problem) {
        is StagingProblem.TooLarge -> resources.getString(R.string.image_upload_file_too_large_message, problem.name, ((fileLimit ?: if (problem.photo) MESSAGING_PHOTO_LIMIT else MESSAGING_FILE_LIMIT) / 1024 / 1024).toInt())
        is StagingProblem.Unreadable -> resources.getString(R.string.attach_unreadable_message, problem.name)
    }
}

internal fun shareReport(report: ShareReport, resources: android.content.res.Resources): String = listOfNotNull(
    shareProblems(report.problems, resources, report.fileLimit).ifEmpty { null },
    report.notTaken.joinToString("\n") { file ->
        val why = when (file.takes) {
            NotTaken.Takes.Words -> R.string.share_not_taken_words
            NotTaken.Takes.Pictures -> R.string.share_not_taken_pictures
            NotTaken.Takes.SomeFiles -> R.string.share_not_taken
        }
        resources.getString(why, file.name)
    }.ifEmpty { null },
    if (report.leftOut > 0) resources.plural(R.plurals.share_left_out, report.leftOut, report.leftOut, report.limit) else null,
).joinToString("\n")

/**
 * The chat picker for a share ("Send to…"), up at once while it is still
 * being copied; the chat tapped spins until it is. The chat then opens with
 * everything in its own composer and nothing sent. A direct target from the
 * system's sheet is that same tap, on a chat this connection really has, and
 * otherwise nothing. The other places signed in to are behind the open one's
 * picture in the bar. Back gives the share up, to the app it came from.
 */
@Composable
private fun SharePage(graph: AppGraph, nav: NavHostController, entry: NavBackStackEntry, connectionId: String) {
    val waiting by SharedInbox.pending.collectAsStateWithLifecycle()
    // Held as the page leaves, so it goes as it was.
    val held = remember { arrayOfNulls<IncomingShare>(1) }
    val share = waiting?.also { held[0] = it } ?: held[0]
    val cli = remember(connectionId) { graph.accountStore.registry.value.entry(connectionId) != null }
    val session = remember(connectionId) { if (cli) null else graph.agentSessions.session(connectionId) }
    val gone = session == null && !cli
    LaunchedEffect(waiting, gone) {
        // Come back to with nothing to share (Back from a page over it, a restored stack).
        if ((waiting == null || gone) && nav.currentBackStackEntry === entry) nav.popBackStack()
    }
    if (share == null) return
    if (session != null) ServerSharePage(graph, nav, connectionId, session, share) else if (cli) CliSharePage(graph, nav, connectionId, share)
}

/** Gives [share] up, to the app it came from. */
@Composable
private fun rememberGiveUp(nav: NavHostController, share: IncomingShare): () -> Unit {
    val activity = LocalActivity.current
    return remember(nav, share, activity) {
        {
            nav.popBackStack()
            SharedInbox.giveUp(share)
            activity?.moveTaskToBack(true)
            Unit
        }
    }
}

/** On a server or a paired computer: its channels, people and agents. */
@Composable
private fun ServerSharePage(graph: AppGraph, nav: NavHostController, connectionId: String, session: AgentSession, share: IncomingShare) {
    val context = LocalContext.current
    val source = session.messaging
    val permissions by session.permissions.collectAsStateWithLifecycle()
    val messaging = source != null && (!share.hasFiles || source.files != null)
    val agents = permissions.allows(Permission.CONTENT_WRITE)
    val content = rememberChatPickerContent(session, if (!messaging) ChatPickerKinds.Agents else if (agents) ChatPickerKinds.MessagingAndAgents else ChatPickerKinds.Messaging)
    val work = viewModel(key = "share") { WorkHolder() }.work
    var working by remember { mutableStateOf<ChatDestination?>(null) }
    val giveUp = rememberGiveUp(nav, share)
    val notKept = stringResource(R.string.share_not_kept)
    val pick: (ChatDestination) -> Unit = { destination ->
        working = destination
        work.run(context) {
            val shared = share.content.await()
            // ShareAlerts says so.
            if (shared.isEmpty) return@run
            when (destination) {
                is ChatDestination.Agent -> {
                    val staged = withContext(Dispatchers.IO) { forAgent(shared.files, AttachmentStaging(File(share.directory, "photos")) { File(android.net.Uri.parse(it.uri).path!!).inputStream() }) }
                    when (SharedInbox.place(share) { shared.text.isEmpty() || session.sharedWords.prepend(destination.agentId, shared.text) }) {
                        Placed.Landed -> if (!SharedInbox.taken(share)) return@run
                        Placed.Refused, Placed.Failed -> return@run run { work.notice = notKept }
                        Placed.Elsewhere -> return@run
                    }
                    // Nothing suspends from here on: the page goes as the share is taken.
                    nav.popBackStack()
                    nav.openConversation(connectionId, destination.agentId)
                    val id = nav.currentBackStackEntry?.id ?: return@run
                    SharedInbox.forChat.value = SharedForChat(id, staged.attachments, ShareReport(shared.problems + staged.problems, shared.leftOut, MAX_IMAGES_PER_MESSAGE))
                    SharedInbox.returning.value = id
                }
                else -> {
                    val channelId = if (destination is ChatDestination.Channel) destination.channelId else source!!.openDm(listOf((destination as ChatDestination.Person).userId)).id
                    when (SharedInbox.place(share) { shared.text.isEmpty() || source!!.drafts.prepend(channelId, shared.text) }) {
                        Placed.Landed -> if (!SharedInbox.taken(share)) return@run
                        Placed.Refused, Placed.Failed -> return@run run { work.notice = notKept }
                        Placed.Elsewhere -> return@run
                    }
                    val leftOut = source!!.compose(context, channelId, shared.files) + shared.leftOut
                    nav.popBackStack()
                    nav.openChannel(connectionId, channelId)
                    SharedInbox.returning.value = nav.currentBackStackEntry?.id
                    SharedInbox.say(ShareReport(shared.problems, leftOut, MAX_MESSAGING_FILES))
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
            actions = { SharePlaces(graph) },
        )
    }
}

/**
 * On a Happy CLI account: its sessions. The one tapped opens with the words
 * over its draft and the files in its composer, as far as the session takes
 * them ([AttachAccepts.relay], the attachment sheet's own rule); what it
 * doesn't is said. A share it takes nothing of stays here, for another, and
 * so does one whose session was archived or went meanwhile, or whose words
 * could not be stored.
 */
@Composable
private fun CliSharePage(graph: AppGraph, nav: NavHostController, accountId: String, share: IncomingShare) {
    val context = LocalContext.current
    val home = remember(graph) { HomeServices.of(graph) }
    val work = viewModel(key = "share") { WorkHolder() }.work
    var working by remember { mutableStateOf<ChatDestination?>(null) }
    val giveUp = rememberGiveUp(nav, share)
    val noLonger = stringResource(R.string.share_target_gone)
    val notKept = stringResource(R.string.share_not_kept)
    val pick: (ChatDestination) -> Unit = pick@{ destination ->
        val sessionId = (destination as? ChatDestination.Session)?.sessionId ?: return@pick
        working = destination
        work.run(context) {
            fun here() = home.session(sessionId)?.takeIf { !it.isArchived(home.archiver.archiving.value) && graph.openAccount.value.id == accountId }
            val shared = share.content.await()
            // ShareAlerts says so.
            if (shared.isEmpty) return@run
            val metadata = (here() ?: return@run run { work.notice = noLonger }).metadata
            val accepts = AttachAccepts.relay(metadata, canUseAttachments(metadata))
            val (staged, notTaken) = withContext(Dispatchers.IO) { forSession(shared.files, accepts, AttachmentStaging(File(share.directory, "photos")) { File(android.net.Uri.parse(it.uri).path!!).inputStream() }) }
            val report = ShareReport(shared.problems + staged.problems, shared.leftOut, accepts.maxItems, notTaken, accepts.maxFileBytes)
            if (shared.text.isEmpty() && staged.attachments.isEmpty()) return@run SharedInbox.say(report)
            val account = graph.account.value
            if (here() == null || account == null) return@run run { work.notice = noLonger }
            when (SharedInbox.place(share) { shared.text.isEmpty() || account.composer.prepend(sessionId, shared.text) }) {
                Placed.Landed -> if (!SharedInbox.taken(share)) return@run
                Placed.Refused -> return@run run { work.notice = noLonger }
                Placed.Failed -> return@run run { work.notice = notKept }
                Placed.Elsewhere -> return@run
            }
            // Nothing suspends from here on: the page goes as the share is taken.
            nav.popBackStack()
            // The chat it was shared from may be the one right under the picker.
            val under = nav.currentBackStackEntry?.takeIf { it.destination.hasRoute<SessionRoute>() }?.shownSessionId()
            if (under != sessionId) nav.navigate(SessionRoute(sessionId))
            val id = nav.currentBackStackEntry?.id ?: return@run
            SharedInbox.forChat.value = SharedForChat(id, staged.attachments, report)
            SharedInbox.returning.value = id
        }
    }
    BackHandler(onBack = giveUp)
    ChatPickerScreen(
        title = stringResource(R.string.share_title),
        content = rememberSessionPickerContent(home),
        working = working.takeIf { work.busy },
        notice = work.notice,
        onNoticeClosed = { work.notice = null },
        onPick = pick,
        onBack = giveUp,
        actions = { SharePlaces(graph) },
    )
}

@Composable
private fun RowScope.SharePlaces(graph: AppGraph) {
    val switcher = LocalAccountSwitcher.current
    ShareServers(rememberAccountMenu(graph), rememberUnusable(graph), switcher?.let { { id: String -> it.fromHome(id) } })
}

/** Why each place that can't be shared to as it is can't be, by its account: what there is to do about it, or that its computer doesn't answer. */
@Composable
private fun rememberUnusable(graph: AppGraph): Map<String, String> {
    val connections by graph.agentConnections.accounts.collectAsStateWithLifecycle()
    val unreachable by graph.agentSessions.unreachable.collectAsStateWithLifecycle()
    val registry by graph.accountStore.registry.collectAsStateWithLifecycle()
    val unreadable by graph.accountStore.unreadable.collectAsStateWithLifecycle()
    val resources = LocalResources.current
    return remember(connections, unreachable, registry, unreadable, resources) {
        val agents = connections.mapNotNull { connection -> connection.unusable(connection.id in unreachable)?.let { connection.id to resources.getString(it) } }
        val cli = registry.entries.filter { !it.serverConfirmed && unreadable.readable(it) }.map { it.id to resources.getString(R.string.team_server_sign_in_again) }
        (agents + cli).toMap()
    }
}

/** Why it can't be shared to as it is, null when it can. A server that gives no answer isn't said to be down: only a computer may just be asleep. */
@StringRes
internal fun AgentConnection.unusable(unreachable: Boolean): Int? = when {
    revoked -> R.string.agent_settings_revoked
    profileRequired || needsKeptCloudProfile -> R.string.team_server_profile_required
    signInRequired -> R.string.team_server_sign_in_again
    access == ServerAccess.Waitlisted -> R.string.cloud_account_waitlist_row
    access == ServerAccess.Banned -> R.string.cloud_banned_title
    awaitsSetup -> R.string.pairing_setup_title
    unreachable && server == null -> R.string.workspace_unreachable
    else -> null
}

/**
 * The open place's picture at the picker's end, and behind it every place
 * this phone is signed in to, servers, paired computers and Happy CLI
 * accounts alike; nothing with no other. One that can't be used as it is
 * says why ([unusable]) and still opens, on what there is to do about it.
 */
@Composable
internal fun RowScope.ShareServers(menu: AccountMenu, unusable: Map<String, String>, onSwitch: ((String) -> Unit)?) {
    if (menu.entries.size + menu.waitlisted.size < 2 || onSwitch == null) return
    var expanded by remember { mutableStateOf(false) }
    val waitlist = LocalCloudWaitlist.current
    val attention = HappyTheme.colors.textDestructive
    Box {
        AccountAvatarButton(menu, stringResource(R.string.account_menu_title), ShareTags.SERVER) { expanded = true }
        HappyDropdownMenu(expanded, { expanded = false }) {
            (menu.entries + menu.waitlisted).forEach { place ->
                val kind = stringResource(if (place.agent) R.string.account_kind_agent else R.string.account_kind_cli)
                val name = place.name ?: kind
                val waits = menu.waitlisted.any { it.id == place.id }
                // Why not, before anything else; a Happy CLI account says what it is, its name being the person's own.
                val detail = unusable[place.id] ?: place.detail ?: kind.takeIf { !place.agent && place.name != null }
                HappyMenuItem(
                    name,
                    labelMaxLines = 2,
                    supporting = detail,
                    supportingMaxLines = if (place.id in unusable) 3 else 1,
                    leading = { Avatar(place.seed, AccountMenuSpec.rowAvatar, imageUri = place.imageUrl, thumbhash = place.thumbhash, animated = false) },
                    trailing = if ((place.id in unusable || place.attention) && !place.active) {
                        { Icon(Ionicon.AlertCircleOutline, AccountMenuSpec.attentionIcon, attention) }
                    } else {
                        null
                    },
                    selected = place.active,
                    modifier = Modifier
                        .semantics { contentDescription = listOfNotNull(name, kind, detail).distinct().joinToString(", ") }
                        .testTag(ShareTags.server(place.id)),
                    onClick = {
                        expanded = false
                        if (waits) waitlist?.invoke(place.id) else if (!place.active) onSwitch(place.id)
                    },
                )
            }
        }
    }
}

/**
 * [files] as a Happy CLI session's composer sends them, in order, by what it
 * [accepts]: a photo re-encoded as a picked one is, anything else as it is;
 * and those it never takes, whatever their size.
 */
internal fun forSession(files: List<AttachmentPreview>, accepts: AttachAccepts, staging: AttachmentStaging): Pair<Staged, List<NotTaken>> {
    val takes = when {
        accepts.videos || accepts.files -> NotTaken.Takes.SomeFiles
        accepts.photos -> NotTaken.Takes.Pictures
        else -> NotTaken.Takes.Words
    }
    val ready = ArrayList<AttachmentPreview>()
    val problems = ArrayList<StagingProblem>()
    val notTaken = ArrayList<NotTaken>()
    for (file in files) {
        val photo = file.mimeType.startsWith("image/")
        val taken = when {
            photo -> accepts.photos
            file.mimeType.startsWith("video/") -> accepts.videos && accepts.allowsType(file.mimeType)
            else -> accepts.files && accepts.allowsType(file.mimeType)
        }
        when {
            !taken -> notTaken += NotTaken(file.name, takes)
            // Re-encoded first: only what goes is held to the limit.
            photo -> staging.stage(listOf(PickedMedia(file.uri, PickedKind.Photo, file.name, file.mimeType)), accepts).let { ready += it.attachments; problems += it.problems }
            !accepts.fits(file.size) -> problems += StagingProblem.TooLarge(file.name, photo = false)
            else -> ready += file
        }
    }
    return Staged(ready, problems) to notTaken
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

/** Puts [files] with what waits in [channelId]'s composer; how many there was no room for. */
internal fun MessagingSource.compose(context: android.content.Context, channelId: String, files: List<AttachmentPreview>): Int {
    composing.value = channelId
    if (files.isEmpty()) return 0
    val waiting = attachmentDraft(channelId) ?: return files.size
    val taken = files.take((MAX_MESSAGING_FILES - waiting.items.value.size).coerceAtLeast(0))
    waiting.add(context, emptyList(), staged = taken)
    return files.size - taken.size
}

/**
 * The words shared with [conversation]'s agent, over its draft, and the links sent to it from the
 * share sheet, at its end; held on disk until they are there, however often the chat is left meanwhile.
 */
@Composable
internal fun SharedWords(session: AgentSession, conversation: Conversation) {
    val words by session.sharedWords.text.collectAsStateWithLifecycle()
    val links by session.sharedLinks.text.collectAsStateWithLifecycle()
    val here = words[conversation.agentId]
    val linked = links[conversation.agentId]
    if (here != null) LaunchedEffect(conversation, here) {
        conversation.putInDraft(here) {
            if (session.sharedWords.text.value[conversation.agentId] == here) session.sharedWords.change(conversation.agentId, "")
        }
    }
    if (linked != null) LaunchedEffect(conversation, linked) {
        conversation.appendToDraft(linked) {
            if (session.sharedLinks.text.value[conversation.agentId] == linked) session.sharedLinks.change(conversation.agentId, "")
        }
    }
}

/** The files shared with the chat whose page [entry] is, for its composer, which holds them as it holds picked ones. */
@Composable
internal fun rememberSharedIn(entry: NavBackStackEntry): SharedIn? {
    val waiting by SharedInbox.forChat.collectAsStateWithLifecycle()
    val here = waiting?.takeIf { it.entryId == entry.id } ?: return null
    return remember(here) {
        SharedIn(here.files) { leftOut ->
            if (SharedInbox.forChat.compareAndSet(here, null)) SharedInbox.say(here.report.copy(leftOut = here.report.leftOut + leftOut))
        }
    }
}

/** Puts [shared]'s files with the pictures waiting in a Happy CLI session's composer, once its session is [ready] to say it has [images]. */
@Composable
internal fun SharedImages(shared: SharedIn, images: ImagePicker?, ready: Boolean) {
    LaunchedEffect(shared, images, ready) {
        if (!ready) return@LaunchedEffect
        val taken = shared.files.take(images?.state?.remaining?.coerceAtLeast(0) ?: 0)
        images?.state?.images?.addAll(taken)
        shared.onTaken(shared.files.size - taken.size)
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
