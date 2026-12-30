import Foundation
import HappyWire

/// What a person can be looking at: an agent's conversation, a Surface or
/// an artifact, a todo list or document included, a Space or an
/// automaton (happy-agent `API.md`, Viewers). An older server passes over
/// a type it doesn't know.
public enum ViewerTarget: Hashable, Sendable, Codable {
    case agent(String)
    /// A cluster's vault; a Happy Agent's is a Surface.
    case vault(String)
    case surface(String)
    case artifact(String)
    case space(String)
    case automaton(String)

    private enum CodingKeys: String, CodingKey { case type, id, vaultId }

    /// The wire's `type` and `id`.
    public var type: String {
        switch self {
        case .agent: "agent"
        case .vault: "vault"
        case .surface: "surface"
        case .artifact: "artifact"
        case .space: "space"
        case .automaton: "automaton"
        }
    }

    public var id: String {
        switch self {
        case .agent(let id), .vault(let id), .surface(let id), .artifact(let id), .space(let id), .automaton(let id): id
        }
    }

    public init?(type: String, id: String) {
        switch type {
        case "agent": self = .agent(id)
        case "vault": self = .vault(id)
        case "surface": self = .surface(id)
        case "artifact": self = .artifact(id)
        case "space": self = .space(id)
        case "automaton": self = .automaton(id)
        default: return nil
        }
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        // A cluster answers a vault as a `surface` with its `vaultId`.
        if let vault = try container.decodeIfPresent(String.self, forKey: .vaultId) { self = .vault(vault); return }
        let id = try container.decode(String.self, forKey: .id)
        let type = try container.decode(String.self, forKey: .type)
        guard let target = ViewerTarget(type: type, id: id) else {
            throw DecodingError.dataCorruptedError(forKey: .type, in: container, debugDescription: "Unknown viewer target")
        }
        self = target
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(type, forKey: .type)
        try container.encode(id, forKey: .id)
    }
}

/// Another person who looks, or looked, at a target. `lastSeenAt` is
/// Unix milliseconds; for someone here now it is the server's now.
public struct Viewer: Equatable, Sendable, Codable {
    public var userId: String
    public var here: Bool
    public var lastSeenAt: Double

    public init(userId: String, here: Bool, lastSeenAt: Double) {
        self.userId = userId
        self.here = here
        self.lastSeenAt = lastSeenAt
    }
}

/// How present someone is: here now, gone within ten minutes, or seen
/// some time before.
public enum ViewerTier: Equatable, Sendable {
    case here
    /// Left `minutes` ago, at least 1.
    case recent(minutes: Int)
    case seen
}

public enum ViewerTiers {
    public static let recentWindow: Double = 10 * 60_000
    public static let most = 50

    public static func tier(_ viewer: Viewer, now: Double) -> ViewerTier {
        if viewer.here { return .here }
        let gone = max(0, now - viewer.lastSeenAt)
        guard gone <= recentWindow else { return .seen }
        return .recent(minutes: max(1, Int(gone / 60_000)))
    }

    /// When the next tier or minute badge among `viewers` changes, so a
    /// header recomputes then and not on every frame; nil while nothing
    /// will change without news.
    public static func nextChange(_ viewers: [Viewer], now: Double) -> Double? {
        viewers.compactMap { viewer -> Double? in
            guard case .recent = tier(viewer, now: now) else { return nil }
            let gone = max(0, now - viewer.lastSeenAt)
            let nextMinute = viewer.lastSeenAt + (floor(gone / 60_000) + 1) * 60_000
            return min(nextMinute, viewer.lastSeenAt + recentWindow + 1)
        }.min()
    }

    /// When someone was last here, as their row in the list says it.
    public enum When: Equatable, Sendable {
        case now
        case minutes(Int)
        case hours(Int)
        /// A day before today's last 24 hours.
        case day(Date)
    }

    public static func when(_ viewer: Viewer, now: Double) -> When {
        if viewer.here { return .now }
        let minutes = max(1, Int(max(0, now - viewer.lastSeenAt) / 60_000))
        if minutes < 60 { return .minutes(minutes) }
        if minutes < 24 * 60 { return .hours(minutes / 60) }
        return .day(Date(timeIntervalSince1970: viewer.lastSeenAt / 1000))
    }

    /// The server's order: here first, then the newest.
    public static func ordered(_ viewers: [Viewer]) -> [Viewer] {
        viewers.sorted { a, b in a.here != b.here ? a.here : a.lastSeenAt > b.lastSeenAt }
    }

    /// One `viewers.updated` frame over the list it updates.
    public static func applying(_ viewer: Viewer, to viewers: [Viewer]) -> [Viewer] {
        Array(ordered(viewers.filter { $0.userId != viewer.userId } + [viewer]).prefix(most))
    }
}

/// A `viewers.updated` frame.
public struct ViewersFrame: Equatable, Sendable, Decodable {
    public var target: ViewerTarget
    public var viewer: Viewer
}

/// The PUT's answer: who else looks at each target, in the order asked.
/// A target of a type this app doesn't know is skipped, not the whole
/// answer: servers echo whatever types they were asked.
struct ViewersAnswer: Decodable, Sendable {
    var targets: [(target: ViewerTarget, viewers: [Viewer])]

    private struct Entry: Decodable {
        let target: ViewerTarget?
        let viewers: [Viewer]

        enum CodingKeys: String, CodingKey { case target, viewers }

        init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            target = try? container.decode(ViewerTarget.self, forKey: .target)
            viewers = try container.decode([Viewer].self, forKey: .viewers)
        }
    }

    enum CodingKeys: String, CodingKey { case targets }

    init(from decoder: Decoder) throws {
        let entries = try decoder.container(keyedBy: CodingKeys.self).decode([Entry].self, forKey: .targets)
        targets = entries.compactMap { entry in entry.target.map { ($0, entry.viewers) } }
    }
}

/// Whether the person is in the app, on which kind of device: what makes
/// them online to everyone else (`viewersPresence`).
public struct ViewerActivity: Equatable, Sendable {
    public var active: Bool
    public var device: UserEnvironment.DeviceKind
    /// This device's id, the environment report's own, for a server that
    /// keeps the person's last active device (`userLocation`); else nil.
    public var deviceId: String?

    public init(active: Bool, device: UserEnvironment.DeviceKind, deviceId: String? = nil) {
        self.active = active
        self.device = device
        self.deviceId = deviceId
    }
}

extension AgentClient {
    /// The PUT's body. `activity` is left out for a server that doesn't
    /// take it: it refuses a field it doesn't know.
    static func viewersBody(_ targets: [ViewerTarget], activity: ViewerActivity?) -> JSONValue {
        var body: [String: JSONValue] = ["targets": .array(targets.map { .object(["type": .string($0.type), "id": .string($0.id)]) })]
        if let activity {
            body["active"] = .bool(activity.active)
            body["deviceKind"] = .string(activity.device.rawValue)
            if let deviceId = activity.deviceId { body["deviceId"] = .string(deviceId) }
        }
        return .object(body)
    }

    /// Says everything this stream looks at now, and whether the person is
    /// in the app, replacing what it said before; answers who else looks
    /// at each, in the order asked.
    public func putViewers(streamId: String, targets: [ViewerTarget], activity: ViewerActivity? = nil) async throws -> [(target: ViewerTarget, viewers: [Viewer])] {
        let body = Self.viewersBody(targets, activity: activity)
        let answer = try await decode(ViewersAnswer.self, "PUT", "/v0/viewers/streams/\(Self.escape(streamId))", json: body)
        return answer.targets
    }
}
