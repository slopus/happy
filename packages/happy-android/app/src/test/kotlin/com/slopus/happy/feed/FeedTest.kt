package com.slopus.happy.feed

import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentCatalog
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.IntentOutbox
import com.slopus.happy.agent.IntentRefusal
import com.slopus.happy.agent.MemoryIntentStorage
import com.slopus.happy.agent.Wire
import com.slopus.happy.agent.WireDesktopBootstrap
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList

/** iOS's FeedLibraryTests and FeedPresentationTests: the feed kept, merged, seen through the outbox, and joined into rows. */
class FeedTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    @After fun tearDown() = scope.cancel()

    private fun item(id: String, cursor: String, version: String = "1", subject: FeedSubject = FeedSubject("artifact", id), seenAt: Long? = null, updates: Int = 1, actors: List<FeedActor> = emptyList(), actorCount: Int = actors.size) =
        FeedItem(id, version, cursor, subject, updates = updates, actors = actors, actorCount = actorCount, firstAt = 1, lastAt = 2, seenAt = seenAt)

    private class Routes : FeedRoutes {
        @Volatile var capable = true
        @Volatile var filters = false
        @Volatile var views = false
        @Volatile var page = FeedPage(emptyList(), 0, hasMore = false)
        /** Team's page, where [views]. */
        @Volatile var teamPage = FeedPage(emptyList(), 0, hasMore = false)
        val askedViews = CopyOnWriteArrayList<FeedView?>()
        val readAllViews = CopyOnWriteArrayList<FeedView?>()
        @Volatile var counts: (Int) -> FeedUnread = { FeedUnread(it) }
        /** Pages by subjects and `before`, where a test gives them; else [page]. */
        val pages = java.util.concurrent.ConcurrentHashMap<Pair<Set<String>?, String?>, FeedPage>()
        val asked = CopyOnWriteArrayList<Pair<Set<String>?, String?>>()
        val seen = CopyOnWriteArrayList<Pair<FeedSubject, String?>>()
        val readAll = CopyOnWriteArrayList<String?>()
        val readAllSubjects = CopyOnWriteArrayList<Set<String>?>()
        @Volatile var seenAnswer: (FeedSubject) -> Pair<List<FeedItem>, Int> = { emptyList<FeedItem>() to 0 }
        @Volatile var refuse: Int? = null

        override suspend fun capabilities() = FeedCapabilities(capable, filters, views)
        override suspend fun page(before: String?, limit: Int, subjects: Set<String>?, view: FeedView?): FeedPage {
            asked += subjects to before
            askedViews += view
            if (view == FeedView.Team) return teamPage
            return pages[subjects to before] ?: page
        }
        override suspend fun seen(subject: FeedSubject, through: String?, mutationId: String): Pair<List<FeedItem>, FeedUnread> {
            refuse?.let { throw AgentApiException(it, "invalid_request", "No such subject") }
            seen += subject to through
            return seenAnswer(subject).let { (items, unread) -> items to counts(unread) }
        }
        override suspend fun readAll(through: String?, mutationId: String, subjects: Set<String>?, view: FeedView?): FeedUnread {
            readAll += through
            readAllSubjects += subjects
            readAllViews += view
            return counts(0)
        }
        override suspend fun clusters() = emptyList<FeedCluster>()
        override suspend fun follow(cluster: String, follow: Boolean, mutationId: String) = FeedCluster(cluster, FeedCluster.kindOf(cluster), if (follow) "subscribed" else "muted")
        override suspend fun peek(cluster: String, limit: Int) = emptyList<FeedItem>()
    }

    private suspend fun eventually(check: () -> Boolean) {
        withTimeout(5_000) { while (!check()) delay(10) }
    }

    private fun library(routes: Routes, outbox: IntentOutbox, kept: JsonObject? = null, written: MutableList<JsonObject> = CopyOnWriteArrayList()) =
        FeedLibrary(scope, routes, outbox, kept = { kept }, keep = { written += it }, now = { 77 })

    @Test
    fun aNewStreamTakesTheSnapshotsCountWhateverItsCursorSortsAgainst(): Unit = runBlocking {
        val feed = library(Routes(), IntentOutbox(scope, MemoryIntentStorage()))
        feed.start()
        feed.bootstrap(3, "0199aaaa-0000-7000-8000-000000000000", FeedCapabilities(true)).join()
        eventually { feed.state.value.unread == 3 }
        // Within one stream an older count is ignored.
        feed.bootstrap(1, "0199a000-0000-7000-8000-000000000000", FeedCapabilities(true)).join()
        assertEquals(3, feed.state.value.unread)
        // After the cluster's cutover a quiet tenant's head sorts below every earlier cursor: a gap's
        // new stream takes it, or the count would never move again.
        feed.hello(continues = false).join()
        feed.bootstrap(5, "00000000-0000-7000-8000-000000000000", FeedCapabilities(true)).join()
        eventually { feed.state.value.unread == 5 }
    }

    @Test
    fun firstPageWaitsForHelloAndAvailabilityInEitherOrder(): Unit = runBlocking {
        val beforeHello = Routes()
        val first = library(beforeHello, IntentOutbox(scope, MemoryIntentStorage()))
        first.start()
        first.bootstrap(0, "e1", FeedCapabilities(true))
        eventually { first.state.value.available == true }
        assertTrue(beforeHello.asked.isEmpty())
        first.hello()
        eventually { first.state.value.loaded }
        assertEquals(1, beforeHello.asked.size)
        first.hello()
        first.bootstrap(0, "e2", FeedCapabilities(true))
        assertEquals("a later hello does no automatic refresh", 1, beforeHello.asked.size)

        val afterHello = Routes()
        val second = library(afterHello, IntentOutbox(scope, MemoryIntentStorage()))
        second.start()
        second.hello()
        assertTrue(afterHello.asked.isEmpty())
        second.bootstrap(0, "e1", FeedCapabilities(true))
        eventually { second.state.value.loaded }
        assertEquals(1, afterHello.asked.size)
    }

    @Test
    fun concurrentHelloAndBootstrapAskForExactlyOneFirstPage(): Unit = runBlocking {
        repeat(300) { iteration ->
            val runScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
            try {
                val routes = Routes()
                val feed = FeedLibrary(runScope, routes, IntentOutbox(runScope, MemoryIntentStorage()), kept = { null }, keep = {})
                feed.start()
                val start = CompletableDeferred<Unit>()
                val hello = runScope.launch { start.await(); feed.hello().join() }
                val bootstrap = runScope.launch { start.await(); feed.bootstrap(0, "e1", FeedCapabilities(true)).join() }
                start.complete(Unit)
                hello.join()
                bootstrap.join()
                eventually { feed.state.value.loaded }
                assertEquals("iteration $iteration", 1, routes.asked.size)
            } finally { runScope.cancel() }
        }
    }

    @Test
    fun entriesMergeByIdTheGreaterVersionWinningNewestCursorFirst() {
        val held = listOf(item("b", "c2", version = "2"), item("a", "c1"))
        val merged = FeedLibrary.upsert(held, listOf(item("b", "c2", version = "1"), item("a", "c3", version = "2"), item("n", "c4")), hasMore = false)
        assertEquals(listOf("n" to "1", "a" to "2", "b" to "2"), merged.map { it.id to it.version })
        // With more to page in, an entry older than the last one held waits for its page, so the list has no gap.
        assertEquals(listOf("b", "a"), FeedLibrary.upsert(held, listOf(item("old", "c0")), hasMore = true).map { it.id })
        assertTrue("nothing new is the same list", FeedLibrary.upsert(held, listOf(item("a", "c1")), hasMore = false) === held)
    }

    @Test
    fun aComputerHasAFeedWhereHealthSaysSoAndNoBootstrapDenies(): Unit = runBlocking {
        val routes = Routes().apply { page = FeedPage(listOf(item("a", "c2"), item("b", "c1", seenAt = 5)), unread = 1, hasMore = false, cursor = "e9") }
        val outbox = IntentOutbox(scope, MemoryIntentStorage())
        val feed = library(routes, outbox)
        feed.start()
        feed.bootstrap(1, "e1")
        feed.connected()
        eventually { feed.state.value.items.size == 2 }
        assertEquals(true, feed.state.value.available)
        assertEquals(1, feed.state.value.unread)
        assertEquals(listOf(true, false), feed.state.value.items.map(feed.state.value::isUnread))

        // An older daemon's bootstrap carries no `feedUnread`: no feed, and nothing of it kept.
        val old = library(Routes().apply { capable = false }, IntentOutbox(scope, MemoryIntentStorage()))
        old.start()
        old.bootstrap(null, "e1")
        old.connected()
        eventually { old.state.value.available == false }
        assertEquals(emptyList<FeedItem>(), old.state.value.items)
    }

    @Test
    fun anEntryOpenedReadsSeenAtOnceGoesThroughTheOutboxAndItsAnswerClosesIt(): Unit = runBlocking {
        val open = item("a", "c2")
        val routes = Routes().apply {
            page = FeedPage(listOf(open, item("b", "c1")), unread = 2, hasMore = false)
            seenAnswer = { listOf(open.copy(version = "2", seenAt = 9)) to 1 }
        }
        val outbox = IntentOutbox(scope, MemoryIntentStorage())
        val feed = library(routes, outbox)
        feed.start()
        feed.bootstrap(2, "e1")
        feed.connected()
        eventually { feed.state.value.items.size == 2 }

        feed.open(open)
        eventually { feed.state.value.unread == 1 }
        assertEquals("seen here before the computer hears", setOf("a"), feed.state.value.seenHere)
        assertEquals(emptyList<Pair<FeedSubject, String?>>(), routes.seen.toList())

        outbox.setOnline(true)
        eventually { routes.seen.isNotEmpty() && outbox.pending.value.isEmpty() }
        assertEquals(listOf(FeedSubject("artifact", "a") to "c2"), routes.seen.toList())
        eventually { feed.state.value.seenHere.isEmpty() }
        assertFalse(feed.state.value.isUnread(feed.state.value.items.first { it.id == "a" }))
        assertEquals(1, feed.state.value.unread)

        // Seen again from its own screen: nothing more to send.
        feed.seen(FeedSubject("artifact", "a"))
        delay(100)
        assertEquals(1, routes.seen.size)
    }

    @Test
    fun markAllReadReadsThroughTheNewestEntryShownAndARefusalIsDropped(): Unit = runBlocking {
        val routes = Routes().apply { page = FeedPage(listOf(item("a", "c3"), item("b", "c2")), unread = 2, hasMore = false) }
        val outbox = IntentOutbox(scope, MemoryIntentStorage())
        val feed = library(routes, outbox)
        feed.start()
        feed.bootstrap(2, "e1")
        feed.connected()
        eventually { feed.state.value.items.size == 2 }
        feed.readAll()
        eventually { feed.state.value.unread == 0 }
        outbox.setOnline(true)
        eventually { routes.readAll.isNotEmpty() && outbox.pending.value.isEmpty() }
        assertEquals(listOf<String?>("c3"), routes.readAll.toList())
        eventually { feed.state.value.items.none { it.open } }
        assertEquals(listOf(77L, 77L), feed.state.value.items.map { it.seenAt })

        // The computer refusing a seen is final: the intent goes, rather than wait forever.
        routes.refuse = 400
        try {
            feed.deliver(com.slopus.happy.agent.Intent("i1", FeedLibrary.FEED_SEEN, "artifact:x", buildJsonObject { put("type", "artifact"); put("id", "x") }, 1))
            fail("a 400 is a refusal")
        } catch (_: IntentRefusal) {
        }
        // A daemon without the route has none to refuse: done.
        routes.refuse = 404
        feed.deliver(com.slopus.happy.agent.Intent("i2", FeedLibrary.FEED_SEEN, "artifact:x", buildJsonObject { put("type", "artifact"); put("id", "x") }, 1))
    }

    /**
     * API.md "Feed", Views (desktop 1c41f9af4): where health says
     * `feedViews`, the person's own feed is read with `view=main` and the
     * badge counts only it; Team is read apart while it shows, with its own
     * count, live entries go where their `view` says, and Mark All Read
     * closes only the view shown. The bootstrap's count, both views
     * together, isn't shown.
     */
    @Test
    fun otherPeoplesTasksAreTeamsAndTheBadgeCountsTheirOwnFeed(): Unit = runBlocking {
        val mine = item("a", "c3")
        val theirs = item("t", "c2", subject = FeedSubject("task", "t1")).copy(view = FeedView.Team)
        val routes = Routes().apply {
            views = true
            page = FeedPage(listOf(mine.copy(view = FeedView.Main)), unread = 3, hasMore = false, byView = FeedByView(1, 2))
            teamPage = FeedPage(listOf(theirs), unread = 3, hasMore = false, byView = FeedByView(1, 2))
            // Mark All Read in Team leaves the person's own entry open.
            counts = { FeedUnread(1, FeedByView(1, 0)) }
        }
        val outbox = IntentOutbox(scope, MemoryIntentStorage())
        val feed = library(routes, outbox)
        feed.start()
        feed.bootstrap(3, "e1", FeedCapabilities(true, views = true))
        delay(50)
        assertEquals("the bootstrap counts both views", 0, feed.state.value.unread)
        feed.connected()
        eventually { feed.state.value.items.isNotEmpty() && !feed.state.value.refreshing }
        assertEquals(listOf("a"), feed.state.value.items.map { it.id })
        assertEquals(1, feed.state.value.unread)
        assertEquals(2, feed.state.value.teamUnread)
        assertEquals(listOf<FeedView?>(FeedView.Main), routes.askedViews.toList())

        feed.show(FeedView.Team)
        eventually { feed.state.value.view == FeedView.Team && feed.state.value.items.map { it.id } == listOf("t") }
        assertEquals(FeedView.Team, routes.askedViews.last())
        assertEquals("Team's own count isn't the badge", 1, feed.state.value.unread)

        // A live entry goes to the feed it names.
        val more = item("t2", "c5", subject = FeedSubject("task", "t2")).copy(view = FeedView.Team)
        feed.receive(AgentEvent("e2", "feed.item.created", buildJsonObject { put("item", more.json()) }))
        feed.receive(AgentEvent("e3", "feed.unread.updated", buildJsonObject {
            put("unread", 3)
            put("unreadByView", buildJsonObject { put("main", 1); put("team", 2) })
        }))
        assertEquals(listOf("t2", "t"), feed.state.value.items.map { it.id })
        assertEquals(2, feed.state.value.teamUnread)
        assertEquals(1, feed.state.value.unread)

        // Mark All Read in Team closes Team's alone.
        feed.readAll()
        eventually { feed.state.value.teamUnread == 0 }
        assertEquals(1, feed.state.value.unread)
        outbox.setOnline(true)
        eventually { routes.readAllViews.isNotEmpty() && outbox.pending.value.isEmpty() }
        assertEquals(listOf<FeedView?>(FeedView.Team), routes.readAllViews.toList())

        feed.show(FeedView.Main)
        eventually { feed.state.value.view == FeedView.Main }
        assertEquals(listOf("a"), feed.state.value.items.map { it.id })
        assertTrue(feed.state.value.items.single().open)
    }

    /** A daemon without `feedViews` keeps one feed: no Team, the whole count, and no `view` asked or sent. */
    @Test
    fun aComputerThatKeepsOneFeedOffersNoTeam(): Unit = runBlocking {
        val routes = Routes().apply { page = FeedPage(listOf(item("a", "c3"), item("t", "c2", subject = FeedSubject("task", "t1"))), unread = 2, hasMore = false) }
        val outbox = IntentOutbox(scope, MemoryIntentStorage())
        val feed = library(routes, outbox)
        feed.start()
        feed.bootstrap(2, "e1", FeedCapabilities(true))
        feed.connected()
        eventually { feed.state.value.items.size == 2 && !feed.state.value.refreshing }
        assertEquals(2, feed.state.value.unread)
        assertNull(feed.state.value.teamUnread)
        feed.show(FeedView.Team)
        delay(100)
        assertEquals(FeedView.Main, feed.state.value.view)
        feed.readAll()
        outbox.setOnline(true)
        eventually { routes.readAllViews.isNotEmpty() && outbox.pending.value.isEmpty() }
        assertEquals(listOf<FeedView?>(null), routes.readAllViews.toList())
        assertTrue(routes.askedViews.all { it == null })
    }

    @Test
    fun eventsKeepItCurrentAndAnOlderCountNeverReplacesANewerOne(): Unit = runBlocking {
        val feed = library(Routes(), IntentOutbox(scope, MemoryIntentStorage()))
        feed.start()
        feed.bootstrap(0, "e1")
        feed.connected()
        eventually { feed.state.value.loaded && !feed.state.value.refreshing }
        val made = item("a", "c5")
        feed.receive(AgentEvent("e2", "feed.item.created", buildJsonObject { put("item", made.json()) }))
        feed.receive(AgentEvent("e5", "feed.unread.updated", buildJsonObject { put("unread", 1) }))
        feed.receive(AgentEvent("e3", "feed.unread.updated", buildJsonObject { put("unread", 9) }))
        assertEquals(listOf("a"), feed.state.value.items.map { it.id })
        assertEquals(1, feed.state.value.unread)
        feed.receive(AgentEvent("e6", "feed.item.updated", buildJsonObject { put("item", made.copy(version = "2", updates = 4).json()) }))
        assertEquals(4, feed.state.value.items.single().updates)
        feed.receive(AgentEvent("e7", "feed.item.removed", buildJsonObject { put("itemId", "a") }))
        assertEquals(emptyList<FeedItem>(), feed.state.value.items)
    }

    @Test
    fun whatWasKeptShowsFirstAndAnEntryRoundTrips(): Unit = runBlocking {
        val entry = item("a", "c2", actors = listOf(FeedActor(agentId = "ab1"), FeedActor(userId = "u2")), actorCount = 7)
        assertEquals(entry, FeedItem.parse(entry.json()))
        val written = CopyOnWriteArrayList<JsonObject>()
        val first = library(Routes(), IntentOutbox(scope, MemoryIntentStorage()), written = written)
        first.start()
        first.bootstrap(1, "e1")
        first.connected()
        eventually { first.state.value.loaded && !first.state.value.refreshing }
        first.receive(AgentEvent("e2", "feed.item.created", buildJsonObject { put("item", entry.json()) }))
        eventually { written.any { FeedItem.list(it["items"]).isNotEmpty() } }

        val next = library(Routes(), IntentOutbox(scope, MemoryIntentStorage()), kept = written.last())
        next.start()
        eventually { next.state.value.loaded }
        assertEquals(true, next.state.value.available)
        assertEquals(listOf(entry), next.state.value.items)
    }

    private val highlightTypes = FeedFilter.Highlights.subjects

    /** Two pages of everything: a task, a Surface and an artifact, then a bot and an artifact. */
    private fun mixed(routes: Routes) {
        routes.pages[null to null] = FeedPage(
            listOf(item("t", "c9", subject = FeedSubject("task", "t1")), item("s", "c8", subject = FeedSubject("surface", "s1")), item("a", "c7")),
            unread = 5, hasMore = true, cursor = "e9",
        )
        routes.pages[null to "c7"] = FeedPage(listOf(item("b", "c6", subject = FeedSubject("bot", "b1")), item("a2", "c5")), unread = 5, hasMore = false)
    }

    @Test
    fun highlightsAreFilteredHereWhereTheDaemonDoesntAndTheChoiceIsKept(): Unit = runBlocking {
        val routes = Routes().apply(::mixed)
        val written = CopyOnWriteArrayList<JsonObject>()
        val feed = library(routes, IntentOutbox(scope, MemoryIntentStorage()), written = written)
        val published = CopyOnWriteArrayList<FeedLibrary.State>()
        // Observe each publication immediately: a normal collector can conflate
        // a new filter with old rows away before the assertion sees it.
        val observation = scope.launch(Dispatchers.Unconfined) { feed.state.collect { published += it } }
        feed.start()
        feed.bootstrap(5, "e1")
        feed.connected()
        eventually { feed.state.value.items.size == 3 && !feed.state.value.refreshing }
        feed.show(FeedFilter.Highlights)
        eventually { feed.state.value.filter == FeedFilter.Highlights }
        assertEquals(listOf("t", "a"), feed.state.value.items.map { it.id })
        // Older pages may hold more: the screen pages everything on while its end shows.
        assertTrue(feed.state.value.hasMore)
        feed.loadMore()
        eventually { !feed.state.value.hasMore && !feed.state.value.loadingMore }
        assertEquals(listOf("t", "a", "a2"), feed.state.value.items.map { it.id })
        assertTrue("a daemon that doesn't filter is never asked to", routes.asked.all { it.first == null })
        // The whole count stays the person's, whatever is shown.
        assertEquals(5, feed.state.value.unread)

        // Kept for the connection: the next start opens on Highlights, from what was kept.
        eventually { written.lastOrNull()?.get("filter")?.toString() == "\"highlights\"" }
        val next = library(Routes(), IntentOutbox(scope, MemoryIntentStorage()), kept = written.last())
        next.start()
        eventually { next.state.value.loaded }
        assertEquals(FeedFilter.Highlights, next.state.value.filter)
        assertEquals(listOf("t", "a", "a2"), next.state.value.items.map { it.id })

        // Back to All: everything held, and the choice kept as the default again.
        feed.show(FeedFilter.All)
        eventually { feed.state.value.filter == FeedFilter.All }
        assertEquals(listOf("t", "s", "a", "b", "a2"), feed.state.value.items.map { it.id })
        eventually { written.last()["filter"] == null }
        observation.cancel()
        assertTrue("every published filter has its own rows", published.all { snapshot -> snapshot.items.all(snapshot.filter::admits) })
    }

    @Test
    fun whereTheDaemonFiltersHighlightsAreAListOfTheirOwn(): Unit = runBlocking {
        val routes = Routes().apply {
            filters = true
            mixed(this)
            // Deeper than everything's first page: only the daemon's filter finds it at once.
            pages[highlightTypes to null] = FeedPage(listOf(item("t", "c9", subject = FeedSubject("task", "t1")), item("a", "c7"), item("a3", "c2")), unread = 5, hasMore = true)
            pages[highlightTypes to "c2"] = FeedPage(listOf(item("a4", "c1")), unread = 5, hasMore = false)
        }
        val feed = library(routes, IntentOutbox(scope, MemoryIntentStorage()))
        feed.start()
        feed.bootstrap(5, "e1")
        feed.connected()
        eventually { feed.state.value.items.size == 3 && !feed.state.value.refreshing }
        feed.show(FeedFilter.Highlights)
        eventually { feed.state.value.items.map { it.id } == listOf("t", "a", "a3") }
        assertEquals(highlightTypes to null, routes.asked.last())
        assertTrue(feed.state.value.hasMore)
        feed.loadMore()
        eventually { feed.state.value.items.size == 4 && !feed.state.value.loadingMore }
        assertEquals(highlightTypes to "c2", routes.asked.last())
        assertFalse(feed.state.value.hasMore)

        // Live entries outside the filter stay out of it, and show under All.
        feed.receive(AgentEvent("e2", "feed.item.created", buildJsonObject { put("item", item("s2", "d1", subject = FeedSubject("surface", "s9")).json()) }))
        feed.receive(AgentEvent("e3", "feed.item.created", buildJsonObject { put("item", item("a5", "d2").json()) }))
        assertEquals(listOf("a5", "t", "a", "a3", "a4"), feed.state.value.items.map { it.id })
        feed.show(FeedFilter.All)
        eventually { feed.state.value.filter == FeedFilter.All }
        assertEquals(listOf("a5", "s2", "t", "s", "a"), feed.state.value.items.map { it.id })
    }

    @Test
    fun markAllReadInHighlightsClosesOnlyThem(): Unit = runBlocking {
        val routes = Routes().apply {
            filters = true
            page = FeedPage(listOf(item("t", "c9", subject = FeedSubject("task", "t1")), item("s", "c8", subject = FeedSubject("surface", "s1")), item("a", "c7")), unread = 3, hasMore = false)
            pages[highlightTypes to null] = FeedPage(listOf(item("t", "c9", subject = FeedSubject("task", "t1")), item("a", "c7")), unread = 3, hasMore = false)
        }
        val outbox = IntentOutbox(scope, MemoryIntentStorage())
        val feed = library(routes, outbox)
        feed.start()
        feed.bootstrap(3, "e1")
        feed.connected()
        eventually { feed.state.value.items.size == 3 && !feed.state.value.refreshing }
        feed.show(FeedFilter.Highlights)
        eventually { feed.state.value.filter == FeedFilter.Highlights && !feed.state.value.refreshing }
        feed.readAll()
        // Seen here at once, the Surface's entry still open.
        eventually { feed.state.value.unread == 1 }
        assertEquals(setOf("t", "a"), feed.state.value.seenHere)
        outbox.setOnline(true)
        eventually { routes.readAll.isNotEmpty() && outbox.pending.value.isEmpty() }
        assertEquals(listOf<String?>("c9"), routes.readAll.toList())
        assertEquals(listOf(highlightTypes), routes.readAllSubjects.toList())
        feed.show(FeedFilter.All)
        eventually { feed.state.value.filter == FeedFilter.All }
        assertEquals(listOf("s"), feed.state.value.items.filter { it.open }.map { it.id })

        // A daemon without the filter would close everything: each unread highlight is seen on its own.
        val old = Routes().apply { page = routes.page }
        val oldOutbox = IntentOutbox(scope, MemoryIntentStorage())
        val older = library(old, oldOutbox)
        older.start()
        older.bootstrap(3, "e1")
        older.connected()
        eventually { older.state.value.items.size == 3 && !older.state.value.refreshing }
        older.show(FeedFilter.Highlights)
        eventually { older.state.value.filter == FeedFilter.Highlights }
        older.readAll()
        eventually { older.state.value.unread == 1 }
        oldOutbox.setOnline(true)
        eventually { old.seen.size == 2 && oldOutbox.pending.value.isEmpty() }
        assertEquals(setOf(FeedSubject("task", "t1") to "c9", FeedSubject("artifact", "a") to "c7"), old.seen.toSet())
        assertEquals(emptyList<String?>(), old.readAll.toList())
    }

    @Test
    fun aCoveredArtifactIsAPostAndOlderDaemonsAndSvgKeepTheRow() {
        val covered = FeedLookups.Artifact.parse(
            AgentClient.json.parseToJsonElement(
                """{"id":"a1","type":"html","title":"Q3 revenue","latestVersion":4,"background":"#0B1020",
                   "cover":{"path":"cover.png","mimeType":"image/png","width":1600,"height":900,"aspect":"wide"},
                   "summary":"  Revenue up 18% QoQ,\n driven by enterprise seats. "}""",
            ) as JsonObject,
        )
        assertEquals(com.slopus.happy.artifacts.ArtifactCover("cover.png", "image/png", com.slopus.happy.artifacts.ArtifactCover.Aspect.Wide), covered.cover)
        // Post-length, its line breaks kept.
        assertEquals("Revenue up 18% QoQ,\n driven by enterprise seats.", covered.summary)
        assertEquals("#0b1020", covered.background)
        // An older daemon sends neither; `null` is none too.
        val plain = FeedLookups.Artifact.parse(AgentClient.json.parseToJsonElement("""{"title":"Notes","type":"markdown","latestVersion":2,"cover":null,"summary":null,"background":"red"}""") as JsonObject)
        assertNull(plain.cover)
        assertNull(plain.summary)
        assertNull("a background that isn't a hex colour is none", plain.background)

        val svg = covered.copy(cover = com.slopus.happy.artifacts.ArtifactCover("chart.svg", "image/svg+xml", com.slopus.happy.artifacts.ArtifactCover.Aspect.Square))
        val found = FeedLookups.Found(artifacts = mapOf("a1" to covered, "a2" to plain, "a3" to svg, "a4" to covered.copy(deleted = true)))
        val items = listOf("a1", "a2", "a3", "a4").mapIndexed { index, id -> item("e$id", "c${9 - index}", subject = FeedSubject("artifact", id)) }
        val rows = FeedRows.make(items, { true }, synced, found, personSeed = "conn").associateBy { it.id }
        val post = rows.getValue("ea1")
        assertEquals(FeedCover("a1", 4, "cover.png", "image/png", com.slopus.happy.artifacts.ArtifactCover.Aspect.Wide, "#0b1020"), post.cover)
        assertEquals("artifact/a1/4/cover.png", post.cover?.key)
        assertEquals("Revenue up 18% QoQ,\n driven by enterprise seats.", post.summary)
        assertEquals(4, (post.target as FeedTarget.Artifact).ref.version)
        // A cover this phone can't draw: a post of its summary alone.
        assertNull(rows.getValue("ea3").cover)
        assertEquals(post.summary, rows.getValue("ea3").summary)
        for (id in listOf("ea2", "ea4")) {
            assertNull("$id keeps its row", rows.getValue(id).cover)
            assertNull(rows.getValue(id).summary)
        }
    }

    @Test
    fun aCoverIsWideOrSquareAndAnyOtherShapeKeepsTheRow() {
        fun cover(json: String) = com.slopus.happy.artifacts.ArtifactCover.parse(AgentClient.json.parseToJsonElement(json))
        assertEquals(com.slopus.happy.artifacts.ArtifactCover.Aspect.Square, cover("""{"path":"c.png","mimeType":"image/png","width":1200,"height":1200,"aspect":"square"}""")?.aspect)
        assertEquals(16f / 9, com.slopus.happy.artifacts.ArtifactCover.Aspect.Wide.ratio, 0.0001f)
        // A shape added later, or a cover from before shapes, is the compact row.
        assertNull(cover("""{"path":"c.png","mimeType":"image/png","width":1200,"height":400,"aspect":"banner"}"""))
        assertNull(cover("""{"path":"c.png","mimeType":"image/png","width":1600,"height":900}"""))
    }

    @Test
    fun aPostsCoverCarriesItsThumbHash() {
        val artifact = FeedLookups.Artifact.parse(
            AgentClient.json.parseToJsonElement(
                """{"title":"Loop","type":"image","latestVersion":3,
                   "cover":{"path":"loop.webp","mimeType":"image/webp","aspect":"square","thumbhash":"1QcSHQRnh493V4dIh4eXh1h4kJUI","preview":{"width":640,"height":640}}}""",
            ) as JsonObject,
        )
        val found = FeedLookups.Found(artifacts = mapOf("a1" to artifact))
        val row = FeedRows.make(listOf(item("e1", "c1", subject = FeedSubject("artifact", "a1"))), { true }, synced, found, personSeed = "conn").single()
        assertEquals(FeedCover("a1", 3, "loop.webp", "image/webp", com.slopus.happy.artifacts.ArtifactCover.Aspect.Square, thumbhash = "1QcSHQRnh493V4dIh4eXh1h4kJUI"), row.cover)
    }

    private fun catalog(bootstrap: JsonObject) = AgentCatalog().withBootstrap(AgentClient.json.decodeFromJsonElement(WireDesktopBootstrap.serializer(), bootstrap))

    private val synced = catalog(
        Wire.bootstrap(
            bots = listOf(Wire.bot("b1", "Scout", Wire.agent("ab1"), thumbhash = "1QcSHQRnh493V4dIh4eXh1h4kJUI")),
            tasks = listOf(Wire.task("t1", "Fix login", Wire.agent("at1"))),
            surfaces = listOf(Wire.surface("s1", "Groceries", "todo")),
        ),
    )

    @Test
    fun rowsAreJoinedFromWhatTheConnectionSyncsAndAnEntryWithoutItIsLeftOut() {
        val items = listOf(
            item("e1", "c6", subject = FeedSubject("bot", "b1"), actors = listOf(FeedActor(agentId = "ab1"), FeedActor(userId = "u2"), FeedActor(agentId = "zz"), FeedActor(userId = "u3")), actorCount = 5),
            item("e2", "c5", subject = FeedSubject("task", "t1")),
            item("e3", "c4", subject = FeedSubject("artifact", "l1")).copy(latest = FeedLatest("todo.created", todoId = "td1")),
            item("e4", "c3", subject = FeedSubject("artifact", "a1")),
            item("e5", "c2", subject = FeedSubject("artifact", "a2")),
            item("e6", "c1", subject = FeedSubject("surface", "gone")),
            item("e7", "c0", subject = FeedSubject("artifact", "dead")),
        )
        val found = FeedLookups.Found(
            artifacts = mapOf(
                "a1" to FeedLookups.Artifact("Plan", "markdown", 3, deleted = false),
                "dead" to FeedLookups.Artifact("Old", "html", 1, deleted = true),
                "l1" to FeedLookups.Artifact("Groceries", "todo", 1, deleted = false),
            ),
            todos = mapOf(FeedLookups.todoKey("l1", "td1") to "Buy milk"),
        )
        val rows = FeedRows.make(items, { it.id != "e2" }, synced, found, personSeed = "conn")
        assertEquals(listOf("e1", "e2", "e3", "e4", "e7"), rows.map { it.id })
        val byId = rows.associateBy { it.id }
        val bot = byId.getValue("e1")
        assertEquals("Scout", bot.title)
        assertEquals(FeedTarget.Chat("ab1", "Scout"), bot.target)
        assertEquals(FeedRows.MAX_FACES, bot.actors.size)
        assertEquals(5, bot.actorCount)
        // An agent wears its bot's face; a person their own, round; an agent no bot or task holds its own placeholder.
        assertEquals(FeedFace.Mark("b1", round = false, picture = "/v0/bots/b1/avatar", thumbhash = "1QcSHQRnh493V4dIh4eXh1h4kJUI"), bot.actors[0])
        assertEquals(FeedFace.Mark("u2", round = true), bot.actors[1])
        assertEquals(FeedFace.Mark("zz", round = false), bot.actors[2])
        assertFalse(byId.getValue("e2").unread)
        assertEquals("Buy milk", byId.getValue("e3").detail)
        // A todo list is an artifact: its new todo's words are its line, its tile a todo list's, and it opens as an artifact.
        assertEquals(FeedFace.Tile(FeedSubjectKind.TodoList, "todo"), byId.getValue("e3").face)
        assertEquals("Groceries", (byId.getValue("e3").target as FeedTarget.Artifact).ref.title)
        assertEquals(3, (byId.getValue("e4").target as FeedTarget.Artifact).ref.version)
        assertNull("a deleted artifact shows and opens nothing", byId.getValue("e7").target)
    }

    @Test
    fun thePersonsFaceWearsTheirProfilePhotoOverItsThumbHash() {
        // desktop 0ffabe03, iOS FeedDirectory.face: the person, and the standalone reader, wear their photo.
        val mine = synced.copy(userId = "me")
        val hash = "1QcSHQRnh493V4dIh4eXh1h4kJUI"
        // In a team the person's own is read as any member's; standalone, from the profile.
        val photo = FeedFace.Mark("me", round = true, picture = "/v0/users/me/photo", thumbhash = hash)
        assertEquals(photo, FeedRows.face(FeedActor(userId = "me"), mine, emptyMap(), "conn", hash))
        assertEquals(FeedFace.Mark("conn", round = true, picture = "/v0/profile/photo", thumbhash = hash), FeedRows.face(FeedActor(), synced.copy(userId = null), emptyMap(), "conn", hash))
        // Someone else, or no photo: the placeholder.
        assertEquals(FeedFace.Mark("u2", round = true), FeedRows.face(FeedActor(userId = "u2"), mine, emptyMap(), "conn", hash))
        assertEquals(FeedFace.Mark("me", round = true), FeedRows.face(FeedActor(userId = "me"), mine, emptyMap(), "conn", null))
    }

    @Test
    fun inATeamPeopleWearTheirFacesAndNamesAndATaskItsAuthors() {
        val hash = "1QcSHQRnh493V4dIh4eXh1h4kJUI"
        val team = catalog(
            Wire.bootstrap(tasks = listOf(JsonObject(Wire.task("t1", "Fix login", Wire.agent("at1")) + ("ownerUserId" to kotlinx.serialization.json.JsonPrimitive("u2"))))),
        )
        val users = mapOf("u2" to com.slopus.happy.agent.TeamUser("u2", "Ann", hash), "u3" to com.slopus.happy.agent.TeamUser("u3", "Bo"))
        val items = listOf(
            item("e1", "c1", subject = FeedSubject("task", "t1"), actors = listOf(FeedActor(userId = "u2"), FeedActor(userId = "u3"), FeedActor(userId = Wire.USER), FeedActor(userId = "u9"), FeedActor(agentId = "at1")), actorCount = 6),
        )
        // Who the Feed needs read: the actors and the task's author, not the person.
        assertEquals(setOf("u2", "u3", "u9"), FeedRows.people(items, team))
        val row = FeedRows.make(items, { false }, team, FeedLookups.Found(), "conn", users = users).single()
        // The task wears its author's face, a rounded square.
        assertEquals(FeedFace.Mark("u2", round = false, picture = "/v0/users/u2/photo", thumbhash = hash), row.face)
        assertEquals(FeedFace.Mark("u2", round = true, picture = "/v0/users/u2/photo", thumbhash = hash), row.actors[0])
        assertEquals(FeedFace.Mark("u3", round = true), row.actors[1])
        // Names as known: the person is You; one not read yet is left out; an agent its task's name.
        assertEquals(listOf(FeedActorName.Named("Ann"), FeedActorName.Named("Bo"), FeedActorName.You, FeedActorName.Named("Fix login")), row.actorNames)
    }

    @Test
    fun homesFeedRowLeadsThePlacesWhileTheComputerKeepsAFeed() {
        val with = AgentFeed.derive(synced, feedUnread = 4).rows.map { it.key }
        assertEquals(listOf("section-places", "feed", "artifacts"), with.take(3))
        assertEquals(AgentFeedRow.Feed(4), AgentFeed.derive(synced, feedUnread = 4).rows.first { it is AgentFeedRow.Feed })
        assertTrue(AgentFeed.derive(synced).rows.none { it is AgentFeedRow.Feed })
    }
}
