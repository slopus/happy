#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// Open Happy on your computer: after the intro, after its sign-in, and
/// the picker's Pair my computer. Desktop
/// chooses Local or Happy Cloud. After sign-in, the account's first
/// servers replace this prompt as soon as they are available. Two
/// numbered steps say how to get to a computer's code, the first
/// a link to the download; Scan QR code opens the scanner, and manual
/// entry stays in reach in ⋯ and the scanner. Under it, the text button
/// Can’t access a computer? sets up on this phone instead
/// (`CloudScreens.setUpHere`). Its picture is still:
/// nothing here moves beside the instructions, on arrival or under a tap.
/// Two more of Happy's pictures fill what room is left, tilted and as still
/// (`InstallDesktopLayout.Filler`): decoration only, so they take no touch
/// and assistive technology is told nothing of them.
final class InstallDesktopViewController: UIViewController {
    private let context: AppContext
    /// Opened from a choice of where the agents run (the picker, the
    /// waitlist), so a code for elsewhere asks first.
    let picked: Bool
    private var discovery: Task<Void, Never>?
    private let gradient = GrainGradientView(palette: StartViewController.Colors.grain)
    private let scroll = UIScrollView()
    /// The first screen, measured and never shown, so this one lines up with it.
    private let reference = StartViewController.Reference()
    private let art = StateSceneView(scene: .tv, size: StartLayout.Metrics.art, play: .still, replayLabel: Strings.Start.replay(Strings.Onboarding.offlineOpenStep))
    /// A slide's title and line, as the first screen draws them.
    private let titleLabel = StartGalleryView.titleLabel(Strings.Onboarding.offlineOpenStep)
    /// The fillers: the robot at the upper left, the sparkles at the lower
    /// right, each held on its resting frame.
    private(set) lazy var upperFiller = Self.filler(.robot)
    private(set) lazy var lowerFiller = Self.filler(.sparkles)

    /// The frames last applied; a test reads them.
    private(set) var layout: InstallDesktopLayout?

    private static func filler(_ scene: StateScene) -> StateSceneView {
        let view = StateSceneView(scene: scene, size: InstallDesktopLayout.Metrics.fillerMaxSide, play: .still, replayLabel: "")
        view.isUserInteractionEnabled = false
        view.isAccessibilityElement = false
        view.accessibilityElementsHidden = true
        return view
    }

    private let numbers = [InstallDesktopViewController.stepLabel("1."), InstallDesktopViewController.stepLabel("2.")]
    /// The first step, all of it the site's link.
    private let site = SiteLink(prefix: Strings.Start.stepDownloadPrefix, label: InstallDesktopViewController.stepLabel(""), linkColor: Palette.startText)
    private let follow = InstallDesktopViewController.stepLabel(Strings.Start.stepFollow)

    /// A step's number or words: a slide's line, from the left.
    private static func stepLabel(_ string: String) -> StyledLabel {
        let label = StyledLabel(style: TextStyles.startSlideBody, color: Palette.startTextSecondary, alignment: .left)
        label.string = string
        return label
    }
    private let scan = RoundButton(title: Strings.Onboarding.scanButton)
    private let phone = RoundButton(title: Strings.Start.noComputer, display: .inverted)
    private lazy var more = UIBarButtonItem(
        image: UIImage(systemName: "ellipsis"),
        menu: UIMenu(children: [UIDeferredMenuElement.uncached { [weak self] done in
            guard let self else { return done([]) }
            done(StartMenu.items(context: context, from: self, busy: busy) { [weak self] in self?.busy = $0 })
        }])
    )
    private var busy = false {
        didSet { scan.isLoading = busy; phone.isEnabled = !busy; more.isEnabled = !busy }
    }

    init(context: AppContext, picked: Bool = false) {
        self.context = context
        self.picked = picked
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
        site.onTap = {
            Analytics.shared.controlUsed(.open, on: .installDesktop)
            UIApplication.shared.open(Strings.Onboarding.desktopURL)
        }
        scan.accessibilityIdentifier = "install-desktop-scan"
        scan.onTap = { [weak self] in self?.startScan() }
        phone.accessibilityIdentifier = "install-desktop-phone"
        phone.label.color = Palette.startTextSecondary
        phone.onTap = { [weak self] in self?.continueOnPhone() }
        // Under everything else: a filler never covers a word or a control.
        for subview in [upperFiller, lowerFiller, art, titleLabel] + numbers + [site, follow, scan, phone] as [UIView] {
            scroll.addSubview(subview)
        }
        reference.install(in: view)
        NotificationCenter.default.addObserver(self, selector: #selector(checkAfterForegrounding), name: UIApplication.willEnterForegroundNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(stopWatching), name: UIApplication.didEnterBackgroundNotification, object: nil)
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
            barBottom: view.safeAreaInsets.top,
            // The first screen's own: the TV where its mark is, Scan QR
            // code where Start is.
            start: reference.layout(size: view.bounds.size, safeArea: safeArea),
            title: titleLabel.measurable,
            numbers: numbers.map(\.measurable),
            steps: [site.label.measurable, follow.measurable],
            button: button,
            tertiary: phone.layout(width: StartLayout.Metrics.buttonMinWidth).size
        )
        self.layout = layout
        scroll.frame = view.bounds
        scroll.contentSize = CGSize(width: view.bounds.width, height: layout.contentHeight)
        art.setLayoutFrame(layout.art)
        titleLabel.setLayoutFrame(layout.title)
        for (number, step) in zip(numbers, layout.steps) { number.setLayoutFrame(step.number) }
        site.setLayoutFrame(layout.link)
        site.apply(layout)
        if layout.steps.count > 1 { follow.setLayoutFrame(layout.steps[1].text) }
        scan.setLayoutFrame(layout.button)
        phone.setLayoutFrame(layout.tertiary)
        place(upperFiller, layout.upper)
        place(lowerFiller, layout.lower)
    }

