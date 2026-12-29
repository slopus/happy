import Foundation
import HappyWire

/// The new sidebar's layout as the server keeps it (happy-cluster
/// `docs/sidebar-layout.md`, where `GET /v0/health` says
/// `capabilities.sidebarLayout`): each member's spaces, their widgets of
/// pinned items, and their recents, every order the server's. The phone
/// never makes an order key: it says where something goes, first or after
/// another one, and draws the server's answer. Until the answer comes,
/// `applying` lays the change over what the server last said, so it shows
/// at once. Desktop's `happyAgentSidebarLayout`, field for field.
///
/// It is independent of the old sidebar's own order (`SidebarReorder`).
public struct SidebarArrangement: Equatable, Sendable, Codable {
    /// A widget is one block of pinned items: `list` draws them as rows,
    /// `icons` as a grid of tiles, the way Arc pins its favourites, and
    /// `avatars` as the same grid drawn large: `Limits.avatars` at most.
    public enum WidgetKind: String, Equatable, Sendable, Codable {
        case list, icons, avatars
    }

    public struct Widget: Equatable, Sendable, Codable {
        public var id: String
        public var kind: WidgetKind
        /// Item keys (`bot:<id>`, `task:<id>`, `nav:activity` …), in order.
        public var items: [String]

        public init(id: String, kind: WidgetKind, items: [String] = []) {
            self.id = id
            self.kind = kind
            self.items = items
        }

        /// Whether `item` may stand here: anything in a list; in icons and
        /// avatars anything but a split or a folder; in avatars only while
        /// there is room or it is there already. The server refuses the rest.
        public func admits(_ item: String) -> Bool {
            if kind == .list { return true }
            if SidebarArrangement.isSplit(item) || SidebarArrangement.isFolder(item) { return false }
            return kind == .icons || items.contains(item) || items.count < Limits.avatars
        }
    }

    /// Two items split into one entry (desktop's split tabs, drawn side by
    /// side there): `split:<id>` stands in a list widget or the recents in
    /// their place, never among icons or avatars. The phone draws the two on one row and opens one of them.
    public struct Split: Equatable, Sendable, Codable {
        public var id: String
        /// Leading, then trailing: always two.
        public var items: [String]
        /// The leading one's share of desktop's width, which the phone has no use for.
        public var ratio: Double

        public init(id: String, items: [String], ratio: Double = 0.5) {
            self.id = id
            self.items = items
            self.ratio = ratio
        }

        /// The item the split stands as.
        public var item: String { "\(SidebarArrangement.splitPrefix)\(id)" }

        static func read(_ value: JSONValue) -> Split? {
            guard let id = value["id"]?.stringValue, let items = value["items"]?.arrayValue?.compactMap(\.stringValue), items.count == 2 else { return nil }
            return Split(id: id, items: items, ratio: value["ratio"]?.numberValue ?? 0.5)
        }
    }

    private static let splitPrefix = "split:"

    /// Whether `item` is a split of two.
    public static func isSplit(_ item: String) -> Bool { item.hasPrefix(splitPrefix) }

    /// Items grouped under one name (`capabilities.sidebarFolders`): a
    /// server-wide folder, not one member's, that anyone holding its
    /// unguessable ID may read, join, rename, reorder and fill, every
    /// change seen by all who have it. `folder:<id>` stands in a list
    /// widget or the recents of a space like any item, never among icons
    /// or avatars; while it stands there, each item in it stands nowhere
    /// else in that space. Its order is the server's, shared by everyone.
    public struct Folder: Equatable, Sendable, Codable {
        public var id: String
        public var name: String
        /// In the folder's order; only those the reader sees.
        public var items: [String]
        public var createdBy: String
        public var revision: Int
        /// Another member has it standing in one of their spaces too.
        public var shared: Bool
        /// Its own picture, icon, art or emoji, the shared entity avatar
        /// (`capabilities.sidebarFolderAvatars`); nil for none.
        public var avatar: AgentWire.Avatar?
        /// How `avatar` is drawn until the server has it, where the server
        /// can't be asked for it yet: a photo from this phone, an icon in a
        /// new colour. Never the server's.
        var pendingMark: Row.Mark?

        public init(id: String, name: String, items: [String] = [], createdBy: String = "", revision: Int = 0, shared: Bool = false,
                    avatar: AgentWire.Avatar? = nil) {
            self.id = id
            self.name = name
            self.items = items
            self.createdBy = createdBy
            self.revision = revision
            self.shared = shared
            self.avatar = avatar
        }

        /// The item the folder stands as.
        public var item: String { SidebarArrangement.folderItem(id) }

        /// Its own picture as its row draws it, nil for none. One of the
        /// server's icons, art or an emoji is read where the picker reads
        /// it, the same picture whether or not the server has the change
        /// (or the folder) yet, so nothing is drawn anew when it answers.
        /// The rest is the folder's own route, whose path says which one it
        /// is, so another one in its place is a new mark, read anew.
        public var mark: Row.Mark? {
            if let pendingMark { return pendingMark }
            guard let avatar else { return nil }
            if let pick = avatar.pick, let face = avatar.face { return .icon(path: pick.path, face: face) }
            let which = [avatar.name, avatar.color, avatar.thumbhash].compactMap { $0 }.joined(separator: " ")
            return AgentWire.Avatar.icon(avatar, path: EntityIconTarget.sidebarFolder(id).path + (which.isEmpty ? "" : "?v=" + AgentClient.escape(which)))
        }

