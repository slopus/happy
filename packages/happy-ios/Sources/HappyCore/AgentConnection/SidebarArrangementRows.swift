import Foundation

/// Home's list as the new sidebar draws one space (desktop's
/// `sidebarLayoutView`), cut from the rows `SidebarRows.make` draws so a
/// row looks and behaves the same wherever it stands: a card per widget,
/// in order (a list widget's rows, an icons or avatars widget's tiles), then the
/// recents. None has a heading: pins and recents are told apart by where
/// they stand. A bot or task carries its subtasks wherever it goes.
///
/// Only what the layout places is drawn: a page, the Inbox or a vault it
/// doesn't place is drawn nowhere (the server places them by default). The
/// server's Projects section (`undrawnItem`) is drawn nowhere at all.
public enum SidebarArrangementRows {
    /// The heading-less gap between two cards.
    static func gap(_ id: String) -> Row { Row(id: "arrangement:gap:\(id)", nodeId: "arrangement:gap:\(id)", kind: .separator, label: "") }

    /// The row ID of an empty widget's place, which a carried row can land in.
    public static func emptyId(_ widgetId: String) -> String { "arrangement:empty:\(widgetId)" }
    /// The row ID of an icons or avatars widget's tiles.
    public static func tilesId(_ widgetId: String) -> String { "arrangement:tiles:\(widgetId)" }

    /// An empty widget's place: a carried row can land in it, and its menu
    /// takes the widget away. Its `targetId` is the widget's kind. An empty
    /// avatars widget has none: it draws nothing, as desktop's.
    static func empty(_ widgetId: String, kind: SidebarArrangement.WidgetKind, drawnId: String? = nil) -> Row {
        let label = switch kind {
        case .list: L.native_sidebarArrangementRows_pinnedList
        case .icons: L.native_sidebarArrangementRows_pinnedIcons
        case .avatars: L.native_sidebarArrangementRows_largeAvatars
        }
        var row = Row(id: emptyId(drawnId ?? widgetId), nodeId: emptyId(drawnId ?? widgetId), kind: .space, label: label, mark: .glyph("pin"), targetKind: emptyKind)
        row.targetId = kind.rawValue
        row.arranged = Row.Arranged(item: nil, widgetId: widgetId, placed: true)
        row.muted = true
        return row
    }

    /// An empty widget's row's `targetKind`.
    public static let emptyKind = "arrangementEmpty"

    /// The one row of an icons or avatars widget's tiles.
    static func tiles(_ widgetId: String, kind: SidebarArrangement.WidgetKind, drawnId: String? = nil, _ tiles: [Row]) -> Row {
        var row = Row(id: tilesId(drawnId ?? widgetId), nodeId: tilesId(drawnId ?? widgetId), kind: .tiles, label: "")
        row.arranged = Row.Arranged(item: nil, widgetId: widgetId, placed: true)
        row.avatars = kind == .avatars
        row.tiles = tiles
        return row
    }

    /// Two items split into one: a whole row in two halves, each the row its
    /// item has on its own (without what nests under it), opening as that does.
    static func split(_ item: String, _ halves: [Row]) -> Row {
        var row = Row(id: item, nodeId: item, kind: .split, label: halves.map(\.label).joined(separator: ", "))
        row.tiles = halves.map { half in
            var half = half
            half.kind = .space
            half.arranged = nil
            return half
        }
        return row
    }

    /// A folder's row's `targetKind`; its `targetId` is the folder's ID.
    public static let folderKind = "folder"
    /// An unfolded empty folder's place's `targetKind`.
    public static let folderEmptyKind = "folderEmpty"

    /// The row ID of an unfolded empty folder's place, which a carried row can land in.
    public static func folderEmptyId(_ folderId: String) -> String { "arrangement:folderEmpty:\(folderId)" }

