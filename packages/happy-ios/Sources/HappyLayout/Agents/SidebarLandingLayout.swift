import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// Where an item carried over the new sidebar lands, and what says so
/// (desktop's `pinnedMeasure` and `pinnedAt`). The list is measured once,
/// as it stood when the item was lifted (`Rest`); the finger is then read
/// against that alone (`Aim`), never against rows a carry has moved, so
/// what it aims at stays still under it.
///
/// Among the widgets nothing moves until the item is let go: a line says
/// where it lands, and at the line's end stand the other forms it can be
/// pinned in (`Offered`), a small icon, a large avatar or the first icon
/// of a widget of its own. Up and down says where, moving onto a form says
/// as what. Two things part as an item passes: the recents' rows, for one
/// of them, and a grid of tiles, for one of its own. The middle of a
/// folder's row takes it in (`Metrics.edge`); above and below that it goes
/// before or after the folder.
public enum SidebarLandingLayout {
    public enum Metrics {
        /// The outer share of a folder's row, above and below, that lands
        /// beside it rather than in it (Kirill: 30, 40, 30).
        public static let edge: CGFloat = 0.3
        /// A landing line's thickness, and how far in from a card's sides it runs.
        public static let line: CGFloat = 3
        public static let lineInset: CGFloat = 12
        /// The forms offered: how tall and wide each stands, the room
        /// between two and around them all, and before them on the line.
        public static let formHeight: CGFloat = 52
        public static let iconWidth: CGFloat = 52
        public static let avatarWidth: CGFloat = 64
        public static let formGap: CGFloat = 4
        public static let formInset: CGFloat = 6
        public static let formLead: CGFloat = 8
        /// How far past its edge what the finger is on holds it: a grid,
        /// the forms, the widgets as a whole, and its own grid.
        public static let gridHold: CGFloat = 6
        public static let rowsHold: CGFloat = 8
        public static let formHold: CGFloat = 8
        public static let footHold: CGFloat = 10
        public static let ownHold: CGFloat = 4
        /// How far sideways a finger moves among the widgets before it can
        /// pick a form: drifting on the way up picks nothing.
        public static let sideways: CGFloat = 24
        /// On a form, how far up or down it goes before the line follows.
        public static let formReach: CGFloat = 28
        /// Two places at one height (a folder's end, and after the folder)
        /// part this far either side of it.
        public static let nested: CGFloat = 6
    }

    /// How the carried item is drawn, and what it is pinned as.
    public enum Shape: Equatable, Sendable {
        /// As it was lifted: a whole row, a card or its own tile.
        case whole
        /// A row, shortened to leave the forms in sight.
        case chip
        case icon, avatar
    }

    /// One thing the list draws, in the list's content, top first.
    public struct Shown: Equatable, Sendable {
        public enum Kind: Equatable, Sendable {
            /// An item's row, `box` spanning what nests under it. `folder`:
            /// it takes the carried item in, on its own row, `head` tall.
            case row(item: String, folder: Bool = false, head: CGFloat = 0)
            case tiles(items: [String], grid: SidebarTilesLayout.Grid = .icons)
            /// An empty widget's or folder's place; `icons`: it takes tiles.
            case empty(icons: Bool = false)
        }

        public var kind: Kind
        /// The widget or folder it stands in; nil: the recents.
        public var place: String?
        /// The widget whose card it is in; nil: the recents'.
        public var widget: String?
        public var box: CGRect
        /// Its place takes the carried item.
        public var admits: Bool

        /// Its own row, without what nests under it.
        var headed: CGRect {
            guard case .row(_, _, let head) = kind, head > 0 else { return box }
            return CGRect(x: box.minX, y: box.minY, width: box.width, height: head)
        }

        public init(kind: Kind, place: String?, widget: String?, box: CGRect, admits: Bool = true) {
            self.kind = kind
            self.place = place
            self.widget = widget
            self.box = box
            self.admits = admits
        }
    }

