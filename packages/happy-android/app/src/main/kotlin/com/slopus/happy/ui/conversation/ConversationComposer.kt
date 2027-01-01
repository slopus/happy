package com.slopus.happy.ui.conversation

import androidx.compose.foundation.rememberScrollState
import androidx.compose.ui.unit.constrainHeight
import androidx.compose.ui.unit.offset
import androidx.compose.ui.layout.SubcomposeLayout
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.foundation.content.MediaType
import androidx.compose.foundation.content.ReceiveContentListener
import androidx.compose.foundation.content.contentReceiver
import androidx.compose.foundation.content.hasMediaType
import androidx.compose.ui.graphics.graphicsLayer
import com.slopus.happy.ui.autocomplete.composerChips
import com.slopus.happy.ui.autocomplete.rememberComposerMentions
import com.slopus.happy.ui.components.rememberHoistedTextFieldState
import androidx.compose.foundation.text.input.TextFieldLineLimits
import android.net.Uri
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.background
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import com.slopus.happy.ui.components.PageProgressIndicator as CircularProgressIndicator
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layoutId
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.attachments.AttachmentPreview
import com.slopus.happy.attachments.PendingPicture
import com.slopus.happy.conversation.AccountUsage
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.conversation.InlinePictures
import com.slopus.happy.conversation.Mode
import com.slopus.happy.attachments.AttachAccepts
import com.slopus.happy.ui.attach.AttachSheet
import com.slopus.happy.ui.attach.AttachedFileTile
import com.slopus.happy.ui.attachments.rememberComposerImages
import com.slopus.happy.ui.attachments.PictureStripFrame
import com.slopus.happy.ui.attach.attachButton
import com.slopus.happy.ui.attach.rememberAttachButton
import com.slopus.happy.ui.attachments.PictureStripState
import com.slopus.happy.ui.attachments.PictureStripVisibility
import com.slopus.happy.ui.attachments.pictureMotion
import com.slopus.happy.ui.attachments.rememberPictureStrip
import com.slopus.happy.ui.attachments.ImagePicker
import com.slopus.happy.ui.chat.PrimaryAction
import com.slopus.happy.ui.chat.PrimaryGlyph
import com.slopus.happy.ui.chat.rememberShake
import com.slopus.happy.ui.chat.shake
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.RecomposeProbe
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.GlassColors
import com.slopus.happy.ui.components.GlassSource
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.HappyMenuItem
import com.slopus.happy.ui.components.MenuSpec
import com.slopus.happy.ui.components.MaterialSymbols
import com.slopus.happy.ui.components.RemoteImage
import com.slopus.happy.ui.components.glass
import com.slopus.happy.ui.components.rememberGlassBlur
import com.slopus.happy.ui.components.rememberReduceMotion
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.text.pluralResource
import java.io.File

object ConversationComposerTags {
    const val COMPOSER = "conversation.composer"
    /** The glass pill itself, inside [COMPOSER]'s margins. */
    const val PILL = "conversation.composer.pill"
    const val INPUT = "conversation.composer.input"
    const val PRIMARY = "conversation.composer.primary"
    /** The [+] that opens the attachment sheet ([AttachSheet]). */
    const val MORE = "conversation.composer.more"
    const val COUNT = "conversation.composer.attachmentCount"
    /** Past the lines the card shows: the full-screen editor ([ComposerEditor]). */
    const val EXPAND = "conversation.composer.expand"
    /** Compact with pictures waiting, [+] opens this menu: them, and Add to open the sheet. */
    const val MENU = "conversation.composer.menu"
    const val ATTACH = "conversation.composer.attach"
    const val PICTURES = "conversation.composer.pictures"
    const val PICTURE_REMOVE = "conversation.composer.pictures.remove"
}

/** ChatGPT's Work composer, measured on a Fold: a 48 pill at rest, a two-row card of 28 corners in use. */
object ConversationComposerSpec {
    val rest = 48.dp
    val restCorner = 24.dp
    val openCorner = 28.dp
    /**
     * In from the column's edges on each side: the pill's, its suggestions'
     * and the forms tray's ([com.slopus.happy.ui.forms.FormTray]), so all
     * three share one pair of edges.
     */
    val inset = 12.dp
    /** The open card's shape, which the forms tray's card wears too. */
    val cardShape = RoundedCornerShape(openCorner)
    val margin = PaddingValues(horizontal = inset, vertical = 8.dp)
    val fieldPadding = 16.dp
    /** Above and below the field's words. */
    val fieldVertical = 12.dp
    val primary = 36.dp
    /**
     * Between the label and send. Each chip pads its words 8 a side, so the
     * model's words stand 16 from the effort's; with this, the effort's words
     * stand the same 16 from send's circle.
     */
    val labelGap = 8.dp
    val expandGlyph = 18.dp
    const val MAX_LINES = 8
    /** The one row shows this many lines, then scrolls (iOS `compactTextCap`). */
    const val COMPACT_LINES = 2
    /** The least transcript the full card may leave between the bar and itself; under it the composer is one row. */
    val transcriptMin = 120.dp
}

private object Slot {
    const val MORE = "more"
    const val FIELD = "field"
    const val LABEL = "label"
    const val PRIMARY = "primary"
    const val EXPAND = "expand"
}