        static func read(_ value: JSONValue) -> Folder? {
            guard let id = value["id"]?.stringValue, let name = value["name"]?.stringValue else { return nil }
            let items = (value["items"]?.arrayValue ?? []).compactMap(\.stringValue).filter { SidebarArrangement.isItem($0) && !SidebarArrangement.isSplit($0) && !SidebarArrangement.isFolder($0) }
            // One this build can't read is none, never a lost folder.
            let avatar = value["avatar"].flatMap { try? JSONDecoder().decode(AgentWire.Avatar.self, from: JSONEncoder().encode($0)) }
            return Folder(id: id, name: name, items: items, createdBy: value["createdBy"]?.stringValue ?? "",
                          revision: Int(value["revision"]?.numberValue ?? 0), shared: value["shared"]?.boolValue ?? false, avatar: avatar)
        }
    }

    /// A link the person has in their layout (`links`): `link:<id>` stands
    /// like any item, but in no split.
    public struct Link: Equatable, Sendable, Codable {
        public var id: String
        public var title: String
        /// As sent, so a type a newer server adds is kept too.
        public var link: JSONValue

        static func read(_ value: JSONValue) -> Link? {
            guard let id = value["id"]?.stringValue, let title = value["title"]?.stringValue else { return nil }
            return Link(id: id, title: title, link: value["link"] ?? .null)
        }
    }

    /// What a folder is given to wear (`PUT`/`DELETE …/folders/:id/avatar`).
    public enum FolderFace: Equatable, Sendable, Codable {
        /// One of the server's icons, art or an emoji; an icon's dark tone
        /// as the server's catalog has it, drawn until it answers.
        case pick(EntityPick, darkColor: String?)
        /// The custom icon it wears, in another colour.
        case retint(color: String, darkColor: String?)
        /// A photo, and the path it is kept under on this phone (`PictureKeep`).
        case photo(jpeg: Data, path: String)
        case none
    }

    private static let folderPrefix = "folder:"

    /// Whether `item` is a folder.
    public static func isFolder(_ item: String) -> Bool { item.hasPrefix(folderPrefix) }
    /// The item a folder stands as.
    public static func folderItem(_ id: String) -> String { folderPrefix + id }
    /// The folder `item` names, if it names one.
    public static func folderId(_ item: String) -> String? { isFolder(item) ? String(item.dropFirst(folderPrefix.count)) : nil }
    /// What a folder is called until someone names it, as the server calls it.
    public static let folderName = "Folder"
    /// The items a folder holds at most.
    public static let folderLimit = 96

    /// One sidebar of several, which the person swipes between: its own
    /// widgets of pinned items above its own recents. Spaces are independent.
    public struct Space: Equatable, Sendable, Codable {
        public var id: String
        public var name: String
        public var widgets: [Widget]
        public var recents: [String]
        /// Items the person took out of this space. They stand nowhere in it,
        /// and one the server lists on its own (a bot, task or channel) is
        /// not drawn either, until it is opened, moved or raised again.
        public var hidden: [String]
        /// The splits standing in this space.
        public var splits: [Split]

        public init(id: String, name: String, widgets: [Widget] = [], recents: [String] = [], hidden: [String] = [], splits: [Split] = []) {
            self.id = id
            self.name = name
            self.widgets = widgets
            self.recents = recents
            self.hidden = hidden
            self.splits = splits
        }

        /// A copy kept before there were splits has none.
        public init(from decoder: any Decoder) throws {
            let values = try decoder.container(keyedBy: CodingKeys.self)
            id = try values.decode(String.self, forKey: .id)
            name = try values.decode(String.self, forKey: .name)
            widgets = try values.decode([Widget].self, forKey: .widgets)
            recents = try values.decode([String].self, forKey: .recents)
            hidden = try values.decode([String].self, forKey: .hidden)
            splits = try values.decodeIfPresent([Split].self, forKey: .splits) ?? []
        }

        /// The split `item` is half of, if any.
        public func split(holding item: String) -> Split? {
            splits.first { $0.items.contains(item) }
        }

        /// The widget that pins `item`, if one does.
        public func widget(pinning item: String) -> Widget? {
            widgets.first { $0.items.contains(item) }
        }

        /// Whether `item` stands somewhere here: pinned, in the recents, or
        /// as half of a split.
        public func places(_ item: String) -> Bool {
            recents.contains(item) || widget(pinning: item) != nil || split(holding: item) != nil
        }
    }

    /// Someone shared an item with the person (`capabilities.shares`): an
    /// entry's `shared`, by item, whichever space it stands in.
    public struct Shared: Equatable, Sendable, Codable {
        public var byUserId: String
        /// When it was shared, in epoch milliseconds.
        public var at: Double
        public var message: String?
        /// Not yet opened by the person.
        public var new: Bool
        public var title: String?

        public init(byUserId: String, at: Double, message: String? = nil, new: Bool, title: String? = nil) {
            self.byUserId = byUserId
            self.at = at
            self.message = message
            self.new = new
            self.title = title
        }

        /// An entry's `shared`, as far as it can be read.
        static func read(_ value: JSONValue?) -> Shared? {
            guard let value, let byUserId = value["byUserId"]?.stringValue, let at = value["at"]?.numberValue else { return nil }
            return Shared(byUserId: byUserId, at: at, message: value["message"]?.stringValue, new: value["new"]?.boolValue ?? false, title: value["title"]?.stringValue)
        }
    }

    /// Every space, in the order they are swiped through, and the revision
    /// the server's copy was read at.
    public var spaces: [Space]
    public var revision: Int
    /// What was shared with the person, by item; nil from a server (or a
    /// copy kept from one) that says nothing of it.
    public var shared: [String: Shared]?
    /// Every folder standing in one of the person's spaces, by ID.
    public var folders: [Folder]
    /// Every link the person has in one of their spaces.
    public var links: [Link]