    /// Where the item goes when let go.
    public enum Landing: Equatable, Sendable {
        /// Where it stood.
        case home
        /// Among a place's items, without itself (0: first).
        case place(String?, index: Int)
        /// Last in the folder whose row stands as this item.
        case into(String)
        /// In a widget of its own, after another, first for nil. `chip`: a list.
        case apart(Shape, after: String?)
    }

    /// The forms offered at the line's end, and the one the finger is on.
    public struct Offered: Equatable, Sendable {
        public struct Form: Equatable, Sendable {
            public var shape: Shape
            /// It starts an icons widget of its own.
            public var apart: Bool
            public var frame: CGRect

            public init(shape: Shape, apart: Bool, frame: CGRect) {
                self.shape = shape
                self.apart = apart
                self.frame = frame
            }
        }

        public var frame: CGRect
        public var forms: [Form]
        public var over: Int?

        public init(frame: CGRect, forms: [Form], over: Int?) {
            self.frame = frame
            self.forms = forms
            self.over = over
        }
    }

    /// What a finger says where it is, in the list's content.
    public struct Aimed: Equatable, Sendable {
        public var landing: Landing
        public var shape: Shape
        /// The line where it lands, across a list or down between two tiles.
        public var line: CGRect?
        /// The folder's row or empty place it goes into, outlined.
        public var target: CGRect?
        public var offered: Offered?
        /// The rows or tiles around it part for it: it is shown landed.
        public var parts = false

        public init(landing: Landing, shape: Shape, line: CGRect? = nil, target: CGRect? = nil, offered: Offered? = nil, parts: Bool = false) {
            self.landing = landing
            self.shape = shape
            self.line = line
            self.target = target
            self.offered = offered
            self.parts = parts
        }
    }

    // MARK: Rest

    /// The list as it stood when the item was lifted, which every place it
    /// can land is read from.
    public struct Rest: Equatable, Sendable {
        struct Slot: Equatable, Sendable {
            /// Where the finger aims for it.
            var y: CGFloat
            var landing: Landing
            var line: CGRect?
            var target: CGRect?
            var shape: Shape = .chip
            /// Where a widget of its own goes from here, and its line.
            var after: String?
            var apart: CGRect?
        }

        struct Grid: Equatable, Sendable {
            var widget: String
            var shape: Shape
            var box: CGRect
            var tiles: [CGRect]
        }

        struct Form: Equatable, Sendable {
            var shape: Shape
            var apart: Bool
            var landing: Landing
            var line: CGRect?
            var target: CGRect?
        }

        struct Join: Equatable, Sendable {
            var item: String
            var box: CGRect
        }

        let item: String
        let width: CGFloat
        /// Its own grid, and which tile it is there.
        let own: Grid?
        let ownIndex: Int
        let slots: [Slot]
        let grids: [Grid]
        let forms: [Form]
        /// Below this it is among the recents.
        let foot: CGFloat
        let recents: [Slot]
        /// The recents' rows part for it: it is one of them.
        let parts: Bool
        let below: [Shown]
        let joins: [Join]
        let scale: CGFloat

