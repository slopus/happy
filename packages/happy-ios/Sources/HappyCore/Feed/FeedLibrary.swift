import Foundation
import HappyWire

/// Where the Feed keeps what it last showed: the engine's checkpoints.
public protocol FeedKeep: Sendable {
    func read(_ key: String) async -> JSONValue?
    func write(_ key: String, _ value: JSONValue) async
}

/// One paired computer's Feed for its person (API.md "Feed", desktop
/// dbc3d4a), kept on the phone (docs/offline-first.md): read from disk
/// first, then the newest page from the computer, then kept current by the
/// `feed.*` events the engine hands it. Entries merge by `id`, the greater
/// `version` winning, newest `cursor` first, so a replayed or late event
/// never moves anything back.
///
/// Activity shows everything on the team (All) or the person's Highlights
/// (`FeedFilter`): the rich previews made in the tasks they follow, which a
/// computer whose health says `feedHighlights` pages on its own
/// (`highlights=true`), placing live entries by their `highlight`. Its
/// count, `highlightsUnread`, is home's badge; nothing else is ever
/// counted. Without `feedHighlights` (a local Happy Agent) Activity is All
/// alone, with no badge. On `feed.highlights.updated` Highlights is read
/// anew.
///
/// Being on Activity reads it (`enter`): every entry closes at once
/// (`feed.readAll`, an intent kept through a relaunch and sent once the
/// computer is reachable), and the entries that were open when they
/// reached the screen stay marked new (`State.isUnread`) until the person
/// leaves (`leave`). Opening a subject elsewhere still closes its entry
/// (`feed.seen`).
///
/// Only a computer whose health says `capabilities.feed` and whose
/// bootstrap carries `feedUnread` has one; older daemons, and guests, show
/// none.
///
/// It holds references only: what an entry is about, who did it and what
/// the change was. What they are called and how they look is the account's
/// own (`FeedDirectory`, the engine's), joined in when the rows are made.
public actor FeedLibrary {
    public struct State: Equatable, Sendable {
        /// Whether this computer keeps a feed for this person; nil until it
        /// has said, on this phone ever.
        public var available: Bool?
        /// What it shows: Highlights by default where the computer keeps
        /// them, else everything.
        public var filter = FeedFilter.all
        /// The computer keeps Highlights (`feedHighlights`), which is what
        /// offers the switch and the badge.
        public var highlights = false
        /// The computer's artifacts carry covers (`artifactCovers`).
        public var covers = false
        /// The entries `filter` shows, newest `cursor` first.
        public var items: [FeedItem] = []
        /// Entries that were open when they reached Activity on this visit:
        /// new to the person until they leave.
        public var fresh: Set<String> = []
        /// The person's open highlights, as this phone shows it: home's
        /// badge. Always 0 without `highlights`.
        public var unread = 0
        /// Older entries `filter` shows exist beyond the last one held.
        public var hasMore = false
        /// Something was read, from disk or the computer.
        public var loaded = false
        public var refreshing = false
        public var loadingMore = false
        /// The last read failed, and why.
        public var error: String?

        public init() {}

        /// Whether `item` shows as new to the person.
        public func isUnread(_ item: FeedItem) -> Bool { fresh.contains(item.id) }
    }

    /// The checkpoint it is kept under, in the account's `direct.sqlite`.
    public static let resource = "feed"
    /// One read's page.
    static let page = 50
    /// The most entries kept on disk, per list.
    static let keptLimit = 200

    /// One list as the computer pages it.
    struct Lane {
        var held: [FeedItem] = []
        var hasMore = false
        /// What it holds may no longer be its list: the next read replaces it whole.
        var anew = false
    }

    private let routes: FeedRoutes
    private let outbox: IntentOutbox
    private let keep: FeedKeep
    private let now: @Sendable () -> Double
    private var state = State()
    private var listeners: [UUID: AsyncStream<State>.Continuation] = [:]
    /// Everything on the team.
    private var everything = Lane()
    /// The person's highlights, as the computer filters them.
    private var picked = Lane()
    /// Every open entry, and the open highlights, as the computer last said.
    private var serverUnread = 0
    private var serverHighlights = 0
    /// The person's own pick; nil for the default.
    private var chosen: FeedFilter?
    /// What health said of highlights and covers, kept from the last time.
    private var keepsHighlights = false
    private var covers: Bool?
    /// The event cursor `serverHighlights` is as of; an older one is ignored.
    private var unreadCursor: String?
    /// What health said of the Feed on this connection, and whether the
    /// last bootstrap carried a count.
    private var capable: Bool?
    private var counted: Bool?
    private var pending: [Intent] = []
    private var live = false
    private var started = false
    /// The person is on Activity.
    private var visiting = false
    private var fresh: Set<String> = []
    private var following: [Task<Void, Never>] = []
    private var reading: Task<Void, Never>?
    private var again = false
    private var lastKept: JSONValue?

    public init(routes: FeedRoutes, outbox: IntentOutbox, keep: FeedKeep,
                now: @escaping @Sendable () -> Double = { (Date().timeIntervalSince1970 * 1000).rounded(.down) }) {
        self.routes = routes
        self.outbox = outbox
        self.keep = keep
        self.now = now
    }

    /// The state now and after every change.
    public func states() -> AsyncStream<State> {
        let id = UUID()
        let (stream, continuation) = AsyncStream.makeStream(of: State.self, bufferingPolicy: .bufferingNewest(1))
        listeners[id] = continuation
        continuation.yield(state)
        continuation.onTermination = { [weak self] _ in Task { await self?.unlisten(id) } }
        return stream
    }

    private func unlisten(_ id: UUID) { listeners[id] = nil }

    public var current: State { state }

    // MARK: Lifecycle

    /// What was kept, and this phone's seeing still on its way. Once.
    public func start() async {
        guard !started else { return }
        started = true
        #if DEBUG
        dispatchPrecondition(condition: .notOnQueue(.main))
        #endif
        if let kept = await keep.read(Self.resource) {
            lastKept = kept
            state.available = kept["available"]?.boolValue
            everything.held = Self.decode(kept["items"])
            everything.hasMore = kept["hasMore"]?.boolValue ?? false
            picked.held = Self.decode(kept["highlightItems"])
            picked.hasMore = kept["highlightsHasMore"]?.boolValue ?? false
            serverUnread = max(0, Int(kept["unread"]?.numberValue ?? 0))
            serverHighlights = max(0, Int(kept["highlightsUnread"]?.numberValue ?? 0))
            unreadCursor = kept["unreadCursor"]?.stringValue
            chosen = kept["filter"]?.stringValue.flatMap(FeedFilter.init(rawValue:))
            keepsHighlights = kept["keepsHighlights"]?.boolValue ?? false
            covers = kept["covers"]?.boolValue
            state.loaded = true
        }
        pending = await outbox.pending().filter(\.kind.isFeed)
        let outbox = outbox
        following.append(Task { [weak self] in
            for await list in await outbox.changes() { await self?.intentsChanged(list) }
        })
        // What was kept shows at once, with this phone's seeing over it.
        await commit()
    }

    public func stop() {
        for task in following { task.cancel() }
        following = []
        reading?.cancel(); reading = nil
        live = false
        for listener in listeners.values { listener.finish() }
        listeners = [:]
    }

    /// The bootstrap was read: its `feedUnread` (nil from a daemon or for
    /// a person without a feed), as of its event `cursor`, and what its
    /// `health` says of the Feed. That count is every entry's, never the
    /// highlights', so it only says there is a feed.
    public func bootstrap(unread: Int?, highlights: Int? = nil, cursor: String?, capabilities: FeedCapabilities) async {
        counted = unread != nil || highlights != nil
        if counted == true {
            // The sidebar supplies just the badge. Leave the all-entries
            // count to the Feed's own first page in that case.
            setUnread(FeedUnread(unread: unread ?? serverUnread, highlights: highlights), cursor: cursor)
        }
        capable = capabilities.feed
        covers = capabilities.covers
        keepsHighlights = capabilities.highlights
        if !capabilities.highlights {
            picked = Lane()
            serverHighlights = 0
        }
        await settleAvailability()
        await commit()
        readFirstPage()
    }

    /// A fresh stream from `cursor`: counts as of a cursor it sorts below
    /// are of a journal whose cursors went back, and no longer stand over
    /// the new one's (`HelloCursors`).
    public func streamFresh(at cursor: String?) {
        if let cursor, let held = unreadCursor, cursor < held { unreadCursor = nil }
    }

    /// The stream said hello: what the person does reads from now.
    public func opened() {
        live = true
        readFirstPage()
    }

    /// Nothing kept, once both the stream and the bootstrap say there is a
    /// feed, whichever said it second: its first page, at once. Later
    /// pages come with home (`connected`).
    private func readFirstPage() {
        guard live, state.available == true, !state.loaded, reading == nil else { return }
        // Taken now, so the other event finds it under way: one read.
        reading = Task {
            await readFirst()
            reading = nil
            if again {
                again = false
                await refresh()
            }
        }
    }

    /// Home was verified on a new connection: the newest page is read, and
    /// the engine's next stage waits for it.
    public func connected() async {
        live = true
        await refresh()
    }

    /// The stream went away: reads under way stop.
    public func disconnected() {
        live = false
        reading?.cancel(); reading = nil
        again = false
        if state.refreshing || state.loadingMore {
            state.refreshing = false
            state.loadingMore = false
            publish()
        }
    }

    /// A feed both health and the bootstrap vouch for; either saying no
    /// takes it away, with what was kept of it.
    private func settleAvailability() async {
        let next: Bool?
        if capable == false || counted == false { next = false }
        else if capable == true && counted == true { next = true }
        else { next = state.available }
        guard next != state.available else { return }
        state.available = next
        if next == false {
            everything = Lane()
            picked = Lane()
            serverUnread = 0
            serverHighlights = 0
            unreadCursor = nil
            state.error = nil
        }
    }

    /// What Activity shows: the person's pick where the computer keeps
    /// Highlights, Highlights without one; All elsewhere.
    private var shownFilter: FeedFilter { keepsHighlights ? chosen ?? .highlights : .all }

    // MARK: Visiting

    /// The person came to Activity: everything reads at once, and what was
    /// open as it showed stays marked new until they `leave`. While they
    /// stay, entries that arrive open are read too.
    public func enter() async {
        visiting = true
        fresh = Set((everything.held + picked.held).filter(\.open).map(\.id))
        await readAllHere()
        await refresh()
    }

    /// The person left Activity: nothing is marked new any more.
    public func leave() async {
        visiting = false
        fresh = []
        await commit()
    }

    /// While on Activity, `items` that arrived open are new to the person;
    /// true when any is, which a read-all then closes.
    private func arrived(_ items: [FeedItem]) -> Bool {
        guard visiting else { return false }
        let open = items.filter(\.open)
        fresh.formUnion(open.map(\.id))
        return !open.isEmpty
    }

    private func readAllHere() async {
        guard state.available == true else { return }
        _ = try? await outbox.enqueue(.feedReadAll, target: "all", value: .object([:]))
        // The outbox publishes the change; this shows it without waiting.
        pending = await outbox.pending().filter(\.kind.isFeed)
        await commit()
    }

    // MARK: Reading

    /// Reads the newest page of what Activity shows and lays it over what
    /// is held: entries newer than its last one are exactly the page, older
    /// ones already read stay, so a person scrolled down keeps their place.
    /// One under way is followed by one more.
    public func refresh() async {
        guard state.available == true else { return }
        if let reading {
            again = true
            await reading.value
            return
        }
        let task = Task { await self.readFirst() }
        reading = task
        await task.value
        reading = nil
        if again {
            again = false
            await refresh()
        }
    }

    private func readFirst() async {
        state.refreshing = true
        publish()
        defer { state.refreshing = false; publish() }
        let highlights = shownFilter == .highlights
        let page: FeedPage
        do {
            page = try await routes.feed(before: nil, limit: Self.page, highlights: highlights)
        } catch AgentClientError.status(404, _, _) where !highlights {
            // No feed for this person after all (a guest, an older daemon).
            capable = false
            await settleAvailability()
            await commit()
            return
        } catch {
            guard !Task.isCancelled, !(error is CancellationError) else { return }
            state.error = Store.describe(error)
            return
        }
        guard !Task.isCancelled else { return }
        if highlights {
            picked = Self.laid(page, over: picked.anew ? Lane() : picked)
        } else {
            everything = Self.laid(page, over: everything)
        }
        state.error = nil
        state.loaded = true
        setUnread(page.counts, cursor: page.cursor)
        if arrived(page.items) { await readAllHere() } else { await commit() }
    }

    /// `page`, the newest, laid over `lane`: entries newer than its last
    /// one are exactly the page, older ones already read stay, so a person
    /// scrolled down keeps their place.
    nonisolated static func laid(_ page: FeedPage, over lane: Lane) -> Lane {
        let floor = page.items.last?.cursor
        let ids = Set(page.items.map(\.id))
        let older = floor == nil || !page.hasMore ? [] : lane.held.filter { $0.cursor < floor! && !ids.contains($0.id) }
        let olderIds = Set(older.map(\.id))
        let items = upsert(lane.held.filter { ids.contains($0.id) || olderIds.contains($0.id) }, page.items, hasMore: false)
        return Lane(held: items, hasMore: older.isEmpty ? page.hasMore : lane.hasMore)
    }

    /// Reads the page older than the last entry shown.
    public func loadMore() async {
        let highlights = shownFilter == .highlights
        let lane = highlights ? picked : everything
        guard live, state.available == true, lane.hasMore, !state.loadingMore, let last = lane.held.last else { return }
        state.loadingMore = true
        publish()
        defer { state.loadingMore = false; publish() }
        do {
            let page = try await routes.feed(before: last.cursor, limit: Self.page, highlights: highlights)
            let next = Lane(held: Self.appended(page, to: lane.held), hasMore: page.hasMore)
            if highlights { picked = next } else { everything = next }
            state.error = nil
            if arrived(page.items) { await readAllHere() } else { await commit() }
        } catch {
            guard !(error is CancellationError) else { return }
            state.error = Store.describe(error)
        }
    }

    nonisolated static func appended(_ page: FeedPage, to current: [FeedItem]) -> [FeedItem] {
        var merged = current
        let ids = Set(merged.map(\.id))
        merged += page.items.filter { !ids.contains($0.id) }
        return upsert(merged.sorted(by: newestFirst), page.items, hasMore: false)
    }

    // MARK: Filter

    /// Shows Highlights or everything, and keeps the choice for this
    /// computer; the list picked reads its newest page.
    public func setFilter(_ next: FeedFilter) async {
        guard keepsHighlights, next != shownFilter else { return }
        chosen = next
        await commit()
        guard state.available == true, live else { return }
        await refresh()
    }

    /// One `feed.*` event, in stream order.
    public func receive(_ event: JSONValue) async {
        guard let type = event["type"]?.stringValue, let payload = event["payload"] else { return }
        var reread = false
        switch type {
        case "feed.item.created", "feed.item.updated":
            guard state.available != false, let item = Self.decode(.array([payload["item"] ?? .null])).first else { return }
            take([item], live: true)
            if arrived([item]) { await readAllHere(); return }
        case "feed.item.removed":
            guard let id = payload["itemId"]?.stringValue else { return }
            everything.held.removeAll { $0.id == id }
            picked.held.removeAll { $0.id == id }
        case "feed.unread.updated":
            guard let unread = payload["unread"]?.numberValue else { return }
            setUnread(FeedUnread(unread: Int(unread), highlights: payload["highlightsUnread"]?.numberValue.map { Int($0) }), cursor: event["cursor"]?.stringValue)
        case "feed.highlights.updated":
            guard keepsHighlights else { return }
            if let count = payload["highlightsUnread"]?.numberValue {
                setUnread(FeedUnread(unread: serverUnread, highlights: Int(count)), cursor: event["cursor"]?.stringValue)
            }
            // The tasks followed changed: what is held may no longer be the person's highlights.
            picked.anew = true
            reread = live && shownFilter == .highlights
        default:
            return
        }
        await commit()
        if reread { await refresh() }
    }

    /// Entries the computer sent, as a greater version of what is held;
    /// Highlights takes those its `highlight` names and lets go of those it
    /// no longer does. A live event leaves an entry older than a list's end
    /// for paging to bring.
    private func take(_ items: [FeedItem], live: Bool) {
        everything.held = Self.upsert(everything.held, items, hasMore: live && everything.hasMore)
        guard keepsHighlights else { return }
        let gone = Set(items.filter { !$0.highlight }.map(\.id))
        if !gone.isEmpty { picked.held.removeAll { gone.contains($0.id) } }
        picked.held = Self.upsert(picked.held, items.filter(\.highlight), hasMore: live && picked.hasMore)
    }

    // MARK: Seeing

    /// The person opened `item` from the feed: its subject is seen through
    /// the change it showed, so a newer one keeps it open.
    public func open(_ item: FeedItem) async {
        guard state.available == true, item.open, !covered(item), !item.version.isEmpty else { return }
        await enqueueSeen(item.subject, through: item.cursor)
    }

    /// The person opened `subject` elsewhere (an artifact, a Surface): its
    /// open entry closes, whatever it holds. Nothing is sent to a computer
    /// without a feed, nor while nothing is open or its entry, held here,
    /// is already seen.
    public func seen(_ subject: FeedSubject) async {
        guard state.available == true, serverUnread > 0 else { return }
        if let entry = (everything.held + picked.held).first(where: { $0.subject == subject }), !entry.open || covered(entry) { return }
        await enqueueSeen(subject, through: nil)
    }

    private func enqueueSeen(_ subject: FeedSubject, through: String?) async {
        var value: [String: JSONValue] = ["type": .string(subject.type), "id": .string(subject.id)]
        if let through { value["through"] = .string(through) }
        _ = try? await outbox.enqueue(.feedSeen, target: subject.key, value: .object(value))
        // The outbox publishes the change; this shows it without waiting.
        pending = await outbox.pending().filter(\.kind.isFeed)
        await commit()
    }

    private func intentsChanged(_ list: [Intent]) async {
        let next = list.filter(\.kind.isFeed)
        guard next != pending else { return }
        pending = next
        await commit()
    }

    /// Sends one of the Feed's intents: the computer's answer closes the
    /// held copies at once. Gone (an older daemon's `404`) counts as done;
    /// any other 4xx but 408 and 429 is a refusal.
    public func deliver(_ intent: Intent) async throws {
        do {
            switch intent.kind {
            case .feedSeen:
                guard let type = intent.value["type"]?.stringValue, let id = intent.value["id"]?.stringValue else { return }
                let answer = try await routes.markFeedSeen(FeedSubject(type: type, id: id), through: intent.value["through"]?.stringValue, mutationId: intent.id)
                take(answer.items, live: false)
                setUnread(answer.counts, cursor: nil)
            case .feedReadAll:
                let unread = try await routes.markFeedReadAll()
                // Every entry held is now closed, whether or not its own
                // event has come; a later change arrives with a greater version.
                let at = now()
                func close(_ items: [FeedItem]) -> [FeedItem] {
                    items.map { item in
                        guard item.open else { return item }
                        var item = item
                        item.seenAt = at
                        return item
                    }
                }
                everything.held = close(everything.held)
                picked.held = close(picked.held)
                setUnread(unread, cursor: nil)
            default:
                return
            }
        } catch AgentClientError.status(404, _, _) {
            return
        } catch let error as AgentClientError {
            if let status = error.status, (400..<500).contains(status), status != 408, status != 429 {
                throw IntentRefusal(Store.describe(error))
            }
            throw error
        }
        await commit()
    }

    // MARK: State

    /// The computer's counts, newest by event cursor; one without
    /// highlights leaves theirs as it was.
    private func setUnread(_ value: FeedUnread, cursor: String?) {
        guard let highlights = value.highlights else {
            serverUnread = value.unread
            return
        }
        if let cursor {
            if let held = unreadCursor, cursor < held { return }
            unreadCursor = cursor
        }
        serverUnread = value.unread
        serverHighlights = highlights
    }

    /// Whether this phone's seeing, still on its way, covers `item`.
    private func covered(_ item: FeedItem) -> Bool {
        guard item.open else { return false }
        for intent in pending {
            switch intent.kind {
            case .feedReadAll:
                return true
            case .feedSeen where intent.target == item.subject.key:
                if intent.value["through"]?.stringValue.map({ item.cursor <= $0 }) ?? true { return true }
            default:
                continue
            }
        }
        return false
    }

    /// Lays this phone's seeing over what is held, shows it, and writes it
    /// down when what is kept changed.
    private func commit() async {
        let available = state.available == true
        let filter = shownFilter
        let lane = filter == .highlights ? picked : everything
        state.filter = filter
        state.highlights = keepsHighlights
        state.covers = covers == true
        state.items = available ? lane.held : []
        state.hasMore = available && lane.hasMore
        state.fresh = visiting ? fresh : []
        // The badge less this phone's seeing still on its way: a read-all covers every highlight.
        let seen: Int
        if pending.contains(where: { $0.kind == .feedReadAll }) { seen = serverHighlights }
        else { seen = Set((everything.held + picked.held).filter { $0.highlight && covered($0) }.map(\.id)).count }
        state.unread = available && keepsHighlights ? max(0, serverHighlights - seen) : 0
        publish()
        await save()
    }

    private func save() async {
        func items(_ list: [FeedItem]) -> JSONValue {
            (try? JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(Array(list.prefix(Self.keptLimit))))) ?? .array([])
        }
        var object: [String: JSONValue] = [
            "items": items(everything.held),
            "hasMore": .bool(everything.hasMore || everything.held.count > Self.keptLimit),
            "unread": .number(Double(serverUnread)),
            "highlightsUnread": .number(Double(serverHighlights)),
            "keepsHighlights": .bool(keepsHighlights),
        ]
        if keepsHighlights {
            object["highlightItems"] = items(picked.held)
            object["highlightsHasMore"] = .bool(picked.hasMore || picked.held.count > Self.keptLimit)
        }
        if let available = state.available { object["available"] = .bool(available) }
        if let chosen { object["filter"] = .string(chosen.rawValue) }
        if let covers { object["covers"] = .bool(covers) }
        if let unreadCursor { object["unreadCursor"] = .string(unreadCursor) }
        let value = JSONValue.object(object)
        // A change that changed nothing kept writes nothing.
        guard value != lastKept else { return }
        lastKept = value
        await keep.write(Self.resource, value)
    }

    private func publish() {
        for listener in listeners.values { listener.yield(state) }
    }

    // MARK: Merging

    /// Newest change first. Cursors are UUIDv7s, which sort as text.
    nonisolated static func newestFirst(_ a: FeedItem, _ b: FeedItem) -> Bool {
        a.cursor != b.cursor ? a.cursor > b.cursor : a.id < b.id
    }

    /// `incoming` taken into `current`: the greater `version` of each entry
    /// wins, and with `hasMore` an entry older than the last one held is
    /// left for paging to bring, so the list never has a gap. Unchanged
    /// entries stay as they are.
    nonisolated static func upsert(_ current: [FeedItem], _ incoming: [FeedItem], hasMore: Bool) -> [FeedItem] {
        guard !incoming.isEmpty else { return current }
        var byId = Dictionary(current.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let tail = current.last?.cursor
        var changed = false
        for item in incoming {
            if let held = byId[item.id], held.version >= item.version { continue }
            if byId[item.id] == nil, hasMore, let tail, item.cursor < tail { continue }
            byId[item.id] = item
            changed = true
        }
        return changed ? byId.values.sorted(by: newestFirst) : current
    }

    nonisolated static func decode(_ value: JSONValue?) -> [FeedItem] {
        guard let value, let data = try? JSONEncoder().encode(value) else { return [] }
        return ((try? JSONDecoder().decode([Lossy<FeedItem>].self, from: data)) ?? []).compactMap(\.value)
    }
}

/// The engine's seam to its Feed, made with the engine before the library,
/// like `TodoDelivery`.
final class FeedDelivery: @unchecked Sendable {
    /// Set once, as the engine finishes its init.
    weak var library: FeedLibrary?

    func deliver(_ intent: Intent) async throws {
        guard let library else { throw CancellationError() }
        try await library.deliver(intent)
    }
}
