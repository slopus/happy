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
    /// `enter`'s clock stops while it waits on the person (the member's
    /// profile, `CloudFlowClock`): what it spends on its own requests,
    /// the profile's saves included, is limited all the same.
    public var enter: Duration? = .seconds(60)
    /// Saving a waitlisted server where a restart finds it.
    public var keep: Duration? = .seconds(30)

    public init() {}
}

/// The clock of one effect's time limit (one limit for one ticket), which
/// its work stops while it waits on the person and starts again once they
/// have answered: `enter` stops it while Create your profile waits for a
/// name, so the person is never hurried, and starts it again when Continue
/// saves it, so a save or an upload is never waited for without end. Work
/// held under a cover before it sends a call stops it too: that time is
/// the person's (`CloudFlowRunner.clock(for:)`).
@MainActor
public final class CloudFlowClock {
    /// Stopped: the time the limit has left. Running: nil.
    fileprivate var left: Duration?
    fileprivate var since = ContinuousClock.now
    /// Told when it starts again, with the time it has left.
    fileprivate var started: ((Duration) -> Void)?
    /// Told when it stops.
    fileprivate var stopped: (() -> Void)?
    fileprivate var limit: Duration?

    public init() {}

    /// Whether the limit's time is passing.
    public var isRunning: Bool { left == nil }

    /// Waiting on the person: the limit's time stands still.
    public func stop() {
        guard left == nil, let limit else { return }
        left = max(.zero, limit - (ContinuousClock.now - since))
        stopped?()
    }

    /// The person has answered: the limit runs on from where it stood.
    public func start() {
        guard let rest = left else { return }
        left = nil
        limit = rest
        since = .now
        started?(rest)
    }
}

