#if canImport(UIKit)
import HappyLayout
import UIKit

/// An announcement at the top of a screen, under its bar: a title, a body
/// saying what a tap does, the tap (`action`) on the whole card, and a ×
/// that puts it away (`onClose`) (`AnnouncementCardLayout`), with an
/// icon at the left when it has one (`icon`). Flat, in home's rows' own
/// fill, inline above the list: the screen moves its content down by
/// `room`. Not a modal; only the card takes touches.
///
/// A screen adds one to its view, gives it words with `show`, places it
/// from its own layout (`place(in:safeArea:)`) and takes it away with
/// `hide`. Any announcement may use it; home's are `HomeAnnouncements`.
@MainActor
public final class AnnouncementCardView: UIView {
    private let card = UIControl()
    /// At the card's left, twice a row's mark; nil for none.
    public var icon: UIView? {
        didSet {
            oldValue?.removeFromSuperview()
            if let icon { icon.isUserInteractionEnabled = false; card.addSubview(icon) }
            superview?.setNeedsLayout()
        }
    }
    public let title = StyledLabel(style: TextStyles.announcementTitle, color: Palette.text)
    public let body = StyledLabel(style: TextStyles.announcementBody, color: Palette.textSecondary)
    public let close = UIButton(type: .system)
    /// A tap on the card.
    public var action: (() -> Void)?
    /// The ×, or VoiceOver's escape.
    public var onClose: (() -> Void)?
    public private(set) var isShowing = false
    /// The room the content under it leaves (`AnnouncementCardLayout.room`); 0 while away.
    public private(set) var room: CGFloat = 0

    public override init(frame: CGRect) {
        super.init(frame: frame)
        accessibilityIdentifier = "announcement"
        card.backgroundColor = UIColor(Palette.groupedCard)
        card.layer.cornerRadius = AnnouncementCardLayout.Metrics.radius
        card.layer.cornerCurve = .continuous
        card.isAccessibilityElement = true
        card.accessibilityTraits = .button
        card.accessibilityIdentifier = "announcement-card"
        card.addAction(UIAction { [weak self] _ in self?.action?() }, for: .touchUpInside)
        card.addAction(UIAction { [weak self] _ in self?.card.backgroundColor = UIColor(Palette.groupedCellHighlight) }, for: [.touchDown, .touchDragEnter])
        card.addAction(UIAction { [weak self] _ in self?.card.backgroundColor = UIColor(Palette.groupedCard) }, for: [.touchUpInside, .touchUpOutside, .touchCancel, .touchDragExit])
        addSubview(card)
        for label in [title, body] {
            label.isUserInteractionEnabled = false
            card.addSubview(label)
        }
        close.setImage(.icon(.ionicons("close"), size: AnnouncementCardLayout.Metrics.closeGlyph).withRenderingMode(.alwaysTemplate), for: .normal)
        close.tintColor = UIColor(Palette.textSecondary)
        close.accessibilityLabel = Strings.close
        close.accessibilityIdentifier = "announcement-close"
        close.addAction(UIAction { [weak self] _ in
            self?.hide()
            self?.onClose?()
        }, for: .primaryActionTriggered)
        addSubview(close)
        isHidden = true
        alpha = 0
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// Shows `title` and `body`, over whatever it said before.
    public func show(title: String, body: String) {
        let wasShowing = isShowing
        isShowing = true
        self.title.string = title
        self.body.string = body
        card.accessibilityLabel = "\(title) \(body)"
        isHidden = false
        superview?.setNeedsLayout()
        guard !wasShowing else { return }
        UIView.animate(withDuration: UIAccessibility.isReduceMotionEnabled ? 0 : 0.25) { self.alpha = 1 }
    }

    public func hide() {
        guard isShowing else { return }
        isShowing = false
        room = 0
        superview?.setNeedsLayout()
        UIView.animate(withDuration: UIAccessibility.isReduceMotionEnabled ? 0 : 0.2, animations: { self.alpha = 0 }) { _ in
            if !self.isShowing { self.isHidden = true }
        }
    }

    /// Fills the screen's view; the card is placed in it. `opacity` is the
    /// screen's own, where its card scrolls away under a bar.
    public func place(in bounds: CGRect, safeArea: UIEdgeInsets, opacity: CGFloat = 1) {
        for view in [card, close] { view.alpha = opacity }
        frame = bounds
        let layout = AnnouncementCardLayout(size: bounds.size, safeArea: LayoutInsets(safeArea), hasIcon: icon != nil, title: title.measurable, body: body.measurable)
        card.setLayoutFrame(layout.frame)
        room = isShowing ? layout.room : 0
        icon?.frame = layout.icon
        title.setLayoutFrame(layout.title)
        body.setLayoutFrame(layout.body)
        close.setLayoutFrame(layout.close.offsetBy(dx: layout.frame.minX, dy: layout.frame.minY))
    }

    public override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        isShowing && card.alpha > 0.5 && (card.frame.contains(point) || close.frame.contains(point))
    }

    public override func accessibilityPerformEscape() -> Bool {
        guard isShowing else { return false }
        hide()
        onClose?()
        return true
    }
}
#endif
