import Foundation
import XCTest
@testable import HappyCore
import HappyWire

/// A computer's Feed routes as API.md has them: newest first by cursor,
/// pages before a cursor, seeing that closes a subject's open entry
/// through a cursor, and read-all. It can lack a feed or be away, and
/// every write is heard.
actor FakeFeedServer: FeedRoutes {
    struct Write: Equatable { var route: String; var target: String; var through: String?; var mutationId: String; var subjects: [String]? = nil; var view: FeedView? = nil }
    private(set) var items: [FeedItem] = []
    private(set) var writes: [Write] = []
    private(set) var reads: [String?] = []
    /// Each read's `subjects`, in order.
    private(set) var filters: [[String]?] = []
    /// Each read's `view`, in order.
    private(set) var viewsRead: [FeedView?] = []
    var capable = true
    /// Health's `feedSubjectFilter` and `artifactCovers`.
    var filtering = false
    var covers = false
    /// Health's `feedViews`: entries keep their `view`, counted apart.
    var views = false
    var away = false
    var gone = false
    var clusters: [FeedCluster] = []

    func setAway(_ away: Bool) { self.away = away }
    func setCapable(_ capable: Bool) { self.capable = capable }
    func setFiltering(_ filtering: Bool) { self.filtering = filtering }
    func setCovers(_ covers: Bool) { self.covers = covers }
    func setViews(_ views: Bool) { self.views = views }
    func setGone(_ gone: Bool) { self.gone = gone }
    func seed(_ items: [FeedItem]) { self.items = items.sorted(by: FeedLibrary.newestFirst) }

    private func reachable() throws {
        if away { throw URLError(.cannotConnectToHost) }
        if gone { throw AgentClientError.status(404, code: "not_found", message: nil) }
    }

    var unread: Int { items.filter(\.open).count }
    var teamUnread: Int? { views ? items.filter { $0.open && $0.view == "team" }.count : nil }

    /// What its bootstrap's `health` says of the Feed.
    func capabilities() -> FeedCapabilities { FeedCapabilities(feed: capable, subjectFilter: filtering, covers: covers, views: views) }

    func feed(before: String?, limit: Int, subjects: [String]?, view: FeedView?) async throws -> FeedPage {
        try reachable()
        reads.append(before)
        filters.append(subjects)
        viewsRead.append(view)
        // An older daemon ignores `subjects` and `view`.
        let subjects = filtering ? subjects : nil
        let view = views ? view : nil
        let about = items.filter { item in (subjects?.contains(item.subject.type) ?? true) && (view.map { item.feedView == $0 } ?? true) }
        let older = about.filter { before == nil || $0.cursor < before! }
        return FeedPage(items: Array(older.prefix(limit)), unread: unread, filteredUnread: subjects == nil ? nil : about.filter(\.open).count, teamUnread: teamUnread, hasMore: older.count > limit, cursor: nil)
    }

    func markFeedSeen(_ subject: FeedSubject, through: String?, mutationId: String) async throws -> FeedSeenAnswer {
        try reachable()
        writes.append(Write(route: "seen", target: subject.key, through: through, mutationId: mutationId))
        var closed: [FeedItem] = []
        for index in items.indices where items[index].subject == subject && items[index].open && (through.map { items[index].cursor <= $0 } ?? true) {
            items[index].seenAt = 9
            items[index].version = items[index].version + "z"
            closed.append(items[index])
        }
        return FeedSeenAnswer(items: closed, unread: unread, teamUnread: teamUnread)
    }

    func markFeedReadAll(through: String?, subjects: [String]?, view: FeedView?, mutationId: String) async throws -> FeedUnread {
        try reachable()
        writes.append(Write(route: "readAll", target: "all", through: through, mutationId: mutationId, subjects: subjects, view: view))
        if view != nil, !views { throw AgentClientError.status(400, code: "invalid_request", message: nil) }
        for index in items.indices where items[index].open && (through.map { items[index].cursor <= $0 } ?? true)
            && (subjects.map { $0.contains(items[index].subject.type) } ?? true) && (view.map { items[index].feedView == $0 } ?? true) {
            items[index].seenAt = 9
            items[index].version = items[index].version + "z"
        }
        return FeedUnread(unread: unread, team: teamUnread)
    }

    func feedClusters() async throws -> [FeedCluster] {
        try reachable()
        return clusters
    }

    func followFeedCluster(_ cluster: String, follow: Bool, mutationId: String) async throws -> FeedCluster {
        try reachable()
        writes.append(Write(route: follow ? "follow" : "mute", target: cluster, through: nil, mutationId: mutationId))
        guard let index = clusters.firstIndex(where: { $0.cluster == cluster }) else { throw AgentClientError.status(404, code: "not_found", message: nil) }
        clusters[index].state = follow ? "subscribed" : "muted"
        return clusters[index]
    }

    func peekFeedCluster(_ cluster: String, limit: Int) async throws -> FeedPeek {
        try reachable()
        let found = clusters.first { $0.cluster == cluster } ?? FeedCluster(cluster: cluster, kind: "team")
        return FeedPeek(cluster: found, entries: items.filter { $0.cluster == cluster })
    }

}