        /// `shown`: what the list draws, the carried `item` where it stood.
        /// `cardGap`: between two cards. `canAdd`: there is room for another
        /// widget. `row`: it is a whole row anywhere, a split or a folder.
        public init(item: String, shown: [Shown], width: CGFloat, side: CGFloat = GroupedSidebarMetrics.side, cardGap: CGFloat = GroupedSidebarMetrics.cardGap,
                    canAdd: Bool = true, row: Bool = false, scale: CGFloat = 3) {
            typealias M = Metrics
            self.item = item
            self.width = width
            self.scale = scale
            func across(_ y: CGFloat) -> CGRect {
                CGRect(x: side + M.lineInset, y: y - M.line / 2, width: max(0, width - 2 * (side + M.lineInset)), height: M.line)
            }

            // A carried folder's items go with it.
            var shown = shown
            for entry in shown where entry.place == item {
                if let at = shown.firstIndex(where: { Self.holds($0, item) }) { shown[at].box = shown[at].box.union(entry.box) }
            }
            shown.removeAll { $0.place == item }

            // The widgets, each with what it draws, and the recents after them.
            var widgets: [(id: String, box: CGRect, shown: [Shown])] = []
            var below: [Shown] = []
            for entry in shown {
                guard let id = entry.widget else { below.append(entry); continue }
                if let last = widgets.indices.last, widgets[last].id == id {
                    widgets[last].box = widgets[last].box.union(entry.box)
                    widgets[last].shown.append(entry)
                } else {
                    widgets.append((id, entry.box, [entry]))
                }
            }
            self.below = below

            func holds(_ entry: Shown) -> Bool { Self.holds(entry, item) }

            /// The places between a card's rows, each folder's among them.
            func slots(_ entries: [Shown], end: CGFloat, after widget: String?, before: String?, box: CGRect) -> [Slot] {
                var slots: [Slot] = []
                var places: [String?] = []
                for entry in entries where !places.contains(entry.place) { places.append(entry.place) }
                for place in places {
                    let own = entries.indices.filter { entries[$0].place == place }
                    guard let first = own.first, entries[first].admits || own.contains(where: { holds(entries[$0]) }) else { continue }
                    let folder = place != widget
                    if own.count == 1, case .empty(let icons) = entries[first].kind {
                        slots.append(Slot(y: entries[first].box.midY, landing: .place(place, index: 0), target: entries[first].box, shape: icons ? .icon : .chip,
                                          after: widget, apart: across(box.maxY + SidebarTilesLayout.gap / 2)))
                        continue
                    }
                    let carried = own.first { holds(entries[$0]) }
                    let others = own.filter { $0 != carried }
                    for index in 0...others.count {
                        let above = index > 0 ? others[index - 1] : nil, under = index < others.count ? others[index] : nil
                        let isFirst = index == 0 && !folder
                        let apart = across(isFirst ? box.minY - SidebarTilesLayout.gap / 2 : box.maxY + SidebarTilesLayout.gap / 2)
                        let after = isFirst ? before : widget
                        if let carried, above.map({ $0 < carried }) ?? true, under.map({ carried < $0 }) ?? true {
                            slots.append(Slot(y: entries[carried].headed.midY, landing: .home, after: after, apart: apart))
                            continue
                        }
                        // Over the row under it, or at the end of what the place draws.
                        var y = under.map { entries[$0].box.minY } ?? (folder ? above.map { entries[$0].box.maxY } ?? end : end)
                        let line = across(y)
                        if folder, under == nil { y -= M.nested }
                        if !folder, let last = under ?? entries.indices.last.map({ $0 + 1 }), last > 0, entries[last - 1].place != place { y += M.nested }
                        slots.append(Slot(y: y, landing: .place(place, index: index), line: line, after: after, apart: apart))
                    }
                }
                return slots
            }

            let end = widgets.last?.box.maxY
            let next = below.first?.box.minY
            let gap = end.map { max(0, (next ?? $0 + cardGap) - $0) } ?? 0
            // Below every widget, where one that isn't there yet goes.
            let last = across(end.map { $0 + min(gap, cardGap) / 2 } ?? (next.map { max(M.line, $0 - SidebarTilesLayout.gap / 2) } ?? M.line))
            foot = end.map { $0 + gap / 2 } ?? next.map { $0 + SidebarTilesLayout.gap / 2 } ?? cardGap

            var rows: [Slot] = [], grids: [Grid] = [], own: Grid?, ownIndex = 0
            var lists = false
            for (at, widget) in widgets.enumerated() {
                let first = widget.shown[0]
                switch first.kind {
                case .tiles(let items, let grid):
                    let frames = SidebarTilesLayout.frames(count: items.count, box: first.box, scale: scale, grid: grid)
                    let made = Grid(widget: widget.id, shape: grid == .avatars ? .avatar : .icon, box: first.box, tiles: frames)
                    if let index = items.firstIndex(of: item) {
                        own = made
                        ownIndex = index
                    } else if first.admits, !row, !items.isEmpty {
                        grids.append(made)
                    }
                case .empty(icons: true):
                    if first.admits, !row { rows += slots(widget.shown, end: widget.box.maxY, after: widget.id, before: at > 0 ? widgets[at - 1].id : nil, box: widget.box) }
                case .empty, .row:
                    lists = true
                    rows += slots(widget.shown, end: widget.box.maxY, after: widget.id, before: at > 0 ? widgets[at - 1].id : nil, box: widget.box)
                }
            }
            if !lists, canAdd {
                rows.append(Slot(y: last.midY, landing: .apart(.chip, after: widgets.last?.id), line: last, after: widgets.last?.id, apart: last))
            }
            self.own = own
            self.ownIndex = ownIndex
            self.slots = rows
            self.grids = grids

            // What it can be pinned as that it isn't, and an icon apart from
            // the others once there are some, unless it stands alone already.
            var forms: [Form] = []
            func form(_ shape: Shape, _ kind: SidebarTilesLayout.Grid) -> Form? {
                let widget = widgets.first {
                    switch $0.shown[0].kind {
                    case .tiles(_, let grid): grid == kind
                    case .empty(let icons): icons && kind == .icons
                    case .row: false
                    }
                }
                guard let widget else { return canAdd ? Form(shape: shape, apart: false, landing: .apart(shape, after: widgets.last?.id), line: last) : nil }
                guard widget.shown[0].admits else { return nil }
                guard case .tiles(let items, _) = widget.shown[0].kind else {
                    return Form(shape: shape, apart: false, landing: .place(widget.id, index: 0), target: widget.box)
                }
                let frames = SidebarTilesLayout.frames(count: items.count, box: widget.box, scale: scale, grid: kind)
                return Form(shape: shape, apart: false, landing: .place(widget.id, index: items.count), line: SidebarLandingLayout.line(frames, at: items.count))
            }
            if !row {
                if own?.shape != .icon, let icon = form(.icon, .icons) { forms.append(icon) }
                if own?.shape != .avatar, let avatar = form(.avatar, .avatars) { forms.append(avatar) }
                let icons = widgets.contains { if case .tiles(_, .icons) = $0.shown[0].kind { true } else { false } }
                if canAdd, icons, !(own?.shape == .icon && own?.tiles.count == 1) {
                    forms.append(Form(shape: .icon, apart: true, landing: .apart(.icon, after: nil)))
                }
            }
            self.forms = rows.isEmpty ? [] : forms

            let recent = slots(below, end: below.map(\.box.maxY).max() ?? 0, after: nil, before: nil, box: .zero)
            recents = recent.isEmpty ? [Slot(y: foot + cardGap, landing: .place(nil, index: 0), line: across(foot + cardGap / 2))] : recent
            // Alone in a folder, it leaves the folder's empty place behind: nothing parts then.
            let home = below.first(where: holds)
            parts = home.map { home in home.place == nil || below.contains { $0.place == home.place && $0 != home } } ?? false

            let holder = shown.first(where: holds)?.place
            joins = shown.compactMap { entry in
                guard !row, case .row(let folder, true, _) = entry.kind, folder != item, folder != holder else { return nil }
                return Join(item: folder, box: entry.headed)
            }
        }