    public init(spaces: [Space], revision: Int, shared: [String: Shared]? = nil, folders: [Folder] = [], links: [Link] = []) {
        self.spaces = spaces
        self.revision = revision
        self.shared = shared
        self.folders = folders
        self.links = links
    }

    /// A copy kept before there were folders or links has none.
    public init(from decoder: any Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        spaces = try values.decode([Space].self, forKey: .spaces)
        revision = try values.decode(Int.self, forKey: .revision)
        shared = try values.decodeIfPresent([String: Shared].self, forKey: .shared)
        folders = try values.decodeIfPresent([Folder].self, forKey: .folders) ?? []
        links = try values.decodeIfPresent([Link].self, forKey: .links) ?? []
    }

    /// The folder called `id`, if it is known.
    public func folder(_ id: String) -> Folder? { folders.first { $0.id == id } }

    /// The folders standing in `space`: in a widget or its recents.
    public func folders(in space: Space) -> [Folder] {
        folders.filter { space.recents.contains($0.item) || space.widget(pinning: $0.item) != nil }
    }

    /// The folder standing in `space` that holds `item`, if one does:
    /// `item` stands there through it.
    public func folder(holding item: String, in space: Space) -> Folder? {
        folders(in: space).first { $0.items.contains(item) }
    }

    /// How many spaces, widgets and pins the server allows; past them a
    /// change is refused here at once.
    public enum Limits {
        public static let spaces = 24
        public static let widgets = 16
        public static let pinned = 96
        /// Items in an avatars widget.
        public static let avatars = 3
    }

    /// The app's own pages an item may name. Every new space starts with
    /// `startingPins`; Widgets, Handbook, Memory and Files are never among them.
    public static let navItems = ["activity", "artifacts", "automations", "pipelines", "widgets", "handbook", "memory", "files", "plugins", "inbox", "spaces", "projects"]
    /// What a new space's one widget holds.
    public static let startingPins = ["nav:activity", "nav:artifacts", "nav:automations"]

    /// The ID a space made here shows its one widget under until the server names both.
    static func startingWidgetId(_ spaceId: String) -> String { "\(spaceId):pinned" }

    /// What is drawn before the server has answered: the Home every member
    /// starts with.
    public static let loading = SidebarArrangement(spaces: [
        Space(id: "home", name: "Home", widgets: [Widget(id: "home-pinned", kind: .list, items: startingPins)]),
    ], revision: -1)

    /// Whether `value` is an item this app can name: `<kind>:<id>` with a
    /// kind it knows, a nav item one of the app's own pages.
    public static func isItem(_ value: String) -> Bool {
        guard let colon = value.firstIndex(of: ":"), colon != value.startIndex, value.index(after: colon) != value.endIndex else { return false }
        let kind = value[..<colon], rest = value[value.index(after: colon)...]
        switch kind {
        case "nav": return navItems.contains(String(rest))
        // `project`: a server project's tab (`ServerProject`), which the
        // server sends only where it has the `projects` flag. `artifact`,
        // `vault`, `surface` (a Happy Agent's) and `agent` (a subtask's or helper's conversation):
        // what the person visited that home lists nowhere else
        // (`SidebarPlacedItems`).
        case "bot", "task", "channel", "automaton", "space", "widget", "split", "project", "artifact", "vault", "surface", "agent", "folder", "link": return true
        default: return false
        }
    }

    /// The `Sidebar` a read or a change's answer carries, as far as it can
    /// be read: nil without its spaces, entries or revision.
    public static func read(_ value: JSONValue) -> SidebarArrangement? {
        guard let spacesValue = value["spaces"]?.arrayValue, let entriesValue = value["entries"]?.arrayValue,
              let revision = value["revision"]?.numberValue else { return nil }
        struct Keyed<T> { var value: T; var key: String }
        var spaces: [Keyed<(id: String, name: String, widgets: [Keyed<Widget>])>] = []
        var widgetSpace: [String: String] = [:]
        for space in spacesValue {
            guard let id = space["id"]?.stringValue, let name = space["name"]?.stringValue, let key = space["orderKey"]?.stringValue else { continue }
            var widgets: [Keyed<Widget>] = []
            for widget in space["widgets"]?.arrayValue ?? [] {
                guard let widgetId = widget["id"]?.stringValue, let kind = widget["kind"]?.stringValue.flatMap(WidgetKind.init(rawValue:)),
                      let widgetKey = widget["orderKey"]?.stringValue else { continue }
                widgets.append(Keyed(value: Widget(id: widgetId, kind: kind), key: widgetKey))
                widgetSpace[widgetId] = id
            }
            spaces.append(Keyed(value: (id, name, widgets.sorted { $0.key < $1.key }), key: key))
        }
        spaces.sort { $0.key < $1.key }
        var splits: [String: [Split]] = [:]
        for value in value["splits"]?.arrayValue ?? [] {
            guard let spaceId = value["spaceId"]?.stringValue, let split = Split.read(value) else { continue }
            splits[spaceId, default: []].append(split)
        }
        var folders: [Folder] = []
        for value in value["folders"]?.arrayValue ?? [] {
            guard let folder = Folder.read(value), !folders.contains(where: { $0.id == folder.id }) else { continue }
            folders.append(folder)
        }
        let links = (value["links"]?.arrayValue ?? []).compactMap(Link.read)
        // Each place's items with their keys, by space and widget ("" the recents).
        var placed: [String: [Keyed<String>]] = [:]
        var shared: [String: Shared] = [:]
        for entry in entriesValue {
            guard let item = entry["item"]?.stringValue, isItem(item), let spaceId = entry["spaceId"]?.stringValue,
                  let key = entry["orderKey"]?.stringValue else { continue }
            // A split whose two items this read does not name has nothing to draw.
            if isSplit(item), splits[spaceId]?.contains(where: { $0.item == item }) != true { continue }
            // Nor has a folder this read does not hold.
            if let id = folderId(item), !folders.contains(where: { $0.id == id }) { continue }
            if let mark = Shared.read(entry["shared"]) { shared[item] = mark }
            let widgetId: String?
            switch entry["widgetId"] {
            case .null?: widgetId = nil
            case .string(let id)?: widgetId = id
            default: continue
            }
            // An entry of a widget this read does not hold has nowhere to stand.
            if let widgetId, widgetSpace[widgetId] != spaceId { continue }
            placed["\(spaceId)\u{0}\(widgetId ?? "")", default: []].append(Keyed(value: item, key: key))
        }
        var hidden: [String: [String]] = [:]
        for entry in value["hidden"]?.arrayValue ?? [] {
            guard let item = entry["item"]?.stringValue, isItem(item), let spaceId = entry["spaceId"]?.stringValue else { continue }
            hidden[spaceId, default: []].append(item)
        }
        func items(_ spaceId: String, _ widgetId: String?) -> [String] {
            (placed["\(spaceId)\u{0}\(widgetId ?? "")"] ?? []).sorted { $0.key < $1.key }.map(\.value)
        }
        return SidebarArrangement(spaces: spaces.map { keyed in
            let space = keyed.value
            return Space(id: space.id, name: space.name, widgets: space.widgets.map { widget in
                var widget = widget.value
                widget.items = items(space.id, widget.id)
                return widget
            }, recents: items(space.id, nil), hidden: hidden[space.id] ?? [], splits: splits[space.id] ?? [])
        }, revision: Int(revision), shared: shared.isEmpty ? nil : shared, folders: folders, links: links)
    }

