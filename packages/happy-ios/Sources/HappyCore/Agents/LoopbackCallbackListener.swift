#if canImport(Network)
import Foundation
import Network

/// The phone's end of ChatGPT's browser sign-in: a TCP listener on
/// 127.0.0.1 only (never any address, so nothing off the phone reaches it
/// and no local network permission is asked), answering `GET <path>` and
/// nothing else (`LoopbackCallback`). The first callback carrying the
/// sign-in's `state` is answered with a page, closes the listener and is
/// heard once; anything else is answered and listening goes on.
public final class LoopbackCallbackListener: @unchecked Sendable {
    /// The bound port. Resolved before `bind` returns and kept for any resume.
    public private(set) var port: Int
    private let path: String
    private let queue = DispatchQueue(label: "happy.loopback-callback")
    private let heard: @Sendable (String) -> Void
    // Touched only on `queue`.
    private var listener: NWListener?
    private var state: String?
    private var finished = false
    /// Told to stop, and still holding the port until it says it has.
    private var leaving: NWListener?
    private var left: [Answer] = []
    private var started = 0
    /// The last `resume`: the next one starts after it, never beside it.
    private var resuming: Task<Bool, Never>?
    /// How long the one leaving is waited for before its port is tried anyway.
    var leavingLimit = 2.0

    private init(port: Int, path: String, heard: @escaping @Sendable (String) -> Void) {
        self.port = port
        self.path = path
        self.heard = heard
    }

    deinit { listener?.cancel() }

    /// Binds the first of `loopback`'s ports that is free, in order; nil
    /// when none binds. `heard` gets the callback's whole address, once, on
    /// a background queue.
    public static func bind(_ loopback: CloudSignInLoopback, heard: @escaping @Sendable (String) -> Void) async -> LoopbackCallbackListener? {
        for port in loopback.ports {
            let listener = LoopbackCallbackListener(port: port, path: loopback.path, heard: heard)
            if await listener.listen() { return listener }
        }
        return nil
    }

    /// The `state` a callback must carry, from the authorize page's address.
    /// Until it is known, every callback is refused.
    public func expect(state: String?) {
        queue.async { self.state = state }
    }

    /// Whether it is bound and listening now.
    public var listening: Bool {
        queue.sync { listener?.state == .ready }
    }

    /// Whether the callback can no longer reach it, though the sign-in
    /// still waits: after a `resume` that couldn't have the port again.
    public var lost: Bool {
        queue.sync { !finished && listener?.state != .ready }
    }

    /// After the app comes back to the front: binds the same port again
    /// when the system took the listener away while it was suspended.
    /// False when it is closed or the port can't be had again.
    public func resume() async -> Bool {
        let next: Task<Bool, Never> = queue.sync {
            let before = resuming
            let next = Task {
                _ = await before?.value
                return await self.listenAgain()
            }
            resuming = next
            return next
        }
        return await next.value
    }

    private func listenAgain() async -> Bool {
        let needed: Bool? = queue.sync {
            if finished { return nil }
            return listener?.state != .ready
        }
        guard let needed else { return false }
        guard needed else { return true }
        await portLeft()
        return await listen()
    }

    /// The old listener keeps the port a moment after it is told to stop,
    /// and a new one is refused it until then. Ends when it has stopped, on
    /// `close`, or at `leavingLimit`.
    private func portLeft() async {
        _ = await withCheckedContinuation { (continuation: CheckedContinuation<Bool, Never>) in
            let answer = Answer(continuation)
            queue.async { [self] in
                leave()
                guard let old = leaving, !finished else { return answer.give(true) }
                left.append(answer)
                queue.asyncAfter(deadline: .now() + leavingLimit) { [weak self, weak old] in
                    if let self, let old, self.leaving === old { self.hasLeft() }
                    answer.give(true)
                }
            }
        }
    }

    /// On `queue`.
    private func leave() {
        guard let listener else { return }
        leaving = listener
        self.listener = nil
        listener.cancel()
    }

    /// On `queue`.
    private func hasLeft() {
        leaving = nil
        left.forEach { $0.give(true) }
        left = []
    }