    /// An unfolded empty folder's place, which a carried row can land in.
    static func folderEmpty(_ folderId: String) -> Row {
        var empty = Row(id: folderEmptyId(folderId), nodeId: folderEmptyId(folderId), kind: .space, depth: 1, label: L.native_sidebarArrangementRows_emptyFolder,
                        targetKind: folderEmptyKind)
        empty.targetId = folderId
        empty.arranged = Row.Arranged(item: nil, widgetId: nil, placed: true, folderId: folderId)
        empty.muted = true
        return empty
    }

    /// A folder, as its row and its items' under it, one level in, while it
    /// is unfolded (`collapsed`; `Rows.visible` folds them). `children`:
    /// each item it holds that home can draw, with what nests under it. It
    /// wears its own picture (`Folder.mark`), else its first item's own where
    /// that has one, else the folder's glyph, open while unfolded.
    static func folder(_ folder: SidebarArrangement.Folder, children: [(item: String, block: [Row])], collapsed: Bool) -> [Row] {
        let first = children.first?.block.first
        let mark: Row.Mark = folder.mark ?? first.map(\.mark).flatMap(ownPicture) ?? .glyph(collapsed ? "folder-outline" : "folder-open-outline")
        var row = Row(id: folder.item, nodeId: folder.item, kind: .space, label: folder.name, mark: mark, collapsed: collapsed, targetKind: folderKind)
        row.targetId = folder.id
        row.titled = true
        guard !children.isEmpty else {
            return [row, folderEmpty(folder.id)]
        }
        return [row] + children.flatMap { item, block in
            var block = block.map { row in
                var row = row
                row.depth += 1
                return row
            }
            block[0].arranged = Row.Arranged(item: item, widgetId: nil, placed: true, folderId: folder.id)
            if block[0].widget != nil { block[0].kind = .card }
            return block
        }
    }

    /// A mark that is the item's own: a picture, an icon, art or an emoji
    /// someone gave it; nil for a glyph or a placeholder anything would wear.
    public static func ownPicture(_ mark: Row.Mark) -> Row.Mark? {
        switch mark {
        case .image, .icon, .clay, .happy: mark
        case .none, .seedling, .placeholder, .glyph: nil
        }
    }

    /// `row` as a tile, its mark alone. A split has no tile: one the server
    /// still sent among icons is its leading item's.
    private static func tile(_ row: Row) -> Row {
        var tile = row.kind == .split ? row.tiles.first ?? row : row
        tile.arranged = row.arranged
        tile.depth = 0
        tile.kind = .space
        return tile
    }

    /// Whether `item` may be set down in the place `row` draws: anywhere
    /// but an avatars widget that is full without it, a split or a folder
    /// only in a list or the recents
    /// (`SidebarArrangement.Widget.admits`), and never a split or a folder
    /// in a folder.
    public static func admits(_ row: Row, item: String) -> Bool {
        if row.arranged?.folderId != nil { return !SidebarArrangement.isSplit(item) && !SidebarArrangement.isFolder(item) }
        guard let widgetId = row.arranged?.widgetId else { return true }
        if row.kind == .tiles, row.avatars {
            let items = row.tiles.compactMap(\.arranged?.item)
            return SidebarArrangement.Widget(id: widgetId, kind: .avatars, items: items).admits(item)
        }
        let icons = row.kind == .tiles || row.targetKind == emptyKind && row.targetId == SidebarArrangement.WidgetKind.icons.rawValue
        return !icons || !SidebarArrangement.isSplit(item) && !SidebarArrangement.isFolder(item)
    }

