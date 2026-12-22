package com.slopus.happy.ui.messaging

import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.HappyReferenceKind
import com.slopus.happy.agent.HappyUrls
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.attachments.AttachAccepts
import com.slopus.happy.attachments.AttachmentPreview
import com.slopus.happy.autocomplete.Suggestion
import com.slopus.happy.autocomplete.SuggestionSource
import com.slopus.happy.autocomplete.TextSelection
import com.slopus.happy.autocomplete.draftMentions
import com.slopus.happy.autocomplete.findActiveWord
import com.slopus.happy.autocomplete.MentionPlaces
import com.slopus.happy.autocomplete.channelWord
import com.slopus.happy.autocomplete.mentionMarkdown
import com.slopus.happy.autocomplete.searchChannels
import com.slopus.happy.autocomplete.searchMentions
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.messaging.ChannelMention
import com.slopus.happy.messaging.ChannelMessage
import com.slopus.happy.messaging.HappyAgent
import com.slopus.happy.messaging.MAX_MENTIONS
import com.slopus.happy.messaging.MAX_MESSAGING_FILES
import com.slopus.happy.messaging.MESSAGING_FILE_LIMIT
import com.slopus.happy.messaging.MESSAGING_PHOTO_LIMIT
import com.slopus.happy.messaging.MessagingDraftFile
import com.slopus.happy.messaging.MessagingRefusal
import com.slopus.happy.references.HappyMarkdownLinks
import com.slopus.happy.ui.autocomplete.rememberComposerAutocomplete
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.GlassSource
import com.slopus.happy.ui.components.glass
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.conversation.ComposerAttachment
import com.slopus.happy.ui.conversation.ComposerAttachmentBridge
import com.slopus.happy.ui.conversation.ComposerEditor
import com.slopus.happy.ui.conversation.ComposerReturn
import com.slopus.happy.ui.conversation.ComposerSuggestionDock
import com.slopus.happy.ui.conversation.ConversationComposer
import com.slopus.happy.ui.conversation.ConversationComposerSpec
import com.slopus.happy.ui.conversation.QuotePicture
import com.slopus.happy.ui.conversation.SendFlight
import com.slopus.happy.ui.conversation.quoteWords
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.theme.HappyTheme

private val ChannelFiles = AttachAccepts.Agent.copy(maxFileBytes = MESSAGING_FILE_LIMIT, maxPhotoBytes = MESSAGING_PHOTO_LIMIT, maxItems = MAX_MESSAGING_FILES, normalizePhotos = false)

/**
 * Channels offer the reader's own Happy first ([Suggestion.Happy], where the
 * server has channel agents, [happy]) while the word could still be `@happy`,
 * then `@channel` ([Suggestion.Channel], in a channel whose server takes it,
 * [everyone]) while the word could still be that, then its [members], then
 * everyone else on the server ([others]), then the reader's Surfaces, bots,
 * tasks and project chats ([places]), with the agent composer's rows and
 * caret handling; a `#` word offers every channel the reader can open
 * ([searchChannels], [channels]). Only members go into a message's
 * mentions ([channelDraftMessage]): the server refuses any other, so a
 * teammate from outside is their link in the words alone.
 * [onEveryone] hears `@channel` picked, so the send can say so.
 */
