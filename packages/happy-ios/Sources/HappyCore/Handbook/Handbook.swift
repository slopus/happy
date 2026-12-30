import Foundation
import HappyWire

/// The team's handbook (happy-cluster's `/v0/handbook`, where `GET
/// /v0/health` says `capabilities.handbook`): pages filed in no folder or in
/// the team's folders, and the reader's own private folder, which only they
/// see. An edit takes effect once made. This app only reads it.
public struct Handbook: Equatable, Sendable {
    public var items: [HandbookItem]
    public var folders: [HandbookFolder]

    public init(items: [HandbookItem] = [], folders: [HandbookFolder] = []) {
        self.items = items
        self.folders = folders
    }

    /// The health flag of a server that keeps a handbook.
    public static let capability = "handbook"
    /// The sidebar's item for the Handbook page.
    public static let navItem = "nav:handbook"
    /// Its items' and folders' events (`handbook.created`, `handbook.folder.updated`, …):
    /// each a hint to read the handbook again.
    public static let events = "handbook."

    /// `GET /v0/handbook`'s answer, as far as it can be read: an item or a
    /// folder this app can't read drops out, and a removed item is left out.
    public static func read(_ value: JSONValue) -> Handbook? {
        guard let items = value["items"]?.arrayValue, let folders = value["folders"]?.arrayValue else { return nil }
        return Handbook(items: items.compactMap(HandbookItem.read).filter { !$0.removed }, folders: folders.compactMap(HandbookFolder.read))
    }
}

/// One page of the handbook, as the list names it.
public struct HandbookItem: Equatable, Sendable, Identifiable {
    public var id: String
    public var folderId: String?
    public var title: String
    public var description: String
    /// Every agent of the team reads it in its context.
    public var alwaysInContext: Bool
    /// A security page, which the permission reviewer follows.
    public var security: Bool
    public var order: String
    /// In the reader's private folder.
    public var isPrivate: Bool
    /// Its latest text isn't what agents follow; `publishError` says why, where the server does.
    public var pending: Bool
    public var publishError: HandbookPublishError?
    /// Agents follow a revision of it; false for a page with none yet.
    public var applied: Bool
    /// The newest change, which a read of the latest text names.
    public var draftSeq: Int
    public var updatedAt: Double
    public var removed: Bool

    public init(id: String, folderId: String? = nil, title: String, description: String = "", alwaysInContext: Bool = false, security: Bool = false,
                order: String = "", isPrivate: Bool = false, pending: Bool = false, publishError: HandbookPublishError? = nil,
                applied: Bool = true, draftSeq: Int = 0, updatedAt: Double = 0, removed: Bool = false) {
        self.id = id; self.folderId = folderId; self.title = title; self.description = description
        self.alwaysInContext = alwaysInContext; self.security = security; self.order = order; self.isPrivate = isPrivate
        self.pending = pending; self.publishError = publishError
        self.applied = applied; self.draftSeq = draftSeq; self.updatedAt = updatedAt; self.removed = removed
    }

    public static func read(_ value: JSONValue) -> HandbookItem? {
        guard let id = value["id"]?.stringValue, !id.isEmpty, let title = value["title"]?.stringValue else { return nil }
        let applied = value["applied"].map { $0 != .null } ?? false
        return HandbookItem(
            id: id, folderId: value["folderId"]?.stringValue, title: title, description: value["description"]?.stringValue ?? "",
            alwaysInContext: value["alwaysInContext"]?.boolValue == true, security: value["security"]?.boolValue == true,
            order: value["order"]?.stringValue ?? "", isPrivate: value["private"]?.boolValue == true, pending: value["pending"]?.boolValue == true,
            publishError: value["publishError"].flatMap(HandbookPublishError.read), applied: applied,
            draftSeq: Int(value["draftSeq"]?.numberValue ?? 0), updatedAt: value["updatedAt"]?.numberValue ?? 0,
            removed: value["removedAt"].map { $0 != .null } ?? false
        )
    }

    /// Whether agents follow its latest text, as they do but for a moment
    /// after an edit: false while the server couldn't put it into effect.
    public var isFollowed: Bool { applied && !pending && publishError == nil }
}

/// Why the server couldn't put a page's latest text into effect
/// (`publishError`): a limit it would pass.
public struct HandbookPublishError: Equatable, Sendable {
    /// The pages every agent reads would be too long together.
    public static let handbookBudget = "handbook_budget"
    /// The security pages would.
    public static let securityBudget = "security_budget"

    public var code: String
    public var bytes: Int?
    public var limit: Int?

    public init(code: String, bytes: Int? = nil, limit: Int? = nil) {
        self.code = code; self.bytes = bytes; self.limit = limit
    }

    public static func read(_ value: JSONValue) -> HandbookPublishError? {
        guard let code = value["code"]?.stringValue else { return nil }
        return HandbookPublishError(code: code, bytes: value["bytes"]?.numberValue.flatMap { Int(exactly: $0) },
                                    limit: value["limit"]?.numberValue.flatMap { Int(exactly: $0) })
    }
}

/// A folder of the handbook: a category of the team's, one nested in it, or
/// the reader's private root.
public struct HandbookFolder: Equatable, Sendable, Identifiable {
    public var id: String
    public var parentId: String?
    public var name: String
    public var order: String
    public var isPrivate: Bool

