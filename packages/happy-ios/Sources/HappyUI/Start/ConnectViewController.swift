#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// Connect your computer, the main path: the screen after the slides, and
/// what the switcher's Add and Settings' Connect open. The same whether or
/// not anyone is signed in, but for its second button:
///
///     Open Happy on your computer
///     1. Download, 2. Show the QR
///     Scan QR code
///     Sign in, or Your servers once an account is     (`ServersViewController`)
///
/// The buttons, Back or Close and ⋯ are where the slides' are and never
/// move (`ConnectLayout`). Whatever the scanner reads, `HappyScan` routes.
///
/// The computer's picture is still: nothing moves beside the
/// instructions. Two more of Happy's pictures fill what room is left,
/// tilted and as still (`ConnectLayout.Filler`): decoration only, so they
/// take no touch and assistive technology is told nothing of them.
final class ConnectViewController: CloudFullscreenViewController, AccountAddingFlow {
    let context: AppContext
    private let scroll = FadingScrollView()
    /// The slides, measured and never shown, so this lines up with them.
    private let reference = StartViewController.Reference()
    private let titleLabel = StartGalleryView.titleLabel(Strings.Onboarding.offlineOpenStep)
    private let art = StateSceneView(scene: .tv, size: StartLayout.Metrics.art, play: .still, replayLabel: Strings.Start.replay(Strings.Onboarding.offlineOpenStep))
    /// The fillers: the robot at the upper left, the sparkles at the lower
    /// right, each held on its resting frame.
    private(set) lazy var upperFiller = Self.filler(.robot)
    private(set) lazy var lowerFiller = Self.filler(.sparkles)
    private let numbers = ["1.", "2."].map { ConnectViewController.stepLabel($0) }
    /// The first step, all of it the site's link.
    private let site = SiteLink(prefix: Strings.Start.stepDownloadPrefix, label: ConnectViewController.stepLabel(""), linkColor: Palette.startText)
    private let follow = ConnectViewController.stepLabel(Strings.Start.stepFollow)
    let primary = RoundButton(title: Strings.Onboarding.scanButton)
    let secondary = RoundButton(title: "")
    private lazy var more = StartMenu.button(context: context, from: self, identifier: "connect-more", isBusy: { [weak self] in self?.busy == true }) { [weak self] in self?.busy = $0 }
    private var busy = false {
        didSet {
            primary.isLoading = busy
            secondary.isEnabled = !busy
            more.isEnabled = !busy
        }
    }

    /// The frames last applied; a test reads them.
    private(set) var layout: ConnectLayout?

    override var onboardingStep: AnalyticsEvent.OnboardingStep? { .installDesktop }

    init(context: AppContext) {
        self.context = context
        super.init(nibName: nil, bundle: nil)
        followsTextSize()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    private static func filler(_ scene: StateScene) -> StateSceneView {
        let view = StateSceneView(scene: scene, size: ConnectLayout.Metrics.fillerMaxSide, play: .still, replayLabel: "")
        view.isUserInteractionEnabled = false
        view.isAccessibilityElement = false
        view.accessibilityElementsHidden = true
        return view
    }

    /// A step's number or words: a slide's line, from the left.
    private static func stepLabel(_ string: String) -> StyledLabel {
        let label = StyledLabel(style: TextStyles.startSlideBody, color: Palette.startTextSecondary, alignment: .left)
        label.string = string
        return label
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "connect"
        navigationItem.rightBarButtonItem = more
        view.addSubview(scroll)
        titleLabel.decoration = StartGalleryView.noOrphan
        titleLabel.accessibilityIdentifier = "connect-title"
        site.onTap = {
            Analytics.shared.controlUsed(.open, on: .installDesktop)
            UIApplication.shared.open(Strings.Onboarding.desktopURL)
        }
        // Under everything else: a filler never covers a word or a control.
        for subview in [upperFiller, lowerFiller, art] + numbers + [site, follow, titleLabel] as [UIView] { scroll.addSubview(subview) }
        primary.accessibilityIdentifier = "connect-scan"
        primary.onTap = { [weak self] in self?.startScan() }
        secondary.glass = .regular
        secondary.label.color = Palette.startText
        view.addSubview(primary)
        view.addSubview(secondary)
        reference.install(in: view)
        NotificationCenter.default.addObserver(self, selector: #selector(updateSecondary), name: CloudDirectory.didChange, object: nil)
        updateSecondary()
    }

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .portraitOnPhone }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        turnsUprightOnPhone()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if navigationController is CloudNavigationController { Analytics.shared.screenViewed(.accountAdd) }
        // The sign-in opens on the liquid metal cloud.
        if !context.account.isSignedInToCloud { LiquidMetalView.prepare() }
    }

