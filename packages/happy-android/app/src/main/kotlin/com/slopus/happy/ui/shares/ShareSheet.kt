package com.slopus.happy.ui.shares

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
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
import com.slopus.happy.ui.call.SheetStatusIcons
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.TrackOverlay
import com.slopus.happy.ui.connection.shareLink
import com.slopus.happy.ui.home.copyToClipboard
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle

/**
 * Something the share sheet shares: what [link] names on the open connection, under [title].
 * [role] says what an agent is (`?as=`).
 */
@Immutable
data class Shareable(val link: HappyLink, val title: String, val role: HappyShareRole? = null)

/**
 * The one share sheet of an account's stack ([LocalShareSheet]): every Share in the app opens it
 * with what it shares. It offers Copy link and the system's share sheet for the link that leaves
 * the app ([shareLink]: a Happy Cloud server's web app link, or link.happy.page; a settings page
 * is its `happy://settings/<page>` link, which has no share form), and Send to…: one chat picked
 * ([SendToPage]), which opens with `[Title](link)` at the end of its draft. Nothing is posted.
 */
@Stable
class ShareSheet internal constructor(private val graph: AppGraph, private val connectionId: String?, private val nav: NavHostController?) {
    internal var shown by mutableStateOf<Shareable?>(null)

    fun open(shareable: Shareable) {
        shown = shareable
    }

    /** What leaves the app for [shareable]: its share link, or a settings page's own Happy link; null where there is none. */
    fun linkOf(shareable: Shareable): String? = Companion.linkOf(graph, connectionId, shareable)

    internal val session: AgentSession? get() = connectionId?.let { graph.agentSessions.session(it) }

    /** Send to…: the chat picker for [shareable]'s link; null where there is no link, no chat or no stack to open it in. */
    internal fun sendTo(shareable: Shareable, link: String?, session: AgentSession?): (() -> Unit)? {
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

/** The stack's [ShareSheet] for [connectionId], whose Send to… opens on [nav], and the sheet itself while it is up. */
@Composable
fun rememberShareSheet(graph: AppGraph, connectionId: String?, nav: NavHostController? = null): ShareSheet {
    val sheet = remember(graph, connectionId, nav) { ShareSheet(graph, connectionId, nav) }
    val shown = sheet.shown
    if (shown != null) {
        val session = remember(connectionId, shown) { sheet.session }
        ShareSheetHost(sheet, session, shown) { sheet.shown = null }
    }
    return sheet
}

object ShareSheetTags {
    const val SHEET = "shareSheet"
    const val COPY = "shareSheet.copy"
    const val SYSTEM = "shareSheet.system"
    const val SEND_TO = "shareSheet.sendTo"
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ShareSheetHost(sheet: ShareSheet, session: AgentSession?, shown: Shareable, close: () -> Unit) {
    val context = LocalContext.current
    val haptics = LocalHapticFeedback.current
    val link = remember(shown) { sheet.linkOf(shown) }
    val sendTo = remember(shown, link, session) { sheet.sendTo(shown, link, session) }
    val copied = stringResource(R.string.share_sheet_link_copied)
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    TrackOverlay(true, close)
    ModalBottomSheet(onDismissRequest = close, sheetState = sheetState, containerColor = HappyTheme.colors.surface, modifier = Modifier.testTag(ShareSheetTags.SHEET)) {
        SheetStatusIcons()
        ShareSheetContent(
            title = shown.title,
            link = link,
            onCopy = {
                if (link != null && copyToClipboard(context, link)) {
                    haptics.performHapticFeedback(HapticFeedbackType.Confirm)
                    android.widget.Toast.makeText(context, copied, android.widget.Toast.LENGTH_SHORT).show()
                    close()
                }
            },
            onSystem = {
                if (link != null) {
                    shareLinkSheet(context, link, shown.title)
                    close()
                }
            },
            onSendTo = sendTo?.let { open -> { close(); open() } },
        )
    }
}

/**
 * The sheet's page: the item's title, then Copy link, Share via… and, where [onSendTo] is given,
 * Send to… side by side (each 72 high at least, radius 14, the glyph over its words).
 */
@Composable
internal fun ShareSheetContent(
    title: String,
    link: String?,
    onCopy: () -> Unit,
    onSystem: () -> Unit,
    onSendTo: (() -> Unit)?,
) {
    val colors = HappyTheme.colors
    Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 16.dp).padding(bottom = 12.dp)) {
        Text(
            title.lineSequence().firstOrNull().orEmpty().ifBlank { stringResource(R.string.share_sheet_share) },
            style = happyTextStyle(fontSize = 17, lineHeight = 22, weight = FontWeight.SemiBold),
            color = colors.text,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(horizontal = 8.dp).padding(bottom = 12.dp),
        )
        if (link == null) {
            Text(stringResource(R.string.share_sheet_no_link), color = colors.textSecondary, modifier = Modifier.padding(8.dp))
            return@Column
        }
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            ShareAction(Ionicon.CopyOutline, stringResource(R.string.share_sheet_copy_link), onCopy, Modifier.weight(1f).testTag(ShareSheetTags.COPY))
            ShareAction(Ionicon.ShareOutline, stringResource(R.string.share_sheet_share_via), onSystem, Modifier.weight(1f).testTag(ShareSheetTags.SYSTEM))
            if (onSendTo != null) ShareAction(Ionicon.PaperPlaneOutline, stringResource(R.string.share_title), onSendTo, Modifier.weight(1f).testTag(ShareSheetTags.SEND_TO))
        }
    }
}

@Composable
private fun ShareAction(icon: Ionicon, label: String, onClick: () -> Unit, modifier: Modifier) {
    val colors = HappyTheme.colors
    Column(
        modifier
            .heightIn(min = 72.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(colors.surfaceHigh)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(vertical = 12.dp, horizontal = 8.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box(Modifier.size(28.dp).clip(CircleShape), contentAlignment = Alignment.Center) { Icon(icon, 22.dp, colors.text) }
        Text(label, style = happyTextStyle(fontSize = 13, lineHeight = 18), color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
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
