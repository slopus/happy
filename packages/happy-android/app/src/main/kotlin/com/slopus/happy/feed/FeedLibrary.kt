package com.slopus.happy.feed

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentClient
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
 * One paired computer's Feed for its person (API.md "Feed", iOS
 * `FeedLibrary`), kept on the phone: read from disk first, then the newest
 * page from the computer, then kept current by the `feed.*` events. Entries
 * merge by `id`, the greater `version` winning, newest `cursor` first, so a
 * replayed or late event never moves anything back.
 *
 * Seeing is an intent ([FEED_SEEN] per subject, [FEED_READ_ALL]) in the
 * connection's [outbox]: an entry reads as seen at once, kept through a
 * kill and sent once the computer is reachable; its answer then closes the
 * held copy. The unread count is the computer's, newest by event cursor,
 * less the open entries seen here and not yet sent.
 *
 * Only a computer whose health says `capabilities.feed` and whose
 * bootstrap carries `feedUnread` has one; older daemons show none.
 *
 * It holds references only (iOS 434228fa1): what an entry is about, who
 * did it and what the change was. Its rows are joined with what the
 * connection syncs ([FeedRows]).
 *
 * It shows all entries or only Highlights ([FeedFilter]), as the person
 * last chose on this connection. A daemon whose health says
 * `feedSubjectFilter` pages Highlights as a list of its own; until that
 * list is read, and on older daemons always, Highlights is everything held,
 * filtered here, and the screen pages on while its end shows.
 *
 * A daemon whose health says `feedViews` keeps other people's tasks out of
 * the person's own feed, in Team ([FeedView]): Main is read with
 * `view=main` and is what [State.unread] (the badge) counts; Team is read
 * on its own when shown, with its own count and Mark All Read, and is never
 * narrowed to Highlights, since it holds only tasks. Live entries go to the
 * feed their `view` names. Older daemons keep one feed and offer no Team.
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
        /** What [filter] shows, newest cursor first. */
        val items: List<FeedItem> = emptyList(),
        /** Entries seen here that the computer still calls open. */
        val seenHere: Set<String> = emptySet(),
        /**
         * How many of the person's own entries are open, as this phone shows
         * it (every entry where the computer keeps one feed), whatever
         * [filter] or [view] shows.
         */
        val unread: Int = 0,
        /** Open entries in Team, as this phone shows it; null where the computer keeps one feed, which offers no Team. */
        val teamUnread: Int? = null,
        /** Older entries of what [filter] shows wait on the computer. */
        val hasMore: Boolean = false,
        /** Something was read, from disk or the computer. */
        val loaded: Boolean = false,
        val refreshing: Boolean = false,
        val loadingMore: Boolean = false,
        /** The last read failed. */
        val failed: Boolean = false,
        val filter: FeedFilter = FeedFilter.All,
        /** Which feed [items] are: the person's own, or Team (only where the computer keeps it). */
        val view: FeedView = FeedView.Main,
    ) {
        fun isUnread(item: FeedItem): Boolean = item.open && item.id !in seenHere
    }

    private val lock = Mutex()
    private val stateFlow = MutableStateFlow(State())
    val state: StateFlow<State> = stateFlow.asStateFlow()

    /** One list as the computer pages it, before this phone's seeing is laid over it; [view] is asked for where the computer keeps views. */
    private class Lane(val subjects: Set<String>?, val view: FeedView = FeedView.Main) {
        var held: List<FeedItem> = emptyList()
        var hasMore = false
        /** Its newest page was read from the computer. */
        var loaded = false

        fun clear() {
            held = emptyList()
            hasMore = false
            loaded = false
        }
    }

    /** Every entry: what is kept, and what Highlights filters here when the daemon doesn't. */
    private val everything = Lane(null)
    /** Highlights as the daemon filters them; read only where it does. */
    private val highlights = Lane(FeedFilter.Highlights.subjects)
    /** Other people's tasks, where the daemon keeps them apart; read while Team shows. */
    private val team = Lane(null, FeedView.Team)
    private var serverUnread = 0
    /** Each view's part of [serverUnread], where the daemon keeps views. */
    private var serverByView: FeedByView? = null
    /** The event cursor [serverUnread] is as of; an older one is ignored. */
    private var unreadCursor: String? = null
    private var capable: Boolean? = null
    /** `capabilities.feedSubjectFilter`: null until health has said, on this run. */
    private var filtering: Boolean? = null
    /** `capabilities.feedViews`: as last kept until health says, on this run. */
    private var views: Boolean? = null
    private var counted: Boolean? = null
    private var pending: List<Intent> = emptyList()
    private var live = false
    private var started = false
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
                    serverUnread = (kept["unread"].num?.toInt() ?: 0).coerceAtLeast(0)
                    serverByView = FeedByView.of(kept["unreadByView"])
                    views = (kept["views"] as? JsonPrimitive)?.booleanOrNull
                    unreadCursor = kept["unreadCursor"].str
                    restored = restored.copy(
                        available = (kept["available"] as? JsonPrimitive)?.booleanOrNull,
                        loaded = true,
                        filter = FeedFilter.of(kept["filter"].str),
                    )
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
     * The bootstrap was read: its `feedUnread` (null from a daemon without a
     * feed), as of its event [cursor]. It counts both views together, so
     * where the daemon keeps them the feed's own read counts instead.
     */
    fun bootstrap(unread: Int?, cursor: String?, capabilities: FeedCapabilities? = null): Job =
        scope.launch {
            lock.withLock {
                if (capabilities != null) adopt(capabilities)
                counted = unread != null
                if (unread != null && views != true) setUnread(FeedUnread(unread), cursor)
                settle()
                commit()
                readInitialLocked()
            }
        }

    /** The stream's hello allows screen reads; later connects' automatic refresh stays in [connected]. */
    /**
     * The stream's hello. Cursors compare only within one unbroken stream: a fresh one or a gap
     * ([continues] false) forgets the cursor the count was as of, so the snapshot read next is
     * taken even when its cursor sorts lower (after the cluster's cutover, below every earlier one).
     */
    fun hello(continues: Boolean = true): Job = scope.launch {
        lock.withLock {
            if (!continues) unreadCursor = null
            live = true
            readInitialLocked()
        }
    }

    /** First launch needs a page once both conditions hold, whichever arrived last. */
    private fun readInitialLocked() {
        // Publish the read job before another hello/bootstrap can make the same decision.
        if (live && stateFlow.value.available == true && !stateFlow.value.loaded && reading?.isActive != true) refresh()
    }

    /** The event stream opened: health says whether there is a feed and whether it filters, and the newest page is read. */
    fun connected(): Job {
        live = true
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
            }
            if (stateFlow.value.available == true) refresh()?.join()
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

    /** What health says of the Feed; a daemon that keeps one feed has no Team, nor counts by view. Under [lock]. */
    private fun adopt(capabilities: FeedCapabilities) {
        capable = capabilities.feed
        filtering = capabilities.subjectFilter
        if (!capabilities.subjectFilter) highlights.clear()
        views = capabilities.views
        if (!capabilities.views) {
            team.clear()
            serverByView = null
            if (stateFlow.value.view == FeedView.Team) stateFlow.value = stateFlow.value.copy(view = FeedView.Main)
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
            team.clear()
            serverUnread = 0
            serverByView = null
            unreadCursor = null
            stateFlow.value = stateFlow.value.copy(failed = false)
        }
    }

    /**
     * Shows all entries or only Highlights, and keeps the choice. Where the
     * daemon filters, Highlights' own newest page is read; meanwhile it is
     * everything held, filtered here.
     */
    fun show(filter: FeedFilter) {
        scope.launch {
            lock.withLock {
                if (stateFlow.value.filter == filter) return@launch
                commit(stateFlow.value.copy(filter = filter))
            }
            if (live && filter == FeedFilter.Highlights && filtering == true) refresh()
        }
    }

    /**
     * Shows the person's own feed or Team, where the daemon keeps them
     * apart (it offers no Team otherwise). Team's newest page is read each
     * time it shows.
     */
    fun show(view: FeedView) {
        scope.launch {
            lock.withLock {
                val now = stateFlow.value
                if (now.view == view || (view == FeedView.Team && views != true)) return@launch
                // Team reads at once: it says so rather than that it is empty.
                commit(now.copy(view = view, refreshing = now.refreshing || (live && now.available == true && view == FeedView.Team)))
            }
            if (live && view == FeedView.Team) refresh()
        }
    }

    /**
     * Reads the newest page and lays it over what is held: entries newer
     * than its last one are exactly the page, older ones already read stay,
     * so a person scrolled down keeps their place. Highlights shown from a
     * daemon that filters read their own page too, as Team does while it
     * shows. One under way is followed by one more.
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
                if (readFirst(everything)) {
                    val now = stateFlow.value
                    if (now.view == FeedView.Team && views == true) readFirst(team)
                    else if (now.filter == FeedFilter.Highlights && filtering == true) readFirst(highlights)
                }
                stateFlow.value = stateFlow.value.copy(refreshing = false)
            } while (again)
        }.also { reading = it; it.start() }
    }

    /** [lane]'s newest page, laid over what it holds; false when it couldn't be read. */
    private suspend fun readFirst(lane: Lane): Boolean {
        val page = try {
            routes.page(null, PAGE, lane.subjects, lane.view.takeIf { views == true })
        } catch (e: CancellationException) {
            stateFlow.value = stateFlow.value.copy(refreshing = false)
            throw e
        } catch (e: AgentApiException) {
            lock.withLock {
                if (e.status == 404 && lane === everything) {
                    // No feed for this person after all (a guest, an older daemon).
                    capable = false
                    settle()
                } else {
                    stateFlow.value = stateFlow.value.copy(failed = true)
                }
                commit()
            }
            return false
        } catch (_: Exception) {
            stateFlow.value = stateFlow.value.copy(failed = true)
            return false
        }
        lock.withLock {
            val held = lane.held
            val floor = page.items.lastOrNull()?.cursor
            val ids = page.items.mapTo(HashSet()) { it.id }
            val older = if (floor == null || !page.hasMore) emptyList() else held.filter { it.cursor < floor && it.id !in ids }
            val olderIds = older.mapTo(HashSet()) { it.id }
            lane.held = upsert(held.filter { it.id in ids || it.id in olderIds }, page.items, hasMore = false)
            if (older.isEmpty()) lane.hasMore = page.hasMore
            lane.loaded = true
            stateFlow.value = stateFlow.value.copy(failed = false, loaded = true)
            setUnread(page.counts, page.cursor)
            commit()
        }
        return true
    }

    /**
     * Reads the page older than the last entry shown: of Team, of
     * Highlights' own list where the daemon filters, else of everything
     * (which Highlights filters here).
     */
    fun loadMore() {
        val now = stateFlow.value
        val lane = when {
            now.view == FeedView.Team && views == true -> team
            now.filter == FeedFilter.Highlights && filtering == true && highlights.loaded -> highlights
            else -> everything
        }
        if (lane === everything && now.filter == FeedFilter.Highlights && filtering == true) return
        val last = lane.held.lastOrNull() ?: return
        if (!live || now.available != true || !lane.hasMore || now.loadingMore) return
        stateFlow.value = now.copy(loadingMore = true)
        scope.launch {
            try {
                val page = routes.page(last.cursor, PAGE, lane.subjects, lane.view.takeIf { views == true })
                lock.withLock {
                    val ids = lane.held.mapTo(HashSet()) { it.id }
                    lane.held = upsert((lane.held + page.items.filter { it.id !in ids }).sortedWith(FeedItem.newestFirst), page.items, hasMore = false)
                    lane.hasMore = page.hasMore
                    stateFlow.value = stateFlow.value.copy(failed = false)
                    commit()
                }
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
        lock.withLock {
            when (event.type) {
                "feed.item.created", "feed.item.updated" -> {
                    if (stateFlow.value.available == false) return
                    val item = FeedItem.parse(event.data["item"]) ?: return
                    take(listOf(item), live = true)
                }
                "feed.item.removed" -> {
                    val id = event.data["itemId"].str ?: return
                    everything.held = everything.held.filter { it.id != id }
                    highlights.held = highlights.held.filter { it.id != id }
                    team.held = team.held.filter { it.id != id }
                }
                "feed.unread.updated" -> setUnread(FeedUnread.of(event.data) ?: return, event.cursor)
                else -> return
            }
            commit()
        }
    }

    /** The person opened [item] from the feed: its subject is seen through the change it showed, so a newer one keeps it open. */
    suspend fun open(item: FeedItem) {
        val now = stateFlow.value
        if (now.available != true || !now.isUnread(item) || item.version.isEmpty()) return
        enqueueSeen(item.subject, item.cursor)
    }

    /**
     * The person opened [subject] elsewhere (an artifact, a Surface): its
     * open entry closes, whatever it holds. Nothing is sent to a computer
     * without a feed, nor while nothing is unread or its entry is already seen.
     */
    suspend fun seen(subject: FeedSubject) {
        val now = stateFlow.value
        if (now.available != true || now.unread + (now.teamUnread ?: 0) <= 0) return
        val entry = now.items.firstOrNull { it.subject == subject }
        if (entry != null && !now.isUnread(entry)) return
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
     * Every entry shown read, up to the newest one: entries that arrive
     * meanwhile stay open. In Highlights only those close: through the
     * daemon's filter where it has one, else each unread entry shown is
     * seen on its own, since an older daemon would close everything. Where
     * the daemon keeps views, only the view shown closes.
     */
    suspend fun readAll() {
        val now = stateFlow.value
        val newest = now.items.firstOrNull() ?: return
        val open = if (now.view == FeedView.Team) now.teamUnread ?: 0 else now.unread
        if (now.available != true || (open <= 0 && now.items.none(now::isUnread))) return
        val view = now.view.takeIf { views == true }
        val subjects = if (now.view == FeedView.Team) null else now.filter.subjects
        when {
            subjects == null -> outbox.enqueue(FEED_READ_ALL, view?.wire ?: "all", buildJsonObject {
                put("through", newest.cursor)
                view?.let { put("view", it.wire) }
            })
            filtering == true -> outbox.enqueue(FEED_READ_ALL, listOfNotNull(view?.wire, subjects.sorted().joinToString(",")).joinToString(":"), buildJsonObject {
                put("through", newest.cursor)
                put("subjects", JsonArray(subjects.sorted().map(::JsonPrimitive)))
                view?.let { put("view", it.wire) }
            })
            else -> now.items.filter(now::isUnread).forEach { enqueueSeen(it.subject, it.cursor) }
        }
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
                    val through = value("through")
                    val subjects = subjects(intent)
                    val view = value("view")?.let(FeedView::of)
                    val unread = routes.readAll(through, intent.id, subjects, view)
                    lock.withLock {
                        // Every entry open at or before `through` is now closed, whether or not its own event has come.
                        val at = now()
                        fun close(list: List<FeedItem>) = list.map {
                            if (it.open && (through == null || it.cursor <= through) && (subjects == null || it.subject.type in subjects) && inView(it, view)) it.copy(seenAt = at) else it
                        }
                        everything.held = close(everything.held)
                        highlights.held = close(highlights.held)
                        team.held = close(team.held)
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

    /** The places the feed gathers from, read whole each time. */
    suspend fun clusters(): List<FeedCluster> = routes.clusters()

    /** [cluster]'s newest entries, read whole each time. */
    suspend fun peek(cluster: String): List<FeedItem> = routes.peek(cluster, PEEK)

    /** Follows [cluster], or mutes it; what the computer says it is now. */
    suspend fun follow(cluster: String, following: Boolean): FeedCluster = routes.follow(cluster, following, AgentClient.newId())

    private fun setUnread(value: FeedUnread, cursor: String?) {
        if (cursor != null) {
            val heldCursor = unreadCursor
            if (heldCursor != null && cursor < heldCursor) return
            unreadCursor = cursor
        }
        serverUnread = value.all.coerceAtLeast(0)
        serverByView = value.byView
    }

    /**
     * Entries the computer sent, each into the feed its `view` names, as a
     * greater version of what is held; Highlights' own list takes only what
     * it is about. A [live] event leaves an entry older than a list's end
     * for paging to bring. Under [lock].
     */
    private fun take(items: List<FeedItem>, live: Boolean) {
        val (theirs, own) = items.partition { it.view == FeedView.Team }
        everything.held = upsert(everything.held, own, live && everything.hasMore)
        if (highlights.loaded) highlights.held = upsert(highlights.held, own.filter(FeedFilter.Highlights::admits), live && highlights.hasMore)
        team.held = upsert(team.held, theirs, live && team.hasMore)
    }

    /** Whether [item] is in [view]; any where none is named. */
    private fun inView(item: FeedItem, view: FeedView?): Boolean = view == null || (item.view == FeedView.Team) == (view == FeedView.Team)

    /** The subject types a Mark All Read closes; null for all of them. */
    private fun subjects(intent: Intent): Set<String>? =
        (intent.value["subjects"] as? JsonArray)?.mapNotNullTo(HashSet()) { (it as? JsonPrimitive)?.contentOrNull }

    /** Whether this phone's seeing, still on its way, covers [item]. */
    private fun covered(item: FeedItem): Boolean {
        if (!item.open) return false
        return pending.any { intent ->
            val through = (intent.value["through"] as? JsonPrimitive)?.contentOrNull
            val applies = when (intent.kind) {
                FEED_READ_ALL -> (subjects(intent)?.contains(item.subject.type) ?: true) &&
                    inView(item, (intent.value["view"] as? JsonPrimitive)?.contentOrNull?.let(FeedView::of))
                FEED_SEEN -> intent.target == item.subject.key
                else -> false
            }
            applies && (through == null || item.cursor <= through)
        }
    }

    /** What [view] and [filter] show, and whether older entries of it wait on the computer. Team is never narrowed. */
    private fun shown(view: FeedView, filter: FeedFilter): Pair<List<FeedItem>, Boolean> = when {
        view == FeedView.Team && views == true -> team.held to team.hasMore
        filter == FeedFilter.All -> everything.held to everything.hasMore
        filtering == true && highlights.loaded -> highlights.held to highlights.hasMore
        else -> everything.held.filter(filter::admits) to everything.hasMore
    }

    /** Lays this phone's seeing over what is held, publishes [next] with its matching rows, and keeps it. Under [lock]. */
    private suspend fun commit(next: State = stateFlow.value) {
        val available = next.available == true
        val filter = next.filter
        val (items, hasMore) = if (available) shown(next.view, filter) else emptyList<FeedItem>() to false
        val covered = if (available) (everything.held.asSequence() + highlights.held + team.held).filter(::covered).distinctBy { it.id }.toList() else emptyList()
        val seen = covered.mapTo(HashSet()) { it.id }
        val seenTeam = covered.count { it.view == FeedView.Team }
        // Where the daemon keeps views, the badge is the person's own feed; Team counts apart.
        val byView = serverByView.takeIf { views == true }
        stateFlow.value = next.copy(
            items = items,
            seenHere = seen,
            unread = when {
                !available -> 0
                byView != null -> (byView.main - (seen.size - seenTeam)).coerceAtLeast(0)
                else -> (serverUnread - seen.size).coerceAtLeast(0)
            },
            teamUnread = if (available && views == true) ((byView?.team ?: 0) - seenTeam).coerceAtLeast(0) else null,
            hasMore = hasMore,
        )
        val held = everything.held
        val value = buildJsonObject {
            put("items", JsonArray(held.take(KEPT).map { it.json() }))
            put("unread", serverUnread)
            serverByView?.let { put("unreadByView", buildJsonObject { put("main", it.main); put("team", it.team) }) }
            views?.let { put("views", it) }
            put("hasMore", everything.hasMore || held.size > KEPT)
            stateFlow.value.available?.let { put("available", it) }
            unreadCursor?.let { put("unreadCursor", it) }
            if (filter != FeedFilter.All) put("filter", filter.wire)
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
        const val PEEK = 200
        /** The most entries kept on disk. */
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
