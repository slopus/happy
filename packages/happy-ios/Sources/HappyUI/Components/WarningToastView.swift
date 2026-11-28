#if canImport(UIKit)
import HappyLayout
import UIKit

/// A warning toast: an amber card over the top of a screen, under its
/// bar, saying in regular text that what the person just did didn't work
/// (a wrong code, no network), with a close button (`WarningToastLayout`).
///
/// It lies over the screen and moves nothing on it. A screen adds one to
/// its view, places it from its own layout (`place(in:safeArea:)`) and
/// calls `show` and `hide`:
///
/// - `show` slides it in from just above its place and tells VoiceOver;
///   a second `show` while it is up changes its words where it is;
/// - it stays until it is closed, the person acts again or leaves the
///   screen, which the screen says with `hide`: no timer takes away words
///   the person may still be reading.
///
/// Only the card takes touches; the screen under the rest stays live.
@MainActor
public final class WarningToastView: UIView {
    private let card = UIView()
    public let label = StyledLabel(style: TextStyles.warningToast, color: Palette.warningToastText)
    public let close = UIButton(type: .system)
    /// Closed by its button (not by the screen's `hide`).
    public var onClose: (() -> Void)?

    /// What it says; nil while it is away.
    public private(set) var message: String?
    public var isShowing: Bool { message != nil }

    public override init(frame: CGRect) {
        super.init(frame: frame)
        accessibilityIdentifier = "warning-toast"
        card.backgroundColor = UIColor(Palette.warningToastFill)
        card.layer.cornerRadius = WarningToastLayout.Metrics.radius
        card.layer.cornerCurve = .continuous
        card.layer.shadowColor = UIColor.black.cgColor
        card.layer.shadowOpacity = WarningToastLayout.Metrics.shadowOpacity
        card.layer.shadowRadius = WarningToastLayout.Metrics.shadowRadius
        card.layer.shadowOffset = CGSize(width: 0, height: WarningToastLayout.Metrics.shadowOffsetY)
        addSubview(card)
        label.accessibilityIdentifier = "warning-toast-text"
        card.addSubview(label)
        close.setImage(.icon(.ionicons("close"), size: WarningToastLayout.Metrics.closeGlyph).withRenderingMode(.alwaysTemplate), for: .normal)
        close.tintColor = UIColor(Palette.warningToastText)
        close.accessibilityLabel = Strings.close
        close.accessibilityIdentifier = "warning-toast-close"
        close.addAction(UIAction { [weak self] _ in
            self?.hide()
            self?.onClose?()
        }, for: .primaryActionTriggered)
        card.addSubview(close)
        alpha = 0
        isHidden = true
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// Says `text`, over whatever it said before.
    public func show(_ text: String) {
        let wasShowing = isShowing
        message = text
        label.string = text
        isHidden = false
        superview?.setNeedsLayout()
        superview?.layoutIfNeeded()
        let reduced = UIAccessibility.isReduceMotionEnabled
        if !wasShowing, !reduced { card.transform = CGAffineTransform(translationX: 0, y: -WarningToastLayout.Metrics.slide) }
        UIView.animate(withDuration: reduced ? 0 : 0.3, delay: 0, usingSpringWithDamping: 0.85, initialSpringVelocity: 0, options: [.beginFromCurrentState, .allowUserInteraction]) {
            self.alpha = 1
            self.card.transform = .identity
        }
        UIAccessibility.post(notification: .announcement, argument: text)
    }

    /// Takes it away; nothing when it is away already.
    public func hide(animated: Bool = true) {
        guard isShowing else { return }
        message = nil
        let reduced = UIAccessibility.isReduceMotionEnabled || !animated
        let gone = {
            self.alpha = 0
            if !reduced { self.card.transform = CGAffineTransform(translationX: 0, y: -WarningToastLayout.Metrics.slide) }
        }
        let done = { (_: Bool) in
            // Shown again meanwhile: it stays.
            guard !self.isShowing else { return }
            self.isHidden = true
            self.card.transform = .identity
        }
        if reduced {
            gone()
            done(true)
        } else {
            UIView.animate(withDuration: 0.2, delay: 0, options: [.beginFromCurrentState], animations: gone, completion: done)
        }
    }

    /// Fills the screen's view; the card is placed in it. From the
    /// screen's layout, with its bounds and safe area.
    public func place(in bounds: CGRect, safeArea: UIEdgeInsets) {
        frame = bounds
        let layout = WarningToastLayout(size: bounds.size, safeArea: LayoutInsets(safeArea), label: label.measurable)
        let transform = card.transform
        card.transform = .identity
        card.setLayoutFrame(layout.frame)
        card.layer.shadowPath = UIBezierPath(roundedRect: CGRect(origin: .zero, size: layout.frame.size), cornerRadius: WarningToastLayout.Metrics.radius).cgPath
        card.transform = transform
        label.setLayoutFrame(layout.label)
        close.setLayoutFrame(layout.close)
    }

    /// The card's frame in the screen, at rest.
    public var cardFrame: CGRect {
        CGRect(x: card.center.x - card.bounds.width / 2, y: card.center.y - card.bounds.height / 2, width: card.bounds.width, height: card.bounds.height)
    }

    public override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        isShowing && cardFrame.contains(point)
    }

    public override func accessibilityPerformEscape() -> Bool {
        guard isShowing else { return false }
        hide()
        onClose?()
        return true
    }
}
#endif
