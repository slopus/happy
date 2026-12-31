#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit
import UltraView

/// The new sidebar's icons widget on home's list: one slot holding its
/// items as tiles (`SidebarTilesLayout`, framed off the main thread with the
/// rest of the list), each its item's mark on a quiet rounded square, with
/// what the item's row says in its corner: a working signal, a question or
/// a new item's dot. A tap opens the item; a hold shows its menu over its
/// conversation and carries it once the finger moves, as a row's does.
/// An avatars widget's tiles are drawn large: each bot's picture over its
/// name (`SidebarTilesLayout.Grid.avatars`).
@MainActor
final class SidebarTilesItem: ListRow {
    let identity: String
    let revision: UInt64
    let entry: SidebarList.Entry
    weak var owner: SidebarList?
    /// A slot is as tall as its lines of tiles, at any width.
    var hasFixedHeight: Bool { true }

    init(entry: SidebarList.Entry, owner: SidebarList) {
        identity = entry.row.id
        revision = entry.revision
        self.entry = entry
        self.owner = owner
    }

    func makeView() -> ListRowView { SidebarTilesView(item: self) }
    func apply(to view: ListRowView, transition: ListTransition) { (view as? SidebarTilesView)?.apply(self, transition: transition) }
}

extension UIViewPropertyAnimator {
    /// Starts it from a row's `apply`: UltraList's pass turns Core
    /// Animation's actions off, and with them every UIKit animation that
    /// would start in it, which then only cuts to its end.
    @MainActor
    func startInListPass() {
        CATransaction.begin()
        CATransaction.setDisableActions(false)
        startAnimation()
        CATransaction.commit()
    }
}

extension UIView {
    static let fillFade = "fill-fade"

    /// Its colour comes from `lit` to what it is now.
    func fadeFill(from lit: UIColor?) {
        let fade = CABasicAnimation(keyPath: "backgroundColor")
        fade.fromValue = lit?.resolvedColor(with: traitCollection).cgColor
        fade.duration = 0.25
        fade.timingFunction = CAMediaTimingFunction(name: .easeOut)
        layer.add(fade, forKey: Self.fillFade)
    }
}

extension UIView {
    /// A row that becomes the first of its card, or stops being it, has the
    /// room above the card in its own slot or not: what it draws moves in the
    /// slot at once, while the list glides the slot. This glides it the other
    /// way, `far` to nothing on the list's curve, so on screen it goes
    /// straight to its place.
    func glideInSlot(_ far: CGFloat, transition: ListTransition) {
        guard abs(far) > 0.01, !transition.isImmediate, window != nil else { return }
        let glide = CABasicAnimation(keyPath: "position.y")
        glide.isAdditive = true
        glide.fromValue = far
        glide.toValue = 0
        glide.duration = transition.duration
        glide.timingFunction = CAMediaTimingFunction(controlPoints: 0.42, 0, 0.58, 1)
        layer.add(glide, forKey: nil)
    }
}

@MainActor
final class SidebarTilesView: ListRowView {
    private(set) var item: SidebarTilesItem
    /// The tiles, one for each of `rows`, each its item's own view: moved
    /// in its grid, it glides there.
    private var tiles: [SidebarTileView] = []
    private var visibleRect: CGRect = .null
    private var keys: [String] = []
    private var handle: SidebarHandleView?
    /// The tile under a finger, lit.
    private var pressedIndex: Int?
    /// The finger held still long enough to hold, and where, in the list.
    private var heldAt: CGPoint?
    private var stoppedGlide = false

    var rows: [Row] { item.entry.row.tiles }
    var frames: [CGRect] { item.entry.drawing.frame.tiles }
    var grid: SidebarTilesLayout.Grid { item.entry.row.avatars ? .avatars : .icons }

    /// The item whose tile a finger carries: its place stays empty.
    var carried: String? {
        didSet { if carried != oldValue { applyCarried() } }
    }
    /// The whole widget is in a finger's hand: its place stays empty.
    var isLifted = false {
        didSet {
            guard isLifted != oldValue else { return }
            for view in subviews { view.alpha = isLifted ? 0 : 1 }
            if !isLifted { applyCarried() }
        }
    }

