import Foundation
import HappyWire

/// A widget: a named Gen UI card the whole server shares (happy-cluster's
/// Widgets, where `GET /v0/health` says `capabilities.widgets`). Its card is
/// compiled as an activity's is: `render` is the bare render document, and
/// a picture in it is `media/<n>`, the widget's `images[n]`, read from
/// `GET /v0/widgets/:id/media/:n?digest=`. Only its owner agent writes it;
/// its creator or a server owner deletes it.
public struct Widget: Equatable, Sendable, Identifiable {
    public var id: String
    public var name: String
    public var description: String
    /// The card as drawn: its fallback alone where the render can't be read.
    public var document: GenUIRenderDocument
    /// The card where a place draws it differently: without the nodes its author hides there.
    public var renders: [Place: GenUIRenderDocument]
    /// What the card shows, by the document's `media/<n>`.
    public var pictures: [String: GenUIPicture]
    /// Each picture's digest, by its file: asked for with the picture, so a
    /// stale one is refused rather than drawn.
    public var digests: [String: String]
    /// Changes on every write.
    public var version: String
    public var ownerAgentId: String
    public var createdByUserId: String?
    public var createdAt: Double
    public var updatedAt: Double

    public init(id: String, name: String, description: String = "", document: GenUIRenderDocument, renders: [Place: GenUIRenderDocument] = [:], pictures: [String: GenUIPicture] = [:],
                digests: [String: String] = [:], version: String, ownerAgentId: String = "", createdByUserId: String? = nil,
                createdAt: Double = 0, updatedAt: Double = 0) {
        self.id = id; self.name = name; self.description = description; self.document = document; self.renders = renders; self.pictures = pictures
        self.digests = digests; self.version = version; self.ownerAgentId = ownerAgentId; self.createdByUserId = createdByUserId
        self.createdAt = createdAt; self.updatedAt = updatedAt
    }

    /// A place that may draw a widget its own way, by its name in the server's `renders`.
    public enum Place: String, CaseIterable, Hashable, Sendable { case sidebar }

    /// The card as `place` draws it: the whole one, unless the place has its own.
    public func document(in place: Place?) -> GenUIRenderDocument { place.flatMap { renders[$0] } ?? document }

    /// The health flag of a server that keeps widgets.
    public static let capability = "widgets"
    /// The event every member hears when one changes: a hint to read it again.
    public static let event = "widget.updated"
    /// The health flag of a server that answers a read in a language with
    /// the widget's words in it. `translation` beside them says how far that
    /// is; nothing draws it, so it isn't kept.
    public static let translationsCapability = "widgetTranslations"
    /// The event every member hears when a translation is stored: a hint for
    /// those showing its language. The widget's version stays what it was.
    public static let translatedEvent = "widget.translated"
    /// The sidebar's item for a widget.
    public static func item(_ id: String) -> String { "widget:\(id)" }
    /// The widget a sidebar item names, if it names one.
    public static func id(item: String) -> String? {
        guard item.hasPrefix("widget:") else { return nil }
        let id = String(item.dropFirst("widget:".count))
        return id.isEmpty ? nil : id
    }
    /// The sidebar's item for the Widgets page.
    public static let navItem = "nav:widgets"
    /// What "Create a widget" types in the Chief of Staff's composer, unsent.
    public static var ask: ChatPrefill { ChatPrefill(prefix: L.native_widgets_ask) }

    /// One widget as the server sends it, as far as it can be read: nil
    /// without its ID, name or version. Its card's pictures must be its own.
    public static func read(_ value: JSONValue) -> Widget? {
        guard let id = value["id"]?.stringValue, !id.isEmpty, let name = value["name"]?.stringValue else { return nil }
        let version: String
        switch value["version"] {
        case .string(let text)?: version = text
        case .number(let number)?: version = String(number)
        default: return nil
        }
        let pictures = GenUIPicture.list(value["images"])
        var digests: [String: String] = [:]
        for image in value["images"]?.arrayValue ?? [] {
            if let file = image["file"]?.stringValue, let digest = image["digest"]?.stringValue, pictures[file] != nil { digests[file] = digest }
        }
        // Forms, and actions that act for someone, are never a widget's.
        var document = GenUIMessage.document(value["render"], pictures: Set(pictures.keys))
        if document.isForm { document = GenUIRenderDocument(fallback: document.fallback, root: nil, elements: [:]) }
        // A place's card that can't be read leaves it the whole one.
        var renders: [Place: GenUIRenderDocument] = [:]
        for place in Place.allCases {
            guard let sent = value["renders"]?[place.rawValue] else { continue }
            let own = GenUIMessage.document(sent, pictures: Set(pictures.keys))
            if own.tree() != nil, !own.isForm { renders[place] = own }
        }
        return Widget(id: id, name: name, description: value["description"]?.stringValue ?? "", document: document, renders: renders, pictures: pictures, digests: digests,
                      version: version, ownerAgentId: value["ownerAgentId"]?.stringValue ?? "", createdByUserId: value["createdByUserId"]?.stringValue,
                      createdAt: value["createdAt"]?.numberValue ?? 0, updatedAt: value["updatedAt"]?.numberValue ?? 0)
    }

