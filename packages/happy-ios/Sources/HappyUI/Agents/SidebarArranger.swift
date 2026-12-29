#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit
import UltraView

/// Carries the new sidebar's items and widgets under a finger. The list is
/// measured once, as one lifts (`SidebarLandingLayout.Rest`), and the finger
/// is read against that alone: its rows move only where they part for one of
/// their own, so nothing it aims at slips away. A line and the forms at its
/// end say where it lands (`SidebarLandingView`), its picture goes from one
/// form to the next without a cut (`SidebarCarryMotion`), and let go it
/// glides to the very frame the list gives it, which it then hands over to.
///
/// The rows it was let go among stay until home's have it there too, so
/// nothing moves once it lands.
@MainActor
final class SidebarArranger: NSObject, UIGestureRecognizerDelegate {
    private unowned let list: SidebarList
    private let marks = SidebarLandingView()

    init(_ list: SidebarList) {
        self.list = list
        super.init()
    }

    // MARK: State

    /// What a finger holds still, which lifts once it moves.
    private enum Held {
        case row(SidebarItemView)
        case tile(SidebarTilesView, Int)
        case card(UIView, Row)
    }

    private enum Kind { case row, tile, card, widget }

    /// Where it was let go: the rows that have it there.
    private struct Landing {
        var rows: [Row]
        var change: SidebarArrangementRows.Change?
        let since = CACurrentMediaTime()
        /// When the list showed them; nil until it does.
        var shown: CFTimeInterval?
        /// The picture has been given what it lands as.
        var drawn = false
        /// It went out of sight, into a folded folder.
        var fades = false
        /// It lands elsewhere than the rows had it last.
        var crosses = false
    }

    private final class Carry {
        let kind: Kind
        /// The item carried; nil for a whole widget, which `widgetId` names.
        let item: String?
        let widgetId: String?
        let row: Row?
        /// The rows as they were when it lifted, and those that went with it.
        let lifted: [Row]
        let hidden: Set<String>
        let picture: SidebarCarryView
        let grip: SidebarCarryPose.Lifted
        var motion: SidebarCarryMotion
        var finger: CGPoint
        var aim: SidebarLandingLayout.Aim?
        var aimed: SidebarLandingLayout.Aimed?
        /// Whether the finger has slowed down where it is.
        var rest = SidebarLandingLayout.Rests()
        var rested = false
        var parted: SidebarArrangementRows.Target?
        var widgets: SidebarLandingLayout.Widgets?
        var after: String?
        var landing: Landing?
        var link: CADisplayLink?
        var ticked: CFTimeInterval = 0
        let width: CGFloat

        @MainActor init(kind: Kind, item: String?, widgetId: String?, row: Row?, lifted: [Row], hidden: Set<String>, picture: SidebarCarryView, grip: SidebarCarryPose.Lifted, width: CGFloat) {
            self.kind = kind
            self.item = item
            self.widgetId = widgetId
            self.row = row
            self.lifted = lifted
            self.hidden = hidden
            self.picture = picture
            self.grip = grip
            self.width = width
            finger = CGPoint(x: grip.box.minX + grip.grab.x, y: grip.box.minY + grip.grab.y)
            motion = SidebarCarryMotion(SidebarArranger.whole(grip, at: grip.box))
        }
    }

    /// What was let go, drawn until home's rows have it too.
    private struct Kept {
        var rows: [Row]
        var change: SidebarArrangementRows.Change
    }

    private var held: (what: Held, start: CGPoint)?
    /// The picture of what is held, made while the finger holds still, so
    /// that lifting it costs no frame of the finger's way.
    private var ready: Ready?
    private var readying: Task<Void, Never>?

    private struct Ready {
        let row: Row
        let picture: SidebarCarryView
        /// How wide its title is as a short row.
        let title: CGFloat
    }
    private var carry: Carry?
    private var kept: Kept?
    private var keeping: Task<Void, Never>?

    /// A finger has something in the air, or it is on its way down.
    var isCarrying: Bool { carry != nil }
    var isBusy: Bool { carry != nil }

    /// A finger has been down long enough to hold something.
    var isHeld: Bool { [arrangeHold, handleHold].contains { $0.state == .began || $0.state == .changed } }

    /// Whether `rows` from home wait: something is carried, or was let go
    /// and they don't have it there yet.
    func holds(_ rows: [Row]) -> Bool {
        if carry != nil { return true }
        guard let kept, !Self.agree(rows, kept) else {
            forget()
            return false
        }
        return true
    }

    private func forget() {
        kept = nil
        keeping?.cancel()
        keeping = nil
    }