    init(item: SidebarTilesItem) {
        self.item = item
        super.init(frame: .zero)
        let tap = UITapGestureRecognizer(target: self, action: #selector(tapped(_:)))
        addGestureRecognizer(tap)
        let press = PressRecognizer(target: self, action: #selector(pressChanged(_:)))
        press.delegate = PressRecognizer.simultaneous
        addGestureRecognizer(press)
        let hold = UILongPressGestureRecognizer(target: self, action: #selector(held(_:)))
        hold.minimumPressDuration = 0.5
        hold.cancelsTouchesInView = false
        hold.delegate = PressRecognizer.simultaneous
        addGestureRecognizer(hold)
        apply(item)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    private static func key(_ row: Row) -> String { row.arranged?.item ?? row.id }

    func apply(_ next: SidebarTilesItem, transition: ListTransition = .none) {
        let glides = !transition.isImmediate && window != nil && item.identity == next.identity && !tiles.isEmpty
        item = next
        let rows = rows, frames = frames
        var left = Dictionary(zip(keys, tiles), uniquingKeysWith: { first, _ in first })
        keys = rows.map(Self.key)
        var made = Set<Int>()
        tiles = keys.enumerated().map { index, key in
            if let kept = left.removeValue(forKey: key) { return kept }
            made.insert(index)
            let tile = SidebarTileView()
            tile.onScreen = false
            addSubview(tile)
            return tile
        }
        updateTileVisibility()
        for (tile, row) in zip(tiles, rows) {
            tile.apply(row, look: next.entry.row.avatars ? .avatar : .icon, selected: row.id == item.owner?.selectedRowId, images: item.owner?.images)
            tile.accessibilityCustomActions = item.owner?.actions(forTile: row)
        }
        SidebarHandleView.place(&handle, at: next.entry.handle, in: self)
        setNeedsLayout()
        guard glides else {
            for tile in left.values { tile.removeFromSuperview() }
            applyCarried()
            return
        }
        // In step with the rows below, on the list's own curve.
        for index in made where frames.indices.contains(index) {
            UIView.performWithoutAnimation {
                tiles[index].frame = frames[index]
                tiles[index].layoutIfNeeded()
                tiles[index].alpha = 0
            }
        }
        for tile in left.values {
            tile.isAccessibilityElement = false
            tile.accessibilityIdentifier = nil
            leaving.insert(tile)
        }
        let going = Array(left.values)
        let animator = UIViewPropertyAnimator(duration: transition.duration, controlPoint1: CGPoint(x: 0.42, y: 0), controlPoint2: CGPoint(x: 0.58, y: 1)) {
            for (tile, frame) in zip(self.tiles, frames) {
                tile.frame = frame
                tile.layoutIfNeeded()
            }
            self.applyCarried()
            for tile in going { tile.alpha = 0 }
        }
        animator.addCompletion { _ in
            for tile in going {
                self.leaving.remove(tile)
                if !self.tiles.contains(where: { $0 === tile }) { tile.removeFromSuperview() }
            }
        }
        animator.startInListPass()
    }

    /// Tiles fading out where they stood.
    private var leaving = Set<SidebarTileView>()

    func reselect() {
        for (tile, row) in zip(tiles, rows) { tile.selected = row.id == item.owner?.selectedRowId }
    }

    private func applyCarried() {
        for (tile, row) in zip(tiles, rows) { tile.alpha = isLifted || row.arranged?.item == carried && carried != nil ? 0 : 1 }
    }

    override func update(width: Double, transition: ListTransition) -> Double { item.entry.size.height }

    override func layoutSubviews() {
        super.layoutSubviews()
        for (tile, frame) in zip(tiles, frames) { tile.frame = frame }
    }

    override func visibleRectUpdated(_ rect: CGRect?) {
        super.visibleRectUpdated(rect)
        let next = rect ?? .null
        guard next != visibleRect else { return }
        visibleRect = next
        updateTileVisibility()
    }

    /// The grid is one list item, but its lines scroll out of sight separately.
    private func updateTileVisibility() {
        for (tile, frame) in zip(tiles, frames) {
            let visible = !frame.intersection(visibleRect).isEmpty
            if tile.onScreen != visible { tile.onScreen = visible }
        }
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window == nil { setPressed(nil) }
    }

    /// Only the tiles take a touch.
    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        SidebarTilesLayout.index(at: point, frames: frames) != nil
    }

    /// The tile at `index`: its view and its frame in `view`'s coordinates.
    func tile(at index: Int, in view: UIView) -> (view: SidebarTileView, frame: CGRect)? {
        guard tiles.indices.contains(index) else { return nil }
        return (tiles[index], convert(tiles[index].frame, to: view))
    }

    /// The tile showing `item`, if this widget has it.
    func index(of item: String) -> Int? { rows.firstIndex { $0.arranged?.item == item } }

    private func index(at point: CGPoint) -> Int? { SidebarTilesLayout.index(at: point, frames: frames) }

    private func setPressed(_ index: Int?) {
        pressedIndex = index
        for (offset, tile) in tiles.enumerated() { tile.pressed = offset == index }
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        stoppedGlide = item.owner?.isGliding ?? false
        super.touchesBegan(touches, with: event)
    }

    @objc private func tapped(_ gesture: UITapGestureRecognizer) {
        guard !stoppedGlide, let index = index(at: gesture.location(in: self)), rows.indices.contains(index) else { return }
        item.owner?.tapTile(rows[index])
    }

    @objc private func pressChanged(_ gesture: PressRecognizer) {
        let down = gesture.state == .began || gesture.state == .changed
        guard down, !stoppedGlide, item.owner?.lightsOnPress(rows.first ?? item.entry.row) == true else { return setPressed(nil) }
        let index = index(at: gesture.location(in: self))
        if gesture.state == .began, let index, rows.indices.contains(index) { item.owner?.pressedTile(rows[index]) }
        setPressed(index)
    }

    @objc private func held(_ gesture: UILongPressGestureRecognizer) {
        guard let owner = item.owner else { return }
        switch gesture.state {
        case .began:
            guard !stoppedGlide, let index = index(at: gesture.location(in: self)), rows.indices.contains(index) else { return }
            tiles[index].unpress()
            setPressed(nil)
            let point = gesture.location(in: owner)
            heldAt = point
            owner.openTileHold(self, index: index, at: point)
        case .ended, .cancelled, .failed:
            // The list follows the finger from here (`SidebarArranger`).
            heldAt = nil
        default:
            break
        }
    }

    // MARK: VoiceOver

    override var accessibilityElements: [Any]? {
        get { tiles }
        set {}
    }

    override var isAccessibilityElement: Bool {
        get { false }
        set {}
    }

    // MARK: Tests

    var tileViews: [SidebarTileView] { tiles }
}

/// One tile: its item's mark on a quiet rounded square, lit under a finger
/// and while its screen is shown, and what the item's row says in its
/// top corner. Large, an avatars widget's: the bot's picture over its name.
/// Each half of a split's row in a card is one too, its mark first and its
/// name drawn by the row (`SidebarItemView.halves`).
@MainActor
final class SidebarTileView: UIView {
    enum Look: Equatable {
        case icon, avatar
        /// The mark alone, as a row wears it: on no tile, saying nothing.
        case mark
        /// Half of a split's row, on the card's own ground until it is lit.
        case half(leading: Bool)
    }

    private let fill = UIView()
    private let glyphTile = UIView()
    private let picture = UIImageView()
    private let placeholder = AvatarPlaceholderSlot()
    private let markPicture = MarkPicture()
    private let signal = WorkingSignalView()
    private let corner = UIImageView()
    private let dot = UIView()
    private let name = UILabel()
    private var row: Row?
    private var shownMark: Row.Mark?
    /// A document's or todo list's animated emoji (`Row.contentScene`).
    private var scene: ContentSceneMark?
    private var look = Look.icon
    private var large: Bool { look == .avatar }
    private var isHalf: Bool { if case .half = look { true } else { false } }
    private var isBare: Bool { look == .mark }

    var selected = false { didSet { if selected != oldValue { applyFill() } } }
    var pressed = false { didSet { if pressed != oldValue { applyFill() } } }

    /// Held long enough: its light goes softly, not in one frame.
    func unpress() {
        guard pressed else { return }
        let lit = fill.backgroundColor
        pressed = false
        fill.fadeFill(from: lit)
    }
    var onScreen = true { didSet { signal.onScreen = onScreen } }

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        fill.layer.cornerRadius = SidebarTilesLayout.radius
        fill.layer.cornerCurve = .continuous
        glyphTile.layer.cornerRadius = GroupedSidebarMetrics.tileRadius
        glyphTile.layer.cornerCurve = .continuous
        picture.clipsToBounds = true
        picture.layer.cornerCurve = .continuous
        placeholder.liveHost = picture
        corner.contentMode = .center
        dot.layer.cornerRadius = Metrics.newDot / 2
        name.font = .systemFont(ofSize: SidebarTilesLayout.Avatar.nameSize, weight: .medium)
        name.textAlignment = .center
        name.lineBreakMode = .byTruncatingTail
        name.isHidden = true
        for view in [fill, glyphTile, picture, signal, corner, dot, name] { addSubview(view) }
        isAccessibilityElement = true
        accessibilityTraits = .button
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// Whether `row` says something in a half's status slot.
    nonisolated static func hasBadge(_ row: Row) -> Bool {
        row.status != .none || row.unread || row.isNew || row.badge != .none || row.formAlert != nil
    }

    func apply(_ row: Row, look: Look, selected: Bool, images: Images?) {
        self.row = row
        self.selected = selected
        let resized = look != self.look
        self.look = look
        // A half's corners are its card's (`round`).
        if !isHalf { fill.layer.cornerRadius = large ? SidebarTilesLayout.Avatar.radius : SidebarTilesLayout.radius }
        name.isHidden = !large
        name.text = row.label
        name.textColor = UIColor(Palette.rowText)
        let tint = RowView.tint(row)
        if resized || shownMark != row.mark || glyphTile.isHidden == (tint != nil) { applyMark(row, images: images) }
        // Labeled shortcuts use the card itself as the backdrop. Keep the glyph's size and ink.
        glyphTile.backgroundColor = large ? nil : tint.map { UIColor($0.fill) }
        if picture.contentMode == .center { picture.tintColor = tint.map { UIColor($0.ink) } ?? UIColor(Palette.rowText) }
        signal.apply(working: row.status == .working && !isBare)
        switch isBare ? .none : row.status {
        case .awaitingInput: corner.image = Glyphs.image("question", size: Metrics.questionGlyph)
        case .waiting: corner.image = Glyphs.image("clock", size: Metrics.clockGlyph)
        default: corner.image = nil
        }
        corner.tintColor = UIColor(Palette.rowText)
        dot.isHidden = isBare || row.status == .working || corner.image != nil || !(isHalf ? Self.hasBadge(row) : row.unread || row.isNew || row.badge != .none)
        dot.backgroundColor = UIColor(row.badge == .none ? Palette.rowNewDot : Palette.badgeMentionFill)
        accessibilityLabel = row.label
        accessibilityIdentifier = isBare ? nil : isHalf ? "half:\(row.label)" : "tile:\(row.label)"
        var value: [String] = []
        if row.status == .working { value.append(Strings.workingRow) }
        if row.unread || row.isNew { value.append(Strings.newRow) }
        accessibilityValue = value.isEmpty ? nil : value.joined(separator: ", ")
        accessibilityTraits = selected ? [.button, .selected] : .button
        applyFill()
        setNeedsLayout()
    }

    private func applyFill() {
        fill.backgroundColor = selected || pressed ? UIColor(Palette.groupedCellHighlight) : isHalf || isBare ? .clear : UIColor(Palette.groupedCard)
    }

    /// A half's lit fill keeps the corners of the card it is in.
    func round(_ radius: CGFloat, _ corners: CACornerMask) {
        fill.layer.cornerRadius = radius
        fill.layer.maskedCorners = corners
    }

    private func applyMark(_ row: Row, images: Images?) {
        shownMark = row.mark
        markPicture.cancel()
        placeholder.cancel()
        picture.image = nil
        picture.isHidden = false
        picture.contentMode = .scaleAspectFill
        let side = switch look {
        case .icon: SidebarTilesLayout.mark
        case .avatar: SidebarTilesLayout.Avatar.picture
        case .half, .mark: Metrics.mark
        }
        let radius = large ? SidebarTilesLayout.Avatar.pictureRadius : GroupedSidebarMetrics.tileRadius
        picture.layer.cornerRadius = radius
        glyphTile.layer.cornerRadius = radius
        glyphTile.isHidden = true
        scene = ContentSceneMark.apply(row.contentScene, current: scene, in: self, above: picture)
        // Its emoji stands as drawn, on no tile.
        if scene != nil {
            picture.isHidden = true
            return
        }
        switch row.mark {
        case .none, .seedling:
            placeholder.show(seed: row.targetId ?? row.id, side: side) { [weak self] in self?.picture.image = $0 }
        case .happy:
            picture.image = ClayIconImages.chiefOfStaff
        case .clay(let slug):
            picture.contentMode = .scaleAspectFit
            picture.layer.cornerRadius = 0
            picture.image = ClayIconImages.image(slug)
        case .glyph(let name):
            glyphTile.isHidden = RowView.tint(row) == nil
            picture.contentMode = .center
            picture.layer.cornerRadius = 0
            picture.image = Glyphs.image(name, size: glyphTile.isHidden ? Metrics.glyph : GroupedSidebarMetrics.tileGlyph)
        case .placeholder(let seed):
            placeholder.show(seed: seed, side: side) { [weak self] in self?.picture.image = $0 }
        case .icon(let path, let face):
            glyphTile.isHidden = false
            picture.contentMode = .scaleAspectFit
            picture.layer.cornerRadius = 0
            markPicture.loadIcon(path, face: face, points: side, scale: traitCollection.displayScale, images: images, into: picture)
        case .image(let path, let thumbhash):
            // A mark alone is drawn as large as an avatar's while it is carried.
            markPicture.load(path, thumbhash: thumbhash, pixels: Int((isBare ? SidebarTilesLayout.Avatar.picture : side) * 3), images: images, into: picture)
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        fill.frame = bounds
        let mark = switch look {
        case .icon: SidebarTilesLayout.mark(in: bounds)
        case .avatar: SidebarTilesLayout.avatar(in: bounds)
        case .half(let leading): SidebarSplitLayout.mark(in: bounds, leading: leading)
        case .mark: bounds
        }
        picture.frame = shownMark?.isIcon == true ? EntityIconMark.icon(in: mark) : mark
        scene?.frame = mark
        glyphTile.frame = mark
        // A label draws its words at once for the width it is given: it takes
        // that at once too, and only its middle glides, with the picture's.
        let line = large ? SidebarTilesLayout.name(in: bounds) : .zero
        UIView.performWithoutAnimation { name.bounds.size = line.size }
        name.center = CGPoint(x: line.midX, y: line.midY)
        // What the row says stands in the tile's top right, or at a half's end.
        let badge = switch look {
        case .icon, .avatar, .mark: SidebarTilesLayout.badge(in: bounds)
        case .half(let leading): SidebarSplitLayout.badge(in: bounds, leading: leading)
        }
        corner.frame = badge
        signal.frame = SidebarTilesLayout.centered(Metrics.workingSignal, in: badge)
        dot.frame = SidebarTilesLayout.centered(CGSize(width: Metrics.newDot, height: Metrics.newDot), in: badge)
    }

    /// How far a large tile's name is drawn from under its picture now: its
    /// middle from the picture's, and what its words are off for being
    /// drawn at another width than the label has on the way.
    var nameAstray: CGFloat {
        guard large, let label = name.layer.presentation(), let mark = picture.layer.presentation() else { return 0 }
        // Laid out but not drawn yet, it still shows as it was, words and all.
        let resizes = (name.layer.animationKeys() ?? []).contains { $0.hasPrefix("bounds") }
        return max(abs(label.frame.midX - mark.frame.midX), resizes ? abs(label.bounds.width - name.bounds.width) / 2 : 0)
    }

    /// The tile as it rests, drawn once, for a carry's picture.
    func picture(scale: CGFloat) -> UIImage {
        let format = UIGraphicsImageRendererFormat()
        format.scale = scale
        layoutIfNeeded()
        // As it rests, whatever fades meanwhile.
        return UIGraphicsImageRenderer(size: bounds.size, format: format).image { layer.render(in: $0.cgContext) }
    }
}
#endif
