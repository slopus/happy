import Foundation

/// Captured at the call site, before URLSession switches to its delegate queue.
/// No URL, request ID, header, body or error text crosses this boundary.
struct HTTPTransportTiming: Sendable {
    enum Route: String, Sendable {
        case bootstrap, stream, send, other

        init(method: String, path: String) {
            let route = path.prefix { $0 != "?" }
            switch (method, route) {
            case ("GET", "/v0/bootstrap/desktop"): self = .bootstrap
            case ("GET", "/v0/events/stream"): self = .stream
            case ("POST", _) where route.hasPrefix("/v0/agents/") && route.hasSuffix("/send"):
                let agent = route.dropFirst("/v0/agents/".count).dropLast("/send".count)
                self = agent.isEmpty || agent.contains("/") ? .other : .send
            default: self = .other
            }
        }
    }

    @TaskLocal static var observe: (@Sendable (HTTPTransportTiming) -> Void)?

    let route: Route
    var status: Int?
    var ttfbMs: Int?
    var tlsMs: Int?
    var reused: Bool?
    var networkProtocol: String?
    /// A stream also reports when its head arrives. Apple supplies connection
    /// details only when a task ends, which can be hours later for a stream.
    var isFinal = false
}