        static func holds(_ entry: Shown, _ item: String) -> Bool {
            switch entry.kind {
            case .row(let shown, _, _): shown == item
            case .tiles(let items, _): items.contains(item)
            case .empty: false
            }
        }

        /// The forms' frames beside a line at `y`, against the cards' far side.
        func offered(at y: CGFloat, over: Int?) -> Offered? {
            typealias M = Metrics
            guard !forms.isEmpty else { return nil }
            func wide(_ form: Form) -> CGFloat { form.shape == .avatar ? M.avatarWidth : M.iconWidth }
            let inner = forms.map(wide).reduce(0, +) + CGFloat(forms.count - 1) * M.formGap
            let size = CGSize(width: inner + 2 * M.formInset, height: M.formHeight + 2 * M.formInset)
            let frame = CGRect(x: width - GroupedSidebarMetrics.side - size.width, y: y - size.height / 2, width: size.width, height: size.height)
            var x = frame.minX + M.formInset
            return Offered(frame: frame, forms: forms.map { form in
                defer { x += wide(form) + M.formGap }
                return .init(shape: form.shape, apart: form.apart, frame: CGRect(x: x, y: frame.minY + M.formInset, width: wide(form), height: M.formHeight))
            }, over: over)
        }
    }

    /// The line down before tile `at` of `tiles`, or after the last.
    static func line(_ tiles: [CGRect], at index: Int) -> CGRect? {
        guard let tile = index > 0 ? tiles[index - 1] : tiles.first else { return nil }
        // At the head of a line below the first, it stands there, not after the one above.
        let head = index > 0 && index < tiles.count && tiles[index].minY > tile.minY
        let beside = head ? tiles[index] : tile
        let x = index > 0 && !head ? beside.maxX + SidebarTilesLayout.gap / 2 : beside.minX - SidebarTilesLayout.gap / 2
        return CGRect(x: x - Metrics.line / 2, y: beside.minY + 6, width: Metrics.line, height: beside.height - 12)
    }

