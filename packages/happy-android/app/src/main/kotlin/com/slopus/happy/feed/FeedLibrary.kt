package com.slopus.happy.feed

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.Intent
import com.slopus.happy.agent.IntentOutbox
import com.slopus.happy.agent.IntentRefusal
import com.slopus.happy.chat.num
import com.slopus.happy.chat.str
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put

/**
 * One paired computer's Feed for its person (API.md "Feed", desktop
 * dbc3d4a), kept on the phone: read from disk first, then the newest page
 * from the computer, then kept current by the `feed.*` events. Entries
 * merge by `id`, the greater `version` winning, newest `cursor` first, so a
 * replayed or late event never moves anything back.
 *
 * Activity shows everything on the team (All) or the person's Highlights
 * ([FeedFilter]): the rich previews made in the tasks they follow, which a
 * computer whose health says `feedHighlights` pages on its own
 * (`highlights=true`), placing live entries by their `highlight`. Its
 * count, `highlightsUnread`, is the badge; nothing else is ever counted.
 * Without `feedHighlights` (a local Happy Agent) Activity is All alone,
 * with no badge. On `feed.highlights.updated` Highlights is read anew.
 *
 * Being on Activity reads it ([enter]): every entry closes at once
 * (`POST /v0/feed/read-all`, through the connection's [outbox], kept
 * through a kill), and the entries that were open when they reached the
 * screen stay marked new ([State.isUnread]) until the person leaves
 * ([leave]). Opening a subject elsewhere still closes its entry
 * ([FEED_SEEN]).
 *
 * Only a computer whose health says `capabilities.feed` and whose
 * bootstrap carries `feedUnread` has one; older daemons show none.
 *
 * It holds references only (iOS 434228fa1): what an entry is about, who
 * did it and what the change was. Its rows are joined with what the
 * connection syncs ([FeedRows]).
 */