    /// The item a top-level row stands for in the layout, if it has one.
    public static func item(_ row: Row) -> String? {
        guard row.depth == 0, row.kind == .space else { return nil }
        if let opened = row.openSpace { return "space:\(opened.id)" }
        switch row.targetKind {
        case "bot": return row.targetId.map { "bot:\($0)" }
        case "task": return row.targetId.map { "task:\($0)" }
        case MessagingRows.channelKind: return row.targetId.map { "channel:\($0)" }
        // A Space or an automaton shared with the person (`SidebarRows.sharedRow`).
        case "space": return row.targetId.map { "space:\($0)" }
        case folderKind: return row.targetId.map(SidebarArrangement.folderItem)
        case "automaton": return row.targetId.map { "automaton:\($0)" }
        // A server project's tab (`ServerProject`), not Happy Agent's.
        case ServerProject.rowKind: return row.targetId.map { "project:\($0)" }
        case "feed": return "nav:activity"
        case "artifacts": return "nav:artifacts"
        case "automations": return "nav:automations"
        case "pipelines": return "nav:pipelines"
        case "widgets": return Widget.navItem
        case "handbook": return Handbook.navItem
        case "memory": return Memory.navItem
        case "files": return Files.navItem
        case "plugins": return "nav:plugins"
        case "inbox": return "nav:inbox"
        case "vault": return row.targetId.map(Vaults.item)
        // A Happy Agent's Surface: one the person is in, or the layout placed (`SidebarPlacedItems`).
        case "surface": return row.targetId.map { "surface:\($0)" }
        case SidebarPlacedItems.artifactKind: return row.targetId.map { "artifact:\($0)" }
        case SidebarPlacedItems.agentKind: return row.agentId.map { "agent:\($0)" }
        case SidebarPlacedItems.linkKind: return row.targetId.map { "link:\($0)" }
        // The Spaces catalog: its own page.
        case PlaceRows.spacesKind: return "nav:spaces"
        // A widget, drawn as its live card (`widgetRows`).
        case WidgetRows.kind: return row.targetId.map(Widget.item)
        default: return nil
        }
    }

    /// The items the server keeps in the recents on its own: bots, tasks,
    /// channels and direct messages. A server project's tab
    /// (`project:<id>`) isn't one: it stands where the layout placed it,
    /// its owner's recents on its making, anyone else's once they place it.
    public static func listed(_ item: String) -> Bool {
        item.hasPrefix("bot:") || item.hasPrefix("task:") || item.hasPrefix("channel:")
    }

    /// Every row the layout can draw, by item: the row and what nests under
    /// it; and the items the server lists on its own, in `rows`' order.
    struct Entries {
        var blocks: [String: [Row]] = [:]
        var listed: [String] = []
    }

    /// The server's Projects section, which it places by default and the
    /// phone draws nowhere: it keeps its place in the layout, unseen. A
    /// project's own tab (`project:<id>`) is drawn as any item.
    static let undrawnItem = "nav:projects"

    static func entries(_ rows: [Row]) -> Entries {
        var entries = Entries()
        var index = 0
        while index < rows.count {
            let row = rows[index]
            var end = index + 1
            // Happy Agent's projects are no server's: never in its layout.
            if row.id == "direct:projects" { break }
            while end < rows.count, rows[end].depth > 0 { end += 1 }
            let block = Array(rows[index..<end])
            index = end
            if let item = item(row) {
                guard entries.blocks[item] == nil else { continue }
                entries.blocks[item] = block
                if listed(item) { entries.listed.append(item) }
            }
        }
        return entries
    }

    /// The row ID of the shown space's name, over its widgets.
    public static let headingId = "arrangement:space"

