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
        @Volatile var page = FeedPage(emptyList(), FeedUnread(0), hasMore = false)
        val asked = CopyOnWriteArrayList<Pair<Boolean, String?>>()

        override suspend fun capabilities() = FeedCapabilities(capable)
        override suspend fun page(before: String?, limit: Int, highlights: Boolean): FeedPage {
            asked += highlights to before
            return page
        }
        override suspend fun seen(subject: FeedSubject, through: String?, mutationId: String): Pair<List<FeedItem>, FeedUnread> = emptyList<FeedItem>() to FeedUnread(0)
        override suspend fun readAll(): FeedUnread = FeedUnread(0)
    }

    private suspend fun eventually(check: () -> Boolean) {
        withTimeout(5_000) { while (!check()) delay(10) }
    }

    private fun library(routes: Routes, outbox: IntentOutbox, kept: JsonObject? = null, written: MutableList<JsonObject> = CopyOnWriteArrayList()) =
        FeedLibrary(scope, routes, outbox, kept = { kept }, keep = { written += it }, now = { 77 })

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
        val routes = Routes().apply { page = FeedPage(listOf(item("a", "c2"), item("b", "c1", seenAt = 5)), FeedUnread(1), hasMore = false, cursor = "e9") }
        val outbox = IntentOutbox(scope, MemoryIntentStorage())
        val feed = library(routes, outbox)
        feed.start()
        feed.bootstrap(1, "e1")
        feed.connected()
        eventually { feed.state.value.items.size == 2 }
        assertEquals(true, feed.state.value.available)
        // Without highlights there is no badge, and nothing is new until Activity is visited.
        assertEquals(0, feed.state.value.unread)
        assertEquals(listOf(false, false), feed.state.value.items.map(feed.state.value::isUnread))

        // An older daemon's bootstrap carries no `feedUnread`: no feed, and nothing of it kept.
        val old = library(Routes().apply { capable = false }, IntentOutbox(scope, MemoryIntentStorage()))
        old.start()
        old.bootstrap(null, "e1")
        old.connected()
        eventually { old.state.value.available == false }
        assertEquals(emptyList<FeedItem>(), old.state.value.items)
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
        assertEquals(FeedFace.Mark("b1", round = false, picture = "/v0/bots/b1/avatar", thumbhash = "1QcSHQRnh493V4dIh4eXh1h4kJUI",
            icon = com.slopus.happy.agent.EntityIcon("/v0/bots/b1/avatar", "1QcSHQRnh493V4dIh4eXh1h4kJUI")), bot.actors[0])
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
