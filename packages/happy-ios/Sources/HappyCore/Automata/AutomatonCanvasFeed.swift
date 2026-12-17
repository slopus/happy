import Foundation
import HappyWire

/// One automaton's canvas, followed while a screen holds it: read once
/// (`GET …/canvas`), then kept current from `automaton.canvas`. An event
/// carries a `genui` widget without its render and a `markdown` one
/// without its text; those are read whole (`GET …/canvas/widgets/{id}`)
/// before they are shown changed, so a card never blanks between. People
/// don't edit the canvas on a phone; they answer its forms.
public actor AutomatonCanvasFeed {
    public struct State: Equatable, Sendable {
        public var loaded = false
        /// False on a server without canvases (`404` on the read).
        public var available = true
        public var canvas = AutomataWire.Canvas()
        public var failed = false
        /// Forms on their way, by widget.
        public var submitting: Set<String> = []
        /// The fields the server refused, by widget, then by input name.
        public var formErrors: [String: [String: String]] = [:]
        /// Why the last answer went nowhere, in the server's words.
        public var formFailure: String?

        public init() {}

        /// The widgets waiting on a person, in the canvas's order.
        public var needingInput: [AutomataWire.Widget] { canvas.widgets.filter(\.needsInput) }
    }

    public nonisolated let automatonId: String
    private let routes: any AutomataRoutes
    private var state = State()
    private var listeners: [UUID: AsyncStream<State>.Continuation] = [:]
    private var holds = 0
    private var reading = false
    private var readAgain = false
    private var held: [AutomataWire.CanvasChange] = []
    /// Widgets being read whole, by ID, with the version asked for.
    private var completing: [String: String] = [:]
    private var submissionIds: [String: String] = [:]

    init(automatonId: String, routes: any AutomataRoutes) {
        self.automatonId = automatonId
        self.routes = routes
    }

    /// A canvas with no library: a fixture's, or a screen's own.
    public static func standalone(automatonId: String, routes: any AutomataRoutes) -> AutomatonCanvasFeed {
        AutomatonCanvasFeed(automatonId: automatonId, routes: routes)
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
        for listener in listeners.values { listener.yield(state) }
    }

    /// A screen holds the canvas: the first hold reads it.
    public func hold() {
        holds += 1
        if holds == 1 { load() }
    }

    public func release() {
        holds = max(0, holds - 1)
    }

    public func resync() {
        guard holds > 0 else { return }
        load()
    }

    private func load() {
        guard !reading else { readAgain = true; return }
        reading = true
        let (routes, id) = (routes, automatonId)
        Task {
            let result: Result<AutomataWire.Canvas, Error>
            do { result = .success(try await routes.canvas(id)) } catch { result = .failure(error) }
            self.landed(result)
        }
    }

    private func landed(_ result: Result<AutomataWire.Canvas, Error>) {
        reading = false
        let before = state
        switch result {
        case .success(let canvas):
            // A widget read whole since keeps its content while its version holds.
            var next = canvas
            for index in next.widgets.indices {
                next.widgets[index] = next.widgets[index].merged(over: state.canvas.widgets.first { $0.id == next.widgets[index].id })
            }
            state.canvas = next
            state.available = true
            state.failed = false
        case .failure(AgentClientError.status(404, _, _)):
            state.available = false
        case .failure:
            state.failed = true
        }
        state.loaded = true
        let changes = held
        held = []
        for change in changes { state.canvas = change.applied(to: state.canvas) }
        completeWidgets()
        if state != before { publish() }
        if readAgain { readAgain = false; load() }
    }

    /// One `automaton.canvas` change.
    public func receive(_ change: AutomataWire.CanvasChange) {
        guard change.automatonId == automatonId else { return }
        if reading { held.append(change); return }
        let before = state
        state.canvas = change.applied(to: state.canvas)
        completeWidgets()
        if state != before { publish() }
    }

    /// Reads whole every widget an event left partial.
    private func completeWidgets() {
        for widget in state.canvas.widgets where widget.content.partial && completing[widget.id] != widget.version {
            completing[widget.id] = widget.version
            let (routes, id, widgetId) = (routes, automatonId, widget.id)
            Task {
                let whole = try? await routes.canvasWidget(id, widgetId)
                self.completed(widgetId, whole)
            }
        }
    }

    private func completed(_ widgetId: String, _ whole: AutomataWire.Widget?) {
        completing[widgetId] = nil
        guard let whole, let index = state.canvas.widgets.firstIndex(where: { $0.id == widgetId }) else { return }
        // A newer one came meanwhile: it reads itself.
        guard state.canvas.widgets[index].version == whole.version || state.canvas.widgets[index].content.partial else { return }
        state.canvas.widgets[index] = whole
        publish()
    }

    // MARK: Forms

    /// Sends a widget's answers once, for the version shown; the canvas
    /// then shows what the server answered.
    @discardableResult
    public func submit(widgetId: String, element: String, values: [String: JSONValue]) async -> AutomataWire.FormReply {
        guard let widget = state.canvas.widgets.first(where: { $0.id == widgetId }), !state.submitting.contains(widgetId) else { return .failed }
        let id = submissionIds[widgetId] ?? ClientID.make()
        submissionIds[widgetId] = id
        state.submitting.insert(widgetId)
        state.formErrors[widgetId] = nil
        state.formFailure = nil
        publish()
        let submission = AutomataWire.FormSubmission(id: id, element: element, values: values, version: widget.version)
        let reply = await routes.submitCanvasForm(automatonId, widgetId: widgetId, submission: submission)
        state.submitting.remove(widgetId)
        switch reply {
        case .taken(let next), .answered(let next), .replaced(let next):
            submissionIds[widgetId] = nil
            if let index = state.canvas.widgets.firstIndex(where: { $0.id == widgetId }) {
                state.canvas.widgets[index] = next.merged(over: state.canvas.widgets[index])
            }
            completeWidgets()
        case .invalid(let fields):
            submissionIds[widgetId] = nil
            state.formErrors[widgetId] = fields
        case .refused(_, let message):
            state.formFailure = message ?? "The form couldn't be sent."
        case .failed:
            state.formFailure = "The form couldn't be sent. Try again."
        }
        publish()
        return reply
    }

    #if DEBUG
    /// A fixture's canvas, shown as if read.
    public func seed(_ canvas: AutomataWire.Canvas) {
        state.canvas = canvas
        state.loaded = true
        state.available = true
        publish()
    }
    #endif
}
