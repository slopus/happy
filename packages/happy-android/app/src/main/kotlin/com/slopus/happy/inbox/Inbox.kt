package com.slopus.happy.inbox

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.long
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.conversation.Reactor
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.onSubscription
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** Where an inbox entry happened: an agent's conversation or a channel's (§12). */
@Immutable
sealed interface InboxPlace {
    data class Agent(val agentId: String, val taskId: String?, val botId: String?, val automatonId: String?) : InboxPlace
    data class Channel(val channelId: String) : InboxPlace
}

/**
 * One thing that concerns the reader directly (happy-cluster's §12, `InboxEntry`): a mention of
 * them, a reaction to or a pin of a message they wrote, or a folder shared with them. [read] is
 * the server's, or a read asked here and not yet answered.
 */
@Immutable
data class InboxEntry(
    val id: String,
    val kind: Kind,
    val actor: Reactor,
    val place: InboxPlace?,
    val messageId: String?,
    val emoji: String?,
    val folderId: String?,
    val excerpt: String?,
    val createdAt: Long,
    val read: Boolean,
) {
    enum class Kind(val wire: String) { Mention("mention"), Reaction("reaction"), Pin("pin"), FolderShared("folder_shared") }

    companion object {
        /** The entry the wire names, or null for one this build doesn't know (a kind, a place, an actor). */
        fun parse(value: JsonElement?): InboxEntry? {
            val o = value.obj ?: return null
            val kind = Kind.entries.firstOrNull { it.wire == o["kind"].str } ?: return null
            val actor = o["actor"].obj ?: return null
            val agent = when (actor["kind"].str) {
                "user" -> false
                "agent" -> true
                else -> return null
            }
            val conversation = o["conversation"]
            val place = when {
                conversation == null || conversation is kotlinx.serialization.json.JsonNull -> null
                else -> {
                    val c = conversation.obj ?: return null
                    when (c["kind"].str) {
                        "agent" -> InboxPlace.Agent(c["agentId"].str ?: return null, c["taskId"].str, c["botId"].str, c["automatonId"].str)
                        "channel" -> InboxPlace.Channel(c["channelId"].str ?: return null)
                        else -> return null
                    }
                }
            }
            return InboxEntry(
                id = o["id"].str ?: return null,
                kind = kind,
                actor = Reactor(agent, actor["id"].str ?: return null),
                place = place,
                messageId = o["messageId"].str,
                emoji = o["emoji"].str,
                folderId = o["folderId"].str,
                excerpt = o["excerpt"].str,
                createdAt = o["createdAt"].long ?: return null,
                read = o["readAt"].long != null,
            )
        }

        /** Newest first; equal times by ID, so two lists of the same entries agree. */
        val newestFirst: Comparator<InboxEntry> = compareByDescending<InboxEntry> { it.createdAt }.thenByDescending { it.id }
    }
}

/**
 * The reader's inbox (§12), live while [follow]ed: its count for home's row, and its entries for
 * the Inbox page. Read on every reconnect and on each `inbox.updated` (which says only a count);
 * an `inbox.created` joins at once, and stays across a read that started before it. A read
 * reads as many pages as are held, so an entry read or taken back further down shows so too.
 * Marking read shows at once; the asks go one at a time in order, each under one mutation ID
 * for its tries (a "read all" is never retried: a retry would read what came since).
 */
