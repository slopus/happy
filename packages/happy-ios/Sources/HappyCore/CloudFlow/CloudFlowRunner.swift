import Foundation

/// What an effect's work answered, and why when it didn't go through (the
/// error, for the screen to put into words). The model takes the result
/// alone.
public struct CloudFlowAnswer<Result: Sendable>: Sendable {
    public var result: Result
    public var why: (any Error)?

    public init(_ result: Result, why: (any Error)? = nil) {
        self.result = result
        self.why = why
    }
}

/// An effect that wasn't answered within its time limit: `failed`.
public struct CloudFlowTimedOut: Error, Equatable, Sendable {
    public init() {}
}

/// How long each effect that answers later may take. Past it the model is
/// told `failed`, and what was asked goes on unwaited: its late answer is
/// nobody's.
public struct CloudFlowLimits: Sendable {
    public var load: Duration? = .seconds(30)
    public var create: Duration? = .seconds(30)
    public var ask: Duration? = .seconds(30)
    /// Nil: `enter` may wait on the person (the member's profile), which
    /// no clock ends; its work limits each of its own requests instead.
    public var enter: Duration?

    public init() {}
}

/// What the model asks of the code around it
/// (`packages/happy-cloud-flow/README.md`): the network and the device
/// behind each effect. The runner calls these and nothing else does:
///
/// - `load`, `create`, `ask` and `enter` answer exactly once, whatever
///   happens; the runner gives the answer to the model under the effect's
///   ticket, and `failed` in its place past the time limit.
/// - Nothing here saves a waitlisted server or opens one on its own: only
///   `keep` and `open` do, when the model says so.
/// - The account and the waitlist setting are read in `load` and nowhere
///   else.
/// - `keep` and `enter` use the pass of the `admitted` answer they are
///   given: no second token is asked for.
@MainActor
public protocol CloudFlowWork: AnyObject {
    associatedtype Server: Equatable & Sendable
    associatedtype Name: Equatable & Sendable
    associatedtype Pass: Equatable & Sendable
    associatedtype Account: Equatable & Sendable
    typealias Model = CloudFlow<Server, Name, Pass, Account>
    typealias Answer = CloudFlowAnswer<Model.Result>

    /// `GET /v1/servers`: `home`, `failed` or `expired`.
    func load() async -> Answer
    /// `POST /v1/servers`: `created`, `rejected`, `failed` or `expired`.
    func create(_ name: Name) async -> Answer
    /// A token for the server, then the server's own answer:
    /// `admitted(access, pass)`, `failed` or `expired`.
    func ask(_ server: Server) async -> Answer
    /// Signs the device in with the pass, the profile if asked for, and
    /// saves the connection: `ready` or `failed`.
    func enter(_ server: Server, with pass: Pass) async -> Answer
    /// Saves the server on the device, waitlisted, with the pass. Local,
    /// at once. `home`: the list its screen is over, nil for a kept server.
    func keep(_ server: Server, with pass: Pass, under home: Model.Home?)
    /// Opens the server and ends the flow.
    func open(_ server: Server)
    /// Ends the account's session.
    func signOut()
    /// Takes the flow off screen.
    func close()
}

/// The one owner of Happy Cloud's `Flow`. Every tap and every network
/// answer comes in through `send`, which is the only thing that changes
/// the flow: `CloudFlow.step` says what it becomes and what to do, the
/// runner does it (`CloudFlowWork`), and `onStep` hears, to draw
/// `flow.screen`.
///
/// Each effect with a ticket is answered exactly once: by its work, or by
/// `failed` once its time limit has passed, whichever is first; the other
/// is dropped. The answer is an event like any other, so one that comes
/// for a screen the person left, or an account they signed out of, meets
/// a flow that no longer waits for its ticket and changes nothing.
@MainActor
public final class CloudFlowRunner<Work: CloudFlowWork> {
    public typealias Model = Work.Model

    /// One step taken: the event, what it made of the flow, and why an
    /// answer said what it said.
    public struct Step {
        public let before: Model.Flow
        public let event: Model.Event
        public let after: Model.Flow
        public let effects: [Model.Effect]
        public let why: (any Error)?
        /// Whether the step did anything. An answer nobody waited for
        /// never does (`stale_ignored`), so its `why` is nobody's either.
        public var changed: Bool { before != after || !effects.isEmpty }
    }

    public private(set) var flow = Model.Flow.start
    public var screen: Model.Screen { flow.screen }
    public var limits = CloudFlowLimits()
    /// The clock the limits run on; a test's own.
    public var sleep: @Sendable (Duration) async -> Void = { try? await Task.sleep(for: $0) }
    /// Hears every step, after its effects have been started.
    public var onStep: ((Step) -> Void)?

    private weak var work: Work?
    private var waiting: [(Model.Event, (any Error)?)] = []
    private var stepping = false

    public init(work: Work) {
        self.work = work
    }

    /// A tap, or an answer. An event sent while another is being taken
    /// (from inside an effect's work, say) is taken right after it, in order.
    public func send(_ event: Model.Event, why: (any Error)? = nil) {
        waiting.append((event, why))
        guard !stepping else { return }
        stepping = true
        defer { stepping = false }
        while !waiting.isEmpty {
            let (event, why) = waiting.removeFirst()
            let before = flow
            let (after, effects) = Model.step(before, event)
            flow = after
            for effect in effects { run(effect) }
            onStep?(Step(before: before, event: event, after: after, effects: effects, why: why))
        }
    }

    private func run(_ effect: Model.Effect) {
        guard let work else { return }
        switch effect {
        case .load(let ticket): answer(ticket, within: limits.load) { await work.load() }
        case .create(let name, let ticket): answer(ticket, within: limits.create) { await work.create(name) }
        case .ask(let server, let ticket): answer(ticket, within: limits.ask) { await work.ask(server) }
        case .enter(let server, let pass, let ticket): answer(ticket, within: limits.enter) { await work.enter(server, with: pass) }
        case .keep(let server, let pass):
            var home: Model.Home?
            if case .reserved(let under, _, _) = flow.screen { home = under }
            work.keep(server, with: pass, under: home)
        case .open(let server): work.open(server)
        case .signOut: work.signOut()
        case .close: work.close()
        }
    }

    /// The first of two, once: the work's answer, or the limit's.
    private final class Once {
        var done = false
        var timer: Task<Void, Never>?
    }

    private func answer(_ ticket: Model.Ticket, within limit: Duration?, _ ask: @escaping @MainActor () async -> Work.Answer) {
        let once = Once()
        let finish: @MainActor (Work.Answer) -> Void = { [weak self] answer in
            guard !once.done else { return }
            once.done = true
            once.timer?.cancel()
            self?.send(.answer(ticket, answer.result), why: answer.why)
        }
        if let limit {
            let sleep = sleep
            once.timer = Task { @MainActor in
                await sleep(limit)
                guard !Task.isCancelled else { return }
                finish(CloudFlowAnswer(.failed, why: CloudFlowTimedOut()))
            }
        }
        Task { @MainActor in finish(await ask()) }
    }
}
