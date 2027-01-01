package com.slopus.happy.ui.shares

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.HappyShareRole
import com.slopus.happy.agent.HappyUrls
import com.slopus.happy.messaging.MessagingSource
import com.slopus.happy.messaging.PendingForward
import com.slopus.happy.shares.PeopleItem
import com.slopus.happy.shares.ShareWay
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.Toast
import com.slopus.happy.ui.components.TrackOverlay
import com.slopus.happy.ui.connection.shareLink
import com.slopus.happy.ui.home.copyToClipboard
import com.slopus.happy.ui.messaging.PageWork
import com.slopus.happy.ui.picker.ChatDestination
import com.slopus.happy.ui.picker.ChatPickerBody
import com.slopus.happy.ui.picker.ChatPickerContent
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.delay
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flowOf

/** What choosing a chat in the share sheet does there; nothing is sent from the sheet. */
@Immutable
sealed interface ShareChoice {
    /** Share: the link goes at the end of the chat's draft. */
    data object AppendLink : ShareChoice

    /** Forward: [forward] waits over the chat's composer, for its next send. */
    data class Attach(val forward: PendingForward) : ShareChoice
}

/**
 * Something the share sheet shares: what [link] names on the open connection (null: it has none), under [title].
 * [role] says what an agent is (`?as=`); [choice], what a chat chosen gets of it.
 */
@Immutable
data class Shareable(val link: HappyLink?, val title: String, val role: HappyShareRole? = null, val choice: ShareChoice = ShareChoice.AppendLink) {
    val forward: PendingForward? get() = (choice as? ShareChoice.Attach)?.forward

    companion object {
        /** The message [forward] holds, to forward; [linked], its own link is offered too. */
        fun forward(forward: PendingForward, linked: Boolean): Shareable = Shareable(forward.source.link.takeIf { linked }, "", choice = ShareChoice.Attach(forward))
    }
}

/**
 * The one share sheet of an account's stack ([LocalShareSheet]): every Share in the app opens it
 * with what it shares, and nothing else (Steve, 2026-12-23: "share and then opens modal with
 * ability to copy link or to send to a chat"). The same on every client: "Share <name>", then
 * Copy link (copied, said briefly, never shown) and Share (the system's sheet), then the person's
 * chats under a search ([rememberShareChats], whichever Share opened it). The chat picked opens with
 * `[Title](link)` at the end of its draft ([sendLinkTo]). The link is [shareLink]: on a Happy Cloud
 * server its web app link, elsewhere link.happy.page; a settings page is its own
 * `happy://settings/<page>`. Forward opens the same sheet, titled "Forward message": what it does
 * differently is its [ShareChoice] alone.
 *
 * A tab folder and a private document are not sent anywhere: Share on one,
 * wherever it is pressed, gives people the thing itself ([ShareWay],
 * [SharePeopleSheet]).
 */
