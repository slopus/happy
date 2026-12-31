import Foundation
import HappyWire

/// A computer paired a moment ago whose setup on the computer may not be
/// over. The pairing marks its connection (`AgentConnection.setup`, kept
/// through a restart), and `GET /v0/onboarding` there says the rest: only
/// its explicit `completed: false` holds the phone on Continue setup on
/// your computer. `true`, a computer that doesn't say (an older one has no
/// such route or flag) and a pairing that ended all clear the mark, for
/// good; one that can't be reached leaves it as it is. The phone only
/// asks: it never completes onboarding there.
///
/// A connection paired before this, or signed in to, has no mark and is
/// never asked. The person can always open it anyway, which clears it too.
///
/// A Happy Cloud server is no longer marked: its onboarding signs the
/// computer in instead (Continue on your computer,
/// `Onboarding.computerStep`), and a mark an older build left on one is
/// cleared when it opens.
public enum SetupWait: String, Codable, Equatable, Sendable {
    /// Not said yet: it opens as any connection does, and is asked.
    case checking
    /// It said setup isn't complete.
    case waiting

    /// What the computer said of its setup.
    public enum Answer: Equatable, Sendable {
        /// `completed: false`.
        case incomplete
        /// `completed: true`.
        case complete
        /// Nothing this app can go by: no route, no flag, not a boolean,
        /// or a refusal.
        case unsaid
        /// No answer: offline, timed out, or the computer is busy.
        case unreachable

        /// `GET /v0/onboarding`'s answer, read for `completed` alone.
        public init(status: Int, body: Data) {
            switch status {
            case 200:
                switch (try? JSONValue.decode(body))?["completed"] {
                case .bool(false): self = .incomplete
                case .bool(true): self = .complete
                default: self = .unsaid
                }
            case 408, 425, 429, 500...599: self = .unreachable
            default: self = .unsaid
            }
        }

        /// Asks, giving up after `limit` whether or not the request has
        /// let go by then: a pairing never waits longer to open.
        static func ask(within limit: Duration = .seconds(3), _ request: @escaping @Sendable () async throws -> HTTP1Response) async -> Answer {
            await SetupWait.first(within: limit, else: .unreachable) {
                (try? await request()).map { Answer(status: $0.status, body: $0.body) } ?? .unreachable
            }
        }
    }

    /// What `operation` answers, or `late` once `limit` has passed (or the
    /// asking is cancelled), whether or not `operation` has let go by
    /// then: nothing here waits longer than `limit`, and never a moment
    /// longer than the answer takes.
    public static func first<T: Sendable>(within limit: Duration, else late: T, _ operation: @escaping @Sendable () async -> T) async -> T {
        let first = First<T>()
        return await withTaskCancellationHandler {
            await withCheckedContinuation { continuation in
                first.wait(continuation)
                let asking = Task { first.say(await operation()) }
                Task {
                    try? await Task.sleep(for: limit)
                    // Said before the asking is let go, whose answer to being
                    // cancelled could otherwise be the first.
                    first.say(late)
                    asking.cancel()
                }
            }
        } onCancel: {
            first.say(late)
        }
    }

    /// The first answer said, once.
    private final class First<T: Sendable>: @unchecked Sendable {
        private let lock = NSLock()
        private var waiting: CheckedContinuation<T, Never>?
        private var said: T?
        func wait(_ continuation: CheckedContinuation<T, Never>) {
            let early: T? = lock.withLock {
                if said == nil { waiting = continuation }
                return said
            }
            if let early { continuation.resume(returning: early) }
        }
        func say(_ answer: T) {
            let waiting: CheckedContinuation<T, Never>? = lock.withLock {
                guard said == nil else { return nil }
                said = answer
                defer { self.waiting = nil }
                return self.waiting
            }
            waiting?.resume(returning: answer)
        }
    }

    /// The mark once the computer said `answer`; nil: cleared.
    public func heard(_ answer: Answer) -> SetupWait? {
        switch answer {
        case .incomplete: .waiting
        case .complete, .unsaid: nil
        case .unreachable: self
        }
    }
}

extension Onboarding {
    /// The gate a waiting pairing stands on, made here: no server sends it.
    public static let setupGate = "setup"

    /// A pairing's mark as onboarding's flow reads it (`OnboardingFlow`):
    /// waiting is one open step the person may leave, cleared is nothing
    /// left, and not said yet is nothing to read (nil). Never completed
    /// from the phone (`legacy`).
    public static func setup(_ wait: SetupWait?) -> Onboarding? {
        var onboarding: Onboarding
        switch wait {
        case .checking: return nil
        case .waiting:
            onboarding = Onboarding(finished: false, gates: [OnboardingGate(id: setupGate, scope: .server, requirement: .optional, status: .open, kind: .setup)])
        case nil: onboarding = Onboarding(finished: true)
        }
        onboarding.legacy = true
        return onboarding
    }
}

extension AgentClient {
    /// Whether the computer's setup is complete, as it says now.
    public func setupAnswer() async -> SetupWait.Answer {
        let transport = transport, token = token
        return await SetupWait.Answer.ask(within: .seconds(10)) {
            try await transport.request(method: "GET", path: "/v0/onboarding", credential: token, body: nil, headers: [:], category: .query)
        }
    }
}
