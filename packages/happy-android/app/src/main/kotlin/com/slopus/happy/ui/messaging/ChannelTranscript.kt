package com.slopus.happy.ui.messaging

import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import com.slopus.happy.R
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.chat.markdown.MarkdownBlock
import com.slopus.happy.chat.markdown.MarkdownSpan
import com.slopus.happy.chat.markdown.SpanStyle
import com.slopus.happy.chat.markdown.parseMessageMarkdown
import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.HappyUrl
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.ConversationRowBuilder
import com.slopus.happy.references.HappyReferences
import com.slopus.happy.references.References
import com.slopus.happy.conversation.ConversationViewing
import com.slopus.happy.conversation.Delivery
import com.slopus.happy.conversation.MediaRef
import com.slopus.happy.conversation.Problem
import com.slopus.happy.messaging.ChannelMention
import com.slopus.happy.messaging.ChannelMessage
import com.slopus.happy.messaging.ChannelView
import com.slopus.happy.messaging.ForwardedFrom
import com.slopus.happy.messaging.HappyAgent
import com.slopus.happy.messaging.MessageEmbed
import com.slopus.happy.messaging.MessagingFile
import com.slopus.happy.messaging.MessagingFileKind
import com.slopus.happy.messaging.ServiceMessage
import com.slopus.happy.conversation.ServiceSaid
import com.slopus.happy.conversation.withReactions
import com.slopus.happy.ui.chat.BubblePalette
import com.slopus.happy.ui.chat.CopyMenuAction
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.ui.chat.MessageCallbacks
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.GlassSource
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.conversation.ConversationRowActions
import com.slopus.happy.ui.conversation.ConversationTranscript
import com.slopus.happy.ui.conversation.FoldHold
import com.slopus.happy.ui.conversation.KeyboardLift
import com.slopus.happy.ui.conversation.DayLabels
import com.slopus.happy.ui.conversation.LocalStuckDay
import com.slopus.happy.ui.conversation.MediaPreview
import com.slopus.happy.ui.conversation.PictureViewerHost
import com.slopus.happy.ui.conversation.StickyDay
import com.slopus.happy.ui.conversation.rememberConversationMediaStore
import com.slopus.happy.ui.conversation.rememberMediaExporter
import com.slopus.happy.ui.conversation.rememberMediaOpener
import com.slopus.happy.ui.conversation.rememberPictureViewer
import com.slopus.happy.ui.conversation.rememberStickyDays
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.rememberUpdatedState
import com.slopus.happy.ui.conversation.SendFlight

/** The shared transcript's rows and the channel's authenticated files, indexed by their shared media keys. */
internal data class ChannelRows(val rows: List<ConversationRow>, val files: Map<MediaRef, MessagingFile>)

/**
 * [view]'s messages as the shared transcript's rows. A service message is
 * a line of its own ([ConversationRow.Service]) and ends the run before it;
 * a joining or leaving is said with the person's name now where [knownName]
 * has one, else in the message's own words. A deleted one is gone. A `call`
 * message is its call's card ([ConversationRow.Call]) at its own place,
 * keyed by the message so the card changes in place as the call does, and
 * ends the run before it too; deleted, it is gone with its call.
 */