    /// Whether `rows` have what was let go where it was let go.
    private static func agree(_ rows: [Row], _ kept: Kept) -> Bool {
        let now = SidebarArrangementRows.places(rows), wanted = SidebarArrangementRows.places(kept.rows)
        switch kept.change {
        case .item(let item, _, _), .apart(let item, _, _, _):
            let at = now.firstIndex { $0.items.contains(item) }
            guard at == wanted.firstIndex(where: { $0.items.contains(item) }) else { return false }
            guard let at, now[at].items != wanted[at].items else { return true }
            // Others may have come to the recents meanwhile.
            func above(_ items: [String]) -> String? { items.firstIndex(of: item).flatMap { $0 > 0 ? items[$0 - 1] : nil } }
            return now[at].widgetId == nil && above(now[at].items) == above(wanted[at].items)
        case .widget:
            func pinned(_ places: [(widgetId: String?, items: [String])]) -> [[String]] {
                places.filter { place in place.widgetId.map { !SidebarArrangement.isFolder($0) } ?? false }.map(\.items)
            }
            return pinned(now) == pinned(wanted)
        }
    }

    // MARK: Holding

    /// Follows the finger from the list itself: the row's own view may go
    /// while it is carried, and its own recognizer with it.
    private(set) lazy var arrangeHold: UILongPressGestureRecognizer = {
        let hold = UILongPressGestureRecognizer(target: self, action: #selector(followed(_:)))
        hold.minimumPressDuration = 0.5
        hold.cancelsTouchesInView = false
        hold.delegate = PressRecognizer.simultaneous
        return hold
    }()

    /// A widget's handle lifts it sooner: there is nothing else to hold there.
    private(set) lazy var handleHold: UILongPressGestureRecognizer = {
        let hold = UILongPressGestureRecognizer(target: self, action: #selector(handled(_:)))
        hold.minimumPressDuration = 0.18
        hold.cancelsTouchesInView = false
        hold.delegate = self
        return hold
    }()

    func attach() {
        list.addGestureRecognizer(arrangeHold)
        list.addGestureRecognizer(handleHold)
        list.addSubview(marks)
    }

    func hold(_ view: SidebarItemView, at point: CGPoint) { hold(.row(view), at: point) }
    func hold(_ view: SidebarTilesView, tile index: Int, at point: CGPoint) { hold(.tile(view, index), at: point) }
    func hold(_ view: UIView, row: Row, at point: CGPoint) { hold(.card(view, row), at: point) }

    private func hold(_ what: Held, at point: CGPoint) {
        release()
        held = (what, point)
        // Once the hold itself has shown.
        readying = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(50))
            guard let self, !Task.isCancelled, carry == nil, held != nil else { return }
            ready = make(what)
            guard let ready else { return }
            // Drawn, unseen, so that it is there when it lifts.
            ready.picture.alpha = 0.01
            list.addSubview(ready.picture)
        }
    }

