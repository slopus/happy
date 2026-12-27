import Foundation
import HappyWire

/// One channel's or DM's transcript and members while its screen is open
/// (`MessagingLibrary.feed(for:)`): the newest page read on start, older
/// pages on demand, events laid over it, and what was missed read after a
/// gap. Sends show at once under the client's own message ID and go one
/// at a time in order, each retried under the same ID and `mutationId`
/// until the server answers; a refused one stays, failed, until retried or
/// discarded. Off the main thread.
public actor ChannelFeed {
    /// A message on its way, shown where it will land.
    public struct Pending: Codable, Equatable, Sendable, Identifiable {
        public var id: String
        public var mutationId: String
        public var text: String
        public var mentions: [String]
        /// Its `@channel` mentions everyone; nil (kept before it was) is no.
        public var mentionsChannel: Bool?
        public var files: [MessagingDraftFile]?
        /// A sticker, which is a message of its own.
        public var sticker: Sticker?
        public var createdAt: Double
        /// Refused, or out of retries: it waits for the person.
        public var failed = false
        /// The message it answers; nil for none, and in one kept before replies.
        public var replyToId: String?
        /// Refused since the message it answers was deleted: sent again, it
        /// goes as a message of its own.
        public var replyDeleted: Bool?
        /// The message it forwards, in place of words of its own.
        public var forward: MessageForward?
    }

    public struct State: Equatable, Sendable {
        /// The first page answered.
        public var loaded = false
        public var failed = false
        /// Oldest first.
        public var messages: [MessagingWire.Message] = []
        public var pending: [Pending] = []
        /// The messages others here answer, by ID, that may not be in
        /// `messages`: only for their quotes, never the history's own.
        public var referenced: [String: MessagingWire.Message] = [:]
        /// Progress is UI-only; the server's range probe restores it.
        public var uploads: [String: Double] = [:]
        /// An explanation to show once, including a retryable unfinished message.
        public var forwardRefusal: String?
        public var forwardDeleted: Bool { forwardRefusal == L.native_messaging_messageDeleted }
        /// Older messages are there to read.
        public var hasOlder = false
        public var loadingOlder = false
        /// A window read around one message (`openAround`) that stops
        /// short of the newest: newer messages are read as the reader
        /// nears its end (`newer`).
        public var hasNewer = false
        public var loadingNewer = false
        /// The message the window held now was read around; nil once the
        /// channel is followed from its newest again.
        public var windowAround: String?
        public var members: [MessagingWire.Member] = []
        public var membersLoaded = false

        public init() {}

        /// A message for its quote: as the history holds it, else as it was
        /// sent beside one that answers it.
        public func quoted(_ id: String) -> MessagingWire.Message? {
            messages.first { $0.id == id } ?? referenced[id]
        }

        public func member(_ userId: String?) -> MessagingWire.Member? { members.first { $0.userId == userId } }
    }

    public nonisolated let channelId: String
    private let routes: any MessagingRoutes
    private let keep: (any MessagingKeep)?
    private weak var library: MessagingLibrary?
    private var state = State()
    private var listeners: [UUID: AsyncStream<State>.Continuation] = [:]
    private var started = false
    private var sending: Task<Void, Never>?
    private var olderCursor: Int?
    private var newestLoaded = false
    private var catchingUp = false
    private var catchUpAgain = false
    private var through: Int?
    private var restoring = false
    private var online = false
    private var cacheSave: Task<Void, Never>?
    private var saved: Cached?
    /// The reader, whose own reactions events move.
    private var me: String?
    /// Where the window's newer page starts (`hasNewer`).
    private var newerCursor: Int?
    /// The newest page read replaces what is held: the window let go.
    private var returning = false
    static let pageSize = 50

    private struct Cached: Codable, Equatable {
        var messages: [MessagingWire.Message]
        var members: [MessagingWire.Member]
        var pending: [Pending]
        var before: Int?
        /// What the kept messages answer that isn't among them; nil in a
        /// copy kept before replies.
        var referenced: [MessagingWire.Message]?
    }

    private var cacheKey: String { "messaging.channel.\(channelId)" }

    init(channelId: String, routes: any MessagingRoutes, library: MessagingLibrary?, keep: (any MessagingKeep)? = nil) {
        self.channelId = channelId
        self.routes = routes
        self.library = library
        self.keep = keep
        self.online = library == nil
    }

    /// A feed of its own, for the harness and tests.
    public static func standalone(channelId: String, routes: any MessagingRoutes) -> ChannelFeed {
        ChannelFeed(channelId: channelId, routes: routes, library: nil)
    }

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
        save()
        publishState()
    }

    private func publishState() {
        for listener in listeners.values { listener.yield(state) }
    }

    public func start() async {
        guard !started else { resync(); return }
        started = true
        restoring = true
        if let value = await keep?.read(cacheKey),
           let cached = try? JSONDecoder().decode(Cached.self, from: JSONEncoder().encode(value)) {
            saved = cached
            let live = state.messages
            state.messages = MessagingRules.merge(live, into: cached.messages) ?? cached.messages
            if state.members.isEmpty { state.members = cached.members }
            let draftIds = Set(state.pending.map(\.id))
            state.pending = cached.pending.filter { !draftIds.contains($0.id) } + state.pending
            refer(cached.referenced ?? [])
            settlePending()
            olderCursor = cached.before
            state.hasOlder = cached.before != nil
            state.loaded = true
            through = cached.messages.last?.seq
            newestLoaded = through != nil
        }
        restoring = false
        publish()
        if let library { setOnline(await library.isOnline()) }
        if through != nil, !listeners.isEmpty {
            resync()
        } else {
            readNewest()
            readMembers()
        }
    }

    func setOnline(_ online: Bool) {
        self.online = online
        if online { deliver() }
        else { sending?.cancel() }
    }

    private func save() {
        // A window far back isn't the channel to open on next time.
        guard let keep, !restoring, !state.hasNewer else { return }
        let transcript = Array(state.messages.suffix(200))
        let before = state.messages.count > transcript.count ? transcript.first?.seq : olderCursor
        let cache = Cached(messages: transcript, members: state.members, pending: state.pending, before: before, referenced: answered(by: transcript))
        guard saved != cache, let value = try? JSONValue.decode(JSONEncoder().encode(cache)) else { return }
        saved = cache
        let (old, key, id, library) = (cacheSave, cacheKey, channelId, library)
        cacheSave = Task {
            await old?.value
            await keep.write(key, value)
            await library?.keepQueuedChannel(id, pending: !cache.pending.isEmpty)
        }
    }

    // MARK: What replies answer

    /// Takes messages sent beside others that answer them, for their quotes.
    private func refer(_ messages: [MessagingWire.Message]) {
        for message in messages where message.channelId == channelId {
            if let held = state.referenced[message.id], !MessagingRules.newer(message, than: held) { continue }
            state.referenced[message.id] = message
        }
        requestAuthors(messages)
    }

    /// Newer copies of the messages quotes show, so an edit or a deletion
    /// shows in them at once. True when one changed.
    @discardableResult
    private func updateReferenced(_ messages: [MessagingWire.Message]) -> Bool {
        guard !state.referenced.isEmpty else { return false }
        var changed = false
        for message in messages {
            guard let held = state.referenced[message.id], held != message, MessagingRules.newer(message, than: held) else { continue }
            state.referenced[message.id] = message
            changed = true
        }
        return changed
    }

    /// What `transcript` and the sends answer that isn't in it, in a steady order.
    private func answered(by transcript: [MessagingWire.Message]) -> [MessagingWire.Message]? {
        let targets = Set(transcript.compactMap(\.replyToId) + state.pending.compactMap(\.replyToId)).subtracting(transcript.map(\.id))
        guard !targets.isEmpty else { return nil }
        let found = state.messages.filter { targets.contains($0.id) }
        let held = Set(found.map(\.id))
        return found + targets.subtracting(held).sorted().compactMap { state.referenced[$0] }
    }

    /// A message the composer is answering, kept for its quote though the
    /// history may let it go; events keep it current.
    public func refer(to message: MessagingWire.Message) {
        guard state.referenced[message.id] == nil else { return }
        // The history's own copy may be newer than the draft's.
        refer([state.messages.first { $0.id == message.id } ?? message])
        publishState()
    }

    // MARK: Reading

    private func readNewest() {
        let (routes, id) = (routes, channelId)
        Task {
            let page: MessagingWire.MessagePage?
            do { page = try await routes.channelMessages(id, beforeSeq: nil, afterSeq: nil, limit: Self.pageSize) } catch { page = nil }
            self.landedNewest(page)
        }
    }

    private func landedNewest(_ page: MessagingWire.MessagePage?) {
        guard let page else {
            state.failed = true
            state.loaded = true
            return publish()
        }
        refer(page.referencedMessages)
        updateReferenced(page.messages)
        // While a window short of the newest is held, only what it holds is changed.
        if state.hasNewer {
            let held = Set(state.messages.map(\.id))
            if let merged = MessagingRules.merge(page.messages.filter { held.contains($0.id) }, into: state.messages) { state.messages = merged }
            return publish()
        }
        if returning {
            returning = false
            state.messages = page.messages
            newestLoaded = false
            through = nil
        }
        let first = !newestLoaded
        newestLoaded = true
        if let merged = MessagingRules.merge(page.messages, into: state.messages) { state.messages = merged }
        settlePending()
        if first {
            olderCursor = page.nextBeforeSeq
            state.hasOlder = page.nextBeforeSeq != nil
        }
        if let last = page.messages.last?.seq, first || through == nil { through = last }
        state.loaded = true
        state.failed = false
        requestAuthors(page.messages)
        publish()
    }

    /// The next older page.
    public func older() {
        guard state.hasOlder, !state.loadingOlder else { return }
        let before = olderCursor ?? state.messages.first?.seq
        guard let before else { return }
        state.loadingOlder = true
        publish()
        let (routes, id) = (routes, channelId)
        Task {
            let page = try? await routes.channelMessages(id, beforeSeq: before, afterSeq: nil, limit: Self.pageSize)
            self.landedOlder(page)
        }
    }

    private func landedOlder(_ page: MessagingWire.MessagePage?) {
        state.loadingOlder = false
        if let page {
            refer(page.referencedMessages)
            updateReferenced(page.messages)
            if let merged = MessagingRules.merge(page.messages, into: state.messages) { state.messages = merged }
            olderCursor = page.nextBeforeSeq
            state.hasOlder = page.nextBeforeSeq != nil && !page.messages.isEmpty
            requestAuthors(page.messages)
        }
        publish()
    }

    /// The window around `messageId` (sidebar-folders-mentions-presence
    /// 3.5) in place of what is held, for a link or a mention to open on.
    public func openAround(_ messageId: String) async -> WindowOpening {
        let page: MessagingWire.MessagePage
        do {
            page = try await routes.channelMessages(channelId, aroundId: messageId, limit: Self.pageSize)
        } catch {
            return (error as? AgentClientError)?.status == 404 ? .missing : .failed
        }
        returning = false
        refer(page.referencedMessages)
        updateReferenced(page.messages)
        state.messages = page.messages
        olderCursor = page.nextBeforeSeq
        state.hasOlder = page.nextBeforeSeq != nil
        newerCursor = page.nextAfterSeq
        state.hasNewer = page.nextAfterSeq != nil
        state.windowAround = messageId
        // Reaching the newest, it is followed from there.
        through = state.hasNewer ? nil : page.messages.last?.seq
        newestLoaded = true
        state.loaded = true
        settlePending()
        requestAuthors(page.messages)
        publish()
        return .opened
    }

    /// The window's next newer page; at the newest, the channel is
    /// followed from there, with what came meanwhile read after it.
    public func newer() {
        guard state.hasNewer, !state.loadingNewer, let after = newerCursor else { return }
        state.loadingNewer = true
        publishState()
        let (routes, id) = (routes, channelId)
        Task {
            let page = try? await routes.channelMessages(id, beforeSeq: nil, afterSeq: after, limit: Self.pageSize)
            self.landedNewer(page, after: after)
        }
    }

    private func landedNewer(_ page: MessagingWire.MessagePage?, after: Int) {
        state.loadingNewer = false
        guard let page, state.hasNewer, newerCursor == after else { return publishState() }
        refer(page.referencedMessages)
        updateReferenced(page.messages)
        if let merged = MessagingRules.merge(page.messages, into: state.messages) { state.messages = merged }
        newerCursor = page.nextAfterSeq
        requestAuthors(page.messages)
        if page.nextAfterSeq == nil || page.messages.isEmpty {
            state.hasNewer = false
            state.windowAround = nil
            through = state.messages.last?.seq
            publish()
            resync()
            return
        }
        publish()
    }

    /// The window let go: the newest page read again, in its place.
    public func returnToNewest() {
        guard state.hasNewer else { return }
        state.hasNewer = false
        state.windowAround = nil
        newerCursor = nil
        returning = true
        publishState()
        readNewest()
    }

    /// After a gap in the stream: what came after the newest held, page
    /// by page, and the newest page again for edits and deletions.
    public func resync() {
        guard started, !restoring, !listeners.isEmpty else { return }
        // A window short of the newest reads on when its reader gets there.
        if state.hasNewer { return readNewest() }
        guard !catchingUp else { catchUpAgain = true; return }
        catchingUp = true
        let (routes, id) = (routes, channelId)
        var after = through
        Task {
            var batch: [MessagingWire.Message] = []
            var referenced: [MessagingWire.Message] = []
            while let cursor = after, !Task.isCancelled {
                guard let page = try? await routes.channelMessages(id, beforeSeq: nil, afterSeq: cursor, limit: Self.pageSize) else { break }
                batch.append(contentsOf: page.messages)
                referenced.append(contentsOf: page.referencedMessages)
                if let readThrough = page.messages.last?.seq { through = max(through ?? 0, readThrough) }
                after = page.nextAfterSeq.flatMap { $0 > cursor ? $0 : nil }
                if batch.count >= 250 { self.merged(batch, referenced: referenced); batch = []; referenced = [] }
            }
            self.merged(batch, referenced: referenced)
            self.readNewest()
            self.readMembers()
            catchingUp = false
            if catchUpAgain { catchUpAgain = false; self.resync() }
        }
    }

    private func merged(_ messages: [MessagingWire.Message], referenced: [MessagingWire.Message] = []) {
        let before = state.referenced
        refer(referenced)
        updateReferenced(messages)
        guard let next = MessagingRules.merge(messages, into: state.messages) else {
            if state.referenced != before { publish() }
            return
        }
        state.messages = next
        settlePending()
        requestAuthors(messages)
        publish()
    }

    private func readMembers() {
        let (routes, id) = (routes, channelId)
        Task {
            guard let members = try? await routes.channelMembers(id) else { return }
            self.tookMembers(members)
        }
    }

    private func tookMembers(_ members: [MessagingWire.Member]) {
        state.members = members
        state.membersLoaded = true
        Task { [library] in await library?.requestPeople(members.map(\.userId)) }
        publish()
    }

    private func requestAuthors(_ messages: [MessagingWire.Message]) {
        // A service message's subject, never its "system" author.
        let authors = messages.compactMap { $0.isService ? $0.service?.userId : $0.authorUserId } + messages.compactMap(\.forwardedFrom?.authorUserId)
        let ids = Array(Set(authors + messages.flatMap(\.mentions)))
        Task { [library] in await library?.requestPeople(ids) }
    }

    /// Sent messages the server now holds are no longer pending.
    private func settlePending() {
        let held = Set(state.messages.map(\.id))
        for pending in state.pending where held.contains(pending.id) { removeFiles(pending) }
        state.pending.removeAll { held.contains($0.id) }
    }

    // MARK: Events

    public func receive(_ envelope: JSONValue) {
        let payload = envelope["payload"] ?? .null
        func decode<T: Decodable>(_ value: JSONValue?, _: T.Type) -> T? {
            guard let value, value != .null, let data = try? JSONEncoder().encode(value) else { return nil }
            return try? JSONDecoder().decode(T.self, from: data)
        }
        switch envelope["type"]?.stringValue {
        case "messaging.message.created", "messaging.message.updated":
            guard var message = decode(payload["message"], MessagingWire.Message.self), message.channelId == channelId else { return }
            // Beside it, the message it answers, whether or not this one is taken.
            let referenced = (payload["referencedMessages"]?.arrayValue ?? []).compactMap { decode($0, MessagingWire.Message.self) }
            // Past a window short of the newest: read when its reader gets there.
            if state.hasNewer, !state.messages.contains(where: { $0.id == message.id }) {
                // A quote in the window may show it.
                if updateReferenced([message]) { publishState() }
                return
            }
            // Events never carry reactions: the ones held stay.
            if message.reactions == nil, let held = state.messages.first(where: { $0.id == message.id })?.heldReactions { message.setReactions(held) }
            // A message past a gap: what's between is read.
            if let through, envelope["type"]?.stringValue == "messaging.message.created" {
                if message.seq == through + 1 {
                    self.through = message.seq
                } else if message.seq > through + 1 {
                    // Keep the gap's lower bound even when showing the live message.
                    resync()
                }
            }
            merged([message], referenced: referenced)
        case "messaging.reactions.updated":
            guard payload["channelId"]?.stringValue == channelId, let messageId = payload["messageId"]?.stringValue,
                  let index = state.messages.firstIndex(where: { $0.id == messageId }),
                  let revision = payload["revision"]?.numberValue.flatMap(Int.init(exactly:)),
                  let list = MessageReactions.reactions(payload["reactions"]) else { return }
            var held = state.messages[index].heldReactions ?? MessageReactions()
            switch held.apply(revision: revision, reactions: list, change: MessageReactions.Change(payload["change"]), me: me) {
            case .applied:
                state.messages[index].setReactions(held)
                publish()
            case .stale: break
            case .gap: rereadReactions(messageId)
            }
        case "messaging.member.updated":
            guard let userId = payload["userId"]?.stringValue else { return }
            var members = state.members.filter { $0.userId != userId }
            if let member = decode(payload["member"], MessagingWire.Member.self) { members.append(member) }
            members.sort { $0.joinedAt != $1.joinedAt ? $0.joinedAt < $1.joinedAt : $0.userId < $1.userId }
            guard members != state.members else { return }
            state.members = members
            Task { [library] in await library?.requestPeople([userId]) }
            publish()
        default:
            break
        }
    }

    // MARK: Reactions

    /// The reader's user ID, whose own reactions events move.
    public func setMe(_ userId: String?) { me = userId }

    /// The reader's own `emoji` on `messageId`, added or taken back: shown
    /// at once, then as the server answers. A refusal reads the message's
    /// reactions again and is thrown.
    public func react(_ messageId: String, emoji: String) async throws {
        guard let index = state.messages.firstIndex(where: { $0.id == messageId }) else { return }
        var held = state.messages[index].heldReactions ?? MessageReactions()
        let on = !held.mine.contains(emoji)
        held.toggle(emoji, me: me)
        state.messages[index].setReactions(held)
        publish()
        do {
            let answer = try await routes.channelReact(channelId, messageId: messageId, emoji: emoji, on: on)
            tookReactions(answer, for: messageId)
        } catch {
            rereadReactions(messageId)
            throw error
        }
    }

    private func rereadReactions(_ messageId: String) {
        let (routes, id) = (routes, channelId)
        Task {
            guard let answer = try? await routes.channelReactions(id, messageId: messageId) else { return }
            self.tookReactions(answer, for: messageId)
        }
    }

    private func tookReactions(_ answer: ReactionsAnswer, for messageId: String) {
        guard let index = state.messages.firstIndex(where: { $0.id == messageId }) else { return }
        let held = answer.held
        // An event that came meanwhile stands over an older answer.
        if let current = state.messages[index].heldReactions, current.revision > held.revision { return }
        state.messages[index].setReactions(held.isEmpty && held.revision == 0 ? nil : held)
        publish()
    }

    // MARK: Writing

    /// Shows the message at once and sends it; `id` is the message's,
    /// pending and once posted. With `forward`, what was written goes first
    /// as a message of its own and the forward after it, each under IDs
    /// that stay the same however often it is tried; with nothing written,
    /// the forward goes alone, as `id`. A `sticker` goes with no words,
    /// files or forward; it may answer a message.
    @discardableResult
    public func send(id: String = ClientID.make(), text: String, mentions: [String], mentionsChannel: Bool = false, files: [MessagingDraftFile] = [], sticker: Sticker? = nil, replyTo: MessagingWire.Message? = nil, forward: MessageForward? = nil,
                     now: Double = Date().timeIntervalSince1970 * 1000) -> String {
        // What it answers stays for its quote, wherever the history goes next.
        if let replyTo { refer([state.messages.first { $0.id == replyTo.id } ?? replyTo]) }
        // Sent from a window far back: the channel is followed from its newest again.
        returnToNewest()
        let wrote = forward == nil || !text.isEmpty || !files.isEmpty
        if wrote {
            var pending = Pending(id: id, mutationId: ClientID.make(), text: text, mentions: mentions, mentionsChannel: mentionsChannel ? true : nil, files: files, sticker: sticker, createdAt: now)
            pending.replyToId = replyTo?.id
            state.pending.append(pending)
        }
        if let forward {
            var pending = Pending(id: wrote ? ClientID.make() : id, mutationId: ClientID.make(), text: "", mentions: [], createdAt: now)
            pending.forward = forward
            state.pending.append(pending)
        }
        publish()
        deliver()
        return id
    }

    /// The person heard why the forward was refused.
    public func saidForwardDeleted() {
        guard state.forwardRefusal != nil else { return }
        state.forwardRefusal = nil
        publishState()
    }

    public func retry(_ id: String) {
        guard let index = state.pending.firstIndex(where: { $0.id == id }) else { return }
        // The ones it held back go again after it, in order.
        for i in index..<state.pending.count {
            state.pending[i].failed = false
            // What it answered is gone: it goes on its own, as a new request.
            if state.pending[i].replyDeleted == true {
                state.pending[i].replyDeleted = nil
                state.pending[i].replyToId = nil
                state.pending[i].mutationId = ClientID.make()
            }
        }
        publish()
        deliver()
    }

    public func discard(_ id: String) {
        if let pending = state.pending.first(where: { $0.id == id }) { removeFiles(pending) }
        state.pending.removeAll { $0.id == id }
        publish()
    }

    private func removeFiles(_ pending: Pending) {
        for file in pending.files ?? [] { state.uploads.removeValue(forKey: file.id); file.remove() }
    }

    private func progress(_ fraction: Double, fileId: String, messageId: String) {
        guard state.pending.contains(where: { $0.id == messageId }) else { return }
        let steps = (fraction * 100).rounded(.down) / 100
        guard steps > state.uploads[fileId, default: -1] else { return }
        state.uploads[fileId] = steps
        publishState()
    }

    /// Sends what waits, oldest first, one at a time.
    private func deliver() {
        guard sending == nil, online, !restoring, let pending = state.pending.first, !pending.failed else { return }
        sending = Task {
            await self.deliverAll()
            self.sending = nil
            self.deliver()
        }
    }

    private func deliverAll() async {
        var attempt = 0
        while online, !Task.isCancelled, let next = state.pending.first, !next.failed {
            await cacheSave?.value
            guard online, !Task.isCancelled, state.pending.first?.id == next.id else { return }
            do {
                var attachments: [MessagingWire.AttachmentRef] = []
                var videos: [(file: MessagingDraftFile, digest: String)] = []
                for file in next.files ?? [] {
                    let stored = try await routes.uploadMessagingFile(channelId, file: file) { [weak self] fraction in
                        Task { await self?.progress(fraction, fileId: file.id, messageId: next.id) }
                    }
                    progress(1, fileId: file.id, messageId: next.id)
                    attachments.append(.init(digest: stored.digest, name: file.name))
                    if stored.kind == .video { videos.append((file, stored.digest)) }
                }
                try Task.checkCancellation()
                let post = { [routes, channelId] in
                    if let forward = next.forward { return try await routes.forwardMessage(forward.source, to: channelId, id: next.id, mutationId: next.mutationId) }
                    if let sticker = next.sticker { return try await routes.postSticker(channelId, id: next.id, stickerId: sticker.id, replyToId: next.replyToId, mutationId: next.mutationId) }
                    return try await routes.postMessage(channelId, id: next.id, text: next.text, mentions: next.mentions, mentionsChannel: next.mentionsChannel == true, attachments: attachments, replyToId: next.replyToId, mutationId: next.mutationId)
                }
                let answer: MessagingWire.MessageAnswer
                do {
                    answer = try await post()
                } catch AgentClientError.status(409, code: "poster_required", _) where !videos.isEmpty {
                    // The server lost or never took a recording's poster:
                    // send each again, then post once more.
                    for video in videos { _ = try await routes.uploadMessagingPoster(channelId, file: video.file, digest: video.digest) }
                    answer = try await post()
                }
                attempt = 0
                removeFiles(next)
                state.pending.removeAll { $0.id == next.id }
                refer(answer.referencedMessages)
                if let merged = MessagingRules.merge([answer.message], into: state.messages) { state.messages = merged }
                publish()
            } catch let error as AgentClientError where next.forward != nil && MessageForward.isRefused(error) {
                state.forwardRefusal = MessageForward.refusal(error)
                if case .status(409, "unfinished"?, _) = error {
                    // The same reference can go again after the source finishes.
                    markFailed(from: next.id)
                    return
                }
                state.pending.removeAll { $0.id == next.id }
                attempt = 0
                publish()
            } catch AgentClientError.status(409, code: "reply_deleted", _) {
                // What it answers was deleted: it stays, its words with it.
                if let index = state.pending.firstIndex(where: { $0.id == next.id }) { state.pending[index].replyDeleted = true }
                markFailed(from: next.id)
                return
            } catch let error as AgentClientError where error.status.map({ (400..<500).contains($0) && $0 != 408 && $0 != 429 }) == true || error == .revoked {
                // Refused: it waits, failed, and so do the ones after it.
                markFailed(from: next.id)
                return
            } catch {
                guard !Task.isCancelled else { return }
                attempt += 1
                if attempt > 5 { markFailed(from: next.id); return }
                try? await Task.sleep(for: .seconds(min(30, 1 << min(attempt, 5))))
                if Task.isCancelled { return }
            }
        }
    }

    /// `id` and every message after it wait for the person, in order.
    private func markFailed(from id: String) {
        guard let index = state.pending.firstIndex(where: { $0.id == id }) else { return }
        for i in index..<state.pending.count { state.pending[i].failed = true }
        publish()
    }

    public func edit(_ messageId: String, text: String, mentions: [String]) async throws {
        guard let held = state.messages.first(where: { $0.id == messageId }) else { return }
        let answer = try await routes.editMessage(channelId, messageId: messageId, text: text, mentions: mentions, version: held.version, mutationId: ClientID.make())
        merged([answer.message], referenced: answer.referencedMessages)
    }

    public func delete(_ messageId: String) async throws {
        guard let held = state.messages.first(where: { $0.id == messageId }) else { return }
        let answer = try await routes.deleteMessage(channelId, messageId: messageId, version: held.version)
        merged([answer.message], referenced: answer.referencedMessages)
    }
}
