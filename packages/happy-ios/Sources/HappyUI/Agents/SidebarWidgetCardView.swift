#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit
import UltraView

/// A widget pinned in the new sidebar's list or standing in its recents:
/// its live card, the card's full width (`SidebarLayout.Kind.card`). A tap
/// opens it on the Widgets page; a hold shows its menu (Unpin, Remove from
/// sidebar, Delete widget), and held and moved it is carried as a row is.
/// The card's own buttons keep their taps: a press on one is never a hold.
@MainActor
final class SidebarWidgetCardItem: ListRow {
    let identity: String
    let revision: UInt64
    let entry: SidebarList.Entry
    weak var owner: SidebarList?
    var hasFixedHeight: Bool { true }

    init(entry: SidebarList.Entry, owner: SidebarList) {
        identity = entry.row.id
        revision = entry.revision
        self.entry = entry
        self.owner = owner
    }

    func makeView() -> ListRowView { SidebarWidgetCardView(item: self) }
    func apply(to view: ListRowView, transition: ListTransition) { (view as? SidebarWidgetCardView)?.apply(self, transition: transition) }
}

@MainActor
final class SidebarWidgetCardView: ListRowView, UIGestureRecognizerDelegate {
    private(set) var item: SidebarWidgetCardItem
    private let block = GenUIBlockView()
    private var handle: SidebarHandleView?
    /// Carried: its place stays, empty, where it will land.
    var isCarried = false {
        didSet {
            block.alpha = isCarried ? 0 : 1
            handle?.alpha = isCarried ? 0 : 1
        }
    }

    init(item: SidebarWidgetCardItem) {
        self.item = item
        super.init(frame: .zero)
        addSubview(block)
        let tap = UITapGestureRecognizer(target: self, action: #selector(tapped))
        tap.cancelsTouchesInView = false
        tap.delegate = self
        addGestureRecognizer(tap)
        let hold = UILongPressGestureRecognizer(target: self, action: #selector(held(_:)))
        hold.minimumPressDuration = 0.5
        hold.delegate = self
        addGestureRecognizer(hold)
        isAccessibilityElement = true
        accessibilityTraits = .button
        apply(item)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func apply(_ next: SidebarWidgetCardItem, transition: ListTransition = .none) {
        let previous = item.entry
        item = next
        let row = next.entry.row
        accessibilityLabel = row.label
        accessibilityIdentifier = "sidebar-widget:\(row.targetId ?? "")"
        SidebarHandleView.place(&handle, at: next.entry.handle, in: self)
        if previous.row.id == row.id {
            for view in [block, handle].compactMap({ $0 }) { view.glideInSlot(previous.box.minY - next.entry.box.minY, transition: transition) }
        }
        guard let widget = row.widget else { return }
        let box = next.entry.box
        let traits = GenUITraits(text: nil, displayScale: traitCollection.displayScale > 0 ? traitCollection.displayScale : 3)
        let plugins = widgetActing?.widgetSession?.snapshot.references.genUIServed.plugins ?? false
        block.apply(WidgetEmbed(widget: widget, in: .sidebar, width: box.width, traits: traits, plugins: plugins, expanded: next.entry.expanded)) { [weak self] expanded in
            self?.item.owner?.expandCharts(expanded, widget: widget.id)
        }
        setNeedsLayout()
    }

    override func update(width: Double, transition: ListTransition) -> Double { item.entry.size.height }

    override func layoutSubviews() {
        super.layoutSubviews()
        block.frame = item.entry.box
    }

    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool { item.entry.box.contains(point) }

    @objc private func tapped() { item.owner?.tapTile(item.entry.row) }

    @objc private func held(_ gesture: UILongPressGestureRecognizer) {
        guard gesture.state == .began, let owner = item.owner else { return }
        owner.openCardHold(block, row: item.entry.row, at: gesture.location(in: owner))
    }

    /// A press on one of the card's buttons or links is that element's
    /// alone: Gen UI draws them as pressable views that say they are one.
    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        var view = touch.view
        while let at = view, at !== self {
            // A web page takes its own taps; a hold on it is the card's.
            if at is WidgetPageView { return gesture is UILongPressGestureRecognizer }
            if at is UIControl || !at.accessibilityTraits.isDisjoint(with: [.button, .link]) { return false }
            view = at.superview
        }
        return true
    }

    /// Its hold runs beside the list's, which carries it once the finger moves.
    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }
}
#endif
