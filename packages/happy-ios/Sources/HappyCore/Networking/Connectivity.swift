import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// What stands between this phone and Happy Cloud when a connection to it
/// fails, as far as the phone can tell. Happy is never what is blamed: a
/// connection that fails is the network's to explain.
public enum ConnectivityProblem: String, CaseIterable, Equatable, Sendable {
    /// No way out at all: airplane mode, no Wi-Fi or cellular, or a
    /// network with no internet behind it.
    case offline
    /// A Wi-Fi that wants a sign-in page first (hotels, planes, cafés).
    case captivePortal
    /// The internet works, but Happy Cloud doesn't: a firewall, VPN, DNS
    /// filter, or a school's or company's network in the way.
    case blocked
    /// The network failed in a way the checks couldn't place.
    case unknown
}

/// What the captive-portal check heard: Apple's page as it is
/// (`success`), something else in its place or a redirect (`intercepted`),
/// or no answer, with the URL error's code when there was one.
public enum ConnectivityProbe: Equatable, Sendable {
    case success
    case intercepted
    case failed(URLError.Code?)
}

/// The heuristics, at the network's edge only: a transport error and what
/// the probe heard become a `ConnectivityProblem`. Pure, so it is tested
/// without a network.
public enum ConnectivityDiagnosis {
    /// The page Apple's own captive-portal check loads. Plain HTTP on
    /// purpose: a portal can answer it in Apple's place, which it can't
    /// do over HTTPS (Info.plist's ATS exception allows this host alone).
    public static let probeURL = URL(string: "http://captive.apple.com/hotspot-detect.html")!

    /// Codes that mean there is no way out at all.
    static let offlineCodes: Set<URLError.Code> = [.notConnectedToInternet, .dataNotAllowed, .internationalRoamingOff, .callIsActive]
    /// Codes a portal or intercepting proxy causes: it answers TLS with its
    /// own certificate, or plain HTTP where HTTPS was asked for.
    static let interceptedCodes: Set<URLError.Code> = [
        .appTransportSecurityRequiresSecureConnection, .secureConnectionFailed, .serverCertificateUntrusted,
        .serverCertificateHasUnknownRoot, .serverCertificateHasBadDate, .serverCertificateNotYetValid,
        .clientCertificateRejected, .clientCertificateRequired,
    ]
    /// Codes of a probe that found no internet behind the network.
    static let noInternetCodes: Set<URLError.Code> = [.timedOut, .cannotFindHost, .cannotConnectToHost, .dnsLookupFailed, .networkConnectionLost]

    /// Whether `error` is the network's: a failure to reach the other end,
    /// never an answer it gave (a status, a refusal, a body it couldn't
    /// read) or a cancellation.
    public static func isTransport(_ error: any Error) -> Bool {
        if let error = error as? URLError { return error.code != .cancelled }
        if error is POSIXError { return true }
        let ns = error as NSError
        return ns.domain == NSURLErrorDomain && ns.code != NSURLErrorCancelled
            || ns.domain == NSPOSIXErrorDomain
            || ns.domain == "kCFErrorDomainCFNetwork"
            || ns.domain == "Network.NWError"
    }

    /// What the error alone says, before any check: offline for codes that
    /// mean no way out, nil when it takes the probe to tell.
    public static func quick(_ error: (any Error)?, pathSatisfied: Bool = true) -> ConnectivityProblem? {
        guard pathSatisfied else { return .offline }
        guard let code = code(error) else { return nil }
        return offlineCodes.contains(code) ? .offline : nil
    }

    /// The whole diagnosis: the path, the error, then the probe.
    public static func classify(pathSatisfied: Bool, error: (any Error)?, probe: ConnectivityProbe) -> ConnectivityProblem {
        if let quick = quick(error, pathSatisfied: pathSatisfied) { return quick }
        switch probe {
        case .success:
            // Apple answered, Happy didn't: something on this network
            // stops Happy. A certificate swapped on the way is a portal or
            // a proxy that wants a sign-in.
            if let code = code(error), interceptedCodes.contains(code) { return .captivePortal }
            return .blocked
        case .intercepted:
            return .captivePortal
        case .failed(let code?) where offlineCodes.contains(code) || noInternetCodes.contains(code):
            return .offline
        case .failed:
            if let code = code(error), interceptedCodes.contains(code) { return .captivePortal }
            return .unknown
        }
    }

    /// The probe's answer from its status, where it was sent, and body.
    public static func probe(status: Int, redirected: Bool, body: Data) -> ConnectivityProbe {
        guard status == 200, !redirected else { return .intercepted }
        let text = String(decoding: body, as: UTF8.self)
        return text.contains("<BODY>Success</BODY>") || text.contains("<body>Success</body>")
            || text.trimmingCharacters(in: .whitespacesAndNewlines) == "Success" ? .success : .intercepted
    }

    private static func code(_ error: (any Error)?) -> URLError.Code? {
        guard let error else { return nil }
        if let error = error as? URLError { return error.code }
        let ns = error as NSError
        return ns.domain == NSURLErrorDomain ? URLError.Code(rawValue: ns.code) : nil
    }
}

/// The app's one place that checks the network when a connection to Happy
/// Cloud fails: `diagnose(after:)` looks at the path and loads Apple's
/// captive-portal page, at most once per `freshFor` on the same path. The
/// last answer is kept for messages worked out where nothing can wait
/// (`latest`), and dropped once a connection succeeds (`connected`).
public final class Connectivity: @unchecked Sendable {
    public static let shared = Connectivity()

