import Foundation
import HappyWire

/// What the new sidebar's layout is read through and changed through, so
/// tests and the harness can stand in for a server.
public protocol SidebarArrangementRoutes: Sendable {
    /// `GET /v0/sidebar`.
    func sidebarArrangement() async throws -> JSONValue
    /// One change (`SidebarArrangement.Op.request`); its answer is the whole
    /// sidebar after it, with a creation's new ID.
    func changeSidebarArrangement(_ request: SidebarArrangement.Request) async throws -> JSONValue
}

extension AgentClient: SidebarArrangementRoutes {
    public func sidebarArrangement() async throws -> JSONValue {
        try await decode(JSONValue.self, "GET", "/v0/sidebar")
    }

    public func changeSidebarArrangement(_ request: SidebarArrangement.Request) async throws -> JSONValue {
        guard let jpeg = request.jpeg else {
            return try await decode(JSONValue.self, request.method, request.path, json: request.body == .null ? nil : namingItems(request.body))
        }
        let response = try await send(request.method, request.path, raw: jpeg, headers: ["Content-Type": "image/jpeg"], category: .file)
        guard let answer = try? JSONValue.decode(response.body) else { throw AgentClientError.invalidResponse }
        return answer
    }
}

/// One member's new sidebar on one server, as the server lays it out and
/// orders it (desktop's `happyAgentSidebarLayoutStore`). Every change
/// applies to the shown space; it shows at once, is kept in the account's
/// database with its mutation ID, sent in the order made under that one ID
/// for all its attempts, and the server's answer settles it. What the server
/// said last and what waits to be sent are kept, so home draws the layout
/// from the first frame, offline too.
///
/// Reads follow `sidebar.updated`: an event naming a revision above the one
/// held reads again, and only an answer whose revision is not older than
/// the one held is kept, so a late read never puts back what a change moved.
/// Raising what the person writes in is the server's: nothing here does it.
public actor SidebarArrangementStore {
    public struct State: Equatable, Sendable {
        /// Whether the server's layout (or one kept from it) is held; until
        /// then a default Home is drawn and nothing can be changed.
        public var loaded = false
        /// Every space, with the changes not yet answered laid over the
        /// server's. Never empty.
        public var spaces: [SidebarArrangement.Space] = SidebarArrangement.loading.spaces
        /// The space shown: the person's own choice, the first by default.
        public var spaceId: String = SidebarArrangement.loading.spaces[0].id
        /// The last change the server refused, said for a moment.
        public var failure: String?
        /// What was shared with the person, by item (an entry's `shared`).
        public var shared: [String: SidebarArrangement.Shared] = [:]
        /// Every folder standing in one of the person's spaces.
        public var folders: [SidebarArrangement.Folder] = []
        /// Every link the person has in one of their spaces.
        public var links: [SidebarArrangement.Link] = []
        /// The folders the person folded on this phone, by ID: theirs alone,
        /// never sent. A folder shows its items until it is folded.
        public var collapsed: Set<String> = []
        /// The ID a widget made here was first shown under, by the server's
        /// for it: its rows keep it, so naming it draws nothing anew.
        public var madeAs: [String: String] = [:]

        public init() {}

        public var space: SidebarArrangement.Space { spaces.first { $0.id == spaceId } ?? spaces[0] }

        /// The folders standing in the shown space.
        public var spaceFolders: [SidebarArrangement.Folder] {
            SidebarArrangement(spaces: [space], revision: 0, folders: folders).folders(in: space)
        }
    }

    /// A change on its way, with the mutation ID every attempt sends.
    struct Queued: Equatable, Sendable, Codable {
        var op: SidebarArrangement.Op
        var mutationId: String
    }

    /// What is kept between launches.
    struct Kept: Codable {
        var confirmed: SidebarArrangement?
        var queue: [Queued]
        var named: [String: String]
        var spaceId: String?
        /// Nil in a copy kept before there were folders.
        var collapsed: [String]?
    }

    /// The health flag of a server that keeps the layout.
    public static let capability = "sidebarLayout"
    /// The health flag of a server whose sidebar splits two items into one
    /// (`SidebarArrangement.Split`) and takes them apart.
    public static let splitsCapability = "sidebarSplits"
    /// The health flag of a server whose sidebar groups items into shared
    /// folders (`SidebarArrangement.Folder`).
    public static let foldersCapability = "sidebarFolders"
    /// The health flag of a server that shares a folder with people
    /// (`POST /v0/shares` of `folder:<id>`).
    public static let folderSharesCapability = "sidebarFolderShares"
    /// The health flag of a server whose folders have a picture of their
    /// own (`Folder.avatar`), which Edit changes.
    public static let folderAvatarsCapability = "sidebarFolderAvatars"
    static let resource = "sidebar.arrangement"
    /// IDs given to a space or widget made here, until the server names it.
    static let localPrefix = "local-"
    /// Whether `id` was given here, the server not having named the thing yet.
    public static func isLocal(_ id: String) -> Bool { id.hasPrefix(localPrefix) }

    public typealias Sleep = @Sendable (Duration) async throws -> Void

    private let routes: any SidebarArrangementRoutes
    private let keep: (any MessagingKeep)?
    /// Where a folder's new photo is drawn from until the server has it.
    private let pictures: (any PictureKeep)?
    /// A cluster's, whose vaults are `vault:<id>` whatever it, or a copy
    /// an older app kept, calls them.
    private let vaults: Bool
    private let makeID: @Sendable () -> String
    private let sleep: Sleep
    private var confirmed: SidebarArrangement?
    private var queue: [Queued] = []
    /// What the server named the things made here, by the ID they were shown under.
    private var named: [String: String] = [:]
    private var spaceChosen: String?
    private var collapsed: Set<String> = []
    private var failure: String?
    private var state = State()
    private var listeners: [UUID: AsyncStream<State>.Continuation] = [:]
    private var running = false
    private var awaitingHome: Bool
    private var initial: SidebarArrangement?
    private var keptRead = false
    private var online = false
    /// The newest revision the server announced; reads go on until they hold it.
    private var announced = -1
    private var reading = false
    private var readAgain = false
    private var writer: Task<Void, Never>?
    private var saving: Task<Void, Never>?
    private var failureClearing: Task<Void, Never>?
    private var visitsWaiting: [String] = []

    /// The real wait, stored once (`AsyncDefaultArgumentTests`).
    public static let taskSleep: Sleep = { try await Task.sleep(for: $0) }

    public init(routes: any SidebarArrangementRoutes, keep: (any MessagingKeep)?, pictures: (any PictureKeep)? = nil, vaults: Bool = false, awaitingHome: Bool = false, makeID: @escaping @Sendable () -> String = ClientID.make,
                sleep: @escaping Sleep = SidebarArrangementStore.taskSleep) {
        self.routes = routes
        self.keep = keep
        self.pictures = pictures
        self.vaults = vaults
        self.awaitingHome = awaitingHome
        self.makeID = makeID
        self.sleep = sleep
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

    // MARK: Life

    /// Shows what was kept, then reads the server's layout. Sending waits
    /// for `setOnline(true)`.
    public func start() async {
        #if DEBUG
        dispatchPrecondition(condition: .notOnQueue(.main))
        #endif
        guard !running else { return }
        running = true
        if !keptRead, let keep, let value = await keep.read(Self.resource),
           let kept = try? JSONDecoder().decode(Kept.self, from: JSONEncoder().encode(value)) {
            if confirmed == nil { confirmed = vaults ? kept.confirmed?.namingVaults() : kept.confirmed }
            if queue.isEmpty { queue = vaults ? kept.queue.map { Queued(op: $0.op.namingVaults(), mutationId: $0.mutationId) } : kept.queue }
            // Under the vaults' names from here on, on disk too.
            if vaults, confirmed != kept.confirmed || queue != kept.queue { save() }
            named.merge(kept.named) { held, _ in held }
            if spaceChosen == nil { spaceChosen = kept.spaceId }
            collapsed.formUnion(kept.collapsed ?? [])
        }
        keptRead = true
        if let initial { adopt(initial) }
        publish()
        if !awaitingHome, initial == nil || behind { load() }
        initial = nil
        write()
        sendWaitingVisits()
    }

    /// The server can supply the layout before its capability has even
    /// started the store. Keep it only through that first start.
    func initialLayout(_ value: JSONValue?) {
        guard awaitingHome else { return }
        awaitingHome = false
        initial = value.flatMap(decoded)
        guard running, keptRead else { return }
        if let initial { adopt(initial); publish() }
        if initial == nil || behind { load() }
        initial = nil
    }

    /// Stops reading and sending; what is held and queued stays for the next start.
    public func stop() {
        running = false
        writer?.cancel()
        writer = nil
    }

    public func finish() async {
        stop()
        await saving?.value
        for listener in listeners.values { listener.finish() }
        listeners = [:]
    }

    /// Reachable or not: changes are sent only while it is.
    public func setOnline(_ online: Bool) {
        self.online = online
        if online {
            write()
            sendWaitingVisits()
        }
    }

    /// Connected again: the layout is read again, as anything could have
    /// changed meanwhile.
    public func resync(layoutCovered: Bool = false) {
        guard running else { return }
        if !awaitingHome, !layoutCovered { load() }
        write()
    }

    /// A stream event: `sidebar.updated` naming a revision above the one
    /// held reads again; one naming none does too. A bot made by someone
    /// else is placed by the next read.
    public func receive(_ event: JSONValue) {
        guard running, let type = event["type"]?.stringValue else { return }
        switch type {
        case "sidebar.updated":
            if let revision = event["payload"]?["revision"]?.numberValue.map(Int.init) {
                guard revision > (confirmed?.revision ?? -1) else { return }
                announced = max(announced, revision)
            }
            load()
        case "bot.created":
            load()
        default:
            break
        }
    }

    // MARK: Reading

    private func load() {
        guard running else { return }
        guard !reading else { readAgain = true; return }
        reading = true
        let routes = routes
        Task {
            var wait = Duration.seconds(1)
            while true {
                let before = await self.revision
                let answer = try? await routes.sidebarArrangement()
                guard await self.landed(answer) else { return }
                // A read from before the change announced: once more, a little later.
                if await self.revision <= before, await self.behind {
                    try? await self.sleep(wait)
                    wait = min(wait * 2, .seconds(30))
                }
            }
        }
    }

    private var revision: Int { confirmed?.revision ?? -1 }
    private var behind: Bool { revision < announced }

    /// The layout `answer` carries, its vaults under their own names.
    private func decoded(_ answer: JSONValue) -> SidebarArrangement? {
        let read = SidebarArrangement.read(answer)
        return vaults ? read?.namingVaults() : read
    }

    /// Takes a read's answer; true when another read should follow.
    private func landed(_ answer: JSONValue?) -> Bool {
        if let answer, let read = decoded(answer) { adopt(read) }
        publish()
        guard running, readAgain || behind else {
            reading = false
            return false
        }
        readAgain = false
        return true
    }

    /// Keeps the server's layout when it is not older than the one held.
    private func adopt(_ read: SidebarArrangement) {
        if let confirmed, read.revision < confirmed.revision { return }
        guard read != confirmed else { return }
        confirmed = read
        save()
    }

    // MARK: Writing

    /// Sends the queued changes one at a time, in the order they were made.
    private func write() {
        guard running, online, writer == nil, !queue.isEmpty else { return }
        writer = Task { await self.drain() }
    }

    private func drain() async {
        var wait = Duration.seconds(1)
        while running, online, let head = queue.first, !Task.isCancelled {
            if head.op.names.contains(where: { $0.hasPrefix(Self.localPrefix) }) {
                // It names a space or widget the server refused to make: nowhere to send it.
                queue.removeFirst()
                save()
                publish()
                forget(head)
                continue
            }
            let request = head.op.request(mutationId: head.mutationId)
            do {
                let answer = try await routes.changeSidebarArrangement(request)
                wait = .seconds(1)
                settle(head, answer: answer)
            } catch let error as AgentClientError where Self.refusal(error) {
                // Refused for good: it goes, the server's layout shows again, and why is said.
                guard queue.first == head else { continue }
                queue.removeFirst()
                say(Self.message(error))
                save()
                publish()
                forget(head)
                load()
            } catch {
                // Not heard: the same change, under the same mutation ID, a little later.
                guard !Task.isCancelled else { break }
                try? await sleep(wait)
                wait = min(wait * 2, .seconds(30))
            }
        }
        writer = nil
        // Went offline or stopped meanwhile and came back: go on.
        if running, online, !queue.isEmpty { write() }
    }

    private func settle(_ head: Queued, answer: JSONValue) {
        guard queue.first == head else { return }
        if let read = decoded(answer) {
            // The photo just sent is the one the folder now wears: drawn from here, not read back.
            if case .folderFace(_, let id, .photo(let jpeg, _)) = head.op, case .image(let path, let thumbhash)? = read.folder(id)?.mark {
                pictures?.keepPicture(jpeg, path: path, thumbhash: thumbhash)
            }
            adopt(read)
        }
        // A creation answers with what the server named it; later changes follow it.
        switch head.op {
        case .spaceCreate(let local, _):
            if let id = answer["spaceId"]?.stringValue {
                named[local] = id
                // The widget it starts with, too, which a later change may name.
                if let pinned = confirmed?.spaces.first(where: { $0.id == id })?.widgets.first?.id { named[SidebarArrangement.startingWidgetId(local)] = pinned }
                if spaceChosen == local { spaceChosen = id }
            }
        case .widgetCreate(_, let local, _, _):
            if let id = answer["widgetId"]?.stringValue { named[local] = id }
        case .folderCreate(_, let local, _, _):
            if let id = answer["folderId"]?.stringValue {
                named[local] = id
                if collapsed.remove(local) != nil { collapsed.insert(id) }
            }
        default:
            break
        }
        queue.removeFirst()
        queue = queue.map { Queued(op: $0.op.renamed(idOf), mutationId: $0.mutationId) }
        save()
        publish()
        forget(head)
    }

    /// A settled change's photo is kept under its own path no longer.
    private func forget(_ settled: Queued) {
        if case .folderFace(_, _, .photo(_, let path)) = settled.op { pictures?.dropPicture(path) }
    }

    private func idOf(_ id: String) -> String { named[id] ?? id }

    /// A status the server will answer the same way however often it is asked.
    static func refusal(_ error: AgentClientError) -> Bool {
        if case .status(let status, _, _) = error { return (400..<500).contains(status) && status != 408 && status != 429 }
        return false
    }

    static func message(_ error: AgentClientError) -> String {
        if case .status(_, let code, let message) = error {
            switch code {
            case "last_space": return L.native_sidebarArrangementStore_aSidebarKeepsAt
            case "too_many_spaces": return L.native_sidebarArrangementStore_tooManySpaces(max: SidebarArrangement.Limits.spaces)
            case "too_many_widgets": return L.native_sidebarArrangementStore_tooManyWidgets(max: SidebarArrangement.Limits.widgets)
            case "too_many_pinned": return L.native_sidebarArrangementStore_tooManyPinned(max: SidebarArrangement.Limits.pinned)
            case "too_many_avatars": return L.native_sidebarArrangementStore_tooManyAvatars(max: SidebarArrangement.Limits.avatars)
            case "not_a_bot": return L.native_sidebarArrangementStore_notABot
            case "not_a_list": return L.native_sidebarArrangementStore_notAList
            default: if let message, !message.isEmpty { return message }
            }
        }
        return L.native_sidebarArrangementStore_theSidebarCouldNot
    }

    /// Says `failure` for a few seconds.
    private func say(_ text: String) {
        failure = text
        failureClearing?.cancel()
        failureClearing = Task {
            try? await Task.sleep(for: .seconds(4))
            guard !Task.isCancelled else { return }
            self.clearFailure(text)
        }
    }

    private func clearFailure(_ text: String) {
        guard failure == text else { return }
        failure = nil
        publish()
    }

    // MARK: Showing

    /// What is shown: the server's layout with every queued change laid over it.
    private var shown: SidebarArrangement {
        queue.reduce(confirmed ?? .loading) { $0.applying($1.op) }
    }

    private func publish() {
        let shown = shown
        var next = State()
        next.loaded = confirmed != nil
        next.spaces = shown.spaces.isEmpty ? SidebarArrangement.loading.spaces : shown.spaces
        next.spaceId = next.spaces.first { $0.id == spaceChosen }?.id ?? next.spaces[0].id
        next.failure = failure
        next.shared = shown.shared ?? [:]
        next.folders = shown.folders
        next.links = shown.links
        next.collapsed = collapsed
        let widgets = Set(next.spaces.flatMap { $0.widgets.map(\.id) })
        next.madeAs = Dictionary(named.filter { widgets.contains($0.value) }.map { ($0.value, $0.key) }, uniquingKeysWith: min)
        guard next != state else { return }
        state = next
        for listener in listeners.values { listener.yield(state) }
    }

    private func save() {
        guard let keep, let value = try? JSONValue.decode(JSONEncoder().encode(Kept(confirmed: confirmed, queue: queue, named: named, spaceId: spaceChosen, collapsed: collapsed.sorted()))) else { return }
        let previous = saving
        saving = Task {
            await previous?.value
            await keep.write(Self.resource, value)
        }
    }

    /// Queues `op` and shows it at once; false for one that would change
    /// nothing, or before the layout is known.
    @discardableResult
    private func enqueue(_ op: SidebarArrangement.Op) -> Bool { enqueue([op]) }

    /// Queues `ops`, one change to the person, and shows them together,
    /// never one without the next; false, with none queued, where one of
    /// them would change nothing.
    ///
    /// `leaving`: the item they take from where it is pinned: a widget it
    /// was the last in goes with it, as on desktop.
    @discardableResult
    private func enqueue(_ ops: [SidebarArrangement.Op], leaving item: String? = nil) -> Bool {
        guard confirmed != nil else { return false }
        // Asked from a menu or a sheet opened before the server named the thing.
        var ops = ops.map { $0.renamed(idOf) }
        var layout = shown
        let space = shownSpace
        let left = item.flatMap { item in space.widget(pinning: space.split(holding: item)?.item ?? item)?.id }
        for op in ops {
            let next = layout.applying(op)
            guard next != layout else { return false }
            layout = next
        }
        if let left, layout.spaces.first(where: { $0.id == space.id })?.widgets.first(where: { $0.id == left })?.items.isEmpty == true {
            ops.append(.widgetRemove(spaceId: space.id, widgetId: left))
        }
        queue += ops.map { Queued(op: $0, mutationId: makeID()) }
        failure = nil
        save()
        publish()
        write()
        return true
    }

    private var shownSpace: SidebarArrangement.Space { state.space }

    // MARK: Asking

    public func spaceActivate(_ spaceId: String) {
        guard state.spaces.contains(where: { $0.id == spaceId }), spaceChosen != spaceId else { return }
        spaceChosen = spaceId
        save()
        publish()
    }

    /// The next space, or the previous one; past either end goes nowhere.
    public func spaceStep(_ direction: Int) {
        guard let index = state.spaces.firstIndex(where: { $0.id == state.spaceId }),
              state.spaces.indices.contains(index + direction) else { return }
        spaceActivate(state.spaces[index + direction].id)
    }

    /// Adds a space and shows it.
    public func spaceCreate() {
        let id = Self.localPrefix + makeID()
        guard enqueue(.spaceCreate(spaceId: id, name: "Space \(state.spaces.count + 1)")) else { return }
        spaceChosen = id
        save()
        publish()
    }

    public func spaceRename(_ spaceId: String, name: String) {
        guard let name = Self.cleaned(name) else { return }
        enqueue(.spaceRename(spaceId: spaceId, name: name))
    }

    public func spaceMove(_ spaceId: String, after: String?) {
        enqueue(.spaceMove(spaceId: spaceId, afterSpaceId: after))
    }

    /// Deletes a space, never the last; showing it, the next one shows.
    public func spaceRemove(_ spaceId: String) {
        let spaces = state.spaces
        guard spaces.count > 1, let index = spaces.firstIndex(where: { $0.id == spaceId }) else { return }
        if state.spaceId == spaceId { spaceChosen = (spaces.indices.contains(index + 1) ? spaces[index + 1] : spaces[index - 1]).id }
        enqueue(.spaceRemove(spaceId: spaceId))
    }

    /// A new empty widget, after the others.
    public func widgetCreate(_ kind: SidebarArrangement.WidgetKind) {
        let space = shownSpace
        enqueue(.widgetCreate(spaceId: space.id, widgetId: Self.localPrefix + makeID(), kind: kind, afterWidgetId: space.widgets.last?.id))
    }

    public func widgetRemove(_ widgetId: String) {
        enqueue(.widgetRemove(spaceId: shownSpace.id, widgetId: widgetId))
    }

    public func widgetMove(_ widgetId: String, after: String?) {
        enqueue(.widgetMove(spaceId: shownSpace.id, widgetId: widgetId, afterWidgetId: after))
    }

    /// Pins an item at the end of the shown space's first widget of `kind`,
    /// adding one, last in the space, when it has none.
    public func itemPin(_ item: String, kind: SidebarArrangement.WidgetKind) {
        let space = shownSpace
        guard let widget = space.widgets.first(where: { $0.kind == kind }) else {
            itemPinApart(item, kind: kind, after: space.widgets.last?.id)
            return
        }
        // After its last item, so it joins the end whatever the server would choose.
        let last = widget.items.last { $0 != item }
        enqueue([.itemMove(spaceId: space.id, item: item, widgetId: widget.id, after: last.map { .after($0) } ?? .first)], leaving: item)
    }

    /// Pins an item in a widget of its own, added after the widget `after`,
    /// or first for nil. `widgetId`: the ID it is shown under until the
    /// server names it (`localWidgetId`), where the caller already draws it.
    public func itemPinApart(_ item: String, kind: SidebarArrangement.WidgetKind, after: String?, widgetId: String? = nil) {
        let spaceId = shownSpace.id
        let made = widgetId ?? Self.localPrefix + makeID()
        // An empty avatars widget is drawn nowhere: it is the one that shows.
        if kind == .avatars, let empty = shownSpace.widgets.firstIndex(where: { $0.kind == .avatars && $0.items.isEmpty }) {
            let widgets = shownSpace.widgets, id = widgets[empty].id
            named = named.filter { $0.value != id }
            named[made] = id
            var ops: [SidebarArrangement.Op] = [.itemMove(spaceId: spaceId, item: item, widgetId: id, after: .first)]
            if after != id, after != (empty > 0 ? widgets[empty - 1].id : nil) { ops.append(.widgetMove(spaceId: spaceId, widgetId: id, afterWidgetId: after)) }
            enqueue(ops, leaving: item)
            return
        }
        enqueue([.widgetCreate(spaceId: spaceId, widgetId: made, kind: kind, afterWidgetId: after),
                 .itemMove(spaceId: spaceId, item: item, widgetId: made, after: .first)], leaving: item)
    }

    /// An ID for a widget about to be made here (`itemPinApart`).
    public static func localWidgetId() -> String { localPrefix + ClientID.make() }

    /// To the top of the shown space's recents.
    public func itemUnpin(_ item: String) {
        enqueue([.itemMove(spaceId: shownSpace.id, item: item, widgetId: nil, after: .stays)], leaving: item)
    }

    /// Out of the shown space's sidebar, until it is opened, moved or raised.
    /// It only hides: the bot, task or channel is untouched.
    public func itemRemove(_ item: String) {
        enqueue([.itemRemove(spaceId: shownSpace.id, item: item)], leaving: item)
    }

    /// A split's two items stand on their own again where it stood.
    public func splitSeparate(_ item: String) {
        let space = shownSpace
        guard let split = space.splits.first(where: { $0.item == item }) else { return }
        enqueue(.splitRemove(spaceId: space.id, splitId: split.id))
    }

    /// Into a widget, or the recents for nil, at `place`.
    public func itemMove(_ item: String, widgetId: String?, after place: SidebarArrangement.Op.Place) {
        enqueue([.itemMove(spaceId: shownSpace.id, item: item, widgetId: widgetId, after: place)], leaving: item)
    }

    /// An item was opened: it joins the top of the recents unless it
    /// already stands in the space; one hidden there is shown again.
    public func itemOpened(_ item: String) {
        enqueue(.itemOpen(spaceId: shownSpace.id, item: item))
    }

    /// The person visited `key`, from wherever (`SidebarArrangement.visit`):
    /// sent once, the sidebar it answers kept. A server from before visits
    /// wants a space and refuses it: there the shown space's open is
    /// queued instead, for an item it knows.
    /// One made before the store runs and is online (a notification opening
    /// a conversation at launch) waits until it is.
    public func visit(_ key: String) {
        guard running, online else {
            visitsWaiting.removeAll { $0 == key }
            visitsWaiting = Array((visitsWaiting + [key]).suffix(Self.visitsKept))
            return
        }
        Task { await self.sendVisit(key) }
    }

    /// The visits made while it could not send, at most this many.
    static let visitsKept = 16

    private func sendWaitingVisits() {
        guard running, online, !visitsWaiting.isEmpty else { return }
        let waiting = visitsWaiting
        visitsWaiting = []
        for key in waiting { Task { await self.sendVisit(key) } }
    }

    private func sendVisit(_ key: String) async {
        do {
            let answer = try await routes.changeSidebarArrangement(SidebarArrangement.visit(key))
            guard running, let read = decoded(answer) else { return }
            adopt(read)
            publish()
        } catch let error as AgentClientError where Self.refusal(error) {
            if running, SidebarArrangement.isItem(key) { itemOpened(key) }
        } catch {}
    }

    // MARK: Folders

    /// A folder holding `items`, in that order, where the first one stands
    /// in the shown space; nil for one that can't be made. The ID it is
    /// shown under until the server names it.
    @discardableResult
    public func folderCreate(items: [String] = [], name: String? = nil) -> String? {
        let id = Self.localPrefix + makeID()
        let named = name.flatMap(Self.cleaned)
        return enqueue(.folderCreate(spaceId: shownSpace.id, folderId: id, name: named, items: items)) ? id : nil
    }

    /// Renames a folder for everyone who has it.
    public func folderRename(_ folderId: String, name: String) {
        guard let name = Self.cleaned(name) else { return }
        enqueue(.folderRename(spaceId: shownSpace.id, folderId: folderId, name: name))
    }

    /// Gives a folder an icon, art or an emoji (an icon's `darkColor` as the
    /// catalog has it), for everyone who has it.
    public func folderPick(_ folderId: String, _ pick: EntityPick, darkColor: String? = nil) {
        enqueue(.folderFace(spaceId: shownSpace.id, folderId: folderId, face: .pick(pick, darkColor: darkColor)))
    }

    /// Draws the custom icon a folder wears in another colour.
    public func folderRetint(_ folderId: String, color: String, darkColor: String? = nil) {
        enqueue(.folderFace(spaceId: shownSpace.id, folderId: folderId, face: .retint(color: color, darkColor: darkColor)))
    }

    /// Gives a folder a photo, or takes its picture away for nil.
    public func folderPhoto(_ folderId: String, jpeg: Data?) {
        guard let jpeg else {
            enqueue(.folderFace(spaceId: shownSpace.id, folderId: folderId, face: .none))
            return
        }
        // Never a server's path: it is only ever read from this phone.
        let path = "/local/folder-photo/" + makeID()
        pictures?.keepPicture(jpeg, path: path, thumbhash: nil)
        if !enqueue(.folderFace(spaceId: shownSpace.id, folderId: folderId, face: .photo(jpeg: jpeg, path: path))) { pictures?.dropPicture(path) }
    }

    /// Into a folder, or to `place` within it: out of its own place in the
    /// shown space, and out of any other folder.
    public func folderItemMove(_ folderId: String, item: String, after place: SidebarArrangement.Op.Place = .stays) {
        enqueue([.folderItemMove(spaceId: shownSpace.id, folderId: folderId, item: item, after: place)], leaving: item)
    }

    /// Out of a folder, for everyone: it stands right after the folder.
    public func folderItemRemove(_ folderId: String, item: String) {
        enqueue(.folderItemRemove(spaceId: shownSpace.id, folderId: folderId, item: item))
    }

    /// Ungroups a folder for everyone: its items stand where it stood.
    public func folderDelete(_ folderId: String) {
        enqueue(.folderDelete(spaceId: shownSpace.id, folderId: folderId))
    }

    /// Folds or unfolds a folder on this phone; nil turns it over.
    public func folderFold(_ folderId: String, collapsed fold: Bool? = nil) {
        let folderId = idOf(folderId)
        let fold = fold ?? !collapsed.contains(folderId)
        guard fold != collapsed.contains(folderId) else { return }
        if fold { collapsed.insert(folderId) } else { collapsed.remove(folderId) }
        save()
        publish()
    }

    /// A folder's link opened: shown unfolded, in the space it stands in
    /// (the shown one first), or joined on top of the shown space's recents.
    public func folderOpen(_ folderId: String) {
        let folderId = idOf(folderId)
        let item = SidebarArrangement.folderItem(folderId)
        if !shownSpace.places(item), let space = state.spaces.first(where: { $0.places(item) }) {
            spaceActivate(space.id)
        } else {
            enqueue(.itemOpen(spaceId: shownSpace.id, item: item))
        }
        folderFold(folderId, collapsed: false)
    }

    /// A name as the server takes one: trimmed, 64 characters at most, no
    /// control characters; nil for none.
    static func cleaned(_ name: String) -> String? {
        let kept = name.filter { !$0.unicodeScalars.allSatisfy(CharacterSet.controlCharacters.contains) }
        let trimmed = String(kept.trimmingCharacters(in: .whitespacesAndNewlines).prefix(64))
        return trimmed.isEmpty ? nil : trimmed
    }

    // MARK: Tests

    var queued: [Queued] { queue }
}