internal fun channelRows(
    view: ChannelView, me: String?, nameOf: (String) -> String, mediaPrefix: String = view.channel?.id.orEmpty(),
    zone: java.time.ZoneId = java.time.ZoneId.systemDefault(),
    knownName: (String) -> String? = { null },
    references: ChannelReferences? = null,
    /** The calls its `call` messages stand for, read so far ([com.slopus.happy.calls.CallHistory]), by ID. */
    calls: Map<String, com.slopus.happy.calls.Call> = emptyMap(),
    /** Calls the server has no more. */
    goneCalls: Set<String> = emptySet(),
    recordings: Map<String, com.slopus.happy.calls.RecordingState> = emptyMap(),
    /** The call the phone is in. */
    joinedCallId: String? = null,
    /** The name of a channel the reader is in, by its ID: where a forwarded message's original is. */
    channelName: (String) -> String? = { null },
    /** What members' own agents are called ([ChannelAgent]). */
    agentName: String = HappyAgent.NAME,
): ChannelRows {
    val rows = ArrayList<ConversationRow>()
    val files = LinkedHashMap<MediaRef, MessagingFile>()
    val namespace = mediaPrefix.ifBlank { "channel" }
    if (view.loaded && !view.hasOlder) rows += ConversationRow.Beginning(view.channel?.takeUnless { it.isDm }?.name)
    // Where a message's files become the agent chat's media ([MessagingMediaAccess]).
    fun refs(id: String, attachments: List<MessagingFile>) = attachments.mapIndexed { index, file ->
        MessagingMediaAccess.ref(namespace, id, index, file).also { files[it] = file }
    }
    // Each day's messages begin under its pill, and begin a run.
    var day: Long? = null
    fun dayOf(createdAt: Long, divided: Boolean): Boolean {
        val its = DayLabels.epochDay(createdAt, zone)
        if (its == day) return false
        day = its
        rows += ConversationRow.Day(its, tight = divided)
        return true
    }
    // A DM with one other person names nobody: there is only one other to be.
    val named = view.channel?.let { !it.isDm || it.others(me).size > 1 } ?: true
    var previous: ChannelMessage? = null
    var divided = false
    // What a reply answers is the history's own copy, else the one that came beside it.
    val byId = view.referenced + view.messages.associateBy { it.id }
    fun quote(id: String) = replyQuote(id, byId[id], nameOf, references, agentName) { original ->
        // Its files are the channel's, read as every other's are.
        refs(original.id, original.attachments).firstOrNull { it.item.isVisual }
    }
    for (message in view.messages) {
        val placed = message.call
        if (placed != null) {
            if (message.deleted) continue
            val own = message.authorUserId == me
            val divider = !divided && view.dividerSeq?.let { message.seq >= it } == true && !own
            dayOf(message.createdAt, divider)
            if (divider) {
                rows += ConversationRow.UnreadDivider
                divided = true
            }
            val id = placed.callId
            rows += ConversationRow.Call(
                "message:${message.id}", message.id, id, calls[id], own = own, recording = recordings[id], joined = id == joinedCallId, gone = id in goneCalls,
            )
            previous = null
            continue
        }
        val service = message.service
        if (service != null) {
            if (message.deleted) continue
            dayOf(message.createdAt, false)
            val said = service.userId?.let { id ->
                knownName(id)?.let { name ->
                    when (service.type) {
                        ServiceMessage.JOINED -> ServiceSaid.Joined(id, name)
                        ServiceMessage.LEFT -> ServiceSaid.Left(id, name)
                        else -> null
                    }
                }
            }
            rows += ConversationRow.Service("message:${message.id}", message.id, message.text, said, message.createdAt)
            previous = null
            continue
        }
        // The reader's own agent's messages are Happy's, never the reader's own bubble.
        val own = message.writtenBy(me)
        val divider = !divided && !message.deleted && view.dividerSeq?.let { message.seq >= it } == true && !own
        val dawned = dayOf(message.createdAt, divider)
        if (divider) {
            rows += ConversationRow.UnreadDivider
            divided = true
        }
        val before = previous
        val first = dawned || divider || before == null || before.runAuthor != message.runAuthor || message.createdAt - before.createdAt > 300_000L
        val words = message.text.takeUnless { message.deleted }.orEmpty()
        val key = "message:${message.id}"
        val agent = message.agent
        val embeds = if (message.deleted) null else embedsOf(key, message.embeds, references)
        rows += ConversationRow.User(
            key = key, messageId = message.id, text = references.plain(words),
            blocks = channelMarkdown(references.resolved(words), if (message.deleted) emptyList() else message.mentions, me, everyone = message.mentioning(me), nameOf = nameOf)
                .let { if (own) com.slopus.happy.chat.markdown.inkMentions(it) else it },
            pictures = emptyList(), delivery = Delivery.Sent, createdAt = message.createdAt,
            files = refs(message.id, if (message.deleted) emptyList() else message.attachments),
            person = if (agent != null) {
                // Signed with the Chief of Staff's name, for the member it acts for, with its face even where nobody else has one.
                ConversationRow.Person(
                    message.authorUserId, agentName, own = false, first, message.editedAt != null, message.deleted, named = true,
                    agent = ConversationRow.PersonAgent(agent.agentId, nameOf(agent.ownerUserId)),
                )
            } else {
                ConversationRow.Person(message.authorUserId, nameOf(message.authorUserId), own, first, message.editedAt != null, message.deleted, named = named, withAi = message.viaAgent != null)
            },
            // An artifact the agent posted is its card already.
            artifact = references?.let { ConversationRowBuilder.artifactCard(key, words, it.references, it.here) }
                ?.takeUnless { card -> embeds?.artifacts?.any { it.artifactId == card.artifactId } == true },
            link = com.slopus.happy.references.HappyReferences.firstLink(words),
            preview = com.slopus.happy.references.HappyReferences.firstLink(words)?.let(message.linkPreviews::get),
            reply = message.replyToId?.takeUnless { message.deleted }?.let(::quote),
            forwarded = message.forwardedFrom?.takeUnless { message.deleted }?.let { forwardedLine(it, nameOf, references?.references, agentName, channelName) },
            embeds = embeds,
        )
        previous = message
    }
    val received = view.messages.mapTo(HashSet()) { it.id }
    // What the reader is sending goes on under their own last, in its run.
    var mine = previous?.writtenBy(me) == true
    for (pending in view.pending) if (pending.id !in received) {
        if (dayOf(pending.createdAt, false)) mine = false
        val key = "message:${pending.id}"
        rows += ConversationRow.User(
            key = key, messageId = pending.id, text = references.plain(pending.text),
            blocks = com.slopus.happy.chat.markdown.inkMentions(channelMarkdown(references.resolved(pending.text), pending.mentions, me, nameOf = nameOf)), pictures = emptyList(),
            artifact = references?.let { ConversationRowBuilder.artifactCard(key, pending.text, it.references, it.here) },
            delivery = if (pending.failed == null) Delivery.Sending else Delivery.Failed(Problem.Unknown),
            createdAt = pending.createdAt, files = refs(pending.id, pending.attachments),
            person = ConversationRow.Person(me.orEmpty(), "", own = true, startsGroup = !mine, named = named),
            link = com.slopus.happy.references.HappyReferences.firstLink(pending.text),
            reply = pending.replyToId?.let(::quote),
            forwarded = pending.forward?.let { forwardedLine(it.from, nameOf, references?.references, agentName, channelName) },
            embeds = pending.forward?.let { embedsOf(key, it.message.embeds, references) },
        )
        mine = true
    }
    // A run ends where the next row isn't its author's next message.
    for (index in rows.indices) {
        val row = rows[index] as? ConversationRow.User ?: continue
        val person = row.person ?: continue
        val ends = (rows.getOrNull(index + 1) as? ConversationRow.User)?.person?.startsGroup != false
        if (ends != person.endsGroup) rows[index] = row.copy(person = person.copy(endsGroup = ends))
    }
    val reacted = view.messages.filter { it.reactions?.isEmpty == false && !it.deleted && !it.isService && !it.isCall }.associate { it.id to it.reactions }
    return ChannelRows(withReactions(rows, reacted::get).asReversed(), files)
}

