package com.slopus.happy.messaging

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.AgentHello
import com.slopus.happy.chat.str
import com.slopus.happy.conversation.Reactions
import com.slopus.happy.conversation.Reactor
import com.slopus.happy.stickers.StickersStore
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** A message written here on its way: its [id] and [mutationId] stay the same on every try, so the server keeps one. */
@Immutable
data class OutgoingMessage(
    val id: String,
    val mutationId: String,
    val text: String,
    val mentions: List<String>,
    val createdAt: Long,
    /** Null while it is being sent; why it wasn't once it gave up. */
    val failed: MessagingRefusal? = null,
    val attachments: List<MessagingFile> = emptyList(),
    /** Its author picked `@channel` ([ChannelMention]). */
    val mentionsChannel: Boolean = false,
    /** The message it answers; null for none. */
    val replyToId: String? = null,
    /** The message it forwards here: it carries that one's words and files, and nothing of its own. */
    val forward: PendingForward? = null,
    /** The message it follows, a forward its comment: it goes once that one is there. */
    val afterId: String? = null,
    /** It is this sticker, sent by its ID alone; [attachments] then holds its picture, to draw it. */
    val stickerId: String? = null,
)

/** What a channel's page shows. [dividerSeq] is where "New messages" stood when it opened, fixed while it stays open. */
@Immutable
data class ChannelView(
    val joined: JoinedChannel? = null,
    val messages: List<ChannelMessage> = emptyList(),
    val pending: List<OutgoingMessage> = emptyList(),
    val members: List<ChannelMember> = emptyList(),
    val loaded: Boolean = false,
    /** Not there for the reader: gone, or private and not theirs. */
    val missing: Boolean = false,
    /** The first read failed; the page says so until one works. */
    val failed: Boolean = false,
    val hasOlder: Boolean = false,
    val loadingOlder: Boolean = false,
    val dividerSeq: Long? = null,
    val olderFailed: Boolean = false,
    /** A public channel the reader isn't in, opened from a folder to read: no read state, no posting, and Join. */
    val preview: Channel? = null,
    /** The messages are a window around an older one ([ChannelFeed.goTo]): newer ones are read as the reader scrolls down. */
    val hasNewer: Boolean = false,
    val loadingNewer: Boolean = false,
    /** A message to bring on screen and flash. */
    val focus: com.slopus.happy.conversation.MessageFocus? = null,
    /** The members' @happy agents at work here now ([MessagingSource.working]). */
    val agentsWorking: List<AgentWorking> = emptyList(),
    /** The reader's own @happy agent here, once known ([MessagingSource.ownAgents]): "Open my Happy conversation". */
    val ownAgentId: String? = null,
    /**
     * What messages here answer, by ID, wherever it is in the channel (`referencedMessages`): only quotes read it.
     * It is no part of [messages], their pages or what is unread.
     */
    val referenced: Map<String, ChannelMessage> = emptyMap(),
    /** The message the reader's next one answers, kept with their draft ([ChannelFeed.reply]); null for none. */
    val replyToId: String? = null,
    /** What the reader's next send forwards here, kept with their draft ([MessagingSource.attachForward]); null for none. */
    val forward: PendingForward? = null,
) {
    /** The message whose file [digest] is, while the forward that brings it here isn't posted: it is read from there. Null for this chat's own. */
    fun forwardedFileSource(digest: String): ForwardSource? =
        (listOfNotNull(forward) + pending.mapNotNull { it.forward }).firstOrNull { it.holds(digest) }?.source

    val channel: Channel? get() = joined?.channel ?: preview

    /** Message [id] as a quote reads it: the history's own copy, else the one that came beside a reply. */
    fun quoted(id: String): ChannelMessage? = messages.firstOrNull { it.id == id } ?: referenced[id]
    fun member(userId: String): ChannelMember? = members.firstOrNull { it.userId == userId }
}

/**
 * One open channel or DM: its newest page and as far back as the reader
 * scrolled, the members a mention may name, and what was written here on
 * its way. It follows the same `messaging.*` events as [MessagingSource];
 * a `hello` reads what came after the newest message held. The reader
 * reaching the end marks it read ([atEnd]), unless they just marked it
 * unread here.
 */
