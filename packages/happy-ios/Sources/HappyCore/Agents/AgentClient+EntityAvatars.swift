import Foundation
import HappyWire

/// What wears an icon of its own a person may change (happy-cluster API.md
/// "Pictures of tasks, Spaces and channels", `capabilities.entityAvatars`).
public enum EntityIconTarget: Equatable, Sendable {
    case task(String)
    case space(String)
    /// A channel; a DM has none.
    case channel(String)

    /// Where its picture is read, set and taken away.
    public var path: String {
        switch self {
        case .task(let id): "/v0/tasks/\(AgentClient.escape(id))/avatar"
        case .space(let id): "/v0/spaces/\(AgentClient.escape(id))/avatar"
        case .channel(let id): "/v0/messaging/channels/\(AgentClient.escape(id))/avatar"
        }
    }
}

/// One of the server's built-in icons in two colours, lower-case
/// `#rrggbb` (`capabilities.entityIcons`): `primary` the shape's,
/// `secondary` the fill's. The server keeps the artwork and renders it.
public struct EntityIcon: Equatable, Hashable, Sendable, Codable {
    public var name: String
    public var primary: String
    public var secondary: String

    public init(name: String, primary: String, secondary: String) {
        self.name = name
        self.primary = primary.lowercased()
        self.secondary = secondary.lowercased()
    }

    /// The body that sets it (`PUT …/avatar`, `application/json`).
    public var body: JSONValue {
        .object(["kind": .string("icon"), "name": .string(name), "primary": .string(primary), "secondary": .string(secondary)])
    }

    /// Where the server serves it rendered: the picker's tiles and its
    /// preview. The same icon and colours are the same path, so it is read once.
    public var path: String {
        "/v0/entity-icons/\(AgentClient.escape(name)).png?primary=\(AgentClient.escape(primary))&secondary=\(AgentClient.escape(secondary))"
    }

    /// A colour the server takes: `#` and six hex digits.
    public static func isColor(_ value: String) -> Bool {
        value.count == 7 && value.first == "#" && value.dropFirst().allSatisfy(\.isHexDigit)
    }
}

/// The server's icons in the grid's order and its palette's shape and
/// fill pairs (`GET /v0/entity-icons`).
public struct EntityIconCatalog: Equatable, Sendable, Decodable {
    public struct Pair: Equatable, Sendable, Codable {
        public var primary: String
        public var secondary: String

        public init(primary: String, secondary: String) {
            self.primary = primary.lowercased()
            self.secondary = secondary.lowercased()
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            self.init(primary: try c.decode(String.self, forKey: .primary), secondary: try c.decode(String.self, forKey: .secondary))
        }
    }

    public var icons: [String]
    public var palette: [Pair]

    public init(icons: [String], palette: [Pair]) {
        self.icons = icons
        self.palette = palette
    }

    /// Unknown or malformed entries are left out, so the grid and the rows
    /// hold only what a `PUT` takes.
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        var seen = Set<String>()
        icons = ((try? c.decode([String?].self, forKey: .icons)) ?? []).compactMap { $0 }.filter { !$0.isEmpty && seen.insert($0).inserted }
        palette = ((try? c.decode([Lossy<Pair>].self, forKey: .palette)) ?? []).compactMap(\.value)
            .filter { EntityIcon.isColor($0.primary) && EntityIcon.isColor($0.secondary) }
    }

    enum CodingKeys: String, CodingKey { case icons, palette }

    /// The fill that goes with a shape colour: its pair's, if it has one.
    public func secondary(for primary: String) -> String? {
        palette.first { $0.primary == primary.lowercased() }?.secondary
    }
}

extension AgentClient {
    /// The icons and palette the picker offers (`GET /v0/entity-icons`).
    public func entityIconCatalog() async throws -> EntityIconCatalog {
        try await decode(EntityIconCatalog.self, "GET", "/v0/entity-icons")
    }

    /// Sets one of the server's icons on `target` (`PUT …/avatar` with a
    /// JSON body), as the reader may: answered and followed as a picture is.
    @discardableResult
    public func setEntityIcon(_ target: EntityIconTarget, icon: EntityIcon) async throws -> JSONValue {
        let response = try await send("PUT", target.path, json: icon.body)
        guard let answer = try? JSONValue.decode(response.body) else { throw AgentClientError.invalidResponse }
        return answer
    }

    /// Puts `jpeg` on `target` as its own icon, or takes its icon away with
    /// nil (`PUT`/`DELETE …/avatar`), as the reader may. The answer is the
    /// thing as it now stands: `{task, membership}`, `{space}` or
    /// `{channel}`; its event follows (`task.updated`, `spaces.changed`,
    /// `messaging.channel.updated`).
    @discardableResult
    public func setEntityIcon(_ target: EntityIconTarget, jpeg: Data?) async throws -> JSONValue {
        let response = if let jpeg {
            try await send("PUT", target.path, raw: jpeg, headers: ["Content-Type": "image/jpeg"], category: .file)
        } else {
            try await send("DELETE", target.path)
        }
        guard let answer = try? JSONValue.decode(response.body) else { throw AgentClientError.invalidResponse }
        return answer
    }
}