/** Who a run is by: a person, or one member's @happy agent, which is a run of its own beside theirs. */
private val ChannelMessage.runAuthor: String get() = agent?.let { "agent:${it.agentId ?: authorUserId}" } ?: authorUserId

/** The quote of message [id] that [original] is (null while it isn't read): its author and its first line. */
internal fun replyQuote(
    id: String, original: ChannelMessage?, nameOf: (String) -> String, references: ChannelReferences?, agentName: String = HappyAgent.NAME,
    /** Its first picture or recording as the page reads it; null for none, or where none shows. */
    media: (ChannelMessage) -> MediaRef? = { null },
): ConversationRow.ReplyQuote {
    if (original == null) return ConversationRow.ReplyQuote(id)
    if (original.deleted) return ConversationRow.ReplyQuote(id, deleted = true)
    val author = if (original.isAgent) agentName else nameOf(original.authorUserId)
    val line = com.slopus.happy.chat.markdown.markdownFirstLine(references.plain(original.text), REPLY_QUOTE_CHARS)
    // With no words it is what it carries: a file or an agent's link by its name.
    val file = original.attachments.firstOrNull()
    val sticker = original.attachments.firstNotNullOfOrNull { it.sticker }
    val embed = original.embeds.firstOrNull()
    val named = line ?: when {
        file != null -> file.name.takeIf { file.kind == MessagingFileKind.Document }
        embed is MessageEmbed.Artifact -> embed.title
        embed is MessageEmbed.Space -> embed.title
        else -> null
    }?.trim()?.ifEmpty { null }
    val kind = if (named != null) null else when {
        sticker != null -> ConversationRow.QuoteKind.Sticker
        file?.kind == MessagingFileKind.Photo -> ConversationRow.QuoteKind.Photo
        file?.kind == MessagingFileKind.Video -> ConversationRow.QuoteKind.Video
        embed != null -> ConversationRow.QuoteKind.Card
        else -> null
    }
    return ConversationRow.ReplyQuote(id, author, named, if (original.isAgent) HappyAgent.COLOR_KEY else original.authorUserId, kind, media(original), emoji = sticker?.emoji?.firstOrNull(), withAi = original.viaAgent != null)
}