@Stable
class ShareSheet internal constructor(
    private val graph: AppGraph?,
    private val connectionId: String?,
    private val nav: NavHostController?,
    /** A fixture's own link, chats and pick, where no connection is open. */
    private val fixedLink: ((Shareable) -> String?)? = null,
    internal val fixedChats: ChatPickerContent? = null,
    private val fixedPick: ((Shareable, ChatDestination) -> Unit)? = null,
    /** In the saved state while a forward is up, where the message waits on disk ([MessagingSource.PICKING]): it comes back once the process does. */
    private val forwarding: MutableState<String?> = mutableStateOf(null),
    /** A test's own session, where no graph holds one. */
    private val fixedSession: AgentSession? = null,
) {
    internal var shown by mutableStateOf<Shareable?>(null)

    /** What Share does with [shareable] here ([ShareWay]), as it changes: a document made private, a server that shares folders. */
    internal fun ways(shareable: Shareable): kotlinx.coroutines.flow.Flow<ShareWay> {
        val session = session ?: return flowOf(ShareWay.SendTo)
        return combine(session.catalog, session.sidebarFolderSharesAvailable, session.sharesAvailable, session.privateDocumentSharesAvailable) { catalog, folders, shares, documents ->
            way(shareable, catalog, folders && shares, documents)
        }.distinctUntilChanged()
    }

    /** What Share does with [shareable] now. */
    internal fun way(shareable: Shareable): ShareWay {
        val session = session ?: return ShareWay.SendTo
        return way(shareable, session.catalog.value, session.sidebarFolderSharesAvailable.value && session.sharesAvailable.value, session.privateDocumentSharesAvailable.value)
    }

    private fun way(shareable: Shareable, catalog: com.slopus.happy.agent.AgentCatalog, folders: Boolean, documents: Boolean): ShareWay {
        if (shareable.forward != null) return ShareWay.SendTo
        val agentId = (shareable.link as? HappyLink.Reference)?.takeIf { it.kind == com.slopus.happy.agent.HappyReferenceKind.Agent }?.id
        return ShareWay.of(shareable.link, agentId?.let(catalog::privateDocument), catalog.userId, folders, documents)
    }

    fun open(shareable: Shareable) {
        if (way(shareable) == ShareWay.Nowhere) return
        shareable.forward?.let { forward ->
            session?.messaging?.drafts?.forward(MessagingSource.PICKING, forward)
            forwarding.value = saved(linked = shareable.link != null)
        }
        shown = shareable
    }

    internal fun close() {
        if (shown?.forward != null) {
            session?.messaging?.drafts?.forward(MessagingSource.PICKING, null)
            forwarding.value = null
        }
        shown = null
    }

    /** The forward that was up when the process went, up again. */
    internal suspend fun restore() {
        val was = forwarding.value ?: return
        if (shown != null) return
        val linked = listOf(true, false).firstOrNull { saved(it) == was }
        val forward = if (linked == null) null else session?.messaging?.drafts?.forwardTo(MessagingSource.PICKING)
        if (shown != null) return
        if (forward == null || linked == null) forwarding.value = null else shown = Shareable.forward(forward, linked)
    }

    private fun saved(linked: Boolean) = "${connectionId.orEmpty()}|$linked"

    /** What leaves the app for [shareable]: its share link, or a settings page's own Happy link; null where there is none. */
    fun linkOf(shareable: Shareable): String? = fixedLink?.let { return it(shareable) } ?: graph?.let { Companion.linkOf(it, connectionId, shareable) }

    internal val session: AgentSession? get() = fixedSession ?: connectionId?.let { graph?.agentSessions?.session(it) }

    /** Whether the sheet lists chats for [shareable]: it has a [link], or is a message to forward, and there are a stack and a chat to put it in. */
    internal fun sends(shareable: Shareable, link: String?, session: AgentSession?): Boolean = when {
        shareable.forward == null && link == null -> false
        fixedChats != null -> true
        nav == null || connectionId == null || session == null -> false
        else -> if (shareable.forward != null) session.messaging != null else canSendTo(session)
    }

    /** [destination] opened with [shareable]'s [link] at the end of its draft, or its message over its composer; null when done, else what to say. */
    internal suspend fun send(context: android.content.Context, shareable: Shareable, link: String?, session: AgentSession?, destination: ChatDestination): String? {
        fixedPick?.let { pick -> pick(shareable, destination); return null }
        val nav = nav ?: return null
        val id = connectionId ?: return null
        session ?: return null
        return when (val choice = shareable.choice) {
            is ShareChoice.Attach -> forwardTo(session, nav, id, choice.forward, destination).let { null }
            ShareChoice.AppendLink -> link?.let { sendLinkTo(context, session, nav, id, message(shareable.title, it), destination) }
        }
    }

    companion object {
        fun linkOf(graph: AppGraph, connectionId: String?, shareable: Shareable): String? {
            val link = shareable.link ?: return null
            if (link is HappyLink.Settings) return runCatching { HappyUrls.format(link) }.getOrNull()
            return connectionId?.let { shareLink(graph, it, link, shareable.role?.takeIf { link is HappyLink.Reference && link.kind == com.slopus.happy.agent.HappyReferenceKind.Agent }) }
        }

        /** What a link the app wrote ([shareLink]) shares, read back from it, under [title]; null for any other address. */
        fun shareableOf(link: String, title: String): Shareable? {
            val target = com.slopus.happy.references.HappyReferences.target(link) ?: return null
            return Shareable(target.link, title, com.slopus.happy.agent.HappyShareLinks.parse(link)?.role)
        }

        /** What Send to… puts at the end of a chat's draft: the link under the item's title. */
        fun message(title: String, link: String): String {
            val label = title.lineSequence().firstOrNull().orEmpty().trim().take(80)
                .replace("\\", "\\\\").replace("[", "\\[").replace("]", "\\]")
            return if (label.isEmpty()) link else "[$label]($link)"
        }
    }
}

