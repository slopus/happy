import Foundation

/// Home's list as the new sidebar draws one space (desktop's
/// `sidebarLayoutView`), cut from the rows `SidebarRows.make` draws so a
/// row looks and behaves the same wherever it stands: a card per widget,
/// in order (a list widget's rows, an icons or avatars widget's tiles), then the
/// recents. None has a heading: pins and recents are told apart by where
/// they stand. A bot or task carries its subtasks wherever it goes.
///
/// Only what the layout places is drawn: a page, the Inbox, a vault or the
/// Projects section (`nav:projects`) it doesn't place is drawn nowhere (the
/// server places them by default).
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
    static func empty(_ widgetId: String, kind: SidebarArrangement.WidgetKind) -> Row {
        let label = switch kind {
        case .list: L.native_sidebarArrangementRows_pinnedList
        case .icons: L.native_sidebarArrangementRows_pinnedIcons
        case .avatars: L.native_sidebarArrangementRows_largeAvatars
        }
        var row = Row(id: emptyId(widgetId), nodeId: emptyId(widgetId), kind: .space, label: label, mark: .glyph("pin"), targetKind: emptyKind)
        row.targetId = kind.rawValue
        row.arranged = Row.Arranged(item: nil, widgetId: widgetId, placed: true)
        row.muted = true
        return row
    }

    /// An empty widget's row's `targetKind`.
    public static let emptyKind = "arrangementEmpty"

    /// The one row of an icons or avatars widget's tiles.
    static func tiles(_ widgetId: String, kind: SidebarArrangement.WidgetKind, _ tiles: [Row]) -> Row {
        var row = Row(id: tilesId(widgetId), nodeId: tilesId(widgetId), kind: .tiles, label: "")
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

    /// `row` as a tile, its mark alone. A split has no tile: one the server
    /// still sent among icons is its leading item's.
    private static func tile(_ row: Row) -> Row {
        var tile = row.kind == .split ? row.tiles.first ?? row : row
        // The Projects section among tiles: its name and a folder.
        if row.kind == .section { tile.mark = .glyph("folder-outline") }
        tile.arranged = row.arranged
        tile.depth = 0
        tile.kind = .space
        return tile
    }

    /// Whether `item` may be set down in the place `row` draws: anywhere
    /// but an avatars widget's that holds no bot, or is full without it, and
    /// a split only in a list or the recents (`SidebarArrangement.Widget.admits`).
    public static func admits(_ row: Row, item: String) -> Bool {
        guard let widgetId = row.arranged?.widgetId else { return true }
        if row.kind == .tiles, row.avatars {
            let items = row.tiles.compactMap(\.arranged?.item)
            return SidebarArrangement.Widget(id: widgetId, kind: .avatars, items: items).admits(item)
        }
        let icons = row.kind == .tiles || row.targetKind == emptyKind && row.targetId == SidebarArrangement.WidgetKind.icons.rawValue
        return !icons || !SidebarArrangement.isSplit(item)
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
        // A Surface the person is in, or one the layout placed (`SidebarPlacedItems`).
        case "surface": return row.targetId.map { "surface:\($0)" }
        case SidebarPlacedItems.artifactKind: return row.targetId.map { "artifact:\($0)" }
        case SidebarPlacedItems.agentKind: return row.agentId.map { "agent:\($0)" }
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

    /// The server's Projects section as an item: its heading and every
    /// project's row under it, in the person's own order.
    public static let projectsItem = "nav:projects"

    static func entries(_ rows: [Row]) -> Entries {
        var entries = Entries()
        var index = 0
        while index < rows.count {
            let row = rows[index]
            var end = index + 1
            // The Projects section is one block: its heading and its rows.
            if row.id == ServerProject.headingId {
                while end < rows.count, rows[end].targetKind == ServerProject.sectionKind || rows[end].depth > 0 { end += 1 }
                if entries.blocks[projectsItem] == nil { entries.blocks[projectsItem] = Array(rows[index..<end]) }
                index = end
                continue
            }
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
    public static func make(_ rows: [Row], space: SidebarArrangement.Space, heading: String? = nil) -> [Row] {
        var entries = entries(rows)
        // A split draws its two items as one; with only one of them known
        // here, that one stands for it.
        for split in space.splits {
            let blocks = split.items.compactMap { entries.blocks[$0] }
            entries.blocks[split.item] = blocks.count == 2 ? [Self.split(split.item, blocks.map { $0[0] })] : blocks.first
        }
        var out: [Row] = []
        func card(_ id: String, _ rows: [Row]) {
            guard !rows.isEmpty else { return }
            if let last = out.last, last.kind != .section { out.append(gap(id)) }
            out += rows
        }
        // A list's blocks as one card, the Projects section (under its own
        // heading) parting it in two where it stands.
        func cards(_ id: String, _ blocks: [[Row]]) {
            var run: [Row] = []
            var part = 0
            for block in blocks {
                guard block.first?.arranged?.item == projectsItem else { run += block; continue }
                card(part == 0 ? id : "\(id):\(part)", run)
                run = []
                part += 1
                if let last = out.last, last.kind != .section { out.append(gap("\(id):projects")) }
                out += block
                part += 1
            }
            card(part == 0 ? id : "\(id):\(part)", run)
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
            let blocks = widget.items.compactMap { item in entries.blocks[item].map { (item, $0) } }
            if blocks.isEmpty {
                // An empty widget is still a place a carried row can land, and
                // one to take away; an empty avatars widget draws nothing, no
                // gap either, until a bot is pinned in it (desktop's).
                if widget.kind != .avatars { card(widget.id, [empty(widget.id, kind: widget.kind)]) }
                continue
            }
            switch widget.kind {
            case .list:
                cards(widget.id, blocks.map { arranged($1, item: $0, widgetId: widget.id, placed: true) })
            case .icons, .avatars:
                // A widget among tiles is a compact named tile, not its card.
                card(widget.id, [tiles(widget.id, kind: widget.kind, blocks.map { item, block in
                    tile(arranged([block[0]], item: item, widgetId: widget.id, placed: true)[0])
                })])
            }
        }
        let pinned = Set(space.widgets.flatMap(\.items) + space.splits.flatMap(\.items))
        let hidden = Set(space.hidden)
        let placed = space.recents.filter { entries.blocks[$0] != nil }
        let known = Set(placed)
        // What the server has not placed yet is new: it goes on top, as the
        // server will put it once it answers.
        let unplaced = entries.listed.filter { !pinned.contains($0) && !known.contains($0) && !hidden.contains($0) }
        cards("recents", unplaced.map { arranged(entries.blocks[$0]!, item: $0, widgetId: nil, placed: false) }
            + placed.map { arranged(entries.blocks[$0]!, item: $0, widgetId: nil, placed: true) })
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
        let byId = Dictionary(automata.values.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        func entry(_ key: String, _ mark: SidebarArrangement.Shared) -> Shares.Entry? {
            guard let item = Shares.Item(key) else { return nil }
            var agentId: String?
            var canShare = false
            if case .automaton(let id) = item {
                agentId = byId[id]?.agentId
                canShare = byId[id]?.canShare == true
            }
            let entry = Shares.Entry(item: item, title: mark.title ?? "", byUserId: mark.byUserId, at: mark.at, message: mark.message,
                                     new: mark.new && !seen.contains(key), agentId: agentId, canShare: canShare)
            return entry.opens ? entry : nil
        }
        let added = shared.keys.sorted().filter { !drawn.contains($0) }.compactMap { key in shared[key].flatMap { entry(key, $0) } }
            .map { SidebarRows.sharedRow($0, users: users) }
        let at = rows.firstIndex { $0.id == "direct:projects" || $0.id == ServerProject.headingId } ?? rows.count
        rows.insert(contentsOf: added, at: at)
        for index in rows.indices where rows[index].depth == 0 && rows[index].share == nil {
            guard let key = item(rows[index]), let mark = shared[key], let share = entry(key, mark) else { continue }
            rows[index].share = share
            rows[index].isNew = share.new
            rows[index].sharedByName = users[share.byUserId]?.name
        }
        return rows
    }

    /// `rows` without the places above the space's widgets: on the phone
    /// they are the drawer's.
    public static func withoutAbove(_ rows: [Row]) -> [Row] {
        guard let start = rows.firstIndex(where: { $0.id == headingId || $0.arranged != nil || $0.id == "direct:projects" || $0.id == ServerProject.headingId }) else { return [] }
        return Array(rows[start...])
    }

    /// The items `space` has taken out that home could draw: what search
    /// finds to bring back.
    public static func hidden(_ rows: [Row], space: SidebarArrangement.Space) -> [Row] {
        let entries = entries(rows)
        return space.hidden.compactMap { entries.blocks[$0]?.first }
    }

    // MARK: Moving

    /// Where a carried item lands: a widget, or the recents for nil, at a
    /// place among the items drawn there (0: first), counted without it.
    public struct Target: Equatable, Sendable {
        public var widgetId: String?
        public var index: Int

        public init(widgetId: String?, index: Int) {
            self.widgetId = widgetId
            self.index = index
        }
    }

    /// The drawn items of each place, top first: each widget's, then the
    /// recents'; an icons or avatars widget's from its tiles.
    public static func places(_ rows: [Row]) -> [(widgetId: String?, items: [String])] {
        var places: [(widgetId: String?, items: [String])] = []
        var recents = false
        func add(_ widgetId: String?, _ item: String?) {
            if places.last.map({ $0.widgetId != widgetId }) ?? true { places.append((widgetId, [])) }
            if let item { places[places.count - 1].items.append(item) }
        }
        for row in rows where row.depth == 0 {
            guard let arranged = row.arranged else { continue }
            if arranged.widgetId == nil { recents = true }
            add(arranged.widgetId, arranged.item)
            for tile in row.tiles { add(arranged.widgetId, tile.arranged?.item) }
        }
        if !recents { places.append((nil, [])) }
        return places
    }

    /// `rows` with `item` taken from wherever it is drawn and set down at
    /// `target`: a row's block among a list's rows or the recents, a tile
    /// among an icons or avatars widget's, an empty widget's place filled.
    /// The rows the list shows while a finger carries one, and after it
    /// lands. Unchanged where `item` or the target isn't drawn, or the
    /// target does not take it (`admits`).
    public static func moved(_ rows: [Row], item: String, to target: Target) -> [Row] {
        if let place = target.widgetId.flatMap({ id in rows.first { $0.depth == 0 && $0.arranged?.widgetId == id && ($0.kind == .tiles || $0.targetKind == emptyKind) } }),
           !admits(place, item: item) { return rows }
        guard let lifted = lift(rows, item: item) else { return rows }
        var rows = lifted.rows
        var block = lifted.block
        block[0].arranged = Row.Arranged(item: item, widgetId: target.widgetId, placed: true)
        if block[0].widget != nil { block[0].kind = .card }
        // Into an icons or avatars widget: a tile among its tiles.
        if let at = rows.firstIndex(where: { $0.kind == .tiles && $0.arranged?.widgetId == target.widgetId && target.widgetId != nil }) {
            rows[at].tiles.insert(tile(block[0]), at: min(max(target.index, 0), rows[at].tiles.count))
            return rows
        }
        let drawn = rows.indices.filter { index in
            rows[index].depth == 0 && rows[index].arranged?.item != nil && rows[index].arranged?.widgetId == target.widgetId && rows[index].kind != .tiles
        }
        if drawn.isEmpty {
            // An empty widget's place takes the row in its stead; the recents
            // with nothing in them take it where they would start.
            if let target = target.widgetId, let empty = rows.firstIndex(where: { $0.id == emptyId(target) }) {
                let kind = rows[empty].targetId.flatMap(SidebarArrangement.WidgetKind.init(rawValue:)) ?? .list
                if kind != .list {
                    rows[empty] = tiles(target, kind: kind, [tile(block[0])])
                } else {
                    rows.replaceSubrange(empty...empty, with: block)
                }
                return rows
            }
            guard target.widgetId == nil else { return lifted.original }
            let end = rows.firstIndex { $0.id == "direct:projects" || $0.id == "arrangement:gap:below" } ?? rows.count
            let gap = gap("recents")
            rows.insert(contentsOf: (rows.isEmpty || end == 0 ? [] : [gap]) + block, at: end)
            return rows
        }
        let place = min(max(target.index, 0), drawn.count)
        var at: Int
        if place < drawn.count {
            at = drawn[place]
        } else {
            at = drawn[drawn.count - 1] + 1
            while at < rows.count, rows[at].depth > 0 { at += 1 }
        }
        rows.insert(contentsOf: block, at: at)
        return rows
    }

    /// `rows` without `item`'s block (or tile), and the block; an emptied
    /// widget leaves its empty place behind. Nil where `item` isn't drawn.
    private static func lift(_ rows: [Row], item: String) -> (rows: [Row], block: [Row], original: [Row])? {
        var rows = rows
        let original = rows
        if let index = rows.firstIndex(where: { $0.depth == 0 && $0.arranged?.item == item && $0.kind != .tiles }) {
            var end = index + 1
            while end < rows.count, rows[end].depth > 0 { end += 1 }
            let block = Array(rows[index..<end])
            rows.removeSubrange(index..<end)
            if let widgetId = block[0].arranged?.widgetId, !rows.contains(where: { $0.depth == 0 && $0.arranged?.widgetId == widgetId && $0.arranged?.item != nil }) {
                rows.insert(empty(widgetId, kind: .list), at: index)
            }
            return (rows, block, original)
        }
        for index in rows.indices where rows[index].kind == .tiles {
            guard let tile = rows[index].tiles.firstIndex(where: { $0.arranged?.item == item }) else { continue }
            let block = [rows[index].tiles.remove(at: tile)]
            if rows[index].tiles.isEmpty, let widgetId = rows[index].arranged?.widgetId {
                if rows[index].avatars {
                    // Emptied avatars go, with the gap before them.
                    rows.remove(at: index)
                    if index > 0, rows[index - 1].id == gap(widgetId).id { rows.remove(at: index - 1) }
                } else {
                    rows[index] = empty(widgetId, kind: .icons)
                }
            }
            return (rows, block, original)
        }
        return nil
    }

    /// The move that puts `item` where it is drawn in `rows` (after a carry
    /// set it down there): its widget, or the recents, after the nearest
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
        for row in rows where row.depth == 0 {
            if let item = row.arranged?.item, row.arranged?.placed == true { placed.insert(item) }
            for tile in row.tiles { if let item = tile.arranged?.item, tile.arranged?.placed == true { placed.insert(item) } }
        }
        return placed
    }
}