    /// `GET /v0/widgets`' answer, newest updated first.
    public static func list(_ value: JSONValue) -> [Widget] {
        sorted((value["widgets"]?.arrayValue ?? []).compactMap(read))
    }

    /// Newest updated first, then by ID, as the server orders them.
    public static func sorted(_ widgets: [Widget]) -> [Widget] {
        widgets.sorted { ($0.updatedAt, $1.id) > ($1.updatedAt, $0.id) }
    }

    /// Whether `userId` may delete it: its creator, or a server owner.
    public func deletable(by userId: String?, owner: Bool) -> Bool {
        owner || (userId != nil && createdByUserId == userId)
    }

    /// What `widget.updated` and `widget.translated` say.
    public struct Event: Equatable, Sendable {
        public var widgetId: String
        public var version: String?
        public var deleted: Bool
        /// The language `widget.translated` is about.
        public var language: String?

        public init(widgetId: String, version: String? = nil, deleted: Bool = false, language: String? = nil) {
            self.widgetId = widgetId
            self.version = version
            self.deleted = deleted
            self.language = language
        }

        /// The event's payload (or the event itself), as far as it can be read.
        public static func read(_ event: JSONValue) -> Event? {
            let payload = event["payload"] ?? event
            guard let id = payload["widgetId"]?.stringValue, !id.isEmpty else { return nil }
            return Event(widgetId: id, version: payload["version"]?.stringValue, deleted: payload["deleted"]?.boolValue == true, language: payload["language"]?.stringValue)
        }
    }
}

/// What widgets are read and deleted through, so tests can stand in for a server.
public protocol WidgetRoutes: Sendable {
    /// `GET /v0/widgets`, in `language` (`AppLanguage`), or as written.
    func widgets(language: String?) async throws -> [Widget]
    /// `GET /v0/widgets/:id`, in `language` or as written; nil where it is gone (404).
    func widget(_ id: String, language: String?) async throws -> Widget?
    /// `DELETE /v0/widgets/:id`.
    func deleteWidget(_ id: String, mutationId: String) async throws
}

extension AgentClient: WidgetRoutes {
    public func widgets(language: String?) async throws -> [Widget] {
        Widget.list(try await decode(JSONValue.self, "GET", "/v0/widgets" + Self.widgetQuery(language)))
    }

    private static func widgetQuery(_ language: String?) -> String { language.map { "?language=\(escape($0))" } ?? "" }

    public func widget(_ id: String, language: String?) async throws -> Widget? {
        do {
            return Widget.read(try await decode(JSONValue.self, "GET", "/v0/widgets/\(Self.escape(id))" + Self.widgetQuery(language)))
        } catch AgentClientError.status(404, _, _) {
            return nil
        }
    }

    public func deleteWidget(_ id: String, mutationId: String) async throws {
        _ = try await send("DELETE", "/v0/widgets/\(Self.escape(id))", json: .object(["mutationId": .string(mutationId)]), category: .query)
    }

    /// A widget's picture `media/<n>` at its digest: nil where it is gone or
    /// no longer current (404), so the widget is read again.
    public func widgetMedia(_ id: String, index: Int, digest: String?) async throws -> Data? {
        var path = "/v0/widgets/\(Self.escape(id))/media/\(index)"
        if let digest { path += "?digest=\(Self.escape(digest))" }
        do {
            return try await send("GET", path, category: .file).body
        } catch AgentClientError.status(404, _, _) {
            return nil
        }
    }
}