    /// The rows the shown space draws, from every row home has (folded ones
    /// included; `Rows.visible` folds them after). `heading`: the space's
    /// name over its widgets, where there is more than one to tell apart.
    /// `folders`: the person's folders, `collapsed` those folded here.
    /// `madeAs`: the ID a widget made here was first drawn under, by its own
    /// (`SidebarArrangementStore.State.madeAs`): its rows keep that one, so
    /// they are the same rows once the server names it.
    public static func make(_ rows: [Row], space: SidebarArrangement.Space, heading: String? = nil, folders: [SidebarArrangement.Folder] = [],
                            collapsed: Set<String> = [], madeAs: [String: String] = [:]) -> [Row] {
        var entries = entries(rows)
        // A split draws its two items as one; with only one of them known
        // here, that one stands for it.
        for split in space.splits {
            let blocks = split.items.compactMap { entries.blocks[$0] }
            entries.blocks[split.item] = blocks.count == 2 ? [Self.split(split.item, blocks.map { $0[0] })] : blocks.first
        }
        // A folder standing here draws its items under it, and they stand
        // nowhere else in the space.
        let standing = SidebarArrangement(spaces: [space], revision: 0, folders: folders).folders(in: space)
        let folded = Set(standing.flatMap(\.items))
        for folder in standing {
            let children = folder.items.compactMap { item in entries.blocks[item].map { (item: item, block: $0) } }
            entries.blocks[folder.item] = Self.folder(folder, children: children, collapsed: collapsed.contains(folder.id))
        }
        for item in folded { entries.blocks[item] = nil }
        var out: [Row] = []
        func card(_ id: String, _ rows: [Row]) {
            guard !rows.isEmpty else { return }
            if let last = out.last, last.kind != .section { out.append(gap(id)) }
            out += rows
        }
        func arranged(_ block: [Row], item: String, widgetId: String?, placed: Bool) -> [Row] {
            var block = block
            block[0].arranged = Row.Arranged(item: item, widgetId: widgetId, placed: placed)
            // A widget is its live card wherever it stands as a row.
            if block[0].widget != nil { block[0].kind = .card }
            return block
        }
        // Nothing is drawn outside the layout: what it doesn't place (the
        // Inbox, a page, a vault the person is in) waits for the server to.
        if let heading { out.append(Row(id: headingId, nodeId: headingId, kind: .section, label: heading)) }
        for widget in space.widgets {
            let drawnId = madeAs[widget.id] ?? widget.id
            let blocks = widget.items.compactMap { item in entries.blocks[item].map { (item, $0) } }
            if blocks.isEmpty {
                // An empty widget is still a place a carried row can land, and
                // one to take away; an empty avatars widget draws nothing, no
                // gap either, until a bot is pinned in it (desktop's), nor
                // does one holding only what the phone never draws.
                if widget.kind != .avatars, widget.items != [undrawnItem] { card(drawnId, [empty(widget.id, kind: widget.kind, drawnId: drawnId)]) }
                continue
            }
            switch widget.kind {
            case .list:
                card(drawnId, blocks.flatMap { arranged($1, item: $0, widgetId: widget.id, placed: true) })
            case .icons, .avatars:
                // A widget among tiles is a compact named tile, not its card.
                card(drawnId, [tiles(widget.id, kind: widget.kind, drawnId: drawnId, blocks.map { item, block in
                    tile(arranged([block[0]], item: item, widgetId: widget.id, placed: true)[0])
                })])
            }
        }
        let pinned = Set(space.widgets.flatMap(\.items) + space.splits.flatMap(\.items)).union(folded)
        let hidden = Set(space.hidden)
        let placed = space.recents.filter { entries.blocks[$0] != nil }
        let known = Set(placed)
        // What the server has not placed yet is new: it goes on top, as the
        // server will put it once it answers.
        let unplaced = entries.listed.filter { !pinned.contains($0) && !known.contains($0) && !hidden.contains($0) }
        card("recents", unplaced.flatMap { arranged(entries.blocks[$0]!, item: $0, widgetId: nil, placed: false) }
            + placed.flatMap { arranged(entries.blocks[$0]!, item: $0, widgetId: nil, placed: true) })
        return out
    }

    /// `rows` with a row for each shared Space or automaton that home draws
    /// nowhere else, before the projects so the layout can place it, and
    /// every row of a shared item marked as `shared` says: new, and by whom.
    /// `seen`: items opened here that the server may not have marked yet.
    /// An automaton is drawn only where its conversation is known.
    public static func sharing(_ rows: [Row], shared: [String: SidebarArrangement.Shared], users: [String: TeamUser] = [:], automata: [String: Automaton] = [:],
                               seen: Set<String> = []) -> [Row] {
        guard !shared.isEmpty else { return rows }
        var rows = rows
        let drawn = Set(rows.compactMap(item))
        let added = shared.keys.sorted().filter { !drawn.contains($0) }
            .compactMap { key in shared[key].flatMap { entry(key, $0, automata: automata, seen: seen) }.flatMap { $0.opens ? $0 : nil } }
            .map { SidebarRows.sharedRow($0, users: users) }
        let at = rows.firstIndex { $0.id == "direct:projects" } ?? rows.count
        rows.insert(contentsOf: added, at: at)
        return marking(rows, shared: shared, users: users, automata: automata, seen: seen)
    }