    // MARK: Aim

    /// Whether the finger has slowed down enough to mean the place it is
    /// over: it stayed within `reach` for `dwell` seconds.
    public struct Rests: Equatable, Sendable {
        public static let reach: CGFloat = 10
        public static let dwell: Double = 0.14
        private var at: CGPoint?
        private var since: Double = 0

        public init() {}

        /// The finger is at `point`, at `time` in seconds.
        public mutating func move(to point: CGPoint, at time: Double) {
            if let at, hypot(point.x - at.x, point.y - at.y) <= Self.reach { return }
            at = point
            since = time
        }

        /// What is under it moved instead: it starts over.
        public mutating func start(at time: Double) { since = time }

        public func rests(at time: Double) -> Bool { at != nil && time - since >= Self.dwell }
    }

    /// Where the finger has the item now, and what it was on, which holds it
    /// a little past its edge.
    ///
    /// Where it lands is said at once. What is in the hand is calmer: off
    /// its own place it shrinks once, and only a finger that rests turns it
    /// into what the place under it draws, or brings the forms out.
    public struct Aim: Equatable, Sendable {
        enum Zone: Equatable, Sendable { case own, grid, rows, below }

        public let rest: Rest
        private var zone: Zone?
        /// Where the finger came in among the widgets, until it moves sideways.
        private var came: CGFloat?
        private var over: Int?
        private var slot: Int?
        /// Where the parted recents or its own grid have it.
        private var parted: SidebarDropLayout.Drop?
        private var ownIndex: Int
        private var shape: Shape = .whole
        /// The forms are out: the finger rested among the widgets' rows.
        private var offers = false

        public init(rest: Rest) {
            self.rest = rest
            ownIndex = rest.ownIndex
            zone = rest.own == nil ? nil : .own
        }

        /// What it is in the hand on its way anywhere: small, and still itself.
        private var small: Shape { rest.own.map { $0.shape } ?? .chip }

        /// Reads the finger, at `x`, with the carried picture's middle at
        /// `y`, both in the list's content; `rests`: it has slowed down there.
        public mutating func at(x: CGFloat, y: CGFloat, rests: Bool = true) -> Aimed {
            let picked = over != nil
            var aimed = read(x: x, y: y, rests: rests)
            if rests || over != nil {
                shape = aimed.shape
            } else if picked || shape == .whole && aimed.shape != .whole {
                shape = small
            }
            aimed.shape = shape
            return aimed
        }

