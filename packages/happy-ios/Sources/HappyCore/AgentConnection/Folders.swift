import Foundation
import HappyWire

/// The person's folders on one server (happy-cluster
/// `docs/sidebar-folders-mentions-presence.md` §1): each holds tasks,
/// bots, automata, channels and DMs, and Spaces, in the folder's own
/// order, and may be shared with everyone or chosen people. Folders take
/// the place of pin groups (`TaskPins`) on a server that has them.
///
/// The folders' order in the sidebar and whether each is folded are the
/// person's own (`folders.place.updated`); the rest is the folder's, the
/// same for everyone who sees it, versioned by `version`.
public struct Folder: Codable, Equatable, Sendable {
    public enum Audience: Equatable, Sendable {
        case `private`
        case everyone
        /// Current members, the owner among them.
        case users([String])

        public var isShared: Bool { self != .private }

        var json: JSONValue {
            switch self {
            case .private: .object(["kind": .string("private")])
            case .everyone: .object(["kind": .string("everyone")])
            case .users(let ids): .object(["kind": .string("users"), "userIds": .array(ids.sorted().map(JSONValue.string))])
            }
        }

        init?(_ value: JSONValue?) {
            switch value?["kind"]?.stringValue {
            case "private": self = .private
            case "everyone": self = .everyone
            case "users": self = .users((value?["userIds"]?.arrayValue ?? []).compactMap(\.stringValue))
            default: return nil
            }
        }
    }

    public struct Item: Codable, Equatable, Sendable {
        public var kind: String
        public var id: String
        public var addedBy: String?
        public var addedAt: Double

        public init(kind: String, id: String, addedBy: String? = nil, addedAt: Double = 0) {
            self.kind = kind
            self.id = id
            self.addedBy = addedBy
            self.addedAt = addedAt
        }

        public var ref: FolderItemRef { FolderItemRef(kind: kind, id: id) }
    }

    public var id: String
    public var name: String
    public var icon: PinIcon?
    /// The folder it is in; nil at the top level, a tree's root (§1.11).
    public var parentId: String?
    /// A subfolder's place among its siblings, shared; nil for a root.
    public var position: String?
    /// The root's, for a subfolder: its tree's owner and audience.
    public var ownerUserId: String?
    public var audience: Audience
    public var collapsed: Bool
    /// The reader may rename it, change its icon, share it and delete it;
    /// for a subfolder, they manage its tree (§1.11).
    public var canManage: Bool
    /// The reader may change its items and subfolders: everyone the tree
    /// is listed to (§1.11). A server without trees doesn't say: anyone it
    /// is listed to may change its items.
    public var canEdit: Bool
    /// A decimal integer that only grows (§1.5), compared as one.
    public var version: String
    /// Its tree's structure, as `version`; nil from a server without trees.
    public var treeVersion: String?
    public var createdAt: Double
    public var updatedAt: Double
    public var items: [Item]
    /// Cut short in a bootstrap: `GET /v0/folders/{id}` has all of it.
    public var truncated: Bool

    public init(id: String, name: String, icon: PinIcon? = nil, parentId: String? = nil, position: String? = nil, ownerUserId: String? = nil, audience: Audience = .private,
                collapsed: Bool = false, canManage: Bool = true, canEdit: Bool = true, version: String = "0", treeVersion: String? = nil, createdAt: Double = 0, updatedAt: Double = 0,
                items: [Item] = [], truncated: Bool = false) {
        self.id = id
        self.name = name
        self.icon = icon
        self.parentId = parentId
        self.position = position
        self.ownerUserId = ownerUserId
        self.audience = audience
        self.collapsed = collapsed
        self.canManage = canManage
        self.canEdit = canEdit
        self.version = version
        self.treeVersion = treeVersion
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.items = items
        self.truncated = truncated
    }

    /// `version` as the number it is; a version it can't read is the oldest.
    public var versionNumber: Int64 { Int64(version) ?? 0 }
    /// `treeVersion` as the number it is; nil where the server says none.
    public var treeVersionNumber: Int64? { treeVersion.flatMap { Int64($0) } }

    public func holds(_ ref: FolderItemRef) -> Bool { items.contains { $0.kind == ref.kind && $0.id == ref.id } }

