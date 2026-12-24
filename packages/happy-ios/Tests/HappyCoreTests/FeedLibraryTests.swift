import Foundation
import XCTest
@testable import HappyCore
import HappyWire

/// A computer's Feed routes as API.md has them: newest first by cursor,
/// pages before a cursor, the person's highlights where it keeps them
/// (`feedHighlights`), seeing that closes a subject's open entry through a
/// cursor, and read-all. It can lack a feed or be away, and every write is
/// heard.
actor FakeFeedServer: FeedRoutes {
    struct Write: Equatable { var route: String; var target: String; var through: String?; var mutationId: String? }
    private(set) var items: [FeedItem] = []
    private(set) var writes: [Write] = []
    private(set) var reads: [String?] = []
    /// Each read's `highlights`, in order.
    private(set) var highlightsRead: [Bool] = []
    var capable = true
    /// Health's `feedHighlights` and `artifactCovers`.
    var highlights = false
    var covers = false
    var away = false
    var gone = false
    var clusters: [FeedCluster] = []

    func setAway(_ away: Bool) { self.away = away }
    func setCapable(_ capable: Bool) { self.capable = capable }
    func setHighlights(_ highlights: Bool) { self.highlights = highlights }
    func setCovers(_ covers: Bool) { self.covers = covers }
    func setGone(_ gone: Bool) { self.gone = gone }
    func seed(_ items: [FeedItem]) { self.items = items.sorted(by: FeedLibrary.newestFirst) }

    private func reachable() throws {
        if away { throw URLError(.cannotConnectToHost) }
        if gone { throw AgentClientError.status(404, code: "not_found", message: nil) }
    }

    var unread: Int { items.filter(\.open).count }
    var highlightsUnread: Int? { highlights ? items.filter { $0.open && $0.highlight }.count : nil }

    /// What its bootstrap's `health` says of the Feed.
    func capabilities() -> FeedCapabilities { FeedCapabilities(feed: capable, covers: covers, highlights: highlights) }

    func feed(before: String?, limit: Int, highlights picked: Bool) async throws -> FeedPage {
        try reachable()
        reads.append(before)
        highlightsRead.append(picked)
        // An older daemon ignores `highlights`.
        let about = items.filter { !(highlights && picked) || $0.highlight }
        let older = about.filter { before == nil || $0.cursor < before! }
        return FeedPage(items: Array(older.prefix(limit)), unread: unread, highlightsUnread: highlightsUnread, hasMore: older.count > limit, cursor: nil)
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
        return FeedSeenAnswer(items: closed, unread: unread, highlightsUnread: highlightsUnread)
    }

    func markFeedReadAll() async throws -> FeedUnread {
        try reachable()
        writes.append(Write(route: "readAll", target: "all", through: nil, mutationId: nil))
        for index in items.indices where items[index].open {
            items[index].seenAt = 9
            items[index].version = items[index].version + "z"
        }
        return FeedUnread(unread: unread, highlights: highlightsUnread)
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

    private static func item(_ n: Int, subject: String = "task", id: String? = nil, version: Int = 1, open: Bool = true, actors: [FeedActor] = [], updates: Int = 0, highlight: Bool = false) -> FeedItem {
        FeedItem(
            id: "item\(n)", version: String(format: "v%04d", version), cursor: cursor(n),
            subject: FeedSubject(type: subject, id: id ?? "\(subject)\(n)"), cluster: "team",
            created: true, updates: updates, actors: actors,
            latest: FeedLatest(type: "\(subject).created"),
            firstAt: Double(n) * 1000, lastAt: Double(n) * 1000, seenAt: open ? nil : 5, highlight: highlight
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

    /// Without `feedHighlights` (a local Happy Agent): All alone, newest
    /// change first, and no badge whatever is open.
    func testTheNewestPageShowsAllWithNoBadgeWithoutHighlights() async throws {
        let server = FakeFeedServer()
        await server.seed([Self.item(1, open: false), Self.item(2), Self.item(3, highlight: true)])
        let account = await launch(server, keep: MemoryFeedKeep())
        await connect(account, unread: 2)
        try await eventually { await account.library.current.items.count == 3 }
        let state = await account.library.current
        XCTAssertEqual(state.available, true)
        XCTAssertEqual(state.filter, .all)
        XCTAssertFalse(state.highlights)
        XCTAssertEqual(state.items.map(\.id), ["item3", "item2", "item1"], "newest change first")
        XCTAssertEqual(state.unread, 0, "only highlights are ever counted")
        XCTAssertEqual(state.items.filter(state.isUnread), [], "nothing is new away from Activity")
        let picked = await server.highlightsRead
        XCTAssertEqual(picked, [false], "never asks for highlights")
    }

    /// With `feedHighlights`: Highlights by default, read with
    /// `highlights=true`, and its open count is the badge.
    func testHighlightsShowByDefaultAndTheirCountIsTheBadge() async throws {
        let server = FakeFeedServer()
        await server.setHighlights(true)
        await server.seed([Self.item(1, highlight: true), Self.item(2), Self.item(3, highlight: true), Self.item(4, open: false, highlight: true)])
        let account = await launch(server, keep: MemoryFeedKeep())
        await connect(account, unread: 3)
        try await eventually { await account.library.current.items.count == 3 }
        let state = await account.library.current
        XCTAssertEqual(state.filter, .highlights)
        XCTAssertTrue(state.highlights)
        XCTAssertEqual(state.items.map(\.id), ["item4", "item3", "item1"])
        XCTAssertEqual(state.unread, 2, "the open highlights, not every open entry")
        let picked = await server.highlightsRead
        XCTAssertEqual(picked, [true])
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

    /// The highlights' count is as of its event's cursor: an older one,
    /// read out of order, is ignored.
    func testAnOlderUnreadCountIsIgnored() async throws {
        let server = FakeFeedServer()
        await server.setHighlights(true)
        let account = await launch(server, keep: MemoryFeedKeep())
        await connect(account, unread: 0, cursor: Self.cursor(1))
        try await eventually { let state = await account.library.current; return state.available == true && state.loaded && !state.refreshing }
        await account.library.receive(Self.event("feed.unread.updated", cursor: 10, ["unread": .number(6), "highlightsUnread": .number(4)]))
        await account.library.receive(Self.event("feed.unread.updated", cursor: 9, ["unread": .number(2), "highlightsUnread": .number(1)]))
        let unread = await account.library.current.unread
        XCTAssertEqual(unread, 4)
    }

    /// Opening a highlight offline counts it off the badge at once; it
    /// reaches the computer, through the change it showed, once online.
    func testOpeningAnEntryIsSeenAtOnceAndReachesTheComputer() async throws {
        let server = FakeFeedServer()
        await server.setHighlights(true)
        await server.seed([Self.item(1, highlight: true), Self.item(2, highlight: true)])
        let account = await launch(server, keep: MemoryFeedKeep())
        await connect(account, unread: 2)
        try await eventually { await account.library.current.items.count == 2 }
        await account.outbox.setOnline(false)
        let held = await account.library.current.items
        let entry = try XCTUnwrap(held.first { $0.id == "item2" })
        await account.library.open(entry)
        var state = await account.library.current
        XCTAssertEqual(state.unread, 1)
        let waiting = await account.outbox.pending()
        XCTAssertEqual(waiting.map(\.kind), [.feedSeen])

        await account.outbox.setOnline(true)
        try await eventually { await account.outbox.pending().isEmpty }
        let writes = await server.writes
        XCTAssertEqual(writes.map(\.route), ["seen"])
        XCTAssertEqual(writes.first?.target, "task:task2")
        XCTAssertEqual(writes.first?.through, Self.cursor(2))
        try await eventually { await account.library.current.items.first { $0.id == "item2" }?.open == false }
        state = await account.library.current
        XCTAssertEqual(state.items.first { $0.id == "item1" }?.open, true, "the computer's answer closed only that entry")
        XCTAssertEqual(state.unread, 1)
    }

    /// Something opened elsewhere (an artifact, a Surface) is seen only
    /// while its entry is open, never twice.
    func testSeeingElsewhereSendsOnlyForAnOpenEntry() async throws {
        let server = FakeFeedServer()
        await server.setHighlights(true)
        await server.seed([Self.item(1, subject: "artifact", id: "a1", open: false, highlight: true), Self.item(2, subject: "surface", id: "s1", highlight: true)])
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

    /// Coming to Activity reads everything: the badge clears at once, one
    /// read-all reaches the computer once online, and what was open as it
    /// showed stays marked new until the person leaves.
    func testEnteringActivityReadsEverythingAndKeepsItNewUntilLeft() async throws {
        let server = FakeFeedServer()
        await server.setHighlights(true)
        await server.seed([Self.item(1, open: false, highlight: true), Self.item(2, highlight: true), Self.item(3, highlight: true), Self.item(4)])
        let account = await launch(server, keep: MemoryFeedKeep())
        await connect(account, unread: 3)
        try await eventually { await account.library.current.items.count == 3 }
        await account.outbox.setOnline(false)
        await account.library.enter()
        var state = await account.library.current
        XCTAssertEqual(state.unread, 0, "the badge clears at once")
        XCTAssertEqual(state.items.filter(state.isUnread).map(\.id), ["item3", "item2"])
        await account.outbox.setOnline(true)
        try await eventually { await account.outbox.pending().isEmpty }
        let writes = await server.writes
        XCTAssertEqual(writes.map(\.route), ["readAll"])
        let open = await server.unread
        XCTAssertEqual(open, 0, "everything, not only what Activity shows")
        state = await account.library.current
        XCTAssertEqual(state.items.filter(\.open), [])
        XCTAssertEqual(state.items.filter(state.isUnread).map(\.id), ["item3", "item2"], "still new while on Activity")
        await account.library.leave()
        state = await account.library.current
        XCTAssertEqual(state.items.filter(state.isUnread), [])
        XCTAssertEqual(state.unread, 0)
    }

    /// What was shown is kept: a launch offline opens on it, and the
    /// seeing that hadn't gone yet is still laid over it.
    func testAKeptFeedOpensOfflineWithItsSeeing() async throws {
        let server = FakeFeedServer()
        await server.setHighlights(true)
        await server.seed([Self.item(1, highlight: true), Self.item(2, highlight: true)])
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
        XCTAssertEqual(state.unread, 1, "the open still on its way counts off")
        let waiting = await second.outbox.pending()
        XCTAssertEqual(waiting.map(\.target), [entry.subject.key])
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

    /// And Highlights, from a computer that keeps them.
    func testHighlightsWorkFromTheStreamsHello() async throws {
        let server = FakeFeedServer()
        await server.setHighlights(true)
        await server.seed([Self.item(1, highlight: true), Self.item(2)])
        let account = await launch(server, keep: MemoryFeedKeep())
        await account.library.opened()
        await account.library.bootstrap(unread: 0, cursor: nil, capabilities: await server.capabilities())
        try await eventually { await account.library.current.items.map(\.id) == ["item1"] }
        let picked = await server.highlightsRead
        XCTAssertEqual(picked, [true])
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

    /// Named again while it is being read (the engine asks on every
    /// change of what the Feed names): still read once.
    func testALookupNamedAgainWhileReadIsReadOnce() async throws {
        let routes = LookupRoutes()
        await routes.hold()
        let lookups = FeedLookups(routes: routes, keep: MemoryFeedKeep())
        var wanted = FeedLookups.Wanted()
        wanted.artifacts = ["a1"]
        await lookups.opened()
        await lookups.want(wanted)
        try await eventually { await routes.held }
        await lookups.want(wanted)
        await lookups.want(wanted)
        await routes.release()
        try await eventually { var held = await lookups.states().makeAsyncIterator(); return await held.next()?.artifacts["a1"] != nil }
        try await Task.sleep(for: .milliseconds(100))
        let asked = await routes.artifacts
        XCTAssertEqual(asked, ["a1"])
    }

    // MARK: Highlights

    /// Highlights holds what the computer picked: a live entry goes by its
    /// `highlight`, one no longer picked leaves, and All shows everything.
    func testHighlightsTakeLiveEntriesByTheirHighlight() async throws {
        let server = FakeFeedServer()
        await server.setHighlights(true)
        await server.seed([Self.item(1, subject: "artifact", highlight: true), Self.item(2, subject: "surface"), Self.item(3, open: false, highlight: true)])
        let account = await launch(server, keep: MemoryFeedKeep())
        await connect(account, unread: 2)
        try await eventually { await account.library.current.items.count == 2 }
        var state = await account.library.current
        XCTAssertEqual(state.items.map(\.id), ["item3", "item1"])

        await account.library.receive(Self.event("feed.item.created", cursor: 9, ["item": Self.json(Self.item(9, subject: "surface"))]))
        await account.library.receive(Self.event("feed.item.created", cursor: 10, ["item": Self.json(Self.item(10, highlight: true))]))
        var unpicked = Self.item(1, subject: "artifact", version: 2)
        unpicked.cursor = Self.cursor(11)
        await account.library.receive(Self.event("feed.item.updated", cursor: 11, ["item": Self.json(unpicked)]))
        state = await account.library.current
        XCTAssertEqual(state.items.map(\.id), ["item10", "item3"], "taken by highlight, let go once not")

        await server.seed([unpicked, Self.item(2, subject: "surface"), Self.item(3, open: false, highlight: true),
                           Self.item(9, subject: "surface"), Self.item(10, highlight: true)])
        await account.library.setFilter(.all)
        state = await account.library.current
        XCTAssertEqual(state.filter, .all)
        XCTAssertEqual(state.items.map(\.id), ["item1", "item10", "item9", "item3", "item2"])
        let picked = await server.highlightsRead
        XCTAssertEqual(picked.last, false)
    }

    /// `feed.highlights.updated` (the tasks followed changed): its count is
    /// the badge, and Highlights is read anew, whole.
    func testHighlightsUpdatedReadsHighlightsAnew() async throws {
        let server = FakeFeedServer()
        await server.setHighlights(true)
        await server.seed([Self.item(1, highlight: true), Self.item(2)])
        let account = await launch(server, keep: MemoryFeedKeep())
        await connect(account, unread: 2)
        try await eventually { await account.library.current.items.map(\.id) == ["item1"] }
        let before = await server.reads.count
        await server.seed([Self.item(1), Self.item(2, highlight: true)])
        await account.library.receive(Self.event("feed.highlights.updated", cursor: 5, ["highlightsUnread": .number(1)]))
        let state = await account.library.current
        XCTAssertEqual(state.items.map(\.id), ["item2"], "what was held is not kept over the new list")
        XCTAssertEqual(state.unread, 1)
        let after = await server.reads.count
        XCTAssertEqual(after, before + 1)
    }

    /// Without `feedHighlights`, Highlights can't be picked, and the event
    /// that would reread it is read past.
    func testWithoutHighlightsAllIsAlone() async throws {
        let server = FakeFeedServer()
        await server.seed([Self.item(1, highlight: true), Self.item(2)])
        let account = await launch(server, keep: MemoryFeedKeep())
        await connect(account, unread: 2)
        try await eventually { await account.library.current.items.count == 2 }
        await account.library.setFilter(.highlights)
        await account.library.receive(Self.event("feed.highlights.updated", cursor: 5, ["highlightsUnread": .number(1)]))
        let state = await account.library.current
        XCTAssertEqual(state.filter, .all)
        XCTAssertEqual(state.items.map(\.id), ["item2", "item1"])
        XCTAssertEqual(state.unread, 0)
        let picked = await server.highlightsRead
        XCTAssertTrue(picked.allSatisfy { !$0 }, "never asks a computer without highlights for them")
    }

    /// The choice and the capabilities are kept: a launch offline opens on
    /// what was picked.
    func testTheFilterIsKeptForThisComputer() async throws {
        let server = FakeFeedServer()
        await server.setHighlights(true)
        await server.setCovers(true)
        await server.seed([Self.item(1, subject: "artifact", highlight: true), Self.item(2, subject: "surface")])
        let keep = MemoryFeedKeep()
        let first = await launch(server, keep: keep)
        await connect(first, unread: 2)
        try await eventually { await first.library.current.covers }
        try await eventually { await first.library.current.items.map(\.id) == ["item1"] }
        await first.library.setFilter(.all)
        try await eventually { await first.library.current.items.map(\.id) == ["item2", "item1"] }
        await first.library.stop()

        await server.setAway(true)
        let second = await launch(server, keep: keep, online: false)
        let state = await second.library.current
        XCTAssertEqual(state.filter, .all)
        XCTAssertTrue(state.highlights)
        XCTAssertTrue(state.covers)
        XCTAssertEqual(state.items.map(\.id), ["item2", "item1"])
    }

    /// A read-all made offline is kept through a relaunch and sent once the
    /// computer is reachable.
    func testAReadAllOfflineGoesAfterARelaunch() async throws {
        let server = FakeFeedServer()
        await server.setHighlights(true)
        await server.seed([Self.item(1, highlight: true), Self.item(2)])
        let storage = MemoryIntentStorage(), keep = MemoryFeedKeep()
        let first = await launch(server, storage: storage, keep: keep)
        await connect(first, unread: 2)
        try await eventually { await first.library.current.items.count == 1 }
        await first.outbox.setOnline(false)
        await server.setAway(true)
        await first.library.enter()
        await first.library.stop()
        await first.outbox.close()

        let second = await launch(server, storage: storage, keep: keep, online: false)
        let badge = await second.library.current.unread
        XCTAssertEqual(badge, 0, "the read-all on its way covers every highlight")
        await server.setAway(false)
        await second.outbox.setOnline(true)
        try await eventually { await second.outbox.pending().isEmpty }
        let writes = await server.writes
        XCTAssertEqual(writes.map(\.route), ["readAll"])
        let open = await server.unread
        XCTAssertEqual(open, 0)
    }

    /// While on Activity, an entry that arrives open is new to the person
    /// and read at once; away from it, nothing is.
    func testAnEntryArrivingOnActivityIsNewAndRead() async throws {
        let server = FakeFeedServer()
        await server.seed([Self.item(1, open: false)])
        let account = await launch(server, keep: MemoryFeedKeep())
        await connect(account, unread: 0)
        try await eventually { await account.library.current.items.count == 1 }
        await account.library.enter()
        try await eventually { await account.outbox.pending().isEmpty }
        let entered = await server.writes.count
        await server.seed([Self.item(1, open: false), Self.item(2)])
        await account.library.receive(Self.event("feed.item.created", cursor: 2, ["item": Self.json(Self.item(2))]))
        var state = await account.library.current
        XCTAssertEqual(state.items.filter(state.isUnread).map(\.id), ["item2"])
        try await eventually { await server.writes.count == entered + 1 }
        let writes = await server.writes
        XCTAssertEqual(writes.last?.route, "readAll")
        await account.library.leave()
        await account.library.receive(Self.event("feed.item.created", cursor: 3, ["item": Self.json(Self.item(3))]))
        state = await account.library.current
        XCTAssertEqual(state.items.filter(state.isUnread), [])
        try await Task.sleep(for: .milliseconds(100))
        let after = await server.writes.count
        XCTAssertEqual(after, entered + 1, "nothing read once left")
    }
}

/// Lookups' routes that hear which artifacts were asked for.
private actor LookupRoutes: FeedLookupRoutes {
    private(set) var artifacts: [String] = []
    /// While holding, each artifact read waits for `release`.
    private var holding = false
    private var waiting: [CheckedContinuation<Void, Never>] = []
    var held: Bool { !waiting.isEmpty }
    func hold() { holding = true }
    func release() { holding = false; waiting.forEach { $0.resume() }; waiting = [] }
    func agent(_ agentId: String) async throws -> AgentWire.Agent { throw URLError(.badServerResponse) }
    func teamUsers(_ ids: [String]) async throws -> [TeamUser] { [] }
    func artifact(_ artifactId: String) async throws -> JSONValue {
        artifacts.append(artifactId)
        if holding { await withCheckedContinuation { waiting.append($0) } }
        return ["id": .string(artifactId), "title": "A"]
    }
    func todo(_ surfaceId: String, _ todoId: String) async throws -> TodoItem { throw URLError(.badServerResponse) }
    func place(_ kind: String, _ id: String) async throws -> JSONValue { throw URLError(.badServerResponse) }
}
