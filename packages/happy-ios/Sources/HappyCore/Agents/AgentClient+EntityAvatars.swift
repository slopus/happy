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
    /// An automaton, an artifact, a repository and the server itself
    /// (`capabilities.entityAvatarsEverywhere`). An artifact's and a
    /// repository's are set over their version (`If-Match`).
    case automaton(String)
    case artifact(String)
    case repository(String)
    case server
    /// A Happy Cloud server's project (`ServerProject`), its owner's to change.
    case project(String)
    /// A team on a Happy Cloud server: a picture alone (`PUT /v0/teams/:id/image`),
    /// for whoever may manage teams.
    case team(String)
    /// A sidebar folder (`capabilities.sidebarFolderAvatars`), for anyone who has it.
    case sidebarFolder(String)

    /// Whether a change names the version it was made over.
    public var needsVersion: Bool {
        switch self {
        case .artifact, .repository: true
        default: false
        }
    }

    /// Where the thing itself is read: its version, before a change.
    public var resource: String? {
        switch self {
        case .artifact(let id): "/v0/artifacts/\(AgentClient.escape(id))"
        case .repository(let id): "/v0/repositories/\(AgentClient.escape(id))"
        default: nil
        }
    }

    /// Where its picture is read, set and taken away.
    public var path: String {
        switch self {
        case .automaton(let id): "/v0/automata/\(AgentClient.escape(id))/avatar"
        case .artifact(let id): "/v0/artifacts/\(AgentClient.escape(id))/image"
        case .repository(let id): "/v0/repositories/\(AgentClient.escape(id))/avatar"
        case .server: "/v0/node/avatar"
        case .task(let id): "/v0/tasks/\(AgentClient.escape(id))/avatar"
        case .space(let id): "/v0/spaces/\(AgentClient.escape(id))/avatar"
        case .channel(let id): "/v0/messaging/channels/\(AgentClient.escape(id))/avatar"
        case .bot(let id): "/v0/bots/\(AgentClient.escape(id))/avatar"
        case .project(let id): "/v0/projects/\(AgentClient.escape(id))/avatar"
        case .team(let id): "/v0/teams/\(AgentClient.escape(id))/image"
        case .sidebarFolder(let id): "/v0/sidebar/folders/\(AgentClient.escape(id))/avatar"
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

    /// `path` in its dark tone (`theme=dark`), where `dark`.
    public static func themed(_ path: String, dark: Bool) -> String {
        dark ? path + (path.contains("?") ? "&" : "?") + "theme=dark" : path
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

/// How a face the server renders stands on its tile: an icon's tile is its
/// colour, faint, and in dark mode its lighter `darkColor` where the server
/// has one (asked for with `theme=dark`); art and emoji (no colour) stand on
/// a neutral tile. An emoji is the system's own, drawn as text, never read.
public struct EntityFace: Equatable, Hashable, Sendable, Codable {
    public var color: String?
    public var darkColor: String?
    /// An emoji's character: drawn here (Apple Color Emoji), not its avatar route.
    public var emoji: String?

    public init(color: String? = nil, darkColor: String? = nil, emoji: String? = nil) {
        self.color = color?.lowercased()
        self.darkColor = darkColor?.lowercased()
        self.emoji = emoji
    }

    /// Art or an emoji: a neutral tile.
    public static let neutral = EntityFace()

    /// Whether its picture has a dark tone of its own (`theme=dark`).
    public var themed: Bool { darkColor != nil }
}

/// What the picker sets: one of the server's icons in a colour, a piece of
/// its colour art (`capabilities.entityArt`), or an emoji
/// (`capabilities.entityEmoji`).
public enum EntityPick: Equatable, Hashable, Sendable, Codable {
    case icon(EntityIcon)
    case art(String)
    case emoji(String)

    /// Kept as its body.
    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(body)
    }

    public init(from decoder: Decoder) throws {
        let value = try decoder.singleValueContainer().decode(JSONValue.self)
        switch value["kind"]?.stringValue {
        case "art": if let name = value["name"]?.stringValue { self = .art(name); return }
        case "emoji": if let emoji = value["emoji"]?.stringValue { self = .emoji(emoji); return }
        case "icon": if let name = value["name"]?.stringValue, let color = value["color"]?.stringValue { self = .icon(EntityIcon(name: name, color: color)); return }
        default: break
        }
        throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "not a pick"))
    }

    /// The body that sets it (`PUT …/avatar`, `application/json`).
    public var body: JSONValue {
        switch self {
        case .icon(let icon): icon.body
        case .art(let name): .object(["kind": .string("art"), "name": .string(name)])
        case .emoji(let emoji): .object(["kind": .string("emoji"), "emoji": .string(emoji)])
        }
    }

    /// Where the server serves it rendered, light (`EntityIcon.themed`); the
    /// app draws an emoji itself (`EntityFace.emoji`) and never reads it.
    public var path: String {
        switch self {
        case .icon(let icon): icon.path
        case .art(let name): EntityArt.path(name)
        case .emoji(let emoji): EntityEmoji.path(emoji)
        }
    }
}