    enum CodingKeys: String, CodingKey { case id, name, icon, parentId, position, ownerUserId, audience, collapsed, canManage, canEdit, version, treeVersion, createdAt, updatedAt, items, truncated }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        name = try container.decode(String.self, forKey: .name)
        // An icon of a kind this build doesn't know is none.
        icon = (try? container.decodeIfPresent(PinIcon.self, forKey: .icon)) ?? nil
        parentId = (try? container.decodeIfPresent(String.self, forKey: .parentId)) ?? nil
        position = (try? container.decodeIfPresent(String.self, forKey: .position)) ?? nil
        ownerUserId = (try? container.decodeIfPresent(String.self, forKey: .ownerUserId)) ?? nil
        audience = Audience(try? container.decodeIfPresent(JSONValue.self, forKey: .audience)) ?? .private
        collapsed = (try? container.decodeIfPresent(Bool.self, forKey: .collapsed)) ?? false
        canManage = (try? container.decodeIfPresent(Bool.self, forKey: .canManage)) ?? false
        canEdit = (try? container.decodeIfPresent(Bool.self, forKey: .canEdit)) ?? true
        if let text = try? container.decode(String.self, forKey: .version) { version = text }
        else { version = ((try? container.decode(Int64.self, forKey: .version)) ?? 0).description }
        if let text = try? container.decode(String.self, forKey: .treeVersion) { treeVersion = text }
        else { treeVersion = (try? container.decode(Int64.self, forKey: .treeVersion))?.description }
        createdAt = (try? container.decodeIfPresent(Double.self, forKey: .createdAt)) ?? 0
        updatedAt = (try? container.decodeIfPresent(Double.self, forKey: .updatedAt)) ?? 0
        // An item it can't read is left out, never the folder lost.
        items = ((try? container.decode([Lossy<Item>].self, forKey: .items)) ?? []).compactMap(\.value)
        truncated = (try? container.decodeIfPresent(Bool.self, forKey: .truncated)) ?? false
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(id, forKey: .id)
        try container.encode(name, forKey: .name)
        try container.encodeIfPresent(icon, forKey: .icon)
        try container.encodeIfPresent(parentId, forKey: .parentId)
        try container.encodeIfPresent(position, forKey: .position)
        try container.encodeIfPresent(ownerUserId, forKey: .ownerUserId)
        try container.encode(audience.json, forKey: .audience)
        try container.encode(collapsed, forKey: .collapsed)
        try container.encode(canManage, forKey: .canManage)
        try container.encode(canEdit, forKey: .canEdit)
        try container.encode(version, forKey: .version)
        try container.encodeIfPresent(treeVersion, forKey: .treeVersion)
        try container.encode(createdAt, forKey: .createdAt)
        try container.encode(updatedAt, forKey: .updatedAt)
        try container.encode(items, forKey: .items)
        if truncated { try container.encode(truncated, forKey: .truncated) }
    }

    /// The kinds an item may be.
    public static let itemKinds: Set<String> = ["task", "bot", "automaton", "channel", "space"]
    /// Per member, as the server holds them.
    public static let maxFolders = 100
    public static let maxItems = 500
    /// A tree's: a root is at depth 1 (§1.11).
    public static let maxDepth = 8
    public static let maxPerTree = 200
}

/// An item as routes name it: its kind and its ID.
public struct FolderItemRef: Hashable, Sendable {
    public var kind: String
    public var id: String

    public init(kind: String, id: String) {
        self.kind = kind
        self.id = id
    }

    var json: JSONValue { .object(["kind": .string(kind), "id": .string(id)]) }

    init?(_ value: JSONValue?) {
        guard let kind = value?["kind"]?.stringValue, let id = value?["id"]?.stringValue else { return nil }
        self.init(kind: kind, id: id)
    }

    /// As a move names it: "kind:id".
    public init?(text: String) {
        let parts = text.split(separator: ":", maxSplits: 1)
        guard parts.count == 2 else { return nil }
        self.init(kind: String(parts[0]), id: String(parts[1]))
    }
}

public enum Folders {
    /// Whether everything in `folders` the reader sees is the newest
    /// answer for it: `next` replaces `held` unless `held` is newer. An
    /// answer at the same version replaces it too: what the reader may
    /// see changes without the folder changing (§1.6).
    public static func newer(_ next: Folder, than held: Folder?) -> Bool {
        guard let held else { return true }
        return next.versionNumber >= held.versionNumber
    }