class InboxStore(
    private val call: suspend (method: String, path: String, body: JsonElement?) -> JsonObject,
    private val events: SharedFlow<AgentEvent>,
    private val scope: CoroutineScope,
    private val newId: () -> String = AgentClient::newId,
    private val retryAfter: Long = 1_000,
    /** The reader's user ID, to know a membership change as theirs. */
    private val me: () -> String? = { null },
) {
    @Immutable
    data class State(
        val loaded: Boolean = false,
        /** Newest first. */
        val entries: List<InboxEntry> = emptyList(),
        /** Unread as the server counts them (up to 99), less those being read here. */
        val unread: Int = 0,
        val hasMore: Boolean = false,
        val loadingMore: Boolean = false,
        /** The first read failed: nothing is held to show. */
        val failed: Boolean = false,
        /** The last older page failed: it is asked again only when the person asks ([loadMore]), never on its own. */
        val moreFailed: Boolean = false,
    )

    private class Ask(val entryIds: List<String>, val all: Boolean, val mutationId: String)

    private val lock = Any()
    private var held: List<InboxEntry> = emptyList()
    private var unread = 0
    private var nextBefore: String? = null
    private var loaded = false
    private var failed = false
    private var moreFailed = false
    /** Bumped by everything heard that may change the count (an entry made, an update), so an older answer's count is let go. */
    private var heard = 0L
    private var loadingMore = false
    /** Entries being marked read: shown read, and out of the count, until the server answers. */
    private val reading = HashSet<String>()
    /** Heard created, or read for certain, while a read was out: kept over what it brings. */
    private val heardSince = LinkedHashMap<String, InboxEntry>()
    private val readSince = HashSet<String>()
    /** Bumped by every whole read taken, and by every change in what the person may see, so an older page read across one is let go. */
    private var generation = 0
    /** Bumped by every change in what the person may see, so a read sent before one is let go: it may hold what they lost. */
    private var sight = 0L
    private var rereading = false

    private val stateFlow = MutableStateFlow(State())
    val state: StateFlow<State> = stateFlow.asStateFlow()

    private val asks = Channel<Ask>(Channel.UNLIMITED)
    private val rereads = Channel<Unit>(Channel.CONFLATED)

    init {
        scope.launch { for (ask in asks) send(ask) }
    }

    /** Follows the inbox until cancelled. */
    suspend fun follow() = coroutineScope {
        // A read that fails is tried again, ever more slowly, until one is taken: what the person lost
        // sight of must not stay on screen for want of the next event.
        launch {
            for (ask in rereads) {
                var tries = 0
                while (!readAll()) delay(minOf(retryAfter shl minOf(tries++, 5), retryAfter * 30))
            }
        }
        events.onSubscription { emit(AgentEvent(null, AgentEvent.HELLO, JsonObject(emptyMap()))) }
            .filter { it.type == AgentEvent.HELLO || it.type == CREATED || it.type == UPDATED || sightChanged(it.type) }
            .collect { event ->
                when (event.type) {
                    CREATED -> InboxEntry.parse(event.data["entry"])?.let(::created)
                    // A count alone, or what the person may see changed (an entry of a place they lost goes, §12):
                    // which entries are theirs is read again.
                    else -> {
                        if (event.type == UPDATED) synchronized(lock) { heard++ }
                        else synchronized(lock) { sight++; generation++ }
                        lost(event)
                        rereads.trySend(Unit)
                    }
                }
            }
    }

    /** The bootstrap's `inboxUnread`: the count home shows until the inbox is first read. */
    fun bootstrap(unread: Int?) {
        if (unread == null) return
        synchronized(lock) {
            if (loaded) return
            this.unread = unread.coerceIn(0, MOST)
        }
        publish()
    }

    private fun created(entry: InboxEntry) {
        synchronized(lock) {
            if (held.any { it.id == entry.id }) return
            heard++
            if (rereading) heardSince[entry.id] = entry
            held = (held + entry).sortedWith(InboxEntry.newestFirst)
            if (!entry.read) unread = minOf(MOST, unread + 1)
        }
        publish()
    }

    /**
     * Takes away at once the entries of a place [event] says the reader lost, before the read that
     * follows confirms it: a channel they left or were removed from, a task they left, a folder
     * hidden from them, an automaton hidden. One still theirs comes back with that read.
     */
    private fun lost(event: AgentEvent) {
        val data = event.data
        val gone: (InboxEntry) -> Boolean = when (event.type) {
            "messaging.member.updated" -> {
                val channelId = data["channelId"].str
                val mine = data["userId"].str.let { it != null && it == me() }
                val left = data["member"] == null || data["member"] is kotlinx.serialization.json.JsonNull
                if (channelId == null || !mine || !left) return
                ({ (it.place as? InboxPlace.Channel)?.channelId == channelId })
            }
            "task.left" -> {
                val taskId = data["membership"].obj?.get("taskId").str ?: return
                ({ (it.place as? InboxPlace.Agent)?.taskId == taskId })
            }
            "folder.hidden" -> {
                val folderId = data["folderId"].str ?: return
                ({ it.folderId == folderId })
            }
            "automaton.hidden" -> {
                val automatonId = data["automaton"].obj?.get("id").str ?: data["automatonId"].str ?: return
                ({ (it.place as? InboxPlace.Agent)?.automatonId == automatonId })
            }
            else -> return
        }
        synchronized(lock) {
            val dropped = held.filter(gone)
            if (dropped.isEmpty()) return
            held = held - dropped.toSet()
            // Every unread one leaves the count, those being read too: their overlay goes with them.
            unread = (unread - dropped.count { !it.read }).coerceAtLeast(0)
            reading -= dropped.mapTo(HashSet()) { it.id }
            dropped.forEach { heardSince.remove(it.id) }
        }
        publish()
    }

    /** The next older page, after what is held; after one failed, only when asked again. */
    fun loadMore(): Job? {
        val (before, at) = synchronized(lock) {
            if (loadingMore) return null
            val before = nextBefore ?: return null
            loadingMore = true
            moreFailed = false
            before to generation
        }
        publish()
        return scope.launch {
            val page = try {
                page(before)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                null
            }
            synchronized(lock) {
                loadingMore = false
                if (page == null && at == generation) moreFailed = true
                if (page != null && at == generation) {
                    val known = held.mapTo(HashSet()) { it.id }
                    held = (held + page.entries.filter { it.id !in known }).sortedWith(InboxEntry.newestFirst)
                    nextBefore = page.nextBefore
                }
            }
            publish()
        }
    }

    /** Marks [entryIds] read, as opening them does. */
    fun markRead(entryIds: List<String>) {
        val ids = synchronized(lock) {
            entryIds.filter { id -> held.any { it.id == id && !it.read } && reading.add(id) }
        }
        if (ids.isEmpty()) return
        publish()
        asks.trySend(Ask(ids, all = false, mutationId = newId()))
    }

    /** Marks everything read. */
    fun markAllRead() {
        synchronized(lock) { held.filter { !it.read }.forEach { reading += it.id } }
        publish()
        asks.trySend(Ask(emptyList(), all = true, mutationId = newId()))
    }

    private suspend fun send(ask: Ask) {
        var tries = 0
        while (true) {
            val since = synchronized(lock) { heard }
            try {
                val answer = call("POST", "$PATH/read", buildJsonObject {
                    if (ask.all) put("all", true) else put("entryIds", JsonArray(ask.entryIds.map(::JsonPrimitive)))
                    put("mutationId", ask.mutationId)
                })
                val overtaken = synchronized(lock) {
                    val ids = if (ask.all) reading.toSet() else ask.entryIds.toSet()
                    val newlyRead = held.count { it.id in ids && !it.read }
                    held = held.map { if (it.id in ids) it.copy(read = true) else it }
                    if (rereading) readSince += ids
                    reading -= ids
                    // A count from before something heard since would undo it: what was read leaves the count held, and the rest is read again.
                    val overtaken = heard != since
                    if (overtaken) unread = (unread - newlyRead).coerceAtLeast(0) else answer["unread"].long?.let { unread = it.toInt().coerceIn(0, MOST) }
                    overtaken
                }
                publish()
                if (overtaken) rereads.trySend(Unit)
                return
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                if (ask.all || ++tries >= TRIES) break
                delay(retryAfter * tries)
            }
        }
        // Not taken: shown as the server holds it, read again.
        synchronized(lock) { if (ask.all) reading.clear() else reading -= ask.entryIds.toSet() }
        publish()
        rereads.trySend(Unit)
    }

    private class Page(val entries: List<InboxEntry>, val unread: Int, val nextBefore: String?)

    private suspend fun page(before: String?): Page? {
        val path = if (before == null) "$PATH?limit=$PAGE" else "$PATH?before=${AgentClient.escape(before)}&limit=$PAGE"
        val body = call("GET", path, null)
        val unread = body["unread"].long ?: return null
        val entries = body["entries"].arr ?: return null
        return Page(entries.mapNotNull(InboxEntry::parse), unread.toInt(), body["nextBefore"].str)
    }

    /** The server's list as far as it is held, at least its newest page, taken whole; false where it couldn't be read. */
    private suspend fun readAll(): Boolean {
        var taken = false
        val (want, seen) = synchronized(lock) {
            rereading = true
            heardSince.clear()
            readSince.clear()
            maxOf(held.size, 1) to sight
        }
        try {
            val entries = ArrayList<InboxEntry>()
            var count = 0
            var before: String? = null
            for (index in 0 until REREAD_PAGES) {
                val page = page(before) ?: throw IllegalStateException("not an inbox")
                if (index == 0) count = page.unread
                entries += page.entries
                before = page.nextBefore
                if (before == null || entries.size >= want) break
            }
            synchronized(lock) {
                // Sent before the person lost sight of something: it may bring back what they lost. The read that change asked for follows.
                if (sight != seen) return true
                val known = entries.mapTo(HashSet()) { it.id }
                val heard = heardSince.values.filter { it.id !in known }
                val readLate = entries.count { !it.read && it.id in readSince }
                held = (heard + entries).map { if (!it.read && it.id in readSince) it.copy(read = true) else it }.sortedWith(InboxEntry.newestFirst)
                unread = (count + heard.count { !it.read } - readLate).coerceIn(0, MOST)
                nextBefore = before
                loaded = true
                failed = false
                moreFailed = false
                generation++
            }
            taken = true
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // Kept as it was, less what was lost: read again by [follow].
            synchronized(lock) { if (!loaded) failed = true }
        } finally {
            synchronized(lock) {
                rereading = false
                heardSince.clear()
                readSince.clear()
            }
        }
        publish()
        return taken
    }

    private fun publish() {
        synchronized(lock) {
            val pending = held.count { !it.read && it.id in reading }
            stateFlow.value = State(
                loaded = loaded,
                entries = held.map { if (!it.read && it.id in reading) it.copy(read = true) else it },
                unread = (unread - pending).coerceAtLeast(0),
                hasMore = nextBefore != null,
                loadingMore = loadingMore,
                failed = failed,
                moreFailed = moreFailed,
            )
        }
    }

    companion object {
        const val PATH = "/v0/inbox"
        const val CREATED = "inbox.created"
        const val UPDATED = "inbox.updated"
        const val PAGE = 50
        const val MOST = 99
        private const val TRIES = 3
        private const val REREAD_PAGES = 20

        /**
         * What the person may see changed (as the catalog reads its folders again on them): a task left, a folder
         * hidden or a tree moved, a channel's membership, an automaton or bot's access, a policy. Entries are filtered
         * at read time (§12), so one of a place they lost goes on the next read.
         */
        fun sightChanged(type: String): Boolean = type in SIGHT || type.startsWith("policies.")

        private val SIGHT = setOf(
            "task.left", "folder.hidden", "folders.tree.updated", "automaton.hidden", "bot.access.changed", "messaging.member.updated",
        )
    }
}