/// The server's colour art (`capabilities.entityArt`).
public enum EntityArt {
    public static func path(_ name: String) -> String { "/v0/entity-icons/art/\(AgentClient.escape(name)).png" }
}

/// An emoji as the server serves it (`capabilities.entityEmoji`): Twemoji's
/// picture, named by its code points.
public struct EntityEmoji: Equatable, Hashable, Sendable, Decodable {
    public var emoji: String
    public var name: String
    public var category: String
    public var keywords: [String]

    public init(emoji: String, name: String, category: String, keywords: [String] = []) {
        self.emoji = emoji
        self.name = name
        self.category = category
        self.keywords = keywords
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        emoji = try c.decode(String.self, forKey: .emoji)
        name = (try? c.decode(String.self, forKey: .name)) ?? ""
        category = (try? c.decode(String.self, forKey: .category)) ?? ""
        keywords = ((try? c.decode([String?].self, forKey: .keywords)) ?? []).compactMap { $0 }
    }

    enum CodingKeys: String, CodingKey { case emoji, name, category, keywords }

    /// `/v0/entity-icons/emoji/<code points>.png`, lower-case hex joined by `-`.
    public static func path(_ emoji: String) -> String {
        "/v0/entity-icons/emoji/\(codepoints(emoji)).png"
    }

    public static func codepoints(_ emoji: String) -> String {
        emoji.unicodeScalars.map { String($0.value, radix: 16) }.joined(separator: "-")
    }

    /// Whether `query` finds it: by its name or a keyword, any case.
    public func matches(_ query: String) -> Bool {
        let query = query.trimmingCharacters(in: .whitespaces).lowercased()
        guard !query.isEmpty else { return true }
        return emoji == query || name.lowercased().contains(query) || keywords.contains { $0.lowercased().contains(query) }
    }

    /// The categories in the server's order.
    public static let categories = ["smileys", "people", "animals", "food", "travel", "activities", "objects", "symbols", "flags"]
}

/// The server's icons, colours, art and emoji in the picker's order
/// (`GET /v0/entity-icons`).
public struct EntityIconCatalog: Equatable, Sendable, Decodable {
    public var icons: [String]
    public var colors: [String]
    /// The lighter tone of each colour, for dark mode; empty where the
    /// server has none, or where it doesn't pair with `colors`.
    public var darkColors: [String] = []
    public var art: [String] = []
    /// The art in the server's sections, in order (`artSections`): the
    /// Icons tab's labelled runs. Empty from a server without them.
    public var artSections: [ArtSection] = []

    public struct ArtSection: Equatable, Sendable {
        public var id: String
        public var title: String
        public var names: [String]