    /// `listed`, read whole, over `held`: each folder kept where `held`
    /// has a newer version of it (an answer that came after the list was
    /// read), and its own place and fold the list's.
    public static func merged(_ listed: [Folder], over held: [Folder]?) -> [Folder] {
        guard let held else { return listed }
        let byId = Dictionary(held.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        return listed.map { folder in
            guard let kept = byId[folder.id], kept.versionNumber > folder.versionNumber else { return folder }
            var newer = kept
            newer.collapsed = folder.collapsed
            return newer
        }
    }

    /// `folders.place.updated`: each folder's fold, and the order of those
    /// placed, by their keys; one never placed stays after them, as it was.
    public static func placed(_ folders: [Folder], _ places: [(id: String, collapsed: Bool, orderKey: String)]) -> [Folder] {
        let byId = Dictionary(places.map { ($0.id, $0) }, uniquingKeysWith: { _, last in last })
        var result = folders
        for index in result.indices { if let place = byId[result[index].id] { result[index].collapsed = place.collapsed } }
        // Only roots have a place of the person's own; a subfolder's is its tree's.
        let roots = result.filter { $0.parentId == nil }
        let placedOnes = roots.filter { byId[$0.id] != nil }.sorted { (byId[$0.id]!.orderKey, $0.id) < (byId[$1.id]!.orderKey, $1.id) }
        return inTreeOrder(result, roots: (placedOnes + roots.filter { byId[$0.id] == nil }).map(\.id))
    }

    // MARK: Trees (§1.11)

    /// Each folder's subfolders, by its ID (nil: the roots), in their order
    /// in `folders`. A folder whose parent isn't listed is a root here.
    public static func children(_ folders: [Folder]) -> [String?: [Folder]] {
        let known = Set(folders.map(\.id))
        var children: [String?: [Folder]] = [:]
        for folder in folders {
            let parent = folder.parentId.flatMap { known.contains($0) ? $0 : nil }
            children[parent, default: []].append(folder)
        }
        return children
    }

    /// `folders` in tree order: each root (in `roots`' order, else theirs)
    /// followed by its subfolders depth first, siblings in their order.
    public static func inTreeOrder(_ folders: [Folder], roots: [String]? = nil) -> [Folder] {
        let children = children(folders)
        var tops = children[nil] ?? []
        if let roots {
            let at = Dictionary(roots.enumerated().map { ($0.element, $0.offset) }, uniquingKeysWith: { first, _ in first })
            tops = tops.enumerated().sorted { (at[$0.element.id] ?? Int.max, $0.offset) < (at[$1.element.id] ?? Int.max, $1.offset) }.map(\.element)
        }
        var result: [Folder] = []
        var seen = Set<String>()
        func walk(_ folder: Folder) {
            guard seen.insert(folder.id).inserted else { return }
            result.append(folder)
            for child in children[folder.id] ?? [] { walk(child) }
        }
        tops.forEach(walk)
        return result
    }

    /// Whether `listed` is older than `held` for a tree both have: a
    /// folder in the same tree in each whose `treeVersion` is lower in
    /// `listed` (§1.11). A folder that changed trees isn't compared.
    public static func stale(_ listed: [Folder], under held: [Folder]?) -> Bool {
        guard let held else { return false }
        let byId = Dictionary(held.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        return listed.contains { folder in
            guard let next = folder.treeVersionNumber, let kept = byId[folder.id], let before = kept.treeVersionNumber, before > next else { return false }
            return root(folder.id, in: listed) == root(folder.id, in: held)
        }
    }

    /// The folder and every one under it.
    public static func subtree(_ id: String, in folders: [Folder]) -> [String] {
        let children = children(folders)
        var ids: [String] = []
        func walk(_ id: String) {
            guard !ids.contains(id) else { return }
            ids.append(id)
            for child in children[id] ?? [] { walk(child.id) }
        }
        walk(id)
        return ids
    }

    /// Its depth: a root is at 1.
    public static func depth(_ id: String, in folders: [Folder]) -> Int {
        let byId = Dictionary(folders.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        var depth = 1
        var at = byId[id]?.parentId
        while let parent = at, let folder = byId[parent], depth <= folders.count {
            depth += 1
            at = folder.parentId
        }
        return depth
    }

    /// Its tree's root.
    public static func root(_ id: String, in folders: [Folder]) -> String {
        let byId = Dictionary(folders.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        var at = id
        var steps = 0
        while let parent = byId[at]?.parentId, byId[parent] != nil, steps <= folders.count {
            at = parent
            steps += 1
        }
        return at
    }

    /// How many levels its subtree spans, itself included.
    public static func height(_ id: String, in folders: [Folder]) -> Int {
        let children = children(folders)
        func height(_ id: String, _ guardDepth: Int) -> Int {
            guard guardDepth <= folders.count else { return 1 }
            return 1 + ((children[id] ?? []).map { height($0.id, guardDepth + 1) }.max() ?? 0)
        }
        return height(id, 0)
    }

    /// Nothing in it: no items, no subfolders.
    public static func isEmpty(_ id: String, in folders: [Folder]) -> Bool {
        guard let folder = folders.first(where: { $0.id == id }) else { return true }
        return folder.items.isEmpty && !folders.contains { $0.parentId == id }
    }

    /// Whether a subfolder may be made in `parentId`: the reader may edit
    /// it, it is above the deepest level, and its tree has room.
    public static func roomForSubfolder(in parentId: String, of folders: [Folder]) -> Bool {
        guard let parent = folders.first(where: { $0.id == parentId }), parent.canEdit else { return false }
        let root = root(parentId, in: folders)
        return depth(parentId, in: folders) < Folder.maxDepth && subtree(root, in: folders).count < Folder.maxPerTree
    }

    /// Where `id` may move (§1.11), each a folder to go into, and whether
    /// it may go to the top level: never into itself or under itself, nor
    /// past depth 8 or 200 in a tree; out of its tree, or to the top level,
    /// only for its tree's manager. A root goes under another folder only
    /// for its manager too, and its place at the top is the person's own.
    public static func destinations(for id: String, in folders: [Folder]) -> (folders: [Folder], top: Bool) {
        guard let moving = folders.first(where: { $0.id == id }) else { return ([], false) }
        let own = Set(subtree(id, in: folders))
        let root = root(id, in: folders)
        let height = height(id, in: folders)
        let manager = moving.canManage
        let into = inTreeOrder(folders).filter { folder in
            guard !own.contains(folder.id), folder.id != moving.parentId, folder.canEdit else { return false }
            let sameTree = Folders.root(folder.id, in: folders) == root
            guard sameTree || manager else { return false }
            guard depth(folder.id, in: folders) + height <= Folder.maxDepth else { return false }
            return sameTree || subtree(Folders.root(folder.id, in: folders), in: folders).count + own.count <= Folder.maxPerTree
        }
        return (into, moving.parentId != nil && manager)
    }

    /// Names: trimmed, 1–64 characters, no control characters.
    public static func name(_ text: String) -> String? { PinChange.groupName(text) }
}

/// One change to the person's folders, as the routes take it and as this
/// phone lays it over what it last heard until the server has answered.
/// Each names its place absolutely ("in folder F after item I"), so a
/// retry changes nothing more.
public enum FolderChange: Equatable, Sendable {
    /// A folder made here (its ID too, so a retry finds the first try's),
    /// placed after `afterFolderId`, holding `items`.
    /// In `parentId`, a subfolder (§1.11): after its sibling
    /// `afterFolderId`, with the tree's audience (`audience` unsent).
    case create(id: String, name: String, icon: PinIcon?, audience: Folder.Audience, parentId: String? = nil, afterFolderId: String?, items: [FolderItemRef])
    /// The manager's: `icon` nil keeps it, `.some(nil)` clears it.
    case edit(folderId: String, name: String?, icon: PinIcon??, audience: Folder.Audience?)
    /// The person's own fold and place in their sidebar.
    case place(folderId: String, collapsed: Bool?, after: String??)
    /// Puts `item` in the folder after `afterItem` (nil: first), or moves
    /// it there; with `fromFolderId`, takes it out of that folder too.
    case put(folderId: String, item: FolderItemRef, afterItem: FolderItemRef?, fromFolderId: String?)
    case remove(folderId: String, item: FolderItemRef)
    case delete(folderId: String)
    /// The folder, with everything under it, into `parentId` after its
    /// sibling `afterFolderId`, or to the top level (§1.11).
    case move(folderId: String, parentId: String?, afterFolderId: String?)

    public var folderId: String {
        switch self {
        case .create(let id, _, _, _, _, _, _): id
        case .edit(let id, _, _, _), .place(let id, _, _), .put(let id, _, _, _), .remove(let id, _), .delete(let id), .move(let id, _, _): id
        }
    }

    /// A change to a tree's structure: its answer carries the listing.
    public var structural: Bool {
        switch self {
        case .create(_, _, _, _, let parentId, _, _): parentId != nil
        case .move, .delete: true
        default: false
        }
    }

    // MARK: Kept as an intent

    /// What the intent keeps: the change, whole.
    var value: JSONValue {
        func id(_ value: String?) -> JSONValue { value.map(JSONValue.string) ?? .null }
        switch self {
        case .create(_, let name, let icon, let audience, let parentId, let afterFolderId, let items):
            var value: [String: JSONValue] = ["op": .string("create"), "name": .string(name), "afterFolderId": id(afterFolderId), "items": .array(items.map(\.json))]
            // A subfolder takes its tree's audience: naming one is refused.
            if let parentId { value["parentId"] = .string(parentId) } else { value["audience"] = audience.json }
            if let icon = icon?.json { value["icon"] = icon }
            return .object(value)
        case .move(_, let parentId, let afterFolderId):
            return .object(["op": .string("move"), "parentId": id(parentId), "afterFolderId": id(afterFolderId)])
        case .edit(_, let name, let icon, let audience):
            var value: [String: JSONValue] = ["op": .string("edit")]
            if let name { value["name"] = .string(name) }
            if let icon { value["icon"] = icon.flatMap(\.json) ?? .null }
            if let audience { value["audience"] = audience.json }
            return .object(value)
        case .place(_, let collapsed, let after):
            var value: [String: JSONValue] = ["op": .string("place")]
            if let collapsed { value["collapsed"] = .bool(collapsed) }
            if let after { value["afterFolderId"] = id(after) }
            return .object(value)
        case .put(_, let item, let afterItem, let fromFolderId):
            var value: [String: JSONValue] = ["op": .string("put"), "item": item.json, "afterItem": afterItem?.json ?? .null]
            if let fromFolderId { value["fromFolderId"] = .string(fromFolderId) }
            return .object(value)
        case .remove(_, let item):
            return .object(["op": .string("remove"), "item": item.json])
        case .delete:
            return .object(["op": .string("delete")])
        }
    }

    /// The change an intent keeps; nil for one that isn't a folder change.
    init?(_ intent: Intent) {
        guard intent.kind == .folder else { return nil }
        let value = intent.value
        let folderId = intent.target
        func icon(_ value: JSONValue?) -> PinIcon? { PinIcon(json: value) }
        switch value["op"]?.stringValue {
        case "create":
            guard let name = value["name"]?.stringValue else { return nil }
            self = .create(id: folderId, name: name, icon: icon(value["icon"]), audience: Folder.Audience(value["audience"]) ?? .private,
                           parentId: value["parentId"]?.stringValue, afterFolderId: value["afterFolderId"]?.stringValue,
                           items: (value["items"]?.arrayValue ?? []).compactMap(FolderItemRef.init))
        case "move":
            self = .move(folderId: folderId, parentId: value["parentId"]?.stringValue, afterFolderId: value["afterFolderId"]?.stringValue)
        case "edit":
            var iconChange: PinIcon??
            if let set = value["icon"] { iconChange = .some(icon(set)) }
            self = .edit(folderId: folderId, name: value["name"]?.stringValue, icon: iconChange, audience: Folder.Audience(value["audience"]))
        case "place":
            var after: String??
            if let set = value["afterFolderId"] { after = .some(set.stringValue) }
            self = .place(folderId: folderId, collapsed: value["collapsed"]?.boolValue, after: after)
        case "put":
            guard let item = FolderItemRef(value["item"]) else { return nil }
            self = .put(folderId: folderId, item: item, afterItem: FolderItemRef(value["afterItem"]), fromFolderId: value["fromFolderId"]?.stringValue)
        case "remove":
            guard let item = FolderItemRef(value["item"]) else { return nil }
            self = .remove(folderId: folderId, item: item)
        case "delete":
            self = .delete(folderId: folderId)
        default:
            return nil
        }
    }

    /// The route and body that make it, with the intent's ID as its
    /// `mutationId`.
    func request(mutationId: String) -> (method: String, path: String, body: JSONValue?) {
        let escape = AgentClient.escape
        let folder = "/v0/folders/\(escape(folderId))"
        guard case .object(var body) = value else { return ("GET", folder, nil) }
        body["op"] = nil
        body["mutationId"] = .string(mutationId)
        switch self {
        case .create:
            body["id"] = .string(folderId)
            if body["afterFolderId"] == .null { body["afterFolderId"] = nil }
            return ("POST", "/v0/folders", .object(body))
        case .edit: return ("PATCH", folder, .object(body))
        case .place: return ("PATCH", folder + "/place", .object(body))
        case .put: return ("POST", folder + "/items", .object(body))
        case .remove(_, let item): return ("DELETE", folder + "/items/\(escape(item.kind))/\(escape(item.id))", nil)
        case .delete: return ("DELETE", folder, nil)
        case .move: return ("POST", folder + "/move", .object(body))
        }
    }
}

extension Array where Element == Folder {
    /// The folders after `change`, as the server would make them. A change
    /// whose folder or item isn't here changes nothing.
    public func applying(_ change: FolderChange, now: Double, me: String?) -> [Folder] {
        var next = self
        func index(_ id: String) -> Int? { next.firstIndex { $0.id == id } }
        func insert(_ item: FolderItemRef, in folder: Int, after: FolderItemRef?) {
            let held = next[folder].items.first { $0.ref == item }
            next[folder].items.removeAll { $0.ref == item }
            let at = after.flatMap { after in next[folder].items.firstIndex { $0.ref == after }.map { $0 + 1 } } ?? 0
            next[folder].items.insert(held ?? Folder.Item(kind: item.kind, id: item.id, addedBy: me, addedAt: now), at: at)
        }
        switch change {
        case .create(let id, let name, let icon, let audience, let parentId, let afterFolderId, let items):
            guard index(id) == nil else { return self }
            var made = Folder(id: id, name: name, icon: icon, parentId: parentId, ownerUserId: me, audience: audience, canManage: true, createdAt: now, updatedAt: now,
                              items: items.map { Folder.Item(kind: $0.kind, id: $0.id, addedBy: me, addedAt: now) })
            if let parentId {
                // A subfolder is its tree's: its audience, owner and rights.
                guard let parent = index(parentId) else { return self }
                made.audience = next[parent].audience
                made.ownerUserId = next[parent].ownerUserId
                made.canManage = next[parent].canManage
                made.treeVersion = next[parent].treeVersion
            }
            next.insert(made, at: Self.slot(in: next, parentId: parentId, after: afterFolderId))
        case .edit(let id, let name, let icon, let audience):
            guard let at = index(id) else { return self }
            if let name { next[at].name = name }
            if let icon { next[at].icon = icon }
            if let audience { next[at].audience = audience }
        case .place(let id, let collapsed, let after):
            guard let from = index(id) else { return self }
            if let collapsed { next[from].collapsed = collapsed }
            if let after, after != id {
                let folder = next.remove(at: from)
                let at = after.flatMap { after in next.firstIndex { $0.id == after }.map { $0 + 1 } } ?? 0
                next.insert(folder, at: at)
            }
        case .put(let id, let item, let afterItem, let fromFolderId):
            guard let at = index(id) else { return self }
            if let fromFolderId, fromFolderId != id, let from = index(fromFolderId) { next[from].items.removeAll { $0.ref == item } }
            insert(item, in: at, after: afterItem)
        case .remove(let id, let item):
            guard let at = index(id) else { return self }
            next[at].items.removeAll { $0.ref == item }
        case .delete(let id):
            let gone = Set(Folders.subtree(id, in: next))
            next.removeAll { gone.contains($0.id) }
        case .move(let id, let parentId, let afterFolderId):
            guard let from = index(id), parentId.map({ index($0) != nil }) ?? true,
                  !(parentId.map { Folders.subtree(id, in: next).contains($0) } ?? false) else { return self }
            if let parentId, let parent = index(parentId) {
                // Into another tree, it takes that tree's audience, with
                // everything under it.
                let (audience, owner) = (next[parent].audience, next[parent].ownerUserId)
                for under in Folders.subtree(id, in: next) {
                    guard let at = index(under) else { continue }
                    next[at].audience = audience
                    next[at].ownerUserId = owner
                }
            }
            var folder = next.remove(at: from)
            folder.parentId = parentId
            next.insert(folder, at: Self.slot(in: next, parentId: parentId, after: afterFolderId))
            next = Folders.inTreeOrder(next)
        }
        return next
    }

    /// Where a folder goes in the list to stand after its sibling `after`
    /// in `parentId`, or first there.
    static func slot(in folders: [Folder], parentId: String?, after: String?) -> Int {
        if let after, let at = folders.firstIndex(where: { $0.id == after }) {
            // After the sibling's whole subtree, so tree order holds.
            let under = Set(Folders.subtree(after, in: folders))
            var end = at + 1
            while end < folders.count, under.contains(folders[end].id) { end += 1 }
            return end
        }
        guard let parentId else { return 0 }
        return folders.firstIndex { $0.id == parentId }.map { $0 + 1 } ?? folders.count
    }
}

/// How far the person read one agent conversation, and the mentions of
/// them in it still unread (§3.3): the bootstrap's `conversationReads`,
/// and `conversation.read.updated`.
public struct ConversationRead: Codable, Equatable, Sendable {
    public var agentId: String
    public var taskId: String?
    public var readMessageId: String?
    public var readAt: Double?
    public var seenAt: Double?
    /// Unread mentions, counted up to 99.
    public var mentions: Int
    /// The oldest unread mention's message, to scroll to.
    public var firstMentionId: String?

    public init(agentId: String, taskId: String? = nil, readMessageId: String? = nil, readAt: Double? = nil, seenAt: Double? = nil, mentions: Int = 0, firstMentionId: String? = nil) {
        self.agentId = agentId
        self.taskId = taskId
        self.readMessageId = readMessageId
        self.readAt = readAt
        self.seenAt = seenAt
        self.mentions = mentions
        self.firstMentionId = firstMentionId
    }

    enum CodingKeys: String, CodingKey { case agentId, taskId, readMessageId, readAt, seenAt, mentions, firstMentionId }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        agentId = try container.decode(String.self, forKey: .agentId)
        taskId = (try? container.decodeIfPresent(String.self, forKey: .taskId)) ?? nil
        readMessageId = (try? container.decodeIfPresent(String.self, forKey: .readMessageId)) ?? nil
        readAt = (try? container.decodeIfPresent(Double.self, forKey: .readAt)) ?? nil
        seenAt = (try? container.decodeIfPresent(Double.self, forKey: .seenAt)) ?? nil
        mentions = (try? container.decodeIfPresent(Int.self, forKey: .mentions)) ?? 0
        firstMentionId = (try? container.decodeIfPresent(String.self, forKey: .firstMentionId)) ?? nil
    }
}

/// What a server says it supports (`health.capabilities`), as the
/// bootstrap carries it: a feature shows only where its flag is true.
public struct ServerHealth: Codable, Equatable, Sendable {
    public var capabilities: [String: Bool]

    public init(capabilities: [String: Bool] = [:]) { self.capabilities = capabilities }

    enum CodingKeys: String, CodingKey { case capabilities }

    /// A flag it can't read is off.
    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let raw = (try? container.decodeIfPresent([String: JSONValue].self, forKey: .capabilities)) ?? nil
        capabilities = (raw ?? [:]).compactMapValues(\.boolValue)
    }

    public func supports(_ flag: String) -> Bool { capabilities[flag] == true }
}

/// What folders hold that home lists nowhere else, read for them: the
/// automata the person sees, the Spaces in a folder, and the public
/// channels in one the person hasn't joined (§1.1).
public struct FolderExtras: Equatable, Sendable {
    /// An automaton as its row draws it (API.md "Automata").
    public struct Automaton: Decodable, Equatable, Sendable {
        public var id: String
        public var name: String
        public var agentId: String
        public var avatar: AgentWire.Avatar?
        /// A person waits for its answer.
        public var replyPending: Bool
        /// When it last answered (`automaton_reply`), for §3.4's unread.
        public var lastReplyAt: Double?
        public var archived: Bool

        public init(id: String, name: String, agentId: String, avatar: AgentWire.Avatar? = nil, replyPending: Bool = false, lastReplyAt: Double? = nil, archived: Bool = false) {
            self.id = id
            self.name = name
            self.agentId = agentId
            self.avatar = avatar
            self.replyPending = replyPending
            self.lastReplyAt = lastReplyAt
            self.archived = archived
        }

        enum CodingKeys: String, CodingKey { case id, name, agentId, avatar, replyPending, lastReplyAt, archivedAt }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            id = try container.decode(String.self, forKey: .id)
            name = try container.decode(String.self, forKey: .name)
            agentId = try container.decode(String.self, forKey: .agentId)
            avatar = (try? container.decodeIfPresent(AgentWire.Avatar.self, forKey: .avatar)) ?? nil
            replyPending = ((try? container.decodeIfPresent(JSONValue.self, forKey: .replyPending)) ?? nil).map { $0 != .null } ?? false
            lastReplyAt = (try? container.decodeIfPresent(Double.self, forKey: .lastReplyAt)) ?? nil
            archived = ((try? container.decodeIfPresent(Double.self, forKey: .archivedAt)) ?? nil) != nil
        }

        /// Unread for the person: it answered after what they last read (§3.4).
        public func unread(_ read: ConversationRead?) -> Bool {
            guard let lastReplyAt else { return false }
            return lastReplyAt > (read?.readAt ?? 0)
        }
    }

    /// Every automaton the person sees, by ID; nil until read.
    public var automata: [String: Automaton]?
    /// The Spaces' titles, by ID.
    public var spaces: [String: String] = [:]
    /// Public channels the person isn't in, by ID.
    public var channels: [String: MessagingWire.Channel] = [:]

    public init(automata: [String: Automaton]? = nil, spaces: [String: String] = [:], channels: [String: MessagingWire.Channel] = [:]) {
        self.automata = automata
        self.spaces = spaces
        self.channels = channels
    }

    /// What `folders` hold that this doesn't know yet: whether automata are
    /// to be read, and which Spaces and channels (`joined` aside).
    public func missing(in folders: [Folder], joined: Set<String>) -> (automata: Bool, spaces: [String], channels: [String]) {
        var automata = false, spaces: [String] = [], channels: [String] = []
        var seen = Set<FolderItemRef>()
        for item in folders.flatMap(\.items) where seen.insert(item.ref).inserted {
            switch item.kind {
            case "automaton": if self.automata?[item.id] == nil { automata = true }
            case "space": if self.spaces[item.id] == nil { spaces.append(item.id) }
            case "channel": if !joined.contains(item.id), self.channels[item.id] == nil { channels.append(item.id) }
            default: break
            }
        }
        return (automata, spaces, channels)
    }
}

/// A folder's emoji as the server takes one (§1.11): one grapheme of at
/// most 32 bytes, every character an emoji or an emoji component, shown
/// as an emoji (an emoji-presentation character or U+FE0F, a flag, or a
/// keycap), and beginning with an emoji itself, a regional indicator or a
/// keycap's base.
public enum FolderEmoji {
    /// The emoji the icon picker offers first, as Notion's does; any other
    /// one the person types is theirs too.
    public static let choices = [
        "📁", "📂", "🗂️", "📌", "⭐", "🔥", "🚀", "💡", "🎯", "✅", "📝", "📚",
        "💼", "🏠", "🧪", "🛠️", "⚙️", "🎨", "🎵", "📷", "🌍", "🌱", "🍀", "☕",
        "🍕", "🎉", "💬", "🤖", "👥", "❤️", "💰", "📈", "📊", "🗓️", "🔒", "🔑",
        "🧠", "⚡", "🌈", "🐛", "🧩", "🏆", "✈️", "🎮", "📦", "🔔", "🧭", "🌙",
    ]