class FeedLibrary(
    private val scope: CoroutineScope,
    private val routes: FeedRoutes,
    private val outbox: IntentOutbox,
    /** What was kept, read off the main thread; null for nothing. */
    private val kept: suspend () -> JsonObject?,
    private val keep: suspend (JsonObject) -> Unit,
    private val now: () -> Long = System::currentTimeMillis,
) {
    @Immutable
    data class State(
        /** Whether this computer keeps a feed for this person; null until it has said, on this phone ever. */
        val available: Boolean? = null,
        /** Whether it keeps Highlights (`feedHighlights`), which is what offers the switch and the badge. */
        val highlights: Boolean = false,
        /** What [filter] shows, newest cursor first. */
        val items: List<FeedItem> = emptyList(),
        /** Entries that were open when they reached Activity on this visit: new to the person until they leave. */
        val fresh: Set<String> = emptySet(),
        /** The person's open highlights, as this phone shows it: the badge. Always 0 without [highlights]. */
        val unread: Int = 0,
        /** Older entries of what [filter] shows wait on the computer. */
        val hasMore: Boolean = false,
        /** Something was read, from disk or the computer. */
        val loaded: Boolean = false,
        val refreshing: Boolean = false,
        val loadingMore: Boolean = false,
        /** The last read failed. */
        val failed: Boolean = false,
        /** What Activity shows: Highlights by default where the computer keeps them, else All. */
        val filter: FeedFilter = FeedFilter.All,
    ) {
        fun isUnread(item: FeedItem): Boolean = item.id in fresh
    }

    private val lock = Mutex()
    private val stateFlow = MutableStateFlow(State())
    val state: StateFlow<State> = stateFlow.asStateFlow()

    /** One list as the computer pages it. */
    private class Lane(val highlights: Boolean) {
        var held: List<FeedItem> = emptyList()
        var hasMore = false
        /** Its newest page was read from the computer. */
        var loaded = false
        /** What it holds may no longer be its list: the next read replaces it whole. */
        var anew = false

        fun clear() {
            held = emptyList()
            hasMore = false
            loaded = false
            anew = false
        }
    }

    /** Everything on the team. */
    private val everything = Lane(false)
    /** The person's highlights, as the computer filters them; read only where it keeps them. */
    private val highlights = Lane(true)
    /** Every open entry, as the computer last said. */
    private var serverUnread = 0
    /** The open highlights, as the computer last said. */
    private var serverHighlights = 0
    /** The event cursor [serverHighlights] is as of; an older one is ignored. */
    private var unreadCursor: String? = null
    private var capable: Boolean? = null
    /** `capabilities.feedHighlights`: as last kept until health says, on this run. */
    private var keepsHighlights = false
    /** The person's own pick of All or Highlights; null for the default. */
    private var chosen: FeedFilter? = null
    private var counted: Boolean? = null
    private var pending: List<Intent> = emptyList()
    private var live = false
    private var started = false
    /** The person is on Activity. */
    private var visiting = false
    private val fresh = HashSet<String>()
    private var connecting: Job? = null
    private var reading: Job? = null
    private var again = false
    private var lastKept: JsonObject? = null

    /** What was kept, and this phone's seeing still on its way. Once. */
    fun start() {
        if (started) return
        started = true
        outbox.handle(setOf(FEED_SEEN, FEED_READ_ALL), ::deliver)
        scope.launch {
            val kept = kept()
            lock.withLock {
                var restored = stateFlow.value
                if (kept != null) {
                    lastKept = kept
                    everything.held = FeedItem.list(kept["items"])
                    everything.hasMore = (kept["hasMore"] as? JsonPrimitive)?.booleanOrNull ?: false
                    highlights.held = FeedItem.list(kept["highlightItems"])
                    highlights.hasMore = (kept["highlightsHasMore"] as? JsonPrimitive)?.booleanOrNull ?: false
                    serverUnread = (kept["unread"].num?.toInt() ?: 0).coerceAtLeast(0)
                    serverHighlights = (kept["highlightsUnread"].num?.toInt() ?: 0).coerceAtLeast(0)
                    keepsHighlights = (kept["keepsHighlights"] as? JsonPrimitive)?.booleanOrNull ?: false
                    unreadCursor = kept["unreadCursor"].str
                    chosen = FeedFilter.of(kept["filter"].str)
                    restored = restored.copy(available = (kept["available"] as? JsonPrimitive)?.booleanOrNull, loaded = true)
                }
                commit(restored)
            }
            outbox.pending.collect { list ->
                val next = list.filter { it.kind in KINDS }
                lock.withLock {
                    if (next != pending) {
                        pending = next
                        commit()
                    }
                }
            }
        }
    }

    /**
     * A full bootstrap counts all entries. A sidebar bootstrap gives only the
     * highlight badge. The first Feed page confirms both counts.
     */
    fun bootstrap(unread: Int?, cursor: String?, capabilities: FeedCapabilities? = null, highlights: Int? = null): Job =
        scope.launch {
            lock.withLock {
                if (capabilities != null) adopt(capabilities)
                counted = unread != null || highlights != null
                if (unread != null || highlights != null) setUnread(FeedUnread(unread ?: serverUnread, highlights), cursor)
                settle()
                commit()
                readInitialLocked()
            }
        }

    /**
     * The stream's hello. Cursors compare only within one unbroken stream: a fresh one or a gap
     * ([continues] false) forgets the cursor the count was as of, so the snapshot read next is
     * taken even when its cursor sorts lower (after the cluster's cutover, below every earlier one).
     */
    fun hello(continues: Boolean = true, readOnHello: Boolean = true): Job = scope.launch {
        lock.withLock {
            if (!continues) unreadCursor = null
            if (readOnHello) {
                live = true
                readInitialLocked()
            }
        }
    }

    /** First launch needs a page once both conditions hold, whichever arrived last. */
    private fun readInitialLocked() {
        // Publish the read job before another hello/bootstrap can make the same decision.
        if (live && stateFlow.value.available == true && !stateFlow.value.loaded && reading?.isActive != true) refresh()
    }

    /** The event stream opened: health says whether there is a feed and whether it keeps Highlights, and the newest page is read. */
    fun connected(): Job {
        connecting?.cancel()
        return scope.launch {
            val capabilities = try {
                routes.capabilities()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                null
            }
            lock.withLock {
                if (capabilities != null) adopt(capabilities)
                settle()
                commit()
                // Publish the page read with live, before a concurrent bootstrap can start another.
                live = true
                refresh()
            }?.join()
        }.also { connecting = it }
    }

    /** The stream went away: reads under way stop. */
    fun disconnected() {
        live = false
        connecting?.cancel()
        reading?.cancel()
        again = false
        stateFlow.value = stateFlow.value.copy(refreshing = false, loadingMore = false)
    }

    /** What health says of the Feed; one without Highlights shows All alone. Under [lock]. */
    private fun adopt(capabilities: FeedCapabilities) {
        capable = capabilities.feed
        keepsHighlights = capabilities.highlights
        if (!capabilities.highlights) {
            highlights.clear()
            serverHighlights = 0
        }
    }

    /**
     * A feed health vouches for and no bootstrap denies (a connection resumed
     * from its cursor reads none); either saying no takes it away, with what
     * was kept of it.
     */
    private fun settle() {
        val next = when {
            capable == false || counted == false -> false
            capable == true -> true
            else -> stateFlow.value.available
        }
        if (next == stateFlow.value.available) return
        stateFlow.value = stateFlow.value.copy(available = next)
        if (next == false) {
            everything.clear()
            highlights.clear()
            serverUnread = 0
            serverHighlights = 0
            unreadCursor = null
            stateFlow.value = stateFlow.value.copy(failed = false)
        }
    }

    /** What Activity shows: the person's pick where the computer keeps Highlights, Highlights without one; All elsewhere. */
    private fun shownFilter(): FeedFilter = if (keepsHighlights) chosen ?: FeedFilter.Highlights else FeedFilter.All

    private fun lane(filter: FeedFilter = shownFilter()): Lane = if (filter == FeedFilter.Highlights) highlights else everything

    /** Shows Highlights or All, and keeps the choice; the list picked reads its newest page. */
    fun show(filter: FeedFilter) {
        scope.launch {
            lock.withLock {
                if (!keepsHighlights || shownFilter() == filter) return@launch
                chosen = filter
                commit()
            }
            if (live) refresh()
        }
    }

    /**
     * The person came to Activity: everything reads at once, and what was
     * open as it showed stays marked new until they [leave]. While they
     * stay, entries that arrive open are read too.
     */
    fun enter() {
        scope.launch {
            lock.withLock {
                visiting = true
                fresh.clear()
                (everything.held.asSequence() + highlights.held).filter { it.open }.forEach { fresh += it.id }
                commit()
            }
            readAllHere()
            refresh()
        }
    }

    /** The person left Activity: nothing is marked new any more, and nothing more is read for them. */
    fun leave() {
        scope.launch {
            lock.withLock {
                visiting = false
                fresh.clear()
                commit()
            }
        }
    }

    /** While on Activity, [items] that arrived open are new to the person; true when any is, which a read-all then closes. Under [lock]. */
    private fun arrived(items: List<FeedItem>): Boolean {
        if (!visiting) return false
        var any = false
        for (item in items) if (item.open) {
            fresh += item.id
            any = true
        }
        return any
    }

    private suspend fun readAllHere() {
        if (stateFlow.value.available != true) return
        outbox.enqueue(FEED_READ_ALL, "all")
    }

    /**
     * Reads the newest page of what Activity shows and lays it over what is
     * held: entries newer than its last one are exactly the page, older
     * ones already read stay, so a person scrolled down keeps their place.
     * One under way is followed by one more.
     */
    fun refresh(): Job? {
        if (stateFlow.value.available != true) return null
        if (reading?.isActive == true) {
            again = true
            return reading
        }
        return scope.launch(start = CoroutineStart.LAZY) {
            do {
                again = false
                stateFlow.value = stateFlow.value.copy(refreshing = true)
                readFirst(lane())
                stateFlow.value = stateFlow.value.copy(refreshing = false)
            } while (again)
        }.also { reading = it; it.start() }
    }

    /** [lane]'s newest page, laid over what it holds. */
    private suspend fun readFirst(lane: Lane) {
        val page = try {
            routes.page(null, PAGE, lane.highlights)
        } catch (e: CancellationException) {
            stateFlow.value = stateFlow.value.copy(refreshing = false)
            throw e
        } catch (e: AgentApiException) {
            lock.withLock {
                if (e.status == 404 && !lane.highlights) {
                    // No feed for this person after all (a guest, an older daemon).
                    capable = false
                    settle()
                } else {
                    stateFlow.value = stateFlow.value.copy(failed = true)
                }
                commit()
            }
            return
        } catch (_: Exception) {
            stateFlow.value = stateFlow.value.copy(failed = true)
            return
        }
        val read = lock.withLock {
            val held = if (lane.anew) emptyList() else lane.held
            val floor = page.items.lastOrNull()?.cursor
            val ids = page.items.mapTo(HashSet()) { it.id }
            val older = if (floor == null || !page.hasMore) emptyList() else held.filter { it.cursor < floor && it.id !in ids }
            val olderIds = older.mapTo(HashSet()) { it.id }
            lane.held = upsert(held.filter { it.id in ids || it.id in olderIds }, page.items, hasMore = false)
            if (older.isEmpty()) lane.hasMore = page.hasMore
            lane.loaded = true
            lane.anew = false
            stateFlow.value = stateFlow.value.copy(failed = false, loaded = true)
            setUnread(page.counts, page.cursor)
            val read = arrived(page.items)
            commit()
            read
        }
        if (read) readAllHere()
    }

    /** Reads the page older than the last entry shown. */
    fun loadMore() {
        val now = stateFlow.value
        val lane = lane()
        val last = lane.held.lastOrNull() ?: return
        if (!live || now.available != true || !lane.hasMore || now.loadingMore) return
        stateFlow.value = now.copy(loadingMore = true)
        scope.launch {
            try {
                val page = routes.page(last.cursor, PAGE, lane.highlights)
                val read = lock.withLock {
                    val ids = lane.held.mapTo(HashSet()) { it.id }
                    lane.held = upsert((lane.held + page.items.filter { it.id !in ids }).sortedWith(FeedItem.newestFirst), page.items, hasMore = false)
                    lane.hasMore = page.hasMore
                    stateFlow.value = stateFlow.value.copy(failed = false)
                    val read = arrived(page.items)
                    commit()
                    read
                }
                if (read) readAllHere()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                stateFlow.value = stateFlow.value.copy(failed = true)
            } finally {
                stateFlow.value = stateFlow.value.copy(loadingMore = false)
            }
        }
    }

    /** One `feed.*` event, in stream order. */
    suspend fun receive(event: AgentEvent) {
        var read = false
        var reread = false
        lock.withLock {
            when (event.type) {
                "feed.item.created", "feed.item.updated" -> {
                    if (stateFlow.value.available == false) return
                    val item = FeedItem.parse(event.data["item"]) ?: return
                    take(listOf(item), live = true)
                    read = arrived(listOf(item))
                }
                "feed.item.removed" -> {
                    val id = event.data["itemId"].str ?: return
                    everything.held = everything.held.filter { it.id != id }
                    highlights.held = highlights.held.filter { it.id != id }
                }
                "feed.unread.updated" -> setUnread(FeedUnread.of(event.data) ?: return, event.cursor)
                "feed.highlights.updated" -> {
                    if (!keepsHighlights) return
                    event.data["highlightsUnread"].num?.toInt()?.let { setUnread(FeedUnread(serverUnread, it), event.cursor) }
                    // Tasks followed changed: what is held may no longer be the person's highlights.
                    highlights.anew = true
                    reread = live && shownFilter() == FeedFilter.Highlights
                }
                else -> return
            }
            commit()
        }
        if (read) readAllHere()
        if (reread) refresh()
    }

    /** The person opened [item] from the feed: its subject is seen through the change it showed, so a newer one keeps it open. */
    suspend fun open(item: FeedItem) {
        val now = stateFlow.value
        if (now.available != true || !item.open || item.version.isEmpty() || covered(item)) return
        enqueueSeen(item.subject, item.cursor)
    }

    /**
     * The person opened [subject] elsewhere (an artifact, a vault): its
     * open entry closes, whatever it holds. Nothing is sent to a computer
     * without a feed, nor while nothing is open or its entry is already seen.
     */
    suspend fun seen(subject: FeedSubject) {
        val now = stateFlow.value
        if (now.available != true || serverUnread <= 0) return
        val entry = (everything.held.asSequence() + highlights.held).firstOrNull { it.subject.key == subject.key }
        if (entry != null && (!entry.open || covered(entry))) return
        enqueueSeen(subject, null)
    }

    private suspend fun enqueueSeen(subject: FeedSubject, through: String?) {
        outbox.enqueue(FEED_SEEN, subject.key, buildJsonObject {
            put("type", subject.type)
            put("id", subject.id)
            through?.let { put("through", it) }
        })
    }

    /**
     * Sends one of the Feed's intents: the computer's answer closes the held
     * copies at once. Gone (an older daemon's 404) counts as done; any other
     * 4xx but 408 and 429 is a refusal.
     */
    suspend fun deliver(intent: Intent) {
        fun value(key: String) = (intent.value[key] as? JsonPrimitive)?.contentOrNull
        try {
            when (intent.kind) {
                FEED_SEEN -> {
                    val type = value("type") ?: return
                    val id = value("id") ?: return
                    val (items, unread) = routes.seen(FeedSubject(type, id), value("through"), intent.id)
                    lock.withLock {
                        take(items, live = false)
                        setUnread(unread, null)
                        commit()
                    }
                }
                FEED_READ_ALL -> {
                    val unread = routes.readAll()
                    lock.withLock {
                        // Every entry held is now closed, whether or not its own event has come.
                        val at = now()
                        fun close(list: List<FeedItem>) = list.map { if (it.open) it.copy(seenAt = at) else it }
                        everything.held = close(everything.held)
                        highlights.held = close(highlights.held)
                        setUnread(unread, null)
                        commit()
                    }
                }
            }
        } catch (e: AgentApiException) {
            if (e.status == 404) return
            if (e.status in 400..499 && e.status != 408 && e.status != 429) throw IntentRefusal(e.message.orEmpty())
            throw e
        }
    }

    /** What the computer counts open, newest by event cursor; a count without highlights leaves theirs as it was. */
    private fun setUnread(value: FeedUnread, cursor: String?) {
        val counted = value.highlights
        if (counted == null) {
            serverUnread = value.all.coerceAtLeast(0)
            return
        }
        if (cursor != null) {
            val heldCursor = unreadCursor
            if (heldCursor != null && cursor < heldCursor) return
            unreadCursor = cursor
        }
        serverUnread = value.all.coerceAtLeast(0)
        serverHighlights = counted.coerceAtLeast(0)
    }

    /**
     * Entries the computer sent, as a greater version of what is held;
     * Highlights takes those its `highlight` names and lets go of those it
     * no longer does. A [live] event leaves an entry older than a list's
     * end for paging to bring. Under [lock].
     */
    private fun take(items: List<FeedItem>, live: Boolean) {
        everything.held = upsert(everything.held, items, live && everything.hasMore)
        if (!keepsHighlights) return
        val (theirs, not) = items.partition { it.highlight }
        val gone = not.mapTo(HashSet()) { it.id }
        if (gone.isNotEmpty() && highlights.held.any { it.id in gone }) highlights.held = highlights.held.filter { it.id !in gone }
        highlights.held = upsert(highlights.held, theirs, live && highlights.hasMore)
    }

    /** Whether this phone's seeing, still on its way, covers [item]. */
    private fun covered(item: FeedItem): Boolean {
        if (!item.open) return false
        return pending.any { intent ->
            val through = (intent.value["through"] as? JsonPrimitive)?.contentOrNull
            val applies = when (intent.kind) {
                FEED_READ_ALL -> true
                FEED_SEEN -> intent.target == item.subject.key
                else -> false
            }
            applies && (through == null || item.cursor <= through)
        }
    }

    /** Lays this phone's seeing over what is held, publishes [next] with what it shows, and keeps it. Under [lock]. */
    private suspend fun commit(next: State = stateFlow.value) {
        val available = next.available == true
        val filter = shownFilter()
        val lane = lane(filter)
        // The badge less this phone's seeing still on its way: a Mark read covers every highlight.
        val coveredHighlights = if (available && keepsHighlights) {
            if (pending.any { it.kind == FEED_READ_ALL }) serverHighlights
            else (everything.held.asSequence() + highlights.held).filter { it.highlight && covered(it) }.distinctBy { it.id }.count()
        } else 0
        stateFlow.value = next.copy(
            highlights = keepsHighlights,
            filter = filter,
            items = if (available) lane.held else emptyList(),
            fresh = if (visiting) fresh.toSet() else emptySet(),
            unread = if (available && keepsHighlights) (serverHighlights - coveredHighlights).coerceAtLeast(0) else 0,
            hasMore = available && lane.hasMore,
        )
        val value = buildJsonObject {
            put("items", JsonArray(everything.held.take(KEPT).map { it.json() }))
            put("hasMore", everything.hasMore || everything.held.size > KEPT)
            if (keepsHighlights) {
                put("highlightItems", JsonArray(highlights.held.take(KEPT).map { it.json() }))
                put("highlightsHasMore", highlights.hasMore || highlights.held.size > KEPT)
            }
            put("unread", serverUnread)
            put("highlightsUnread", serverHighlights)
            put("keepsHighlights", keepsHighlights)
            stateFlow.value.available?.let { put("available", it) }
            unreadCursor?.let { put("unreadCursor", it) }
            chosen?.let { put("filter", it.wire) }
        }
        // A change that changed nothing kept writes nothing.
        if (value == lastKept) return
        lastKept = value
        keep(value)
    }

    companion object {
        const val FEED_SEEN = "feed.seen"
        const val FEED_READ_ALL = "feed.readAll"
        val KINDS = setOf(FEED_SEEN, FEED_READ_ALL)

        /** The checkpoint it is kept under, beside the connection's catalog. */
        const val RESOURCE = "feed"
        const val PAGE = 50
        /** The most entries kept on disk, per list. */
        const val KEPT = 200

        /**
         * [incoming] taken into [current]: the greater `version` of each entry
         * wins, and with [hasMore] an entry older than the last one held is
         * left for paging to bring, so the list never has a gap. Unchanged
         * entries stay as they are.
         */
        fun upsert(current: List<FeedItem>, incoming: List<FeedItem>, hasMore: Boolean): List<FeedItem> {
            if (incoming.isEmpty()) return current
            val byId = LinkedHashMap<String, FeedItem>()
            current.forEach { byId.putIfAbsent(it.id, it) }
            val tail = current.lastOrNull()?.cursor
            var changed = false
            for (item in incoming) {
                val held = byId[item.id]
                if (held != null && held.version >= item.version) continue
                if (held == null && hasMore && tail != null && item.cursor < tail) continue
                byId[item.id] = item
                changed = true
            }
            return if (changed) byId.values.sortedWith(FeedItem.newestFirst) else current
        }
    }
}