        private mutating func read(x: CGFloat, y: CGFloat, rests: Bool) -> Aimed {
            typealias M = Metrics
            if let own = rest.own {
                // It holds it a little past its edge, and as long as nothing else is nearer.
                let hold = zone == .own ? M.ownHold : -M.ownHold
                let far = max(0, own.box.minY - hold - y, y - own.box.maxY - hold)
                let others = (rest.slots.map { abs($0.y - y) } + rest.grids.map { max(0, $0.box.minY - y, y - $0.box.maxY) }).min() ?? .infinity
                if far == 0 || y <= rest.foot && far < others {
                    enter(.own)
                    let others = own.tiles.enumerated().filter { $0.offset != ownIndex }.map(\.element)
                    ownIndex = SidebarTilesLayout.place(center: CGPoint(x: x, y: y), frames: others)
                    return Aimed(landing: ownIndex == rest.ownIndex ? .home : .place(own.widget, index: ownIndex), shape: .whole, parts: true)
                }
                ownIndex = rest.ownIndex
            }
            let among = zone == .grid || zone == .rows
            if y > rest.foot + (among ? M.footHold : 0) { return below(y: y) }
            return pinned(x: x, y: y, among: among, rests: rests)
        }

        private mutating func enter(_ next: Zone) {
            if next == .own || next == .below { (came, over, slot, offers) = (nil, nil, nil, false) }
            if next != .below { parted = nil }
            zone = next
        }

        private func join(y: CGFloat, in joins: [Rest.Join]) -> Rest.Join? {
            joins.first { y >= $0.box.minY + $0.box.height * Metrics.edge && y <= $0.box.maxY - $0.box.height * Metrics.edge }
        }

        private static func nearest<T>(_ list: [T], _ far: (T) -> CGFloat) -> (index: Int, far: CGFloat)? {
            var best: (index: Int, far: CGFloat)?
            for (index, entry) in list.enumerated() {
                let distance = far(entry)
                if best.map({ distance < $0.far }) ?? true { best = (index, distance) }
            }
            return best
        }

        /// Among the recents: parting for one of them, else a line.
        private mutating func below(y: CGFloat) -> Aimed {
            enter(.below)
            guard rest.parts else {
                if let join = join(y: y, in: rest.joins.filter { $0.box.minY >= rest.foot }) {
                    return Aimed(landing: .into(join.item), shape: .chip, target: join.box)
                }
                guard let at = Self.nearest(rest.recents, { abs($0.y - y) }) else { return Aimed(landing: .home, shape: .chip) }
                let slot = rest.recents[at.index]
                return Aimed(landing: slot.landing, shape: .chip, line: slot.line, target: slot.target)
            }
            let shown = parting()
            // The rows hold as they are while it is over the middle of a folder's.
            if let entry = shown.first(where: { entry in
                guard entry.admits, case .row(let item, true, _) = entry.kind, rest.joins.contains(where: { $0.item == item }) else { return false }
                return join(y: y, in: [.init(item: item, box: entry.headed)]) != nil
            }), case .row(let item, _, _) = entry.kind {
                return Aimed(landing: .into(item), shape: .whole, target: entry.headed, parts: true)
            }
            if let entry = shown.first(where: { if case .empty = $0.kind { $0.admits && $0.box.minY <= y && $0.box.maxY >= y } else { false } }) {
                return Aimed(landing: .place(entry.place, index: 0), shape: .whole, target: entry.box, parts: true)
            }
            let drop = SidebarDropLayout.drop(center: CGPoint(x: 0, y: y), item: rest.item, shown: shown.filter { entry in
                if case .empty = entry.kind { return false }
                return entry.admits || Rest.holds(entry, rest.item)
            }.map { entry in
                guard case .row(let item, _, _) = entry.kind else { return .init(kind: .empty, place: entry.place, box: entry.box) }
                return .init(kind: .row(item: item), place: entry.place, box: entry.box)
            }, scale: rest.scale)
            parted = drop
            return Aimed(landing: drop == home ? .home : drop.map { .place($0.place, index: $0.index) } ?? .home, shape: .whole, parts: true)
        }