    public static func valid(_ text: String) -> Bool {
        guard text.count == 1, text.utf8.count <= 32, let first = text.unicodeScalars.first else { return false }
        let scalars = Array(text.unicodeScalars)
        func regional(_ scalar: Unicode.Scalar) -> Bool { (0x1F1E6...0x1F1FF).contains(scalar.value) }
        func keycapBase(_ scalar: Unicode.Scalar) -> Bool { scalar == "#" || scalar == "*" || ("0"..."9").contains(scalar) }
        let keycap = scalars.count == 3 && keycapBase(scalars[0]) && scalars[1].value == 0xFE0F && scalars[2].value == 0x20E3
        if keycap { return true }
        let flag = scalars.count == 2 && scalars.allSatisfy(regional)
        if flag { return true }
        guard scalars.allSatisfy({ $0.properties.isEmoji || $0.value == 0x200D || $0.value == 0xFE0F || $0.value == 0x20E3
                || (0xE0020...0xE007F).contains($0.value) || $0.properties.isEmojiModifier || regional($0) }) else { return false }
        // The first is an emoji itself: not a digit, #, * or a lone component.
        guard first.properties.isEmoji, !keycapBase(first), !first.properties.isEmojiModifier, first.value != 0xFE0F else { return false }
        return scalars.contains { $0.properties.isEmojiPresentation || $0.value == 0xFE0F }
    }
}
