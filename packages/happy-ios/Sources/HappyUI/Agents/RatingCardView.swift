#if canImport(UIKit)
import HappyLayout
import UIKit

/// A permanent, user-initiated App Store link. StoreKit handles automatic requests separately.
@MainActor
final class RatingCardView: UIView {
    static let reviewURL = URL(string: "https://apps.apple.com/app/id6748571505?action=write-review")!
    private let gradient = CAGradientLayer()
    let boba = StateSceneView(scene: .boba, size: RatingCardLayout.art, replayLabel: Strings.Rating.replay)
    private let title = UILabel()
    private let detail = UILabel()
    let button = UIButton(type: .system)

    init(open: @escaping (URL) -> Void) {
        super.init(frame: .zero)
        accessibilityIdentifier = "settings-rating"
        clipsToBounds = true
        layer.cornerRadius = SettingsLayout.Metrics.radius
        layer.cornerCurve = .continuous
        layer.insertSublayer(gradient, at: 0)
        gradient.locations = [0, 0.42, 0.94]
        updateGradient()
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (view: RatingCardView, _) in view.updateGradient() }
        // Wait for the reader to scroll the art into view before its one play.
        boba.isHidden = true
        addSubview(boba)
        title.text = Strings.Rating.title
        title.font = UIFontMetrics(forTextStyle: .title2).scaledFont(for: Fonts.ui(.bold, size: 22))
        title.textColor = UIColor(Palette.settingsText)
        title.accessibilityTraits.insert(.header)
        detail.text = Strings.Rating.detail
        detail.font = UIFontMetrics(forTextStyle: .body).scaledFont(for: Fonts.ui(.regular, size: 16))
        detail.textColor = UIColor(Palette.ratingDetail)
        for label in [title, detail] {
            label.numberOfLines = 0
            label.textAlignment = .center
            label.adjustsFontForContentSizeCategory = true
            addSubview(label)
        }
        button.setTitle(Strings.Rating.action, for: .normal)
        button.setTitleColor(.white, for: .normal)
        button.backgroundColor = UIColor(Palette.ratingViolet)
        button.titleLabel?.font = UIFontMetrics(forTextStyle: .headline).scaledFont(for: Fonts.ui(.semiBold, size: 17))
        button.titleLabel?.adjustsFontForContentSizeCategory = true
        button.titleLabel?.numberOfLines = 0
        button.titleLabel?.textAlignment = .center
        button.accessibilityIdentifier = "settings-write-review"
        button.addAction(UIAction { _ in open(Self.reviewURL) }, for: .touchUpInside)
        addSubview(button)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    private func updateGradient() {
        gradient.colors = [Palette.ratingPeach, Palette.ratingPink, Palette.settingsCard].map { UIColor($0).resolvedColor(with: traitCollection).cgColor }
    }

    private func layout(width: CGFloat) -> RatingCardLayout {
        let size = CGSize(width: RatingCardLayout.textWidth(width), height: .greatestFiniteMagnitude)
        let limit = CGSize(width: RatingCardLayout.buttonTextWidth(width), height: .greatestFiniteMagnitude)
        return RatingCardLayout(width: width, titleHeight: title.sizeThatFits(size).height,
                                detailHeight: detail.sizeThatFits(size).height, buttonText: button.titleLabel?.sizeThatFits(limit) ?? .zero)
    }

    override func sizeThatFits(_ size: CGSize) -> CGSize { layout(width: size.width).size }

    override func layoutSubviews() {
        super.layoutSubviews()
        gradient.frame = bounds
        let layout = layout(width: bounds.width)
        boba.frame = layout.boba
        title.frame = layout.title
        detail.frame = layout.detail
        button.frame = layout.button
        button.layer.cornerRadius = layout.button.height / 2
    }

    func updateVisibility(in scroll: UIScrollView) {
        let visible = scroll.bounds.inset(by: scroll.adjustedContentInset)
        boba.isHidden = isHidden || !visible.intersects(convert(boba.frame, to: scroll))
    }

    /// The artwork and text can be visible well before the button clears the bottom inset.
    func buttonIsVisible(in scroll: UIScrollView) -> Bool {
        guard !isHidden, !button.isHidden, !button.bounds.isEmpty, let window else { return false }
        let frame = button.convert(button.bounds, to: window)
        let viewport = scroll.convert(scroll.bounds.inset(by: scroll.adjustedContentInset), to: window)
        let visible = frame.intersection(viewport).intersection(window.bounds)
        return !visible.isEmpty && visible.width * visible.height >= frame.width * frame.height / 2
    }
}
#endif
