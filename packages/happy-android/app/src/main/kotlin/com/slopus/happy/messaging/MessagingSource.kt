package com.slopus.happy.messaging

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.bool
import com.slopus.happy.chat.long
import com.slopus.happy.chat.str
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.channels.Channel as Asks
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * The reader's channels and DMs as home lists them. [available] is null
 * until the server has said whether it has messaging at all, and [loaded]
 * false until something was read, from disk or the server.
 */
@Immutable
data class MessagingList(
    val available: Boolean? = null,
    val channels: List<JoinedChannel> = emptyList(),
    val loaded: Boolean = false,
) {
    operator fun get(channelId: String): JoinedChannel? = channels.firstOrNull { it.id == channelId }

    /**
     * The channels a `#` names, joined or not: the reader's own channels (never
     * a DM or an archived one) in [named]'s order, then [browsed]'s public ones
     * they aren't in, by name. Each with whether the reader is in it.
     */
    fun linkable(browsed: List<Channel>): List<Pair<Channel, Boolean>> {
        val joined = named.filter { it.channel.archivedAt == null && !it.channel.name.isNullOrBlank() }.map { it.channel to true }
        val ids = joined.mapTo(HashSet()) { it.first.id }
        val others = browsed.filter { it.id !in ids && !it.isDm && !it.isPrivate && it.archivedAt == null && !it.name.isNullOrBlank() }
            .sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.name.orEmpty() })
            .map { it to false }
        return joined + others
    }

    /** Default channel first, then channels by name. */
    val named: List<JoinedChannel> get() = channels.filter { !it.channel.isDm }.sortedWith(
        compareByDescending<JoinedChannel> { it.channel.isDefault }
            .thenBy(String.CASE_INSENSITIVE_ORDER) { it.channel.name.orEmpty() },
    )

    /** DMs, the newest conversation first. */
    val dms: List<JoinedChannel> get() = channels.filter { it.channel.isDm }.sortedByDescending { it.channel.lastMessageAt ?: it.channel.createdAt }
}

/**
 * One connection's Happy Messaging (happy-cluster `/v0/messaging`): the
 * joined list, kept beside the catalog and read again on every connect
 * (its `hello`), and kept current by `messaging.*` events between, which are
 * only hints: what an event can't be laid over is read again. Every write
 * here goes through it so home shows its result at once. [me] is the
 * reader's user ID; open channels follow the same events in [ChannelFeed].
 */
