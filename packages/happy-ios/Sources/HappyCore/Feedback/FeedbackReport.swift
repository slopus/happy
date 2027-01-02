import Foundation

/// Where the person was when they sent feedback: the link to the page they
/// had open, and its Happy Cloud server.
public struct FeedbackPlace: Equatable, Sendable, Codable {
    public enum Kind: String, Equatable, Sendable, Codable { case chat, page }

    public let kind: Kind
    /// Its name among Happy Cloud's servers; nil on any other server.
    public let serverName: String?
    /// The installation that server says it is; nil until known, and on any other server.
    public let serverId: String?
    public let link: String

    /// Nil without a link the Happy team's intake takes. `server` is the
    /// connection's origin: only a Happy Cloud server is named.
    public init?(kind: Kind, link: String?, server: String?, instanceId: String?) {
        guard let link, Self.takes(link: link) else { return nil }
        self.kind = kind
        self.link = link
        serverName = HappyCloud.serverName(server)
        serverId = serverName == nil ? nil : instanceId.flatMap { Self.takes(serverId: $0) ? $0 : nil }
    }

    /// One bad field refuses the whole report, so each is checked here as
    /// the intake checks it.
    private static func takes(link: String) -> Bool {
        guard let scheme = ["happy://", "https://link.happy.page/"].first(where: link.hasPrefix) else { return false }
        return link.count > scheme.count && link.count <= 500 && link.utf8.allSatisfy { (0x21...0x7E).contains($0) }
    }

    private static func takes(serverId: String) -> Bool {
        let bytes = Array(serverId.utf8)
        return bytes.count == 24 && (0x61...0x7A).contains(bytes[0])
            && bytes.allSatisfy { (0x61...0x7A).contains($0) || (0x30...0x39).contains($0) }
    }
}

/// What goes along with feedback besides its words and this app.
public struct FeedbackContext: Equatable, Sendable, Codable {
    public let agentVersion: String?
    public let place: FeedbackPlace?

    public static let none = FeedbackContext(agentVersion: nil, place: nil)

    public init(agentVersion: String?, place: FeedbackPlace?) {
        self.agentVersion = agentVersion.flatMap(Feedback.version)
        self.place = place
    }
}

/// Feedback to the Happy team, as `POST /v0/feedback` takes it. Every field
/// is listed here and nowhere else: nothing of a chat, and nothing that
/// says who the person is.
public struct FeedbackReport: Equatable, Sendable, Encodable {
    /// One for each written report, and the same on every retry of it.
    public let id: String
    public let text: String
    public let appVersion: String?
    public let os: String?
    public let context: FeedbackContext

    public init(id: UUID, text: String, appVersion: String?, os: String?, context: FeedbackContext) {
        // The intake refuses an uppercase one.
        self.id = id.uuidString.lowercased()
        self.text = text
        self.appVersion = appVersion.flatMap(Feedback.version)
        self.os = os.flatMap(Feedback.version)
        self.context = context
    }

    private enum Key: String, CodingKey { case id, text, client, appVersion, os, agentVersion, sentFrom }
    private enum PlaceKey: String, CodingKey { case serverName, serverId, link }

    public func encode(to encoder: Encoder) throws {
        var body = encoder.container(keyedBy: Key.self)
        try body.encode(id, forKey: .id)
        try body.encode(text, forKey: .text)
        try body.encode("ios", forKey: .client)
        try body.encode(appVersion, forKey: .appVersion)
        try body.encode(os, forKey: .os)
        try body.encode(context.agentVersion, forKey: .agentVersion)
        guard let place = context.place else { return try body.encodeNil(forKey: .sentFrom) }
        var from = body.nestedContainer(keyedBy: PlaceKey.self, forKey: .sentFrom)
        try from.encode(place.serverName, forKey: .serverName)
        try from.encode(place.serverId, forKey: .serverId)
        try from.encode(place.link, forKey: .link)
    }
}

/// Why the last send did not store the feedback; its words are kept.
public enum FeedbackFailure: Equatable, Sendable {
    case unreachable
    case busy(minutes: Int)
    case tooLong
    case refused
}

public enum Feedback {
    /// The longest text the intake takes, in Unicode code points, trimmed.
    public static let textLimit = 10_000
    static let versionLimit = 100
    /// How long a send waits for its answer.
    public static let timeout: Duration = .seconds(20)

    /// A version as the intake takes it: at most `versionLimit` code points.
    static func version(_ raw: String) -> String? {
        let clean = text(raw)
        return clean.isEmpty ? nil : String(String.UnicodeScalarView(clean.unicodeScalars.prefix(versionLimit)))
    }

    /// `raw` without the white space around it, as the intake trims it, and
    /// without NUL, which it refuses.
    static func text(_ raw: String) -> String {
        let scalars = raw.unicodeScalars.filter { $0 != "\0" }
        guard let first = scalars.firstIndex(where: { !$0.properties.isWhitespace }),
              let last = scalars.lastIndex(where: { !$0.properties.isWhitespace }) else { return "" }
        return String(String.UnicodeScalarView(scalars[first...last]))
    }

    /// Sends one report once; nil says it was stored. Happy Cloud's API
    /// takes it in every mode, never the connected server, and without a
    /// credential. Nothing here retries: the intake counts refused
    /// requests too, so the person presses Send again.
    public static func post(_ report: FeedbackReport, over http: any HTTPTransport, waiting timeout: Duration = timeout) async -> FeedbackFailure? {
        guard let url = URL(string: HappyCloud.api + "/v0/feedback"), let body = try? JSONEncoder().encode(report) else { return .refused }
        let request = HTTPRequest(method: "POST", url: url, headers: ["Content-Type": "application/json"], body: body)
        let answer = await withTaskGroup(of: HTTPResponse?.self) { group in
            group.addTask { try? await http.send(request) }
            group.addTask {
                try? await Task.sleep(for: timeout)
                return nil
            }
            defer { group.cancelAll() }
            return await group.next() ?? nil
        }
        guard let answer else { return .unreachable }
        switch answer.status {
        case 200..<300: return nil
        case 413: return .tooLong
        case 429:
            let wait = answer.headers.first { $0.key.lowercased() == "retry-after" }.flatMap { Int($0.value.trimmingCharacters(in: .whitespaces)) }
            return .busy(minutes: max(1, (min(max(wait ?? 60, 0), 86_400) + 59) / 60))
        default: return .refused
        }
    }
}
