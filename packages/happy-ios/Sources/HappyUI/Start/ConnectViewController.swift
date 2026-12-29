#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// Open Happy on your computer: after the slides, while nobody is signed
/// in; where someone signed in goes while none of their accounts has a
/// server (`Landing`); and Your servers' Create server on Desktop. Only its
/// second button differs, settled as it is made and never changed on
/// screen:
///
///     Open Happy on your computer
///     1. Download, 2. Show the QR
///     Scan QR code
///     Sign in, or Continue on mobile while signed in
///
/// Continue on mobile makes a server in the setup chat, but reads the lists
/// again first: one that has appeared meanwhile (Happy Desktop's, say)
/// leads to Your servers instead. Where it is the root, ⋯ names the account
/// with its Sign out, which no card here does.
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
    private let art = StateSceneView(scene: .tv, size: StartLayout.Metrics.art, play: .still, replayLabel: Strings.Start.replay(Strings.Onboarding.offlineOpenStep),
                                     immediate: true)
    /// The fillers: the robot at the upper left, the sparkles at the lower
    /// right, each held on its resting frame.
    private(set) lazy var upperFiller = Self.filler(.robot)
    private(set) lazy var lowerFiller = Self.filler(.sparkles)
    private let numbers = ["1.", "2."].map { ConnectViewController.stepLabel($0) }
    /// The first step, all of it the site's link.
    private let site = SiteLink(prefix: Strings.Start.stepDownloadPrefix, label: ConnectViewController.stepLabel(""), linkColor: Palette.startText)
    private let follow = ConnectViewController.stepLabel(Strings.Start.stepFollow)
    let primary = RoundButton(title: Strings.Onboarding.scanButton)
    let secondary: RoundButton
    private lazy var more = StartMenu.button(context: context, from: self, identifier: "connect-more", isBusy: { [weak self] in self?.free == false },
                                             accounts: { [weak self] in self?.accountItems() ?? [] }) { [weak self] in self?.busy = $0 }
    /// Someone was signed in as this was made.
    let isSignedIn: Bool
    /// The servers there were as this was opened: any other is one that has
    /// appeared since.
    private let known: Set<String>
    /// A code or link is being answered.
    private var busy = false {
        didSet { updateBusy() }
    }
    /// Continue on mobile reads the lists.
    private var continuing = false {
        didSet { updateBusy() }
    }
    private var free: Bool { !busy && !continuing }

    private func updateBusy() {
        primary.isLoading = busy
        primary.isEnabled = !continuing
        secondary.isLoading = continuing
        secondary.isEnabled = !busy
        more.isEnabled = free
    }

    /// The frames last applied; a test reads them.
    private(set) var layout: ConnectLayout?

    override var onboardingStep: AnalyticsEvent.OnboardingStep? { .installDesktop }

    init(context: AppContext, known: Set<String> = []) {
        self.context = context
        self.known = known
        isSignedIn = context.account.isSignedInToCloud
        secondary = RoundButton(title: isSignedIn ? Strings.CloudConnect.continueOnMobile : Strings.CloudConnect.signInTitle)
        super.init(nibName: nil, bundle: nil)
        followsTextSize()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// Reads its pictures off the main thread, ahead of whatever may lead
    /// here: it comes in with them drawn, never a frame before them.
    static func prepare() { StateSceneView.preload([.tv, .robot, .sparkles]) }

    private static func filler(_ scene: StateScene) -> StateSceneView {
        let view = StateSceneView(scene: scene, size: ConnectLayout.Metrics.fillerMaxSide, play: .still, replayLabel: "", immediate: true)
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
        secondary.spinner.color = UIColor(Palette.startText)
        secondary.accessibilityIdentifier = isSignedIn ? "connect-continue" : "connect-sign-in"
        secondary.onTap = { [weak self] in
            guard let self else { return }
            if isSignedIn { continueOnMobile() } else { signIn() }
        }
        view.addSubview(primary)
        view.addSubview(secondary)
        reference.install(in: view)
        guard isSignedIn else { return }
        NotificationCenter.default.addObserver(self, selector: #selector(directoryChanged(_:)), name: CloudDirectory.didChange, object: nil)
        askWhich()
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
        if !isSignedIn { LiquidMetalView.prepare() }
    }

    // MARK: Its ways on

    private var entries: [CloudDirectory.Entry] { context.account.cloudDirectory?.entries ?? [] }

    private func signIn() {
        guard free else { return }
        Analytics.shared.onboardingWayChosen(.happyCloud)
        AccountAdding.signIn(context: context, from: self)
    }

    @objc private func directoryChanged(_ notification: Notification) {
        guard let directory = notification.object as? CloudDirectory, directory === context.account.cloudDirectory else { return }
        // The last account signed out: the first screen.
        if directory.entries.isEmpty, navigationController?.topViewController === self {
            return Landing.go(from: self, context: context, lists: Landing.Lists())
        }
        askWhich()
    }

    /// With several accounts, Continue on mobile asks which.
    private func askWhich() {
        secondary.menu = entries.count < 2 ? nil : { [weak self] in
            UIMenu(children: (self?.entries ?? []).map { entry in entry.choice { self?.continueOnMobile(entry) } })
        }
    }

    /// Where it is the root there is no card to sign out on.
    func accountItems() -> [UIMenuElement] {
        guard isSignedIn, navigationController?.viewControllers.first === self else { return [] }
        return entries.map { UIMenu(title: $0.label, options: .displayInline, children: [CloudAccountMenu.removal($0, context: context, from: self)]) }
    }

    /// The setup chat for `chosen`, or the only account; Your servers where
    /// a server has appeared, or the account must sign in again.
    private func continueOnMobile(_ chosen: CloudDirectory.Entry? = nil) {
        guard free, let entry = chosen ?? entries.first else { return }
        Analytics.shared.controlUsed(.installDesktopContinueOnPhone, on: .installDesktop)
        warn(nil)
        continuing = true
        Task {
            defer { continuing = false }
            let lists = await Landing.read(context, within: Landing.spinning)
            guard navigationController?.topViewController === self, presentedViewController == nil else { return }
            if !lists.servers.isSubset(of: known) || entries.first(where: { $0.id == entry.id })?.session == nil {
                Landing.go(from: self, context: context, lists: lists)
            } else if case .success(let home) = lists.answer(entry) {
                CloudScreens.driver(for: context).begin(from: self, entry: entry, home: home, server: nil, lists: lists)
            } else {
                if case .failure(let error) = lists.answer(entry) { warn(Strings.HappyCloud.failure(error)) }
                return
            }
            // It spins until the next screen is in.
            await CloudScreens.gone(self)
        }
    }

    private func startScan() {
        guard free else { return }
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