class MessagingSource(
    internal val backend: MessagingBackend,
    internal val events: SharedFlow<AgentEvent>,
    internal val scope: CoroutineScope,
    internal val me: () -> String?,
    kept: suspend () -> JsonObject? = { null },
    private val keep: suspend (JsonObject) -> Unit = {},
    fileClient: AgentClient? = null,
    keptDrafts: suspend () -> JsonObject? = { null },
    keepDrafts: suspend (JsonObject) -> Boolean = { true },
    /** Plays the sound of a person's message ([HumanSound]); [sounds] decides which are heard. */
    private val humanSound: () -> Unit = {},
    private val sounds: HumanSoundWatch = HumanSoundWatch(),
    /** A sticker sent was refused as gone: what the picker offers is out of date. */
    internal val onStickerGone: () -> Unit = {},
) {
    /** The channel or DM on the screen, which is read there and not heard; null where none is. */
    @Volatile var onScreen: String? = null

    private fun hear(message: ChannelMessage) {
        if (sounds.heard(message, state.value[message.channelId], me(), onScreen)) humanSound()
    }

    internal val drafts = MessagingTextDrafts(scope, keptDrafts, keepDrafts)
    internal val files = fileClient?.let(::MessagingFiles)
    /** Where a poster goes up: the file lane's own. */
    internal var posterUploads: MessagingFileUploads? = files?.uploads
    private val attachmentDrafts = HashMap<String, MessagingAttachmentDraft>()
    private val uploadPermits = Semaphore(2)

    @Synchronized
    internal fun attachmentDraft(channelId: String): MessagingAttachmentDraft? = files?.let { service ->
        attachmentDrafts.getOrPut(channelId) { MessagingAttachmentDraft(channelId, service.uploads, scope, uploadPermits) }
    }

    /**
     * Uploads a poster for each recording among [attachments] the server named in [digests] (every recording
     * where it named none): the frame its pick made, else a plain one of its shape. False where there was nothing to mend.
     */
    internal suspend fun mendPosters(channelId: String, attachments: List<MessagingFile>, digests: List<String>): Boolean {
        val uploads = posterUploads ?: return false
        val lacking = attachments.filter { it.kind == MessagingFileKind.Video && (digests.isEmpty() || it.digest in digests) }.distinctBy { it.digest }
        if (lacking.isEmpty()) return false
        val draft = attachmentDraft(channelId)
        for (file in lacking) {
            uploads.poster(channelId, file.digest, draft?.poster(file.digest) ?: plainPoster(posterSize(file.width, file.height, 0)))
        }
        return true
    }

    @Synchronized
    internal fun clearAttachmentDrafts() {
        attachmentDrafts.values.forEach { it.clear() }
        attachmentDrafts.clear()
    }
    private val state = MutableStateFlow(MessagingList())
    val list: StateFlow<MessagingList> = state.asStateFlow()

    private val browsedState = MutableStateFlow<List<Channel>>(emptyList())
    /**
     * Every public channel on the server, joined or not, as the last [browse]
     * or [readPublic] found them: a `#` offers them, and a link to one reads
     * as a chip that opens it. Kept while the app runs, not across launches.
     */
    val browsed: StateFlow<List<Channel>> = browsedState.asStateFlow()

    private val workingState = MutableStateFlow<Map<String, List<AgentWorking>>>(emptyMap())
    /** Each channel's @happy agents at work now: every snapshot's `agentsWorking`, and `messaging.agent_working` between. */
    val working: StateFlow<Map<String, List<AgentWorking>>> = workingState.asStateFlow()

    private val ownAgentsState = MutableStateFlow<Map<String, String>>(emptyMap())
    /** The reader's own @happy agent of each channel where it is known: asked for ([readOwnAgent]) or seen at work. */
    val ownAgents: StateFlow<Map<String, String>> = ownAgentsState.asStateFlow()

    private val asks = Asks<Unit>(Asks.CONFLATED)
    private val saves = Asks<MessagingList>(Asks.CONFLATED)
    @Volatile private var generation = 0L
    @Volatile private var heard = false
    @Volatile private var watermark: String? = null

    init {
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            events.collect(::receive)
        }
        scope.launch {
            val last = kept()?.let(::fromJson)
            if (!heard && last != null) state.update { if (it.loaded) it else last }
        }
        scope.launch { for (ask in asks) read() }
        // A slow disk write of an older read must never replace a newer badge on restart.
        scope.launch { for (next in saves) runCatching { keep(toJson(next)) } }
    }

    fun refresh() {
        asks.trySend(Unit)
    }

    private suspend fun read() {
        val started = generation
        val answer = try {
            backend.channels()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // Offline or refused: what showed stays.
            return
        }
        accept(started, answer)
    }

    @Synchronized
    private fun accept(started: Long, answer: JoinedChannelsSnapshot?) {
        heard = true
        // A change that came while this was read is newer than it: read again rather than undo it.
        if (started != generation) return refresh()
        watermark = answer?.cursor
        answer?.channels?.forEach { reconcileWorking(it.channel) }
        val current = state.value.channels.associateBy { it.id }
        val next = if (answer == null) MessagingList(available = false, loaded = true) else MessagingList(
            available = true, loaded = true,
            channels = answer.channels.map { incoming -> current[incoming.id]?.merge(incoming, reconcile = false) ?: incoming },
        )
        state.value = next
        persist(next)
    }

    private fun persist(next: MessagingList) {
        if (next.available != true) return
        saves.trySend(next)
    }

    @Synchronized
    private fun change(transform: (List<JoinedChannel>) -> List<JoinedChannel>) {
        generation++
        state.update { current -> current.copy(channels = transform(current.channels)) }
        persist(state.value)
    }

    // Channel edits, new messages and read cursors have independent clocks. In particular,
    // a read can have a newer timestamp yet say nothing about a message already counted here.
    private fun Channel.merging(incoming: Channel): Channel {
        val newer = if (incoming.updatedAt >= updatedAt) incoming else this
        return newer.copy(
            lastSeq = maxOf(lastSeq, incoming.lastSeq),
            lastMessageAt = listOfNotNull(lastMessageAt, incoming.lastMessageAt).maxOrNull(),
        )
    }

    private fun JoinedChannel.merge(incoming: JoinedChannel, reconcile: Boolean): JoinedChannel {
        val latest = channel.merging(incoming.channel)
        val covers = incoming.read.lastSeq >= maxOf(latest.lastSeq, read.lastSeq)
        val fresh = incoming.read.updatedAt >= read.updatedAt
        // Never poll repeatedly if the joined-list snapshot itself is behind.
        if (reconcile && (!covers || !fresh)) refresh()
        return JoinedChannel(
            latest, incoming.membership.following(latest),
            if (covers && fresh) incoming.read else read,
            newerLast(lastMessage, incoming.lastMessage),
        )
    }

    private fun newerLast(held: ChannelMessage?, incoming: ChannelMessage?): ChannelMessage? =
        ChannelFeed.merge(listOfNotNull(held), listOfNotNull(incoming)).lastOrNull()

    /** [message], new or changed, as its channel's last line where it is the newest. */
    private fun noteLast(message: ChannelMessage) {
        val held = state.value[message.channelId] ?: return
        val next = newerLast(held.lastMessage, message.forLastLine())
        if (next != held.lastMessage) change { list -> list.map { if (it.id == held.id) it.copy(lastMessage = next) else it } }
    }

    /** What a snapshot of [channel] says is at work there stands, over whatever events said before it. */
    private fun reconcileWorking(channel: Channel) {
        val working = channel.agentsWorking ?: return
        working.forEach { seenAt(channel.id, it.agentId, it.ownerUserId) }
        workingState.update { if (working.isEmpty()) it - channel.id else it + (channel.id to working) }
    }

    /** An agent at work, or one that posted: the reader's own is their way into its conversation. */
    private fun seenAt(channelId: String, agentId: String?, ownerUserId: String) {
        if (agentId != null && ownerUserId == me()) learnOwnAgent(channelId, agentId)
    }

    internal fun learnOwnAgent(channelId: String, agentId: String) {
        if (ownAgentsState.value[channelId] != agentId) ownAgentsState.update { it + (channelId to agentId) }
    }

    /** Asks for the reader's own agent in [channelId]; null where they have none there yet, or the server has no channel agents. */
    suspend fun readOwnAgent(channelId: String): String? =
        (backend.ownAgent(channelId) ?: ownAgentsState.value[channelId])?.also { learnOwnAgent(channelId, it) }

    internal fun put(joined: JoinedChannel) {
        reconcileWorking(joined.channel)
        change { list ->
            if (joined.channel.archivedAt != null) list.filter { it.id != joined.id }
            else if (list.any { it.id == joined.id }) list.map { if (it.id == joined.id) it.merge(joined, reconcile = true) else it } else list + joined
        }
    }

    internal fun putChannel(channel: Channel) {
        reconcileWorking(channel)
        change { list -> putChannel(list, channel) }
    }

    private fun putChannel(list: List<JoinedChannel>, channel: Channel): List<JoinedChannel> =
        list.mapNotNull { joined ->
            if (joined.id != channel.id || channel.updatedAt < joined.channel.updatedAt) return@mapNotNull joined
            if (channel.archivedAt != null) return@mapNotNull null
            if (channel.lastSeq > joined.read.lastSeq) refresh()
            joined.copy(channel = joined.channel.merging(channel), membership = joined.membership.following(channel))
        }

    internal fun putRead(channelId: String, read: ReadState) = change { list ->
        list.map { if (it.id == channelId) it.merge(it.copy(read = read), reconcile = true) else it }
    }

    internal fun putMembership(channelId: String, membership: Membership) = change { list ->
        list.map { if (it.id == channelId) it.copy(membership = membership.following(it.channel)) else it }
    }

    internal fun drop(channelId: String) = change { list -> list.filter { it.id != channelId } }

    @Synchronized
    private fun receive(event: AgentEvent) {
        if (event.type == AgentEvent.HELLO) {
            // AgentSession already follows this journal, before the snapshot is asked for.
            // A fresh stream can reset its cursor, so do not carry the watermark across hellos.
            watermark = null
            generation++
            refresh()
            return
        }
        if (!event.type.startsWith("messaging.")) return
        val covered = watermark
        if (covered != null && event.cursor?.let { it <= covered } == true) return
        val data = event.data
        when (event.type) {
            CHANNEL_UPDATED -> Channel.parse(data["channel"])?.let(::putChannel)
            MEMBER_UPDATED -> {
                val channelId = data["channelId"].str ?: return
                if (data["userId"].str != me()) return
                if (data["member"] == null || data["member"] is kotlinx.serialization.json.JsonNull) drop(channelId)
                else {
                    val joined = state.value[channelId]
                    if (joined != null) Membership.parse(data["membership"], joined.channel.kind)?.let { putMembership(channelId, it) }
                    refresh()
                }
            }
            MESSAGE_CREATED -> ChannelMessage.parse(data["message"])?.let { message ->
                message.agent?.let { seenAt(message.channelId, it.agentId, it.ownerUserId) }
                arrived(message)
            }
            AGENT_WORKING -> {
                val channelId = data["channelId"].str ?: return
                val agentId = data["agentId"].str ?: return
                val owner = data["ownerUserId"].str ?: return
                seenAt(channelId, agentId, owner)
                // A snapshot read meanwhile is older than this: it is read again rather than undo it.
                generation++
                workingState.update { all ->
                    val others = all[channelId].orEmpty().filter { it.agentId != agentId }
                    val next = if (data["working"].bool == true) others + AgentWorking(agentId, owner, data["at"].long ?: System.currentTimeMillis(), data["replyToId"].str) else others
                    if (next.isEmpty()) all - channelId else all + (channelId to next)
                }
            }
            MESSAGE_UPDATED -> {
                val message = ChannelMessage.parse(data["message"]) ?: return
                noteLast(message)
                // Edits can change mentions; deletions can change both unread counts.
                if (state.value[message.channelId]?.read?.readSeq?.let { message.seq > it } == true) refresh()
            }
            READ_UPDATED -> {
                val channelId = data["channelId"].str ?: return
                ReadState.parse(data["read"])?.let { putRead(channelId, it) }
            }
        }
    }

    /**
     * A message as home counts it: the channel moves on, and one by someone else is unread until the read says otherwise.
     * A service message only moves the channel on: it is nobody's to read, and the reader's own joining doesn't read the rest.
     */
    private fun arrived(message: ChannelMessage) {
        noteLast(message)
        val joined = state.value[message.channelId]
        if (joined == null) {
            // Joined somewhere else (a DM someone started): read it in.
            scope.launch {
                fetch(message.channelId)
                synchronized(this@MessagingSource) { noteLast(message) }
                hear(message)
            }
            return
        }
        if (message.seq <= joined.read.lastSeq) {
            // A send echo can arrive after another person's message. Only the server
            // knows how much of the unread count lies after the send.
            if (message.writtenBy(me()) && message.seq > joined.read.readSeq) refresh()
            return
        }
        if (message.seq > joined.channel.lastSeq) hear(message)
        if (message.seq > joined.read.lastSeq + 1) refresh()
        val channel = joined.channel.copy(lastSeq = maxOf(joined.channel.lastSeq, message.seq), lastMessageAt = maxOf(joined.channel.lastMessageAt ?: 0, message.createdAt))
        val advanced = joined.read.copy(lastSeq = message.seq)
        val read = when {
            message.isService || message.deleted || message.seq <= advanced.readSeq -> advanced
            message.writtenBy(me()) -> advanced.copy(readSeq = message.seq, unread = 0, mentions = 0, markedUnread = false)
            else -> advanced.copy(
                unread = (advanced.unread + 1).coerceAtMost(ReadState.CAP),
                mentions = (advanced.mentions + if (message.mentioning(me())) 1 else 0).coerceAtMost(ReadState.CAP),
            )
        }
        // A new message shows a hidden channel again to every member, as the server does.
        val membership = joined.membership.copy(hidden = false)
        change { list -> list.map { if (it.id == joined.id) it.copy(channel = channel, membership = membership, read = read) else it } }
    }

    private val sends = kotlinx.coroutines.flow.MutableSharedFlow<String>(extraBufferCapacity = 16, onBufferOverflow = kotlinx.coroutines.channels.BufferOverflow.DROP_OLDEST)
    /** Each channel or DM the person sent to, by its ID, as it arrived. */
    internal val sentTo: SharedFlow<String> = sends

    @Synchronized
    internal fun sent(message: ChannelMessage) {
        sends.tryEmit(message.channelId)
        if (state.value[message.channelId] != null) arrived(message)
    }

    private suspend fun fetch(channelId: String) {
        val joined = try { backend.channel(channelId) } catch (e: CancellationException) { throw e } catch (_: Exception) { null } ?: return
        put(joined)
    }

    // What the person does from home and the channel pages; each throws a [MessagingException].

    suspend fun markRead(channelId: String, seq: Long): ReadState = backend.read(channelId, seq).also { putRead(channelId, it) }

    /** Marks [channelId] unread from [seq] on, or the whole channel without one. */
    suspend fun markUnread(channelId: String, seq: Long? = null): ReadState = backend.unread(channelId, seq).also { putRead(channelId, it) }

    /** A null level restores the channel default, even when the effective level stays the same. */
    suspend fun setNotify(channelId: String, level: NotifyLevel?) {
        val joined = state.value[channelId] ?: return
        if (level == null && (joined.channel.isDm || joined.channel.defaultNotify == null)) return
        val previous = joined.membership
        putMembership(channelId, previous.copy(notify = level ?: previous.notify, notifyInherited = level == null))
        try {
            val saved = backend.notify(channelId, level)
            val current = state.value[channelId]?.membership ?: return
            putMembership(channelId, current.copy(notify = saved.notify, notifyInherited = saved.notifyInherited))
        } catch (e: MessagingException) {
            putMembership(channelId, previous)
            throw e
        }
    }

    /** Hides [channelId] from the reader's list (or shows it) at once, back if the server refuses; its next message shows it again. */
    suspend fun setHidden(channelId: String, hidden: Boolean) {
        val previous = state.value[channelId]?.membership ?: return
        if (previous.hidden == hidden) return
        putMembership(channelId, previous.copy(hidden = hidden))
        try {
            val saved = backend.hide(channelId, hidden)
            val current = state.value[channelId]?.membership ?: return
            putMembership(channelId, current.copy(hidden = saved.hidden))
        } catch (e: MessagingException) {
            putMembership(channelId, previous)
            throw e
        }
    }

    suspend fun leave(channelId: String) {
        backend.leave(channelId)
        drop(channelId)
    }

    suspend fun join(channelId: String): JoinedChannel = backend.join(channelId).also(::put)

    suspend fun create(name: String, topic: String, visibility: ChannelVisibility, userIds: List<String>, mutationId: String = AgentClient.newId()): JoinedChannel =
        backend.create(name, topic, visibility, userIds, mutationId).also(::put)

    suspend fun openDm(userIds: List<String>): JoinedChannel = backend.openDm(userIds).also(::put)

    suspend fun browse(): List<Channel> = backend.browse()
        .also { found -> browsedState.value = found.filter { !it.isDm && !it.isPrivate && it.archivedAt == null } }
        .filter { state.value[it.id] == null && it.archivedAt == null }

    private val publicRead = kotlinx.coroutines.sync.Mutex()
    @Volatile private var publicLoaded = false

    /**
     * Reads the server's public channels into [browsed] once while the app
     * runs (`GET /v0/messaging/channels/browse`), for a `#` and its chips;
     * one read at a time, and a failed one is tried again the next time
     * it is asked for. Never throws.
     */
    suspend fun readPublic() {
        if (publicLoaded) return
        publicRead.withLock {
            if (publicLoaded) return
            try {
                browse()
                publicLoaded = true
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // Offline or refused: the joined channels still offer, and the next `#` asks again.
            }
        }
    }

    /** [readPublic] in the source's own scope, for a reader that can't wait. */
    fun askPublic() {
        if (!publicLoaded) scope.launch { readPublic() }
    }

    /** [change] to [channel] against the version shown; a stale one is read again and tried once more. */
    suspend fun update(channel: Channel, change: ChannelChange, mutationId: String = AgentClient.newId()): Channel {
        val updated = try {
            backend.update(channel.id, change, channel.version, mutationId)
        } catch (e: MessagingException) {
            if (e.refusal !is MessagingRefusal.Conflict || channel.isDm) throw e
            val current = backend.channel(channel.id)?.channel ?: throw e
            backend.update(channel.id, change, current.version, mutationId)
        }
        putChannel(updated)
        return updated
    }

    /** Puts [change] on a channel as its own icon, or takes its icon away with null; the answer stands here at once. */
    suspend fun setIcon(channelId: String, change: com.slopus.happy.agent.EntityAvatarChange?): Channel = backend.setAvatar(channelId, change).also(::putChannel)

    suspend fun addMembers(channelId: String, userIds: List<String>, mutationId: String = AgentClient.newId()): List<ChannelMember> =
        backend.addMembers(channelId, userIds, mutationId)

    suspend fun removeMember(channelId: String, userId: String) {
        backend.removeMember(channelId, userId)
        if (userId == me()) drop(channelId)
    }

    /** The open channel's own feed, for as long as its [scope] lives. */
    fun feed(channelId: String, scope: CoroutineScope): ChannelFeed = ChannelFeed(this, channelId, scope)

    /** The message a forward picker is up for, as the page it was picked on held it. */
    @Volatile private var forwarding: PendingForward? = null

    /** Forward was chosen on [message], of a channel that is [public] or not. */
    fun pickForward(message: ChannelMessage, public: Boolean) {
        forwarding = PendingForward.of(message, public)
    }

    /** What was picked to forward: held since [pickForward], else (the process was gone meanwhile) read again. */
    suspend fun pickedForward(channelId: String, messageId: String): PendingForward {
        forwarding?.takeIf { it.message.id == messageId && it.message.channelId == channelId }?.let { return it }
        val message = backend.messagesAround(channelId, messageId, limit = 1).messages.firstOrNull { it.id == messageId } ?: throw MessagingException(MessagingRefusal.NotFound)
        if (!message.isQuotable) throw MessagingException(MessagingRefusal.Conflict(ClusterMessaging.DELETED, null))
        val channel = state.value[channelId]?.channel ?: backend.preview(channelId)
        return PendingForward.of(message, channel?.isPrivate == false).also { forwarding = it }
    }

    /** The channel whose composer is to take the focus as its page shows: something was just put over it from elsewhere. */
    internal val composing = MutableStateFlow<String?>(null)

    /** Puts [forward] over [channelId]'s composer (or an agent's, [agentDraft]), to go with its next send. */
    fun attachForward(channelId: String, forward: PendingForward) {
        drafts.forward(channelId, forward)
        composing.value = channelId
    }

    companion object {
        /** The key an agent conversation's forward waits under in [drafts], beside the channels' own IDs. */
        fun agentDraft(agentId: String) = "agent:$agentId"

        const val RESOURCE = "messaging"
        const val CHANNEL_UPDATED = "messaging.channel.updated"
        const val MEMBER_UPDATED = "messaging.member.updated"
        const val MESSAGE_CREATED = "messaging.message.created"
        const val MESSAGE_UPDATED = "messaging.message.updated"
        const val REACTIONS_UPDATED = "messaging.reactions.updated"
        const val READ_UPDATED = "messaging.read.updated"
        /** A member's @happy agent started or stopped working on a message (docs/channel-agents.md §3). */
        const val AGENT_WORKING = "messaging.agent_working"

        fun toJson(list: MessagingList): JsonObject = buildJsonObject {
            put("channels", JsonArray(list.channels.map(::joinedJson)))
        }

        fun fromJson(json: JsonObject): MessagingList? {
            val channels = json["channels"].arr ?: return null
            return MessagingList(available = true, channels = channels.mapNotNull(JoinedChannel::parse), loaded = true)
        }

        private fun joinedJson(joined: JoinedChannel): JsonObject = buildJsonObject {
            val c = joined.channel
            put("channel", buildJsonObject {
                put("id", c.id)
                put("kind", if (c.isDm) "dm" else "channel")
                c.name?.let { put("name", it) }
                put("topic", c.topic)
                put("visibility", c.visibility.wire)
                c.dmUserIds?.let { ids -> put("dmUserIds", JsonArray(ids.map(::JsonPrimitive))) }
                c.createdBy?.let { put("createdBy", it) }
                put("createdAt", c.createdAt)
                put("updatedAt", c.updatedAt)
                put("lastSeq", c.lastSeq)
                c.lastMessageAt?.let { put("lastMessageAt", it) }
                put("memberCount", c.memberCount)
                put("isDefault", c.isDefault)
                c.defaultNotify?.let { put("defaultNotify", it.wire) }
                c.version?.let { put("version", it) }
                c.icon?.let { icon -> put("avatar", buildJsonObject { put("kind", "image"); icon.thumbhash?.let { put("thumbhash", it) } }) }
            })
            put("membership", buildJsonObject {
                put("role", joined.membership.role.wire)
                put("joinedAt", joined.membership.joinedAt)
                put("notify", joined.membership.notify.wire)
                put("notifyInherited", joined.membership.notifyInherited)
                put("hidden", joined.membership.hidden)
            })
            joined.lastMessage?.let { put("lastMessage", it.toJson()) }
            put("read", buildJsonObject {
                put("readSeq", joined.read.readSeq)
                put("lastSeq", joined.read.lastSeq)
                put("unread", joined.read.unread)
                put("mentions", joined.read.mentions)
                put("markedUnread", joined.read.markedUnread)
                put("updatedAt", joined.read.updatedAt)
            })
        }
    }
}