        /// Where it stood among the recents.
        private var home: SidebarDropLayout.Drop? {
            guard let at = rest.below.firstIndex(where: { Rest.holds($0, rest.item) }) else { return nil }
            let place = rest.below[at].place
            return .init(place: place, index: rest.below[..<at].filter { $0.place == place }.count)
        }

        /// The place it stands parted in, for what draws the rows: nil
        /// where they stand as they did.
        public var standing: (place: String?, index: Int)? {
            if zone == .own, let own = rest.own, ownIndex != rest.ownIndex { return (own.widget, ownIndex) }
            guard zone == .below, let parted, parted != home else { return nil }
            return (parted.place, parted.index)
        }

        /// The recents as they stand parted around it now.
        private func parting() -> [Shown] {
            guard let from = rest.below.firstIndex(where: { Rest.holds($0, rest.item) }) else { return rest.below }
            guard let parted, parted != home else { return rest.below }
            var rows = rest.below
            var moved = rows.remove(at: from)
            let peers = rows.indices.filter { rows[$0].place == parted.place }
            let to: Int
            if parted.index < peers.count {
                to = peers[parted.index]
            } else if let last = peers.last {
                // Past what stands in a folder there, one level in.
                var end = last + 1
                while parted.place == nil, end < rows.count, rows[end].place != nil { end += 1 }
                to = end
            } else {
                to = from
            }
            moved.place = parted.place
            rows.insert(moved, at: to)
            var y = rest.below[0].box.minY
            for index in rows.indices {
                rows[index].box.origin.y = y
                y += rows[index].box.height
            }
            return rows
        }

        /// Among the widgets: over a grid, beside its tiles; else at the
        /// nearest place between rows, or on a form offered there.
        private mutating func pinned(x: CGFloat, y: CGFloat, among: Bool, rests: Bool) -> Aimed {
            typealias M = Metrics
            // Drifting sideways on the way here picks nothing.
            if !among { came = x } else if let from = came, abs(x - from) >= M.sideways { came = nil }
            // What it is on already holds a little past its edge.
            let hold = zone == .grid ? M.gridHold : zone == .rows ? -M.rowsHold : 0
            enter(zone == .grid ? .grid : .rows)
            let row = Self.nearest(rest.slots) { abs($0.y - y) }
            if let at = Self.nearest(rest.grids, { max(0, $0.box.minY - hold - y, y - $0.box.maxY - hold) }), row.map({ at.far < $0.far }) ?? true {
                zone = .grid
                (over, slot, offers) = (nil, nil, false)
                let grid = rest.grids[at.index]
                let index = SidebarTilesLayout.place(center: CGPoint(x: x, y: min(max(y, grid.box.minY), grid.box.maxY)), frames: grid.tiles)
                return Aimed(landing: .place(grid.widget, index: index), shape: grid.shape, line: SidebarLandingLayout.line(grid.tiles, at: index))
            }
            zone = .rows
            if rests { offers = true }
            guard let row else { return Aimed(landing: .home, shape: .whole) }
            pick(x: x)
            // On a form, up and down still says where, but takes a longer reach.
            if over == nil || slot.map({ abs(rest.slots[$0].y - y) > M.formReach }) ?? true { slot = row.index }
            let at = rest.slots[slot ?? row.index]
            let offered = offers ? rest.offered(at: at.line?.midY ?? at.y, over: over) : nil
            // The line ends where the forms begin.
            func beside(_ line: CGRect?) -> CGRect? {
                guard var line, let offered, line.width > line.height else { return line }
                line.size.width = max(0, offered.frame.minX - M.formLead - line.minX)
                return line
            }
            if let over {
                let form = rest.forms[over]
                guard form.apart else { return Aimed(landing: form.landing, shape: form.shape, line: beside(form.line), target: form.target, offered: offered) }
                return Aimed(landing: .apart(form.shape, after: at.after), shape: form.shape, line: beside(at.apart), offered: offered)
            }
            if let join = join(y: y, in: rest.joins.filter { $0.box.maxY <= rest.foot }) {
                return Aimed(landing: .into(join.item), shape: .chip, target: join.box, offered: offered)
            }
            return Aimed(landing: at.landing, shape: at.shape, line: beside(at.line), target: at.target, offered: offered)
        }