    public init(id: String, parentId: String? = nil, name: String, order: String = "", isPrivate: Bool = false) {
        self.id = id; self.parentId = parentId; self.name = name; self.order = order; self.isPrivate = isPrivate
    }

    public static func read(_ value: JSONValue) -> HandbookFolder? {
        guard let id = value["id"]?.stringValue, !id.isEmpty, let name = value["name"]?.stringValue else { return nil }
        return HandbookFolder(id: id, parentId: value["parentId"]?.stringValue, name: name, order: value["order"]?.stringValue ?? "",
                              isPrivate: value["private"]?.boolValue == true)
    }
}

/// One page as `GET /v0/handbook/:id` reads it: the item and its Markdown,
/// as agents follow it, or its latest text where they don't yet.
public struct HandbookPage: Equatable, Sendable {
    public var item: HandbookItem
    /// Nil for a page with nothing written yet.
    public var markdown: String?
    /// The revision read; nil for a read of the latest text by its `seq`.
    public var revision: Int?

    public init(item: HandbookItem, markdown: String?, revision: Int?) {
        self.item = item
        self.markdown = markdown
        self.revision = revision
    }

    public static func read(_ value: JSONValue) -> HandbookPage? {
        guard let item = value["item"].flatMap(HandbookItem.read) else { return nil }
        return HandbookPage(item: item, markdown: value["markdown"]?.stringValue, revision: value["revision"]?.numberValue.map { Int($0) })
    }
}

/// The Handbook page's home, read down the screen: the pages in no folder
/// first, then each of the team's folders as its own section (a folder's
/// subfolders' pages in it, after its own), and the reader's private
/// folder last. A search keeps the pages whose title or description holds
/// every word typed, in the same sections.
public enum HandbookSections {
    public struct Section: Equatable, Sendable, Identifiable {
        public enum Kind: Equatable, Sendable { case unfiled, folder, personal }
        public var id: String
        public var kind: Kind
        /// The folder's name; nil for the pages in no folder.
        public var title: String?
        public var items: [HandbookItem]
    }

    public static func make(_ handbook: Handbook, query: String = "") -> [Section] {
        let folders = Dictionary(handbook.folders.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        /// The folders from the top one down to `id`'s, at most as deep as the server lets them go.
        func chain(_ id: String?) -> [HandbookFolder] {
            var out: [HandbookFolder] = []
            var next = id
            while let id = next, let folder = folders[id], out.count < 8, !out.contains(where: { $0.id == id }) {
                out.insert(folder, at: 0)
                next = folder.parentId
            }
            return out
        }
        let words = query.split(whereSeparator: \.isWhitespace).map(String.init)
        func matches(_ item: HandbookItem) -> Bool {
            words.allSatisfy { word in
                item.title.range(of: word, options: [.caseInsensitive, .diacriticInsensitive]) != nil
                    || item.description.range(of: word, options: [.caseInsensitive, .diacriticInsensitive]) != nil
            }
        }
        var unfiled: [(key: [String], item: HandbookItem)] = []
        var filed: [String: [(key: [String], item: HandbookItem)]] = [:]
        for item in handbook.items where matches(item) {
            let path = chain(item.folderId)
            // Filed in a folder the reader can't see: as if in none.
            let key = path.map(\.order) + [item.order, item.title, item.id]
            if let top = path.first { filed[top.id, default: []].append((key, item)) } else { unfiled.append((key, item)) }
        }
        func sorted(_ entries: [(key: [String], item: HandbookItem)]) -> [HandbookItem] {
            entries.sorted { $0.key.lexicographicallyPrecedes($1.key) }.map(\.item)
        }
        var sections: [Section] = []
        if !unfiled.isEmpty { sections.append(Section(id: "unfiled", kind: .unfiled, title: nil, items: sorted(unfiled))) }
        let tops = handbook.folders.filter { $0.parentId == nil || folders[$0.parentId!] == nil }
            .sorted { ($0.order, $0.name, $0.id) < ($1.order, $1.name, $1.id) }
        for folder in tops.filter({ !$0.isPrivate }) + tops.filter(\.isPrivate) {
            guard let entries = filed[folder.id], !entries.isEmpty else { continue }
            sections.append(Section(id: "folder:\(folder.id)", kind: folder.isPrivate ? .personal : .folder, title: folder.name, items: sorted(entries)))
        }
        return sections
    }
}

extension AgentClient {
    /// The handbook as the reader sees it (`GET /v0/handbook`); nil from a server without one (`404`, `501`).
    public func handbook() async throws -> JSONValue? {
        do { return try await decode(JSONValue.self, "GET", "/v0/handbook") }
        catch AgentClientError.status(404, _, _), AgentClientError.status(501, _, _) { return nil }
    }

    /// One page: as agents follow it, or as it was at `seq`.
    public func handbookPage(_ id: String, seq: Int? = nil) async throws -> HandbookPage {
        let path = "/v0/handbook/\(Self.escape(id))" + (seq.map { "?seq=\($0)" } ?? "")
        guard let page = HandbookPage.read(try await decode(JSONValue.self, "GET", path)) else { throw AgentClientError.invalidResponse }
        return page
    }
}