    /// Every top-level row of a shared item marked as `shared` says: new,
    /// and by whom. A folder's row too, which only `make` draws, so it is
    /// marked again after it.
    public static func marking(_ rows: [Row], shared: [String: SidebarArrangement.Shared], users: [String: TeamUser] = [:], automata: [String: Automaton] = [:],
                               seen: Set<String> = []) -> [Row] {
        guard !shared.isEmpty else { return rows }
        var rows = rows
        for index in rows.indices where rows[index].depth == 0 && rows[index].share == nil {
            guard let key = item(rows[index]), let mark = shared[key], let share = entry(key, mark, automata: automata, seen: seen),
                  share.opens || SidebarArrangement.isFolder(key) else { continue }
            rows[index].share = share
            rows[index].isNew = share.new
            rows[index].sharedByName = users[share.byUserId]?.name
        }
        return rows
    }

    /// What `shared` says of `key`, as an entry home marks its row with.
    private static func entry(_ key: String, _ mark: SidebarArrangement.Shared, automata: [String: Automaton], seen: Set<String>) -> Shares.Entry? {
        guard let item = Shares.Item(key) else { return nil }
        var agentId: String?
        var canShare = false
        if case .automaton(let id) = item, let automaton = automata.values.first(where: { $0.id == id }) {
            agentId = automaton.agentId
            canShare = automaton.canShare
        }
        return Shares.Entry(item: item, title: mark.title ?? "", byUserId: mark.byUserId, at: mark.at, message: mark.message,
                            new: mark.new && !seen.contains(key), agentId: agentId, canShare: canShare)
    }

    /// `rows` without the places above the space's widgets: on the phone
    /// they are the drawer's.
    public static func withoutAbove(_ rows: [Row]) -> [Row] {
        guard let start = rows.firstIndex(where: { $0.id == headingId || $0.arranged != nil || $0.id == "direct:projects" }) else { return [] }
        return Array(rows[start...])
    }

    /// The items `space` has taken out that home could draw: what search
    /// finds to bring back.
    public static func hidden(_ rows: [Row], space: SidebarArrangement.Space) -> [Row] {
        let entries = entries(rows)
        return space.hidden.compactMap { entries.blocks[$0]?.first }
    }

    // MARK: Moving

    /// Where a carried item lands: a widget, a folder (its item,
    /// `folder:<id>`), or the recents for nil, at a place among the items
    /// drawn there (0: first), counted without it.
    public struct Target: Equatable, Sendable {
        public var widgetId: String?
        public var index: Int

        public init(widgetId: String?, index: Int) {
            self.widgetId = widgetId
            self.index = index
        }
    }

    /// Whether `row` stands in a place of the shown space: a top-level
    /// row, or one in an unfolded folder.
    static func stands(_ row: Row) -> Bool {
        row.depth == 0 || row.arranged?.folderId != nil
    }

    /// The drawn items of each place, top first: each widget's, then the
    /// recents'; an icons or avatars widget's from its tiles; an unfolded
    /// folder's (`widgetId` its item) where it stands.
    public static func places(_ rows: [Row]) -> [(widgetId: String?, items: [String])] {
        var places: [(widgetId: String?, items: [String])] = []
        var recents = false
        func add(_ place: String?, _ item: String?) {
            // A folder's items stand between the rows of the place it stands in.
            let index = places.lastIndex { $0.widgetId == place } ?? {
                places.append((place, []))
                return places.count - 1
            }()
            if let item { places[index].items.append(item) }
        }
        for row in rows where stands(row) {
            guard let arranged = row.arranged else { continue }
            if arranged.place == nil { recents = true }
            add(arranged.place, arranged.item)
            for tile in row.tiles { add(arranged.place, tile.arranged?.item) }
        }
        if !recents { places.append((nil, [])) }
        return places
    }