    /// How long one check stands while the path stays the same.
    public static let freshFor: TimeInterval = 10
    /// How long the last answer may stand in for a new one in a message.
    public static let recentFor: TimeInterval = 60
    /// How long a link stays away before it is checked. Less is an ordinary
    /// reconnect (back from the background, a deploy, a daemon restarting):
    /// it says "connecting…" and nothing else, never a notice, and a check
    /// made meanwhile would blame a network that is fine.
    public static let checkAfter: TimeInterval = 10

    /// How long to wait, from `now`, before checking a link away since `awaySince`.
    public static func checkDelay(awaySince: Date, now: Date) -> TimeInterval {
        max(0, awaySince.addingTimeInterval(checkAfter).timeIntervalSince(now))
    }

    private let path: @Sendable () -> (satisfied: Bool, moves: Int)
    private let runProbe: @Sendable () async -> ConnectivityProbe
    private let clock: @Sendable () -> Date
    private let lock = NSLock()
    private var kept: (problem: ConnectivityProblem, at: Date, satisfied: Bool, moves: Int)?
    private var running: Task<ConnectivityProblem, Never>?
    #if DEBUG
    /// Tests: what the probe hears instead of the network. Under XCTest
    /// nothing goes out unless a test says what to hear.
    private var stubbed: ConnectivityProbe? = ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] != nil ? .failed(nil) : nil
    #endif

    public init(path: @escaping @Sendable () -> (satisfied: Bool, moves: Int) = { (NetworkPath.shared.isSatisfied, NetworkPath.shared.moves) },
                probe: @escaping @Sendable () async -> ConnectivityProbe = CaptivePortalProbe.probe,
                clock: @escaping @Sendable () -> Date = Date.init) {
        self.path = path
        runProbe = probe
        self.clock = clock
    }

    /// Why a connection to Happy Cloud failed with `error` (nil: it failed
    /// without one to show). Waits for the probe, a few seconds at most.
    public func diagnose(after error: (any Error)? = nil) async -> ConnectivityProblem {
        let (satisfied, moves) = path()
        if let quick = ConnectivityDiagnosis.quick(error, pathSatisfied: satisfied) {
            keep(quick, satisfied: satisfied, moves: moves)
            return quick
        }
        let task: Task<ConnectivityProblem, Never> = lock.withLock {
            let now = clock()
            if let kept, kept.satisfied == satisfied, kept.moves == moves, now.timeIntervalSince(kept.at) < Self.freshFor {
                let problem = kept.problem
                return Task { problem }
            }
            if let running { return running }
            var probe = runProbe
            #if DEBUG
            if let stubbed { probe = { stubbed } }
            #endif
            let task = Task { [weak self] in
                let heard = await probe()
                let problem = ConnectivityDiagnosis.classify(pathSatisfied: satisfied, error: error, probe: heard)
                self?.keep(problem, satisfied: satisfied, moves: moves, finished: true)
                return problem
            }
            running = task
            return task
        }
        return await task.value
    }

    /// The last diagnosis while it is recent, for a message that can't wait.
    public var latest: ConnectivityProblem? {
        lock.withLock {
            guard let kept, clock().timeIntervalSince(kept.at) < Self.recentFor else { return nil }
            return kept.problem
        }
    }

    /// What a message about `error` can say now: the error's own word when
    /// it has one, else the last diagnosis, else nothing known.
    public func current(_ error: (any Error)?) -> ConnectivityProblem {
        ConnectivityDiagnosis.quick(error, pathSatisfied: path().satisfied) ?? latest ?? .unknown
    }

    /// A connection to Happy Cloud worked: whatever was in the way is gone.
    public func connected() {
        lock.withLock { kept = nil }
    }

    #if DEBUG
    /// Tests: the probe hears `probe` (nil: the network), and nothing
    /// earlier stands.
    public func stub(_ probe: ConnectivityProbe?) {
        lock.withLock { stubbed = probe; kept = nil }
    }
    #endif

    private func keep(_ problem: ConnectivityProblem, satisfied: Bool, moves: Int, finished: Bool = false) {
        lock.withLock {
            kept = (problem, clock(), satisfied, moves)
            if finished { running = nil }
        }
    }
}

/// Loads Apple's captive-portal page without following redirects, on a
/// session of its own that keeps nothing.
public enum CaptivePortalProbe {
    public static let timeout: TimeInterval = 5
    /// `run`, stored once, for defaults (`AsyncDefaultArgumentTests`).
    public static let probe: @Sendable () async -> ConnectivityProbe = { await run() }

    public static func run() async -> ConnectivityProbe {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        configuration.httpCookieStorage = nil
        configuration.timeoutIntervalForRequest = timeout
        configuration.timeoutIntervalForResource = timeout
        #if canImport(Darwin)
        // swift-corelibs-foundation has no setter; Linux never waits anyway.
        configuration.waitsForConnectivity = false
        #endif
        let delegate = NoRedirects()
        let session = URLSession(configuration: configuration, delegate: delegate, delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        var request = URLRequest(url: ConnectivityDiagnosis.probeURL)
        request.cachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        do {
            let (body, response) = try await session.data(for: request)
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            let redirected = response.url.map { $0.host != ConnectivityDiagnosis.probeURL.host } ?? false
            return ConnectivityDiagnosis.probe(status: status, redirected: redirected, body: body)
        } catch let error as URLError {
            return .failed(error.code)
        } catch {
            return .failed(nil)
        }
    }

    /// A redirect is a portal's answer in itself: it is heard, not followed.
    private final class NoRedirects: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
            completionHandler(nil)
        }
    }
}
