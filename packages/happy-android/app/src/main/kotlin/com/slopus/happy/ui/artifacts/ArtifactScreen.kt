package com.slopus.happy.ui.artifacts

import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import com.slopus.happy.ui.home.copyToClipboard
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.text.font.FontWeight
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import com.slopus.happy.ui.diff.MarkdownDiffView
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsBottomHeight
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.genui.Action
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.browser.BrowserLink
import com.slopus.happy.connection.untilAnswered
import com.slopus.happy.connection.whileStarted
import com.slopus.happy.ui.browser.rememberNetworkAvailable
import com.slopus.happy.ui.components.ConnectionWait
import com.slopus.happy.ui.components.LocalLinkReturns
import com.slopus.happy.ui.components.rememberLinkReturns
import com.slopus.happy.artifacts.ArtifactFile
import com.slopus.happy.artifacts.ArtifactMedia
import com.slopus.happy.artifacts.ArtifactMediaItem
import com.slopus.happy.artifacts.Extent
import com.slopus.happy.artifacts.documentPictureSize
import com.slopus.happy.chat.markdown.MarkdownBlock
import com.slopus.happy.chat.markdown.parseMarkdownDocument
import com.slopus.happy.references.HappyReferences
import com.slopus.happy.references.References
import androidx.compose.runtime.produceState
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.withContext
import com.slopus.happy.conversation.MediaItem
import com.slopus.happy.ui.browser.BrowserPage
import com.slopus.happy.ui.browser.BrowserControls
import com.slopus.happy.ui.browser.BrowserView
import com.slopus.happy.ui.browser.rememberBrowserState
import com.slopus.happy.ui.chat.MarkdownView
import com.slopus.happy.ui.genui.GenUiArtifactView
import com.slopus.happy.ui.genui.GenUiActionApi
import com.slopus.happy.ui.genui.GenUiSecretApi
import com.slopus.happy.ui.genui.GenUiState
import com.slopus.happy.ui.genui.rememberGenUiResults
import com.slopus.happy.ui.genui.rememberGenUiSecretForm
import com.slopus.happy.ui.genui.rememberGenUiArtifactHost
import com.slopus.happy.ui.genui.genUiArtifactDocument
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.connection.BarIconButton
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.HappyDropdownMenu
import com.slopus.happy.ui.components.HappyMenuDivider
import com.slopus.happy.ui.components.HappyMenuItem
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.material3.IconButton
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.media.MediaSizeText
import com.slopus.happy.ui.conversation.MediaOpening
import com.slopus.happy.ui.conversation.MediaRing
import com.slopus.happy.ui.conversation.MediaRingState
import com.slopus.happy.ui.conversation.UploadRingSpec
import com.slopus.happy.ui.conversation.rememberMediaOpener
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle

object ArtifactTags {
    const val SCREEN = "artifact.screen"
    const val DOCUMENT = "artifact.document"
    const val PICTURE = "artifact.picture"
    const val OPEN = "artifact.open"
    const val EXPORT = "artifact.export"
    const val OPEN_RING = "artifact.open.ring"
    const val OPEN_STATUS = "artifact.open.status"
    const val DIFF_BAR = "artifact.diff.bar"
    const val DIFF_TAB = "artifact.diff.tab"
    const val LATEST_TAB = "artifact.diff.latest"
    const val DELETE = "artifact.delete"
    const val COPY_LINK = "artifact.copyLink"
}