    /// Where a carried item is let go.
    public enum Landing: Equatable, Sendable {
        /// Among a place's items.
        case place(Target)
        /// On a folder's row: last in the folder (its ID), folded or not.
        case into(folderId: String)
        /// In a widget of its own, after the widget `after`, first for nil.
        /// `widgetId`: the ID it is shown under until the server names it.
        case apart(kind: SidebarArrangement.WidgetKind, after: String?, widgetId: String)
    }

    /// What letting go asks of the store.
    public enum Change: Equatable, Sendable {
        /// Into a widget, a folder (`folder:<id>`) or the recents for nil.
        case item(String, widgetId: String?, after: SidebarArrangement.Op.Place)
        case apart(String, kind: SidebarArrangement.WidgetKind, after: String?, widgetId: String)
        /// A whole widget after another, first for nil.
        case widget(String, after: String?)
    }

    /// `rows` once `item` is let go at `landing`, and the change that makes
    /// it so, as the store will draw it; nil for where it already stands,
    /// or a place that refuses it.
    public static func landed(_ rows: [Row], item: String, on landing: Landing) -> (rows: [Row], change: Change?) {
        switch landing {
        case .place(let target):
            let next = moved(rows, item: item, to: target)
            guard let now = move(next, item: item) else { return (rows, nil) }
            let was = move(rows, item: item)
            guard now.widgetId != was?.widgetId || now.after != was?.after else { return (rows, nil) }
            return (next, .item(item, widgetId: now.widgetId, after: now.after))
        case .into(let folderId):
            guard SidebarArrangement.folds(item), let cut = lift(rows, item: item)?.cards, let row = rows.first(where: { $0.id == SidebarArrangement.folderItem(folderId) }) else { return (rows, nil) }
            // Into a folded one it goes out of sight.
            let next = row.collapsed == true ? cut.rows : moved(rows, item: item, to: Target(widgetId: row.id, index: .max))
            return (next, .item(item, widgetId: row.id, after: .stays))
        case .apart(let kind, let after, let widgetId):
            guard SidebarArrangement.Widget(id: widgetId, kind: kind).admits(item), let lifted = lift(rows, item: item) else { return (rows, nil) }
            var cards = lifted.cards
            var block = topLevel(lifted.block, item: item, widgetId: widgetId)
            if kind != .list { block = [tiles(widgetId, kind: kind, [tile(block[0])])] }
            cards.insert(Card(id: widgetId, rows: block), after: after)
            return (cards.rows, .apart(item, kind: kind, after: after, widgetId: widgetId))
        }
    }

    /// `rows` once the widget `widgetId` is let go after another one, first
    /// for nil, and the change; nil where it already stands there.
    public static func landed(_ rows: [Row], widget widgetId: String, after: String?) -> (rows: [Row], change: Change?) {
        var cards = Cards(rows)
        let order = cards.cards.compactMap(\.widgetId)
        guard after != widgetId, let at = cards.cards.firstIndex(where: { $0.widgetId == widgetId }), let index = order.firstIndex(of: widgetId),
              after != (index > 0 ? order[index - 1] : nil) else { return (rows, nil) }
        cards.insert(cards.cards.remove(at: at), after: after)
        return (cards.rows, .widget(widgetId, after: after))
    }

    /// One card of the list, its rows or its one row of tiles: a widget's,
    /// or the recents' for a nil `widgetId`.
    struct Card {
        /// Names the gap before it.
        var id: String
        var rows: [Row]
        var widgetId: String? { rows.first?.arranged?.widgetId }
    }

    /// The list cut at the gaps between its cards.
    struct Cards {
        /// The space's name over them.
        var head: [Row] = []
        var cards: [Card] = []
        /// What stands under the recents.
        var tail: [Row] = []

