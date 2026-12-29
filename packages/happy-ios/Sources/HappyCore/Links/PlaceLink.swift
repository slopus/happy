import Foundation
import HappyWire

/// A link a Happy Cloud server keeps or an agent shows (its `links`): a web
/// page, or a page on one computer's own loopback.
public enum PlaceLink: Equatable, Sendable {
    case web(URL)
    case computer(ComputerLink)
    /// A type this app doesn't know, or one that can't be read: drawn, never opened.
    case unknown

    public init(_ json: JSONValue?) {
        switch json?["type"]?.stringValue {
        case "web":
            guard let url = Self.url(json), BrowserPolicy.opensLocally(url) else { self = .unknown; return }
            self = .web(url)
        case "computer": self = ComputerLink(json).map(PlaceLink.computer) ?? .unknown
        default: self = .unknown
        }
    }

    /// An http or https address without a user, spaces or control characters.
    fileprivate static func url(_ json: JSONValue?) -> URL? {
        guard let text = json?["url"]?.stringValue, text.utf8.count <= 2048, !text.contains("\\"),
              !text.unicodeScalars.contains(where: { CharacterSet.whitespacesAndNewlines.contains($0) || CharacterSet.controlCharacters.contains($0) }),
              let url = URL(string: text), ["http", "https"].contains(url.scheme?.lowercased()), BrowserPolicy.Authority(url: url) != nil else { return nil }
        return url
    }

    /// The `GET /v0/config` feature flag that turns them on: without it one
    /// is drawn as an older app draws it, and opens nothing.
    public static func flagOn(config: JSONValue?) -> Bool {
        let flags = config?["featureFlags"]?.arrayValue ?? config?["config"]?["featureFlags"]?.arrayValue ?? []
        return flags.contains(.string("links"))
    }
}

/// A page on a computer's own loopback, opened through that computer
/// (`GET /v0/computers/:id/proxy`) and never on the phone.
public struct ComputerLink: Equatable, Sendable {
    public let computerId: String
    public let url: URL

    /// Ports the server refuses: the computer's own proxies.
    static let reservedPorts: Set<UInt16> = [3128, 28975]

    /// Nil for any other type, or an address that isn't a loopback page's.
    public init?(_ json: JSONValue?) {
        guard json?["type"]?.stringValue == "computer", let computerId = json?["computerId"]?.stringValue, !computerId.isEmpty,
              let url = PlaceLink.url(json), BrowserPolicy.Loopback.alias(url) != nil,
              let port = BrowserPolicy.Authority(url: url)?.port, !Self.reservedPorts.contains(port) else { return nil }
        self.computerId = computerId
        self.url = url
    }

    /// The address as a person reads it: "localhost:5173/settings".
    public var address: String {
        var text = url.absoluteString
        if text.lowercased().hasPrefix("http://") { text.removeFirst(7) }
        if url.path == "/", url.query == nil, url.fragment == nil, text.hasSuffix("/") { text.removeLast() }
        return text
    }

    /// Where it opens, said beside its title, which an agent wrote: "On core · localhost:5173".
    public func place(computer name: String?) -> String {
        guard let name, !name.isEmpty else { return address }
        return L.native_links_on(computer: name) + " · " + address
    }
}

/// What `show_link` showed: its title, and the link.
public struct ShownLink: Equatable, Sendable {
    public let title: String
    public let link: PlaceLink
    /// The computer's name when it was shown.
    public let computerName: String?

    /// The line under its title: where it opens, or that it doesn't here.
    public var detail: String {
        switch link {
        case .computer(let link): link.place(computer: computerName)
        case .web(let url): url.absoluteString
        case .unknown: L.native_links_unavailable
        }
    }
}

extension ChatItem.Tool {
    public var shownLink: ShownLink? {
        guard status == "completed", let presentation, presentation.type == "link", let title = presentation.title, !title.isEmpty else { return nil }
        return ShownLink(title: title, link: PlaceLink(presentation.link), computerName: presentation.computerName)
    }
}

/// Why a computer link didn't open, as its route said
/// (`GET /v0/computers/:id/proxy`).
public enum ComputerRefusal: Error, Equatable, Sendable {
    /// The computer is gone, or not the person's to use.
    case gone
    /// The person may not use it; the server's words for why.
    case forbidden(String?)
    case offline
    /// No agent the person can see is on it, and pages open through one.
    case noAgent
    /// It changed while the link opened: trying again may do.
    case changed

    init?(status: Int, code: String?, message: String?) {
        switch (status, code) {
        case (404, _): self = .gone
        case (403, _): self = .forbidden(message?.isEmpty == false ? message : nil)
        case (503, "compute_offline"): self = .offline
        case (409, "no_agent_on_computer"): self = .noAgent
        case (409, "not_joined"), (409, "no_compute"), (503, "runner_unavailable"): self = .changed
        default: return nil
        }
    }

    /// Its name in the page proxy's own refusal (`BrowserFailure`).
    var code: String {
        switch self {
        case .gone: "computer_gone"
        case .forbidden: "computer_forbidden"
        case .offline: "computer_offline"
        case .noAgent: "computer_no_agent"
        case .changed: "computer_changed"
        }
    }

    init?(code: String) {
        guard let refusal = [Self.gone, .forbidden(nil), .offline, .noAgent, .changed].first(where: { $0.code == code }) else { return nil }
        self = refusal
    }
}

extension AgentClient {
    /// The network a page on `computerId` opens through now. `agentID`: the
    /// conversation the link is in, whose agent may have started the server;
    /// the answer's is the one it goes through.
    public func computerRoute(_ computerId: String, agentID: String? = nil) async throws -> (network: BrowserNetwork, destinations: BrowserDestinations, agentID: String?) {
        let query = agentID.map { "?agentId=\(Self.escape($0))" } ?? ""
        do {
            let answer = try await decode(JSONValue.self, "GET", "/v0/computers/\(Self.escape(computerId))/proxy\(query)")
            guard let id = answer["networkId"]?.stringValue, BrowserPolicy.validNetworkID(id) else { throw BrowserError.unavailable }
            return (.network(id), BrowserDestinations(answer["destinations"]?.stringValue), answer["agentId"]?.stringValue)
        } catch AgentClientError.status(let status, let code, let message) {
            throw ComputerRefusal(status: status, code: code, message: message) ?? BrowserError.upstream(status)
        }
    }
}
