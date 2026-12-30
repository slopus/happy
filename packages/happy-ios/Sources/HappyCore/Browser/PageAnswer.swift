import Foundation
import HappyWire

/// Whether what kept an artifact from opening may pass on its own, so its
/// page waits and tries again (`PageRetry`), or is an answer that trying
/// again can't change: deleted, no access, signed out, not live any more,
/// or something this app can't show. Where it can't be told, it may pass.
public enum PageAnswer {
    /// A server that is busy, starting or behind a gateway that can't
    /// reach it, or one that failed without saying why.
    public static func passes(status: Int) -> Bool {
        switch status {
        case 408, 425, 429: true
        // Not implemented, and HTTP versions: the same next time.
        case 501, 505: false
        default: status >= 500
        }
    }

    /// Reading the artifact, or opening its page, failed with `error`.
    public static func passes(_ error: any Error) -> Bool {
        switch error {
        case AgentClientError.status(let status, _, _), AgentClientError.retryAfter(let status, _),
             BrowserError.upstream(let status), MediaError.status(let status):
            passes(status: status)
        case AgentClientError.revoked, AgentClientError.invalidResponse: false
        case is CancellationError, is TunnelRefusal, is DecodingError, is EncodingError: false
        case BrowserError.forbidden, BrowserError.malformed, BrowserError.tooLarge, BrowserError.outsideNetwork,
             BrowserError.liveUnavailable, BrowserError.tunnelsBlocked: false
        case PairingError.revoked, PairingError.turnedOff, PairingError.updateRequired: false
        case MediaError.notAuthentic, MediaError.outOfRange, MediaError.invalidResponse, MediaError.stopped: false
        default: true
        }
    }

    /// No answer came at all, as against an error status: the connection.
    public static func isConnection(_ error: any Error) -> Bool {
        !(error is CancellationError) && !(error is AgentClientError) && !(error is BrowserError) && passes(error)
    }

    /// WebKit couldn't load the page, for `problem`; `refusal` is the
    /// agent proxy's, if it refused the page's tunnel.
    public static func passes(_ problem: BrowserProblem, error: (any Error)? = nil, refusal: BrowserProxyRefusal? = nil) -> Bool {
        switch problem {
        case .liveUnavailable, .tunnelsBlocked, .signInRequired, .computer, .insecure, .crashed, .unsupported: return false
        case .http(let status): return passes(status: status)
        case .unavailable:
            guard let refusal else { return true }
            switch refusal.code {
            case "browser_proxy_forbidden", "browser_proxy_request_invalid", "browser_proxy_request_too_large": return false
            case "browser_proxy_upstream_refused": return passes(status: refusal.status)
            default: return true
            }
        // WebKit's own refusals (a type it can't show, a restricted port).
        case .other: return (error as NSError?)?.domain != BrowserProblem.webKitErrorDomain
        case .noNetwork, .computerUnreachable, .hostNotFound, .serverNotResponding, .timedOut, .computeDisconnected: return true
        }
    }
}
