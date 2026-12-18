import Foundation

/// One phone screen's viewer of the personal browser (API.md, "Viewer
/// streams"): the stream kept open while the screen shows, what the daemon
/// last said about its Chrome, this viewer's input, and its frames handed to
/// whoever draws them, as Happy Desktop's `accountBrowserStore` does.
///
/// Control: whoever last sent input or `control` drives the page, and the
/// page is laid out at the controller's viewport. The daemon applies a
/// viewer's size only while it controls, so the viewport is said again each
/// time this viewer takes the page: right after the input that took it, so
/// the input lands on the layout it was aimed at, and when the daemon hands
/// it control by itself.
///
/// Everything here runs off the main thread: the socket, decoding, the frame
/// queue. The screen hears a snapshot only when it changed.
public actor PersonalBrowserClient {
    public enum Connection: Equatable, Sendable {
        case connecting
        case open
        /// The stream broke; another is tried shortly.
        case reconnecting
        /// This Happy Agent has no personal browser (`404`).
        case unsupported
        /// The browser is the owner's, and this isn't them (`403`).
        case forbidden
        /// The phone was unpaired, or its sign-in ended (`401`).
        case revoked
    }

    /// Something asked for here that the browser refused.
    public struct Failure: Equatable, Sendable {
        /// Tells one failure from the next with the same words.
        public var serial: Int
        public var code: String?
        public var message: String?
    }

    /// The page's display area here, in points, and the screen's scale.
    public struct Viewport: Equatable, Sendable {
        public var width: Int
        public var height: Int
        public var scale: Double

        public init(width: Int, height: Int, scale: Double) { self.width = width; self.height = height; self.scale = scale }
    }

    public struct Snapshot: Equatable, Sendable {
        public var connection: Connection = .connecting
        public var viewerId: String?
        public var browser: PersonalBrowserState?
        /// Where typing goes, while it goes into a field of the active tab.
        public var focus: PersonalBrowserFocus?
        public var failure: Failure?
        /// Prompts answered here the daemon still lists.
        public var answered: Set<String> = []

        public init() {}

        /// Whether this viewer drives the page.
        public var controlling: Bool {
            guard let viewerId, let controller = browser?.controller else { return false }
            return controller.id == viewerId
        }

        /// The viewer driving the page, when it isn't this one.
        public var otherController: PersonalBrowserState.Viewer? {
            guard let controller = browser?.controller, controller.id != viewerId else { return nil }
            return controller
        }

        /// Prompts to answer here, oldest first.
        public var prompts: [PersonalBrowserPrompt] { (browser?.prompts ?? []).filter { !answered.contains($0.id) } }
    }

    public struct Timing: Sendable {
        /// Waits between attempts after a lost stream.
        public var reconnect: [Duration]
        /// The wait after a `404`, in case the daemon is updated.
        public var unsupportedRetry: Duration
        /// A size reported while it changes is sent once it settles.
        public var viewportSettle: Duration
        /// Scrolls are summed and sent at most this often.
        public var wheelInterval: Duration

        public init(reconnect: [Duration], unsupportedRetry: Duration, viewportSettle: Duration, wheelInterval: Duration) {
            self.reconnect = reconnect; self.unsupportedRetry = unsupportedRetry
            self.viewportSettle = viewportSettle; self.wheelInterval = wheelInterval
        }

        public static let standard = Timing(reconnect: [.milliseconds(500), .seconds(1), .seconds(2), .seconds(5), .seconds(10)],
                                            unsupportedRetry: .seconds(30), viewportSettle: .milliseconds(120), wheelInterval: .milliseconds(16))
    }

    public struct Handlers: Sendable {
        public var snapshot: @Sendable (Snapshot) -> Void
        /// A frame to draw; call `drawn` once it is on screen.
        public var frame: @Sendable (PersonalBrowserFrame) -> Void
        /// The page's selection, copied or cut at this viewer's request.
        public var clipboard: @Sendable (String) -> Void

        public init(snapshot: @escaping @Sendable (Snapshot) -> Void, frame: @escaping @Sendable (PersonalBrowserFrame) -> Void,
                    clipboard: @escaping @Sendable (String) -> Void) {
            self.snapshot = snapshot; self.frame = frame; self.clipboard = clipboard
        }
    }

    private let name: String
    private let service: any PersonalBrowserService
    private let timing: Timing
    private var handlers: Handlers?
    private var snapshot = Snapshot()
    private var published: Snapshot?
    private var runner: Task<Void, Never>?
    private var channel: (any PersonalBrowserChannel)?
    /// Bumped by each stream, so what an old one owed is dropped.
    private var generation = 0
    private var failures = 0
    private var failureSerial = 0
    private var viewport: Viewport?
    private var viewportFlush: Task<Void, Never>?
    /// The size last said on this stream.
    private var saidViewport: Viewport?
    /// This viewer sent input since the daemon last said who controls.
    private var claimed = false
    private var frames = PersonalBrowserFrameQueue()
    private var outgoing: [Data] = []
    private var pumping = false
    private var copies = 0
    private var wheel: (x: Double, y: Double, deltaX: Double, deltaY: Double)?
    private var wheelFlush: Task<Void, Never>?

    public init(name: String, service: any PersonalBrowserService, timing: Timing = .standard) {
        self.name = name; self.service = service; self.timing = timing
    }

    public func observe(_ handlers: Handlers) {
        self.handlers = handlers
        published = snapshot
        handlers.snapshot(snapshot)
    }

    /// Opens the stream, and keeps one open until `stop`.
    public func start() {
        guard runner == nil else { return }
        runner = Task { await self.run() }
    }

    /// Closes the stream: the viewer leaves, and the daemon starts its
    /// idle countdown when it was the last.
    public func stop() async {
        runner?.cancel()
        runner = nil
        generation += 1
        let closing = channel
        detach()
        update { $0.connection = .connecting }
        await closing?.close()
    }

    // MARK: The stream

    private func run() async {
        while !Task.isCancelled {
            guard let wait = await attempt(), !Task.isCancelled else { return }
            if snapshot.connection != .unsupported { update { $0.connection = .reconnecting } }
            try? await Task.sleep(for: wait)
        }
    }

    /// One stream, from attaching to its end: how long to wait before the
    /// next, or nil when there is to be none. What it leaves behind is
    /// cleared only while it is still the current stream, so a stream
    /// stopped and started again is never cleared by the old one.
    private func attempt() async -> Duration? {
        var opened: (any PersonalBrowserChannel)?
        var mine = generation
        defer {
            if mine == generation { detach() }
            if let opened { Task { await opened.close() } }
        }
        do {
            let channel = try await service.attachPersonalBrowser(name: name)
            guard !Task.isCancelled else { await channel.close(); return nil }
            generation += 1
            mine = generation
            opened = channel
            self.channel = channel
            try await read(channel, generation: mine)
            return delay()
        } catch let refusal as TunnelRefusal {
            switch refusal.status {
            case 401: update { $0.connection = .revoked }; return nil
            case 403: update { $0.connection = .forbidden }; return nil
            case 404: update { $0.connection = .unsupported }; return timing.unsupportedRetry
            default: return delay()
            }
        } catch AgentClientError.revoked {
            update { $0.connection = .revoked }
            return nil
        } catch {
            return delay()
        }
    }

    private func delay() -> Duration {
        defer { failures += 1 }
        return timing.reconnect[min(failures, timing.reconnect.count - 1)]
    }

    private func detach() {
        channel = nil
        outgoing.removeAll()
        frames.reset()
        wheel = nil
        wheelFlush?.cancel(); wheelFlush = nil
        viewportFlush?.cancel(); viewportFlush = nil
        claimed = false
        update { $0.viewerId = nil; $0.focus = nil }
    }

    private func read(_ channel: any PersonalBrowserChannel, generation: Int) async throws {
        while let message = try await channel.receive() {
            guard generation == self.generation else { return }
            #if DEBUG
            dispatchPrecondition(condition: .notOnQueue(.main))
            #endif
            switch message {
            case .text(let data):
                guard let decoded = try? PersonalBrowserDaemonMessage.decode(data) else { continue }
                heard(decoded)
            case .binary(let data):
                // Frames before `hello` belong to no viewer yet.
                guard snapshot.viewerId != nil, let frame = try? PersonalBrowserFrame.decode(data) else { continue }
                act(frames.arrived(frame))
            }
        }
    }

    private func heard(_ message: PersonalBrowserDaemonMessage) {
        switch message {
        case .hello(let viewerId, _, let browser):
            failures = 0
            frames.reset()
            update {
                $0.connection = .open
                $0.viewerId = viewerId
                $0.browser = browser
                $0.answered = []
            }
            claimed = snapshot.controlling
            sendViewport()
        case .browser(let browser):
            guard snapshot.browser.map({ browser.revision >= $0.revision }) ?? true else { return }
            accept(browser)
        case .focus(let focus):
            update { $0.focus = focus.editable ? focus : nil }
        case .clipboard(_, let text):
            handlers?.clipboard(text)
        case .error(let code, let message):
            fail(code: code, message: message)
        case .ping, .unknown:
            break
        }
    }

    /// The daemon's new word on its browser. Control handed to this viewer
    /// by the daemon (the controller left) sizes the page here.
    private func accept(_ browser: PersonalBrowserState) {
        let wasControlling = snapshot.controlling
        update {
            $0.browser = browser
            $0.answered = $0.answered.filter { id in browser.prompts.contains { $0.id == id } }
            // A field in a tab that is no longer in front takes no typing.
            if let tabId = $0.focus?.tabId, tabId != browser.activeTabId { $0.focus = nil }
        }
        // Input that took the page sent the size with it already.
        if snapshot.controlling {
            if !wasControlling, !claimed { sendViewport() }
            claimed = true
        } else {
            claimed = false
        }
    }

    // MARK: Frames

    private func act(_ actions: [PersonalBrowserFrameQueue.Action]) {
        for action in actions {
            switch action {
            case .draw(let frame): handlers?.frame(frame)
            case .ack(let frameId): enqueue(.ack(frameId: frameId))
            }
        }
    }

    /// The frame is on screen; the daemon may send the next.
    public func drawn(_ frameId: Int) {
        act(frames.drawn(frameId))
    }

    // MARK: Input

    /// The display area changed. The first is said at once; later ones
    /// once they settle, so a rotation or the keyboard says one size.
    public func setViewport(_ next: Viewport) {
        guard next != viewport else { return }
        let first = viewport == nil
        viewport = next
        viewportFlush?.cancel()
        if first { sendViewport(); return }
        let wait = timing.viewportSettle
        viewportFlush = Task {
            try? await Task.sleep(for: wait)
            guard !Task.isCancelled else { return }
            self.sendViewport(unlessSaid: true)
        }
    }

    /// `unlessSaid`: a size that came back to the one last said (the
    /// keyboard up and down again) isn't said again. Opening, taking
    /// control and being handed it always say it.
    private func sendViewport(unlessSaid: Bool = false) {
        viewportFlush?.cancel(); viewportFlush = nil
        guard let viewport, snapshot.viewerId != nil else { return }
        if unlessSaid, viewport == saidViewport { return }
        saidViewport = viewport
        enqueue(.viewport(width: viewport.width, height: viewport.height, deviceScaleFactor: viewport.scale))
    }

    /// Input for the page, in order. The first input takes control.
    public func input(_ messages: [PersonalBrowserViewerMessage]) {
        guard snapshot.viewerId != nil else { return }
        flushWheel()
        for message in messages { enqueue(message) }
        if messages.contains(where: \.takesControl) { claim() }
    }

    /// Takes the page without sending it anything.
    public func takeControl() { input([.control]) }

    /// A scroll by CSS pixels at a point on the frame. Scrolls are summed
    /// and sent at most once per display frame.
    public func scroll(x: Double, y: Double, deltaX: Double, deltaY: Double) {
        guard snapshot.viewerId != nil else { return }
        let summed = wheel.map { ($0.deltaX + deltaX, $0.deltaY + deltaY) } ?? (deltaX, deltaY)
        wheel = (x, y, summed.0, summed.1)
        guard wheelFlush == nil else { return }
        let wait = timing.wheelInterval
        wheelFlush = Task {
            try? await Task.sleep(for: wait)
            guard !Task.isCancelled else { return }
            self.flushWheel()
        }
    }

    private func flushWheel() {
        wheelFlush?.cancel(); wheelFlush = nil
        guard let pending = wheel else { return }
        wheel = nil
        guard pending.deltaX != 0 || pending.deltaY != 0 else { return }
        enqueue(.wheel(x: pending.x, y: pending.y, deltaX: pending.deltaX, deltaY: pending.deltaY))
        claim()
    }

    private func claim() {
        guard !claimed else { return }
        claimed = true
        sendViewport()
    }

    /// Asks for the page's selection; it arrives through `clipboard`.
    public func copy(cut: Bool) {
        copies += 1
        let id = "c\(copies)"
        input([cut ? .cut(requestId: id) : .copy(requestId: id)])
    }

    // MARK: Routes

    /// A route; its answer's browser is taken when it is newer.
    public func perform(_ route: PersonalBrowserRoute) async {
        do {
            if let browser = try await service.personalBrowser(route), snapshot.browser.map({ browser.revision >= $0.revision }) ?? true {
                accept(browser)
            }
        } catch let refusal as PersonalBrowserRefusal {
            fail(code: refusal.code, message: refusal.message, status: refusal.status)
        } catch is CancellationError {
        } catch {
            fail(code: nil, message: nil)
        }
    }

    public func answer(_ promptId: String, _ answer: PersonalBrowserAnswer) async {
        update { $0.answered.insert(promptId) }
        await perform(.answer(promptId: promptId, answer))
    }

    /// Hands files to a file chooser. One that can't be uploaded still
    /// answers the chooser, with nothing, so the page doesn't wait on it.
    public func answer(_ promptId: String, files: [(name: String, data: Data)]) async {
        update { $0.answered.insert(promptId) }
        var ids: [String] = []
        do {
            for file in files { ids.append(try await service.uploadToPersonalBrowser(name: file.name, data: file.data)) }
        } catch {
            if let refusal = error as? PersonalBrowserRefusal { fail(code: refusal.code, message: refusal.message, status: refusal.status) }
            else { fail(code: nil, message: nil) }
            ids = []
        }
        await perform(.answer(promptId: promptId, .file(uploadIds: ids)))
    }

    /// Closes the window on the computer and brings the browser back here.
    public func bringBack() async {
        await perform(.stop)
        await perform(.start)
    }

    public func dismissFailure(_ serial: Int) {
        guard snapshot.failure?.serial == serial else { return }
        update { $0.failure = nil }
    }

    private func fail(code: String?, message: String?, status: Int? = nil) {
        failureSerial += 1
        let code = code ?? status.flatMap { $0 == 409 ? "browser_in_window" : $0 == 503 ? "browser_unavailable" : nil }
        update { $0.failure = Failure(serial: failureSerial, code: code, message: message) }
    }

    // MARK: Sending

    private func enqueue(_ message: PersonalBrowserViewerMessage) {
        guard channel != nil else { return }
        outgoing.append(message.encoded())
        guard !pumping else { return }
        pumping = true
        Task { await self.pump() }
    }

    /// Messages go one at a time, in the order they were made.
    private func pump() async {
        defer { pumping = false }
        while !outgoing.isEmpty, let channel {
            let next = outgoing.removeFirst()
            let generation = generation
            do { try await channel.send(text: next) } catch {
                // The read loop sees the stream end and reconnects.
                if generation == self.generation { outgoing.removeAll() }
                return
            }
        }
    }

    private func update(_ change: (inout Snapshot) -> Void) {
        change(&snapshot)
        guard snapshot != published else { return }
        published = snapshot
        handlers?.snapshot(snapshot)
    }
}
