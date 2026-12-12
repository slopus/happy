#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// Desktop has already chosen Local or Cloud. Both show a QR code this
/// scanner can read. The download link and manual entry stay in reach.
final class InstallDesktopViewController: UIViewController {
    private let context: AppContext
    private let gradient = GrainGradientView(palette: StartViewController.Colors.grain)
    private let scroll = UIScrollView()
    /// The first screen's slides, measured and never shown, so this one lines up with it.
    private let slides = StartGalleryView.Measure()
    private let art = StateSceneView(scene: .tv, size: StartLayout.Metrics.art, replayLabel: Strings.Start.replay(Strings.Onboarding.offlineOpenStep))
    /// A slide's title and line, as the first screen draws them.
    private let titleLabel = StartGalleryView.titleLabel(Strings.Onboarding.offlineOpenStep)
    private let site = SiteLink()
    private let descriptionLabel = StartGalleryView.bodyLabel(Strings.Start.desktopInstructions)
    private let paste = RoundButton(title: Strings.Start.paste)
    private let scan = RoundButton(title: Strings.Onboarding.scanButton)
    private lazy var more = UIBarButtonItem(
        image: UIImage(systemName: "ellipsis"),
        menu: UIMenu(children: [UIDeferredMenuElement.uncached { [weak self] done in
            guard let self else { return done([]) }
            done(StartMenu.items(context: context, from: self, busy: busy) { [weak self] in self?.busy = $0 })
        }])
    )
    private var busy = false {
        didSet { scan.isLoading = busy; paste.isEnabled = !busy; more.isEnabled = !busy }
    }

    init(context: AppContext) {
        self.context = context
        super.init(nibName: nil, bundle: nil)
        followsTextSize()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "install-desktop"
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
        more.accessibilityIdentifier = "install-desktop-more"
        navigationItem.rightBarButtonItem = more
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.alwaysBounceVertical = false
        view.addSubview(scroll)
        titleLabel.decoration = StartGalleryView.noOrphan
        site.onTap = { UIApplication.shared.open(Strings.Onboarding.desktopURL) }
        scan.accessibilityIdentifier = "install-desktop-scan"
        scan.onTap = { [weak self] in self?.startScan() }
        paste.accessibilityIdentifier = "install-desktop-paste"
        paste.glass = .regular
        paste.label.color = Palette.startText
        paste.onTap = { [weak self] in
            guard let self else { return }
            AccountAdding.enterLink(context: context, from: self, message: Strings.Start.pasteMessage) { [weak self] in self?.busy = $0 }
        }
        for subview in [art, titleLabel, site, descriptionLabel, scan, paste] {
            scroll.addSubview(subview)
        }
        for label in slides.labels.flatMap({ [$0.title, $0.body] }) {
            label.isHidden = true
            view.addSubview(label)
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        // The first screen's safe area: without this one's bar, which sits over its top row.
        var insets = view.safeAreaInsets
        if let bar = navigationController?.navigationBar, !bar.isHidden {
            insets.top = max(0, insets.top - bar.frame.height)
        }
        let safeArea = LayoutInsets(insets)
        let button = scan.layout(width: StartLayout.Metrics.buttonMinWidth).size
        let layout = InstallDesktopLayout(
            size: view.bounds.size,
            safeArea: safeArea,
            start: StartLayout(size: view.bounds.size, safeArea: safeArea, button: button,
                               cloud: paste.layout(width: StartLayout.Metrics.buttonMinWidth).size, slides: slides.slides, dots: slides.dotsSize),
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
        scan.setLayoutFrame(layout.button)
        paste.setLayoutFrame(layout.secondary)
    }

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .portraitOnPhone }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        turnsUprightOnPhone()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        Analytics.shared.onboardingStepViewed(.installDesktop, on: self)
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        Analytics.shared.onboardingStepLeft(self)
    }

    /// The scanner; whatever it reads, `HappyScan` routes.
    private func startScan() {
        guard !busy else { return }
        AccountAdding.begin(context: context, from: self) { [weak self] in self?.busy = $0 }
    }
}

/// "Download from happy.engineering", the domain underlined, a 40 tall
/// target in the gradient's text colour (the link colour is under AA on
/// its light tints), read out as it reads, a link. The migration screen
/// uses it too, for the site and for Learn more (`prefix` empty, all of it
/// underlined).
final class SiteLink: UIControl {
    let label = StyledLabel(style: TextStyles.secondaryAction, color: Palette.startText, lines: 1)
    var onTap: (() -> Void)?

    init(prefix: String = Strings.Start.installDownloadPrefix, linked: String = Strings.Onboarding.installBodyLink, identifier: String = "install-desktop-site") {
        super.init(frame: .zero)
        label.string = prefix + linked
        label.decoration = { text in
            let domain = NSRange(location: (prefix as NSString).length, length: text.length - (prefix as NSString).length)
            text.addAttribute(.underlineStyle, value: NSUnderlineStyle.single.rawValue, range: domain)
        }
        label.isUserInteractionEnabled = false
        addSubview(label)
        layer.cornerRadius = TextActionLayout.Metrics.cornerRadius
        isAccessibilityElement = true
        accessibilityLabel = label.string
        accessibilityTraits = .link
        accessibilityIdentifier = identifier
        addTarget(self, action: #selector(tapped), for: .touchUpInside)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func apply(_ layout: InstallDesktopLayout) {
        label.setLayoutFrame(layout.linkLabel)
    }

    func apply(_ link: MigrationScreenLayout.Link) {
        setLayoutFrame(link.target)
        label.setLayoutFrame(link.label)
    }

    override var isHighlighted: Bool {
        didSet { backgroundColor = isHighlighted ? UIColor(Palette.surfacePressedOverlay) : nil }
    }

    @objc private func tapped() {
        onTap?()
    }
}
#endif