    // MARK: Its ways on

    @objc private func updateSecondary() {
        let signedIn = context.account.isSignedInToCloud
        secondary.title = signedIn ? Strings.CloudConnect.serversTitle : Strings.CloudConnect.signInTitle
        secondary.accessibilityIdentifier = signedIn ? "connect-servers" : "connect-sign-in"
        secondary.onTap = { [weak self] in
            guard let self, !busy else { return }
            if signedIn { return ServersViewController.takePlace(of: self, context: context) }
            Analytics.shared.onboardingWayChosen(.happyCloud)
            AccountAdding.signIn(context: context, from: self)
        }
    }

    private func startScan() {
        guard !busy else { return }
        Analytics.shared.controlUsed(.installDesktopScan, on: .installDesktop)
        Analytics.shared.onboardingWayChosen(.scanCode)
        AccountAdding.begin(context: context, from: self) { [weak self] in self?.busy = $0 }
    }

    // MARK: Layout

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let bar = navigationController?.navigationBar
        let layout = ConnectLayout(
            size: view.bounds.size, safeArea: reference.safeArea(in: view, bar: bar), barBottom: view.safeAreaInsets.top, start: reference.layout(in: view, bar: bar),
            title: titleLabel.measurable, numbers: numbers.map(\.measurable), words: [site.label.measurable, follow.measurable]
        )
        self.layout = layout
        scroll.setLayoutFrame(view.bounds)
        scroll.contentSize = CGSize(width: view.bounds.width, height: layout.contentHeight)
        scroll.fade = layout.fade
        primary.setLayoutFrame(layout.primary)
        secondary.setLayoutFrame(layout.secondary)
        titleLabel.setLayoutFrame(layout.title)
        art.setLayoutFrame(layout.art)
        for (number, step) in zip(numbers, layout.steps) { number.setLayoutFrame(step.number) }
        site.setLayoutFrame(layout.link)
        site.apply(layout)
        if layout.steps.count > 1 { follow.setLayoutFrame(layout.steps[1].text) }
        place(upperFiller, layout.upper)
        place(lowerFiller, layout.lower)
    }

    /// A filler where the layout has it, turned; hidden where it has none.
    private func place(_ view: StateSceneView, _ filler: ConnectLayout.Filler?) {
        view.isHidden = filler == nil
        guard let filler else { return }
        view.transform = .identity
        view.bounds = CGRect(x: 0, y: 0, width: filler.side, height: filler.side)
        view.center = filler.center
        view.transform = CGAffineTransform(rotationAngle: filler.degrees * .pi / 180)
    }
}

/// "Download from happy.engineering", the domain underlined, a 40 tall
/// target in the gradient's text colour (the link colour is under AA on
/// its light tints), read out as it reads, a link. The migration screen
/// uses it too, for the site and for Learn more (`prefix` empty, all of it
/// underlined). Open Happy on your computer's first step is one in a
/// step's type (`label`), the domain in the title's ink (`linkColor`).
final class SiteLink: UIControl {
    let label: StyledLabel
    var onTap: (() -> Void)?

    init(prefix: String = Strings.Start.installDownloadPrefix, linked: String = Strings.Onboarding.installBodyLink, identifier: String = "install-desktop-site",
         label: StyledLabel = StyledLabel(style: TextStyles.secondaryAction, color: Palette.startText, lines: 1), linkColor: ColorToken? = nil) {
        self.label = label
        super.init(frame: .zero)
        label.string = prefix + linked
        label.decoration = { text in
            let domain = NSRange(location: (prefix as NSString).length, length: text.length - (prefix as NSString).length)
            text.addAttribute(.underlineStyle, value: NSUnderlineStyle.single.rawValue, range: domain)
            if let linkColor { text.addAttribute(.foregroundColor, value: UIColor(linkColor), range: domain) }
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

    func apply(_ layout: ConnectLayout) {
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