        init(_ rows: [Row]) {
            let end = rows.firstIndex { $0.id == "direct:projects" || $0.id == "arrangement:gap:below" } ?? rows.count
            tail = Array(rows[end...])
            var parted: String?
            for row in rows[..<end] {
                if row.kind == .separator {
                    parted = String(row.id.dropFirst(gap("").id.count))
                } else if cards.isEmpty, row.arranged == nil, row.depth == 0 {
                    head.append(row)
                } else if parted == nil, let last = cards.indices.last {
                    cards[last].rows.append(row)
                } else {
                    cards.append(Card(id: parted ?? row.arranged?.widgetId ?? "recents", rows: [row]))
                    parted = nil
                }
            }
        }

        var rows: [Row] {
            head + cards.enumerated().flatMap { index, card in (index == 0 ? [] : [gap(card.id)]) + card.rows } + tail
        }

        /// Puts a widget's card after the widget `after`, first for nil;
        /// before the recents where `after` isn't drawn.
        mutating func insert(_ card: Card, after: String?) {
            let at = after.map { after in cards.firstIndex { $0.widgetId == after }.map { $0 + 1 } ?? cards.firstIndex { $0.widgetId == nil } ?? cards.count } ?? 0
            cards.insert(card, at: at)
        }
    }

    /// `block` as it stands at the top level of a widget or the recents.
    private static func topLevel(_ block: [Row], item: String, widgetId: String?) -> [Row] {
        let shift = block[0].depth
        var block = block.map { row in
            var row = row
            row.depth -= shift
            return row
        }
        block[0].arranged = Row.Arranged(item: item, widgetId: widgetId, placed: true)
        if block[0].widget != nil { block[0].kind = .card }
        return block
    }

    /// `rows` with `item` taken from wherever it is drawn and set down at
    /// `target`: a row's block among a list's rows or the recents, a tile
    /// among an icons or avatars widget's, an empty widget's place filled.
    /// A widget it was the last in goes. Unchanged where `item` or the
    /// target isn't drawn, or the target does not take it (`admits`).
    public static func moved(_ rows: [Row], item: String, to target: Target) -> [Row] {
        if let place = target.widgetId.flatMap({ id in rows.first { $0.depth == 0 && $0.arranged?.widgetId == id && ($0.kind == .tiles || $0.targetKind == emptyKind) } }),
           !admits(place, item: item) { return rows }
        let folderId = target.widgetId.flatMap(SidebarArrangement.folderId)
        if folderId != nil, !SidebarArrangement.folds(item) { return rows }
        guard let lifted = lift(rows, item: item) else { return rows }
        if let folderId {
            // One level in, with what nests under it.
            let shift = 1 - lifted.block[0].depth
            var block = lifted.block.map { row in
                var row = row
                row.depth += shift
                return row
            }
            block[0].arranged = Row.Arranged(item: item, widgetId: nil, placed: true, folderId: folderId)
            if block[0].widget != nil { block[0].kind = .card }
            return into(lifted.cards.rows, folderId: folderId, block: block, index: target.index) ?? rows
        }
        var cards = lifted.cards
        let block = topLevel(lifted.block, item: item, widgetId: target.widgetId)
        guard let at = cards.cards.firstIndex(where: { $0.widgetId == target.widgetId }) else {
            // The recents with nothing in them take it where they would start.
            guard target.widgetId == nil else { return rows }
            cards.cards.append(Card(id: "recents", rows: block))
            return cards.rows
        }
        let first = cards.cards[at].rows[0]
        if first.kind == .tiles {
            cards.cards[at].rows[0].tiles.insert(tile(block[0]), at: min(max(target.index, 0), first.tiles.count))
        } else if first.targetKind == emptyKind, let widgetId = target.widgetId {
            // An empty widget's place takes it in its stead.
            let kind = first.targetId.flatMap(SidebarArrangement.WidgetKind.init(rawValue:)) ?? .list
            cards.cards[at].rows = kind == .list ? block : [tiles(widgetId, kind: kind, drawnId: String(first.id.dropFirst(emptyId("").count)), [tile(block[0])])]
        } else {
            let starts = cards.cards[at].rows.indices.filter { cards.cards[at].rows[$0].depth == 0 }
            let place = min(max(target.index, 0), starts.count)
            cards.cards[at].rows.insert(contentsOf: block, at: place < starts.count ? starts[place] : cards.cards[at].rows.count)
        }
        return cards.rows
    }

