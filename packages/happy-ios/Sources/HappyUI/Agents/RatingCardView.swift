#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// One question, one animated scene, and two choices.
@MainActor
final class RatingCardView: UIView {
    private let gradient = CAGradientLayer()
    let boba = StateSceneView(scene: .boba, size: RatingCardLayout.art, replayLabel: Strings.Rating.replay, immediate: true)
    private let title = UILabel()
    private let sparkles = Palette.ratingStars.map { token in
        let layer = CAShapeLayer()
        layer.fillColor = UIColor(token).cgColor
        return layer
    }
    let no = UIButton(type: .system)
    let yes = UIButton(type: .system)

    init() {
        super.init(frame: .zero)
        accessibilityIdentifier = "rating-choice"
        clipsToBounds = true
        layer.cornerRadius = SettingsLayout.Metrics.radius
        layer.cornerCurve = .continuous
        layer.insertSublayer(gradient, at: 0)
        backgroundColor = UIColor(Palette.settingsCard)
        gradient.locations = [0, 0.48, 1]
        sparkles.forEach { layer.addSublayer($0) }
        updateGradient()
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeTrait.self]) { (view: RatingCardView, _) in view.updateGradient() }
        addSubview(boba)
        title.text = Strings.Rating.title
        title.font = UIFontMetrics(forTextStyle: .title2).scaledFont(for: Fonts.ui(.bold, size: 25))
        title.textColor = UIColor(Palette.settingsText)
        title.accessibilityTraits.insert(.header)
        title.numberOfLines = 0
        title.textAlignment = .center
        title.adjustsFontForContentSizeCategory = true
        addSubview(title)
        no.setTitle(Strings.Rating.no, for: .normal)
        no.setTitleColor(UIColor(Palette.ratingDetail), for: .normal)
        no.accessibilityIdentifier = "rating-no"
        yes.setTitle(Strings.Rating.yes, for: .normal)
        yes.setTitleColor(.white, for: .normal)
        yes.backgroundColor = UIColor(Palette.ratingViolet)
        yes.accessibilityIdentifier = "rating-yes"
        for button in [yes, no] {
            button.titleLabel?.font = UIFontMetrics(forTextStyle: .headline).scaledFont(for: Fonts.ui(.semiBold, size: 17))
            button.titleLabel?.adjustsFontForContentSizeCategory = true
            button.titleLabel?.numberOfLines = 0
            button.titleLabel?.textAlignment = .center
            let affirmative = button === yes
            button.addAction(UIAction { [weak self] _ in self?.onChoice?(affirmative) }, for: .touchUpInside)
            addSubview(button)
        }
    }

    var onChoice: ((Bool) -> Void)?

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    private func updateGradient() {
        gradient.colors = [Palette.ratingPeach, Palette.ratingPink, Palette.settingsCard].map { UIColor($0).resolvedColor(with: traitCollection).cgColor }
    }

    private func layout(width: CGFloat) -> RatingCardLayout {
        let size = CGSize(width: RatingCardLayout.textWidth(width), height: .greatestFiniteMagnitude)
        return RatingCardLayout(width: width, titleHeight: title.sizeThatFits(size).height,
                                yesHeight: yes.titleLabel?.sizeThatFits(size).height ?? 0,
                                noHeight: no.titleLabel?.sizeThatFits(size).height ?? 0)
    }

    override func sizeThatFits(_ size: CGSize) -> CGSize { layout(width: size.width).size }

    override func layoutSubviews() {
        super.layoutSubviews()
        let layout = layout(width: bounds.width)
        gradient.frame = layout.gradient
        for (sparkle, rect) in zip(sparkles, layout.sparkles) {
            sparkle.frame = layout.gradient
            let stars = UIBezierPath()
            let centre = CGPoint(x: rect.midX, y: rect.midY)
            stars.move(to: CGPoint(x: rect.midX, y: rect.minY))
            stars.addQuadCurve(to: CGPoint(x: rect.maxX, y: rect.midY), controlPoint: centre)
            stars.addQuadCurve(to: CGPoint(x: rect.midX, y: rect.maxY), controlPoint: centre)
            stars.addQuadCurve(to: CGPoint(x: rect.minX, y: rect.midY), controlPoint: centre)
            stars.addQuadCurve(to: CGPoint(x: rect.midX, y: rect.minY), controlPoint: centre)
            stars.close()
            sparkle.path = stars.cgPath
        }
        boba.frame = layout.boba
        title.frame = layout.title
        no.frame = layout.no
        yes.frame = layout.yes
        yes.layer.cornerRadius = layout.yes.height / 2
    }
}

/// One presentation, one cooldown, at most one affirmative action.
@MainActor
final class RatingChoiceViewController: UIViewController, UIScrollViewDelegate {
    let card = RatingCardView()
    private let scroll = UIScrollView()
    private let backdrop = UIControl()
    private let progress: ReviewProgress
    private let visit = Analytics.RatingLinkVisit()
    private var shown = false
    private var closing = false
    private let afterYes: () -> Void
    private let dismissChoice: (UIViewController, (() -> Void)?) -> Void

    init(progress: ReviewProgress, dismissChoice: @escaping (UIViewController, (() -> Void)?) -> Void = { controller, completion in
        controller.dismiss(animated: !UIAccessibility.isReduceMotionEnabled, completion: completion)
    }, afterYes: @escaping () -> Void) {
        self.dismissChoice = dismissChoice
        self.progress = progress
        self.afterYes = afterYes
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .overFullScreen
        modalTransitionStyle = .crossDissolve
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityViewIsModal = true
        backdrop.backgroundColor = UIColor.black.withAlphaComponent(0.45)
        backdrop.isAccessibilityElement = false
        backdrop.addTarget(self, action: #selector(decline), for: .touchUpInside)
        view.addSubview(backdrop)
        scroll.delegate = self
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.layer.cornerRadius = SettingsLayout.Metrics.radius
        scroll.layer.cornerCurve = .continuous
        view.addSubview(scroll)
        scroll.addSubview(card)
        card.onChoice = { [weak self] affirmative in self?.close(affirmative: affirmative) }
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (self: Self, _) in self.view.setNeedsLayout() }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        backdrop.frame = view.bounds
        let safe = view.bounds.inset(by: view.safeAreaInsets)
        let size = card.sizeThatFits(CGSize(width: RatingCardLayout.width(in: safe), height: .greatestFiniteMagnitude))
        scroll.frame = RatingCardLayout.viewport(in: safe, height: size.height)
        scroll.contentSize = size
        card.frame = CGRect(origin: .zero, size: size)
        card.layoutIfNeeded()
        checkImpression()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !shown else { return }
        shown = true
        progress.recordRequest()
        checkImpression()
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) { checkImpression() }

    private func checkImpression() {
        guard shown, !closing, view.window?.isKeyWindow == true,
              view.window?.windowScene?.activationState == .foregroundActive,
              Self.visible(card.yes.convert(card.yes.bounds, to: scroll), in: scroll.bounds) else { return }
        visit.shown()
    }

    static func visible(_ button: CGRect, in viewport: CGRect) -> Bool {
        let visible = viewport.intersection(button)
        return !button.isEmpty && visible.width * visible.height >= button.width * button.height / 2
    }

    override func accessibilityPerformEscape() -> Bool {
        decline()
        return true
    }

    @objc private func decline() { close(affirmative: false) }

    private func close(affirmative: Bool) {
        guard shown, !closing else { return }
        closing = true
        if affirmative { visit.tapped() }
        dismissChoice(self, affirmative ? afterYes : nil)
    }
}
#endif