        /// Which form the finger is on, if it means one.
        private mutating func pick(x: CGFloat) {
            typealias M = Metrics
            guard offers, came == nil, let offered = rest.offered(at: 0, over: nil), x >= offered.frame.minX - (over == nil ? 0 : M.formHold) else { return over = nil }
            if let over, x >= offered.forms[over].frame.minX - M.formHold, x <= offered.forms[over].frame.maxX + M.formHold { return }
            over = Self.nearest(offered.forms) { max(0, $0.frame.minX - x, x - $0.frame.maxX) }?.index
        }
    }

    // MARK: Widgets

    /// The small handle over a widget that carries it whole, just above its
    /// card, and how far around it a finger takes it.
    public static let handleSize = CGSize(width: 28, height: 4)
    public static func handle(over box: CGRect) -> CGRect {
        CGRect(x: box.midX - handleSize.width / 2, y: box.minY - SidebarTilesLayout.gap / 2 - handleSize.height / 2, width: handleSize.width, height: handleSize.height)
    }
    public static func handleReach(over box: CGRect) -> CGRect { handle(over: box).insetBy(dx: -22, dy: -10) }

    /// A whole widget carried by its handle: the others hold still, and a
    /// line between two of them says where it lands.
    public struct Widgets: Equatable, Sendable {
        /// Between the others, by where the carried one's middle is nearest.
        let slots: [(y: CGFloat, after: String?, line: CGRect?)]

        /// `boxes`: every widget's, top first. `below`: where the recents begin.
        public init(carried: String, boxes: [(id: String, box: CGRect)], below: CGFloat?, width: CGFloat, side: CGFloat = GroupedSidebarMetrics.side, cardGap: CGFloat = GroupedSidebarMetrics.cardGap) {
            typealias M = Metrics
            var slots: [(y: CGFloat, after: String?, line: CGRect?)] = []
            for (at, widget) in boxes.enumerated() {
                // Before the first, and after each: next to itself is where it stands.
                func add(_ after: String?, _ y: CGFloat) {
                    slots.append((y, after, CGRect(x: side + M.lineInset, y: y - M.line / 2, width: max(0, width - 2 * (side + M.lineInset)), height: M.line)))
                }
                if widget.id == carried {
                    slots.append((widget.box.midY, at > 0 ? boxes[at - 1].id : nil, nil))
                    continue
                }
                if at == 0 { add(nil, max(M.line / 2, widget.box.minY - SidebarTilesLayout.gap / 2)) }
                if at + 1 < boxes.count, boxes[at + 1].id == carried { continue }
                let next = at + 1 < boxes.count ? boxes[at + 1].box.minY : below ?? widget.box.maxY + cardGap
                add(widget.id, (widget.box.maxY + next) / 2)
            }
            self.slots = slots
        }

        public static func == (left: Widgets, right: Widgets) -> Bool {
            left.slots.elementsEqual(right.slots) { $0.y == $1.y && $0.after == $1.after && $0.line == $1.line }
        }

        /// The widget it lands after, first for nil, with its middle at `y`,
        /// and the line that says so; none where it stands already.
        public func at(y: CGFloat) -> (after: String?, line: CGRect?) {
            guard let best = slots.min(by: { abs($0.y - y) < abs($1.y - y) }) else { return (nil, nil) }
            return (best.after, best.line)
        }
    }
}