/**
 * The conversation's composer, ChatGPT's Work shape on frosted glass. At
 * rest one 48 pill: [+], the placeholder, the send circle at its end. In use
 * (focused, holding words or pictures) the same pill grows into a card: the
 * pictures waiting to go, the words on top (up to eight lines, then it
 * scrolls), and under them [+], the model and effort chips
 * ([ConversationModelChips], each opening its own list) and send, which becomes Stop while the agent
 * works and nothing is typed. [+] opens the attachment sheet ([AttachSheet]):
 * the gallery's recent photos and videos and the File tab; its Send sends the
 * picks with the draft as their caption, pictures inline and the rest through
 * the agent's workspace ([com.slopus.happy.conversation.WorkspaceUploads]), and
 * its confirm pill puts them here instead, to go on send.
 * The model menu floats above the composer and keyboard, keeping the draft
 * and caret in place. The pill is glass over [backdrop] (the transcript under
 * it), its tint alone where nothing blurs. With Reduce Motion it changes shape
 * at once. When the open card with one line would leave the transcript under
 * 120 (a phone held sideways with the keyboard up, iOS ac81745ac), or cannot
 * fit at all, it uses one row: [+], the field (two lines, then it scrolls),
 * model/effort and send at the row's foot.
 * Its vertical margins shrink to preserve a 48 dp surface where it fits;
 * picture previews hide while space is short, their count on [+].
 */
