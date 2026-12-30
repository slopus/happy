#if canImport(UIKit)
import HappyLayout
import UIKit

/// Rows of a plugin's page that open a page of their own (`PluginLinksLayout`):
/// the policies of each of its installations.
final class PluginLinksView: UIView {
    struct Item {
        var id: String
        var title: String
        var opened: () -> Void
    }

    private(set) var items: [Item] = []
    private var rows: [LinkRow] = []

    func show(_ items: [Item]) {
        self.items = items
        while rows.count < items.count {
            let row = LinkRow()
            row.addAction(UIAction { [weak self, weak row] _ in
                guard let self, let row, let index = rows.firstIndex(of: row), index < self.items.count else { return }
                self.items[index].opened()
            }, for: .touchUpInside)
            rows.append(row)
            addSubview(row)
        }
        while rows.count > items.count { rows.removeLast().removeFromSuperview() }
        for (row, item) in zip(rows, items) {
            row.title.text = item.title
            row.accessibilityIdentifier = "plugin-link-\(item.id)"
        }
        setNeedsLayout()
    }

    func layout(width: CGFloat) -> PluginLinksLayout {
        PluginLinksLayout(width: width, titles: rows.map { .label($0.title) }, hairline: 1 / max(1, traitCollection.displayScale))
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        for (row, frames) in zip(rows, layout(width: bounds.width).rows) {
            row.frame = frames.frame
            row.title.frame = frames.title
            row.chevron.frame = frames.chevron
            row.separator.isHidden = frames.separator == nil
            row.separator.frame = frames.separator ?? .zero
        }
    }

    private final class LinkRow: UIControl {
        let title = UILabel.store(StoreFonts.body, Palette.text, lines: 0)
        let chevron = UIImageView(image: Glyphs.image("chevron-forward", size: PluginLinksLayout.Metrics.chevron))
        let separator = UIView()

        init() {
            super.init(frame: .zero)
            chevron.tintColor = UIColor(Palette.settingsSecondary)
            chevron.contentMode = .center
            separator.backgroundColor = UIColor(Palette.storeHairline)
            for view in [title, chevron, separator] {
                view.isUserInteractionEnabled = false
                addSubview(view)
            }
            isAccessibilityElement = true
            accessibilityTraits = .button
        }

        @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

        override var accessibilityLabel: String? {
            get { title.text }
            set {}
        }

        override var isHighlighted: Bool {
            didSet { backgroundColor = isHighlighted ? UIColor(Palette.storePill) : nil }
        }
    }
}
#endif