    // MARK: Changes

    /// One change the person asked for, as it is sent: where things go is
    /// always first (`nil` after), after another one, or the server's
    /// default place.
    public enum Op: Equatable, Sendable, Codable {
        /// `spaceId`: the ID the new space is shown under until the server names it.
        case spaceCreate(spaceId: String, name: String)
        case spaceRename(spaceId: String, name: String)
        case spaceMove(spaceId: String, afterSpaceId: String?)
        case spaceRemove(spaceId: String)
        /// `widgetId`: the ID the new widget is shown under until the server
        /// names it. It goes after the widget `afterWidgetId`, first for nil.
        case widgetCreate(spaceId: String, widgetId: String, kind: WidgetKind, afterWidgetId: String?)
        case widgetMove(spaceId: String, widgetId: String, afterWidgetId: String?)
        case widgetRemove(spaceId: String, widgetId: String)
        /// Into `widgetId`, or the recents for nil. `after`: `.first`, after
        /// an item, or `.stays` (where it stands there, else the default place).
        case itemMove(spaceId: String, item: String, widgetId: String?, after: Place)
        case itemRemove(spaceId: String, item: String)
        case itemOpen(spaceId: String, item: String)
        /// The split of two dissolves: the leading one in its place, the
        /// trailing one right after it.
        case splitRemove(spaceId: String, splitId: String)
        /// A folder holding `items`, in that order, each out of its own
        /// place in the space; it stands where the first one stood (on top
        /// of the recents for none, or one among icons or avatars).
        /// `folderId`: the ID it is shown under until the server names it.
        case folderCreate(spaceId: String, folderId: String, name: String?, items: [String])
        /// For everyone who has it.
        case folderRename(spaceId: String, folderId: String, name: String)
        /// Its picture, for everyone who has it.
        case folderFace(spaceId: String, folderId: String, face: FolderFace)
        /// Into the folder, or within it: `.stays` keeps one already in where
        /// it is and puts a new one last. It leaves its own place in the
        /// space, and any other folder.
        case folderItemMove(spaceId: String, folderId: String, item: String, after: Place)
        /// Out of the folder, for everyone; it stands right after the folder
        /// in the space.
        case folderItemRemove(spaceId: String, folderId: String, item: String)
        /// Ungrouped for everyone: wherever it stood, its items stand in its place.
        case folderDelete(spaceId: String, folderId: String)

        /// Where an item goes in its widget, the recents or a folder.
        public enum Place: Equatable, Sendable, Codable {
            /// Left out: where it stands there, else last in a widget or a
            /// folder and first in the recents.
            case stays
            case first
            case after(String)

            /// As a body's `afterItem`: null for first, left out for `stays`.
            func write(into fields: inout [String: JSONValue]) {
                switch self {
                case .stays: break
                case .first: fields["afterItem"] = .null
                case .after(let key): fields["afterItem"] = .string(key)
                }
            }
        }

        /// The space it changes.
        public var spaceId: String {
            switch self {
            case .spaceCreate(let id, _), .spaceRename(let id, _), .spaceMove(let id, _), .spaceRemove(let id),
                 .widgetCreate(let id, _, _, _), .widgetMove(let id, _, _), .widgetRemove(let id, _),
                 .itemMove(let id, _, _, _), .itemRemove(let id, _), .itemOpen(let id, _), .splitRemove(let id, _),
                 .folderCreate(let id, _, _, _), .folderRename(let id, _, _), .folderFace(let id, _, _),
                 .folderItemMove(let id, _, _, _), .folderItemRemove(let id, _, _),
                 .folderDelete(let id, _): id
            }
        }

