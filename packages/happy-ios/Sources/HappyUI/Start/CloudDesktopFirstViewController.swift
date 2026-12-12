#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// The mobile-cloud-desktop-first experiment's test variant
/// (`FeatureFlag.cloudDesktopFirst`), opened by Start's Happy Cloud in
/// place of the sign-in: a phone seldom has a Claude or Codex sign-in to
/// hand, so this says to start Happy Cloud on a computer, with Happy
/// Desktop, and come back here signed in to the same account. Continue on
/// this phone opens the sign-in (`CloudScreens.first`) as control does.
/// Install desktop's page in all but its words and button: the same Grain
/// Gradient, bar and ⋯ (`StartMenu`), and `InstallDesktopLayout`, over
/// the first screen as Happy Cloud's side lays it out, so the button stays
/// where Sign up was.
/// Temporary: delete with its experiment.
final class CloudDesktopFirstViewController: UIViewController {
    private let context: AppContext
    private let gradient = GrainGradientView(palette: StartViewController.Colors.grain)
    private let scroll = UIScrollView()
    /// The first screen on Happy Cloud's side, measured and never shown, so
    /// this one lines up with it: Continue on this phone where Sign up was.
    private let reference = StartViewController.Reference()
    private let art = StateSceneView(scene: .tv, size: StartLayout.Metrics.art, replayLabel: Strings.Start.replay(Strings.Start.desktopFirstTitle))
    private let titleLabel = StartGalleryView.titleLabel(Strings.Start.desktopFirstTitle)
    private let site = SiteLink()
    private let descriptionLabel = StartGalleryView.bodyLabel(Strings.Start.desktopFirstBody)
    private let phone = RoundButton(title: Strings.Start.desktopFirstContinue)
    private lazy var more = UIBarButtonItem(
        image: UIImage(systemName: "ellipsis"),
        menu: UIMenu(children: [UIDeferredMenuElement.uncached { [weak self] done in
            guard let self else { return done([]) }
            done(StartMenu.items(context: context, from: self, busy: busy) { [weak self] in self?.busy = $0 })
        }])
    )
    private var busy = false {
        didSet { phone.isEnabled = !busy; more.isEnabled = !busy }
    }

    init(context: AppContext) {
        self.context = context
        super.init(nibName: nil, bundle: nil)
        followsTextSize()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "cloud-desktop-first"
        gradient.frame = view.bounds
        gradient.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(gradient)
        // The gradient shows through the bar.
        let bar = UINavigationBarAppearance()
        bar.configureWithTransparentBackground()
        navigationItem.standardAppearance = bar
        navigationItem.scrollEdgeAppearance = bar
        navigationItem.compactAppearance = bar
        minimalBackButton()
        more.accessibilityLabel = Strings.Start.more
        more.accessibilityIdentifier = "cloud-desktop-first-more"
        navigationItem.rightBarButtonItem = more
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.alwaysBounceVertical = false
        view.addSubview(scroll)
        titleLabel.decoration = StartGalleryView.noOrphan
        site.onTap = { UIApplication.shared.open(Strings.Onboarding.desktopURL) }
        phone.accessibilityIdentifier = "cloud-desktop-first-continue"
        phone.onTap = { [weak self] in self?.continueOnPhone() }
        for subview in [art, titleLabel, site, descriptionLabel, phone] {
            scroll.addSubview(subview)
        }
        reference.install(in: view)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        // The first screen's safe area: without this one's bar, which sits over its top row.
        var insets = view.safeAreaInsets
        if let bar = navigationController?.navigationBar, !bar.isHidden {
            insets.top = max(0, insets.top - bar.frame.height)
        }
        let safeArea = LayoutInsets(insets)
        let button = phone.layout(width: StartLayout.Metrics.buttonMinWidth).size
        let layout = InstallDesktopLayout(
            size: view.bounds.size,
            safeArea: safeArea,
            start: reference.layout(size: view.bounds.size, safeArea: safeArea),
            title: titleLabel.measurable,
            link: site.label.measurable,
            description: descriptionLabel.measurable,
            button: button
        )
        scroll.frame = view.bounds
        scroll.contentSize = CGSize(width: view.bounds.width, height: layout.contentHeight)
        art.setLayoutFrame(layout.art)
        titleLabel.setLayoutFrame(layout.title)
        site.setLayoutFrame(layout.link)
        site.apply(layout)
        descriptionLabel.setLayoutFrame(layout.description)
        phone.setLayoutFrame(layout.button)
    }

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .portraitOnPhone }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        turnsUprightOnPhone()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        Analytics.shared.onboardingStepViewed(.cloudDesktopFirst, on: self)
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        Analytics.shared.onboardingStepLeft(self)
    }

    /// Happy Cloud's sign-in on this phone, as control opens it from Start.
    /// Harnesses tap it through this.
    func continueOnPhone() {
        guard !busy else { return }
        navigationController?.pushViewController(CloudScreens.first(context: context), animated: true)
    }
}
#endif
