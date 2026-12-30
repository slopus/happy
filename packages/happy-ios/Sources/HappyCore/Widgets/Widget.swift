import Foundation
import HappyWire

/// A widget: a named Gen UI card the whole server shares (happy-cluster's
/// Widgets, where `GET /v0/health` says `capabilities.widgets`). Its card is
/// compiled as an activity's is: `render` is the bare render document, and
/// a picture in it is `media/<n>`, one of the widget's `images`, read from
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
    /// Each file's digest, by the file: what this phone keeps it by
    /// (`WidgetBytes`), and asks for it with, so a stale one is refused.
    public var digests: [String: String]
    /// The web pages it may show, by the document's `media/<n>`.
    public var pages: [String: Int]
    /// The SHA-256 of the styles its server has put before every page
    /// (`WidgetPageStyles`); nil from one that names none.
    public var pageStyle: String?
    /// The code that runs on this phone and changes the card, where it has one.
    public var script: WidgetScript?
    /// The SHA-256 of the code its server has run before a script
    /// (`WidgetTexts`); nil from a server that names none, whose scripts
    /// can't run. A deploy changes it and leaves `version` as it was.
    public var preamble: String?
    /// What its running script draws now (`WidgetScripts`), in place of the
    /// server's card; nil on every widget as it is read.
    public var live: Live?
    /// Changes on every write of the widget, by its owner agent.
    public var version: String
    public var ownerAgentId: String
    public var createdByUserId: String?
    public var createdAt: Double
    public var updatedAt: Double

    public init(id: String, name: String, description: String = "", document: GenUIRenderDocument, renders: [Place: GenUIRenderDocument] = [:], pictures: [String: GenUIPicture] = [:],
                digests: [String: String] = [:], pages: [String: Int] = [:], pageStyle: String? = nil, script: WidgetScript? = nil, preamble: String? = nil, version: String, ownerAgentId: String = "", createdByUserId: String? = nil,
                createdAt: Double = 0, updatedAt: Double = 0) {
        self.id = id; self.name = name; self.description = description; self.document = document; self.renders = renders; self.pictures = pictures
        self.digests = digests; self.pages = pages; self.pageStyle = pageStyle; self.script = script; self.preamble = preamble; self.version = version; self.ownerAgentId = ownerAgentId; self.createdByUserId = createdByUserId
        self.createdAt = createdAt; self.updatedAt = updatedAt
    }

    /// A place that may draw a widget its own way, by its name in the server's `renders`.
    public enum Place: String, CaseIterable, Hashable, Sendable { case sidebar }

    /// A running script's card.
    public struct Live: Equatable, Sendable {
        /// Another number for every card any script draws, so two are told
        /// apart without reading them through.
        public var serial: Int
        /// What to draw; nil until the first card of a widget that is code only.
        public var document: GenUIRenderDocument?
        /// The sidebar's own, where the card hides something there; nil draws `document` there too.
        public var sidebar: GenUIRenderDocument?
        /// The script is running: its own buttons may be tapped.
        public var running: Bool
        /// It never drew a card and never will.
        public var failed: Bool

        public init(serial: Int, document: GenUIRenderDocument?, sidebar: GenUIRenderDocument? = nil, running: Bool, failed: Bool = false) {
            self.serial = serial; self.document = document; self.sidebar = sidebar; self.running = running; self.failed = failed
        }
    }

    /// The card as `place` draws it: its script's once that has drawn one,
    /// else the server's; the place's own where there is one, else the whole
    /// one; code only and nothing drawn yet, words that say so.
    public func document(in place: Place?) -> GenUIRenderDocument {
        guard awaitsScript, live?.document == nil else { return ownCard(in: place)?.document ?? live?.document ?? document }
        return GenUIRenderDocument(fallback: live?.failed == true ? L.native_genui_unavailable : L.native_widgets_loading, root: nil, elements: [:])
    }

    /// The server sent code and no card: there is nothing to draw until it runs.
    public var awaitsScript: Bool { script?.isWhole == true && document.root == nil }

    /// `place`'s own card, where it differs from the whole one: the
    /// script's once that has drawn anything, never the server's behind it.
    public func ownCard(in place: Place?) -> (place: Place, document: GenUIRenderDocument)? {
        guard let place else { return nil }
        let own = live?.document == nil ? renders[place] : place == .sidebar ? live?.sidebar : nil
        return own.map { (place, $0) }
    }

    /// The health flag of a server that keeps widgets.
    public static let capability = "widgets"
    /// The event every member hears when one changes: a hint to read it again.
    public static let event = "widget.updated"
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
        var pages: [String: Int] = [:]
        for page in value["pages"]?.arrayValue ?? [] {
            guard page["mimeType"]?.stringValue == "text/html", let file = page["file"]?.stringValue, let index = GenUIPicture.index(file),
                  let digest = page["digest"]?.stringValue, WidgetTexts.names(digest) else { continue }
            pages[file] = index
            digests[file] = digest
        }
        // Forms, and actions that act for someone, are never a widget's.
        var document = GenUIMessage.document(value["render"], pictures: Set(pictures.keys), pages: Set(pages.keys))
        if document.isForm { document = GenUIRenderDocument(fallback: document.fallback, root: nil, elements: [:]) }
        let script = WidgetScript.read(value["script"], rendered: value["render"]?.objectValue != nil)
        // Not the words for a card that can't be read: there was none to read.
        if script != nil, value["render"]?.objectValue == nil { document.fallback = "" }
        // A place's card that can't be read leaves it the whole one.
        var renders: [Place: GenUIRenderDocument] = [:]
        for place in Place.allCases {
            guard let sent = value["renders"]?[place.rawValue] else { continue }
            let own = GenUIMessage.document(sent, pictures: Set(pictures.keys), pages: Set(pages.keys))
            if own.tree() != nil, !own.isForm { renders[place] = own }
        }
        func hash(_ name: String) -> String? { value[name]?.stringValue.flatMap { WidgetTexts.names($0) ? $0 : nil } }
        return Widget(id: id, name: name, description: value["description"]?.stringValue ?? "", document: document, renders: renders, pictures: pictures, digests: digests, pages: pages,
                      pageStyle: hash("pageStyle"), script: script, preamble: hash("preamble"),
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

    /// What `widget.updated` says.
    public struct Event: Equatable, Sendable {
        public var widgetId: String
        public var version: String?
        public var deleted: Bool

        public init(widgetId: String, version: String? = nil, deleted: Bool = false) {
            self.widgetId = widgetId
            self.version = version
            self.deleted = deleted
        }

        /// The event's payload (or the event itself), as far as it can be read.
        public static func read(_ event: JSONValue) -> Event? {
            let payload = event["payload"] ?? event
            guard let id = payload["widgetId"]?.stringValue, !id.isEmpty else { return nil }
            return Event(widgetId: id, version: payload["version"]?.stringValue, deleted: payload["deleted"]?.boolValue == true)
        }
    }
}

/// What widgets are read and deleted through, so tests can stand in for a server.
public protocol WidgetRoutes: Sendable {
    /// `GET /v0/widgets`.
    func widgets() async throws -> [Widget]
    /// `GET /v0/widgets/:id`; nil where it is gone (404).
    func widget(_ id: String) async throws -> Widget?
    /// `DELETE /v0/widgets/:id`.
    func deleteWidget(_ id: String, mutationId: String) async throws
}

extension AgentClient: WidgetRoutes {
    public func widgets() async throws -> [Widget] {
        Widget.list(try await decode(JSONValue.self, "GET", "/v0/widgets"))
    }

    public func widget(_ id: String) async throws -> Widget? {
        do {
            return Widget.read(try await decode(JSONValue.self, "GET", "/v0/widgets/\(Self.escape(id))"))
        } catch AgentClientError.status(404, _, _) {
            return nil
        }
    }

    public func deleteWidget(_ id: String, mutationId: String) async throws {
        _ = try await send("DELETE", "/v0/widgets/\(Self.escape(id))", json: .object(["mutationId": .string(mutationId)]), category: .query)
    }

    /// A widget's file `media/<n>`, a picture or a web page, at its digest: nil where it is gone or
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