/**
 * Whose words a forwarded message holds: a bot's or an automaton's by its name, else the person's or their Happy's;
 * and where they are from, as [references] has it for this reader: a chat, channel or DM they can open by what it is
 * called now, else nothing of it but that it is a task's.
 */
internal fun forwardedLine(from: ForwardedFrom, nameOf: (String) -> String, references: References? = null, agentName: String = HappyAgent.NAME, channelName: (String) -> String?): ConversationRow.Forwarded {
    val agent = from.agent
    val place = from.origin?.let { references?.place(it) }
    val channel = if (place?.kind == References.Place.Kind.Channel) place.name else from.channelId?.let(channelName)
    val task = from.origin?.type == com.slopus.happy.messaging.ForwardedOrigin.Type.Task
    // An agent's words are its conversation's; a person's, or a named agent's in a task, are theirs, there.
    val authored = agent == null || (task && agent.name != null)
    val conversation = when (place?.kind) {
        References.Place.Kind.Conversation -> place.name.ifEmpty { null }
        // Named by who else is in it, once.
        References.Place.Kind.Dm -> place.name.takeUnless { it.isEmpty() || it == nameOf(from.authorUserId) }
        References.Place.Kind.Channel, null -> null
    }
    return ConversationRow.Forwarded(
        conversation = conversation, authored = authored || place?.kind == References.Place.Kind.Dm, fromTask = task && !authored && conversation == null, original = place?.opens,
        author = agent?.name ?: if (agent != null) agentName else nameOf(from.authorUserId), agentFor = agent?.takeIf { it.name == null }?.let { nameOf(it.ownerUserId) },
        channelId = from.channelId, messageId = from.messageId, channelName = channel, withAi = from.viaAgent != null,
    )
}

private const val REPLY_QUOTE_CHARS = 160

/** What an agent posted beside its words, as the row shows it ([com.slopus.happy.conversation.shownEmbeds]). */
internal fun embedsOf(key: String, embeds: List<MessageEmbed>, references: ChannelReferences?): ConversationRow.Embeds? =
    com.slopus.happy.conversation.shownEmbeds(key, embeds, references?.references)

/**
 * What the Happy references in a channel's messages read as, as an agent
 * chat's do (desktop's HappyMessagingView `references`): a tag or a Happy
 * link under the live name of what it names, a person as "@name", and the
 * first artifact a message names as the card closing its bubble. [here]
 * says whether a locked link's server is this one.
 */
@Immutable
internal data class ChannelReferences(val references: References, val here: (HappyUrl) -> Boolean)

/** [text]'s Markdown with its tags and Happy links under their live names; as written without references. */
internal fun ChannelReferences?.resolved(text: String): String =
    if (this == null) text else ConversationRowBuilder.resolved(text, references, false, here)

/** [text] with its tags as words, the rest as written: what is copied and read aloud. */
internal fun ChannelReferences?.plain(text: String): String =
    if (this == null) text else ConversationRowBuilder.plain(text, references)

/**
 * Highlight only names identified by the wire, and the literal `@happy`
 * ([HappyAgent.SUMMONS]) as a mention whether or not it summoned anyone;
 * preserve the regular Markdown block tree.
 */
