import Foundation
import HappyWire

/// What wears an icon of its own a person may change (happy-cluster API.md
/// "Pictures of tasks, Spaces and channels", `capabilities.entityAvatars`).
public enum EntityIconTarget: Equatable, Sendable {
    case task(String)
    case space(String)
    /// A channel; a DM has none.
    case channel(String)
    /// A bot: its picture is set through its own route, over its version
    /// (`BotEdit`).
    case bot(String)

    /// Where its picture is read, set and taken away.
    public var path: String {
        switch self {
        case .task(let id): "/v0/tasks/\(AgentClient.escape(id))/avatar"
        case .space(let id): "/v0/spaces/\(AgentClient.escape(id))/avatar"
        case .channel(let id): "/v0/messaging/channels/\(AgentClient.escape(id))/avatar"
        case .bot(let id): "/v0/bots/\(AgentClient.escape(id))/avatar"
        }
    }
}

/// One of the server's built-in icons in one colour, lower-case
/// `#rrggbb` (`capabilities.entityIcons`), drawn as Material's two-tone
/// icons are: the shape in the colour, its second layer in the same at 30%.
/// The server keeps the artwork and renders it.
public struct EntityIcon: Equatable, Hashable, Sendable, Codable {
    public var name: String
    public var color: String

    public init(name: String, color: String) {
        self.name = name
        self.color = color.lowercased()
    }

    /// The body that sets it (`PUT …/avatar`, `application/json`).
    public var body: JSONValue {
        .object(["kind": .string("icon"), "name": .string(name), "color": .string(color)])
    }

    /// Where the server serves it rendered: the picker's tiles and its
    /// preview. The same icon and colour are the same path, so it is read once.
    public var path: String {
        "/v0/entity-icons/\(AgentClient.escape(name)).png?color=\(AgentClient.escape(color))"
    }

    /// The sizes an avatar route and a tile are served at (`?size=N`): the
    /// smallest that is at least `pixels`, so one size is read once.
    public static let sizes = [64, 128, 256, 512]

    public static func size(_ pixels: Int) -> Int { sizes.first { $0 >= pixels } ?? sizes[sizes.count - 1] }

    /// `path` asking for a square PNG of at least `pixels`.
    public static func sized(_ path: String, pixels: Int) -> String {
        path + (path.contains("?") ? "&" : "?") + "size=\(size(pixels))"
    }

    /// A colour the server takes: `#` and six hex digits.
    public static func isColor(_ value: String) -> Bool {
        value.count == 7 && value.first == "#" && value.dropFirst().allSatisfy(\.isHexDigit)
    }
}

/// The server's icons and colours in the picker's order
/// (`GET /v0/entity-icons`).
public struct EntityIconCatalog: Equatable, Sendable, Decodable {
    public var icons: [String]
    public var colors: [String]

    public init(icons: [String], colors: [String]) {
        self.icons = icons
        self.colors = colors
    }

    /// Unknown or malformed entries are left out, so the grid and the row
    /// hold only what a `PUT` takes.
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        var seen = Set<String>()
        icons = ((try? c.decode([String?].self, forKey: .icons)) ?? []).compactMap { $0 }.filter { !$0.isEmpty && seen.insert($0).inserted }
        var colorsSeen = Set<String>()
        colors = ((try? c.decode([String?].self, forKey: .colors)) ?? []).compactMap { $0?.lowercased() }
            .filter { EntityIcon.isColor($0) && colorsSeen.insert($0).inserted }
    }

    enum CodingKeys: String, CodingKey { case icons, colors }
}

extension AgentClient {
    /// The icons and colours the picker offers (`GET /v0/entity-icons`).
    public func entityIconCatalog() async throws -> EntityIconCatalog {
        try await decode(EntityIconCatalog.self, "GET", "/v0/entity-icons")
    }

    /// Sets one of the server's icons on `target`, or re-tints the custom
    /// icon it wears (`PUT …/avatar` with a JSON body), as the reader may:
    /// answered and followed as a picture is.
    @discardableResult
    public func setEntityIcon(_ target: EntityIconTarget, icon: EntityIcon) async throws -> JSONValue {
        try await putEntityIcon(target, icon.body)
    }

    /// `{"kind":"icon","color"}`: the custom icon `target` wears, in `color`.
    @discardableResult
    public func retintEntityIcon(_ target: EntityIconTarget, color: String) async throws -> JSONValue {
        try await putEntityIcon(target, .object(["kind": .string("icon"), "color": .string(color.lowercased())]))
    }

    /// A bot's icon (`capabilities.entityPictures`): `icon`, or a re-tint of
    /// its custom one in `color`, over its `version` (`If-Match`). The bot
    /// as saved, or nil when the version was stale (409).
    public func setBotIcon(_ botId: String, version: String, icon: EntityIcon?, retint color: String? = nil) async throws -> AgentWire.Bot? {
        let body: JSONValue = icon?.body ?? .object(["kind": .string("icon"), "color": .string((color ?? "").lowercased())])
        do {
            let response = try await send("PUT", EntityIconTarget.bot(botId).path, json: body, headers: ["If-Match": version])
            guard let value = try? JSONValue.decode(response.body), let bot = value["bot"],
                  let decoded = try? JSONDecoder().decode(AgentWire.Bot.self, from: JSONEncoder().encode(bot)) else { throw AgentClientError.invalidResponse }
            return decoded
        } catch AgentClientError.status(409, _, _) {
            return nil
        }
    }

    /// `PATCH /v0/spaces/:id` with its new `title` over its `version`
    /// (`If-Match`, `capabilities.entityPictures`): `{space}`, then
    /// `spaces.changed`. A stale version is refused (409).
    @discardableResult
    public func renameSpace(_ id: String, version: String, title: String) async throws -> JSONValue {
        let response = try await send("PATCH", "/v0/spaces/\(Self.escape(id))", json: .object(["title": .string(title)]), headers: ["If-Match": version])
        guard let answer = try? JSONValue.decode(response.body) else { throw AgentClientError.invalidResponse }
        return answer
    }

    private func putEntityIcon(_ target: EntityIconTarget, _ body: JSONValue) async throws -> JSONValue {
        let response = try await send("PUT", target.path, json: body)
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
