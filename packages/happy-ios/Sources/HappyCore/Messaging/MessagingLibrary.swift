import Foundation
import HappyWire

/// What the messaging list is kept in between launches.
public protocol MessagingKeep: Sendable {
    func read(_ key: String) async -> JSONValue?
    func write(_ key: String, _ value: JSONValue) async
}

/// The routes the messaging list and its channels use, so tests and the
/// harness can stand in for a server.
public protocol MessagingRoutes: Sendable {
    func joinedChannels() async throws -> MessagingWire.ChannelList
    func browseChannels() async throws -> [MessagingWire.Channel]
    func channel(_ id: String) async throws -> AgentClient.ChannelDetail
    func createChannel(name: String, topic: String, visibility: MessagingWire.Channel.Visibility, userIds: [String], mutationId: String) async throws -> MessagingWire.JoinedChannel
    func updateChannel(_ id: String, _ change: AgentClient.ChannelChange, version: String, mutationId: String) async throws -> MessagingWire.Channel
    func channelMembers(_ id: String) async throws -> [MessagingWire.Member]
    func addChannelMembers(_ id: String, userIds: [String], mutationId: String) async throws -> [MessagingWire.Member]
    func removeChannelMember(_ id: String, userId: String) async throws
    func joinChannel(_ id: String) async throws -> MessagingWire.JoinedChannel
    func leaveChannel(_ id: String) async throws
    func setChannelNotify(_ id: String, _ notify: MessagingWire.NotifyChoice) async throws -> MessagingWire.Membership
    func setChannelHidden(_ id: String, _ hidden: Bool) async throws -> MessagingWire.Membership
    func openDM(userIds: [String]) async throws -> MessagingWire.JoinedChannel
    func channelMessages(_ id: String, beforeSeq: Int?, afterSeq: Int?, limit: Int) async throws -> MessagingWire.MessagePage
    func channelMessages(_ id: String, aroundId: String, limit: Int) async throws -> MessagingWire.MessagePage
    func channelReact(_ channelId: String, messageId: String, emoji: String, on: Bool) async throws -> ReactionsAnswer
    func channelReactions(_ channelId: String, messageId: String) async throws -> ReactionsAnswer
    func postMessage(_ channelId: String, id: String, text: String, mentions: [String], mentionsChannel: Bool, attachments: [MessagingWire.AttachmentRef], replyToId: String?, mutationId: String) async throws -> MessagingWire.MessageAnswer
    func forwardMessage(_ source: MessagingWire.ForwardSource, to channelId: String, id: String, mutationId: String) async throws -> MessagingWire.MessageAnswer
    func postSticker(_ channelId: String, id: String, stickerId: String, replyToId: String?, mutationId: String) async throws -> MessagingWire.MessageAnswer
    func uploadMessagingFile(_ channelId: String, file: MessagingDraftFile, progress: @escaping @Sendable (Double) -> Void) async throws -> MessagingWire.File
    func uploadMessagingPoster(_ channelId: String, file: MessagingDraftFile, digest: String) async throws -> MessagingWire.File
    func editMessage(_ channelId: String, messageId: String, text: String, mentions: [String], version: String, mutationId: String) async throws -> MessagingWire.MessageAnswer
    func deleteMessage(_ channelId: String, messageId: String, version: String) async throws -> MessagingWire.MessageAnswer
    func markChannelRead(_ id: String, seq: Int) async throws -> MessagingWire.ReadState
    func markChannelUnread(_ id: String, seq: Int?) async throws -> MessagingWire.ReadState
    func teamUsers(_ ids: [String]) async throws -> [TeamUser]
    func channelAgent(_ id: String) async throws -> String?
    func channelMentionsOffered() async throws -> Bool
}

extension AgentClient: MessagingRoutes {}