internal fun channelMarkdown(text: String, ids: List<String>, me: String?, everyone: Boolean = false, nameOf: (String) -> String): List<MarkdownBlock> {
    val blocks = parseMessageMarkdown(text)
    val names = ids.associate { "@${nameOf(it)}" to (if (it == me) SpanStyle.OwnMention else SpanStyle.Mention) }
    val people = ids.associateBy { "@${nameOf(it)}" }
    val summons = HappyAgent.SUMMONS.containsMatchIn(text)
    val channel = ChannelMention.WORD.containsMatchIn(text)
    val channelLinks = References.mayHold(text)
    if (names.isEmpty() && !summons && !channel && !channelLinks) return blocks
    val pattern = if (names.isEmpty()) null else Regex("(?<![\\p{L}\\p{N}_@])(?:${names.keys.sortedByDescending { it.length }.joinToString("|") { Regex.escape(it) }})(?![\\p{L}\\p{N}_])")
    fun spans(items: List<MarkdownSpan>) = items.flatMap { span ->
        // A #channel link is a chip as a person's mention is.
        if (span.url != null && SpanStyle.Mention !in span.styles && HappyReferences.channel(span.url) != null) return@flatMap listOf(span.copy(styles = span.styles + SpanStyle.Mention))
        if (span.url != null || span.math != null || SpanStyle.Code in span.styles) return@flatMap listOf(span)
        val matches = (pattern?.findAll(span.text).orEmpty() + (if (summons) HappyAgent.SUMMONS.findAll(span.text) else emptySequence()) +
            if (channel) ChannelMention.WORD.findAll(span.text) else emptySequence())
            .sortedBy { it.range.first }.toList()
        if (matches.isEmpty()) return@flatMap listOf(span)
        buildList {
            var offset = 0
            for (match in matches) {
                val start = match.range.first
                if (start < offset) continue
                if (start > offset) add(span.copy(text = span.text.substring(offset, start)))
                val person = people[match.value]
                // The person's own link: a tap opens them where the page opens people ([com.slopus.happy.ui.browser.LocalPersonOpener]).
                // `@happy` and `@channel` are nobody's: chips that open nothing, `@channel` the reader's own where it mentions them.
                add(
                    when {
                        person != null -> span.copy(text = match.value, styles = span.styles + names.getValue(match.value), url = "happy://users/$person")
                        everyone && match.value == ChannelMention.TOKEN -> span.copy(text = match.value, styles = span.styles + SpanStyle.OwnMention)
                        else -> span.copy(text = match.value, styles = span.styles + SpanStyle.Mention)
                    },
                )
                offset = match.range.last + 1
            }
            if (offset < span.text.length) add(span.copy(text = span.text.substring(offset)))
        }
    }
    return blocks.map { block ->
        when (block) {
            is MarkdownBlock.Text -> block.copy(content = spans(block.content))
            is MarkdownBlock.Header -> block.copy(content = spans(block.content))
            is MarkdownBlock.BulletList -> block.copy(items = block.items.map { it.copy(spans = spans(it.spans)) })
            is MarkdownBlock.NumberedList -> block.copy(items = block.items.map { it.copy(spans = spans(it.spans)) })
            is MarkdownBlock.Table -> block.copy(headers = block.headers.map(::spans), rows = block.rows.map { it.map(::spans) })
            else -> block
        }
    }
}

/**
 * Messaging owns read receipts and permissions; the shared transcript owns
 * the scrolling and rendering, under the glass [bar] and over the [dock]
 * as the agent chat's does.
 *
 * Where it opens: on the newest message, resting on the dock. Opened with
 * unread messages, "New messages" is put a third of the way down the room
 * between the bar and the dock, once, when the channel's messages are
 * read and before their rows are first laid out, so they are never drawn
 * anywhere else first; fewer unread than fill the room under it, and the
 * list rests on the newest all the same.
 */