/// What the Feed keeps between launches, as the account's checkpoints do;
/// it counts its writes.
actor MemoryFeedKeep: FeedKeep {
    private(set) var values: [String: JSONValue] = [:]
    private(set) var writes = 0
    func read(_ key: String) async -> JSONValue? { values[key] }
    func write(_ key: String, _ value: JSONValue) async { values[key] = value; writes += 1 }
}

final class FeedLibraryTests: XCTestCase {
    /// UUIDv7-like cursors that sort as text, newest greatest.
    private static func cursor(_ n: Int) -> String { String(format: "0199%08x-0000-7000-8000-000000000000", n) }

    private static func item(_ n: Int, subject: String = "task", id: String? = nil, version: Int = 1, open: Bool = true, actors: [FeedActor] = [], updates: Int = 0, view: String? = nil) -> FeedItem {
        FeedItem(
            id: "item\(n)", version: String(format: "v%04d", version), cursor: cursor(n),
            subject: FeedSubject(type: subject, id: id ?? "\(subject)\(n)"), cluster: "team",
            created: true, updates: updates, actors: actors,
            latest: FeedLatest(type: "\(subject).created"),
            firstAt: Double(n) * 1000, lastAt: Double(n) * 1000, seenAt: open ? nil : 5, view: view
        )
    }

    private final class Clock: @unchecked Sendable {
        private let lock = NSLock()
        private var ms: Int64 = 1_000_000
        func now() -> Int64 { lock.lock(); defer { lock.unlock() }; return ms }
        func advance(_ duration: Duration) {
            lock.lock(); defer { lock.unlock() }
            ms += Int64(duration.components.seconds * 1000) + Int64(duration.components.attoseconds / 1_000_000_000_000_000)
        }
    }

    private struct Account {
        let library: FeedLibrary
        let outbox: IntentOutbox
        let server: FakeFeedServer
    }

    /// One launch of an account: its outbox over `storage`, its feed over `keep`.
    private func launch(_ server: FakeFeedServer, storage: MemoryIntentStorage = MemoryIntentStorage(), keep: MemoryFeedKeep, online: Bool = true) async -> Account {
        let clock = Clock()
        let delivery = FeedDelivery()
        let outbox = IntentOutbox(storage: storage, deliver: { try await delivery.deliver($0) }, now: { clock.now() }, sleep: { clock.advance($0); await Task.yield() })
        let library = FeedLibrary(routes: server, outbox: outbox, keep: keep, now: { 7 })
        delivery.library = library
        await outbox.setOnline(online)
        await library.start()
        return Account(library: library, outbox: outbox, server: server)
    }

    /// Connected as the engine connects: the bootstrap's count and health,
    /// then, once home is verified, the newest page on its own task.
    private func connect(_ account: Account, unread: Int?, cursor: String? = nil) async {
        await account.library.bootstrap(unread: unread, cursor: cursor, capabilities: await account.server.capabilities())
        await account.library.connected()
    }

    private func eventually(_ seconds: Double = 3, _ condition: @escaping () async -> Bool, file: StaticString = #filePath, line: UInt = #line) async throws {
        let deadline = ContinuousClock.now + .seconds(seconds)
        while !(await condition()) {
            guard ContinuousClock.now < deadline else { return XCTFail("timed out", file: file, line: line) }
            try await Task.sleep(for: .milliseconds(10))
        }
    }

    private static func event(_ type: String, cursor: Int, _ payload: [String: JSONValue]) -> JSONValue {
        .object(["cursor": .string(Self.cursor(cursor)), "type": .string(type), "occurredAt": .number(1), "payload": .object(payload)])
    }