internal class ChannelMentionSuggestions(
    private val members: List<TeamUser>,
    private val happy: Boolean = true,
    private val everyone: Boolean = false,
    private val places: () -> MentionPlaces = { MentionPlaces.Empty },
    private val others: List<TeamUser> = emptyList(),
    private val channels: (suspend () -> List<com.slopus.happy.autocomplete.MentionChannel>)? = null,
    private val onEveryone: () -> Unit = {},
) : SuggestionSource {
    override fun query(text: String, selection: TextSelection): String? =
        findActiveWord(text, selection, listOf('@', '#'))?.activeWord?.let(::channelWord)?.takeIf { !it.startsWith("#") || channels != null || places().channels.isNotEmpty() }

    override suspend fun suggestions(query: String): List<Suggestion> {
        if (query.startsWith("#")) return searchChannels(query.substring(1), channels?.invoke() ?: places().channels)
        val typed = query.removePrefix("@")
        val agent = if (happy && HappyAgent.TOKEN.removePrefix("@").startsWith(typed, ignoreCase = true)) listOf(Suggestion.Happy) else emptyList()
        val channel = if (everyone && ChannelMention.TOKEN.removePrefix("@").startsWith(typed, ignoreCase = true)) listOf(Suggestion.Channel) else emptyList()
        // The members in name order, then everyone else.
        return agent + channel + searchMentions(typed, members + others, places(), present = members.mapTo(HashSet()) { it.id })
    }

    override fun pick(suggestion: Suggestion): Boolean {
        if (suggestion == Suggestion.Channel) onEveryone()
        return false
    }
}

/** Whether a send mentions everyone: `@channel` was picked ([picked]) and the words still hold it. */
internal fun channelMentionsEveryone(picked: Boolean, words: String): Boolean = picked && ChannelMention.WORD.containsMatchIn(words)

/**
 * The draft carries explicit user links; the wire carries plain text and
 * separate IDs. A member's link goes as "@Name" with their ID in the
 * mentions; anyone else's stays its link in the words, which every client
 * reads as "@Name", and is never in the mentions, which the server holds to
 * the channel's members.
 */
internal fun channelDraftMessage(draft: String, members: Collection<String>): Pair<String, List<String>> {
    val mentions = draftMentions(draft)
    if (mentions.isEmpty()) return draft.trim() to emptyList()
    val links = HappyMarkdownLinks.matches(draft).associateBy { it.start }
    val inside = mentions.filter { mention ->
        val link = links[mention.start]?.let { HappyUrls.parse(it.url)?.link } as? HappyLink.Reference
        link != null && link.kind == HappyReferenceKind.User && link.id in members
    }
    val ids = inside.mapNotNull { (HappyUrls.parse(links.getValue(it.start).url)?.link as HappyLink.Reference).id }.distinct().take(MAX_MENTIONS)
    val words = buildString(draft.length) {
        var at = 0
        for (mention in inside) {
            append(draft, at, mention.start)
            append(mention.shown)
            at = mention.end
        }
        append(draft, at, draft.length)
    }
    return words.trim() to ids
}

private fun ChannelMessage.editDraft(people: Map<String, TeamUser>): String {
    val links = mentions.mapNotNull(people::get).mapNotNull { user -> mentionMarkdown(user)?.let { "@${user.name}" to it } }.toMap()
    if (links.isEmpty()) return text
    val pattern = links.keys.sortedByDescending { it.length }.joinToString("|") { Regex.escape(it) }
    return Regex("(?:$pattern)(?![\\p{L}\\p{N}_])").replace(text) { links.getValue(it.value) }
}

/**
 * What the composer holds, kept by the page so its dock and its full
 * screen editor ([ChannelComposerEditor]) write the same words: the draft,
 * or the message being edited; [expanded] is the caret the editor opened
 * on, packed start and end, or -1 while it is down.
 */
@Stable
internal class ChannelDraft(
    val text: String,
    val change: (String) -> Unit,
    private val expanded: androidx.compose.runtime.MutableLongState,
    private val returns: androidx.compose.runtime.MutableState<ComposerReturn?>,
) {
    val caret: TextRange? get() = expanded.longValue.let { if (it < 0) null else TextRange((it ushr 32).toInt(), it.toInt()) }
    val returned: ComposerReturn? get() = returns.value

    fun expand(at: TextRange) {
        if (expanded.longValue < 0) expanded.longValue = (at.start.toLong() shl 32) or at.end.toLong()
    }

    fun collapse(selection: TextRange, focused: Boolean) {
        returns.value = ComposerReturn(selection, focused, (returns.value?.serial ?: 0) + 1)
        expanded.longValue = -1L
    }
}