@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
internal fun ConversationComposer(
    /** Null for a conversation between people: no agent status, model, effort, or context meter. */
    state: ConversationState?,
    text: String,
    onTextChange: (String) -> Unit,
    onSend: suspend (String, List<AttachmentPreview>) -> Boolean,
    onSent: () -> Unit,
    onStop: () -> Unit = {},
    onModeChange: (Mode) -> Unit = {},
    modifier: Modifier = Modifier,
    /** [onSend] with gallery photos still being read; null reads them before they go. */
    onSendPending: (suspend (String, List<AttachmentPreview>, List<PendingPicture>) -> Boolean)? = null,
    backdrop: GlassSource? = null,
    pictures: ImagePicker? = rememberComposerImages(enabled = true),
    /** "+"'s sheet is up as the composer first shows. */
    opensAttach: Boolean = false,
    /** Raised to take the keyboard into the composer (Return in new work's name). */
    focusAsks: Int = 0,
    /** Where a sent message's words fly from ([SendFlight]). */
    flight: SendFlight? = null,
    /** Shares the caret with the command list over the composer; it sees hardware keys first. */
    cursor: com.slopus.happy.ui.autocomplete.ComposerCursor? = null,
    /** The computer's accounts' plan usage by provider id: the model label warns as its account runs low. */
    usage: Map<String, AccountUsage> = emptyMap(),
    /** A list opened: the computer asks again for the readings of the accounts it lists. */
    onRefreshUsage: (List<String>) -> Unit = {},
    /** Past the lines it shows, the words full screen from this caret ([ComposerEditor]); null offers no expand. */
    onExpand: ((TextRange) -> Unit)? = null,
    /** The full-screen editor closed: the caret it left, taken back here. */
    returned: ComposerReturn? = null,
    /**
     * Where the bar over the transcript ends, from the top of the room the composer is given. With it,
     * the composer goes to one row when the full card would leave the transcript less than
     * [ConversationComposerSpec.transcriptMin] (iOS `ChatScreenLayout.compactBelow`).
     */
    barFoot: Dp? = null,
    /** The agent's workspace: the attach sheet's File tab can name one of its files. */
    workspace: com.slopus.happy.ui.files.WorkspaceSource? = null,
    placeholder: String = stringResource(R.string.session_input_placeholder),
    /** The model, effort and permission chips and their picker; an automaton's are its own settings, never a message's. */
    choosesMode: Boolean = true,
    attachments: ComposerAttachmentBridge? = null,
    extraContent: Boolean = false,
    showAttach: Boolean = true,
    savingEdit: Boolean = false,
    /** The emoji and sticker panel the smiley beside [+] opens ([com.slopus.happy.ui.stickers.ComposerPanel]); null has no smiley. */
    panel: com.slopus.happy.ui.stickers.ComposerPanel? = null,
) {
    RecomposeProbe.mark(ConversationScreenTags.PROBE_COMPOSER)
    val colors = HappyTheme.colors
    val attached = attachments?.items?.map { it.preview } ?: pictures?.images.orEmpty()
    val transfers = attachments?.items?.associateBy { it.preview.id }.orEmpty()
    val accepts = attachments?.accepts ?: AttachAccepts.Agent
    val canPick = showAttach && (attachments == null || attached.size < accepts.maxItems)
    val strip = rememberPictureStrip(attached)
    val hasContent = text.isNotBlank() || attached.isNotEmpty() || extraContent
    val stopping = state?.stopping == true
    val primary = if (state != null) primaryActionOf(hasContent, state) else if (hasContent && attachments?.ready != false) PrimaryAction.Send else PrimaryAction.Idle
    // A stop that failed shakes the button (desktop Shaker.tsx `shakerRef`, iOS `shakePrimary`).
    val stopShake = rememberShake()
    val wasStopping = remember { booleanArrayOf(false) }
    LaunchedEffect(stopping, state?.alert) {
        if (wasStopping[0] && !stopping && state?.alert != null) stopShake.shake()
        wasStopping[0] = stopping
    }
    // The field's own words and selection; text set from outside puts the cursor at its end, or where focus asks.
    // Saved, so a rotation or a return from process death keeps the caret where it was.
    // A person picked from the list leaves the caret after their mention ([ComposerCursor.placement]); typing lets that go.
    val (field, typed) = rememberHoistedTextFieldState(
        text,
        onTextChange = { next ->
            cursor?.placement = null
            onTextChange(next)
        },
        placed = { words -> cursor?.placement?.takeIf { it.text == words }?.selection },
    )
    val focus = remember { FocusRequester() }
    LaunchedEffect(field, cursor) { androidx.compose.runtime.snapshotFlow { field.selection }.collect { cursor?.selection = it } }
    val keyboard = LocalSoftwareKeyboardController.current
    var focused by remember { mutableStateOf(false) }
    var attaching by rememberSaveable { mutableStateOf(opensAttach) }
    val plus = rememberAttachButton { Icon(MaterialSymbols.Add, contentDescription = null, tint = colors.text) }
    var menu by remember { mutableStateOf(false) }
    var picker by rememberSaveable { mutableStateOf<PickerList?>(null) }
    var moreCenterY by remember { mutableIntStateOf(0) }
    // Where + is, read as its popup opens: nothing runs as it moves (the dock rides the keyboard,
    // settles, scrolls with a growing draft). The chips' places, read as their list opens.
    val anchors = remember { arrayOfNulls<LayoutCoordinates>(1) }
    val chips = remember { arrayOfNulls<LayoutCoordinates>(2) }
    fun anchor(i: Int) = anchors[i]?.takeIf { it.isAttached }?.boundsInWindow()?.center?.y?.toInt() ?: 0
    fun chipBounds(list: PickerList) = chips[list.ordinal]?.takeIf { it.isAttached }?.boundsInWindow()?.let {
        androidx.compose.ui.unit.IntRect(it.left.toInt(), it.top.toInt(), it.right.toInt(), it.bottom.toInt())
    }
    fun openPicker(which: PickerList) {
        attaching = false
        menu = false
        picker = which
    }

    val reduceMotion = rememberReduceMotion()
    val density = LocalDensity.current
    // A picture on the clipboard offers Paste in the field's menu and attaches (iOS AgentInputTextView), as
    // one a keyboard inserts does. The picture is what was meant, not the name or address it often carries
    // as text too; copied text alone pastes as words.
    val latestAttachments by rememberUpdatedState(attachments)
    val receivePictures = remember(pictures) {
        ReceiveContentListener { content ->
            val paste = latestAttachments?.onPaste ?: pictures?.let { picker -> { uris: List<android.net.Uri> -> picker.receive(uris) } }
            if (paste == null || !content.hasMediaType(MediaType.Image)) return@ReceiveContentListener content
            val clip = content.clipEntry.clipData
            paste((0 until clip.itemCount).mapNotNull { clip.getItemAt(it).uri })
            null
        }
    }
    // Which links the words hold are chips: this server's.
    val linksHere = com.slopus.happy.ui.autocomplete.LocalLinksHere.current
    if (panel != null) DisposableEffect(panel, field, focus, keyboard, linksHere) {
        val typing = object : com.slopus.happy.ui.stickers.PanelField {
            override fun insert(emoji: String) = field.edit {
                val at = selection
                replace(at.min, at.max, emoji)
                selection = TextRange(at.min + emoji.length)
            }

            override fun erase() {
                val words = field.text.toString()
                val mentions = com.slopus.happy.autocomplete.composerMentions(words, linksHere).map { it.start until it.end }
                val (from, to) = com.slopus.happy.stickers.EmojiKeyboard.erase(words, field.selection.min, field.selection.max, mentions) ?: return
                field.edit {
                    replace(from, to, "")
                    selection = TextRange(from)
                }
            }

            override fun type() {
                focus.requestFocus()
                keyboard?.show()
            }
        }
        panel.field = typing
        onDispose { if (panel.field === typing) panel.field = null }
    }
    // The field's width without the expand button, as last laid out: whether the words are past
    // the lines it shows is measured there, so the button taking its room never decides it.
    val fullWidth = remember { mutableIntStateOf(0) }
    // How many lines the one row shows as last laid out: two where they fit, else one.
    val compactLines = remember { mutableIntStateOf(1) }
    val measurer = rememberTextMeasurer(cacheSize = 0)
    val bodyStyle = MaterialTheme.typography.bodyLarge
    // The field's words as last laid out, and where the field is: what a sent message flies from.
    val fieldLayout = remember { arrayOfNulls<() -> TextLayoutResult?>(1) }
    val fieldAt = remember { arrayOfNulls<LayoutCoordinates>(1) }
    // The same layout for the chips drawn behind the words, which follow it and its scroll.
    var shownLayout by remember { mutableStateOf<(() -> TextLayoutResult?)?>(null) }
    val fieldScroll = rememberScrollState()

    /** Sends [sent]'s words flying from the field, as laid out and where they are, if they all show in it. */
    fun fly(sent: String) {
        val layout = fieldLayout[0]?.invoke() ?: return
        val at = fieldAt[0]?.takeIf { it.isAttached } ?: return
        val inset = with(density) { ConversationComposerSpec.fieldVertical.toPx() }
        if (layout.size.height > at.size.height - 2 * inset + 1) return
        flight?.launch(sent, layout, at.positionInRoot() + Offset(0f, inset), density, colors.text)
    }

    // The draft and what waits go together; new work keeps them until it is made.
    val submissionScope = androidx.compose.runtime.rememberCoroutineScope()
    var committing by remember { mutableStateOf(false) }
    val latestText by rememberUpdatedState(text)
    fun submit(extra: List<AttachmentPreview> = emptyList(), pending: List<PendingPicture> = emptyList()) {
        if (committing) return
        val sent = text
        val alone = attached.isEmpty() && extra.isEmpty() && pending.isEmpty()
        if (attachments != null && extra.isNotEmpty()) {
            attachments.onAdd(extra, true)
            return
        }
        val selected = attached.toList()
        submissionScope.launch(start = CoroutineStart.UNDISPATCHED) {
            committing = true
            try {
                val went = if (pending.isEmpty() || onSendPending == null) onSend(sent, selected + extra) else onSendPending(sent, selected + extra, pending)
                if (went) {
                    if (alone && !reduceMotion) fly(sent)
                    pictures?.state?.images?.removeAll(selected.toSet())
                    if (latestText == sent) onSent()
                } else if (extra.isNotEmpty()) {
                    pictures?.state?.images?.addAll(extra)
                }
            } finally { committing = false }
        }
    }

    val remove = attachments?.onRemove ?: { id: String -> pictures?.remove(id); Unit }

    // The sheet's confirmed picks wait here with the words, the keyboard up once it has gone.
    var attachedFocus by remember { mutableStateOf(false) }

    // With its panel up as with the keyboard, so it keeps its shape as they swap.
    val paneled = panel != null && (panel.open || panel.typing)
    val open = focused || paneled || text.isNotEmpty() || attached.isNotEmpty()
    val corner by animateDpAsState(
        if (open) ConversationComposerSpec.openCorner else ConversationComposerSpec.restCorner,
        if (reduceMotion) snap() else spring(stiffness = 700f),
        label = "composer corner",
    )
    val shape = RoundedCornerShape(corner)
    val blurs = rememberGlassBlur()

    val lineHeight = with(LocalDensity.current) { MaterialTheme.typography.bodyLarge.lineHeight.toDp() }
    val labelHeight = with(LocalDensity.current) { MaterialTheme.typography.labelLarge.lineHeight.toDp() }
    val minimumField = lineHeight + 24.dp
    val minimumActions = maxOf(ConversationComposerSpec.rest, labelHeight + 24.dp)
    val minimumCompact = maxOf(minimumField, minimumActions)
    val warning = state?.takeIf { choosesMode }?.catalog?.let { catalog -> (state.mode ?: catalog.defaults)?.let { usage[it.providerId]?.warning } }
    ComposerViewport(
        minimumField + minimumActions + if (attached.isEmpty()) 0.dp else 76.dp,
        minimumCompact,
        modifier,
        keep = barFoot?.let { it + ConversationComposerSpec.transcriptMin } ?: 0.dp,
    ) { compact ->
        // Telegram's expand: once the words scroll (past the card's eight lines, or the one row's one).
        val shownLines = if (compact) compactLines.intValue else ConversationComposerSpec.MAX_LINES
        val words = field.text
        val width = fullWidth.intValue
        val expands = onExpand != null && width > 0 && words.isNotEmpty() &&
            remember(words, width, bodyStyle, linksHere) { measurer.measure(words.toString().let { com.slopus.happy.autocomplete.shownDraft(it, com.slopus.happy.autocomplete.composerMentions(it, linksHere)) }, bodyStyle, constraints = Constraints(maxWidth = width)).lineCount } > shownLines
        val showCount = compact && attached.isNotEmpty()
        val moreLabel = stringResource(R.string.conversation_composer_more) + if (showCount) ", " + pluralResource(R.plurals.conversation_attached_picture_count, attached.size, attached.size) else ""
        Column(
            Modifier
                .fillMaxWidth()
                .glass(backdrop, shape, GlassColors.of(colors), blurs)
                .clip(shape)
                .testTag(ConversationComposerTags.PILL),
        ) {
            PictureStripVisibility(attached.isNotEmpty() && !compact, immediate = compact) {
                ComposerPictures(attached, strip, onRemove = remove, transfers = transfers, onRetry = attachments?.onRetry)
            }
            ComposerLayout(open, compact, if (compact || !open) minimumCompact else minimumActions, fullWidth, lineHeight, compactLines, still = reduceMotion || compact) {
                Row(Modifier.layoutId(Slot.MORE), verticalAlignment = Alignment.CenterVertically) {
                if (showAttach) Box {
                    IconButton(onClick = { picker = null; moreCenterY = anchor(0); if (showCount) menu = true else attaching = true }, modifier = Modifier.testTag(ConversationComposerTags.MORE)
                        .attachButton(plus)
                        .semantics { contentDescription = moreLabel }
                        .onPlaced { anchors[0] = it }, enabled = canPick || showCount) {
                        BadgedBox(badge = {
                            if (showCount) Badge(containerColor = colors.text, contentColor = colors.surface) {
                                Text(attached.size.toString(), Modifier.testTag(ConversationComposerTags.COUNT).clearAndSetSemantics {})
                            }
                        }) {
                            Icon(MaterialSymbols.Add, contentDescription = null, tint = colors.text)
                        }
                    }
                // No attach button (a message being edited): the words keep the pill's own inset at their start.
                } else Box(Modifier.width(if (panel == null) ConversationComposerSpec.fieldPadding else 4.dp))
                if (panel != null) SmileyButton(panel)
                }
                BasicTextField(
                    state = field,
                    inputTransformation = typed,
                    outputTransformation = rememberComposerMentions(),
                    textStyle = MaterialTheme.typography.bodyLarge.copy(color = colors.text),
                    cursorBrush = SolidColor(colors.text),
                    lineLimits = TextFieldLineLimits.MultiLine(maxHeightInLines = ConversationComposerSpec.MAX_LINES),
                    onTextLayout = { result -> fieldLayout[0] = result; shownLayout = result },
                    scrollState = fieldScroll,
                    decorator = { inner ->
                        Box(Modifier.padding(vertical = ConversationComposerSpec.fieldVertical)) {
                            if (field.text.isEmpty()) {
                                Text(
                                    placeholder,
                                    style = MaterialTheme.typography.bodyLarge,
                                    color = colors.textSecondary,
                                    maxLines = 1,
                                )
                            }
                            Box(Modifier.composerChips({ shownLayout?.invoke() }, fieldScroll), propagateMinConstraints = true) { inner() }
                        }
                    },
                    modifier = Modifier
                        .layoutId(Slot.FIELD)
                        .focusRequester(focus)
                        .onFocusChanged { focused = it.isFocused }
                        .onPreviewKeyEvent { cursor?.onKey?.invoke(it) == true }
                        .then(if (pictures != null || attachments?.onPaste != null) Modifier.contentReceiver(receivePictures) else Modifier)
                        .onPlaced { fieldAt[0] = it }
                        .testTag(ConversationComposerTags.INPUT),
                )
                if (expands) ExpandButton(reduceMotion, Modifier.layoutId(Slot.EXPAND)) { onExpand?.invoke(field.selection) }
                if (open && state != null && choosesMode) {
                    ConversationModelChips(
                        catalog = state.catalog,
                        mode = state.mode,
                        warning = warning,
                        onOpen = ::openPicker,
                        anchors = chips,
                        modifier = Modifier.layoutId(Slot.LABEL),
                    )
                }
                val live = !committing && (primary == PrimaryAction.Send || primary == PrimaryAction.Stop)
                Box(Modifier.layoutId(Slot.PRIMARY).padding(end = 6.dp).shake(stopShake)) {
                    FilledIconButton(
                        onClick = {
                            when (primary) {
                                PrimaryAction.Send -> submit()
                                PrimaryAction.Stop -> if (!stopping) onStop()
                                else -> Unit
                            }
                        },
                        enabled = live,
                        colors = IconButtonDefaults.filledIconButtonColors(
                            containerColor = colors.text,
                            contentColor = colors.surface,
                            disabledContainerColor = colors.textSecondary.copy(alpha = 0.45f),
                            disabledContentColor = colors.surface,
                        ),
                        modifier = Modifier.size(ConversationComposerSpec.primary).testTag(ConversationComposerTags.PRIMARY),
                    ) {
                        // Send and Stop are one button changing its glyph (iOS AgentInputPrimaryGlyphMotion).
                        val glyph = when {
                            stopping -> PrimaryGlyphKind.Busy
                            primary == PrimaryAction.Stop -> PrimaryGlyphKind.Stop
                            else -> PrimaryGlyphKind.Send
                        }
                        PrimaryGlyph(glyph) { shown ->
                            when (shown) {
                                PrimaryGlyphKind.Busy -> CircularProgressIndicator(Modifier.size(16.dp), color = colors.surface, strokeWidth = 2.dp)
                                PrimaryGlyphKind.Stop -> Icon(MaterialSymbols.Stop, stringResource(R.string.conversation_stop), Modifier.size(20.dp))
                                PrimaryGlyphKind.Send -> if (savingEdit) com.slopus.happy.ui.components.Icon(
                                    com.slopus.happy.ui.components.Ionicon.Checkmark, 20.dp, colors.surface,
                                    contentDescription = stringResource(R.string.common_save),
                                ) else Icon(MaterialSymbols.ArrowUpward, stringResource(R.string.conversation_send), Modifier.size(20.dp))
                            }
                        }
                    }
                }
            }
        }
        ConversationPopup(
            expanded = menu,
            title = stringResource(R.string.conversation_composer_more),
            onDismiss = { menu = false },
            anchorCenterY = moreCenterY,
            alignEnd = false,
            width = 280.dp,
            modifier = Modifier.testTag(ConversationComposerTags.MENU),
        ) {
            LazyColumn(contentPadding = PaddingValues(vertical = 8.dp)) {
                item { ComposerPictures(attached, strip, onRemove = remove, transfers = transfers, onRetry = attachments?.onRetry) }
                if (canPick) item {
                    HappyMenuItem(
                        label = stringResource(R.string.attach_title),
                        leading = { Icon(MaterialSymbols.Add, contentDescription = null, Modifier.size(MenuSpec.icon)) },
                        onClick = { menu = false; attaching = true },
                        modifier = Modifier.testTag(ConversationComposerTags.ATTACH),
                    )
                }
            }
        }
        AttachSheet(
            open = attaching && showAttach,
            accepts = accepts,
            caption = text,
            onCaptionChange = onTextChange,
            onSend = { staged -> submit(staged) },
            onSendPending = onSendPending?.let { { staged, pending -> submit(staged, pending) } },
            onAttach = { staged ->
                if (attachments != null) attachments.onAdd(staged, false)
                else pictures?.state?.let { waiting -> waiting.images.addAll(staged.take(waiting.remaining.coerceAtLeast(0))) }
                attachedFocus = true
            },
            onClosed = { attaching = false },
            room = accepts.maxItems - attached.size,
            button = plus,
            workspace = workspace,
            takesPhotos = pictures != null || attachments != null,
        )
        if (state != null && choosesMode) ModelPicker(
            open = picker,
            catalog = state.catalog,
            mode = state.mode,
            usage = usage,
            anchor = ::chipBounds,
            onModeChange = onModeChange,
            onClose = { picker = null },
            onOpened = onRefreshUsage,
        )
        // The viewport subcomposes its content during measurement. Request
        // focus here, after its editor exists, rather than in the parent.
        LaunchedEffect(state?.composerFocus?.serial) {
            val ask = state?.composerFocus ?: return@LaunchedEffect
            field.edit { selection = TextRange(ask.cursor.coerceIn(0, length)) }
            focus.requestFocus()
            keyboard?.show()
        }
        LaunchedEffect(focusAsks) {
            if (focusAsks == 0) return@LaunchedEffect
            focus.requestFocus()
            keyboard?.show()
        }
        // Once the sheet's window has gone, so the field can take focus back.
        LaunchedEffect(attachedFocus, attaching) {
            if (!attachedFocus || attaching) return@LaunchedEffect
            attachedFocus = false
            focus.requestFocus()
            keyboard?.show()
        }
        // Back from the full-screen editor: its caret, and the keyboard taken before it goes, so it stays up.
        LaunchedEffect(returned?.serial) {
            val back = returned ?: return@LaunchedEffect
            field.edit { selection = TextRange(back.selection.start.coerceIn(0, length), back.selection.end.coerceIn(0, length)) }
            if (back.focused) focus.requestFocus()
        }
    }
}