/// The channels and DMs the person is in on a Happy Cloud server, kept
/// on the phone and followed while the account is: read when it starts and
/// again whenever the stream says something was missed; `messaging.*`
/// events laid over it in between, as hints, with what can't be applied
/// read again. Shown at once from what was kept last launch. Actions the
/// person takes show at once and are sent; what the server answers wins.
/// Off the main thread.
public actor MessagingLibrary {
    public struct State: Equatable, Sendable {
        /// Something to show: kept from last time or read.
        public var loaded = false
        /// False on a server without messaging (a `404` on the list): home
        /// lists no sections.
        public var available = false
        public var channels: [MessagingWire.JoinedChannel] = []
        /// The last read failed; what shows is what was kept.
        public var failed = false
        /// Everyone the rows and transcripts name, by ID.
        public var people: [String: TeamUser] = [:]
        /// Every public channel on the server, as last read (`browse`,
        /// `readPublic`), joined or not: what a `#` offers after the joined
        /// ones, and what names a channel link. Kept while the app runs,
        /// not between launches.
        public var browsed: [MessagingWire.Channel] = []

        public init() {}

        public func joined(_ id: String) -> MessagingWire.JoinedChannel? { channels.first { $0.id == id } }

        /// Names by ID, for the rules.
        public var names: [String: String] { people.mapValues(\.name) }
    }

    static let resource = "messaging.channels"

    private let routes: any MessagingRoutes
    private let keep: (any MessagingKeep)?
    public nonisolated let attachmentDirectory: URL
    private var state = State()
    private var listeners: [UUID: AsyncStream<State>.Continuation] = [:]
    private var running = false
    private var reading = false
    private var awaitingHome = false
    private var readAgain = false
    private var listCursor: String?
    private var heldEvents: [(JSONValue, String?)] = []
    private var channelReads: Set<String> = []
    private var readChannelAgain: Set<String> = []
    private var peopleAsked: Set<String> = []
    /// The public channels' read in flight, and when the last one ended.
    private var publicRead: Task<Void, Never>?
    private var publicReadAt: Date?
    /// Who the person is: their own messages aren't unread.
    public private(set) var me: String?
    private nonisolated let feeds = FeedRegistry()
    private nonisolated let published = Published()
    private var queuedChannels: Set<String> = []
    private var queueSave: Task<Void, Never>?
    private var online = false
    private var keptRead = false

    /// The state as listeners last had it, for `latest`.
    private final class Published: @unchecked Sendable {
        private let lock = NSLock()
        private var state = State()

        var value: State {
            get { lock.withLock { state } }
            set { lock.withLock { state = newValue } }
        }
    }

    /// A screen can get the account's one feed per channel synchronously;
    /// every read, write, and observation of its content is on the feed actor.
    private final class FeedRegistry: @unchecked Sendable {
        private let lock = NSLock()
        private var entries: [String: ChannelFeed] = [:]

        func feed(_ id: String, make: () -> ChannelFeed) -> ChannelFeed {
            lock.withLock {
                if let entry = entries[id] { return entry }
                let entry = make()
                entries[id] = entry
                return entry
            }
        }

        func existing(_ id: String) -> ChannelFeed? { lock.withLock { entries[id] } }
        var all: [ChannelFeed] { lock.withLock { Array(entries.values) } }
    }

    public init(routes: any MessagingRoutes, keep: (any MessagingKeep)?, attachmentDirectory: URL? = nil) {
        self.routes = routes
        self.keep = keep
        self.attachmentDirectory = attachmentDirectory ?? FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
    }

    public var routesForScreens: any MessagingRoutes { routes }

    /// The state last published, read without waiting: what a screen shows
    /// on its first frame, before `states()` first answers it.
    public nonisolated var latest: State { published.value }

    public func states() -> AsyncStream<State> {
        let id = UUID()
        let (stream, continuation) = AsyncStream.makeStream(of: State.self, bufferingPolicy: .bufferingNewest(1))
        listeners[id] = continuation
        continuation.yield(state)
        continuation.onTermination = { [weak self] _ in Task { await self?.unlisten(id) } }
        return stream
    }

    public var current: State { state }

    private func unlisten(_ id: UUID) { listeners[id] = nil }

    private func publish() {
        published.value = state
        for listener in listeners.values { listener.yield(state) }
    }

    /// The person signed in, and the team members already known.
    public func identify(_ me: String?, people: [String: TeamUser]) {
        var changed = false
        if me != self.me { self.me = me; changed = true }
        for (id, user) in people where state.people[id] != user {
            state.people[id] = user
            changed = true
        }
        if changed { publish() }
    }

    /// Follows the stream's messaging events and reads the list; shows
    /// what was kept first.
    public func start(awaitingHome: Bool = false) async {
        guard !running else { return }
        running = true
        self.awaitingHome = awaitingHome
        if !keptRead, let keep, let kept = await keep.read(Self.resource),
           let list = try? JSONDecoder().decode([MessagingWire.JoinedChannel].self, from: JSONEncoder().encode(kept)) {
            keptRead = true
            if !state.loaded {
                state.channels = MessagingRules.sorted(list)
                state.loaded = true
                state.available = true
                publish()
            }
        }
        keptRead = true
        if let keep, let queued = await keep.read("messaging.outbox")?.arrayValue {
            queuedChannels.formUnion(queued.compactMap(\.stringValue))
            for id in queuedChannels {
                let feed = feed(for: id)
                Task { await feed.start(); await feed.setOnline(self.online) }
            }
        }
        if !awaitingHome { load() }
    }

    /// The same list as `joinedChannels`, at the initial home cursor.
    /// Replay events through the regular list reader in either case.
    func initialList(_ page: MessagingWire.ChannelList?) {
        guard awaitingHome else { return }
        awaitingHome = false
        guard let page else { load(); return }
        landed(.success(page))
        // The compact list can omit lastMessage. The share picker needs
        // those previews. One read fills any missing after the disk merge.
        if !reading, state.channels.contains(where: { $0.channel.lastSeq > 0 && $0.lastMessage == nil }) { load() }
    }

    public func stop() {
        running = false
        heldEvents = []
    }

    public func finish() async {
        stop()
        await setOnline(false)
        for listener in listeners.values { listener.finish() }
        listeners = [:]
    }

    /// The list read again, and every open channel caught up.
    public func resync(listCovered: Bool = false) async {
        guard running else { return }
        if !awaitingHome, !listCovered {
            listCursor = nil
            load()
        }
        // The people a failed read left unnamed are asked again.
        askPeople()
        for feed in feeds.all { await feed.resync() }
    }

    public func setOnline(_ online: Bool) async {
        self.online = online
        for feed in feeds.all { await feed.setOnline(online) }
    }

    func isOnline() -> Bool { online }

    func keepQueuedChannel(_ id: String, pending: Bool) async {
        guard let keep, queuedChannels.contains(id) != pending else { return }
        if pending { queuedChannels.insert(id) } else { queuedChannels.remove(id) }
        let value: JSONValue = .array(queuedChannels.sorted().map(JSONValue.string))
        let previous = queueSave
        let next = Task { await previous?.value; await keep.write("messaging.outbox", value) }
        queueSave = next
        await next.value
    }

    // MARK: Reading

    func load() {
        guard running else { return }
        guard !awaitingHome else { readAgain = true; return }
        guard !reading else { readAgain = true; return }
        reading = true
        let routes = routes
        Task {
            let result: Result<MessagingWire.ChannelList, Error>
            do { result = .success(try await routes.joinedChannels()) } catch { result = .failure(error) }
            self.landed(result)
        }
    }

    private func landed(_ result: Result<MessagingWire.ChannelList, Error>) {
        guard running else { reading = false; return }
        let before = state
        var shouldSave = false
        switch result {
        case .success(let page):
            listCursor = page.cursor
            let previous = Dictionary(before.channels.map { ($0.id, $0) }, uniquingKeysWith: { _, last in last })
            state.channels = MessagingRules.sorted(page.channels.map { joined in
                let merged = MessagingRules.snapshot(joined, over: previous[joined.id])
                if merged.read.lastSeq > joined.read.lastSeq { readChannel(joined.id) }
                return merged
            })
            state.available = true
            state.failed = false
            state.loaded = true
            shouldSave = true
        case .failure(AgentClientError.status(404, _, _)):
            // A server without messaging: nothing is listed, nothing kept.
            state.available = false
            state.channels = []
            state.loaded = true
        case .failure(let error) where AccountFeatures.refused(error):
            state.available = false
            state.channels = []
            state.loaded = true
        case .failure:
            state.failed = true
        }
        let events = heldEvents
        heldEvents = []
        for (event, cursor) in events where applyToList(event, cursor: cursor) { shouldSave = true }
        reading = false
        if shouldSave && state.channels != before.channels { save() }
        askPeople()
        if state != before { publish() }
        if readAgain { readAgain = false; load() }
    }

    private func save() {
        guard let keep, let value = try? JSONValue.decode(JSONEncoder().encode(state.channels)) else { return }
        Task { await keep.write(Self.resource, value) }
    }

    /// One channel read again, for an event the list can't apply alone.
    private func readChannel(_ id: String) {
        guard channelReads.insert(id).inserted else { readChannelAgain.insert(id); return }
        let routes = routes
        let before = state.joined(id)?.membership
        Task {
            let detail = try? await routes.channel(id)
            self.landedChannel(id, detail, before: before)
        }
    }

    private func landedChannel(_ id: String, _ detail: AgentClient.ChannelDetail?, before: MessagingWire.Membership?) {
        channelReads.remove(id)
        if readChannelAgain.remove(id) != nil { readChannel(id) }
        guard let detail else { return }
        // Membership has no version. A live update (including removal) that
        // crossed this request takes precedence over its snapshot.
        let current = state.joined(id)?.membership
        if let membership = detail.membership, let read = detail.read, detail.channel.archivedAt == nil {
            guard let latest = current == before ? membership : current else { return }
            adopt(MessagingWire.JoinedChannel(channel: detail.channel, membership: latest, read: read))
        } else if current == before, let index = state.channels.firstIndex(where: { $0.id == id }) {
            state.channels.remove(at: index)
            save()
            publish()
        }
    }

    /// A channel the person is in, as the server just said: in its place.
    func adopt(_ joined: MessagingWire.JoinedChannel) {
        var list = state.channels.filter { $0.id != joined.id }
        list.append(MessagingRules.snapshot(joined, over: state.joined(joined.id)))
        let sorted = MessagingRules.sorted(list)
        guard sorted != state.channels else { return }
        state.channels = sorted
        state.available = true
        state.loaded = true
        askPeople()
        save()
        publish()
    }

    /// Names for the people the DMs are with, read once each.
    private func askPeople() {
        let wanted = Set(state.channels.flatMap { $0.channel.dmUserIds ?? [] })
        requestPeople(Array(wanted))
    }

    /// People the screens name (members, authors) read when not known yet,
    /// a batch of at most 100 at a time. A batch that fails is forgotten,
    /// and asked again by the next ask or resync: never left unnamed.
    public func requestPeople(_ ids: [String]) {
        let missing = Array(Set(ids.filter { state.people[$0] == nil && !peopleAsked.contains($0) }))
        guard !missing.isEmpty else { return }
        peopleAsked.formUnion(missing)
        let routes = routes
        Task {
            var users: [TeamUser] = []
            var failed: [String] = []
            for start in stride(from: 0, to: missing.count, by: 100) {
                let batch = Array(missing[start..<min(start + 100, missing.count)])
                do { users += try await routes.teamUsers(batch) }
                catch { failed += batch }
            }
            self.learned(users, failed: failed)
        }
    }

    private func learned(_ users: [TeamUser], failed: [String]) {
        peopleAsked.subtract(failed)
        var changed = false
        for user in users where state.people[user.id] != user {
            state.people[user.id] = user
            changed = true
        }
        if changed { publish() }
    }

    // MARK: Events

    /// Posted on the main queue with the channel's ID (`object`) when
    /// another person's message should ring (`MessagingRules.chimes`).
    public static let chimed = Notification.Name("MessagingLibrary.chimed")

    public func receive(_ envelope: JSONValue, cursor: String?) async {
        guard running else { return }
        if let channelId = MessagingRules.chimes(envelope, in: state.channels, me: me, now: Date().timeIntervalSince1970 * 1000) {
            DispatchQueue.main.async { NotificationCenter.default.post(name: Self.chimed, object: channelId) }
        }
        if reading || awaitingHome {
            heldEvents.append((envelope, cursor))
        } else if applyToList(envelope, cursor: cursor) {
            save()
            publish()
        }
        if let id = MessagingRules.channelId(of: envelope), let feed = feeds.existing(id) {
            await feed.receive(envelope)
        }
    }

    private func applyToList(_ envelope: JSONValue, cursor: String?) -> Bool {
        // The connection's journal stays open while the list is read. The
        // list's cursor only fences its own replay, not other resources.
        if let cursor, let listCursor, cursor <= listCursor { return false }
        switch MessagingRules.apply(envelope, to: state.channels, me: me) {
        case .none: break
        case .changed(let list):
            state.channels = list
            return true
        case .reread: load()
        case .readChannel(let id): readChannel(id)
        case .changedReading(let list, let id):
            state.channels = list
            readChannel(id)
            return true
        }
        return false
    }

    // MARK: Channels

    /// The account's feed for this channel, shared by the transcript and outbox.
    public nonisolated func feed(for channelId: String) -> ChannelFeed {
        feeds.feed(channelId) { ChannelFeed(channelId: channelId, routes: routes, library: self, keep: keep) }
    }

    /// Read up to `seq`, shown at once.
    public func markRead(_ channelId: String, seq: Int) {
        guard let index = state.channels.firstIndex(where: { $0.id == channelId }) else { return }
        let read = state.channels[index].read
        let next = MessagingRules.reading(read, to: seq)
        // A sequence past what the list knows still goes: the list may lag.
        guard next != read || seq > read.readSeq else { return }
        state.channels[index].read = next
        publish()
        let routes = routes
        Task {
            do { self.tookRead(channelId, try await routes.markChannelRead(channelId, seq: seq)) }
            catch { self.readChannel(channelId) }
        }
    }

    /// From the message `seq` on, or the whole channel without one.
    public func markUnread(_ channelId: String, seq: Int?) async throws {
        if seq == nil, let index = state.channels.firstIndex(where: { $0.id == channelId }) {
            state.channels[index].read.markedUnread = true
            publish()
        }
        do { tookRead(channelId, try await routes.markChannelUnread(channelId, seq: seq), markingUnread: true) }
        catch { readChannel(channelId); throw error }
    }

    private func tookRead(_ channelId: String, _ read: MessagingWire.ReadState, markingUnread: Bool = false) {
        guard let index = state.channels.firstIndex(where: { $0.id == channelId }) else { return }
        let held = state.channels[index].read
        guard markingUnread || read.readSeq >= held.readSeq else { return }
        let merged = MessagingRules.mergeRead(read, into: held, allowRewind: markingUnread)
        if read.lastSeq < held.lastSeq, read.updatedAt >= held.updatedAt { readChannel(channelId) }
        guard held != merged else { return }
        state.channels[index].read = merged
        save()
        publish()
    }

    public func setNotify(_ channelId: String, _ notify: MessagingWire.NotifyChoice) async throws {
        let before = state.joined(channelId)?.membership
        if let index = state.channels.firstIndex(where: { $0.id == channelId }) {
            switch notify {
            case .inherited:
                guard state.channels[index].supportsDefault else { throw AgentClientError.invalidResponse }
                state.channels[index].membership.notifyInherited = true
                state.channels[index].followDefault()
            case .level(let level):
                state.channels[index].membership.notifyInherited = false
                state.channels[index].membership.notify = level
            }
            publish()
        }
        do {
            let membership = try await routes.setChannelNotify(channelId, notify)
            if let index = state.channels.firstIndex(where: { $0.id == channelId }) {
                state.channels[index].membership = membership
                state.channels[index].followDefault()
                save()
                publish()
            }
        } catch {
            if let before, let index = state.channels.firstIndex(where: { $0.id == channelId }) {
                state.channels[index].membership = before
                state.channels[index].followDefault()
                publish()
            }
            throw error
        }
    }

    /// Hides the channel from the person's list (or shows it) at once;
    /// back if the server refuses. They stay in it, and its next message
    /// shows it again.
    public func setHidden(_ channelId: String, _ hidden: Bool) async throws {
        guard let index = state.channels.firstIndex(where: { $0.id == channelId }) else { return }
        let before = state.channels[index].membership
        guard before.hidden != hidden else { return }
        state.channels[index].membership.hidden = hidden
        publish()
        do {
            let membership = try await routes.setChannelHidden(channelId, hidden)
            if let index = state.channels.firstIndex(where: { $0.id == channelId }) {
                state.channels[index].membership = membership
                state.channels[index].followDefault()
                save()
                publish()
            }
        } catch {
            if let index = state.channels.firstIndex(where: { $0.id == channelId }) {
                state.channels[index].membership = before
                publish()
            }
            throw error
        }
    }

    /// Leaves at once; back if the server refuses.
    public func leave(_ channelId: String) async throws {
        let held = state.joined(channelId)
        state.channels.removeAll { $0.id == channelId }
        publish()
        do {
            try await routes.leaveChannel(channelId)
            save()
        } catch {
            if let held { adopt(held) }
            throw error
        }
    }

    public func join(_ channelId: String) async throws -> MessagingWire.JoinedChannel {
        let joined = try await routes.joinChannel(channelId)
        adopt(joined)
        return joined
    }

    public func create(name: String, topic: String, visibility: MessagingWire.Channel.Visibility, userIds: [String], mutationId: String) async throws -> MessagingWire.JoinedChannel {
        let joined = try await routes.createChannel(name: name, topic: topic, visibility: visibility, userIds: userIds, mutationId: mutationId)
        adopt(joined)
        return joined
    }

    public func openDM(userIds: [String]) async throws -> MessagingWire.JoinedChannel {
        let joined = try await routes.openDM(userIds: userIds)
        adopt(joined)
        return joined
    }

    public func update(_ channelId: String, _ change: AgentClient.ChannelChange) async throws -> MessagingWire.Channel {
        guard let held = state.joined(channelId) else { throw AgentClientError.invalidResponse }
        let channel = try await routes.updateChannel(channelId, change, version: held.channel.version, mutationId: ClientID.make())
        changed(channel)
        return channel
    }

    /// A channel as the server answered a change to it (its icon's, for
    /// one): held at once, before its `messaging.channel.updated` comes.
    public func changed(_ channel: MessagingWire.Channel) {
        let channelId = channel.id
        if channel.archivedAt != nil {
            state.channels.removeAll { $0.id == channelId }
            save()
            publish()
        } else if let index = state.channels.firstIndex(where: { $0.id == channelId }) {
            state.channels[index].channel = MessagingRules.mergeChannel(channel, into: state.channels[index].channel)
            state.channels[index].followDefault()
            state.channels = MessagingRules.sorted(state.channels)
            save()
            publish()
        }
    }

    /// Whether the server takes `@channel` (`capabilities.channelMentions`);
    /// no when it can't be told.
    public func channelMentionsOffered() async -> Bool {
        (try? await routes.channelMentionsOffered()) ?? false
    }

    /// Reads every public channel on the server, for `#` and channel links:
    /// the first time, and again when a `#` starts and the last read is
    /// over a minute old. One read at a time, which every caller waits on;
    /// a failure keeps what was read.
    public func readPublic() async {
        if let publicRead { return await publicRead.value }
        guard state.available, publicReadAt.map({ Date().timeIntervalSince($0) > 60 }) ?? true else { return }
        let read = Task { _ = try? await browse() }
        publicRead = read
        await read.value
        publicRead = nil
    }

    public func browse() async throws -> [MessagingWire.Channel] {
        let list = try await routes.browseChannels()
        publicReadAt = Date()
        let browsed = list.filter { $0.kind == .channel && $0.visibility == .public && $0.archivedAt == nil }
        if browsed != state.browsed {
            state.browsed = browsed
            publish()
        }
        return list
    }
}