    /// `rows` with `block` set down among the rows drawn in the unfolded
    /// folder `folderId`, at `index` among its items; nil where it isn't drawn.
    private static func into(_ rows: [Row], folderId: String, block: [Row], index: Int) -> [Row]? {
        var rows = rows
        let drawn = rows.indices.filter { rows[$0].arranged?.folderId == folderId && rows[$0].arranged?.item != nil }
        if drawn.isEmpty {
            guard let empty = rows.firstIndex(where: { $0.id == folderEmptyId(folderId) }) else { return nil }
            rows.replaceSubrange(empty...empty, with: block)
            return rows
        }
        let place = min(max(index, 0), drawn.count)
        var at: Int
        if place < drawn.count {
            at = drawn[place]
        } else {
            at = drawn[drawn.count - 1] + 1
            while at < rows.count, rows[at].depth > 1 { at += 1 }
        }
        rows.insert(contentsOf: block, at: at)
        return rows
    }

    /// The cards without `item`'s block (or tile), and the block: a widget
    /// it was the last in goes too, an emptied folder keeps its place. Nil
    /// where `item` isn't drawn.
    private static func lift(_ rows: [Row], item: String) -> (cards: Cards, block: [Row])? {
        var cards = Cards(rows)
        for at in cards.cards.indices {
            let card = cards.cards[at].rows
            var block: [Row] = []
            if card[0].kind == .tiles {
                guard let tile = card[0].tiles.firstIndex(where: { $0.arranged?.item == item }) else { continue }
                block = [cards.cards[at].rows[0].tiles.remove(at: tile)]
                if cards.cards[at].rows[0].tiles.isEmpty { cards.cards.remove(at: at) }
                return (cards, block)
            }
            guard let index = card.firstIndex(where: { stands($0) && $0.arranged?.item == item }) else { continue }
            var end = index + 1
            while end < card.count, card[end].depth > card[index].depth { end += 1 }
            block = Array(card[index..<end])
            cards.cards[at].rows.removeSubrange(index..<end)
            if let folderId = block[0].arranged?.folderId {
                if !cards.cards[at].rows.contains(where: { $0.arranged?.folderId == folderId && $0.arranged?.item != nil }) {
                    cards.cards[at].rows.insert(folderEmpty(folderId), at: index)
                }
            } else if cards.cards[at].rows.isEmpty {
                cards.cards.remove(at: at)
            }
            return (cards, block)
        }
        return nil
    }

    /// The move that puts `item` where it is drawn in `rows` (after a carry
    /// set it down there): its widget, folder (`folder:<id>`) or the
    /// recents, after the nearest
    /// item above it there that the server has placed, else first. Naming
    /// an item the server has not placed would be refused. Nil where it
    /// isn't drawn.
    public static func move(_ rows: [Row], item: String) -> (widgetId: String?, after: SidebarArrangement.Op.Place)? {
        for place in places(rows) {
            guard let index = place.items.firstIndex(of: item) else { continue }
            let placed = placedItems(rows)
            let above = place.items[..<index].reversed().first { placed.contains($0) }
            return (place.widgetId, above.map { .after($0) } ?? .first)
        }
        return nil
    }

    /// The drawn items the server has placed.
    private static func placedItems(_ rows: [Row]) -> Set<String> {
        var placed = Set<String>()
        for row in rows where stands(row) {
            if let item = row.arranged?.item, row.arranged?.placed == true { placed.insert(item) }
            for tile in row.tiles { if let item = tile.arranged?.item, tile.arranged?.placed == true { placed.insert(item) } }
        }
        return placed
    }
}