        public init(id: String, title: String, names: [String]) {
            self.id = id
            self.title = title
            self.names = names
        }
    }
    public var emoji: [EntityEmoji] = []

    public init(icons: [String], colors: [String], darkColors: [String] = [], art: [String] = [], artSections: [ArtSection] = [], emoji: [EntityEmoji] = []) {
        self.icons = icons
        self.colors = colors
        self.darkColors = darkColors.count == colors.count ? darkColors : []
        self.art = art
        self.artSections = artSections
        self.emoji = emoji
    }

    /// The art in runs under their section's title, in the server's
    /// order; one untitled run where it names none. Art in no section
    /// follows, untitled, so none is lost.
    public var artBySection: [(section: String?, names: [String])] {
        guard !artSections.isEmpty else { return art.isEmpty ? [] : [(nil, art)] }
        let known = Set(art)
        var placed = Set<String>()
        var runs: [(section: String?, names: [String])] = artSections.compactMap { section in
            let names = section.names.filter { known.contains($0) && placed.insert($0).inserted }
            return names.isEmpty ? nil : (section.title.isEmpty ? nil : section.title, names)
        }
        let rest = art.filter { !placed.contains($0) }
        if !rest.isEmpty { runs.append((nil, rest)) }
        return runs
    }

    /// `color`'s dark tone, if the server has one.
    public func darkColor(_ color: String) -> String? {
        guard let index = colors.firstIndex(of: color.lowercased()), darkColors.indices.contains(index) else { return nil }
        return darkColors[index]
    }

