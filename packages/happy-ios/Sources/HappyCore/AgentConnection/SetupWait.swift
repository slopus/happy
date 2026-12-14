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
/// A Happy Cloud server may carry the same mark from an earlier build,
/// whose Connect your AI step offered Set up AI on your computer
/// (`AgentConnections.awaitSetup`); nothing sets it now (Setup desktop app
/// comes last instead, `SetupDesktopOffer`). Its own `GET /v0/onboarding` says the rest
/// (`Answer.init(_:)`): unfinished holds the phone on the same step,
/// finished clears the mark, and Continue on this phone clears it too,
/// for the phone's own walk. A server signed in to on the phone alone is
/// never marked. While it is held the phone completes and skips nothing
/// there.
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

        /// A Happy Cloud server's onboarding, read for whether it is over:
        /// its `finished`. One from before gates doesn't say.
        public init(_ onboarding: Onboarding) {
            self = onboarding.legacy ? .unsaid : onboarding.finished ? .complete : .incomplete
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
                    asking.cancel()
                    first.say(late)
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

    /// What a Happy Cloud server says of its setup now, with the
    /// onboarding it sent where it could be read (`OnboardingCache`). Only
    /// a read: nothing is completed or skipped by asking.
    public func serverSetup() async -> ServerSetup {
        await SetupWait.first(within: .seconds(10), else: ServerSetup(answer: .unreachable)) { [self] in
            do {
                let read = try await onboardingAnswer()
                return ServerSetup(answer: .init(read.onboarding), onboarding: read.onboarding, body: read.body)
            } catch AgentClientError.invalidResponse, AgentClientError.revoked {
                // Nothing to go by; and one signed out is not held, its own notice shows.
                return ServerSetup(answer: .unsaid)
            } catch AgentClientError.status(let status, _, _) {
                return ServerSetup(answer: .init(status: status, body: Data()))
            } catch {
                // Offline or timed out.
                return ServerSetup(answer: .unreachable)
            }
        }
    }

    public struct ServerSetup: Sendable {
        public var answer: SetupWait.Answer
        public var onboarding: Onboarding?
        public var body: Data?
        public init(answer: SetupWait.Answer, onboarding: Onboarding? = nil, body: Data? = nil) {
            self.answer = answer; self.onboarding = onboarding; self.body = body
        }
    }
}