        /// `item` with the folder it names read through `idOf`.
        private static func renamed(item: String, _ idOf: (String) -> String) -> String {
            SidebarArrangement.folderId(item).map { SidebarArrangement.folderItem(idOf($0)) } ?? item
        }

        /// The folder `item` names, which must be the server's before it is sent.
        private static func names(item: String) -> [String] {
            SidebarArrangement.folderId(item).map { [$0] } ?? []
        }

        /// The op with every ID it names read through `idOf`, so one queued
        /// before a creation was answered names what the server made.
        public func renamed(_ idOf: (String) -> String) -> Op {
            switch self {
            case .spaceCreate: self
            case .spaceRename(let space, let name): .spaceRename(spaceId: idOf(space), name: name)
            case .spaceMove(let space, let after): .spaceMove(spaceId: idOf(space), afterSpaceId: after.map(idOf))
            case .spaceRemove(let space): .spaceRemove(spaceId: idOf(space))
            case .widgetCreate(let space, let widget, let kind, let after): .widgetCreate(spaceId: idOf(space), widgetId: widget, kind: kind, afterWidgetId: after.map(idOf))
            case .widgetMove(let space, let widget, let after): .widgetMove(spaceId: idOf(space), widgetId: idOf(widget), afterWidgetId: after.map(idOf))
            case .widgetRemove(let space, let widget): .widgetRemove(spaceId: idOf(space), widgetId: idOf(widget))
            case .itemMove(let space, let item, let widget, let after):
                .itemMove(spaceId: idOf(space), item: Self.renamed(item: item, idOf), widgetId: widget.map(idOf), after: after)
            case .itemRemove(let space, let item): .itemRemove(spaceId: idOf(space), item: Self.renamed(item: item, idOf))
            case .itemOpen(let space, let item): .itemOpen(spaceId: idOf(space), item: Self.renamed(item: item, idOf))
            case .splitRemove(let space, let split): .splitRemove(spaceId: idOf(space), splitId: split)
            case .folderCreate(let space, let folder, let name, let items): .folderCreate(spaceId: idOf(space), folderId: folder, name: name, items: items)
            case .folderRename(let space, let folder, let name): .folderRename(spaceId: idOf(space), folderId: idOf(folder), name: name)
            case .folderFace(let space, let folder, let face): .folderFace(spaceId: idOf(space), folderId: idOf(folder), face: face)
            case .folderItemMove(let space, let folder, let item, let after): .folderItemMove(spaceId: idOf(space), folderId: idOf(folder), item: item, after: after)
            case .folderItemRemove(let space, let folder, let item): .folderItemRemove(spaceId: idOf(space), folderId: idOf(folder), item: item)
            case .folderDelete(let space, let folder): .folderDelete(spaceId: idOf(space), folderId: idOf(folder))
            }
        }

        /// The IDs of spaces and widgets it names, which must be the server's
        /// before it is sent (a creation's own new ID aside).
        public var names: [String] {
            switch self {
            case .spaceCreate: []
            case .spaceRename(let space, _), .spaceRemove(let space), .splitRemove(let space, _): [space]
            case .itemRemove(let space, let item), .itemOpen(let space, let item): [space] + Self.names(item: item)
            case .spaceMove(let space, let after), .widgetCreate(let space, _, _, let after): [space] + (after.map { [$0] } ?? [])
            case .folderCreate(let space, _, _, _): [space]
            case .widgetMove(let space, let widget, let after): [space, widget] + (after.map { [$0] } ?? [])
            case .widgetRemove(let space, let widget): [space, widget]
            case .itemMove(let space, let item, let widget, _): [space] + (widget.map { [$0] } ?? []) + Self.names(item: item)
            case .folderRename(let space, let folder, _), .folderFace(let space, let folder, _), .folderItemMove(let space, let folder, _, _), .folderItemRemove(let space, let folder, _),
                 .folderDelete(let space, let folder): [space, folder]
            }
        }