/**
 * The smiley, right after [+] in either shape of the composer: 40 by 48, its
 * glyph 24. It opens the emoji and sticker panel in the keyboard's place,
 * and with it up is a keyboard that brings the keyboard back, one fading
 * into the other where it stands.
 */
@Composable
private fun SmileyButton(panel: com.slopus.happy.ui.stickers.ComposerPanel) {
    val label = stringResource(if (panel.open) R.string.stickers_keyboard else R.string.stickers_open)
    Box(
        Modifier
            .size(width = 40.dp, height = ConversationComposerSpec.rest)
            .clip(androidx.compose.foundation.shape.CircleShape)
            .clickable(role = androidx.compose.ui.semantics.Role.Button) { if (panel.open) panel.type() else panel.open() }
            .semantics { contentDescription = label }
            .testTag(com.slopus.happy.ui.stickers.StickerPanelTags.SMILEY),
        contentAlignment = Alignment.Center,
    ) {
        val keyboard by androidx.compose.animation.core.animateFloatAsState(
            if (panel.open) 1f else 0f,
            if (rememberReduceMotion()) snap() else androidx.compose.animation.core.tween(200, easing = androidx.compose.animation.core.EaseInOut),
            label = "smiley",
        )
        com.slopus.happy.ui.components.Icon(com.slopus.happy.ui.components.Ionicon.HappyOutline, 24.dp, HappyTheme.colors.text, Modifier.graphicsLayer { alpha = 1f - keyboard })
        Icon(MaterialSymbols.Keyboard, contentDescription = null, tint = HappyTheme.colors.text, modifier = Modifier.graphicsLayer { alpha = keyboard })
    }
}

