import Foundation
import HappyWire

/// One automaton's canvas, followed while a screen holds it: read once
/// (`GET …/canvas`), then kept current from `automaton.canvas`. An event
/// carries a `genui` widget without its render and a `markdown` one
/// without its text; those are read whole (`GET …/canvas/widgets/{id}`)
/// before they are shown changed, so a card never blanks between. On a phone
/// people answer its forms and dismiss the answered ones; they move nothing.
public actor AutomatonCanvasFeed {
    public struct State: Equatable, Sendable {
        public var loaded = false
        /// False on a server without canvases (`404` on the read).
        public var available = true
        public var canvas = AutomataWire.Canvas()
        public var failed = false
        /// Forms on their way, by widget.
        public var submitting: Set<String> = []
        /// Answered forms on their way off the canvas, by widget.
        public var dismissing: Set<String> = []
        /// Activities that completed or are gone: their widgets aren't drawn.
        public var ended: Set<String> = []
        /// How often each activity shown has changed, for its card to be read again.
        public var activityNews: [String: Int] = [:]

        public init() {}

        /// The canvas as it is drawn (`AutomataWire.Canvas.shown`).
        public var shown: AutomataWire.Canvas { canvas.shown(ended: ended) }

        /// The widgets waiting on a person, in the canvas's order; one whose
        /// new content is still being read waits until it shows it.
        public var needingInput: [AutomataWire.Widget] { canvas.widgets.filter { $0.needsInput && !$0.content.partial } }
    }

    public nonisolated let automatonId: String
    private let routes: any AutomatonCanvasRoutes
    private var state = State()
    private var listeners: [UUID: AsyncStream<State>.Continuation] = [:]
    private var holds = 0
    private var reading = false
    private var readAgain = false
    private var held: [AutomataWire.CanvasChange] = []
    /// Widgets being read whole, by ID, with the version asked for.
    private var completing: [String: String] = [:]
    private var submissionIds: [String: String] = [:]
    /// Reads that failed in a row, and the next try's wait.
    private var failures = 0
    private var retrying: Task<Void, Never>?

    init(automatonId: String, routes: any AutomatonCanvasRoutes) {
        self.automatonId = automatonId
        self.routes = routes
    }

    /// A canvas with no engine: a fixture's, or a screen's own.
    public static func standalone(automatonId: String, routes: any AutomatonCanvasRoutes) -> AutomatonCanvasFeed {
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
        if holds == 0 { retrying?.cancel(); retrying = nil }
    }

    public func resync() {
        guard holds > 0 else { return }
        load()
    }

    private func load() {
        guard !reading else { readAgain = true; return }
        retrying?.cancel(); retrying = nil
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
            failures = 0
        case .failure(AgentClientError.status(404, _, _)):
            state.available = false
        case .failure:
            state.failed = true
            failures += 1
            retry(after: failures)
        }
        state.loaded = true
        let changes = held
        held = []
        for change in changes { state.canvas = change.applied(to: state.canvas) }
        completeWidgets()
        if state != before { publish() }
        if readAgain { readAgain = false; load() }
    }

    /// Tries a failed read again while a screen holds the canvas: 2 s on,
    /// then twice as long each time, 30 s at most.
    private func retry(after failures: Int) {
        guard holds > 0 else { return }
        let wait = min(30, 1 << min(failures, 5))
        retrying = Task { [weak self] in
            try? await Task.sleep(for: .seconds(wait))
            guard !Task.isCancelled else { return }
            await self?.resync()
        }
    }

    /// One `automaton.canvas` change; nothing is kept current while no
    /// screen holds the canvas, which reads it whole when one does. One
    /// that can't be read, or that follows a change never heard, has the
    /// canvas read again whole.
    public func receive(_ change: AutomataWire.CanvasChange) {
        guard holds > 0, change.automatonId == automatonId else { return }
        if reading {
            if change.unreadable { readAgain = true } else { held.append(change) }
            return
        }
        let before = state
        let follows = change.previousVersion == nil || state.canvas.version == nil || change.previousVersion == state.canvas.version
        if !change.unreadable {
            state.canvas = change.applied(to: state.canvas)
            completeWidgets()
        }
        if state != before { publish() }
        if change.unreadable || !follows { load() }
    }

    /// An `activity.` event: an activity shown here is read again by its
    /// card, and one that completed is no longer drawn.
    public func receiveActivity(_ activity: JSONValue) {
        guard holds > 0, let id = activity["id"]?.stringValue, shows(activity: id) else { return }
        if activity["state"]?.stringValue == "completed" { return activityEnded(id) }
        state.activityNews[id, default: 0] += 1
        publish()
    }

    /// An activity completed or is gone, as its own read said.
    public func activityEnded(_ id: String) {
        guard state.ended.insert(id).inserted else { return }
        publish()
    }

    private func shows(activity id: String) -> Bool {
        state.canvas.widgets.contains { $0.content == .activity(activityId: id) }
    }

    /// Reads whole every widget an event left partial.
    private func completeWidgets() {
        for widget in state.canvas.widgets where widget.content.partial && completing[widget.id] != widget.version {
            completing[widget.id] = widget.version
            let (routes, id, widgetId, version) = (routes, automatonId, widget.id, widget.version)
            Task {
                var whole: AutomataWire.Widget?
                for attempt in 0..<3 {
                    if attempt > 0 { try? await Task.sleep(for: .seconds(attempt * 2)) }
                    whole = try? await routes.canvasWidget(id, widgetId)
                    if whole != nil { break }
                }
                self.completed(widgetId, version: version, whole)
            }
        }
    }

    private func completed(_ widgetId: String, version: String, _ whole: AutomataWire.Widget?) {
        if completing[widgetId] == version { completing[widgetId] = nil }
        guard let whole, let index = state.canvas.widgets.firstIndex(where: { $0.id == widgetId }) else { return }
        // A newer one came meanwhile: it reads itself.
        let held = state.canvas.widgets[index]
        guard held.version == whole.version || (held.version == version && whole.updatedAt >= held.updatedAt) else { return }
        state.canvas.widgets[index] = whole
        publish()
    }

    // MARK: Forms

    /// Sends a widget's answers once, for the version shown; the canvas
    /// then shows what the server answered. One whose new content is still
    /// being read takes none: what the person sees is no longer what it asks.
    @discardableResult
    public func submit(widgetId: String, element: String, values: [String: JSONValue]) async -> AutomataWire.FormReply {
        guard let widget = state.canvas.widgets.first(where: { $0.id == widgetId }), !widget.content.partial,
              !state.submitting.contains(widgetId) else { return .failed }
        let id = submissionIds[widgetId] ?? ClientID.make()
        submissionIds[widgetId] = id
        state.submitting.insert(widgetId)
        publish()
        let submission = AutomataWire.FormSubmission(id: id, element: element, values: values, version: widget.version)
        let reply = await routes.submitCanvasForm(automatonId, widgetId: widgetId, submission: submission)
        state.submitting.remove(widgetId)
        switch reply {
        case .taken(let next), .answered(let next), .replaced(let next):
            submissionIds[widgetId] = nil
            adopt(next)
        case .invalid, .refused: submissionIds[widgetId] = nil
        // It may have arrived: the next try goes under the same ID.
        case .failed: break
        }
        publish()
        return reply
    }

    /// Takes an answered form off the canvas: gone here at once, and back
    /// where the server refuses.
    public func dismiss(widgetId: String) async {
        guard let widget = state.canvas.widgets.first(where: { $0.id == widgetId }), widget.isAnswered, state.dismissing.insert(widgetId).inserted else { return }
        publish()
        do {
            try await routes.dismissCanvasWidget(automatonId, widgetId: widgetId, version: widget.version)
            state.canvas.widgets.removeAll { $0.id == widgetId && $0.version == widget.version }
        } catch {
            // Changed, or gone already: as the server has it.
            resync()
        }
        state.dismissing.remove(widgetId)
        publish()
    }

    /// `next` as the server answered it, in place of the one held.
    private func adopt(_ next: AutomataWire.Widget) {
        guard let index = state.canvas.widgets.firstIndex(where: { $0.id == next.id }) else { return }
        state.canvas.widgets[index] = next.merged(over: state.canvas.widgets[index])
        completeWidgets()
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