    /// Unknown or malformed entries are left out, so the grid and the row
    /// hold only what a `PUT` takes.
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        var seen = Set<String>()
        icons = ((try? c.decode([String?].self, forKey: .icons)) ?? []).compactMap { $0 }.filter { !$0.isEmpty && seen.insert($0).inserted }
        var colorsSeen = Set<String>()
        let rawColors = ((try? c.decode([String?].self, forKey: .colors)) ?? []).map { $0?.lowercased() }
        let rawDark = ((try? c.decode([String?].self, forKey: .darkColors)) ?? []).map { $0?.lowercased() }
        // Each colour with its dark tone, kept or dropped together.
        var dark: [String] = []
        colors = []
        for (index, value) in rawColors.enumerated() {
            guard let value, EntityIcon.isColor(value), colorsSeen.insert(value).inserted else { continue }
            colors.append(value)
            if rawDark.count == rawColors.count, let tone = rawDark[index], EntityIcon.isColor(tone) { dark.append(tone) }
        }
        darkColors = dark.count == colors.count ? dark : []
        var artSeen = Set<String>()
        art = ((try? c.decode([String?].self, forKey: .art)) ?? []).compactMap { $0 }.filter { !$0.isEmpty && artSeen.insert($0).inserted }
        artSections = ((try? c.decode([FailableSection].self, forKey: .artSections)) ?? []).compactMap(\.value)
        var emojiSeen = Set<String>()
        emoji = ((try? c.decode([FailableEmoji].self, forKey: .emoji)) ?? []).compactMap(\.value).filter { !$0.emoji.isEmpty && emojiSeen.insert($0.emoji).inserted }
    }

    enum CodingKeys: String, CodingKey { case icons, colors, darkColors, art, artSections, emoji }

    /// A section, or nothing where it can't be read: the rest stay.
    private struct FailableSection: Decodable {
        let value: ArtSection?
        init(from decoder: Decoder) throws {
            struct Entry: Decodable { var id: String?; var title: String?; var names: [String?]? }
            value = (try? Entry(from: decoder)).flatMap { entry in
                let names = (entry.names ?? []).compactMap { $0 }
                return names.isEmpty ? nil : ArtSection(id: entry.id ?? "", title: entry.title ?? "", names: names)
            }
        }
    }

    /// One entry, or nothing where it can't be read: the rest stay.
    private struct FailableEmoji: Decodable {
        let value: EntityEmoji?
        init(from decoder: Decoder) throws { value = try? EntityEmoji(from: decoder) }
    }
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

    /// Sets `pick` on `target` (`PUT …/avatar` with a JSON body).
    @discardableResult
    public func setEntityPick(_ target: EntityIconTarget, _ pick: EntityPick) async throws -> JSONValue {
        try await putEntityIcon(target, pick.body)
    }

    /// A bot's icon, art or emoji (`capabilities.entityPictures`): `pick`,
    /// or a re-tint of its custom icon in `color`, over its `version`
    /// (`If-Match`). The bot as saved, or nil when the version was stale (409).
    public func setBotIcon(_ botId: String, version: String, pick: EntityPick?, retint color: String? = nil) async throws -> AgentWire.Bot? {
        let body: JSONValue = pick?.body ?? .object(["kind": .string("icon"), "color": .string((color ?? "").lowercased())])
        do {
            let response = try await send("PUT", EntityIconTarget.bot(botId).path, json: body, headers: ["If-Match": version])
            guard let value = try? JSONValue.decode(response.body), let bot = value["bot"],
                  let decoded = try? JSONDecoder().decode(AgentWire.Bot.self, from: JSONEncoder().encode(bot)) else { throw AgentClientError.invalidResponse }
            return decoded
        } catch AgentClientError.status(409, _, _) {
            return nil
        }
    }

    /// `PATCH /v0/automata/:id` `{name}` over its version as the server has
    /// it now (`If-Match`), once more over a newer one on a race; a name
    /// renames its agent too.
    public func renameAutomaton(_ id: String, name: String) async throws {
        let path = "/v0/automata/\(Self.escape(id))"
        func version() async -> String? {
            guard let response = try? await send("GET", path) else { return nil }
            if let tag = response.headers["etag"] { return tag }
            let value = try? JSONValue.decode(response.body)
            return (value?["automaton"] ?? value)?["version"]?.stringValue
        }
        func patch() async throws {
            let headers = await version().map { ["If-Match": $0] } ?? [:]
            _ = try await send("PATCH", path, json: .object(["name": .string(name), "mutationId": .string(ClientID.make())]), headers: headers)
        }
        do { try await patch() } catch AgentClientError.status(409, _, _) { try await patch() }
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
        try await versioned(target) { [self] headers in try await send("PUT", target.path, json: body, headers: headers) }
    }

    /// The version an artifact or a repository stands at, its ETag or its
    /// `version`, as it is read now; nil for the rest.
    public func entityVersion(_ target: EntityIconTarget) async throws -> String? {
        guard let resource = target.resource else { return nil }
        let response = try await send("GET", resource)
        if let tag = response.headers["etag"] { return tag }
        let value = try? JSONValue.decode(response.body)
        let inner = value?["artifact"] ?? value?["repository"] ?? value
        return inner?["version"]?.stringValue ?? inner?["version"]?.numberValue.map { String(Int($0)) }
    }

    /// `change` over the target's version where it needs one, once more
    /// over a newer one when the first was stale (409).
    private func versioned(_ target: EntityIconTarget, _ change: ([String: String]) async throws -> HTTP1Response) async throws -> JSONValue {
        func headers() async throws -> [String: String] {
            guard target.needsVersion, let version = try await entityVersion(target) else { return [:] }
            return ["If-Match": version]
        }
        let response: HTTP1Response
        do {
            response = try await change(headers())
        } catch AgentClientError.status(409, _, _) where target.needsVersion {
            response = try await change(headers())
        }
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
        try await versioned(target) { [self] headers in
            if let jpeg {
                try await send("PUT", target.path, raw: jpeg, headers: headers.merging(["Content-Type": "image/jpeg"]) { $1 }, category: .file)
            } else {
                try await send("DELETE", target.path, headers: headers)
            }
        }
    }
}