    /// Nothing is held any more.
    private func release() {
        held = nil
        readying?.cancel()
        readying = nil
        if let ready, ready.picture !== carry?.picture { ready.picture.removeFromSuperview() }
        ready = nil
    }

    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        list.onArrange != nil && list.hold == nil && carry == nil && widget(at: touch.location(in: list)) != nil
    }

    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }

    @objc private func followed(_ gesture: UILongPressGestureRecognizer) {
        follow(gesture.state, at: gesture.location(in: list))
    }

    /// The finger that holds an item, at `point` in the list's view.
    func follow(_ state: UIGestureRecognizer.State, at point: CGPoint) {
        guard list.onArrange != nil else { return }
        switch state {
        case .changed:
            if carry == nil { lift(at: point) }
            if carry?.kind != .widget { move(to: point) }
        case .ended, .cancelled, .failed:
            release()
            if carry?.kind != .widget { letGo(cancelled: state != .ended) }
        default:
            break
        }
    }

    @objc private func handled(_ gesture: UILongPressGestureRecognizer) {
        followHandle(gesture.state, at: gesture.location(in: list))
    }

    /// The finger that holds a widget by its handle.
    func followHandle(_ state: UIGestureRecognizer.State, at point: CGPoint) {
        guard list.onArrange != nil else { return }
        switch state {
        case .began:
            if let id = widget(at: point) { lift(widget: id, at: point) }
        case .changed:
            if carry?.kind == .widget { move(to: point) }
        case .ended, .cancelled, .failed:
            if carry?.kind == .widget { letGo(cancelled: state != .ended) }
        default:
            break
        }
    }

    private func move(to point: CGPoint) {
        guard let carry, carry.landing == nil else { return }
        carry.finger = point
        let now = CACurrentMediaTime()
        carry.rest.move(to: point, at: now)
        carry.rested = carry.rest.rests(at: now)
        follow()
    }

    // MARK: Tests

    /// The picture in the hand, and what says where it lands.
    var picture: UIView? { carry?.picture }
    var aimed: SidebarLandingLayout.Aimed? { carry?.aimed }

    // MARK: Lifting

    private func carries(_ row: Row) -> Bool { row.arranged?.item != nil && (row.depth == 0 || row.arranged?.folderId != nil) }

    /// What is held lifts once the finger has moved far enough.
    private func lift(at point: CGPoint) {
        guard carry == nil, let held, hypot(point.x - held.start.x, point.y - held.start.y) >= SidebarCarryLayout.liftDistance else { return }
        // The list may still be taking rows: then the next move lifts it.
        defer { if carry != nil { release() } }
        switch held.what {
        case .row(let view):
            guard view.window != nil, carries(view.row) else { return }
            view.pressed = false
            let card = view.box
            begin(.row, held.what, row: view.row, box: view.convert(card, to: list), radius: GroupedSidebarMetrics.cornerRadius(height: card.height), mark: Self.mark(view.row, view.frames, in: card), start: held.start)
        case .tile(let view, let index):
            guard view.window != nil, view.rows.indices.contains(index), carries(view.rows[index]), let tile = view.tile(at: index, in: list) else { return }
            tile.view.pressed = false
            begin(.tile, held.what, row: view.rows[index], box: tile.frame, radius: view.grid.radius, mark: Self.mark(tile.view, view.grid), start: held.start)
        case .card(let view, let row):
            guard view.window != nil, carries(row) else { return }
            // The top of a card, however tall, moves as easily as a row.
            let card = view.convert(view.bounds, to: list)
            let height = min(card.height, SidebarCarryLayout.cardPreview)
            let top = min(max(held.start.y - height / 2, card.minY), card.maxY - height)
            begin(.card, held.what, row: row, box: CGRect(x: card.minX, y: top, width: card.width, height: height), radius: GroupedSidebarMetrics.cornerRadius(height: height),
                  mark: Self.mark(card: height), start: held.start)
        }
    }

    private static func mark(_ tile: SidebarTileView, _ grid: SidebarTilesLayout.Grid) -> CGPoint {
        let mark = grid == .avatars ? SidebarTilesLayout.avatar(in: tile.bounds) : SidebarTilesLayout.mark(in: tile.bounds)
        return CGPoint(x: mark.midX, y: mark.midY)
    }

    private static func mark(card height: CGFloat) -> CGPoint { CGPoint(x: GroupedSidebarMetrics.endCenter, y: min(height, SidebarCarryPose.chipHeight) / 2) }

    /// The picture of what is held, as it rests.
    private func make(_ what: Held) -> Ready? {
        let row: Row, image: UIImage, mark: CGPoint
        switch what {
        case .row(let view):
            guard view.window != nil, carries(view.row) else { return nil }
            let card = view.box
            row = view.row
            mark = Self.mark(row, view.frames, in: card)
            view.layoutIfNeeded()
            image = UIGraphicsImageRenderer(size: card.size).image { context in
                context.cgContext.translateBy(x: -card.minX, y: -card.minY)
                view.layer.render(in: context.cgContext)
            }
        case .tile(let view, let index):
            guard view.window != nil, view.rows.indices.contains(index), carries(view.rows[index]), let tile = view.tile(at: index, in: list) else { return nil }
            row = view.rows[index]
            mark = Self.mark(tile.view, view.grid)
            image = tile.view.picture(scale: list.traitCollection.displayScale)
        case .card(let view, let held):
            guard view.window != nil, carries(held) else { return nil }
            let height = min(view.bounds.height, SidebarCarryLayout.cardPreview)
            row = held
            mark = Self.mark(card: height)
            image = UIGraphicsImageRenderer(size: CGSize(width: view.bounds.width, height: height)).image { _ in
                view.drawHierarchy(in: view.bounds, afterScreenUpdates: false)
            }
        }
        let picture = SidebarCarryView(image: image, mark: mark, row: row, images: list.images)
        let title = title(row)
        picture.setTitle(title)
        picture.show(SidebarCarryPose(center: CGPoint(x: list.bounds.midX, y: list.bounds.midY), size: image.size, radius: 0, mark: mark, whole: 1))
        return Ready(row: row, picture: picture, title: title.size.width)
    }

    private func begin(_ kind: Kind, _ what: Held, row: Row, box: CGRect, radius: CGFloat, mark: CGPoint, start: CGPoint) {
        guard let item = row.arranged?.item, let prepared = list.prepared, list.showsPrepared else { return }
        // Changed since it was made: made again.
        if ready?.row != row {
            ready?.picture.removeFromSuperview()
            ready = make(what)
        }
        guard let ready else { return }
        let picture = ready.picture
        picture.alpha = 1
        let grip = SidebarCarryPose.Lifted(box: box, grab: CGPoint(x: start.x - box.minX, y: start.y - box.minY), radius: radius, mark: mark, chip: ready.title, cut: row.kind == .split)
        // What nests under it goes with it.
        var hidden: Set<String> = [row.id]
        if kind != .tile, let at = list.rows.firstIndex(where: { $0.id == row.id }) {
            for nested in list.rows[(at + 1)...].prefix(while: { $0.depth > row.depth }) { hidden.insert(nested.id) }
        }
        let carry = Carry(kind: kind, item: item, widgetId: nil, row: row, lifted: list.rows, hidden: hidden, picture: picture, grip: grip, width: prepared.input.width)
        let whole = SidebarArrangement.isSplit(item) || SidebarArrangement.isFolder(item)
        carry.aim = .init(rest: .init(item: item, shown: shown(prepared, item: item), width: prepared.input.width, canAdd: list.admitsWidget, row: whole, scale: prepared.input.displayScale))
        self.start(carry)
    }

    /// A whole widget lifts, as a picture of its top.
    private func lift(widget id: String, at point: CGPoint) {
        guard let prepared = list.prepared, list.showsPrepared else { return }
        let widgets = Self.widgets(prepared)
        guard let widget = widgets.boxes.first(where: { $0.id == id }) else { return }
        let origin = origin
        let height = min(widget.box.height, SidebarCarryLayout.cardPreview)
        let box = CGRect(x: widget.box.minX + origin.x, y: widget.box.minY + origin.y, width: widget.box.width, height: height)
        let tiles = list.tilesViews.contains { widget.rows.contains($0.item.entry.row.id) }
        for view in list.mountedViews { view.pressed = false }
        let image = UIGraphicsImageRenderer(size: box.size).image { _ in
            for view in list.list.loadedItemViews {
                guard let row = Self.row(view), widget.rows.contains(row.id) else { continue }
                view.drawHierarchy(in: view.convert(view.bounds, to: list).offsetBy(dx: -box.minX, dy: -box.minY), afterScreenUpdates: true)
            }
        }
        let radius = tiles ? SidebarTilesLayout.radius : GroupedSidebarMetrics.cornerRadius(height: height)
        let picture = SidebarCarryView(image: image, mark: .zero, row: nil, images: nil)
        let grip = SidebarCarryPose.Lifted(box: box, grab: CGPoint(x: point.x - box.minX, y: point.y - box.minY), radius: radius, mark: .zero, chip: 0)
        let carry = Carry(kind: .widget, item: nil, widgetId: id, row: nil, lifted: list.rows, hidden: widget.rows, picture: picture, grip: grip, width: prepared.input.width)
        // It is aimed with what is in the hand, however tall the widget is.
        let boxes = widgets.boxes.map { widget -> (id: String, box: CGRect) in
            var box = widget.box
            if widget.id == id { box.size.height = min(box.height, height) }
            return (widget.id, box)
        }
        carry.widgets = .init(carried: id, boxes: boxes, below: widgets.below, width: prepared.input.width)
        carry.after = carry.widgets?.at(y: widget.box.minY + height / 2).after
        self.start(carry)
    }

    private func start(_ carry: Carry) {
        forget()
        list.leaveHold()
        self.carry = carry
        list.holdStill()
        marks.frame = list.bounds
        list.bringSubviewToFront(marks)
        list.addSubview(carry.picture)
        carry.picture.show(carry.motion.shown)
        Haptics.play(.lift)
        UIView.animate(withDuration: 0.2, delay: 0, options: [.curveEaseOut, .allowUserInteraction]) {
            carry.picture.transform = CGAffineTransform(scaleX: SidebarCarryLayout.liftScale, y: SidebarCarryLayout.liftScale)
            carry.picture.layer.shadowOpacity = SidebarCarryLayout.shadowOpacity
        }
        hide()
        let link = CADisplayLink(target: SidebarArrangerTicker(self), selector: #selector(SidebarArrangerTicker.tick(_:)))
        link.add(to: .main, forMode: .common)
        carry.link = link
    }

    // MARK: Following

    /// Where the list's content starts in the list's view.
    private var origin: CGPoint {
        let top = list.list.convert(CGPoint.zero, to: list)
        return CGPoint(x: top.x, y: top.y - list.contentOffsetY)
    }

    private var glides: Bool { !UIAccessibility.isReduceMotionEnabled }

    /// Reads the finger: where it lands, what says so, and its picture.
    private func follow() {
        guard let carry, carry.landing == nil else { return }
        let origin = origin
        // Its picture never leaves what the list shows, and aims from where it is.
        let frame = SidebarCarryLayout.frame(box: carry.grip.box, grab: carry.grip.grab.y, finger: carry.finger.y, top: list.contentInsets.top, bottom: list.bounds.height - list.contentInsets.bottom)
        let finger = CGPoint(x: carry.finger.x, y: frame.minY + carry.grip.grab.y)
        marks.ride(origin)
        if let widgets = carry.widgets {
            let (after, line) = widgets.at(y: frame.midY - origin.y)
            if after != carry.after { Haptics.play(.slot) }
            carry.after = after
            marks.show(.init(landing: .home, shape: .whole, line: line), row: nil, images: nil)
            carry.motion.go(SidebarCarryPose.held(carry.grip, shape: .whole, finger: finger, width: list.bounds.width), gliding: false)
            carry.picture.show(carry.motion.shown)
            return
        }
        guard var aim = carry.aim, let item = carry.item else { return }
        let aimed = aim.at(x: finger.x - origin.x, y: SidebarCarryPose.middle(carry.grip, finger: finger.y) - origin.y, rests: carry.rested)
        carry.aim = aim
        let was = carry.aimed
        carry.aimed = aimed
        if let was, was.landing != aimed.landing { Haptics.play(.slot) }
        // Only what parts for it moves; near the pins every row stands still.
        let target = aim.standing.map { SidebarArrangementRows.Target(widgetId: $0.place, index: $0.index) }
        if target != carry.parted {
            carry.parted = target
            list.put(target.map { SidebarArrangementRows.moved(carry.lifted, item: item, to: $0) } ?? carry.lifted)
        }
        marks.show(aimed, row: carry.row, images: list.images)
        let offered = aimed.offered.map { offered in
            SidebarLandingLayout.Offered(frame: offered.frame.offsetBy(dx: origin.x, dy: origin.y),
                                         forms: offered.forms.map { .init(shape: $0.shape, apart: $0.apart, frame: $0.frame.offsetBy(dx: origin.x, dy: origin.y)) }, over: offered.over)
        }
        let changed = was.map { was in
            was.shape != aimed.shape || was.offered?.over != aimed.offered?.over || (was.offered == nil) != (aimed.offered == nil)
                || aimed.offered?.over != nil && was.offered?.frame != aimed.offered?.frame
        } ?? true
        carry.motion.go(SidebarCarryPose.held(carry.grip, shape: aimed.shape, finger: finger, offered: offered, width: list.bounds.width), gliding: glides && changed)
        carry.picture.show(carry.motion.shown)
    }

    fileprivate func tick(_ link: CADisplayLink) {
        guard let carry, carry.link === link else { return link.invalidate() }
        let elapsed = CGFloat(carry.ticked == 0 ? 0 : min(link.timestamp - carry.ticked, 0.05))
        carry.ticked = link.timestamp
        if carry.landing != nil {
            // The list takes rows once they are measured, which it doesn't tell.
            shown()
            carry.motion.step(elapsed)
            return settle(carry)
        }
        // Turned or resized: the list it was measured on is gone.
        if let prepared = list.prepared, abs(prepared.input.width - carry.width) > 0.5 { return letGo(cancelled: true) }
        if list.scrollUnder(box: carry.grip.box, grab: carry.grip.grab.y, finger: carry.finger.y, elapsed: elapsed) {
            // The list goes by under it: it rests on nothing yet.
            carry.rest.start(at: CACurrentMediaTime())
            carry.rested = false
            follow()
        } else if !carry.rested, carry.rest.rests(at: CACurrentMediaTime()) {
            carry.rested = true
            follow()
        }
        marks.ride(origin)
        guard carry.motion.gliding else { return }
        carry.motion.step(elapsed)
        carry.picture.show(carry.motion.shown)
    }

    // MARK: Landing

    /// The finger let go: the rows have it where it lands at once, home is
    /// told, and its picture glides there. `cancelled`: it goes back.
    private func letGo(cancelled: Bool) {
        guard let carry, carry.landing == nil else { return }
        list.carriedAt = CACurrentMediaTime()
        let landed: (rows: [Row], change: SidebarArrangementRows.Change?)
        if cancelled {
            landed = (carry.lifted, nil)
        } else if let id = carry.widgetId {
            landed = SidebarArrangementRows.landed(carry.lifted, widget: id, after: carry.after)
        } else if let item = carry.item, let on = carry.aimed.flatMap({ Self.landing($0.landing) }) {
            landed = SidebarArrangementRows.landed(carry.lifted, item: item, on: on)
        } else {
            landed = (carry.lifted, nil)
        }
        carry.landing = Landing(rows: landed.rows, change: landed.change)
        carry.landing?.crosses = landed.rows != list.rows
        hide()
        marks.show(nil, row: nil, images: nil)
        Haptics.play(.drop)
        if let change = landed.change { list.onArrange?(change) }
        UIView.animate(withDuration: 0.25, delay: 0, options: [.curveEaseOut, .beginFromCurrentState]) {
            carry.picture.transform = .identity
            carry.picture.layer.shadowOpacity = 0
        }
        list.put(landed.rows)
        shown()
    }

    /// Where the finger had it, as the core's rows and store take it.
    private static func landing(_ landing: SidebarLandingLayout.Landing) -> SidebarArrangementRows.Landing? {
        switch landing {
        case .home: nil
        case .place(let place, let index): .place(.init(widgetId: place, index: index))
        case .into(let folder): SidebarArrangement.folderId(folder).map { .into(folderId: $0) }
        case .apart(let shape, let after):
            .apart(kind: shape == .icon ? .icons : shape == .avatar ? .avatars : .list, after: after, widgetId: SidebarArrangementStore.localWidgetId())
        }
    }

    /// The list took the rows last worked out.
    func shown() {
        guard let carry, let landing = carry.landing, landing.shown == nil, let prepared = list.prepared, prepared.input.rows == landing.rows, list.showsPrepared else { return }
        carry.landing?.shown = CACurrentMediaTime()
        hide()
        guard let target = target(carry, prepared) else {
            carry.landing?.fades = true
            UIView.animate(withDuration: 0.2) { carry.picture.alpha = 0 }
            return
        }
        if target.fades {
            carry.landing?.fades = true
            UIView.animate(withDuration: 0.15, delay: 0.12, options: []) { carry.picture.alpha = 0 }
        }
        carry.motion.go(target.pose, gliding: glides)
    }

    /// One frame of the way down: it follows its place, wherever the list
    /// moves that, and hands over once it is there and drawn.
    private func settle(_ carry: Carry) {
        guard let landing = carry.landing else { return }
        let now = CACurrentMediaTime()
        guard let shown = landing.shown, let prepared = list.prepared else {
            carry.picture.show(carry.motion.shown)
            if now - landing.since > 1 { finish(carry) }
            return
        }
        if let target = target(carry, prepared) { carry.motion.go(target.pose, gliding: false) }
        carry.picture.show(carry.motion.shown)
        // The rows have all but arrived: the card closes under it.
        if landing.crosses, now - shown > 0.16 {
            carry.landing?.crosses = false
            hide()
        }
        if !landing.drawn, !landing.fades { carry.landing?.drawn = draw(carry, prepared) }
        // The rows glide for as long as the list's curve does.
        guard !carry.motion.gliding, now - shown > 0.28, carry.landing?.drawn == true || landing.fades || now - shown > 0.6 else { return }
        finish(carry)
    }

    /// Its place in the list has it, and its picture goes.
    private func finish(_ carry: Carry) {
        guard self.carry === carry, let landing = carry.landing else { return }
        carry.link?.invalidate()
        self.carry = nil
        list.carriedAt = CACurrentMediaTime()
        let picture = carry.picture
        if carry.kind == .widget || carry.hidden.count > 1 || isCard(carry) {
            // More than its picture shows comes in under it, then it goes.
            UIView.animate(withDuration: 0.16, animations: { self.hide() }) { _ in
                UIView.animate(withDuration: 0.12, animations: { picture.alpha = 0 }) { _ in picture.removeFromSuperview() }
            }
        } else {
            hide()
            picture.removeFromSuperview()
        }
        let waiting = list.heldRows
        list.heldRows = nil
        guard let change = landing.change else { return list.apply(waiting ?? carry.lifted) }
        kept = Kept(rows: landing.rows, change: change)
        if let waiting { list.apply(waiting) }
        guard kept != nil else { return }
        // Refused, or changed again elsewhere: what home says shows after all.
        keeping = Task { [weak self] in
            try? await Task.sleep(for: .seconds(4))
            guard let self, !Task.isCancelled, kept != nil else { return }
            kept = nil
            if let waiting = list.heldRows { list.apply(waiting) }
        }
    }

    /// Everything goes at once: the list left the screen, or draws other rows.
    func leave() {
        release()
        forget()
        guard let carry else { return }
        carry.link?.invalidate()
        self.carry = nil
        carry.picture.removeFromSuperview()
        marks.show(nil, row: nil, images: nil)
        hide()
        let waiting = list.heldRows
        list.heldRows = nil
        list.apply(waiting ?? carry.lifted)
    }

    // MARK: Its place

    private func isCard(_ carry: Carry) -> Bool {
        list.prepared?.entries.contains { $0.row.kind == .card && $0.row.arranged?.item == carry.item } ?? false
    }

    /// Its picture in the frame the list gives it now; nil where it has none.
    private func target(_ carry: Carry, _ prepared: SidebarList.Prepared) -> (pose: SidebarCarryPose, fades: Bool)? {
        let origin = origin
        func placed(_ box: CGRect, _ entry: SidebarList.Entry) -> CGRect { box.offsetBy(dx: origin.x, dy: origin.y + entry.top) }
        if let id = carry.widgetId {
            guard let box = Self.widgets(prepared).boxes.first(where: { $0.id == id })?.box else { return nil }
            return (Self.whole(carry.grip, at: CGRect(x: box.minX + origin.x, y: box.minY + origin.y, width: carry.grip.box.width, height: carry.grip.box.height)), false)
        }
        for entry in prepared.entries {
            if entry.row.kind == .tiles {
                guard let index = entry.row.tiles.firstIndex(where: { $0.arranged?.item == carry.item }), entry.drawing.frame.tiles.indices.contains(index) else { continue }
                let frame = placed(entry.drawing.frame.tiles[index], entry)
                // The same tile, elsewhere: as it was lifted.
                if carry.kind == .tile, abs(frame.width - carry.grip.box.width) < 1, abs(frame.height - carry.grip.box.height) < 1 { return (Self.whole(carry.grip, at: frame), false) }
                return (.tile(center: CGPoint(x: frame.midX, y: frame.midY), size: frame.size, avatar: entry.row.avatars), false)
            }
            guard entry.row.arranged?.item == carry.item else { continue }
            var box = placed(entry.box, entry)
            if entry.row.kind == .card {
                box.size.height = min(box.height, SidebarCarryLayout.cardPreview)
                if carry.kind == .card { return (Self.whole(carry.grip, at: box), false) }
                return (.row(center: CGPoint(x: box.midX, y: box.midY), size: box.size, mark: CGPoint(x: GroupedSidebarMetrics.endCenter, y: SidebarCarryPose.chipHeight / 2)), false)
            }
            let mark = Self.mark(entry.row, entry.drawing.frame, in: entry.box)
            let same = carry.kind == .row && abs(mark.x - carry.grip.mark.x) < 1 && abs(box.height - carry.grip.box.height) < 1 && abs(box.width - carry.grip.box.width) < 1
            if same || carry.grip.cut { return (Self.whole(carry.grip, at: box), false) }
            return (.row(center: CGPoint(x: box.midX, y: box.midY), size: box.size, mark: mark), false)
        }
        // Into a folded folder: into its picture.
        guard case .item(_, let folder?, _)? = carry.landing?.change, let entry = prepared.entries.first(where: { $0.row.id == folder }) else { return nil }
        let mark = Self.mark(entry.row, entry.drawing.frame, in: entry.box)
        let box = placed(entry.box, entry)
        return (.tile(center: CGPoint(x: box.minX + mark.x, y: box.minY + mark.y), size: CGSize(width: Metrics.mark, height: Metrics.mark), avatar: false), true)
    }

    /// Its picture lifted, at `box`.
    private static func whole(_ grip: SidebarCarryPose.Lifted, at box: CGRect) -> SidebarCarryPose {
        SidebarCarryPose(center: CGPoint(x: box.midX, y: box.midY), size: box.size, radius: grip.radius, mark: grip.mark, whole: 1)
    }

    /// The middle of `row`'s mark, from its box's top-left; a split's first half's.
    private static func mark(_ row: Row, _ frames: SidebarLayout.Frame, in box: CGRect) -> CGPoint {
        guard let mark = frames.mark, mark.width > 0 else { return CGPoint(x: GroupedSidebarMetrics.endCenter, y: box.height / 2) }
        return CGPoint(x: mark.midX - box.minX, y: mark.midY - box.minY)
    }

    /// Gives its picture what its place draws, once that is drawn, so that
    /// handing over changes nothing; whether it has.
    private func draw(_ carry: Carry, _ prepared: SidebarList.Prepared) -> Bool {
        guard let item = carry.item, !isCard(carry) else { return true }
        for view in list.tilesViews {
            guard let index = view.index(of: item), let tile = view.tile(at: index, in: list) else { continue }
            let size = tile.view.bounds.size
            guard size.width > 0 else { return false }
            let mark = view.grid == .avatars ? SidebarTilesLayout.avatar(in: tile.view.bounds) : SidebarTilesLayout.mark(in: tile.view.bounds)
            view.carried = nil
            tile.view.layoutIfNeeded()
            let image = UIGraphicsImageRenderer(size: size).image { tile.view.layer.render(in: $0.cgContext) }
            view.carried = item
            carry.picture.setLanded(image, mark: CGPoint(x: mark.midX, y: mark.midY))
            return true
        }
        guard let entry = prepared.entries.first(where: { $0.row.arranged?.item == item }) else { return true }
        // Off the screen, it lands unseen.
        guard let view = list.view(for: entry.row.id) else { return false }
        guard view.item.revision == entry.revision, view.isDisplayReady else { return false }
        view.layoutIfNeeded()
        let box = view.box
        view.isCarried = false
        let image = UIGraphicsImageRenderer(size: box.size).image { context in
            context.cgContext.translateBy(x: -box.minX, y: -box.minY)
            view.layer.render(in: context.cgContext)
        }
        view.isCarried = true
        carry.picture.setLanded(image, mark: Self.mark(entry.row, entry.drawing.frame, in: entry.box))
        return true
    }

    // MARK: Hiding

    /// What is carried leaves its place empty, whichever view shows it as
    /// the list mounts rows; a whole widget leaves nothing at all.
    func hide() {
        let hidden = carry?.hidden ?? [], widget = carry?.widgetId != nil
        for view in list.mountedViews {
            let away = hidden.contains(view.row.id)
            view.isCarried = away
            view.isLifted = away && widget
            view.isLanding = away && carry?.landing?.crosses == true
        }
        for view in list.tilesViews {
            view.carried = carry?.item
            view.isLifted = widget && hidden.contains(view.item.entry.row.id)
        }
        for view in list.cardViews { view.isCarried = hidden.contains(view.item.entry.row.id) }
    }

    // MARK: Reading the list

    private static func row(_ view: ListRowView) -> Row? {
        (view as? SidebarItemView)?.row ?? (view as? SidebarTilesView)?.item.entry.row ?? (view as? SidebarWidgetCardView)?.item.entry.row
    }

    /// What the list draws, for the places `item` can land in.
    private func shown(_ prepared: SidebarList.Prepared, item: String) -> [SidebarLandingLayout.Shown] {
        var shown: [SidebarLandingLayout.Shown] = []
        var widget: String?
        // Whether what nests next is under an item's row.
        var nests = false
        for entry in prepared.entries {
            let row = entry.row, box = entry.box.offsetBy(dx: 0, dy: entry.top)
            guard row.depth == 0 || row.arranged?.folderId != nil else {
                if nests, let last = shown.indices.last { shown[last].box = shown[last].box.union(box) }
                continue
            }
            guard let arranged = row.arranged else {
                nests = false
                continue
            }
            if row.depth == 0 { widget = arranged.widgetId }
            let kind: SidebarLandingLayout.Shown.Kind
            if row.kind == .tiles {
                kind = .tiles(items: row.tiles.compactMap(\.arranged?.item), grid: row.avatars ? .avatars : .icons)
            } else if let own = arranged.item {
                kind = .row(item: own, folder: SidebarArrangement.isFolder(own), head: box.height)
            } else {
                kind = .empty(icons: row.targetKind == SidebarArrangementRows.emptyKind && row.targetId != SidebarArrangement.WidgetKind.list.rawValue)
            }
            nests = arranged.item != nil
            shown.append(.init(kind: kind, place: arranged.place, widget: widget, box: box, admits: SidebarArrangementRows.admits(row, item: item)))
        }
        return shown
    }

    /// Every widget's box in the content with the rows it draws, top first,
    /// and where the recents begin.
    private static func widgets(_ prepared: SidebarList.Prepared) -> (boxes: [(id: String, box: CGRect, rows: Set<String>)], below: CGFloat?) {
        var boxes: [(id: String, box: CGRect, rows: Set<String>)] = []
        var below: CGFloat?
        var inside = false
        for entry in prepared.entries {
            let row = entry.row, box = entry.box.offsetBy(dx: 0, dy: entry.top)
            if row.depth == 0 {
                inside = false
                guard let arranged = row.arranged else { continue }
                guard let id = arranged.widgetId else {
                    below = below ?? box.minY
                    continue
                }
                inside = true
                if boxes.last?.id != id { boxes.append((id, box, [])) }
            }
            guard inside, let last = boxes.indices.last else { continue }
            boxes[last].box = boxes[last].box.union(box)
            boxes[last].rows.insert(row.id)
        }
        return (boxes, below)
    }

    /// The widget whose handle is under `point`, in the list's view.
    private func widget(at point: CGPoint) -> String? {
        guard let prepared = list.prepared, list.showsPrepared else { return nil }
        let origin = origin
        let content = CGPoint(x: point.x - origin.x, y: point.y - origin.y)
        return prepared.entries.first { entry in
            entry.handle != nil && SidebarLandingLayout.handleReach(over: entry.box.offsetBy(dx: 0, dy: entry.top)).contains(content)
        }?.row.arranged?.widgetId
    }

    /// A short row's title as its row draws it, from the card's left edge.
    private func title(_ row: Row) -> UIImage {
        typealias G = GroupedSidebarMetrics
        let text = SidebarItemDrawing.shortTitle(row)
        let x = G.markInset + G.indent
        let wide = min(ceil(text.size().width) + 1, SidebarCarryPose.chipWidest * 2)
        let size = CGSize(width: x + wide + G.markInset, height: SidebarCarryPose.chipHeight)
        let scale = list.traitCollection.displayScale
        return list.traitCollection.performing {
            UIGraphicsImageRenderer(size: size).image { _ in
                SidebarTypography.draw(text, in: CGRect(x: x, y: 0, width: wide, height: size.height), scale: scale)
            }
        }
    }
}

private extension UITraitCollection {
    func performing<T>(_ work: () -> T) -> T {
        var result: T?
        performAsCurrent { result = work() }
        return result!
    }
}

/// The display link's target, which it holds strongly: this holds the
/// arranger weakly.
@MainActor
private final class SidebarArrangerTicker: NSObject {
    weak var arranger: SidebarArranger?
    init(_ arranger: SidebarArranger) { self.arranger = arranger }
    @objc func tick(_ link: CADisplayLink) {
        guard let arranger else { return link.invalidate() }
        arranger.tick(link)
    }
}
#endif
