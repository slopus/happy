import Foundation
#if canImport(OSLog)
import OSLog
#endif

/// Local diagnostics only. The engine owns the clocks and never passes an
/// account, cursor, raw protocol name, request path or error to the logger.
struct CloudRecoveryTiming: Sendable {
    enum Stage: String, Sendable {
        case credential, fresh, resumed, gap, repair, held, openingFailed, ready, recovered
    }

    #if canImport(OSLog)
    private static let log = Logger(subsystem: "app.happy", category: "CloudRecovery")
    #endif

    static func record(_ stage: Stage, since start: ContinuousClock.Instant) {
        #if canImport(OSLog)
        let elapsed = start.duration(to: .now).components
        let ms = elapsed.seconds * 1000 + elapsed.attoseconds / 1_000_000_000_000_000
        log.info("stage=\(stage.rawValue, privacy: .public) ms=\(ms, privacy: .public)")
        #endif
    }

    static func protocolName(_ value: String?) -> String {
        switch value {
        case "h2": "h2"
        case "h3": "h3"
        case "http/1.1": "http/1.1"
        default: "unknown"
        }
    }

    static func http(_ timing: HTTPTransportTiming) {
        #if canImport(OSLog)
        guard timing.route != .other else { return }
        let proto = protocolName(timing.networkProtocol)
        let reuse = timing.reused.map { $0 ? 1 : 0 } ?? -1
        log.info("route=\(timing.route.rawValue, privacy: .public) final=\(timing.isFinal, privacy: .public) status=\(timing.status ?? -1, privacy: .public) protocol=\(proto, privacy: .public) reuse=\(reuse, privacy: .public) tls_ms=\(timing.tlsMs ?? -1, privacy: .public) ttfb_ms=\(timing.ttfbMs ?? -1, privacy: .public)")
        #endif
    }

    private var opening: ContinuousClock.Instant?
    private var waiting: ContinuousClock.Instant?
    private var wasReady = false

    /// An opening is one attempt. The wait for a usable home spans retries.
    mutating func begin() {
        opening = .now
        if waiting == nil { waiting = opening }
    }

    mutating func finishOpening(_ stage: Stage) {
        guard let opening else { return }
        Self.record(stage, since: opening)
        self.opening = nil
    }

    mutating func disconnected() {
        finishOpening(.openingFailed)
        if waiting == nil { waiting = .now }
    }

    mutating func ready() {
        guard let waiting else { return }
        Self.record(wasReady ? .recovered : .ready, since: waiting)
        self.waiting = nil
        wasReady = true
    }
}