@Composable
internal fun ChannelTranscript(
    view: ChannelView, me: String?, people: Map<String, TeamUser>, nameOf: (String) -> String,
    listState: LazyListState, actions: ChannelScreenActions, modifier: Modifier, media: MessagingMediaAccess?,
    onAttachmentError: (Int) -> Unit, glass: GlassSource, keyboard: KeyboardLift, flight: SendFlight, bubble: BubblePalette,
    bar: Dp, dock: Dp,
    onEdit: (ChannelMessage) -> Unit,
    /** Answers a message in the composer; null where the reader can't. */
    onReply: ((ChannelMessage) -> Unit)? = null,
    channelNames: Map<String, String> = emptyMap(),
    references: ChannelReferences? = null,
    calls: com.slopus.happy.calls.CallHistorySnapshot? = null,
    joinedCallId: String? = null,
    pins: List<com.slopus.happy.conversation.MessagePin> = emptyList(),
    receiptBoard: com.slopus.happy.conversation.ReceiptBoard? = null,
) {
    val agentName = LocalChannelAgent.current.name
    val projected = remember(agentName, view, me, people, media, references, calls?.calls, calls?.gone, calls?.recordings, joinedCallId, channelNames) {
        channelRows(
            view, me, nameOf, media?.namespace ?: view.channel?.id.orEmpty(), knownName = { id -> people[id]?.name?.takeIf { it.isNotBlank() } }, references = references,
            calls = calls?.calls.orEmpty(), goneCalls = calls?.gone.orEmpty(), recordings = calls?.recordings.orEmpty(), joinedCallId = joinedCallId, channelName = channelNames::get, agentName = agentName,
        )
    }
    val folded = remember(listState) { FoldHold(listState) }
    var opened by rememberSaveable { mutableStateOf(arrayListOf<String>()) }
    val unread = remember(projected, opened) { projected.rows.map { if (it is ConversationRow.User && it.key in opened) it.copy(opened = true) else it } }
    val receipts = receiptBoard?.let { com.slopus.happy.ui.conversation.rememberReceipts(it, on = true, unread) }
    var readsOf by remember(receiptBoard) { mutableStateOf<String?>(null) }
    val rows = remember(unread, receipts) { com.slopus.happy.conversation.withReceipts(unread, receipts?.states, receipts?.enabled == true) }
    var placed by rememberSaveable(view.channel?.id) { mutableStateOf(false) }
    val opening = remember(view.channel?.id) { BooleanArray(1) }
    if (!placed && !opening[0] && view.loaded && rows.isNotEmpty()) {
        opening[0] = true
        val index = rows.indexOf(ConversationRow.UnreadDivider)
        if (index > 0) {
            val room = with(LocalDensity.current) { LocalWindowInfo.current.containerSize.height - bar.roundToPx() - dock.roundToPx() }
            listState.requestScrollToItem(index, -(room.coerceAtLeast(0) * 2 / 3))
        }
    }
    SideEffect { if (opening[0] && !placed) placed = true }
    val atEnd by remember(listState) { derivedStateOf { placed && listState.firstVisibleItemIndex == 0 && listState.firstVisibleItemScrollOffset == 0 } }
    LifecycleResumeEffect(atEnd, actions) {
        actions.onAtEnd(atEnd)
        onPauseOrDispose { actions.onAtEnd(false) }
    }
    val resources = LocalResources.current
    val messages = remember(view.messages) { view.messages.associateBy { it.id } }
    // What a lift reads when it opens, past the row's last composition.
    val latest = rememberUpdatedState(messages)
    val channelId = view.channel?.id.orEmpty()
    // A channel's files are read as the agent chat's media, and shown, played and opened by its own
    // tiles, viewer, player and file cards ([MessagingMediaAccess] is where one becomes the other).
    val files by rememberUpdatedState(projected.files)
    val store = rememberConversationMediaStore(
        load = remember(media) { { ref: MediaRef -> media?.whole(files.getValue(ref)) ?: throw IllegalStateException("No file") } },
        range = remember(media) { media?.let { access -> { ref: MediaRef, range: LongRange -> access.range(files.getValue(ref), range) } } },
    )
    val pictures = rememberPictureViewer()
    val opener = rememberMediaOpener()
    val exporter = rememberMediaExporter()
    val stickers = com.slopus.happy.ui.stickers.LocalStickerArt.current != null
    val mediaDirectory = com.slopus.happy.ui.conversation.mediaDirectory(androidx.compose.ui.platform.LocalContext.current)
    val shown by rememberUpdatedState(rows)
    val pictureLabel = stringResource(R.string.conversation_picture)
    val videoLabel = stringResource(R.string.artifact_video)
    var deleting by remember { mutableStateOf<ChannelMessage?>(null) }
    val admin = view.channel?.isDm == false && view.joined?.membership?.isAdmin == true
    val onForward = actions.onForward
    // Reply and Forward: a message still there that a person or an agent wrote, once the server has it.
    val quoteMenu: (ConversationRow.User) -> List<CopyMenuAction> = { row ->
        val message = messages[row.messageId]?.takeIf { it.isQuotable }
        if (message == null) emptyList() else listOfNotNull(
            onReply?.let { CopyMenuAction(resources.getString(R.string.messaging_reply), Ionicon.ArrowUndoOutline, ChannelTags.MENU_REPLY) { it(message) } },
            onForward?.let { CopyMenuAction(resources.getString(R.string.messaging_forward), Ionicon.ArrowRedoOutline, ChannelTags.MENU_FORWARD) { it(message) } },
        )
    }
    val rowActions = ConversationRowActions(
        legacy = MessageCallbacks(onRetry = actions.onRetry, onDiscard = actions.onDiscard),
        onRetryFailure = {},
        // A tile shows the server's preview; the viewer reads the picture itself through the store. A sticker is the file itself: a preview doesn't move.
        loadMedia = { ref -> if (stickers && ref.item.sticker != null) store.file(ref) else media?.thumbnail(projected.files.getValue(ref)) ?: throw IllegalStateException("No preview") },
        // The server's poster; a recording it holds none of, as one forwarded from an agent's chat, draws its own first frame.
        loadVideo = { ref ->
            val file = projected.files.getValue(ref)
            if (file.poster == null) store.poster(ref) ?: media?.poster(file) else media?.poster(file)
        },
        onOpenPicture = { key -> pictures.show(ConversationViewing.entries(shown, pictureLabel, videoLabel, stickers = stickers), key) },
        onOpenMedia = media?.let { { ref -> opener.open(ref.key, ref.item, inApp = true) { store.file(ref) } } },
        mediaOpening = { ref -> opener.state(ref.key) },
        fileDetail = { ref -> projected.files[ref]?.let { channelFileDetail(it) } },
        wallpaper = true,
        onOpenPerson = actions.onOpenPerson,
        onOpenArtifact = actions.onOpenArtifact,
        onOpenSpace = actions.onOpenSpace,
        onOpenReply = actions.onOpenMessage,
        swipeReply = onReply?.let { reply -> { id -> latest.value[id]?.takeIf { it.isQuotable }?.let { message -> { reply(message) } } } },
        onOpenForwarded = actions.onOpenForwarded,
        // A picture's or video's hold offers its message's Share too: one sent alone has no words to hold.
        tileMenu = { row ->
            val windows = com.slopus.happy.ui.conversation.LocalConversationFeatures.current.messageWindow
            val place = HappyLink.Message(HappyLink.MessagePlace.Channel(channelId), row.messageId)
            val shares = if (!windows || messages[row.messageId]?.deleted != false) emptyList()
            else listOfNotNull(com.slopus.happy.ui.conversation.shareMessageAction(place, ChannelTags.MENU_SHARE) ?: com.slopus.happy.ui.conversation.copyLinkAction(place, ChannelTags.MENU_COPY_LINK))
            quoteMenu(row) + shares
        },
        loadDigest = media?.let { access -> { digest: String -> access.digest(digest) } },
        artifactCovers = actions.artifactCovers,
        artifactThumbnails = actions.artifactThumbnails,
        messageExtras = { messageId, own ->
            if (messages[messageId]?.deleted != false) null
            else {
                val link = if (com.slopus.happy.ui.conversation.LocalConversationFeatures.current.messageWindow) com.slopus.happy.ui.conversation.copyLinkAction(HappyLink.Message(HappyLink.MessagePlace.Channel(channelId), messageId), ChannelTags.MENU_COPY_LINK) else null
                val share = if (com.slopus.happy.ui.conversation.LocalConversationFeatures.current.messageWindow) com.slopus.happy.ui.conversation.shareMessageAction(HappyLink.Message(HappyLink.MessagePlace.Channel(channelId), messageId), ChannelTags.MENU_SHARE) else null
                val pin = com.slopus.happy.ui.conversation.pinAction(messageId, pins, ChannelTags.MENU_PIN, actions.onSetPinned)
                val info = receiptBoard?.let { com.slopus.happy.ui.conversation.receiptsInfo(it, messageId, own) { id -> readsOf = id } }
                val reactions = actions.reactions?.let { com.slopus.happy.ui.conversation.liftReactions(messageId, { id -> latest.value[id]?.reactions }, it.onToggle) }
                if (link == null && pin == null && info == null && reactions == null) null else com.slopus.happy.ui.chat.LiftExtras(listOfNotNull(share ?: link, pin, info), reactions)
            }
        },
        reactions = actions.reactions,
        exports = media?.let {
            com.slopus.happy.ui.conversation.MediaExports(
                exporter,
                stage = { key ->
                    com.slopus.happy.ui.conversation.ConversationViewerSource(ConversationViewing.entries(shown, pictureLabel, videoLabel, stickers = stickers), store).shareable(key, mediaDirectory)
                },
                stageFile = { ref -> store.stage(ref, mediaDirectory.parentFile!!) },
            )
        },
        onToggleMessage = { key ->
            folded.toggleMessage(key, rows)
            opened = ArrayList(if (key in opened) opened - key else opened + key)
        },
        personFace = { person ->
            androidx.compose.foundation.layout.Box(Modifier.testTag(ChannelTags.FACE)) {
                // A member's @happy agent wears the Chief of Staff's face, whoever it is for.
                if (person.agent != null) ChannelAgentFace(28.dp) else PersonFace(people[person.id], person.id, 28.dp)
            }
        },
        // Nobody edits or answers the server's own lines; whoever may delete others' messages may delete them.
        serviceMenu = { row ->
            val message = messages[row.messageId]
            if (message == null || !admin) emptyList() else listOf(
                CopyMenuAction(resources.getString(R.string.messaging_delete), Ionicon.TrashOutline, ChannelTags.MENU_DELETE) { deleting = message },
            )
        },
        // A call's message is deleted as any is, by its author or whoever may delete others'; the call goes with it.
        callMenu = { row ->
            val message = messages[row.messageId]
            if (message == null || message.deleted || !(row.own || admin)) emptyList() else listOf(
                CopyMenuAction(resources.getString(R.string.messaging_delete), Ionicon.TrashOutline, ChannelTags.MENU_DELETE) { deleting = message },
            )
        },
        personMenu = { row ->
            val message = messages[row.messageId]
            if (message == null) emptyList() else buildList {
                addAll(quoteMenu(row))
                // The reader's own agent's message is their way into its conversation (the menu's narrow row says it short).
                val agentId = message.agent?.takeIf { it.ownerUserId == me }?.agentId
                val openAgent = actions.onOpenAgent
                if (agentId != null && openAgent != null) add(CopyMenuAction(resources.getString(R.string.messaging_open_my_agent_short, agentName), Ionicon.ChatbubblesOutline, ChannelTags.MENU_AGENT) { openAgent(agentId) })
                if (row.person?.own == false) add(CopyMenuAction(resources.getString(R.string.messaging_mark_unread_here), Ionicon.ChatbubbleEllipsesOutline, ChannelTags.MENU_UNREAD) { actions.onMarkUnread(message) })
                // Forwarded words are someone else's, and a sticker has none: nobody edits either.
                if (!message.deleted && row.person?.own == true && message.forwardedFrom == null && message.attachments.none { it.sticker != null }) add(CopyMenuAction(resources.getString(R.string.messaging_edit), Ionicon.CreateOutline, ChannelTags.MENU_EDIT) { onEdit(message) })
                if (!message.deleted && (row.person?.own == true || admin)) add(CopyMenuAction(resources.getString(R.string.messaging_delete), Ionicon.TrashOutline, ChannelTags.MENU_DELETE) { deleting = message })
                if (media != null) row.files.filter { !it.item.isVisual }.forEach { ref ->
                    add(CopyMenuAction("${resources.getString(R.string.messaging_attachment_share)} ${ref.item.name}", Ionicon.Share, "channel.share.${projected.files[ref]?.digest}") {
                        opener.share(ref.key, ref.item) { cache -> store.stage(ref, cache) }
                    })
                }
            }
        },
    )
    val days = rememberStickyDays()
    CompositionLocalProvider(LocalStuckDay provides days.stuck, com.slopus.happy.ui.browser.LocalPersonOpener provides actions.onOpenPerson) {
        ConversationTranscript(
            rows, view.hasOlder && placed, view.loadingOlder, view.olderFailed, listState, bubble, rowActions,
            { actions.onLoadOlder() }, bar, dock, glass, keyboard, flight, folded, place = null,
            modifier = modifier.testTag(ChannelTags.TRANSCRIPT),
            focus = view.focus,
            newer = if (view.hasNewer) com.slopus.happy.ui.conversation.NewerEnd(view.loadingNewer, actions.onLoadNewer) else null,
            onOwnShown = receiptBoard?.let { it::show },
        )
    }
    StickyDay(days, rows, listState, bar - com.slopus.happy.ui.components.GlassSpec.feather, keyboard, modifier)
    PictureViewerHost(pictures, store) { id -> shown.firstNotNullOfOrNull { row -> (row as? ConversationRow.User)?.takeIf { it.messageId == id } }?.let { rowActions.tileMenu(it) }.orEmpty() }
    MediaPreview(opener)
    val board = receiptBoard
    readsOf?.let { messageId -> if (board != null) com.slopus.happy.ui.conversation.ReadBySheet(board, messageId, nameOf) { readsOf = null } }
    deleting?.let { message ->
        val call = message.isCall
        HappyAlert(Alert(
            stringResource(if (call) R.string.calls_delete_title else R.string.messaging_delete_title),
            stringResource(if (call) R.string.calls_delete_body else R.string.messaging_delete_body),
            buttons = listOf(
                AlertButton(stringResource(R.string.common_cancel)),
                AlertButton(stringResource(R.string.common_delete), destructive = true) { actions.onDelete(message) },
            ),
        )) { deleting = null }
    }
}