    private static func json(_ item: FeedItem) -> JSONValue {
        try! JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(item))
    }

    func testTheNewestPageShowsWithItsUnreadCount() async throws {
        let server = FakeFeedServer()
        await server.seed([Self.item(1, open: false), Self.item(2), Self.item(3)])
        let account = await launch(server, keep: MemoryFeedKeep())
        await connect(account, unread: 2)
        try await eventually { await account.library.current.items.count == 3 }
        let state = await account.library.current
        XCTAssertEqual(state.available, true)
        XCTAssertEqual(state.items.map(\.id), ["item3", "item2", "item1"], "newest change first")
        XCTAssertEqual(state.unread, 2)
        XCTAssertEqual(state.items.filter(state.isUnread).map(\.id), ["item3", "item2"])
    }

    /// No feed on this computer, by health or by the bootstrap: nothing
    /// shows, and nothing kept of an earlier one either.
    func testAComputerWithoutAFeedShowsNone() async throws {
        let server = FakeFeedServer()
        await server.seed([Self.item(1)])
        await server.setCapable(false)
        let keep = MemoryFeedKeep()
        let account = await launch(server, keep: keep)
        await connect(account, unread: 1)
        try await eventually { await account.library.current.available == false }
        let state = await account.library.current
        XCTAssertEqual(state.items, [])
        XCTAssertEqual(state.unread, 0)
        let reads = await server.reads
        XCTAssertEqual(reads, [], "a computer without a feed is never asked for one")

        let bootstrapless = await launch(FakeFeedServer(), keep: MemoryFeedKeep())
        await connect(bootstrapless, unread: nil)
        try await eventually { await bootstrapless.library.current.available == false }
    }

    /// The route itself answers 404 (a guest, an older daemon): the feed goes away.
    func testAFeedThatIsGoneGoesAway() async throws {
        let server = FakeFeedServer()
        await server.setGone(true)
        let account = await launch(server, keep: MemoryFeedKeep())
        await connect(account, unread: 0)
        try await eventually { await account.library.current.available == false }
    }

    func testEventsChangeOneEntryAndAnOlderVersionIsIgnored() async throws {
        let server = FakeFeedServer()
        await server.seed([Self.item(1), Self.item(2)])
        let account = await launch(server, keep: MemoryFeedKeep())
        await connect(account, unread: 2, cursor: Self.cursor(2))
        try await eventually { await account.library.current.items.count == 2 }

        var newer = Self.item(1, version: 2, updates: 4)
        newer.cursor = Self.cursor(5)
        await account.library.receive(Self.event("feed.item.updated", cursor: 5, ["item": Self.json(newer)]))
        var state = await account.library.current
        XCTAssertEqual(state.items.map(\.id), ["item1", "item2"], "a newer change moves its entry to the top")
        XCTAssertEqual(state.items.first?.updates, 4)

        let stale = Self.item(1, version: 1, updates: 1)
        await account.library.receive(Self.event("feed.item.updated", cursor: 6, ["item": Self.json(stale)]))
        state = await account.library.current
        XCTAssertEqual(state.items.first?.updates, 4, "the greater version wins")

        await account.library.receive(Self.event("feed.item.created", cursor: 7, ["item": Self.json(Self.item(7))]))
        await account.library.receive(Self.event("feed.item.removed", cursor: 8, ["itemId": .string("item2")]))
        state = await account.library.current
        XCTAssertEqual(state.items.map(\.id), ["item7", "item1"])
    }

    /// An unread count is as of its event's cursor: an older one, read out
    /// of order, is ignored.
    func testAnOlderUnreadCountIsIgnored() async throws {
        let server = FakeFeedServer()
        let account = await launch(server, keep: MemoryFeedKeep())
        await connect(account, unread: 0, cursor: Self.cursor(1))
        try await eventually { let state = await account.library.current; return state.available == true && state.loaded && !state.refreshing }
        await account.library.receive(Self.event("feed.unread.updated", cursor: 10, ["unread": .number(4)]))
        await account.library.receive(Self.event("feed.unread.updated", cursor: 9, ["unread": .number(1)]))
        let unread = await account.library.current.unread
        XCTAssertEqual(unread, 4)
    }

    /// Opening an entry offline closes it at once and counts it off; it
    /// reaches the computer, through the change it showed, once online.
    func testOpeningAnEntryIsSeenAtOnceAndReachesTheComputer() async throws {
        let server = FakeFeedServer()
        await server.seed([Self.item(1), Self.item(2)])
        let account = await launch(server, keep: MemoryFeedKeep())
        await connect(account, unread: 2)
        try await eventually { await account.library.current.items.count == 2 }
        await account.outbox.setOnline(false)
        let held = await account.library.current.items
        let entry = try XCTUnwrap(held.first { $0.id == "item2" })
        await account.library.open(entry)
        var state = await account.library.current
        XCTAssertEqual(state.seenHere, ["item2"])
        XCTAssertEqual(state.unread, 1)
        XCTAssertFalse(state.isUnread(entry))

        await account.outbox.setOnline(true)
        try await eventually { await account.outbox.pending().isEmpty }
        let writes = await server.writes
        XCTAssertEqual(writes.map(\.route), ["seen"])
        XCTAssertEqual(writes.first?.target, "task:task2")
        XCTAssertEqual(writes.first?.through, Self.cursor(2))
        try await eventually { await account.library.current.seenHere.isEmpty }
        state = await account.library.current
        XCTAssertEqual(state.seenHere, [], "the computer's answer closed the held entry")
        XCTAssertEqual(state.items.first { $0.id == "item2" }?.open, false)
        XCTAssertEqual(state.unread, 1)
    }

    /// Something opened elsewhere (an artifact, a Surface) is seen only
    /// while its entry is open, never twice.
    func testSeeingElsewhereSendsOnlyForAnOpenEntry() async throws {
        let server = FakeFeedServer()
        await server.seed([Self.item(1, subject: "artifact", id: "a1", open: false), Self.item(2, subject: "surface", id: "s1")])
        let account = await launch(server, keep: MemoryFeedKeep())
        await connect(account, unread: 1)
        try await eventually { await account.library.current.items.count == 2 }
        await account.library.seen(FeedSubject(type: "artifact", id: "a1"))
        await account.library.seen(FeedSubject(type: "surface", id: "s1"))
        try await eventually { let writes = await server.writes.count; let pending = await account.outbox.pending(); return writes == 1 && pending.isEmpty }
        await account.library.seen(FeedSubject(type: "surface", id: "s1"))
        let writes = await server.writes
        XCTAssertEqual(writes.map(\.target), ["surface:s1"])
        XCTAssertNil(writes.first?.through)
        let unread = await account.library.current.unread
        XCTAssertEqual(unread, 0)
    }

    func testMarkAllReadClosesEveryEntryShown() async throws {
        let server = FakeFeedServer()
        await server.seed([Self.item(1), Self.item(2), Self.item(3)])
        let account = await launch(server, keep: MemoryFeedKeep())
        await connect(account, unread: 3)
        try await eventually { await account.library.current.items.count == 3 }
        await account.outbox.setOnline(false)
        await account.library.readAll()
        var state = await account.library.current
        XCTAssertEqual(state.unread, 0)
        XCTAssertEqual(state.items.filter(state.isUnread), [])
        await account.outbox.setOnline(true)
        try await eventually { await account.outbox.pending().isEmpty }
        let writes = await server.writes
        XCTAssertEqual(writes.map(\.route), ["readAll"])
        XCTAssertEqual(writes.first?.through, Self.cursor(3), "through the newest entry shown")
        try await eventually { await account.library.current.seenHere.isEmpty }
        state = await account.library.current
        XCTAssertEqual(state.items.filter(\.open), [])
        XCTAssertEqual(state.unread, 0)
    }

    /// What was shown is kept: a launch offline opens on it, and the
    /// seeing that hadn't gone yet is still laid over it.
    func testAKeptFeedOpensOfflineWithItsSeeing() async throws {
        let server = FakeFeedServer()
        await server.seed([Self.item(1), Self.item(2)])
        let storage = MemoryIntentStorage(), keep = MemoryFeedKeep()
        let first = await launch(server, storage: storage, keep: keep)
        await connect(first, unread: 2)
        try await eventually { await first.library.current.items.count == 2 }
        await first.outbox.setOnline(false)
        let held = await first.library.current.items
        let entry = try XCTUnwrap(held.first)
        await first.library.open(entry)
        await first.library.stop()
        await first.outbox.close()

        await server.setAway(true)
        let second = await launch(server, storage: storage, keep: keep, online: false)
        let state = await second.library.current
        XCTAssertEqual(state.available, true)
        XCTAssertTrue(state.loaded)
        XCTAssertEqual(state.items.map(\.id), ["item2", "item1"])
        XCTAssertEqual(state.seenHere, [entry.id])
        XCTAssertEqual(state.unread, 1)
    }

    /// An event that changes nothing kept writes nothing.
    func testAnEventThatChangesNothingWritesNothing() async throws {
        let server = FakeFeedServer()
        await server.seed([Self.item(1)])
        let keep = MemoryFeedKeep()
        let account = await launch(server, keep: keep)
        await connect(account, unread: 1)
        try await eventually { await keep.writes > 0 }
        try await Task.sleep(for: .milliseconds(100))
        let writes = await keep.writes
        await account.library.receive(Self.event("feed.item.updated", cursor: 2, ["item": Self.json(Self.item(1))]))
        let after = await keep.writes
        XCTAssertEqual(after, writes)
    }

    /// Paging reads older than the last entry held and appends it.
    func testLoadingMoreAppendsTheOlderPage() async throws {
        let server = FakeFeedServer()
        await server.seed((1...(FeedLibrary.page + 5)).map { Self.item($0) })
        let account = await launch(server, keep: MemoryFeedKeep())
        await connect(account, unread: 0)
        try await eventually { await account.library.current.items.count == FeedLibrary.page }
        var hasMore = await account.library.current.hasMore
        XCTAssertTrue(hasMore)
        await account.library.loadMore()
        let state = await account.library.current
        XCTAssertEqual(state.items.count, FeedLibrary.page + 5)
        XCTAssertEqual(state.items.last?.id, "item1")
        hasMore = state.hasMore
        XCTAssertFalse(hasMore)
    }

    /// Nothing kept (a first launch): the first page is read as soon as
    /// the stream's hello and the bootstrap's health have both said there
    /// is a feed, whichever came second, before home is verified.
    func testAFeedWithNothingKeptIsReadOnceHelloAndTheBootstrapBothSay() async throws {
        for helloFirst in [true, false] {
            let server = FakeFeedServer()
            await server.seed([Self.item(1), Self.item(2)])
            let account = await launch(server, keep: MemoryFeedKeep())
            if helloFirst { await account.library.opened() }
            else { await account.library.bootstrap(unread: 2, cursor: nil, capabilities: await server.capabilities()) }
            try await Task.sleep(for: .milliseconds(50))
            let early = await server.reads
            XCTAssertEqual(early, [], "one of the two hasn't said yet")
            if helloFirst { await account.library.bootstrap(unread: 2, cursor: nil, capabilities: await server.capabilities()) }
            else { await account.library.opened() }
            try await eventually { await account.library.current.items.count == 2 }
            let reads = await server.reads
            XCTAssertEqual(reads.count, 1, "read once")
        }
    }

    /// Two bootstraps on the heels of the hello, before the first page's
    /// read has begun: still one read.
    func testAFeedFoundTwiceAtOnceIsReadOnce() async throws {
        let server = FakeFeedServer()
        await server.seed([Self.item(1), Self.item(2)])
        let account = await launch(server, keep: MemoryFeedKeep())
        await account.library.opened()
        let capabilities = await server.capabilities()
        await account.library.bootstrap(unread: 2, cursor: nil, capabilities: capabilities)
        await account.library.bootstrap(unread: 2, cursor: nil, capabilities: capabilities)
        try await eventually { await account.library.current.items.count == 2 }
        try await Task.sleep(for: .milliseconds(100))
        let reads = await server.reads
        XCTAssertEqual(reads.count, 1)
    }

    /// Something kept: the newest page waits for home (`connected`).
    func testAKeptFeedWaitsForHomeForItsNewestPage() async throws {
        let server = FakeFeedServer()
        await server.seed([Self.item(1)])
        let keep = MemoryFeedKeep()
        let first = await launch(server, keep: keep)
        await connect(first, unread: 1)
        try await eventually { await first.library.current.items.count == 1 }
        await first.library.stop()
        await server.seed([Self.item(1), Self.item(2)])
        let account = await launch(server, keep: keep)
        let before = await server.reads.count
        await account.library.opened()
        await account.library.bootstrap(unread: 2, cursor: nil, capabilities: await server.capabilities())
        try await Task.sleep(for: .milliseconds(100))
        let after = await server.reads.count
        XCTAssertEqual(after, before, "kept: nothing read before home")
        await account.library.connected()
        let shown = await account.library.current.items.count
        XCTAssertEqual(shown, 2)
    }

    /// After the stream's hello and before home is verified, what the
    /// person does reads: the older page.
    func testLoadingMoreWorksFromTheStreamsHello() async throws {
        let server = FakeFeedServer()
        await server.seed((1...(FeedLibrary.page + 5)).map { Self.item($0) })
        let account = await launch(server, keep: MemoryFeedKeep())
        await account.library.opened()
        await account.library.bootstrap(unread: 0, cursor: nil, capabilities: await server.capabilities())
        await account.library.refresh()
        let first = await account.library.current.items.count
        XCTAssertEqual(first, FeedLibrary.page)
        await account.library.loadMore()
        let state = await account.library.current
        XCTAssertEqual(state.items.count, FeedLibrary.page + 5)
    }

    /// And Highlights, from a computer that filters.
    func testHighlightsWorkFromTheStreamsHello() async throws {
        let server = FakeFeedServer()
        await server.setFiltering(true)
        await server.seed([Self.item(1)])
        let account = await launch(server, keep: MemoryFeedKeep())
        await account.library.opened()
        await account.library.bootstrap(unread: 0, cursor: nil, capabilities: await server.capabilities())
        await account.library.setFilter(.highlights)
        try await eventually { await server.filters.contains { $0 == FeedFilter.highlights.subjects } }
    }

    /// What the Feed's rows name is looked up from the stream's hello, as
    /// they are read, not only once home is verified.
    func testLookupsReadFromTheStreamsHello() async throws {
        let routes = LookupRoutes()
        let lookups = FeedLookups(routes: routes, keep: MemoryFeedKeep())
        var wanted = FeedLookups.Wanted()
        wanted.artifacts = ["a1"]
        await lookups.want(wanted)
        try await Task.sleep(for: .milliseconds(50))
        let early = await routes.artifacts
        XCTAssertEqual(early, [], "no stream yet")
        await lookups.opened()
        try await eventually { await routes.artifacts == ["a1"] }
    }

    // MARK: Highlights

    /// A computer that filters pages Highlights on its own: only artifact
    /// and task entries show, its own count of open ones, and an event
    /// about anything else stays out of it.
    func testHighlightsFromAComputerThatFilters() async throws {
        let server = FakeFeedServer()
        await server.setFiltering(true)
        await server.seed([Self.item(1, subject: "artifact"), Self.item(2, subject: "surface"), Self.item(3, subject: "task", open: false), Self.item(4, subject: "bot")])
        let account = await launch(server, keep: MemoryFeedKeep())
        await connect(account, unread: 3)
        try await eventually { await account.library.current.items.count == 4 }
        await account.library.setFilter(.highlights)
        var state = await account.library.current
        XCTAssertEqual(state.filter, .highlights)
        XCTAssertEqual(state.items.map(\.id), ["item3", "item1"])
        XCTAssertEqual(state.unread, 3, "home's count stays everything's")
        XCTAssertEqual(state.shownUnread, 1)
        let filters = await server.filters
        XCTAssertEqual(filters.last, ["artifact", "task"])

        await account.library.receive(Self.event("feed.item.created", cursor: 9, ["item": Self.json(Self.item(9, subject: "surface"))]))
        await account.library.receive(Self.event("feed.item.created", cursor: 10, ["item": Self.json(Self.item(10, subject: "task"))]))
        state = await account.library.current
        XCTAssertEqual(state.items.map(\.id), ["item10", "item3", "item1"])

        await account.library.setFilter(.all)
        state = await account.library.current
        XCTAssertEqual(state.items.map(\.id), ["item10", "item9", "item4", "item3", "item2", "item1"])
    }

    /// Mark All Read in Highlights closes only its subjects, by
    /// `subjects` on a computer that filters.
    func testReadingAllHighlightsClosesOnlyThem() async throws {
        let server = FakeFeedServer()
        await server.setFiltering(true)
        await server.seed([Self.item(1, subject: "artifact"), Self.item(2, subject: "surface"), Self.item(3, subject: "task")])
        let account = await launch(server, keep: MemoryFeedKeep())
        await connect(account, unread: 3)
        try await eventually { await account.library.current.items.count == 3 }
        await account.library.setFilter(.highlights)
        await account.library.readAll()
        var state = await account.library.current
        XCTAssertEqual(state.shownUnread, 0, "closed at once")
        XCTAssertEqual(state.unread, 1, "the surface's entry stays open")
        try await eventually { await account.outbox.pending().isEmpty }
        let writes = await server.writes
        XCTAssertEqual(writes.map(\.route), ["readAll"])
        XCTAssertEqual(writes.first?.subjects, ["artifact", "task"])
        XCTAssertEqual(writes.first?.through, Self.cursor(3))
        XCTAssertEqual(writes.first?.target, "all")
        await account.library.setFilter(.all)
        state = await account.library.current
        XCTAssertEqual(state.items.filter(state.isUnread).map(\.id), ["item2"])
    }

    /// A computer that doesn't filter: Highlights is the whole list's
    /// artifact and task entries, read on until a screen's worth shows,
    /// and Mark All Read sees each one shown, never the rest.
    func testHighlightsFilteredHereReadsOnAndSeesOneByOne() async throws {
        let server = FakeFeedServer()
        // The newest two pages are all Surfaces; Highlights is older.
        let surfaces = (30...(29 + 2 * FeedLibrary.page)).map { Self.item($0, subject: "surface") }
        await server.seed([Self.item(1, subject: "artifact"), Self.item(2, subject: "task")] + surfaces)
        let account = await launch(server, keep: MemoryFeedKeep())
        await connect(account, unread: surfaces.count + 2)
        try await eventually { await account.library.current.items.count == FeedLibrary.page }
        await account.library.setFilter(.highlights)
        var state = await account.library.current
        XCTAssertEqual(state.items.map(\.id), ["item2", "item1"], "read on to the end")
        XCTAssertFalse(state.hasMore)
        let filters = await server.filters
        XCTAssertTrue(filters.allSatisfy { $0 == nil }, "never asks a computer that doesn't filter to")

        await account.library.readAll()
        state = await account.library.current
        XCTAssertEqual(state.shownUnread, 0)
        try await eventually { await account.outbox.pending().isEmpty }
        let writes = await server.writes
        XCTAssertEqual(Set(writes.map(\.route)), ["seen"])
        XCTAssertEqual(Set(writes.map(\.target)), ["artifact:artifact1", "task:task2"])
        let unread = await server.unread
        XCTAssertEqual(unread, surfaces.count)
    }

    /// The choice, the capabilities and Highlights' own list are kept: a
    /// launch offline opens on Highlights.
    func testTheFilterIsKeptForThisComputer() async throws {
        let server = FakeFeedServer()
        await server.setFiltering(true)
        await server.setCovers(true)
        await server.seed([Self.item(1, subject: "artifact"), Self.item(2, subject: "surface")])
        let keep = MemoryFeedKeep()
        let first = await launch(server, keep: keep)
        await connect(first, unread: 2)
        try await eventually { await first.library.current.covers }
        await first.library.setFilter(.highlights)
        try await eventually { await first.library.current.items.map(\.id) == ["item1"] }
        await first.library.stop()

        await server.setAway(true)
        let second = await launch(server, keep: keep, online: false)
        let state = await second.library.current
        XCTAssertEqual(state.filter, .highlights)
        XCTAssertTrue(state.covers)
        XCTAssertEqual(state.items.map(\.id), ["item1"])
    }

    /// Offline, Mark All Read in All and then in Highlights both go: the
    /// second never takes the first one's place.
    func testBothReadAllsGoOnceOnline() async throws {
        let server = FakeFeedServer()
        await server.setFiltering(true)
        await server.seed([Self.item(1, subject: "artifact"), Self.item(2, subject: "surface")])
        let account = await launch(server, keep: MemoryFeedKeep())
        await connect(account, unread: 2)
        try await eventually { await account.library.current.items.count == 2 }
        await account.outbox.setOnline(false)
        await account.library.readAll()
        await server.seed([Self.item(1, subject: "artifact"), Self.item(2, subject: "surface"), Self.item(3, subject: "task")])
        await account.library.receive(Self.event("feed.item.created", cursor: 3, ["item": Self.json(Self.item(3, subject: "task"))]))
        await account.library.setFilter(.highlights)
        await account.library.readAll()
        let pending = await account.outbox.pending()
        XCTAssertEqual(pending.count, 2)
        await account.outbox.setOnline(true)
        try await eventually { await account.outbox.pending().isEmpty }
        let writes = await server.writes
        XCTAssertEqual(writes.map(\.subjects), [nil, ["artifact", "task"]])
        let unread = await server.unread
        XCTAssertEqual(unread, 0)
    }

    /// A computer with views: Main shows the reader's own, and its count is
    /// home's; Team holds other people's tasks, read on its own with its
    /// own count; a live entry goes to the view it names.
    func testViewsKeepOtherPeoplesTasksApart() async throws {
        let server = FakeFeedServer()
        await server.setViews(true)
        await server.seed([Self.item(1, subject: "artifact", view: "main"), Self.item(2, view: "team"), Self.item(3, view: "team")])
        let account = await launch(server, keep: MemoryFeedKeep())
        // The bootstrap's count is both views'.
        await connect(account, unread: 3)
        try await eventually { let state = await account.library.current; return state.items.count == 1 && state.teamUnread == 2 }
        var state = await account.library.current
        XCTAssertTrue(state.views)
        XCTAssertEqual(state.items.map(\.id), ["item1"])
        XCTAssertEqual(state.unread, 1, "home's count is Main's")
        let views = await server.viewsRead
        XCTAssertEqual(views.prefix(2), [.main, .team])

        await account.library.setView(.team)
        state = await account.library.current
        XCTAssertEqual(state.view, .team)
        XCTAssertEqual(state.items.map(\.id), ["item3", "item2"])
        XCTAssertEqual(state.shownUnread, 2)

        await account.library.receive(Self.event("feed.item.created", cursor: 4, ["item": Self.json(Self.item(4, view: "team"))]))
        await account.library.receive(Self.event("feed.unread.updated", cursor: 4, ["unread": .number(4), "unreadByView": ["main": .number(1), "team": .number(3)]]))
        state = await account.library.current
        XCTAssertEqual(state.items.map(\.id), ["item4", "item3", "item2"])
        XCTAssertEqual(state.unread, 1)
        XCTAssertEqual(state.teamUnread, 3)

        await account.library.setView(.main)
        state = await account.library.current
        XCTAssertEqual(state.items.map(\.id), ["item1"], "Team's entry never shows in Main")
    }

    /// Mark All Read in Team closes only Team's, and says so to the computer.
    func testReadingAllOfTeamClosesOnlyTeam() async throws {
        let server = FakeFeedServer()
        await server.setViews(true)
        await server.seed([Self.item(1, subject: "artifact", view: "main"), Self.item(2, view: "team")])
        let account = await launch(server, keep: MemoryFeedKeep())
        await connect(account, unread: 2)
        try await eventually { await account.library.current.teamUnread == 1 }
        await account.library.setView(.team)
        await account.library.readAll()
        var state = await account.library.current
        XCTAssertEqual(state.teamUnread, 0)
        XCTAssertEqual(state.unread, 1)
        try await eventually { await account.outbox.pending().isEmpty }
        let writes = await server.writes
        XCTAssertEqual(writes.map(\.view), [.team])
        state = await account.library.current
        XCTAssertEqual(state.unread, 1, "Main's entry stays open")
        XCTAssertEqual(state.teamUnread, 0)
    }

    /// A computer without views shows one feed, and never names a view.
    func testNoViewsIsOneFeed() async throws {
        let server = FakeFeedServer()
        await server.seed([Self.item(1), Self.item(2, view: "team")])
        let account = await launch(server, keep: MemoryFeedKeep())
        await connect(account, unread: 2)
        try await eventually { await account.library.current.items.count == 2 }
        await account.library.setView(.team)
        let state = await account.library.current
        XCTAssertFalse(state.views)
        XCTAssertEqual(state.view, .main)
        XCTAssertEqual(state.unread, 2)
        let views = await server.viewsRead
        XCTAssertTrue(views.allSatisfy { $0 == nil })
    }
}

/// Lookups' routes that hear which artifacts were asked for.
private actor LookupRoutes: FeedLookupRoutes {
    private(set) var artifacts: [String] = []
    func agent(_ agentId: String) async throws -> AgentWire.Agent { throw URLError(.badServerResponse) }
    func teamUsers(_ ids: [String]) async throws -> [TeamUser] { [] }
    func artifact(_ artifactId: String) async throws -> JSONValue {
        artifacts.append(artifactId)
        return ["id": .string(artifactId), "title": "A"]
    }
    func todo(_ surfaceId: String, _ todoId: String) async throws -> TodoItem { throw URLError(.badServerResponse) }
    func place(_ kind: String, _ id: String) async throws -> JSONValue { throw URLError(.badServerResponse) }
}