    /// Stops listening for good: on success, cancel, failure, expiry, or
    /// leaving the screen.
    public func close() {
        queue.async {
            self.finished = true
            self.leave()
            // Nobody waits for the port any more.
            self.hasLeft()
        }
    }

    /// What the system does to a suspended app's listener: gone, though
    /// the sign-in still waits. `silently`: it never says it has stopped.
    /// For tests.
    func dropped(silently: Bool = false) {
        queue.sync {
            if silently { listener?.stateUpdateHandler = nil }
            leave()
        }
    }

    /// For tests: whether a `resume` waits for the old one's port, and how
    /// many listeners were started in all.
    var waitingForPort: Bool { queue.sync { !left.isEmpty } }
    var binds: Int { queue.sync { started } }

    private func listen() async -> Bool {
        guard let raw = UInt16(exactly: port), let port = NWEndpoint.Port(rawValue: raw) else { return false }
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: NWEndpoint.Host(CloudSignInLoopback.host), port: port)
        // Bound to 127.0.0.1 is what keeps it local. Not `acceptLocalOnly`:
        // on iOS it refuses even loopback connections.
        parameters.allowLocalEndpointReuse = true
        guard let listener = try? NWListener(using: parameters) else { return false }
        return await withCheckedContinuation { (continuation: CheckedContinuation<Bool, Never>) in
            let answer = Answer(continuation)
            listener.stateUpdateHandler = { [weak self, weak listener] state in
                switch state {
                case .ready:
                    guard let self, let bound = listener?.port, bound != .any else {
                        listener?.cancel()
                        return answer.give(false)
                    }
                    if self.port == 0 { self.port = Int(bound.rawValue) }
                    answer.give(true)
                case .failed, .waiting:
                    // A port in use, or the system took it while suspended.
                    listener?.cancel()
                    answer.give(false)
                case .cancelled:
                    answer.give(false)
                    guard let self, let listener else { break }
                    if self.listener === listener { self.listener = nil }
                    if self.leaving === listener { self.hasLeft() }
                default:
                    break
                }
            }
            listener.newConnectionHandler = { [weak self] connection in self?.serve(connection) }
            queue.async { [self] in
                guard !finished else { return answer.give(false) }
                self.listener?.cancel()
                self.listener = listener
                started += 1
                listener.start(queue: queue)
            }
        }
    }

    /// A start's answer, given once; touched only on `queue`.
    private final class Answer: @unchecked Sendable {
        private var continuation: CheckedContinuation<Bool, Never>?
        init(_ continuation: CheckedContinuation<Bool, Never>) { self.continuation = continuation }
        func give(_ value: Bool) {
            continuation?.resume(returning: value)
            continuation = nil
        }
    }

    private func serve(_ connection: NWConnection) {
        connection.start(queue: queue)
        // A connection that never sends its request is let go.
        queue.asyncAfter(deadline: .now() + 10) { [weak connection] in connection?.cancel() }
        read(connection, Data())
    }

    private func read(_ connection: NWConnection, _ received: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: LoopbackCallback.headLimit) { [weak self] data, _, complete, error in
            guard let self else { return connection.cancel() }
            var head = received
            if let data { head.append(data) }
            let ended = head.range(of: Data("\r\n\r\n".utf8)) != nil
            guard ended || complete || error != nil || head.count >= LoopbackCallback.headLimit else { return self.read(connection, head) }
            let outcome = ended ? LoopbackCallback.outcome(head: String(decoding: head, as: UTF8.self), port: self.port, path: self.path, state: self.state)
                : .notFound
            var callback: String?
            if case .callback(let url, _) = outcome {
                // Only the first one counts: a second (a reload) gets no
                // page of its own, as the listener is going.
                guard !self.finished else { return connection.cancel() }
                self.finished = true
                self.listener?.cancel()
                self.listener = nil
                callback = url
            }
            connection.send(content: LoopbackCallback.reply(outcome), isComplete: true, completion: .contentProcessed { _ in connection.cancel() })
            if let callback { self.heard(callback) }
        }
    }
}
#endif