/// What the model asks of the code around it
/// (`packages/happy-cloud-flow/README.md`): the network and the device
/// behind each effect. The runner calls these and nothing else does:
///
/// - `load`, `create`, `ask`, `enter` and `keep` answer exactly once,
///   whatever happens; the runner gives the answer to the model under the
///   effect's ticket, and `failed` in its place past the time limit.
/// - Nothing here saves a waitlisted server or opens one on its own: only
///   `keep` and `open` do, when the model says so. `keep` answers `ready`
///   only once the server is stored where a restart finds it.
/// - The account and the waitlist setting are read in `load` and nowhere
///   else.
/// - `keep` and `enter` use the pass of the `admitted` answer they are
///   given: no second token is asked for.
/// - What an effect's work fetched or learned is written only when the
///   model takes its answer (`CloudFlowRunner.onAccepted`, by its
///   ticket), never as it arrives: an answer nobody waits for changes
///   nothing the person can see.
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
    func create(_ name: Name, ticket: Model.Ticket) async -> Answer
    /// A token for the server, then the server's own answer:
    /// `admitted(access, pass)`, `failed` or `expired`.
    func ask(_ server: Server) async -> Answer
    /// Signs the device in with the pass, the profile if asked for, and
    /// saves the connection: `ready` or `failed`. `clock` is its limit's:
    /// stopped while it waits on the person.
    func enter(_ server: Server, with pass: Pass, ticket: Model.Ticket, clock: CloudFlowClock) async -> Answer
    /// Saves the server on the device, waitlisted, with the pass: `ready`
    /// once it is stored where a restart finds it, `failed` when it
    /// couldn't be. `home`: the list its screen is over, nil for a kept
    /// server.
    func keep(_ server: Server, with pass: Pass, under home: Model.Home?, ticket: Model.Ticket) async -> Answer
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
///
/// While something outside the flow covers its screen (`covered`), answers
/// and ticks are held, and given to the model in the order they came once
/// its screen is on top again (`release`); `dismissed` drops them. So
/// nothing moves, saves or opens under or over what the person is
/// looking at. The same account signing in again keeps what was held, but
/// asks again what its old session was refused (`renewed`).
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
    /// Hears the model take the answer it waited for, under its ticket,
    /// before the effects of that step are run: when what the answer's
    /// work fetched may be written.
    public var onAccepted: ((Model.Ticket, Model.Result, (any Error)?) -> Void)?
    /// Whether the flow's screen is covered by something outside it, or
    /// on its way: answers and ticks wait while it is.
    public var covered: (() -> Bool)?
    /// Hears an answer or a tick being held: time to watch for the
    /// flow's screen on top again.
    public var onHold: (() -> Void)?

    private weak var work: Work?
    private var waiting: [(Model.Event, (any Error)?)] = []
    private var stepping = false
    private var held: [(Model.Event, (any Error)?)] = []
    /// Answers and ticks are waiting for the flow's screen.
    public var holding: Bool { !held.isEmpty }

    public init(work: Work) {
        self.work = work
    }

    /// A tap, or an answer. An event sent while another is being taken
    /// (from inside an effect's work, say) is taken right after it, in order.
    public func send(_ event: Model.Event, why: (any Error)? = nil) {
        switch event {
        // The session found ended outside the flow is an answer too.
        case .answer, .tick, .sessionEnded:
            // Behind what covers the screen, or behind what waits already.
            if !held.isEmpty || covered?() == true {
                held.append((event, why))
                onHold?()
                return
            }
        // Off screen: what was held is nobody's.
        case .dismissed:
            for case (.answer(let ticket, _), _) in held { forget(ticket) }
            held = []
        default: break
        }
        take(event, why: why)
    }

    /// The same account signed in again: what was held for it stays, and
    /// only the old session's refusals go. An `expired` held from before
    /// is not given but asked again, inside its effect's limit; one that
    /// can't be (its work gone, its limit passed) is `failed`, never
    /// `expired`. An ended session held is the old one's, and dropped.
    public func renewed() {
        let before = held
        held = []
        for (event, why) in before {
            switch event {
            case .sessionEnded: continue
            case .answer(let ticket, .expired):
                guard let effect = asking[ticket], !effect.ranOut, work != nil else {
                    held.append((.answer(ticket, .failed), why))
                    continue
                }
                effect.done = false
                effect.again?()
            default: held.append((event, why))
            }
        }
        release()
    }

    /// The flow's screen is on top again: what was held is given to the
    /// model, in the order it came, until something covers it again.
    public func release() {
        while let (event, why) = held.first {
            guard covered?() != true else { return }
            held.removeFirst()
            take(event, why: why)
        }
    }

    private func take(_ event: Model.Event, why: (any Error)?) {
        waiting.append((event, why))
        guard !stepping else { return }
        stepping = true
        defer { stepping = false }
        while !waiting.isEmpty {
            let (event, why) = waiting.removeFirst()
            if case .answer(let ticket, _) = event { forget(ticket) }
            let before = flow
            let (after, effects) = Model.step(before, event)
            if case .answer(let ticket, let result) = event, before.screen.waits == ticket { onAccepted?(ticket, result, why) }
            flow = after
            for effect in effects { run(effect) }
            onStep?(Step(before: before, event: event, after: after, effects: effects, why: why))
        }
    }

    private func run(_ effect: Model.Effect) {
        guard let work else { return }
        switch effect {
        case .load(let ticket): answer(ticket, within: limits.load) { await work.load() }
        case .create(let name, let ticket): answer(ticket, within: limits.create) { await work.create(name, ticket: ticket) }
        case .ask(let server, let ticket): answer(ticket, within: limits.ask) { await work.ask(server) }
        case .enter(let server, let pass, let ticket):
            let clock = CloudFlowClock()
            answer(ticket, within: limits.enter, clock: clock) { await work.enter(server, with: pass, ticket: ticket, clock: clock) }
        case .keep(let server, let pass, let ticket):
            var home: Model.Home?
            if case .keeping(let under, _, _) = flow.screen { home = under }
            answer(ticket, within: limits.keep) { await work.keep(server, with: pass, under: home, ticket: ticket) }
        case .open(let server): work.open(server)
        case .signOut: work.signOut()
        case .close: work.close()
        }
    }

    /// The first of two, once: the work's answer, or the limit's. An
    /// `expired` leaves the limit running until it is taken: held, it may
    /// be asked again (`renewed`) within it.
    private final class Once {
        var done = false
        var timer: Task<Void, Never>?
        /// The limit passed after the work had answered.
        var ranOut = false
        /// The work asked again.
        var again: (() -> Void)?
    }
    /// Each effect not yet taken, by its ticket.
    private var asking: [Model.Ticket: Once] = [:]
    private var clocks: [Model.Ticket: CloudFlowClock] = [:]

    /// The clock of `ticket`'s limit while its answer is still to be
    /// taken: what its work stops while it is held under a cover before
    /// a call, and starts again as it goes on.
    public func clock(for ticket: Model.Ticket) -> CloudFlowClock? { clocks[ticket] }

    /// The model has taken `ticket`'s answer, or it was dropped: nothing
    /// asks it again.
    private func forget(_ ticket: Model.Ticket) {
        if let clock = clocks.removeValue(forKey: ticket) {
            clock.started = nil
            clock.stopped = nil
        }
        guard let once = asking.removeValue(forKey: ticket) else { return }
        once.timer?.cancel()
        once.again = nil
    }

    private func answer(_ ticket: Model.Ticket, within limit: Duration?, clock: CloudFlowClock = CloudFlowClock(),
                        _ ask: @escaping @MainActor () async -> Work.Answer) {
        let once = Once()
        asking[ticket] = once
        clocks[ticket] = clock
        let finish: @MainActor (Work.Answer) -> Void = { [weak self] answer in
            guard !once.done else { return }
            once.done = true
            if answer.result != .expired { once.timer?.cancel() }
            self?.send(.answer(ticket, answer.result), why: answer.why)
        }
        once.again = { Task { @MainActor in finish(await ask()) } }
        if let limit {
            let sleep = sleep
            let time = { (limit: Duration) in
                once.timer?.cancel()
                once.timer = Task { @MainActor in
                    await sleep(limit)
                    guard !Task.isCancelled else { return }
                    if once.done { once.ranOut = true }
                    finish(CloudFlowAnswer(.failed, why: CloudFlowTimedOut()))
                }
            }
            clock.limit = limit
            clock.since = .now
            clock.stopped = { once.timer?.cancel() }
            clock.started = { time($0) }
            time(limit)
        }
        Task { @MainActor in finish(await ask()) }
    }
}