/** The full-screen editor closed with the caret at [selection], the keyboard up if [focused]; [serial] tells one close from the next. */
@androidx.compose.runtime.Immutable
class ComposerReturn(val selection: TextRange, val focused: Boolean, val serial: Int)

/**
 * The full-screen editor's button (iOS `expandButton`): send's size, centred
 * over send, as far in from the card's top as send is from its foot; its
 * glyph 18, two thin arrows in a faint secondary grey. It shows where it stands, fading in over 0.1 s.
 */
@Composable
private fun ExpandButton(reduceMotion: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val colors = HappyTheme.colors
    val shown = remember { androidx.compose.animation.core.Animatable(if (reduceMotion) 1f else 0f) }
    LaunchedEffect(Unit) { shown.animateTo(1f, androidx.compose.animation.core.tween(100)) }
    Box(modifier.padding(end = 6.dp).graphicsLayer { alpha = shown.value }) {
        IconButton(
            onClick = onClick,
            modifier = Modifier.size(ConversationComposerSpec.primary).testTag(ConversationComposerTags.EXPAND),
        ) {
            Icon(
                com.slopus.happy.ui.components.MaterialSymbols.OpenInFull,
                contentDescription = stringResource(R.string.conversation_editor_expand),
                modifier = Modifier.size(ConversationComposerSpec.expandGlyph),
                tint = colors.textSecondary.copy(alpha = 0.55f),
            )
        }
    }
}