/** What the artifact screen does with a tap, outside itself. */
@Stable
class ArtifactActions(
    val onBack: () -> Unit,
    /** Where a link in the document at `document` leads ([ArtifactLoader.link]). */
    val link: (raw: String, document: String) -> ArtifactLink = { _, _ -> ArtifactLink.Nothing },
    /** Another file of the version, pushed. */
    val onOpenFile: (version: Int, path: String) -> Unit = { _, _ -> },
    /** An address on the web, in the in-app browser. */
    val onOpenWeb: (String) -> Unit = {},
    /** Another scheme, for the system; a Happy URL stays in the app. */
    val onOpenExternal: (String) -> Unit = {},
    /** An artifact's share link (link.happy.page), for sharing; null where its server has no instance id ([BrowserView]). */
    val artifactLink: (artifactId: String) -> String? = { null },
    /** A file read whole, for handing to another app; it tells how much of how much is here as it reads. */
    val fileReader: suspend (ArtifactFile, progress: (done: Long, total: Long) -> Unit) -> ByteArray = { _, _ -> throw IllegalStateException("no reader") },
    /** Names this artifact's staged files apart from others'. */
    val artifactKey: String = "artifact",
    /**
     * The artifact's share link (link.happy.page), at the version it was
     * pinned to (iOS `CopyLinkItem`), for the bar's Copy link to artifact; null where it has none:
     * a file a link opened, or a server with no instance id.
     */
    val shareLink: (() -> String?)? = null,
    /** Deletes the artifact for everyone (desktop's Delete); null where it can't be, such as one file of it a link opened. */
    val onDelete: (suspend () -> Unit)? = null,
    /** Where a Gen UI version's secret form saves; null where there is no computer to save to. */
    val genUiSecrets: GenUiSecretApi? = null,
    /**
     * Opens a plugin's page for a Gen UI `plugin` button, with the token its
     * page submits the element with (null: none); null where the computer
     * doesn't report `capabilities.plugins`.
     */
    val onOpenPlugin: ((plugin: Action.Plugin, submit: String?) -> Unit)? = null,
    /** Opens a computer link through its computer; null where the server's links are off. */
    val onOpenComputer: ((link: com.slopus.happy.links.PlaceLink.Computer, agentId: String?) -> Unit)? = null,
    /** Sends a Gen UI `message` button's words to the conversation of the task whose artifact it is; null for a catalog artifact, and for who may not write. */
    val onMessage: ((String) -> Unit)? = null,
    /** Opens the connection's Billing for a Gen UI `billing` button (Settings, where it isn't offered); null where there is no connection. */
    val onOpenBilling: (() -> Unit)? = null,
    /** Where a Gen UI version's action results are read and submitted; null where there is no computer. */
    val genUiActions: GenUiActionApi? = null,
    /** What the Happy links in a document read as now (its connection's); null leaves them as the loader read them. */
    val references: StateFlow<References>? = null,
    /** A document's Markdown with its Happy links as [references] read them ([HappyReferences.markdown]). */
    val resolve: (text: String, references: References) -> String = { text, _ -> text },
    /** An app's own link in a document (a reference, a Happy URL, a share link), opened in the app; false for any other. */
    val openApp: (String) -> Boolean = { false },
    /**
     * The bar's More menu ([ArtifactMenu], adding the picture's items between
     * [ArtifactMenuItems] `start` and `end`); null draws those alone.
     */
    val more: (@Composable (start: ArtifactMenuItems?, end: ArtifactMenuItems?) -> Unit)? = null,
)

/**
 * The bar of a task's page over the artifact it holds
 * ([com.slopus.happy.ui.content.ContentPage]): its [heading] and [actions]
 * in place of the artifact's own title, share, delete and More, whose
 * History and Files its menu has. [version] is the one on screen: another
 * takes its place live, a web page then opened anew.
 */
@Stable
class ArtifactChrome(
    val tag: String,
    val version: Int,
    val heading: @Composable () -> Unit,
    val actions: @Composable (items: ArtifactMenuItems?) -> Unit,
)

/** The pictures the viewer is open on, with the version they are of: a newer one that comes under it takes nothing away. */
private class Viewing(val items: List<ArtifactMediaItem>, val index: Int, val media: ArtifactMedia)