/**
 * What the page on screen is, for its bar's Share (`StackHeader`, `PlaceScaffold`): a Surface, a
 * settings page. Null for a page with no link of its own, which shows no Share there.
 */
val LocalPageShare = staticCompositionLocalOf<Shareable?> { null }

/** [content] as a page whose bar shares [shareable]. */
@Composable
fun ProvidePageShare(shareable: Shareable?, content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalPageShare provides shareable, content = content)
}

/** This stack's share sheet; null outside an account's stack, where nothing is shared. */
val LocalShareSheet = staticCompositionLocalOf<ShareSheet?> { null }

/** The stack's [ShareSheet] for [connectionId], whose chats open on [nav], and the sheet while it is up. */
@Composable
fun rememberShareSheet(graph: AppGraph, connectionId: String?, nav: NavHostController? = null): ShareSheet {
    val forwarding = rememberSaveable { mutableStateOf<String?>(null) }
    val sheet = remember(graph, connectionId, nav) { ShareSheet(graph, connectionId, nav, forwarding = forwarding) }
    LaunchedEffect(sheet) { sheet.restore() }
    ShareSheetHost(sheet)
    return sheet
}

object ShareSheetTags {
    const val SHEET = "shareSheet"
    const val TITLE = "shareSheet.title"
    const val COPY = "shareSheet.copy"
    const val SYSTEM = "shareSheet.system"
}

/** What Share does with [shareable] on this stack ([ShareSheet.ways]); Nowhere outside one, where no Share is drawn. */
@Composable
internal fun rememberShareWay(shareable: Shareable?): ShareWay {
    val sheet = LocalShareSheet.current
    if (sheet == null || shareable == null) return ShareWay.Nowhere
    return remember(sheet, shareable.link, shareable.choice) { sheet.ways(shareable) }.collectAsStateWithLifecycle(remember(sheet, shareable.link, shareable.choice) { sheet.way(shareable) }).value
}

/** [sheet] while it is up: for a folder or a private document the people sheet, for anything else Send to…. */
@Composable
fun ShareSheetHost(sheet: ShareSheet) {
    val shown = sheet.shown ?: return
    val way = remember(sheet, shown) { sheet.way(shown) }
    val session = sheet.session
    if (way is ShareWay.People && session != null) SessionPeopleSheet(session, way.item, shown.title, sheet::close)
    else ShareSheetModal(sheet, shown, sheet::close)
}

/** [SharePeopleSheet] on [session]'s server. */
@Composable
private fun SessionPeopleSheet(session: AgentSession, item: PeopleItem, name: String, close: () -> Unit) {
    val people by session.people.collectAsStateWithLifecycle()
    val lists by session.sharePeopleAvailable.collectAsStateWithLifecycle()
    SharePeopleSheet(
        item, name, remember(people) { people.values.toList() }, session.catalog.collectAsStateWithLifecycle().value.userId,
        read = if (lists) ({ session.shares.people(item) }) else null,
        onShare = { userIds -> session.shares.share(item, userIds) },
        onRemove = { userId -> if (item is PeopleItem.Document) session.shares.remove(item, userId) },
        onDismiss = close,
    )
}