        /// The request it is sent as, under `mutationId` for every attempt.
        public func request(mutationId: String) -> Request {
            func space(_ id: String) -> String { "/v0/sidebar/spaces/\(AgentClient.escape(id))" }
            func folder(_ id: String) -> String { "/v0/sidebar/folders/\(AgentClient.escape(id))" }
            func widget(_ id: String) -> String { "/v0/sidebar/widgets/\(AgentClient.escape(id))" }
            let mutation: [String: JSONValue] = ["mutationId": .string(mutationId)]
            func body(_ fields: [String: JSONValue]) -> JSONValue { .object(fields.merging(mutation) { first, _ in first }) }
            func optional(_ id: String?) -> JSONValue { id.map(JSONValue.string) ?? .null }
            switch self {
            case .spaceCreate(_, let name):
                return Request(method: "POST", path: "/v0/sidebar/spaces", body: body(["name": .string(name)]))
            case .spaceRename(let id, let name):
                return Request(method: "PATCH", path: space(id), body: body(["name": .string(name)]))
            case .spaceMove(let id, let after):
                return Request(method: "PATCH", path: space(id), body: body(["afterSpaceId": optional(after)]))
            case .spaceRemove(let id):
                return Request(method: "DELETE", path: space(id), body: body([:]))
            case .widgetCreate(let id, _, let kind, let after):
                return Request(method: "POST", path: space(id) + "/widgets", body: body(["kind": .string(kind.rawValue), "afterWidgetId": optional(after)]))
            case .widgetMove(_, let id, let after):
                return Request(method: "PATCH", path: widget(id), body: body(["afterWidgetId": optional(after)]))
            case .widgetRemove(_, let id):
                return Request(method: "DELETE", path: widget(id), body: body([:]))
            case .itemMove(let spaceId, let item, let widgetId, let after):
                var fields: [String: JSONValue] = ["spaceId": .string(spaceId), "item": .string(item), "widgetId": optional(widgetId)]
                after.write(into: &fields)
                return Request(method: "POST", path: "/v0/sidebar/entries/move", body: body(fields))
            case .itemRemove(let spaceId, let item):
                return Request(method: "POST", path: "/v0/sidebar/entries/remove", body: body(["spaceId": .string(spaceId), "item": .string(item)]))
            case .itemOpen(let spaceId, let item):
                return Request(method: "POST", path: "/v0/sidebar/entries/open", body: body(["spaceId": .string(spaceId), "item": .string(item)]))
            case .splitRemove(_, let id):
                return Request(method: "DELETE", path: "/v0/sidebar/splits/\(AgentClient.escape(id))", body: body([:]))
            case .folderCreate(let spaceId, _, let name, let items):
                var fields: [String: JSONValue] = ["spaceId": .string(spaceId), "items": .array(items.map(JSONValue.string))]
                if let name { fields["name"] = .string(name) }
                return Request(method: "POST", path: "/v0/sidebar/folders", body: body(fields))
            case .folderRename(_, let id, let name):
                return Request(method: "PATCH", path: folder(id), body: body(["name": .string(name)]))
            case .folderFace(_, let id, let face):
                // Set whole, so an attempt made twice changes nothing: no mutation ID.
                let path = EntityIconTarget.sidebarFolder(id).path
                switch face {
                case .pick(let pick, _): return Request(method: "PUT", path: path, body: pick.body)
                case .retint(let color, _): return Request(method: "PUT", path: path, body: .object(["kind": .string("icon"), "color": .string(color.lowercased())]))
                case .photo(let jpeg, _): return Request(method: "PUT", path: path, body: .null, jpeg: jpeg)
                case .none: return Request(method: "DELETE", path: path, body: .null)
                }
            case .folderItemMove(let spaceId, let id, let item, let after):
                var fields: [String: JSONValue] = ["spaceId": .string(spaceId), "item": .string(item)]
                after.write(into: &fields)
                return Request(method: "POST", path: folder(id) + "/items/move", body: body(fields))
            case .folderItemRemove(let spaceId, let id, let item):
                return Request(method: "POST", path: folder(id) + "/items/remove", body: body(["spaceId": .string(spaceId), "item": .string(item)]))
            case .folderDelete(_, let id):
                return Request(method: "DELETE", path: folder(id), body: body([:]))
            }
        }
    }

    /// One change as it goes over the wire.
    public struct Request: Equatable, Sendable {
        public var method: String
        public var path: String
        /// Null for none.
        public var body: JSONValue
        /// A picture sent as the body, in place of `body`.
        public var jpeg: Data? = nil
    }

    /// The person visited `key` (`task:<id>`, `nav:plugins`, `artifact:<id>` …),
    /// however it was opened: the server puts it in every space it stands in
    /// nowhere, as an open does, and ignores a key it keeps no item for.
    public static func visit(_ key: String) -> Request {
        Request(method: "POST", path: "/v0/sidebar/entries/open", body: .object(["item": .string(key)]))
    }