/**
 * The pill's insides, one field whichever shape, so focus and the caret
 * survive the change. At rest: [+] | field | send, centred on one 48 row.
 * Open: the field across the top, 16 in, and under it a 48 row of [+],
 * then the label and send at the end.
 */
@Composable
private fun ComposerLayout(
    open: Boolean,
    compact: Boolean,
    minimumRowHeight: Dp,
    fullWidth: androidx.compose.runtime.MutableIntState,
    lineHeight: Dp,
    compactLines: androidx.compose.runtime.MutableIntState,
    /** It takes its new height at once. */
    still: Boolean,
    content: @Composable () -> Unit,
) {
    val scope = androidx.compose.runtime.rememberCoroutineScope()
    val growth = remember { ComposerGrowth(scope) }
    Layout(content) { measurables, constraints ->
        val width = constraints.maxWidth
        val loose = Constraints(maxWidth = width, maxHeight = constraints.maxHeight)
        fun slot(id: String) = measurables.firstOrNull { it.layoutId == id }
        val more = slot(Slot.MORE)!!.measure(loose)
        val primary = slot(Slot.PRIMARY)!!.measure(loose)
        val rowHeight = maxOf(minimumRowHeight.roundToPx(), more.height, primary.height).coerceAtMost(constraints.maxHeight)
        val expand = slot(Slot.EXPAND)?.measure(loose)
        val gap = ConversationComposerSpec.labelGap.roundToPx()
        // Read by the composer to tell whether the words scroll; written only when it changes.
        fun full(fieldWidth: Int) { if (fullWidth.intValue != fieldWidth) fullWidth.intValue = fieldWidth }
        if (!open || compact) {
            val label = if (open) slot(Slot.LABEL)?.measure(Constraints(maxWidth = ((width - more.width - primary.width) / 2 - gap).coerceAtLeast(0), maxHeight = rowHeight)) else null
            val wide = (width - more.width - primary.width - (label?.let { it.width + gap } ?: 0)).coerceAtLeast(0)
            full(wide)
            // The expand button stands at the field's end, the words clear of it.
            val fieldWidth = (wide - (expand?.width ?: 0)).coerceAtLeast(0)
            // Two lines where the room lets them, then it scrolls (iOS `compactTextCap`).
            val line = lineHeight.roundToPx().coerceAtLeast(1)
            val padding = 2 * ConversationComposerSpec.fieldVertical.roundToPx()
            val cap = (ConversationComposerSpec.COMPACT_LINES * line + padding).coerceAtMost(constraints.maxHeight).coerceAtLeast(rowHeight)
            val lines = ((cap - padding) / line).coerceIn(1, ConversationComposerSpec.COMPACT_LINES)
            if (compactLines.intValue != lines) compactLines.intValue = lines
            val field = slot(Slot.FIELD)!!.measure(Constraints(minWidth = fieldWidth, maxWidth = fieldWidth, maxHeight = cap))
            val height = maxOf(rowHeight, field.height, label?.height ?: 0).coerceAtMost(constraints.maxHeight)
            // The buttons stand where they do beside one line, at the row's foot, however many it grows to.
            val foot = height - rowHeight
            fun row(h: Int) = foot + (rowHeight - h) / 2
            // Shrinking to it from the card, it stands at the foot all the way.
            val shown = growth.shown(height, still).coerceIn(height, maxOf(height, constraints.maxHeight))
            val top = shown - height
            layout(width, shown) {
                more.place(0, top + row(more.height))
                field.place(more.width, top + if (field.height > rowHeight) 0 else row(field.height))
                expand?.place(more.width + fieldWidth, top + (if (field.height > rowHeight) 0 else foot) + (rowHeight - expand.height) / 2)
                primary.place(width - primary.width, top + row(primary.height))
                label?.place(width - primary.width - gap - label.width, top + row(label.height))
            }
        } else {
            val inset = ConversationComposerSpec.fieldPadding.roundToPx()
            full((width - 2 * inset).coerceAtLeast(0))
            // Over send in its column, as far down from the card's top as send is up from its foot;
            // the words wrap clear of it.
            val fieldWidth = (if (expand != null) width - inset - expand.width else width - 2 * inset).coerceAtLeast(0)
            val field = slot(Slot.FIELD)!!.measure(Constraints(minWidth = fieldWidth, maxWidth = fieldWidth, maxHeight = (constraints.maxHeight - rowHeight).coerceAtLeast(0)))
            val label = slot(Slot.LABEL)?.measure(Constraints(maxWidth = (width - more.width - primary.width - gap).coerceAtLeast(0), maxHeight = rowHeight))
            val height = field.height + rowHeight
            // The buttons stand at the foot, which stays where it is; the card grows up from it.
            val shown = growth.shown(height, still).coerceIn(minOf(rowHeight, height), maxOf(height, constraints.maxHeight))
            val row = shown - rowHeight
            layout(width, shown) {
                if (row >= field.height) field.place(inset, 0)
                else field.placeWithLayer(inset, 0) {
                    // The words come in once there is room for their whole first line, never cut through; a line more is
                    // there at once, over the empty top of the buttons' row, and only what would reach the buttons waits.
                    val spare = (rowHeight - 24.dp.roundToPx()).coerceAtLeast(0) / 2
                    val foot = row + spare
                    val pad = ConversationComposerSpec.fieldVertical.roundToPx()
                    alpha = composerWordsAlpha(foot, line = pad + lineHeight.roundToPx(), whole = minOf(field.height, 2 * pad + lineHeight.roundToPx()) + spare)
                    clip = true
                    shape = androidx.compose.foundation.shape.GenericShape { size, _ -> addRect(androidx.compose.ui.geometry.Rect(0f, 0f, size.width, foot.toFloat())) }
                }
                expand?.place(width - expand.width, (rowHeight - expand.height) / 2)
                more.place(0, row + (rowHeight - more.height) / 2)
                primary.place(width - primary.width, row + (rowHeight - primary.height) / 2)
                label?.place(width - primary.width - gap - label.width, row + (rowHeight - label.height) / 2)
            }
        }
    }
}