/**
 * The share sheet on [shown], up: the stack's own ([ShareSheetHost]), or a window's of its own (a
 * Space's), which the stack's can't draw over.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ShareSheetModal(sheet: ShareSheet, shown: Shareable, close: () -> Unit) {
    val context = LocalContext.current
    val haptics = LocalHapticFeedback.current
    val colors = HappyTheme.colors
    val session = remember(shown) { sheet.session }
    val link = remember(shown) { sheet.linkOf(shown) }
    val sends = remember(shown, link, session) { sheet.sends(shown, link, session) }
    val chats = sheet.fixedChats ?: session?.takeIf { sends }?.let { rememberShareChats(it, forwards = shown.forward != null) }
    val state = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()
    val work = remember(scope) { PageWork(scope) }
    var working by remember(shown) { mutableStateOf<ChatDestination?>(null) }
    var copied by remember(shown) { mutableStateOf(false) }
    LaunchedEffect(copied) {
        if (copied) {
            delay(1500)
            copied = false
        }
    }
    TrackOverlay(true, close)
    ModalBottomSheet(onDismissRequest = close, sheetState = state, containerColor = colors.surface, modifier = Modifier.testTag(ShareSheetTags.SHEET)) {
        Box(if (chats != null) Modifier.fillMaxSize() else Modifier.fillMaxWidth()) {
            Column(Modifier.fillMaxWidth().navigationBarsPadding()) {
                Text(
                    if (shown.forward != null) stringResource(R.string.messaging_forward_title)
                    else shown.title.lineSequence().firstOrNull()?.trim()?.ifEmpty { null }?.let { stringResource(R.string.share_sheet_title, it) }
                        ?: stringResource(R.string.share_sheet_share),
                    style = happyTextStyle(fontSize = 17, lineHeight = 22, weight = FontWeight.SemiBold),
                    color = colors.text,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(horizontal = 24.dp).padding(bottom = 12.dp).testTag(ShareSheetTags.TITLE),
                )
                if (link == null && shown.forward == null) {
                    Text(stringResource(R.string.share_sheet_no_link), color = colors.textSecondary, modifier = Modifier.padding(horizontal = 24.dp).padding(bottom = 24.dp))
                } else if (link != null) {
                    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        ShareAction(
                            if (copied) Ionicon.Checkmark else Ionicon.LinkOutline,
                            stringResource(if (copied) R.string.common_copied else R.string.share_sheet_copy_link),
                            ShareSheetTags.COPY,
                        ) {
                            if (copyToClipboard(context, link)) {
                                haptics.performHapticFeedback(HapticFeedbackType.Confirm)
                                copied = true
                            }
                        }
                        ShareAction(Ionicon.Share, stringResource(R.string.media_export_share), ShareSheetTags.SYSTEM) {
                            close()
                            shareLinkSheet(context, link, shown.title)
                        }
                    }
                }
                if (chats != null && sends) {
                    ChatPickerBody(
                        chats,
                        onPick = { destination ->
                            working = destination
                            work.run(context) {
                                val notice = sheet.send(context, shown, link, session, destination)
                                working = null
                                if (notice == null) close() else work.notice = notice
                            }
                        },
                        modifier = Modifier.fillMaxWidth().weight(1f).padding(top = 8.dp),
                        working = working.takeIf { work.busy },
                    )
                } else {
                    Spacer(Modifier.height(16.dp))
                }
            }
            Toast(work.notice, { work.notice = null })
        }
    }
}

/** One of the sheet's actions: its glyph in a 56 round, its words under it. */
@Composable
private fun ShareAction(glyph: Ionicon, label: String, tag: String, onClick: () -> Unit) {
    val colors = HappyTheme.colors
    Column(
        Modifier.width(80.dp).clip(RoundedCornerShape(12.dp)).clickable(onClick = onClick).padding(vertical = 8.dp).testTag(tag),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(Modifier.size(56.dp).clip(CircleShape).background(colors.surfaceHigh), contentAlignment = Alignment.Center) {
            Icon(glyph, 24.dp, colors.text)
        }
        Text(
            label,
            style = happyTextStyle(fontSize = 13, lineHeight = 18),
            color = colors.text,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(top = 6.dp),
        )
    }
}

object ShareButtonTags {
    const val BUTTON = "share.button"
}

/** The bar's Share (the share glyph): opens the stack's share sheet on [shareable]; nothing outside an account's stack, or where it isn't shared ([ShareWay.Nowhere]). */
@Composable
fun ShareButton(shareable: Shareable, modifier: Modifier = Modifier) {
    val sheet = LocalShareSheet.current ?: return
    if (rememberShareWay(shareable) == ShareWay.Nowhere) return
    androidx.compose.material3.IconButton(onClick = { sheet.open(shareable) }, modifier = modifier.testTag(ShareButtonTags.BUTTON)) {
        Icon(Ionicon.Share, 24.dp, androidx.compose.material3.LocalContentColor.current, contentDescription = stringResource(R.string.share_sheet_share))
    }
}

/** [content] as settings page [page] (`happy://settings/<page>`), whose bar's Share sends that link; null for none. */
@Composable
fun SettingsPageShare(page: String?, content: @Composable () -> Unit) {
    val title = stringResource(R.string.share_kind_settings)
    val shareable = remember(page, title) { page?.let { Shareable(HappyLink.Settings(it), title) } }
    ProvidePageShare(shareable, content)
}