    /// The layout with `op` laid over it, as the server will make it. A
    /// change that could not be made there leaves the layout as it was.
    public func applying(_ op: Op) -> SidebarArrangement {
        func changing(_ spaceId: String, _ change: (Space) -> Space?) -> SidebarArrangement {
            guard let index = spaces.firstIndex(where: { $0.id == spaceId }), let next = change(spaces[index]), next != spaces[index] else { return self }
            var copy = self
            copy.spaces[index] = next
            return copy
        }
        switch op {
        case .spaceCreate(let id, let name):
            guard spaces.count < Limits.spaces, !spaces.contains(where: { $0.id == id }) else { return self }
            var copy = self
            // Its implicit items arrive with the server's answer.
            copy.spaces.append(Space(id: id, name: name, widgets: [Widget(id: Self.startingWidgetId(id), kind: .list, items: Self.startingPins)]))
            return copy
        case .spaceRename(let id, let name):
            return changing(id) { space in
                var space = space
                space.name = name
                return space
            }
        case .spaceMove(let id, let after):
            guard let space = spaces.first(where: { $0.id == id }) else { return self }
            guard let moved = Self.placing(spaces, space, after: after, same: { $0.id == $1.id }, key: \.id) else { return self }
            var copy = self
            copy.spaces = moved
            return copy
        case .spaceRemove(let id):
            guard spaces.count > 1, spaces.contains(where: { $0.id == id }) else { return self }
            var copy = self
            copy.spaces.removeAll { $0.id == id }
            return copy
        case .widgetCreate(let spaceId, let widgetId, let kind, let after):
            return changing(spaceId) { space in
                guard space.widgets.count < Limits.widgets, !space.widgets.contains(where: { $0.id == widgetId }),
                      let widgets = Self.placing(space.widgets, Widget(id: widgetId, kind: kind), after: after, same: { $0.id == $1.id }, key: \.id) else { return nil }
                var space = space
                space.widgets = widgets
                return space
            }
        case .widgetMove(let spaceId, let widgetId, let after):
            return changing(spaceId) { space in
                guard let widget = space.widgets.first(where: { $0.id == widgetId }),
                      let widgets = Self.placing(space.widgets, widget, after: after, same: { $0.id == $1.id }, key: \.id) else { return nil }
                var space = space
                space.widgets = widgets
                return space
            }
        case .widgetRemove(let spaceId, let widgetId):
            return changing(spaceId) { space in
                guard let widget = space.widgets.first(where: { $0.id == widgetId }) else { return nil }
                var space = space
                space.widgets.removeAll { $0.id == widgetId }
                // Its items go to the top of the recents, in its order.
                space.recents = widget.items + space.recents.filter { !widget.items.contains($0) }
                return space
            }
        case .itemMove(let spaceId, let item, let widgetId, let after):
            if let id = Self.folderId(item), folder(id) == nil { return self }
            // One standing in a folder there comes out of it, for everyone.
            let folded = spaces.first { $0.id == spaceId }.flatMap { folder(holding: item, in: $0) }
            let moved = changing(spaceId) { held in
                guard !Self.isSplit(item) || held.splits.contains(where: { $0.item == item }) else { return nil }
                // Half of a split comes out of it.
                var space = Self.releasing(item, from: held)
                let target = widgetId.flatMap { id in space.widgets.firstIndex { $0.id == id } }
                if widgetId != nil, target == nil { return nil }
                let list = target.map { space.widgets[$0].items } ?? space.recents
                let there = list.contains(item)
                if after == .stays, there, !space.hidden.contains(item) { return nil }
                if let target, !there, space.widgets[target].items.count >= Limits.pinned { return nil }
                if let target, !space.widgets[target].admits(item) { return nil }
                let placed: [String]
                switch after {
                case .stays: placed = target != nil ? list + [item] : [item] + list
                case .first: placed = [item] + list.filter { $0 != item }
                case .after(let key):
                    guard let moved = Self.placing(list, item, after: key, same: ==, key: { $0 }) else { return nil }
                    placed = moved
                }
                space = Self.taking(item, outOf: space)
                space.hidden.removeAll { $0 == item }
                if let target { space.widgets[target].items = placed } else { space.recents = placed }
                return space
            }
            return folded == nil || moved == self ? moved : moved.unfolding(item)
        case .itemRemove(let spaceId, let item):
            // Taken out and kept out: an item the server lists on its own
            // would otherwise be drawn again at once. One in a folder
            // standing there comes out of the folder, for everyone.
            let folded = spaces.first { $0.id == spaceId }.flatMap { folder(holding: item, in: $0) }
            let removed = changing(spaceId) { space in
                if Self.isSplit(item) {
                    // A split goes with both its items.
                    guard let split = space.splits.first(where: { $0.item == item }) else { return nil }
                    var space = Self.taking(item, outOf: space)
                    space.splits.removeAll { $0.id == split.id }
                    space.hidden += split.items
                    return space
                }
                guard !space.hidden.contains(item) else { return nil }
                var space = Self.taking(item, outOf: Self.releasing(item, from: space))
                space.hidden.append(item)
                return space
            }
            return folded == nil ? removed : removed.unfolding(item)
        case .itemOpen(let spaceId, let item):
            // A folder opened from its link joins the space as any item does.
            let folded = spaces.first { $0.id == spaceId }.flatMap { folder(holding: item, in: $0) }
            return changing(spaceId) { space in
                guard !space.places(item), !Self.isSplit(item), folded == nil else { return nil }
                var space = space
                space.hidden.removeAll { $0 == item }
                space.recents.insert(item, at: 0)
                return space
            }
        case .splitRemove(let spaceId, let splitId):
            return changing(spaceId) { space in
                guard let split = space.splits.first(where: { $0.id == splitId }) else { return nil }
                return Self.dissolving(split, in: space, leaving: split.items)
            }
        case .folderCreate(let spaceId, let id, let name, let items):
            guard folder(id) == nil, items.count <= Self.folderLimit, Set(items).count == items.count, items.allSatisfy(Self.folds),
                  let index = spaces.firstIndex(where: { $0.id == spaceId }) else { return self }
            var copy = items.reduce(self) { $0.unfolding($1) }
            let made = Folder(id: id, name: name ?? Self.folderName, items: items)
            var space = copy.spaces[index]
            // Where the first one stands, in a list or the recents; right
            // after the split it was half of, whose other half keeps its
            // place; else on top of the recents.
            let split = items.first.flatMap { space.split(holding: $0) }
            let anchor = items.first.map { first in split?.item ?? first }
            let after = split == nil ? 0 : 1
            if let anchor, let widget = space.widgets.firstIndex(where: { $0.kind == .list && $0.items.contains(anchor) }),
               let at = space.widgets[widget].items.firstIndex(of: anchor) {
                space.widgets[widget].items.insert(made.item, at: at + after)
            } else if let anchor, let at = space.recents.firstIndex(of: anchor) {
                space.recents.insert(made.item, at: at + after)
            } else {
                space.recents.insert(made.item, at: 0)
            }
            space = items.reduce(space) { Self.taking($1, outOf: Self.releasing($1, from: $0)) }
            space.hidden.removeAll { items.contains($0) }
            copy.spaces[index] = space
            copy.folders.append(made)
            return copy
        case .folderRename(_, let id, let name):
            guard let at = folders.firstIndex(where: { $0.id == id }), folders[at].name != name else { return self }
            var copy = self
            copy.folders[at].name = name
            return copy
        case .folderFace(_, let id, let face):
            guard let at = folders.firstIndex(where: { $0.id == id }) else { return self }
            var folder = folders[at]
            switch face {
            case .pick(let pick, let darkColor):
                folder.avatar = switch pick {
                case .icon(let icon): .init(kind: "icon", source: "catalog", name: icon.name, color: icon.color, darkColor: darkColor)
                case .art(let name): .init(kind: "art", name: name)
                case .emoji(let emoji): .init(kind: "emoji", emoji: emoji)
                }
                folder.pendingMark = nil
            case .retint(let color, let darkColor):
                guard folder.avatar?.isCustomIcon == true, case .icon(let path, _)? = folder.mark else { return self }
                folder.avatar?.color = color.lowercased()
                folder.avatar?.darkColor = darkColor
                folder.pendingMark = .icon(path: path, face: EntityFace(color: color, darkColor: darkColor))
            case .photo(_, let path):
                folder.avatar = .init(kind: "image", source: "user")
                folder.pendingMark = .image(path: path, thumbhash: nil)
            case .none:
                (folder.avatar, folder.pendingMark) = (nil, nil)
            }
            guard folder != folders[at] else { return self }
            var copy = self
            copy.folders[at] = folder
            return copy
        case .folderItemMove(let spaceId, let id, let item, let after):
            guard let at = folders.firstIndex(where: { $0.id == id }), Self.folds(item) else { return self }
            let list = folders[at].items
            let there = list.contains(item)
            if !there, list.count >= Self.folderLimit { return self }
            let placed: [String]
            switch after {
            case .stays: placed = there ? list : list + [item]
            case .first: placed = [item] + list.filter { $0 != item }
            case .after(let key):
                guard let moved = Self.placing(list, item, after: key, same: ==, key: { $0 }) else { return self }
                placed = moved
            }
            // Out of any other folder, and out of its own place in the space.
            var copy = unfolding(item)
            copy.folders[at].items = placed
            if let index = copy.spaces.firstIndex(where: { $0.id == spaceId }) {
                copy.spaces[index] = Self.taking(item, outOf: Self.releasing(item, from: copy.spaces[index]))
                copy.spaces[index].hidden.removeAll { $0 == item }
            }
            return copy
        case .folderItemRemove(let spaceId, let id, let item):
            guard let at = folders.firstIndex(where: { $0.id == id }), folders[at].items.contains(item) else { return self }
            var copy = self
            copy.folders[at].items.removeAll { $0 == item }
            // It stands right after the folder where the folder stands for the person.
            let folderItem = folders[at].item
            if let index = copy.spaces.firstIndex(where: { $0.id == spaceId }), copy.spaces[index].places(folderItem) {
                var space = Self.taking(item, outOf: Self.releasing(item, from: copy.spaces[index]))
                space.hidden.removeAll { $0 == item }
                if let widget = space.widgets.firstIndex(where: { $0.items.contains(folderItem) }), let place = space.widgets[widget].items.firstIndex(of: folderItem) {
                    space.widgets[widget].items.insert(item, at: place + 1)
                } else if let place = space.recents.firstIndex(of: folderItem) {
                    space.recents.insert(item, at: place + 1)
                }
                copy.spaces[index] = space
            }
            return copy
        case .folderDelete(_, let id):
            guard let folder = folder(id) else { return self }
            var copy = self
            // Wherever it stood, its items stand in its place, in its order.
            for index in copy.spaces.indices where copy.spaces[index].places(folder.item) {
                var space = folder.items.reduce(copy.spaces[index]) { Self.taking($1, outOf: Self.releasing($1, from: $0)) }
                func replaced(_ list: [String]) -> [String] { list.flatMap { $0 == folder.item ? folder.items : [$0] } }
                for widget in space.widgets.indices { space.widgets[widget].items = replaced(space.widgets[widget].items) }
                space.recents = replaced(space.recents)
                space.hidden.removeAll { folder.items.contains($0) }
                copy.spaces[index] = space
            }
            copy.folders.removeAll { $0.id == id }
            return copy
        }
    }

