package com.slopus.happy.ui.shares

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.round
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.HappyShareRole
import com.slopus.happy.agent.HappyUrls
import com.slopus.happy.ui.components.HappyDropdownMenu
import com.slopus.happy.ui.components.HappyMenuItem
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.connection.shareLink
import com.slopus.happy.ui.home.copyToClipboard
import com.slopus.happy.ui.theme.HappyTheme

/**
 * Something the share sheet shares: what [link] names on the open connection, under [title].
 * [role] says what an agent is (`?as=`).
 */
@Immutable
data class Shareable(val link: HappyLink, val title: String, val role: HappyShareRole? = null)

/**
 * The one Share menu of an account's stack ([LocalShareSheet]): every Share in the app opens it with
 * what it shares (Steve, 2026-12-23: "a simple menu"). It drops down where the person last touched
 * ([ShareTouches]): under the bar's Share, or where the menu that held Share was, as its submenu.
 * Its rows, the same and in the same order on every client: Copy link (copied, said briefly, never
 * shown), Send to… (one chat picked, [SendToPage], which opens with `[Title](link)` at the end of
 * its draft), and Share… (the system's sheet). The link is [shareLink]: on a Happy Cloud server its
 * web app link, elsewhere link.happy.page; a settings page is its own `happy://settings/<page>`.
 */
@Stable
class ShareSheet internal constructor(
    private val graph: AppGraph,
    private val connectionId: String?,
    private val nav: NavHostController?,
    /** A fixture's own link and Send to…, where no connection is open. */
    private val fixedLink: ((Shareable) -> String?)? = null,
    private val fixedSendTo: ((Shareable) -> Unit)? = null,
) {
    internal var shown by mutableStateOf<Shareable?>(null)

    fun open(shareable: Shareable) {
        shown = shareable
    }

    /** What leaves the app for [shareable]: its share link, or a settings page's own Happy link; null where there is none. */
    fun linkOf(shareable: Shareable): String? = fixedLink?.invoke(shareable) ?: Companion.linkOf(graph, connectionId, shareable)

    internal val session: AgentSession? get() = connectionId?.let { graph.agentSessions.session(it) }

    /** Send to…: the chat picker for [shareable]'s link; null where there is no link, no chat or no stack to open it in. */
    internal fun sendTo(shareable: Shareable, link: String?, session: AgentSession?): (() -> Unit)? {
        fixedSendTo?.let { send -> return { send(shareable) } }
        val nav = nav ?: return null
        val id = connectionId ?: return null
        if (link == null || session == null || !canSendTo(session)) return null
        return { nav.navigate(SendToRoute(id, message(shareable.title, link))) }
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
 * Where the person last put a finger down, in the window: where the Share menu drops down. The
 * activity tells it every touch ([com.slopus.happy.MainActivity.dispatchTouchEvent]); a menu's own
 * rows are in their own window, so a Share picked from a menu opens where that menu was opened.
 */
object ShareTouches {
    @Volatile var at: androidx.compose.ui.geometry.Offset = androidx.compose.ui.geometry.Offset.Zero
        private set

    fun touched(event: android.view.MotionEvent) {
        if (event.actionMasked == android.view.MotionEvent.ACTION_DOWN) at = androidx.compose.ui.geometry.Offset(event.x, event.y)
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

/** This stack's Share menu; null outside an account's stack, where nothing is shared. */
val LocalShareSheet = staticCompositionLocalOf<ShareSheet?> { null }

/** The stack's [ShareSheet] for [connectionId], whose Send to… opens on [nav], and its menu while it is up. */
@Composable
fun rememberShareSheet(graph: AppGraph, connectionId: String?, nav: NavHostController? = null): ShareSheet {
    val sheet = remember(graph, connectionId, nav) { ShareSheet(graph, connectionId, nav) }
    ShareMenuHost(sheet)
    return sheet
}

object ShareSheetTags {
    const val MENU = "shareMenu"
    const val COPY = "shareMenu.copy"
    const val SEND_TO = "shareMenu.sendTo"
    const val SYSTEM = "shareMenu.system"
}

/** [sheet]'s menu while it is up, dropped down from where the person last touched ([ShareTouches]). */
@Composable
fun ShareMenuHost(sheet: ShareSheet) {
    val shown = sheet.shown ?: return
    val touched = remember(shown) { ShareTouches.at }
    var origin by remember { mutableStateOf<Offset?>(null) }
    Box(Modifier.fillMaxSize().onGloballyPositioned { origin = it.positionInWindow() }) {
        val from = origin ?: return@Box
        Box(Modifier.offset { (touched - from).round() }.size(1.dp)) {
            ShareMenu(sheet, shown) { sheet.shown = null }
        }
    }
}

/**
 * The Share menu on [shown], open, dropped down from where it is placed: the stack's own
 * ([ShareMenuHost]), or a window's of its own (a Space's), which the stack's can't draw over.
 */
@Composable
fun ShareMenu(sheet: ShareSheet, shown: Shareable, close: () -> Unit) {
    val context = LocalContext.current
    val haptics = LocalHapticFeedback.current
    val session = remember(shown) { sheet.session }
    val link = remember(shown) { sheet.linkOf(shown) }
    val sendTo = remember(shown, link, session) { sheet.sendTo(shown, link, session) }
    val copied = stringResource(R.string.share_sheet_link_copied)
    HappyDropdownMenu(true, onDismissRequest = close, modifier = Modifier.testTag(ShareSheetTags.MENU)) {
        ShareMenuItems(
            link,
            onCopy = {
                close()
                if (link != null && copyToClipboard(context, link)) {
                    haptics.performHapticFeedback(HapticFeedbackType.Confirm)
                    android.widget.Toast.makeText(context, copied, android.widget.Toast.LENGTH_SHORT).show()
                }
            },
            onSendTo = sendTo?.let { open -> { close(); open() } },
            onSystem = { close(); if (link != null) shareLinkSheet(context, link, shown.title) },
        )
    }
}

/** The Share menu's rows: Copy link, Send to… where [onSendTo] is given, and Share…; one line saying so where there is no [link]. */
@Composable
fun ColumnScope.ShareMenuItems(link: String?, onCopy: () -> Unit, onSendTo: (() -> Unit)?, onSystem: () -> Unit) {
    val ink = HappyTheme.colors.text
    if (link == null) {
        HappyMenuItem(stringResource(R.string.share_sheet_no_link), onClick = {}, enabled = false, labelMaxLines = 2)
        return
    }
    HappyMenuItem(stringResource(R.string.share_sheet_copy_link), onCopy, Modifier.testTag(ShareSheetTags.COPY), leading = { Icon(Ionicon.LinkOutline, 20.dp, ink) })
    if (onSendTo != null) HappyMenuItem(stringResource(R.string.share_title), onSendTo, Modifier.testTag(ShareSheetTags.SEND_TO), leading = { Icon(Ionicon.PaperPlaneOutline, 20.dp, ink) })
    HappyMenuItem(stringResource(R.string.media_export_share), onSystem, Modifier.testTag(ShareSheetTags.SYSTEM), leading = { Icon(Ionicon.ShareOutline, 20.dp, ink) })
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