/** The words' alpha as the card uncovers them down to [foot]: none while that is over the first line's foot ([line]), all of it by [whole]. */
internal fun composerWordsAlpha(foot: Int, line: Int, whole: Int): Float =
    if (foot < line) 0f else if (foot >= whole) 1f else (foot - line) / (whole - line).toFloat()

/**
 * The height [ComposerLayout] shows on its way from one to another. The
 * layout itself is given it, not a modifier round it, which would lay the
 * new height out from its top and leave the buttons past the pill's foot
 * until it had grown.
 */
private class ComposerGrowth(private val scope: kotlinx.coroutines.CoroutineScope) {
    private var height: androidx.compose.animation.core.Animatable<Float, androidx.compose.animation.core.AnimationVector1D>? = null
    private var target = 0

    /** Read where it is measured: what it is this frame, going to [to]. */
    fun shown(to: Int, still: Boolean): Int {
        val height = height ?: androidx.compose.animation.core.Animatable(to.toFloat()).also { height = it; target = to }
        if (to != target) {
            target = to
            scope.launch { if (still) height.snapTo(to.toFloat()) else height.animateTo(to.toFloat(), spring(stiffness = 700f)) }
        }
        val now = height.value
        return if (still) to else kotlin.math.round(now).toInt()
    }
}

/**
 * Keep the full card when it fits and leaves [keep] above it, judged from
 * the card with one line so neither typing nor going to one row flips it;
 * otherwise use one row and spend spare height on margins. The card stands
 * 8 above the foot either way, so opening it never moves its bottom edge.
 */