class ChannelFeed internal constructor(
    private val source: MessagingSource,
    val channelId: String,
    private val scope: CoroutineScope,
) {
    private val backend = source.backend
    private val state = MutableStateFlow(ChannelView(joined = source.list.value[channelId]))
    val view: StateFlow<ChannelView> = state.asStateFlow()

    private val reading = Mutex()
    @Volatile private var beforeSeq: Long? = null
    /** Where the next newer page starts while the messages are a window ([goTo]); null at the newest. */
    @Volatile private var afterSeq: Long? = null
    @Volatile private var focusSerial = 0
    @Volatile private var atEnd = false
    /** "Mark unread" was chosen here: nothing marks it read again while the page stays. */
    @Volatile private var holdRead = false
    @Volatile private var readAsked = 0L

    private val gone = kotlinx.coroutines.channels.Channel<MessagingRefusal>(kotlinx.coroutines.channels.Channel.CONFLATED)
    /** A forward was refused for good, and why: said once, and nothing of it stays. */
    val forwardGone: kotlinx.coroutines.flow.Flow<MessagingRefusal> = gone.receiveAsFlow()

    init {
        scope.launch(start = CoroutineStart.UNDISPATCHED) { source.events.collect(::receive) }
        // The list's copy is the reader's latest read state; the page follows it.
        scope.launch { source.list.collect { list -> list[channelId]?.let { joined -> state.update { it.copy(joined = joined) } } } }
        scope.launch { source.working.collect { all -> state.update { it.copy(agentsWorking = all[channelId].orEmpty()) } } }
        scope.launch { source.ownAgents.collect { all -> state.update { it.copy(ownAgentId = all[channelId]) } } }
        scope.launch { source.drafts.replies.collect { all -> state.update { it.copy(replyToId = all[channelId]) } } }
        scope.launch { source.drafts.forwards.collect { all -> state.update { it.copy(forward = all[channelId]) } } }
        scope.launch {
            state.map { view -> view.replyToId?.takeIf { view.loaded }?.let { it to view.quoted(it) } }.distinctUntilChanged()
                .collect { target -> if (target != null) settleReply(target.first, target.second) }
        }
        scope.launch { open() }
    }

    /** The draft's reply goes with its original; one kept from before, not among what was read, is read on its own. */
    private suspend fun settleReply(id: String, original: ChannelMessage?) {
        if (original != null) {
            if (!original.isQuotable) dropReply(id)
            return
        }
        try {
            val page = backend.messagesAround(channelId, id, limit = 1)
            val found = page.messages.firstOrNull { it.id == id } ?: return dropReply(id)
            state.update { it.copy(referenced = refer(it.referenced, listOf(found))) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: MessagingException) {
            // Offline it stays, unnamed, and the send says what became of it.
            if (e.refusal == MessagingRefusal.NotFound) dropReply(id)
        }
    }

    private fun dropReply(id: String) {
        if (source.drafts.replies.value[channelId] == id) source.drafts.reply(channelId, null)
    }

    /** The reader's next message answers [message]; null takes that back. */
    fun reply(message: ChannelMessage?) {
        if (message != null) {
            if (!message.isQuotable) return
            state.update { it.copy(referenced = refer(it.referenced, listOf(message))) }
        }
        source.drafts.reply(channelId, message?.id)
    }

    /** The reader closed the bar over the composer: nothing is forwarded with the next send. */
    fun dropForward() = source.drafts.forward(channelId, null)

    private suspend fun open() {
        val snapshot = try {
            backend.channel(channelId)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            state.update { it.copy(failed = !it.loaded) }
            return
        }
        if (snapshot == null) {
            // Not theirs: a public channel reads before they join it (a shared folder may hold one); anything else is missing.
            val preview = try { backend.preview(channelId) } catch (e: CancellationException) { throw e } catch (_: Exception) { null }
            if (preview == null) {
                state.update { it.copy(missing = true, loaded = true) }
                return
            }
            state.update { it.copy(preview = preview, missing = false) }
            latest(null)
            // Joined from here: the page goes on as a member's.
            source.list.first { it[channelId] != null }
            members()
            return
        }
        source.put(snapshot)
        // Their own agent, for the way into its conversation; none until they first summon it.
        scope.launch { try { source.readOwnAgent(channelId) } catch (e: CancellationException) { throw e } catch (_: Exception) {} }
        val joined = source.list.value[channelId] ?: return
        val read = joined.read
        // The first unread message, where the divider goes and the page opens; none when only marked.
        val divider = if (read.unread > 0 && read.readSeq < joined.channel.lastSeq) read.readSeq + 1 else null
        state.update { it.copy(joined = joined, dividerSeq = divider, missing = false) }
        latest(divider)
        members()
    }

    /** The newest page, and older ones back to [until] when it is further, at most a few. */
    private suspend fun latest(until: Long?) = reading.withLock {
        try {
            var page = backend.messages(channelId)
            var all = page.messages
            var referenced = page.referenced
            var pages = 1
            while (until != null && (all.firstOrNull()?.seq ?: 0) > until && page.nextBeforeSeq != null && pages < 4) {
                page = backend.messages(channelId, beforeSeq = page.nextBeforeSeq)
                all = page.messages + all
                referenced = referenced + page.referenced
                pages++
            }
            beforeSeq = page.nextBeforeSeq
            state.update { it.lay(all, referenced).copy(hasOlder = beforeSeq != null, loaded = true, failed = false) }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            state.update { it.copy(failed = !it.loaded) }
        }
        markReadIfDue()
    }

    private suspend fun members() {
        val members = try { backend.members(channelId) } catch (e: CancellationException) { throw e } catch (_: Exception) { return }
        state.update { it.copy(members = members) }
    }

    /** Read past the newest held, or re-read the loaded range when the journal could not resume. */
    private suspend fun after(reconcileHistory: Boolean = false) = reading.withLock {
        val messages = state.value.messages
        var from = if (reconcileHistory) (messages.firstOrNull()?.seq ?: 1) - 1 else messages.lastOrNull()?.seq ?: 0L
        try {
            while (true) {
                val page = backend.messages(channelId, afterSeq = from)
                state.update { it.lay(page.messages, page.referenced) }
                val next = page.nextAfterSeq ?: break
                if (next <= from) break
                from = next
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // The next hello tries again.
        }
        markReadIfDue()
    }

    fun loadOlder() {
        val current = state.value
        if (!current.hasOlder || current.loadingOlder) return
        val before = beforeSeq ?: return
        state.update { it.copy(loadingOlder = true, olderFailed = false) }
        scope.launch {
            try {
                val page = backend.messages(channelId, beforeSeq = before)
                beforeSeq = page.nextBeforeSeq?.takeIf { it < before }
                state.update { it.lay(page.messages, page.referenced).copy(hasOlder = beforeSeq != null, loadingOlder = false) }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                state.update { it.copy(loadingOlder = false, olderFailed = true) }
            }
        }
    }

    /**
     * Brings [messageId] on screen ([ChannelView.focus]): at once when it is held, else the page
     * around it, joined to the messages held where the two meet and in their place where they
     * don't. Null when it is no message of this channel; the screen says so.
     */
    suspend fun goTo(messageId: String): Boolean {
        // The first page lays the newest down: the window goes over it, not under.
        state.first { it.loaded || it.missing || it.failed }
        return reading.withLock { place(messageId) }
    }

    private suspend fun place(messageId: String): Boolean {
        if (state.value.messages.none { it.id == messageId }) {
            val page = try {
                backend.messagesAround(channelId, messageId)
            } catch (e: MessagingException) {
                if (e.refusal == MessagingRefusal.NotFound) return false
                throw e
            }
            if (page.messages.none { it.id == messageId }) return false
            val held = state.value.messages
            val meets = held.isNotEmpty() && page.messages.last().seq + 1 >= held.first().seq && page.messages.first().seq <= (held.last().seq + 1)
            if (meets) {
                if (page.messages.first().seq < held.first().seq) beforeSeq = page.nextBeforeSeq
                // A window that reaches past its newest end goes on from there.
                if (afterSeq != null && page.messages.last().seq > held.last().seq) afterSeq = page.nextAfterSeq
                state.update { it.lay(page.messages, page.referenced).copy(hasOlder = beforeSeq != null, hasNewer = afterSeq != null) }
            } else {
                beforeSeq = page.nextBeforeSeq
                afterSeq = page.nextAfterSeq
                state.update { it.copy(messages = emptyList()).lay(page.messages, page.referenced).copy(hasOlder = beforeSeq != null, hasNewer = afterSeq != null, olderFailed = false, loaded = true) }
            }
        }
        state.update { it.copy(focus = com.slopus.happy.conversation.MessageFocus(messageId, ++focusSerial)) }
        return true
    }

    /** The reader came down to a window's newest end: the page after it. Past the last, it is the newest again. */
    fun loadNewer() {
        val from = afterSeq ?: return
        if (state.value.loadingNewer) return
        state.update { it.copy(loadingNewer = true) }
        scope.launch {
            try {
                val page = reading.withLock { backend.messages(channelId, afterSeq = from) }
                if (afterSeq != from) return@launch
                afterSeq = page.nextAfterSeq?.takeIf { it > from }
                state.update { it.lay(page.messages, page.referenced).copy(hasNewer = afterSeq != null, loadingNewer = false) }
                if (afterSeq == null) after()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                state.update { it.copy(loadingNewer = false) }
            }
        }
    }

    /** The way down from a window: the newest page, in its place. */
    fun jumpToLatest() {
        if (afterSeq == null) return
        afterSeq = null
        state.update { it.copy(messages = emptyList(), hasNewer = false, loadingNewer = false) }
        scope.launch { latest(null) }
    }

    fun retryOpen() {
        state.update { it.copy(failed = false) }
        scope.launch { open() }
    }

    private fun receive(event: AgentEvent) {
        val data = event.data
        when (event.type) {
            AgentEvent.HELLO -> scope.launch {
                // A window catches up as the reader comes down it ([loadNewer]).
                if (afterSeq != null) return@launch members()
                if (state.value.loaded && !state.value.missing) {
                    val hello = AgentHello.of(event)
                    after(reconcileHistory = !hello.resumed || hello.gap)
                    members()
                } else {
                    open()
                }
            }
            MessagingSource.MESSAGE_CREATED, MessagingSource.MESSAGE_UPDATED -> {
                val message = ChannelMessage.parse(data["message"])?.takeIf { it.channelId == channelId } ?: return
                // What quotes read moves on wherever its message is; the history takes its own below.
                state.update { view ->
                    view.copy(referenced = refer(view.referenced, ClusterMessaging.referenced(data) + listOfNotNull(message.takeIf { it.id in view.referenced })))
                }
                val held = state.value.messages
                val newest = held.lastOrNull()?.seq
                // A window holds nothing new: only its own messages' changes come in.
                if (afterSeq != null && held.none { it.id == message.id }) return
                if (newest != null && message.seq > newest + 1) {
                    // A gap: what came between is read, this one with it.
                    scope.launch { after() }
                    return
                }
                // An edit of a message outside the pages the reader loaded does not extend history.
                if (event.type == MessagingSource.MESSAGE_UPDATED && held.none { it.id == message.id }) return
                state.update { it.lay(listOf(message)).copy(pending = it.pending.filter { p -> p.id != message.id }) }
                if (event.type == MessagingSource.MESSAGE_CREATED) markReadIfDue()
            }
            MessagingSource.REACTIONS_UPDATED -> {
                if (data["channelId"].str != channelId) return
                val id = data["messageId"].str ?: return
                val me = source.me()?.let { Reactor(false, it) }
                state.update { view ->
                    view.copy(messages = view.messages.map { m -> if (m.id != id) m else m.copy(reactions = (m.reactions ?: Reactions.NONE).updated(data, me) ?: return@map m) })
                }
            }
            MessagingSource.MEMBER_UPDATED -> {
                if (data["channelId"].str != channelId) return
                val userId = data["userId"].str ?: return
                val member = ChannelMember.parse(data["member"])
                state.update { view ->
                    val others = view.members.filter { it.userId != userId }
                    view.copy(members = if (member != null) others + member else others)
                }
            }
        }
    }

    /** Whether the reader sees the end of the page; reaching it marks the channel read. */
    fun atEnd(at: Boolean) {
        atEnd = at
        if (at) markReadIfDue()
    }

    private fun markReadIfDue() {
        if (!atEnd || holdRead) return
        val view = state.value
        val joined = view.joined ?: return
        val last = view.messages.lastOrNull()?.seq ?: 0L
        if (!view.loaded || last < maxOf(joined.channel.lastSeq, joined.read.lastSeq) || (last == 0L && !joined.read.markedUnread)) return
        if (joined.read.readSeq >= last && !joined.read.markedUnread) return
        if (readAsked >= last && !joined.read.markedUnread) return
        readAsked = last
        scope.launch {
            try {
                source.markRead(channelId, last)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                readAsked = 0
            }
        }
    }

    /** "Mark unread from here" on [message], or the whole channel with none. Nothing marks it read again while the page stays. */
    suspend fun markUnread(message: ChannelMessage?) {
        holdRead = true
        source.markUnread(channelId, message?.seq)
    }

    /**
     * Sends [text] naming [mentions], and everyone with [mentionsChannel], in answer to [replyToId]: shown at once, then sent
     * under the same ids until the server takes it or refuses. [forward] goes after it, on its own without words or files.
     */
    fun send(text: String, mentions: List<String>, attachments: List<MessagingFile> = emptyList(), mentionsChannel: Boolean = false, replyToId: String? = null, forward: PendingForward? = null) {
        val words = text.trim()
        val said = words.isNotEmpty() || attachments.isNotEmpty()
        if (!said && forward == null) return
        holdRead = false
        answer(replyToId)
        jumpToLatest()
        if (forward != null) dropForward()
        val now = System.currentTimeMillis()
        val own = if (!said) null else OutgoingMessage(AgentClient.newId(), AgentClient.newId(), words, mentions.distinct().sorted().take(MAX_MENTIONS), now, attachments = attachments, mentionsChannel = mentionsChannel, replyToId = replyToId)
        val forwarded = forward?.let {
            OutgoingMessage(AgentClient.newId(), AgentClient.newId(), it.message.text, emptyList(), now, attachments = it.message.attachments, forward = it, afterId = own?.id)
        }
        val outgoing = listOfNotNull(own, forwarded)
        state.update { it.copy(pending = it.pending + outgoing) }
        deliver(outgoing.first())
    }

    /** What is sent now answers [replyToId]: the composer's next message answers nothing. */
    private fun answer(replyToId: String?) {
        if (replyToId == null) return
        // Its quote stays readable when the history it was picked from goes ([jumpToLatest]).
        state.update { it.copy(referenced = refer(it.referenced, listOfNotNull(it.quoted(replyToId)))) }
        dropReply(replyToId)
    }

    /** Sends [sticker] as a message of its own, in answer to [replyToId], shown at once; the draft and its files stay as they are. */
    fun sendSticker(sticker: com.slopus.happy.stickers.Sticker, replyToId: String? = null) {
        holdRead = false
        answer(replyToId)
        jumpToLatest()
        val outgoing = OutgoingMessage(
            AgentClient.newId(), AgentClient.newId(), "", emptyList(), System.currentTimeMillis(),
            attachments = listOf(MessagingFile.of(sticker)), stickerId = sticker.id, replyToId = replyToId,
        )
        state.update { it.copy(pending = it.pending + outgoing) }
        deliver(outgoing)
    }

    fun retry(id: String) {
        val pending = state.value.pending
        val asked = pending.firstOrNull { it.id == id && it.failed != null } ?: return
        // A forward waits for its comment: with that one unsent too, both go, in their order; with it on its way, this follows it.
        val before = pending.firstOrNull { it.id == asked.afterId }
        val first = before ?: asked
        state.update { it.copy(pending = it.pending.map { p -> if (p.id == asked.id || p.id == first.id || p.afterId == first.id) p.copy(failed = null) else p }) }
        if (first.failed != null) deliver(first.copy(failed = null))
    }

    fun discard(id: String) {
        state.update { it.copy(pending = it.pending.filter { p -> p.id != id }) }
    }

    private fun deliver(outgoing: OutgoingMessage) {
        source.scope.launch {
            var attempt = 0
            var repaired = false
            var resent = false
            while (true) {
                try {
                    val forwarded = outgoing.forward?.source
                    val sent = if (forwarded != null) backend.forward(channelId, outgoing.id, forwarded, outgoing.mutationId)
                    else if (outgoing.stickerId != null) backend.sendSticker(channelId, outgoing.id, outgoing.stickerId, outgoing.mutationId, outgoing.replyToId)
                    else backend.send(channelId, outgoing.id, outgoing.text, outgoing.mentions, outgoing.mutationId, outgoing.attachments, outgoing.mentionsChannel, outgoing.replyToId)
                    state.update { it.lay(listOf(sent.message), sent.referenced).copy(pending = it.pending.filter { p -> p.id != outgoing.id }) }
                    source.sent(sent.message)
                    // The forward this was the comment of goes now.
                    state.value.pending.firstOrNull { it.afterId == outgoing.id }?.let(::deliver)
                    return@launch
                } catch (e: CancellationException) {
                    throw e
                } catch (e: MessagingException) {
                    // A server that no longer has stickers answers 404: this one can't be had.
                    val refusal = if (outgoing.stickerId != null && e.refusal == MessagingRefusal.NotFound) MessagingRefusal.StickerGone else e.refusal
                    // A recording the server holds no poster for: its poster goes up and the message once more.
                    if (refusal is MessagingRefusal.PosterRequired && !repaired) {
                        repaired = true
                        val mended = try {
                            source.mendPosters(channelId, outgoing.attachments, refusal.digests)
                        } catch (e: CancellationException) {
                            throw e
                        } catch (_: Exception) {
                            false
                        }
                        if (mended) continue
                    }
                    // The sticker's bytes went between the server's reading and sending it: once more, by itself.
                    if (outgoing.stickerId != null && !resent && refusal is MessagingRefusal.Conflict && refusal.code == StickersStore.CHANGED) {
                        resent = true
                        continue
                    }
                    if (refusal == MessagingRefusal.StickerGone) source.onStickerGone()
                    if (e.refusal == MessagingRefusal.Offline && attempt < RETRIES) {
                        delay(RETRY_MILLIS shl attempt)
                        attempt++
                        continue
                    }
                    val code = (refusal as? MessagingRefusal.Conflict)?.code
                    // What it forwards can't be, now or later: there is nothing to send again.
                    if (outgoing.forward != null && (refusal == MessagingRefusal.NotFound || code == ClusterMessaging.DELETED || code in ClusterMessaging.NOTHING_TO_PASS_ON)) {
                        discard(outgoing.id)
                        gone.trySend(refusal)
                        return@launch
                    }
                    // Its original is gone, or takes no reply: it keeps its words and answers nothing, so sending it again can work.
                    val orphaned = code == ClusterMessaging.REPLY_DELETED || code in ClusterMessaging.NOTHING_TO_PASS_ON
                    state.update {
                        it.copy(pending = it.pending.map { p ->
                            when {
                                p.id == outgoing.id -> p.copy(failed = refusal, replyToId = p.replyToId.takeUnless { orphaned })
                                // What follows it waits with it.
                                p.afterId == outgoing.id -> p.copy(failed = refusal)
                                else -> p
                            }
                        })
                    }
                    return@launch
                }
            }
        }
    }

    /** Changes the reader's own [message] to [text]; a stale version is read again and tried once more. */
    suspend fun edit(message: ChannelMessage, text: String, mentions: List<String>) {
        val words = text.trim()
        if (words.isEmpty() && message.attachments.isEmpty() || words == message.text && mentions == message.mentions) return
        val mutationId = AgentClient.newId()
        val picked = mentions.distinct().sorted().take(MAX_MENTIONS)
        val edited = try {
            backend.edit(channelId, message.id, words, picked, message.version, mutationId)
        } catch (e: MessagingException) {
            if (e.refusal !is MessagingRefusal.Conflict) throw e
            val current = current(message) ?: throw e
            if (current.deleted) throw e
            backend.edit(channelId, message.id, words, picked, current.version, mutationId)
        }
        state.update { it.lay(listOf(edited.message), edited.referenced) }
    }

    /**
     * The reader's [emoji] on [messageId] added or taken back: shown at once, then as the server
     * answers. A change its events made meanwhile stands over the answer, and a refusal puts it back.
     */
    fun toggleReaction(messageId: String, emoji: String) {
        val me = source.me()?.let { Reactor(false, it) } ?: return
        val message = state.value.messages.firstOrNull { it.id == messageId }?.takeUnless { it.deleted } ?: return
        val before = message.reactions ?: Reactions.NONE
        val adding = emoji !in before.mine
        setReactions(messageId, before.revision) { before.toggled(emoji, me) }
        scope.launch {
            val answer = try {
                backend.react(channelId, messageId, emoji, adding)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                null
            }
            setReactions(messageId, before.revision) { answer?.let { Reactions.answer(it, before.revision) } ?: before }
        }
    }

    /** [messageId]'s reactions as [to] says, unless an event moved them past [revision]. */
    private fun setReactions(messageId: String, revision: Long, to: () -> Reactions) = state.update { view ->
        view.copy(messages = view.messages.map { m -> if (m.id != messageId || (m.reactions?.revision ?: 0) != revision) m else m.copy(reactions = to()) })
    }

    suspend fun delete(message: ChannelMessage) {
        val deleted = try {
            backend.delete(channelId, message.id, message.version)
        } catch (e: MessagingException) {
            if (e.refusal !is MessagingRefusal.Conflict) throw e
            val current = current(message) ?: throw e
            if (current.deleted) return state.update { it.lay(listOf(current)) }
            backend.delete(channelId, message.id, current.version)
        }
        state.update { it.lay(listOf(deleted.message), deleted.referenced) }
    }

    /** [message] as the server has it now. */
    private suspend fun current(message: ChannelMessage): ChannelMessage? =
        backend.messages(channelId, afterSeq = message.seq - 1, limit = 1).messages.firstOrNull { it.id == message.id }?.also { found ->
            state.update { it.lay(listOf(found)) }
        }

    companion object {
        private const val RETRIES = 4
        private const val RETRY_MILLIS = 1_000L

        /** [held] with [incoming] laid over it by id, oldest first; versions are opaque, so compare change times. */
        fun merge(held: List<ChannelMessage>, incoming: List<ChannelMessage>): List<ChannelMessage> {
            if (incoming.isEmpty()) return held
            val byId = LinkedHashMap<String, ChannelMessage>(held.size + incoming.size)
            held.forEach { byId[it.id] = it }
            incoming.forEach { message ->
                val current = byId[message.id]
                val newer = if (current == null || !current.deleted && (message.deleted || message.changedAt >= current.changedAt)) message else current
                // An event's copy carries no reactions; of two lists the later revision's stands.
                val reactions = listOfNotNull(current?.reactions, message.reactions).maxByOrNull { it.revision }
                byId[message.id] = if (newer.reactions == reactions) newer else newer.copy(reactions = reactions)
            }
            return byId.values.sortedBy { it.seq }
        }

        /** [held] with [incoming] laid over it as [merge] does; no order, and no more of the history for it. */
        fun refer(held: Map<String, ChannelMessage>, incoming: List<ChannelMessage>): Map<String, ChannelMessage> =
            if (incoming.isEmpty()) held else held + merge(incoming.mapNotNull { held[it.id] }.distinctBy { it.id }, incoming).associateBy { it.id }

        /** [incoming] laid into the history, and [referenced] into what quotes read, whose own copies of [incoming] move on with it. */
        private fun ChannelView.lay(incoming: List<ChannelMessage>, referenced: List<ChannelMessage> = emptyList()): ChannelView =
            copy(messages = merge(messages, incoming), referenced = refer(this.referenced, referenced + incoming.filter { it.id in this.referenced }))

        private val ChannelMessage.changedAt: Long get() = deletedAt ?: editedAt ?: createdAt
    }
}
