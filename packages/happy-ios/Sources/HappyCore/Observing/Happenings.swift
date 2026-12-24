import Foundation
import HappyWire
import Tailcat
#if canImport(Network)
import Network
#endif

/// Something the core did that a part of the app outside it may want to
/// hear of: today only product analytics, which lives in its own target.
/// The core posts and never reads anything back; with no observer, a post
/// does nothing. Each carries closed words and counts only: never an error,
/// a launch, a connection or anything else the core holds.
public enum Happening: Sendable, Equatable {
    /// An error the person saw on a message or a conversation.
    public enum ErrorPlace: Sendable, Equatable {
        case conversationLoad, messageSend, attachmentUpload
    }

    /// How making something ended. A start the person left is not posted.
    public enum Outcome: Sendable, Equatable {
        case made
        /// The computer said no, in words of its own.
        case refused
        case failed(Problem)

        /// A failure, by its error's type alone.
        public static func failure(_ error: Error) -> Outcome { .failed(Problem(error) ?? .unknown) }
    }

    /// A composer's start, as much of it as says what was started.
    public struct Start: Sendable, Equatable {
        public enum Made: Sendable, Equatable { case session, bot, task }
        public var made: Made
        public var agent: NewSessionDraft.Agent
        /// The model as the composer named it; nil for the harness's default.
        public var model: String?
        public var effort: String?

        public init(made: Made, agent: NewSessionDraft.Agent, model: String? = nil, effort: String? = nil) {
            self.made = made; self.agent = agent; self.model = model; self.effort = effort
        }

        public init(_ launch: NewSessionLaunch) {
            let made: Made = switch launch.target {
            case .bot?: .bot
            case .task?: .task
            default: launch.bot != nil ? .bot : .session
            }
            self.init(made: made, agent: launch.agent, model: launch.modelMode == "default" ? nil : launch.modelMode,
                      effort: launch.effortLevel)
        }
    }

    public enum CloudDelivery: String, CaseIterable, Sendable { case pending, confirmed, failed }
    public enum CloudSurface: String, CaseIterable, Sendable { case home, chat }
    // The local connection is for account selection only, never an event field.
    case cloudDelivery(String, CloudDelivery, Duration)
    case cloudRecovery(String, Duration)
    case cloudSyncFailed(String, CloudSurface)
    case errorShown(ErrorPlace, Problem)
    /// A message went into a Happy CLI session's outbox.
    case relayMessageQueued(source: OutgoingMessage.Source, attachments: Int)
    /// New work a first message makes on a Happy Agent; `agentId` is its
    /// conversation as the phone named it (`NewTask.agentId`); `byVoice`
    /// when a call started it, not compose.
    case newWorkMade(NewTask.Kind, agentId: String, byVoice: Bool, Outcome)
    /// That new work began to be made (each try), before it is made.
    case newWorkStarted(agentId: String)
    /// A start from a composer: a session, a bot or a task.
    case sessionStartEnded(Start, Outcome)
    /// A paired computer's connection, by its id (never sent): down while
    /// it retries or is revoked, with why it last failed; `direct` with no
    /// server between.
    case agentConnectionChanged(id: String, direct: Bool, down: Bool, problem: Problem?)
    case callChanged(from: CallState, to: CallState, at: Double)
}

/// Why something failed, by its error's type and status alone, never its
/// words. Nil for a cancellation, which nobody saw as a failure.
public enum Problem: Sendable, Equatable {
    case offline
    /// The host couldn't be found or reached.
    case unreachable
    /// Some other failure on the way.
    case network
    case timeout
    case unauthorized
    case revoked
    case versionMismatch
    case invalidResponse
    case status(Int)
    case unknown

    public init?(_ error: Error) {
        switch error {
        case is CancellationError: return nil
        case let error as URLError:
            switch error.code {
            case .cancelled: return nil
            case .timedOut: self = .timeout
            case .notConnectedToInternet, .networkConnectionLost, .dataNotAllowed, .internationalRoamingOff: self = .offline
            case .cannotFindHost, .cannotConnectToHost, .dnsLookupFailed: self = .unreachable
            default: self = .network
            }
        case let error as APIError:
            self = switch error {
            case .unauthenticated, .unauthorized: .unauthorized
            case .http(let status, _): .status(status)
            case .decoding: .invalidResponse
            }
        case let error as AgentClientError:
            self = switch error {
            case .status(let status, _, _), .retryAfter(let status, _): .status(status)
            case .revoked: .revoked
            case .invalidResponse: .invalidResponse
            }
        case let error as PairingError:
            self = switch error {
            case .unavailable: .offline
            case .updateRequired: .versionMismatch
            case .revoked: .revoked
            case .invalidResponse: .invalidResponse
            default: .unknown
            }
        case is POSIXError: self = .offline
        // A direct connection's: the tunnel to the computer, or the socket under it.
        case let error as TailcatError:
            self = switch error {
            case .timedOut: .timeout
            case .noRelay, .peerRejected: .unreachable
            case .closed: .offline
            default: .unknown
            }
        case let error as TransportError:
            self = switch error {
            case .timeout: .timeout
            case .connectionFailed, .invalidEndpoint: .unreachable
            case .closed: .offline
            default: .unknown
            }
        case let error as TailcatTransportError:
            self = switch error {
            case .timedOut: .timeout
            case .connectionRefused: .unreachable
            case .closed, .connectionReset: .offline
            default: .unknown
            }
        default:
            #if canImport(Network)
            if let error = error as? NWError {
                self = switch error {
                case .posix(.ETIMEDOUT): .timeout
                case .posix(.ECONNREFUSED), .posix(.EHOSTUNREACH), .posix(.ENETUNREACH), .dns: .unreachable
                case .posix: .offline
                default: .network
                }
                return
            }
            #endif
            self = .unknown
        }
    }
}

public enum Happenings {
    private static let lock = NSLock()
    nonisolated(unsafe) private static var observer: (@Sendable (Happening) -> Void)?

    nonisolated(unsafe) private static var observation = 0

    /// An interval may only finish during the consent period it started in.
    struct Interval: Sendable {
        private let generation: Int
        private let start = ContinuousClock.now
        init?() {
            guard let generation = lock.withLock({ observer == nil ? nil : observation }) else { return nil }
            self.generation = generation
        }
        func finish(_ event: (Duration) -> Happening) {
            let send = lock.withLock { generation == observation ? observer : nil }
            send?(event(.now - start))
        }
    }

    /// The one observer, set while analytics may listen.
    public static func observe(_ next: (@Sendable (Happening) -> Void)?) {
        lock.withLock {
            if next == nil { observation += 1 }
            observer = next
        }
    }

    public static func post(_ happening: Happening) {
        lock.withLock { observer }?(happening)
    }

    /// An error the person saw; nil is one with no error behind it. A
    /// cancellation is not posted.
    public static func errorShown(_ place: Happening.ErrorPlace, _ error: (any Error)?) {
        let problem: Problem? = if let error { Problem(error) } else { .unknown }
        if let problem { post(.errorShown(place, problem)) }
    }
}
