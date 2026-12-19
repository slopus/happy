#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit
import UltraView

/// A widget pinned in the new sidebar's list or standing in its recents:
/// its live card, the card's full width (`SidebarLayout.Kind.card`). A tap
/// opens it on the Widgets page; a hold shows its menu (Unpin, Remove from
/// sidebar), as a row's does.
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
    func apply(to view: ListRowView, transition: ListTransition) { (view as? SidebarWidgetCardView)?.apply(self) }
}

@MainActor
final class SidebarWidgetCardView: ListRowView {
    private(set) var item: SidebarWidgetCardItem
    private let block = GenUIBlockView()

    init(item: SidebarWidgetCardItem) {
        self.item = item
        super.init(frame: .zero)
        addSubview(block)
        let tap = UITapGestureRecognizer(target: self, action: #selector(tapped))
        tap.cancelsTouchesInView = false
        addGestureRecognizer(tap)
        let hold = UILongPressGestureRecognizer(target: self, action: #selector(held(_:)))
        hold.minimumPressDuration = 0.5
        addGestureRecognizer(hold)
        isAccessibilityElement = true
        accessibilityTraits = .button
        apply(item)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func apply(_ next: SidebarWidgetCardItem) {
        item = next
        let row = next.entry.row
        accessibilityLabel = row.label
        accessibilityIdentifier = "sidebar-widget:\(row.targetId ?? "")"
        guard let widget = row.widget else { return }
        let box = next.entry.box
        let traits = GenUITraits(text: nil, displayScale: traitCollection.displayScale > 0 ? traitCollection.displayScale : 3)
        let plugins = widgetActing?.widgetSession?.snapshot.references.genUIServed.plugins ?? false
        block.apply(WidgetEmbed(widget: widget, width: box.width, traits: traits, plugins: plugins))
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
        guard gesture.state == .began else { return }
        item.owner?.openCardHold(block, row: item.entry.row)
    }
}
#endif