/**
 * One artifact, or one file of it a link opened (iOS's
 * `ArtifactViewController`): Markdown in the conversation's renderer with
 * its own pictures and links; pictures, image series and videos natively,
 * opening in the viewer; any other page in the in-app browser on an origin
 * of its own, or full screen when it asks to run as an app
 * ([ArtifactAppPage]); a PDF or other file Android's WebView can't draw handed to an
 * app that reads it. While it reads, a loader; deleted or unreadable, the
 * screen says so in place.
 */
@Composable
fun ArtifactScreen(
    title: String,
    ui: ArtifactUi,
    media: ArtifactMedia?,
    computer: String,
    actions: ArtifactActions,
    /** Its versions: History in the More menu, and a banner over an older one; null for a linked file or one not read yet. */
    history: ArtifactHistory? = null,
    /** The files of the version on screen: Files in the More menu, each one savable (desktop's file list). */
    files: List<com.slopus.happy.artifacts.ArtifactFile> = emptyList(),
    /** The agent connection's link: what waits for it is tried at once when it is back. */
    agentStatus: AgentLinkStatus? = null,
    /** On a task's page, that page's bar. */
    chrome: ArtifactChrome? = null,
) {
    val link = BrowserLink.of(agentStatus, rememberNetworkAvailable())
    var viewing by remember { mutableStateOf<Viewing?>(null) }
    val view: (List<ArtifactMediaItem>, Int) -> Unit = { items, index -> if (media != null) viewing = Viewing(items, index, media) }
    var missing by remember { mutableStateOf(false) }
    var versions by remember { mutableStateOf(false) }
    var filesOpen by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(DeleteStep.None) }
    val scope = rememberCoroutineScope()
    val named = title.ifBlank { stringResource(R.string.artifact_untitled) }
    // A page's browser buttons go in this bar, and the artifact's title stays (iOS 34aa464e1).
    val browser = key(chrome?.version) { rememberBrowserState() }
    PlaceScaffold(
        title.ifBlank { stringResource(R.string.artifact_untitled) },
        actions.onBack,
        chrome?.tag ?: ArtifactTags.SCREEN,
        heading = chrome?.heading,
        solid = ui is ArtifactUi.Page,
        actions = {
            if (chrome == null && ui is ArtifactUi.Page && ui.app == null) BrowserControls(browser)
            // A page shares its link from the browser's own menu.
            val link = actions.shareLink?.takeIf { ui !is ArtifactUi.Page && ui !is ArtifactUi.Message }?.invoke()
            val context = LocalContext.current
            val haptics = LocalHapticFeedback.current
            // The artifact's file, as every file's bar offers it: a document's Markdown, a file the phone can't show.
            val export = remember(ui, actions.artifactKey) {
                when (ui) {
                    is ArtifactUi.Document -> com.slopus.happy.ui.conversation.FileExport.ofBytes(
                        context, "${actions.artifactKey}-doc", ui.path.substringAfterLast('/').ifEmpty { "$named.md" }, "text/markdown",
                    ) { ui.text.toByteArray() }
                    is ArtifactUi.Openable -> com.slopus.happy.ui.conversation.FileExport.ofBytes(
                        context, "${actions.artifactKey}-${ui.file.path.hashCode()}", ui.file.name, ui.file.mimeType,
                    ) { actions.fileReader(ui.file) { _, _ -> } }
                    is ArtifactUi.Model -> com.slopus.happy.ui.conversation.FileExport.ofBytes(
                        context, "${actions.artifactKey}-${ui.file.path.hashCode()}", ui.file.name, ui.file.mimeType,
                    ) { actions.fileReader(ui.file) { _, _ -> } }
                    else -> null
                }
            }
            // A task's bar has its Files instead.
            if (export != null && chrome == null) com.slopus.happy.ui.conversation.MediaExportButton(export, tag = ArtifactTags.EXPORT)
            // Share: the Share menu on its link (Copy link, Send to…, Share); Copy link alone outside an account's stack.
            val sheet = com.slopus.happy.ui.shares.LocalShareSheet.current
            val shareable = link?.let { com.slopus.happy.ui.shares.ShareSheet.shareableOf(it, named) }?.takeIf { sheet != null }
            if (shareable != null) {
                BarIconButton(Ionicon.Share, stringResource(R.string.share_sheet_share), { sheet?.open(shareable) }, Modifier.testTag(ArtifactMenuTags.SHARE))
            } else if (link != null) {
                BarIconButton(
                    Ionicon.LinkOutline,
                    stringResource(R.string.share_link_copy_artifact),
                    { if (copyToClipboard(context, link)) haptics.performHapticFeedback(HapticFeedbackType.Confirm) },
                    Modifier.testTag(ArtifactTags.COPY_LINK),
                )
            }
            // Desktop's More: Copy link and History, the picture's items, then Delete past a divider.
            val ready = ui !is ArtifactUi.Message && ui != ArtifactUi.Unknown && ui != ArtifactUi.Loading && ui != ArtifactUi.Waiting
            val showsHistory = history?.hasVersions == true
            val deletes = actions.onDelete != null && ready
            val listsFiles = ready && files.isNotEmpty()
            // Its link is the bar's Share (or Copy link); More keeps the rest.
            val start: ArtifactMenuItems? = if (!showsHistory && !listsFiles) null else ({ close ->
                if (showsHistory) HappyMenuItem(stringResource(R.string.artifact_history), onClick = { close(); versions = true }, modifier = Modifier.testTag(ArtifactHistoryTags.ACTION))
                if (listsFiles) HappyMenuItem(stringResource(R.string.common_files), onClick = { close(); filesOpen = true }, modifier = Modifier.testTag(ArtifactFilesTags.ACTION))
            })
            // A deleted or unreadable one has nothing left to delete.
            val end: ArtifactMenuItems? = if (!deletes) null else ({ close ->
                HappyMenuItem(
                    stringResource(R.string.common_delete),
                    onClick = { close(); if (deleting != DeleteStep.Running) deleting = DeleteStep.Asking },
                    destructive = true,
                    modifier = Modifier.testTag(ArtifactTags.DELETE),
                )
            })
            val more = actions.more
            if (chrome != null) chrome.actions(start) else if (more != null && ready) more(start, end) else if (start != null || end != null) ArtifactMoreMenu(start, end)
        },
    ) {
        Column(Modifier.fillMaxSize()) {
            if (history?.older == true) ArtifactOlderBanner(history)
            Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
                CompositionLocalProvider(LocalLinkReturns provides rememberLinkReturns(link)) { when (ui) {
                    // An unknown one's page is about to be its task's.
                    ArtifactUi.Loading, ArtifactUi.Waiting, ArtifactUi.Unknown ->
                        ConnectionWait(waiting = ui == ArtifactUi.Waiting, offline = link == BrowserLink.NoNetwork, modifier = Modifier.testTag(PlaceTags.LOADER))
                    is ArtifactUi.Message -> Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
                        PlaceMessage(stringResource(if (ui.deleted) R.string.artifact_deleted else R.string.artifact_unavailable))
                    }
                    is ArtifactUi.Document -> ArtifactDocument(
                        ui,
                        media,
                        references = actions.references?.collectAsStateWithLifecycle()?.value,
                        resolve = actions.resolve,
                        opensOnDiff = chrome == null,
                        onPicture = { item -> view(ui.order, ui.order.indexOfFirst { it.key == item.key }.coerceAtLeast(0)) },
                        onLink = onLink@{ raw ->
                            if (actions.openApp(raw)) return@onLink
                            when (val link = actions.link(raw, ui.path)) {
                                is ArtifactLink.View -> view(listOf(link.item), 0)
                                is ArtifactLink.File -> actions.onOpenFile(link.version, link.path)
                                is ArtifactLink.Web -> actions.onOpenWeb(link.url)
                                is ArtifactLink.External -> actions.onOpenExternal(link.url)
                                ArtifactLink.Missing -> missing = true
                                ArtifactLink.Nothing -> Unit
                            }
                        },
                    )
                    is ArtifactUi.Gallery -> if (media != null) ArtifactGallery(ui.items, media) { index -> view(ui.items, index) }
                    // An app goes full screen over everything; closing it leaves the artifact.
                    is ArtifactUi.Page -> if (ui.app != null && chrome != null) {
                        key(chrome.version) { ArtifactAppInPlace(browser, ui.prepare, computer, onClose = actions.onBack, onOpenElsewhere = actions.onOpenWeb, agentStatus = agentStatus) }
                    } else if (ui.app != null) {
                        ArtifactAppPage(browser, ui.prepare, computer, ui.app, onClose = actions.onBack, onOpenElsewhere = actions.onOpenWeb, artifactLink = actions.artifactLink, agentStatus = agentStatus)
                    } else {
                        key(chrome?.version) {
                            BrowserView(browser, prepare = ui.prepare, computer = computer, agentStatus = agentStatus, onOpenElsewhere = actions.onOpenWeb, artifactLink = actions.artifactLink, persistent = true)
                        }
                    }
                    is ArtifactUi.Openable -> ArtifactOpenable(ui.file, actions)
                    is ArtifactUi.Model -> ArtifactModel(ui.file, ui.format, actions)
                    is ArtifactUi.GenUi -> if (media != null) {
                        // The chat's card of this version shares it: a secret saved here is marked there.
                        val state = remember(ui) { GenUiState.of(actions.genUiSecrets?.computer, media.source, ui.version) }
                        val results = rememberGenUiResults(actions.genUiActions, media.source, ui.version, ui.origin)
                        val secrets = rememberGenUiSecretForm(actions.genUiSecrets, media.source, ui.version, state, results)
                        val host = rememberGenUiArtifactHost(
                            ui, media, actions.onOpenWeb, onView = view, onMessage = actions.onMessage, secrets = secrets, onPlugin = actions.onOpenPlugin, onOpenComputer = actions.onOpenComputer, results = results,
                            onBilling = actions.onOpenBilling,
                        )
                        GenUiArtifactView(ui, host, state, document = genUiArtifactDocument(ui, results))
                        secrets?.Sheet()
                    }
                } }
            }
        }
    }
    if (versions && history != null) ArtifactHistorySheet(history) { versions = false }
    if (filesOpen) ArtifactFilesSheet(files, actions.artifactKey, read = { file -> actions.fileReader(file) { _, _ -> } }) { filesOpen = false }
    val shown = viewing
    if (shown != null) ArtifactViewer(shown.items, shown.index, shown.media) { viewing = null }
    val delete = actions.onDelete
    when (deleting) {
        DeleteStep.Asking -> if (delete != null) {
            HappyAlert(
                Alert(
                    stringResource(R.string.artifact_delete_title, named),
                    stringResource(R.string.artifact_delete_message),
                    listOf(
                        AlertButton(stringResource(R.string.common_cancel)) { deleting = DeleteStep.None },
                        AlertButton(stringResource(R.string.common_delete), destructive = true) {
                            deleting = DeleteStep.Running
                            scope.launch {
                                deleting = try {
                                    delete()
                                    // Gone: the screen goes with it.
                                    actions.onBack()
                                    DeleteStep.None
                                } catch (e: CancellationException) {
                                    throw e
                                } catch (_: Exception) {
                                    DeleteStep.Failed
                                }
                            }
                        },
                    ),
                ),
                onDismiss = { deleting = DeleteStep.None },
            )
        }
        DeleteStep.Failed -> HappyAlert(
            Alert(stringResource(R.string.artifact_delete_failed), null, listOf(AlertButton(stringResource(R.string.common_ok)))),
            onDismiss = { deleting = DeleteStep.None },
        )
        DeleteStep.None, DeleteStep.Running -> Unit
    }
    if (missing) {
        val ok = stringResource(R.string.common_ok)
        HappyAlert(Alert(stringResource(R.string.artifact_file_unavailable), null, listOf(AlertButton(ok))), onDismiss = { missing = false })
    }
}

