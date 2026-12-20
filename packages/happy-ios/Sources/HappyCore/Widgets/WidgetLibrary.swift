import Foundation
import HappyWire

/// Every live widget on one server, as the Widgets page, the sidebar and
/// the chat draw them (desktop's widgets store): read whole on start and on
/// every reconnect, and one by one on `widget.updated`, which is only a
/// hint. A read never brings back what was deleted here or by an event, and
/// an older copy never replaces a newer one (versions are UUIDv7, so they
/// order by time as text). A delete shows at once and comes back if the
/// server refuses it.
public actor WidgetLibrary {
    public struct State: Equatable, Sendable {
        /// Whether the list has been read once; until then a widget the
        /// chat names may still be on its way, so it isn't "removed".
        public var loaded = false
        /// Newest updated first.
        public var widgets: [Widget] = []

        public init(loaded: Bool = false, widgets: [Widget] = []) {
            self.loaded = loaded
            self.widgets = widgets
        }

        public func widget(_ id: String) -> Widget? { widgets.first { $0.id == id } }

        /// The widget sidebar `item` names, where the person may delete it
        /// (its creator, or a server owner; anyone on a server that gates
        /// nothing): what offers "Delete widget" in its sidebar menu.
        public func deletable(item: String, userId: String?, owner: Bool, gated: Bool) -> Widget? {
            guard let id = Widget.id(item: item), let widget = widget(id) else { return nil }
            return !gated || widget.deletable(by: userId, owner: owner) ? widget : nil
        }
    }

    private let routes: any WidgetRoutes
    private let makeID: @Sendable () -> String
    private var state = State()
    private var listeners: [UUID: AsyncStream<State>.Continuation] = [:]
    private var running = false
    private var reading = false
    private var readAgain = false
    /// Widgets read one by one now, and those asked for again meanwhile.
    private var readingOne: Set<String> = []
    private var readOneAgain: Set<String> = []
    /// Deleted here or said deleted: a list read that still has one keeps it out.
    private var gone: Set<String> = []

    public init(routes: any WidgetRoutes, makeID: @escaping @Sendable () -> String = ClientID.make) {
        self.routes = routes
        self.makeID = makeID
    }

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

    /// Starts following: the list is read now.
    public func start() async {
        guard !running else { return }
        running = true
        await read()
    }

    /// Stops following and forgets what was read: the server no longer has widgets.
    public func stop() {
        running = false
        gone = []
        set(State())
    }

    /// Reads the whole list again, as after a reconnect.
    public func resync() async {
        guard running else { return }
        await read()
    }

    /// `widget.updated`: the widget is read again, or dropped where deleted.
    public func receive(_ event: JSONValue) async {
        guard running, let told = Widget.Event.read(event) else { return }
        if told.deleted {
            gone.insert(told.widgetId)
            drop(told.widgetId)
            return
        }
        if let held = state.widget(told.widgetId), let version = told.version, held.version == version { return }
        await readOne(told.widgetId)
    }

    /// Deletes the widget: gone at once, back where the server refuses.
    public func delete(_ id: String) async throws {
        guard let held = state.widget(id) else { return }
        gone.insert(id)
        drop(id)
        // One mutation for the delete, however often it is sent. A 404 is a
        // refusal too: the widget comes back with the error, and the next
        // read settles whether it is there.
        let mutationId = makeID()
        do {
            try await routes.deleteWidget(id, mutationId: mutationId)
        } catch {
            gone.remove(id)
            if state.widget(id) == nil { set(State(loaded: state.loaded, widgets: Widget.sorted(state.widgets + [held]))) }
            throw error
        }
    }

    private func read() async {
        guard !reading else { readAgain = true; return }
        reading = true
        defer { reading = false }
        repeat {
            readAgain = false
            guard let read = try? await routes.widgets(), running else { continue }
            // What the server no longer lists is gone for good; what it does is new or kept.
            gone = gone.intersection(read.map(\.id))
            let held = Dictionary(state.widgets.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
            let next = read.filter { !gone.contains($0.id) }.map { widget in
                held[widget.id].map { $0.version > widget.version ? $0 : widget } ?? widget
            }
            set(State(loaded: true, widgets: Widget.sorted(next)))
        } while readAgain && running
    }

    private func readOne(_ id: String) async {
        guard !readingOne.contains(id) else { readOneAgain.insert(id); return }
        readingOne.insert(id)
        defer { readingOne.remove(id) }
        repeat {
            readOneAgain.remove(id)
            let read: Widget??
            do { read = .some(try await routes.widget(id)) } catch { read = nil }
            guard running, let read else { continue }
            guard let widget = read else {
                gone.insert(id)
                drop(id)
                continue
            }
            guard !gone.contains(id) else { continue }
            if let held = state.widget(id), held.version > widget.version { continue }
            set(State(loaded: state.loaded, widgets: Widget.sorted(state.widgets.filter { $0.id != id } + [widget])))
        } while readOneAgain.contains(id) && running
    }

    private func drop(_ id: String) {
        guard state.widget(id) != nil else { return }
        set(State(loaded: state.loaded, widgets: state.widgets.filter { $0.id != id }))
    }

    private func set(_ next: State) {
        guard next != state else { return }
        state = next
        for listener in listeners.values { listener.yield(next) }
    }
}

/// What a chat draws for a widget an agent presented.
public enum WidgetShown: Equatable, Sendable {
    /// The server keeps no widgets: the card as it was presented.
    case unserved
    /// The list isn't read yet: the card as it was presented meanwhile.
    case loading
    /// Deleted: the card as it was presented, said removed.
    case gone
    case live(Widget)

    public static func of(_ id: String, in state: WidgetLibrary.State?) -> WidgetShown {
        guard let state else { return .unserved }
        if let widget = state.widget(id) { return .live(widget) }
        return state.loaded ? .gone : .loading
    }
}
