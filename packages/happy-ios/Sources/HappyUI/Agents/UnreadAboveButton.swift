#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// Over Home alone. Changing the prompt never changes list insets.
final class UnreadAboveButton: UIControl {
    private let capsule = UIView()
    private let arrow = IconView(.ionicons("arrow-up"), size: 18, tint: Palette.onAccent)
    private let title = UILabel()
    private var tracker = UnreadAbove()
    private var target: UnreadAbove.Candidate?

    override init(frame: CGRect) {
        super.init(frame: frame)
        isHidden = true
        accessibilityIdentifier = "home-new-messages"
        isAccessibilityElement = true
        accessibilityTraits = .button
        accessibilityLabel = Strings.UnreadAbove.title
        accessibilityHint = Strings.UnreadAbove.hint
        capsule.backgroundColor = UIColor(Palette.iconBlue)
        capsule.layer.cornerRadius = UnreadAboveLayout.radius
        title.text = Strings.UnreadAbove.title
        title.textColor = .white
        title.font = Fonts.ui(.semiBold, size: 15)
        for part in [capsule, arrow, title] {
            part.isUserInteractionEnabled = false
            addSubview(part)
        }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override var isHighlighted: Bool { didSet { alpha = isHighlighted ? 0.75 : 1 } }

    func place(column: CGRect, header: CGFloat) {
        let layout = UnreadAboveLayout(column: column, header: header, text: title.intrinsicContentSize)
        frame = layout.button
        capsule.frame = layout.capsule
        arrow.frame = layout.arrow
        title.frame = layout.title
    }

    func reset() {
        tracker = UnreadAbove()
        target = nil
        isHidden = true
    }

    func replace(_ rows: [UnreadAbove.Candidate]) { tracker.replace(rows) }

    func update(top: CGFloat, bottom: CGFloat) {
        target = tracker.target(top: top, bottom: bottom)
        isHidden = target == nil
    }

    func jump(in sidebar: SidebarList) {
        guard let target else { return }
        let offset = UnreadAboveLayout.offset(for: target.top, contentTop: sidebar.contentInsets.top)
        sidebar.setContentOffsetY(offset, animated: !UIAccessibility.isReduceMotionEnabled)
    }
}
#endif