/**
 * A Markdown file in the conversation's renderer, in the reading column:
 * every picture it shows in its own shape ([documentPictureSize]) read
 * through the artifact, every link resolved against the file. A fresh
 * version opens on its rendered diff against the one before (desktop
 * e10d6444), with Diff and Latest to switch.
 */
@Composable
private fun ArtifactDocument(
    ui: ArtifactUi.Document,
    media: ArtifactMedia?,
    references: References?,
    resolve: (String, References) -> String,
    /** A fresh version opens on what changed in it; else on itself, with Diff beside it. */
    opensOnDiff: Boolean,
    onPicture: (ArtifactMediaItem) -> Unit,
    onLink: (String) -> Unit,
) {
    val links = remember(ui) { { raw: String -> onLink(raw) } }
    // Its Happy links follow what they name, read again off the main thread as that changes.
    // Kept with what they are of: another version takes this one's place where it is scrolled to.
    val read by produceState(ui to ui.blocks, ui, references) {
        if (references != null && References.mayHold(ui.text)) {
            value = ui to withContext(Dispatchers.Default) { parseMarkdownDocument(resolve(ui.text, references)) }
        }
    }
    val blocks = read.takeIf { it.first === ui }?.second ?: ui.blocks
    val previous = ui.previous
    var diff by rememberSaveable(ui.path, previous != null) { mutableStateOf(previous != null && opensOnDiff) }
    Column(Modifier.fillMaxSize()) {
        if (previous != null) {
            Row(
                Modifier.fillMaxWidth().contentMaxWidth(LocalWindowLayout.current).padding(horizontal = 16.dp, vertical = 8.dp).testTag(ArtifactTags.DIFF_BAR),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                DocumentTab(stringResource(R.string.files_diff), diff, ArtifactTags.DIFF_TAB) { diff = true }
                DocumentTab(stringResource(R.string.artifact_history_latest), !diff, ArtifactTags.LATEST_TAB) { diff = false }
            }
        }
        Column(
            Modifier
                .weight(1f)
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .contentMaxWidth(LocalWindowLayout.current)
                .padding(horizontal = 16.dp, vertical = 8.dp)
                .testTag(ArtifactTags.DOCUMENT),
        ) {
            if (diff && previous != null) {
                Text(
                    stringResource(R.string.artifact_diff_since, ui.previousLabel.orEmpty()),
                    style = happyTextStyle(fontSize = 13, lineHeight = 18),
                    color = HappyTheme.colors.textSecondary,
                    modifier = Modifier.padding(bottom = 8.dp),
                )
                MarkdownDiffView(previous, ui.text)
            } else {
                MarkdownView(
                    blocks,
                    onLink = links,
                    image = { block -> DocumentPicture(block, ui.pictures[block.url], media, onPicture) },
                )
            }
            Spacer(Modifier.windowInsetsBottomHeight(WindowInsets.navigationBars))
        }
    }
}