    /// Whether `item` may go into a folder: anything but a split or another folder.
    static func folds(_ item: String) -> Bool { isItem(item) && !isSplit(item) && !isFolder(item) }

    /// The layout with `item` out of every folder.
    private func unfolding(_ item: String) -> SidebarArrangement {
        guard folders.contains(where: { $0.items.contains(item) }) else { return self }
        var copy = self
        for index in copy.folders.indices { copy.folders[index].items.removeAll { $0 == item } }
        return copy
    }

    /// `list` with `value` taken out and put after the one keyed `after`,
    /// or first for nil; nil where `after` is not there (or is `value`).
    private static func placing<T>(_ list: [T], _ value: T, after: String?, same: (T, T) -> Bool, key: (T) -> String) -> [T]? {
        var rest = list.filter { !same($0, value) }
        guard let after else { return [value] + rest }
        guard let at = rest.firstIndex(where: { key($0) == after }) else { return nil }
        rest.insert(value, at: at + 1)
        return rest
    }

    /// `space` with `split` gone and `items` in its place.
    private static func dissolving(_ split: Split, in space: Space, leaving items: [String]) -> Space {
        var space = space
        func replaced(_ list: [String]) -> [String] { list.flatMap { $0 == split.item ? items : [$0] } }
        for index in space.widgets.indices { space.widgets[index].items = replaced(space.widgets[index].items) }
        space.recents = replaced(space.recents)
        space.splits.removeAll { $0.id == split.id }
        return space
    }

    /// `space` with `item` out of the split it is half of, the other half
    /// in the split's place; `item` then stands nowhere.
    private static func releasing(_ item: String, from space: Space) -> Space {
        guard let split = space.split(holding: item) else { return space }
        return dissolving(split, in: space, leaving: split.items.filter { $0 != item })
    }

    private static func taking(_ item: String, outOf space: Space) -> Space {
        var space = space
        for index in space.widgets.indices { space.widgets[index].items.removeAll { $0 == item } }
        space.recents.removeAll { $0 == item }
        return space
    }
}
