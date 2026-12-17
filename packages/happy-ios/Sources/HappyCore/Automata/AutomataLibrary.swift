import Foundation
import HappyWire

/// One Happy Cloud server's automata, followed for as long as the account
/// is: read once (`GET /v0/automata`), then kept current from the
/// `automaton.*` events. Home lists the live ones under the bots; a `404`
/// on the list is a server without automata, which lists none. Runs off the
/// main thread; screens hear only states that changed.
public actor AutomataLibrary {
    public struct State: Equatable, Sendable {
        /// The first read answered (or failed).
        public var loaded = false
        /// False until read, and on a server without the route.
        public var available = false
        /// Every automaton the server lists, archived ones too, oldest first.
        public var automata: [AutomataWire.Automaton] = []
        public var failed = false

        public init() {}

        /// The ones home lists: not archived.
        public var live: [AutomataWire.Automaton] { automata.filter { !$0.isArchived } }

        public func automaton(_ id: String) -> AutomataWire.Automaton? { automata.first { $0.id == id } }
        public func automaton(agentId: String) -> AutomataWire.Automaton? { automata.first { $0.agentId == agentId } }
    }

    /// The events this library reads.
    public static let eventPrefix = "automaton."

    private let routes: any AutomataRoutes
    private var state = State()
    private var listeners: [UUID: AsyncStream<State>.Continuation] = [:]
    private var running = false
    private var reading = false
    private var readAgain = false
    /// Events that came while a read was out, laid over its answer.
    private var held: [JSONValue] = []
    private var canvases: [String: AutomatonCanvasFeed] = [:]

    public init(routes: any AutomataRoutes) {
        self.routes = routes
    }

    public nonisolated var routesForScreens: any AutomataRoutes { routes }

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
        for listener in listeners.values { listener.yield(state) }
    }

    public func start() {
        guard !running else { return }
        running = true
        load()
    }

    public func finish() {
        running = false
        held = []
        for listener in listeners.values { listener.finish() }
        listeners = [:]
    }

    /// Read again after a reconnect: events may have been missed.
    public func resync() async {
        guard running else { return }
        load()
        for feed in canvases.values { await feed.resync() }
    }

    /// One automaton's canvas, followed while a screen holds it.
    public func canvas(_ automatonId: String) -> AutomatonCanvasFeed {
        if let feed = canvases[automatonId] { return feed }
        let feed = AutomatonCanvasFeed(automatonId: automatonId, routes: routes)
        canvases[automatonId] = feed
        return feed
    }

    // MARK: Reading

    private func load() {
        guard running else { return }
        guard !reading else { readAgain = true; return }
        reading = true
        let routes = routes
        Task {
            let result: Result<[AutomataWire.Automaton], Error>
            do { result = .success(try await routes.automata()) } catch { result = .failure(error) }
            self.landed(result)
        }
    }

    private func landed(_ result: Result<[AutomataWire.Automaton], Error>) {
        reading = false
        guard running else { return }
        let before = state
        switch result {
        case .success(let list):
            state.automata = list
            state.available = true
            state.failed = false
        case .failure(AgentClientError.status(let status, _, _)) where status == 404 || status == 405 || status == 501:
            // A server without automata: nothing listed.
            state.available = false
            state.automata = []
        case .failure:
            state.failed = true
        }
        state.loaded = true
        let events = held
        held = []
        for event in events { apply(event) }
        if state != before { publish() }
        if readAgain { readAgain = false; load() }
    }

    // MARK: Events

    /// One `automaton.*` event from the account's stream.
    public func receive(_ event: JSONValue) async {
        guard running, let type = event["type"]?.stringValue, type.hasPrefix(Self.eventPrefix) else { return }
        if type == "automaton.canvas" {
            if let change = AutomataWire.CanvasChange.decode(event["payload"]), let feed = canvases[change.automatonId] {
                await feed.receive(change)
            }
            return
        }
        if reading { held.append(event); return }
        let before = state
        apply(event)
        if state != before { publish() }
    }

    private func apply(_ event: JSONValue) {
        guard let type = event["type"]?.stringValue, let payload = event["payload"] else { return }
        let decoded = Self.reduce(state.automata, type: type, payload: payload)
        if let list = decoded.list { state.automata = list }
        if let id = decoded.refetch { refetch(id) }
    }

    /// `automata` after one event: the list as it now is (nil for no
    /// change), and an automaton to read again where the event says too
    /// little (a change to one not held, a new avatar).
    static func reduce(_ automata: [AutomataWire.Automaton], type: String, payload: JSONValue) -> (list: [AutomataWire.Automaton]?, refetch: String?) {
        var list = automata
        switch type {
        case "automaton.created":
            guard let value = payload["automaton"],
                  let automaton = try? JSONDecoder().decode(AutomataWire.Automaton.self, from: JSONEncoder().encode(value)) else { return (nil, nil) }
            if let index = list.firstIndex(where: { $0.id == automaton.id }) { list[index] = automaton } else { list.append(automaton) }
            return (list, nil)
        case "automaton.archived", "automaton.unarchived":
            guard let id = payload["automatonId"]?.stringValue else { return (nil, nil) }
            guard let index = list.firstIndex(where: { $0.id == id }) else { return (nil, id) }
            list[index].archivedAt = type == "automaton.archived" ? (payload["archivedAt"]?.numberValue ?? Conversation.now()) : nil
            return (list, nil)
        case "automaton.status":
            guard let id = payload["automatonId"]?.stringValue else { return (nil, nil) }
            guard let index = list.firstIndex(where: { $0.id == id }) else { return (nil, id) }
            if let value = payload["changes"]?["status"], let status = try? JSONDecoder().decode(AutomataWire.Status.self, from: JSONEncoder().encode(value)) {
                list[index].status = status
            }
            if let version = payload["version"]?.stringValue { list[index].version = version }
            return (list, nil)
        case "automaton.updated":
            guard let id = payload["automatonId"]?.stringValue else { return (nil, nil) }
            guard let index = list.firstIndex(where: { $0.id == id }), let changes = payload["changes"] else { return (nil, id) }
            var automaton = list[index]
            var refetch = false
            if let name = changes["name"]?.stringValue { automaton.name = name }
            if let model = changes["model"], let decoded = try? JSONDecoder().decode(AutomataWire.Model.self, from: JSONEncoder().encode(model)) { automaton.model = decoded }
            if let instructions = changes["instructions"] { automaton.instructions = instructions.stringValue }
            if let pending = changes["replyPending"] {
                automaton.replyPending = pending["since"]?.numberValue.map(AutomataWire.ReplyPending.init(since:))
            }
            if let archivedAt = changes["archivedAt"] { automaton.archivedAt = archivedAt.numberValue }
            if let avatar = changes["avatar"] {
                if avatar.objectValue == nil { automaton.avatar = nil }
                else if let decoded = try? JSONDecoder().decode(AutomataWire.Avatar.self, from: JSONEncoder().encode(avatar)) { automaton.avatar = decoded }
                else { refetch = true }
            }
            if let updatedAt = changes["updatedAt"]?.numberValue { automaton.updatedAt = updatedAt }
            if let version = payload["version"]?.stringValue { automaton.version = version }
            list[index] = automaton
            return (list, refetch ? id : nil)
        default:
            return (nil, nil)
        }
    }

    private func refetch(_ id: String) {
        let routes = routes
        Task {
            guard let automaton = try? await routes.automaton(id) else { return }
            self.adopt(automaton)
        }
    }

    private func adopt(_ automaton: AutomataWire.Automaton) {
        guard running else { return }
        let before = state
        if let index = state.automata.firstIndex(where: { $0.id == automaton.id }) { state.automata[index] = automaton } else { state.automata.append(automaton) }
        if state != before { publish() }
    }

    #if DEBUG
    /// A fixture's list, shown as if read.
    public func seed(_ automata: [AutomataWire.Automaton]) {
        running = true
        state.automata = automata
        state.available = true
        state.loaded = true
        publish()
    }
    #endif
}