    /// A filler where the layout has it, turned; hidden where it has none.
    private func place(_ view: StateSceneView, _ filler: InstallDesktopLayout.Filler?) {
        view.isHidden = filler == nil
        guard let filler else { return }
        view.transform = .identity
        view.bounds = CGRect(x: 0, y: 0, width: filler.side, height: filler.side)
        view.center = filler.center
        view.transform = CGAffineTransform(rotationAngle: filler.degrees * .pi / 180)
    }

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .portraitOnPhone }

    /// Where this screen puts its TV and the top of its title, worked out
    /// as it does (`InstallDesktopLayout` on the first screen's
    /// `StartLayout`), for the screens after it to put theirs in the same
    /// place: the pairing's Link your computer, and Continue setup on your
    /// computer. Its measuring labels are never shown (`attach`).
    @MainActor final class Anchor {
        private let reference = StartViewController.Reference()

        /// Puts the measuring pieces in `view`, hidden, so they follow its text size.
        func attach(to view: UIView) { reference.install(in: view) }

        /// The TV's square and the title's top in `view`, in its scrolled
        /// content, under the same bar as this screen's: the first
        /// screen's mark and title.
        func place(in view: UIView, bar: UINavigationBar?) -> (art: CGRect, title: CGFloat) {
            reference.hero(in: view, bar: bar)
        }
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        turnsUprightOnPhone()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        Analytics.shared.onboardingStepViewed(.installDesktop, on: self)
        stepAppeared()
        // The provider step just read the directory before showing this page.
        watchForServers(immediately: false)
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        stopWatching()
        placeWillDisappear()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        stepDisappeared(.installDesktop)
        Analytics.shared.onboardingStepLeft(self)
    }

    @objc private func stopWatching() {
        discovery?.cancel()
        discovery = nil
    }

    @objc private func checkAfterForegrounding() { watchForServers(immediately: true) }

    /// Only the neutral prompt after sign-in. Never redirect someone who
    /// explicitly picked pairing, is scanning, or already left for another flow.
    private func watchForServers(immediately: Bool) {
        stopWatching()
        guard !picked, viewIfLoaded?.window != nil, navigationController?.topViewController === self,
              let directory = context.account.cloudDirectory,
              let entry = directory.entry(for: CloudScreens.account), let session = entry.session else { return }
        discovery = Task { [weak self] in
            if !immediately { try? await Task.sleep(for: CloudGroupsViewController.discoveryInterval) }
            while !Task.isCancelled, self != nil, directory.contains(entry) {
                if self?.canShowServers == true,
                   let home = try? await CloudAccountSection.load(session, for: entry), !home.servers.isEmpty,
                   !Task.isCancelled, directory.contains(entry), let self, canShowServers, let navigation = navigationController {
                    let picker = CloudGroupsViewController(context: context, discovered: (entry, home))
                    navigation.setViewControllers(Array(navigation.viewControllers.dropLast()) + [picker], animated: true)
                    return
                }
                try? await Task.sleep(for: CloudGroupsViewController.discoveryInterval)
            }
        }
    }

    private var canShowServers: Bool {
        !busy && viewIfLoaded?.window != nil && navigationController?.topViewController === self
            && navigationController?.transitionCoordinator == nil && presentedViewController == nil
    }

    /// No computer: set up on this phone.
    private func continueOnPhone() {
        guard !busy else { return }
        Analytics.shared.controlUsed(.installDesktopContinueOnPhone, on: .installDesktop)
        Analytics.shared.onboardingWayChosen(.happyCloud)
        navigationController?.pushViewController(CloudScreens.setUpHere(context: context), animated: true)
    }

    /// The scanner; whatever it reads, `HappyScan` routes.
    private func startScan() {
        guard !busy else { return }
        Analytics.shared.controlUsed(.installDesktopScan, on: .installDesktop)
        AccountAdding.begin(context: context, from: self) { [weak self] in self?.busy = $0 }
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