@Composable
internal fun rememberChannelDraft(editing: ChannelMessage?, people: Map<String, TeamUser>, draftText: String?, onDraftChange: (String) -> Unit): ChannelDraft {
    var localDraft by rememberSaveable { mutableStateOf("") }
    var editText by rememberSaveable(editing?.id) { mutableStateOf(editing?.editDraft(people).orEmpty()) }
    val expanded = rememberSaveable { mutableLongStateOf(-1L) }
    val returned = remember { mutableStateOf<ComposerReturn?>(null) }
    val text = if (editing != null) editText else draftText ?: localDraft
    val changeText: (String) -> Unit = { words ->
        if (editing != null) editText = words else {
            localDraft = words
            onDraftChange(words)
        }
    }
    return ChannelDraft(text, changeText, expanded, returned)
}

/** The composer's words full screen, over the whole page and its bar (the agent chat's [ComposerEditor]). */
@Composable
internal fun ChannelComposerEditor(draft: ChannelDraft) {
    ComposerEditor(opened = draft.caret, text = draft.text, onTextChange = draft.change, onClose = draft::collapse)
}

/** What stands over the composer to go with the next send: the message it answers ([Reply]) or the one it forwards here ([Forward]). */
@androidx.compose.runtime.Immutable
data class ComposerAttached(val kind: Kind, val quote: ConversationRow.ReplyQuote) {
    enum class Kind(val tag: String, val cancelTag: String) {
        Reply(ChannelTags.REPLYING, ChannelTags.REPLY_CANCEL), Forward(ChannelTags.FORWARDING, ChannelTags.FORWARD_CANCEL)
    }
}

/**
 * What goes with the next message, over the composer in the editing banner's
 * place, on the composer's own glass ([backdrop]) so nothing of the page or
 * its wallpaper shows through its words: a card of the pill's edges
 * ([ConversationComposerSpec.inset]) and corner, 8 over it, 48 high at least.
 * In it a 16 undo-arrow glyph (redo for a forward) 16 in, 6 from the
 * message's first picture where it has one (28 square, 8 before the words),
 * then "Replying to <name>" or "Forwarding from <name>" (13/18 semibold)
 * over its first words, or what it is (13/18), each on one line in
 * textSecondary, and a 48 Close at the end. "Replying to a message" alone
 * while the original isn't read. TalkBack reads its words as one stop, as
 * it comes.
 */