@Composable
private fun ComposerViewport(
    minimumOpen: Dp,
    minimumCompact: Dp,
    modifier: Modifier,
    /** Room the full card must leave above itself, or it is one row: decided from the card with one line, never as it is. */
    keep: Dp = 0.dp,
    content: @Composable (Boolean) -> Unit,
) {
    // The margins are worked out where it measures, so the room round it changing (the keyboard
    // settling) measures the pill again and composes it only when it changes shape.
    SubcomposeLayout(modifier.fillMaxWidth().testTag(ConversationComposerTags.COMPOSER)) { constraints ->
        val compact = constraints.hasBoundedHeight && constraints.maxHeight.toDp() < minimumOpen + 8.dp + 8.dp + keep
        // Split whole spare pixels so rounding each margin cannot steal
        // one pixel from the minimum touch surface at fractional densities.
        val vertical = if (compact) ((constraints.maxHeight - minimumCompact.roundToPx()).coerceAtLeast(0) / 2).coerceAtMost(8.dp.roundToPx()) else 8.dp.roundToPx()
        val bottom = vertical
        val horizontal = ConversationComposerSpec.inset.roundToPx()
        val inner = constraints.copy(minWidth = 0, minHeight = 0).offset(-2 * horizontal, -vertical - bottom)
        val placeables = subcompose(Unit) { content(compact) }.map { it.measure(inner) }
        val width = if (constraints.hasBoundedWidth) constraints.maxWidth else (placeables.maxOfOrNull { it.width } ?: 0) + 2 * horizontal
        val pill = placeables.maxOfOrNull { it.height } ?: 0
        val height = constraints.constrainHeight(pill + vertical + bottom)
        layout(width, height) {
            placeables.forEach { it.place(horizontal, vertical) }
        }
    }
}

internal data class ComposerAttachment(
    val preview: AttachmentPreview,
    val uploading: Boolean = false,
    val progress: Float? = null,
    val error: String? = null,
    val retryable: Boolean = true,
)

/** Attachment picking is shared; upload policy, staging ownership and retry belong to the caller. */
internal class ComposerAttachmentBridge(
    val accepts: AttachAccepts,
    val items: List<ComposerAttachment>,
    val ready: Boolean,
    val onAdd: (files: List<AttachmentPreview>, sendWhenReady: Boolean) -> Unit,
    val onRemove: (String) -> Unit,
    val onRetry: (String) -> Unit,
    val onPaste: ((List<android.net.Uri>) -> Unit)? = null,
)

@Composable
internal fun ComposerSuggestionDock(autocomplete: com.slopus.happy.ui.autocomplete.ComposerAutocomplete, backdrop: GlassSource? = null) {
    Box(
        Modifier
            .contentMaxWidth(LocalWindowLayout.current)
            .fillMaxWidth()
            .height(0.dp)
            .offset(y = ConversationComposerSpec.margin.calculateTopPadding())
            .padding(horizontal = ConversationComposerSpec.inset)
            .wrapContentHeight(Alignment.Bottom, unbounded = true),
    ) { com.slopus.happy.ui.autocomplete.ComposerSuggestions(autocomplete, backdrop = backdrop) }
}

@Composable
private fun ComposerPictures(
    images: List<AttachmentPreview>, strip: PictureStripState, onRemove: (String) -> Unit,
    transfers: Map<String, ComposerAttachment> = emptyMap(), onRetry: ((String) -> Unit)? = null,
) {
    PictureStripFrame(strip, Modifier.fillMaxWidth().padding(top = 12.dp).testTag(ConversationComposerTags.PICTURES), thumb = { ComposerPicture(it, onRemove = {}) }) {
        // Full width, so a picture sliding into a place freed is never cut at the row's end.
        LazyRow(
            modifier = Modifier.fillMaxWidth(),
            contentPadding = PaddingValues(horizontal = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            items(images, key = { it.id }) { picture ->
                ComposerPicture(picture, onRemove, pictureMotion(picture.id, strip), transfers[picture.id], onRetry)
            }
        }
    }
}

@Composable
private fun ComposerPicture(picture: AttachmentPreview, onRemove: (String) -> Unit, modifier: Modifier = Modifier, transfer: ComposerAttachment? = null, onRetry: ((String) -> Unit)? = null) {
    Box(modifier.size(64.dp)) {
        if (picture.mimeType.startsWith("image/")) {
            RemoteImage(picture.uri, contentDescription = picture.name, contentScale = ContentScale.Crop, modifier = Modifier.size(64.dp).clip(MaterialTheme.shapes.medium))
        } else {
            AttachedFileTile(picture.name, Modifier.size(64.dp).clip(MaterialTheme.shapes.medium))
        }
        if (transfer?.uploading == true) {
            Box(Modifier.matchParentSize().clip(MaterialTheme.shapes.medium).background(Color.Black.copy(alpha = .4f)), contentAlignment = Alignment.Center) {
                val progress = transfer.progress?.takeIf { it < 1f }
                if (progress == null) CircularProgressIndicator(Modifier.size(24.dp), color = Color.White, strokeWidth = 2.dp)
                else androidx.compose.material3.CircularProgressIndicator(progress = { progress }, modifier = Modifier.size(24.dp), color = Color.White, strokeWidth = 2.dp)
            }
        }
        val error = transfer?.error
        if (error != null) {
            Box(Modifier.matchParentSize().clip(MaterialTheme.shapes.medium).background(Color.Black.copy(alpha = .60f))
                .semantics { contentDescription = error }, contentAlignment = Alignment.Center) {
                if (transfer.retryable && onRetry != null) IconButton(onClick = { onRetry(picture.id) }) {
                    com.slopus.happy.ui.components.Icon(com.slopus.happy.ui.components.Ionicon.Refresh, 22.dp, Color.White,
                        contentDescription = stringResource(R.string.common_retry))
                } else com.slopus.happy.ui.components.Icon(com.slopus.happy.ui.components.Ionicon.AlertCircleOutline, 22.dp, Color.White)
            }
        }
        FilledTonalIconButton(
            onClick = { onRemove(picture.id) },
            modifier = Modifier.align(Alignment.TopEnd).padding(2.dp).size(24.dp).testTag(ConversationComposerTags.PICTURE_REMOVE),
        ) {
            Icon(MaterialSymbols.Close, stringResource(R.string.conversation_remove_picture), Modifier.size(16.dp))
        }
    }
}

/** What the primary button draws, morphing from one to the next ([PrimaryGlyph]). */
private enum class PrimaryGlyphKind { Send, Stop, Busy }