/** One of Diff and Latest over a fresh version, as a workspace file's Diff and Rendered (FileScreen's tabs). */
@Composable
private fun DocumentTab(label: String, selected: Boolean, tag: String, onClick: () -> Unit) {
    val colors = HappyTheme.colors
    Box(
        Modifier
            .testTag(tag)
            .clip(RoundedCornerShape(8.dp))
            .background(if (selected) colors.textLink.copy(alpha = 0x66 / 255f) else colors.glass.backgroundSubtle)
            .clickable(role = Role.Tab, onClick = onClick)
            .semantics { this.selected = selected }
            .padding(horizontal = 16.dp, vertical = 8.dp),
    ) {
        Text(label, style = happyTextStyle(fontSize = 14, weight = FontWeight.SemiBold), color = if (selected) Color.White else colors.textSecondary)
    }
}

/** One picture of a document: as wide as it is, no wider than the column, 8 above and below; its alt text under it. */
@Composable
private fun DocumentPicture(block: MarkdownBlock.Image, item: ArtifactMediaItem?, media: ArtifactMedia?, onOpen: (ArtifactMediaItem) -> Unit) {
    val colors = HappyTheme.colors
    Column(Modifier.padding(vertical = 8.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (item != null && media != null) {
            BoxWithConstraints(Modifier.fillMaxWidth()) {
                val pixels: Extent? = media.sizes[item.key]
                val size = documentPictureSize(maxWidth.value.toDouble(), pixels)
                MediaTile(
                    item = item,
                    media = media,
                    modifier = Modifier.size(size.width.dp, size.height.dp).testTag(ArtifactTags.PICTURE),
                    onClick = { onOpen(item) },
                )
            }
        }
        // A picture that leaves the artifact (or is refused) is never fetched from the phone: only its words show.
        if (block.alt.isNotEmpty()) Text(block.alt, style = happyTextStyle(fontSize = 14, lineHeight = 20), color = colors.textSecondary)
    }
}

/**
 * A file Android's WebView would only download: its name and kind, and a
 * button that reads it through the agent connection and hands it to an app
 * that opens it (desktop d122790d's download states). While it reads, the
 * glyph wears Telegram's ring (RadialProgress2), filling as the ranges come,
 * with how much of how much is here under the name, and the button stops it;
 * failed, the ring's retry arrow and the reason, and the button tries again.
 */
@Composable
private fun ArtifactOpenable(file: ArtifactFile, actions: ArtifactActions) {
    val colors = HappyTheme.colors
    val opener = rememberMediaOpener()
    val key = "${actions.artifactKey}-${file.path.hashCode()}"
    val state = opener.state(key)
    var read by remember(key) { mutableStateOf<Pair<Long, Long>?>(null) }
    val open = {
        if (state !is MediaOpening.Reading) read = null
        opener.open(key, MediaItem("file", file.path, file.mimeType)) { actions.fileReader(file) { done, total -> read = done to total } }
    }
    Column(
        Modifier.fillMaxSize().padding(horizontal = 32.dp, vertical = 56.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.size(64.dp), contentAlignment = Alignment.Center) {
            val ring = when (state) {
                MediaOpening.Reading -> read?.takeIf { it.second > 0 }?.let { MediaRingState.Progress((it.first.toFloat() / it.second).coerceIn(0f, 1f)) } ?: MediaRingState.Waiting
                is MediaOpening.Failed -> MediaRingState.Failed
                null -> null
            }
            if (ring == null) {
                Icon(Ionicon.DocumentTextOutline, 48.dp, colors.textSecondary)
            } else {
                MediaRing(
                    state = ring,
                    onClick = open,
                    label = stringResource(if (ring == MediaRingState.Failed) R.string.common_retry else R.string.common_cancel),
                    modifier = Modifier.size(64.dp).testTag(ArtifactTags.OPEN_RING),
                    disc = if (colors.dark) UploadRingSpec.fileDiscDark else UploadRingSpec.fileDisc,
                )
            }
        }
        Text(file.name, style = happyTextStyle(fontSize = 17, lineHeight = 22), color = colors.text, textAlign = TextAlign.Center)
        Text(
            when (state) {
                is MediaOpening.Failed -> state.reason
                MediaOpening.Reading -> read?.let { (done, total) -> MediaSizeText.progress(done, total) } ?: stringResource(R.string.conversation_media_reading)
                null -> stringResource(R.string.artifact_open_with_body)
            },
            style = happyTextStyle(fontSize = 15, lineHeight = 21).copy(fontFeatureSettings = "tnum"),
            color = colors.textSecondary,
            textAlign = TextAlign.Center,
            modifier = Modifier.testTag(ArtifactTags.OPEN_STATUS),
        )
        Button(
            onClick = open,
            modifier = Modifier.testTag(ArtifactTags.OPEN).semantics { contentDescription = file.name },
        ) {
            Text(
                stringResource(
                    when (state) {
                        MediaOpening.Reading -> R.string.common_cancel
                        is MediaOpening.Failed -> R.string.common_retry
                        null -> R.string.artifact_open_with
                    },
                ),
            )
        }
    }
}

/**
 * A 3D model of the version, read whole (its ring and how much of how much
 * is here while it comes, read again while its connection fails, Retry if it
 * can't be had), then turned in the hand in
 * the model viewer ([com.slopus.happy.ui.files.ModelViewer]).
 */
@Composable
private fun ArtifactModel(file: ArtifactFile, format: String, actions: ArtifactActions) {
    val colors = HappyTheme.colors
    var attempt by remember(file) { mutableStateOf(0) }
    var read by remember(file) { mutableStateOf<Pair<Long, Long>?>(null) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val returns = LocalLinkReturns.current
    val bytes by androidx.compose.runtime.produceState<Result<ByteArray>?>(null, file, attempt) {
        value = null
        value = try {
            Result.success(lifecycle.whileStarted { untilAnswered(returns) { actions.fileReader(file) { done, total -> read = done to total } } })
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            Result.failure(e)
        }
    }
    val model = bytes?.getOrNull()
    if (model != null) {
        com.slopus.happy.ui.files.ModelViewer(model, file.name, format, Modifier.fillMaxSize())
        return
    }
    val failed = bytes?.isFailure == true
    Column(
        Modifier.fillMaxSize().padding(horizontal = 32.dp, vertical = 56.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        val ring = if (failed) MediaRingState.Failed else read?.takeIf { it.second > 0 }?.let { MediaRingState.Progress((it.first.toFloat() / it.second).coerceIn(0f, 1f)) } ?: MediaRingState.Waiting
        MediaRing(
            state = ring,
            onClick = { if (failed) attempt++ },
            label = stringResource(if (failed) R.string.common_retry else R.string.conversation_media_reading),
            modifier = Modifier.size(64.dp).testTag(ArtifactTags.OPEN_RING),
            disc = if (colors.dark) UploadRingSpec.fileDiscDark else UploadRingSpec.fileDisc,
        )
        Text(file.name, style = happyTextStyle(fontSize = 17, lineHeight = 22), color = colors.text, textAlign = TextAlign.Center)
        Text(
            if (failed) stringResource(R.string.model_viewer_failed, file.name)
            else read?.let { (done, total) -> MediaSizeText.progress(done, total) } ?: stringResource(R.string.model_viewer_opening, file.name),
            style = happyTextStyle(fontSize = 15, lineHeight = 21).copy(fontFeatureSettings = "tnum"),
            color = colors.textSecondary,
            textAlign = TextAlign.Center,
            modifier = Modifier.testTag(ArtifactTags.OPEN_STATUS),
        )
        if (failed) Button(onClick = { attempt++ }) { Text(stringResource(R.string.common_retry)) }
    }
}

/** Where deleting the artifact is: asked, under way, or failed and saying so. */
private enum class DeleteStep { None, Asking, Running, Failed }

/** A run of the artifact's More menu items, each closing the menu. */
typealias ArtifactMenuItems = @Composable ColumnScope.(close: () -> Unit) -> Unit

/** The More menu where there is no [ArtifactMenu]: [start], a divider, then [end]. */
@Composable
private fun ArtifactMoreMenu(start: ArtifactMenuItems?, end: ArtifactMenuItems?) {
    var expanded by remember { mutableStateOf(false) }
    Box {
        IconButton(onClick = { expanded = true }, modifier = Modifier.size(48.dp).testTag(ArtifactMenuTags.MORE)) {
            Icon(Ionicon.EllipsisVertical, 24.dp, HappyTheme.colors.text, contentDescription = stringResource(R.string.conversation_composer_more))
        }
        HappyDropdownMenu(expanded, onDismissRequest = { expanded = false }) {
            val close = { expanded = false }
            start?.invoke(this, close)
            if (start != null && end != null) HappyMenuDivider()
            end?.invoke(this, close)
        }
    }
}
