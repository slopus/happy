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
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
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
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.HappyShareRole
import com.slopus.happy.agent.HappyUrls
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

/**
 * Something the share sheet shares: what [link] names on the open connection, under [title].
 * [role] says what an agent is (`?as=`).
 */
@Immutable
data class Shareable(val link: HappyLink, val title: String, val role: HappyShareRole? = null)

/**
 * The one share sheet of an account's stack ([LocalShareSheet]): every Share in the app opens it
 * with what it shares, and nothing else (Steve, 2026-12-23: "share and then opens modal with
 * ability to copy link or to send to a chat"). The same on every client: "Share <name>", then
 * Copy link (copied, said briefly, never shown) and Share… (the system's sheet), then the person's
 * chats under a search ([rememberShareChats], whichever Share opened it). The chat picked opens with
 * `[Title](link)` at the end of its draft ([sendLinkTo]). The link is [shareLink]: on a Happy Cloud
 * server its web app link, elsewhere link.happy.page; a settings page is its own
 * `happy://settings/<page>`.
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
) {
    internal var shown by mutableStateOf<Shareable?>(null)

    fun open(shareable: Shareable) {
        shown = shareable
    }

    /** What leaves the app for [shareable]: its share link, or a settings page's own Happy link; null where there is none. */
    fun linkOf(shareable: Shareable): String? = fixedLink?.let { return it(shareable) } ?: graph?.let { Companion.linkOf(it, connectionId, shareable) }

    internal val session: AgentSession? get() = connectionId?.let { graph?.agentSessions?.session(it) }

    /** Whether the sheet lists chats for [shareable]'s [link]: it has one, and a stack and a chat to put it in. */
    internal fun sends(link: String?, session: AgentSession?): Boolean =
        fixedChats != null || (link != null && nav != null && connectionId != null && session != null && canSendTo(session))

    /** [shareable]'s [link] put at the end of [destination]'s draft, opened; null when done, else what to say. */
    internal suspend fun send(context: android.content.Context, shareable: Shareable, link: String, session: AgentSession?, destination: ChatDestination): String? {
        fixedPick?.let { pick -> pick(shareable, destination); return null }
        val nav = nav ?: return null
        val id = connectionId ?: return null
        session ?: return null
        return sendLinkTo(context, session, nav, id, message(shareable.title, link), destination)
    }

    companion object {
        fun linkOf(graph: AppGraph, connectionId: String?, shareable: Shareable): String? {
            val link = shareable.link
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
    val sheet = remember(graph, connectionId, nav) { ShareSheet(graph, connectionId, nav) }
    ShareSheetHost(sheet)
    return sheet
}

object ShareSheetTags {
    const val SHEET = "shareSheet"
    const val TITLE = "shareSheet.title"
    const val COPY = "shareSheet.copy"
    const val SYSTEM = "shareSheet.system"
}

/** [sheet] while it is up. */
@Composable
fun ShareSheetHost(sheet: ShareSheet) {
    val shown = sheet.shown ?: return
    ShareSheetModal(sheet, shown) { sheet.shown = null }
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
    val sends = remember(shown, link, session) { sheet.sends(link, session) }
    val chats = sheet.fixedChats ?: session?.takeIf { sends }?.let { rememberShareChats(it) }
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
                    shown.title.lineSequence().firstOrNull()?.trim()?.ifEmpty { null }?.let { stringResource(R.string.share_sheet_title, it) }
                        ?: stringResource(R.string.share_sheet_share),
                    style = happyTextStyle(fontSize = 17, lineHeight = 22, weight = FontWeight.SemiBold),
                    color = colors.text,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(horizontal = 24.dp).padding(bottom = 12.dp).testTag(ShareSheetTags.TITLE),
                )
                if (link == null) {
                    Text(stringResource(R.string.share_sheet_no_link), color = colors.textSecondary, modifier = Modifier.padding(horizontal = 24.dp).padding(bottom = 24.dp))
                } else {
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
                        ShareAction(Ionicon.ShareOutline, stringResource(R.string.media_export_share), ShareSheetTags.SYSTEM) {
                            close()
                            shareLinkSheet(context, link, shown.title)
                        }
                    }
                }
                if (chats != null && link != null) {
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

/** The bar's Share (the share glyph): opens the stack's share sheet on [shareable]; nothing outside an account's stack. */
@Composable
fun ShareButton(shareable: Shareable, modifier: Modifier = Modifier) {
    val sheet = LocalShareSheet.current ?: return
    androidx.compose.material3.IconButton(onClick = { sheet.open(shareable) }, modifier = modifier.testTag(ShareButtonTags.BUTTON)) {
        Icon(Ionicon.ShareOutline, 24.dp, androidx.compose.material3.LocalContentColor.current, contentDescription = stringResource(R.string.share_sheet_share))
    }
}

/** [content] as settings page [page] (`happy://settings/<page>`), whose bar's Share sends that link; null for none. */
@Composable
fun SettingsPageShare(page: String?, content: @Composable () -> Unit) {
    val title = stringResource(R.string.share_kind_settings)
    val shareable = remember(page, title) { page?.let { Shareable(HappyLink.Settings(it), title) } }
    ProvidePageShare(shareable, content)
}
