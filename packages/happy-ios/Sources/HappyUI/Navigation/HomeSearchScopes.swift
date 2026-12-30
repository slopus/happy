#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// What home's search looks for (`Search.Scope`), a row under the open
/// field that scrolls sideways (`SearchScopesLayout`): the picked one in a
/// quiet capsule, whole in sight. VoiceOver reads it as tabs.
@MainActor
final class HomeSearchScopes: UIView {
    typealias Scope = HappyCore.Search.Scope

    private(set) var scope = Scope.everything
    /// Another one tapped.
    var onPick: ((Scope) -> Void)?
    /// Its words changed size: the row's height may have.
    var onResize: (() -> Void)?

    let scroll = UIScrollView()
    private let items = Scope.allCases.map { Item($0) }
    /// The row has been laid out at this width, so where it is read from is the reader's.
    private var laidOut: (width: CGFloat, rightToLeft: Bool)?
    private var edge: UIScrollEdgeElementContainerInteraction?

    init() {
        super.init(frame: .zero)
        accessibilityIdentifier = "search-scopes"
        accessibilityLabel = L.native_search_scopes
        accessibilityContainerType = .semanticGroup
        accessibilityTraits = .tabBar
        scroll.showsHorizontalScrollIndicator = false
        scroll.showsVerticalScrollIndicator = false
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.scrollsToTop = false
        scroll.alwaysBounceVertical = false
        // Mirrored by its layout, not by UIKit.
        scroll.semanticContentAttribute = .forceLeftToRight
        addSubview(scroll)
        for item in items {
            item.addAction(UIAction { [weak self] _ in self?.tapped(item.scope) }, for: .touchUpInside)
            scroll.addSubview(item)
        }
        applyFont()
        applyGround()
        show()
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (self: Self, _) in
            self.applyFont()
            self.laidOut = nil
            self.setNeedsLayout()
            self.onResize?()
        }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// The row's height at the reader's text size.
    var height: CGFloat { SearchScopesLayout.height(textHeight: items[0].textSize.height) }

    /// Picks `scope` without saying so.
    func select(_ scope: Scope) {
        self.scope = scope
        show()
        laidOut = nil
        setNeedsLayout()
    }

    private func tapped(_ picked: Scope) {
        guard picked != scope else { return reveal(animated: true) }
        Haptics.play(.pick)
        scope = picked
        UIView.animate(withDuration: 0.2, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction, .curveEaseOut]) { self.show() }
        reveal(animated: !UIAccessibility.isReduceMotionEnabled)
        onPick?(picked)
    }

    private func show() {
        for item in items { item.isSelected = item.scope == scope }
    }

    /// Over the iPad's grey sidebar, where a capsule as light as the
    /// phone's wouldn't show.
    var onSidebar = false { didSet { applyGround() } }

    private func applyGround() {
        for item in items { item.capsule.backgroundColor = UIColor(onSidebar ? Palette.groupedCellHighlight : Palette.groupedSeparator) }
    }

    private func applyFont() {
        let font = UIFontMetrics(forTextStyle: .subheadline).scaledFont(for: Fonts.ui(.medium, size: 15), maximumPointSize: 24, compatibleWith: traitCollection)
        for item in items { item.font = font }
    }

    private var rightToLeft: Bool { effectiveUserInterfaceLayoutDirection == .rightToLeft }

    private var layout: SearchScopesLayout {
        SearchScopesLayout(textWidths: items.map(\.textSize.width), width: bounds.width, height: bounds.height, rightToLeft: rightToLeft)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let layout = layout
        scroll.frame = bounds
        scroll.contentSize = CGSize(width: layout.contentWidth, height: bounds.height)
        for (item, frame) in zip(items, layout.items) { item.frame = frame }
        guard bounds.width > 0, laidOut?.width != bounds.width || laidOut?.rightToLeft != rightToLeft else { return }
        laidOut = (bounds.width, rightToLeft)
        scroll.contentOffset.x = layout.reveal(items.firstIndex { $0.scope == scope } ?? 0, from: layout.start(rightToLeft: rightToLeft))
    }

    private func reveal(animated: Bool) {
        let x = layout.reveal(items.firstIndex { $0.scope == scope } ?? 0, from: scroll.contentOffset.x)
        scroll.setContentOffset(CGPoint(x: x, y: 0), animated: animated)
    }

    /// The results scroll away under the row, shaded softly, as under a bar.
    func follow(_ list: UIScrollView?) {
        guard edge?.scrollView !== list else { return }
        if let edge { removeInteraction(edge) }
        edge = nil
        guard let list else { return }
        let interaction = UIScrollEdgeElementContainerInteraction()
        interaction.scrollView = list
        interaction.edge = .top
        addInteraction(interaction)
        edge = interaction
    }

    /// One word, its capsule under it while it is picked.
    private final class Item: UIControl {
        let scope: Scope
        let capsule = UIView()
        private let label = UILabel()

        init(_ scope: Scope) {
            self.scope = scope
            super.init(frame: .zero)
            capsule.cornerConfiguration = .capsule()
            capsule.isUserInteractionEnabled = false
            label.text = scope.label
            label.textAlignment = .center
            for view in [capsule, label] { addSubview(view) }
            isAccessibilityElement = true
            accessibilityLabel = scope.label
            accessibilityIdentifier = "search-scope-\(scope.rawValue)"
            accessibilityTraits = .button
        }

        @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

        var font: UIFont {
            get { label.font }
            set { label.font = newValue }
        }

        var textSize: CGSize { label.sizeThatFits(CGSize(width: CGFloat.greatestFiniteMagnitude, height: .greatestFiniteMagnitude)) }

        override var isSelected: Bool {
            didSet {
                capsule.alpha = isSelected ? 1 : 0
                label.textColor = UIColor(isSelected ? Palette.text : Palette.rowText)
                accessibilityTraits = isSelected ? [.button, .selected] : .button
            }
        }

        override var isHighlighted: Bool {
            didSet { label.alpha = isHighlighted ? 0.5 : 1 }
        }

        override func layoutSubviews() {
            super.layoutSubviews()
            capsule.frame = SearchScopesLayout.capsule(in: bounds.size)
            label.frame = capsule.frame
        }
    }
}
#endif