@Composable
internal fun AttachedBar(attached: ComposerAttached, loadPicture: (suspend (com.slopus.happy.conversation.MediaRef) -> ByteArray)?, onCancel: () -> Unit, backdrop: GlassSource? = null) {
    val colors = HappyTheme.colors
    val shape = androidx.compose.foundation.shape.RoundedCornerShape(ConversationComposerSpec.restCorner)
    val quote = attached.quote
    val forward = attached.kind == ComposerAttached.Kind.Forward
    Row(
        Modifier.contentMaxWidth(LocalWindowLayout.current).fillMaxWidth().padding(start = ConversationComposerSpec.inset, end = ConversationComposerSpec.inset, top = 8.dp)
            .testTag(attached.kind.tag)
            .glass(backdrop, shape, com.slopus.happy.ui.components.GlassColors.of(colors.dark), com.slopus.happy.ui.components.rememberGlassBlur())
            .clip(shape)
            .padding(start = 16.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(if (forward) Ionicon.ArrowRedoOutline else Ionicon.ArrowUndoOutline, 16.dp, colors.textSecondary)
        val picture = quote.media
        // A sticker is read by its digest wherever it is from.
        if (picture != null && (loadPicture != null || picture.item.sticker != null)) Box(Modifier.padding(start = 6.dp, end = 2.dp)) { QuotePicture(picture, loadPicture ?: { throw IllegalStateException("No preview") }) }
        Column(Modifier.padding(start = 6.dp, top = 6.dp, bottom = 6.dp).weight(1f).semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }) {
            Text(
                when {
                    forward -> stringResource(R.string.messaging_forwarding_from, quote.author.orEmpty())
                    quote.author != null -> stringResource(R.string.messaging_replying_to, quote.author)
                    else -> stringResource(R.string.messaging_replying_to_message)
                },
                style = ChannelSpec.replyName, color = colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
            quoteWords(quote)?.let { Text(it, style = ChannelSpec.quiet, color = colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis) }
        }
        IconButton(onClick = onCancel, modifier = Modifier.testTag(attached.kind.cancelTag)) {
            Icon(Ionicon.Close, 18.dp, colors.textSecondary, contentDescription = stringResource(if (forward) R.string.messaging_forward_cancel else R.string.messaging_reply_cancel))
        }
    }
}

/** Adapts channel text, members and transfers to the existing conversation composer; it owns no input UI. */
@Composable
internal fun ChannelComposerDock(
    modifier: Modifier = Modifier,
    placeholder: String,
    members: List<String>,
    people: Map<String, TeamUser>,
    /** The reader, never offered. */
    self: String? = null,
    /** `@channel` is offered: a channel, not a DM, whose server takes it. */
    everyone: Boolean = false,
    glass: GlassSource,
    flight: SendFlight,
    editing: ChannelMessage?,
    draft: ChannelDraft,
    /** The emoji and sticker panel; none while a message is edited, which no sticker can become. */
    panel: com.slopus.happy.ui.stickers.ComposerPanel? = null,
    /** The bar's foot: sideways with the keyboard up, the composer keeps the transcript its room under it. */
    barFoot: androidx.compose.ui.unit.Dp,
    draftFiles: List<MessagingDraftFile>,
    onAddAttachments: ((List<AttachmentPreview>) -> Unit)?,
    onPasteAttachments: ((List<Uri>) -> Unit)?,
    onRemoveAttachment: (String) -> Unit,
    onRetryAttachment: (String) -> Unit,
    onCancelEdit: () -> Unit,
    /** What goes with the next message; null for nothing. */
    attached: ComposerAttached? = null,
    /** Reads [attached]'s picture. */
    loadPicture: (suspend (com.slopus.happy.conversation.MediaRef) -> ByteArray)? = null,
    /** Counts each time something was just put over the composer, which brings it the focus; what was kept from before doesn't. */
    attachAsks: Int = 0,
    onCancelAttached: () -> Unit = {},
    /** The words, the members they name, and whether they mention everyone (`@channel`). */
    onSend: (String, List<String>, Boolean) -> Boolean,
) {
    val resources = LocalResources.current
    val context = LocalContext.current
    val colors = HappyTheme.colors
    var focusAsks by remember { mutableIntStateOf(0) }
    // Sending a sheet selection queues the caption while its files finish. Typing something else cancels the queue.
    var queuedCaption by remember { mutableStateOf<String?>(null) }
    var queuedCount by remember { mutableIntStateOf(0) }
    val text = draft.text
    val changeText = draft.change
    // `@channel` counts only once picked from the list, and while the draft still holds it; an edit can't change it.
    var everyonePicked by rememberSaveable(editing?.id) { mutableStateOf(false) }
    fun submit(words: String): Boolean {
        val (plain, ids) = channelDraftMessage(words, members)
        val sent = onSend(plain, ids, editing == null && everyone && channelMentionsEveryone(everyonePicked, plain))
        if (sent && editing == null) {
            changeText("")
            everyonePicked = false
        }
        return sent
    }
    LaunchedEffect(editing?.id) {
        if (editing != null) {
            panel?.close()
            focusAsks++
        }
    }
    LaunchedEffect(attachAsks) { if (attachAsks > 0) focusAsks++ }
    LaunchedEffect(queuedCaption, text, editing?.id, draftFiles) {
        val caption = queuedCaption ?: return@LaunchedEffect
        if (editing != null || text != caption || draftFiles.any { it.failure != null }) queuedCaption = null
        else if (draftFiles.size >= queuedCount && draftFiles.all { it.uploaded != null }) {
            queuedCaption = null
            submit(caption)
        }
    }
    BackHandler(enabled = editing != null, onBack = onCancelEdit)
    val places = com.slopus.happy.ui.autocomplete.LocalMentionPlaces.current
    val suggestions = remember(members, people, self, everyone, editing == null, places) {
        val inside = members.toSet()
        ChannelMentionSuggestions(
            members.mapNotNull(people::get).sortedBy { it.name.lowercase() }, everyone = everyone && editing == null,
            places = { places?.places?.value ?: MentionPlaces.Empty },
            others = people.values.filter { it.id != self && it.id !in inside }.sortedBy { it.name.lowercase() },
            channels = places?.channels,
            onEveryone = { everyonePicked = true },
        )
    }
    val autocomplete = rememberComposerAutocomplete(text, suggestions, changeText)
    val transfers = if (editing != null || onAddAttachments == null) null else ComposerAttachmentBridge(
        accepts = ChannelFiles,
        items = draftFiles.map { file ->
            ComposerAttachment(
                preview = file.preview ?: AttachmentPreview(file.id, "", 0, 0, "", 0, file.name ?: resources.getString(R.string.attach_title)),
                uploading = file.uploaded == null && file.failure == null,
                progress = file.fraction,
                error = file.failure?.let(context::messagingRefusalText),
                retryable = file.failure !is MessagingRefusal.FileTooLarge,
            )
        },
        ready = draftFiles.all { it.uploaded != null },
        onAdd = { picked, sendWhenReady ->
            if (sendWhenReady && picked.isNotEmpty()) {
                queuedCount = minOf(MAX_MESSAGING_FILES, draftFiles.size + picked.size)
                queuedCaption = text
            }
            onAddAttachments(picked)
        },
        onRemove = { queuedCaption = null; onRemoveAttachment(it) },
        onRetry = onRetryAttachment,
        onPaste = onPasteAttachments,
    )
    Column(modifier.fillMaxWidth()) {
        ComposerSuggestionDock(autocomplete, backdrop = glass)
        // A sticker is a message alone: none goes with a forward.
        if (editing == null && attached?.kind != ComposerAttached.Kind.Forward) com.slopus.happy.ui.stickers.StickerOffersDock(text, backdrop = glass) { changeText("") }
        if (editing != null) {
            Row(
                Modifier.contentMaxWidth(LocalWindowLayout.current).fillMaxWidth().padding(start = 16.dp, end = 4.dp).testTag(ChannelTags.EDITING),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Ionicon.CreateOutline, 16.dp, colors.textSecondary)
                Text(stringResource(R.string.messaging_editing), style = ChannelSpec.quiet, color = colors.textSecondary, modifier = Modifier.padding(start = 6.dp).weight(1f))
                IconButton(onClick = onCancelEdit, modifier = Modifier.testTag(ChannelTags.EDIT_CANCEL)) {
                    Icon(Ionicon.Close, 18.dp, colors.textSecondary, contentDescription = stringResource(R.string.common_cancel))
                }
            }
        }
        if (editing == null && attached != null) AttachedBar(attached, loadPicture, onCancelAttached, glass)
        ConversationComposer(
            state = null,
            text = text,
            onTextChange = changeText,
            onSend = { words, _ -> queuedCaption = null; submit(words) },
            onSent = {},
            modifier = Modifier.contentMaxWidth(LocalWindowLayout.current),
            backdrop = glass,
            flight = flight,
            pictures = null,
            focusAsks = focusAsks,
            cursor = autocomplete.cursor,
            onExpand = draft::expand,
            returned = draft.returned,
            barFoot = barFoot,
            placeholder = placeholder,
            attachments = transfers,
            // A forward goes with no words of its own.
            extraContent = if (editing != null) editing.attachments.isNotEmpty() else attached?.kind == ComposerAttached.Kind.Forward,
            showAttach = transfers != null,
            savingEdit = editing != null,
            panel = panel.takeIf { editing == null },
        )
    }
}
