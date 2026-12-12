#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// The first screen, shown while the phone has no Happy account and no
/// agent connection; Android's (ui/start). It is also Connect's, from the
/// account menu and Settings (`AccountAdding.connect`), presented with
/// Close at the top left: one screen asks where agents run, however the
/// person arrives. No bar: Grain Gradient fills the window behind the
/// status bar. ⋯ at the top right is the screen after Start's menu
/// (`StartMenu`: the other self-hosted ways in, then Get help); the
/// slides' first art is the Happy mark, so no logotype. Desktop's welcome slides
/// (`StartGalleryView.startSlides`), what Happy is, are in the middle
/// whichever way is chosen. Over Start is a toggle, Self Hosted (chosen
/// first) or Happy Cloud with its Beta tag (`ConnectToggle`): it only
/// chooses Start's words and next step. Pair my computer opens Open Happy
/// on your computer and its scanner (`InstallDesktopViewController`), with
/// the same ⋯; Sign in to Happy Cloud opens the sign-in
/// (`CloudScreens.first`), with Happy Cloud's own slides. Under Start, after a faint "or" 12 from each, Scan QR code (Start's size, in regular glass) opens the scanner
/// straight away on either side (`AccountAdding.begin`): `HappyScan` routes
/// whatever it reads, a computer's code, a team server's or a Happy Cloud
/// invite, so the choice above it never has to be right. There is no Create
/// account: a computer's code or Happy Cloud makes one. `StartLayout`
/// places it all.
///
/// The palette is Android's: deep blue and violet over near-black in dark
/// mode, their pale tints over lavender white in light; every colour behind
/// the text keeps it at WCAG AA or better.
final class StartViewController: UIViewController {
    enum Colors {
        static let grain = GrainPalette(
            back: dynamic(0x06050F, 0xF4F2FF),
            colors: [dynamic(0x4338CA, 0x818CF8), dynamic(0x7C3AED, 0xC4B5FD), dynamic(0x1D4ED8, 0x93C5FD), dynamic(0x2A00FF, 0xA78BFA)]
        )
        static let text = UIColor(Palette.startText)

        private static func dynamic(_ dark: UInt32, _ light: UInt32) -> UIColor {
            UIColor { $0.userInterfaceStyle == .dark ? rgb(dark) : rgb(light) }
        }

        private static func rgb(_ value: UInt32) -> UIColor {
            UIColor(red: CGFloat((value >> 16) & 0xFF) / 255, green: CGFloat((value >> 8) & 0xFF) / 255, blue: CGFloat(value & 0xFF) / 255, alpha: 1)
        }
    }

    /// Where the agents run: the toggle's two halves, in its order.
    enum Way: Int {
        case computer, cloud
    }

    private let context: AppContext
    private let gradient = GrainGradientView(palette: Colors.grain)
    private let scroll = UIScrollView()
    private let gallery = StartGalleryView(slides: StartGalleryView.startSlides)
    /// Happy Cloud's half tagged Beta, or Beta · Waitlist while a server
    /// of this phone's is on the waitlist (`waitlisted`).
    private let toggle: ConnectToggle
    private let start = RoundButton(title: Strings.Start.computerAction)
    /// Between Start and Scan QR code, faint.
    private let or = StyledLabel(style: TextStyles.startSeparator, color: Palette.startTextFaint, lines: 1, alignment: .center)
    /// Scan QR code: Start's size in regular glass, the secondary action
    /// beside the filled one.
    private let scan = RoundButton(title: Strings.Onboarding.scanButton)
    /// ⋯: the other ways in and Get help (`StartMenu`).
    private let more = UIButton(type: .system)
    /// Close, where this is Connect's (`onClose`).
    private let close = UIButton(type: .system)
    private(set) var way: Way
    /// Connect's Close: shown at the top left when set.
    var onClose: (() -> Void)? {
        didSet { close.isHidden = onClose == nil }
    }
    /// The stack whose bar this screen hid. Replaced rather than pushed
    /// over (an account made from a link opened here), it has left the
    /// stack by the time it disappears, with no navigationController to
    /// give the bar back to, and the new home came without it.
    private weak var hidingBar: UINavigationController?
    /// A scanned code's network work: Scan QR code spins meanwhile.
    private var busy = false {
        didSet { scan.isLoading = busy; more.isEnabled = !busy }
    }

    init(context: AppContext, way: Way = .computer) {
        self.context = context
        self.way = way
        toggle = ConnectToggle(titles: [Strings.Start.toggleSelfHosted, Strings.Start.toggleCloud],
                               identifiers: ["start-toggle-self-hosted", "start-toggle-cloud"],
                               tags: [nil, context.account.agentConnections.waitlisted.isEmpty ? Strings.Start.cloudTag : Strings.Start.cloudTagWaitlist])
        super.init(nibName: nil, bundle: nil)
        followsTextSize()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "start"
        gradient.frame = view.bounds
        gradient.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(gradient)
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.showsVerticalScrollIndicator = false
        scroll.alwaysBounceVertical = false
        view.addSubview(scroll)
        start.accessibilityIdentifier = "start-button"
        start.onTap = { [weak self] in self?.next() }
        gallery.accessibilityIdentifier = "start-slides"
        scroll.addSubview(gallery)
        toggle.onChange = { [weak self] number in self?.choose(Way(rawValue: number) ?? .computer) }
        scroll.addSubview(toggle)
        scroll.addSubview(start)
        or.string = Strings.Start.or
        or.accessibilityIdentifier = "start-or"
        scroll.addSubview(or)
        scan.glass = .regular
        scan.label.color = Palette.startText
        scan.spinner.color = Colors.text
        scan.accessibilityIdentifier = "start-scan"
        scan.onTap = { [weak self] in self?.startScan() }
        scroll.addSubview(scan)
        more.setImage(UIImage(systemName: "ellipsis", withConfiguration: UIImage.SymbolConfiguration(pointSize: 20, weight: .semibold)), for: .normal)
        more.tintColor = Colors.text
        more.accessibilityLabel = Strings.Start.more
        more.accessibilityIdentifier = "start-more"
        more.showsMenuAsPrimaryAction = true
        more.menu = UIMenu(children: [UIDeferredMenuElement.uncached { [weak self] done in
            guard let self else { return done([]) }
            done(StartMenu.items(context: context, from: self, busy: busy) { [weak self] in self?.busy = $0 })
        }])
        view.addSubview(more)
        close.setImage(UIImage(systemName: "xmark", withConfiguration: UIImage.SymbolConfiguration(pointSize: 18, weight: .semibold)), for: .normal)
        close.tintColor = Colors.text
        close.accessibilityLabel = Strings.Start.close
        close.accessibilityIdentifier = "start-close"
        close.isHidden = onClose == nil
        close.addAction(UIAction { [weak self] _ in self?.onClose?() }, for: .touchUpInside)
        view.addSubview(close)
        toggle.choose(way.rawValue, animated: false)
        start.title = title(for: way)
    }

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .portraitOnPhone }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        turnsUprightOnPhone()
        hidingBar = navigationController
        hidingBar?.setNavigationBarHidden(true, animated: animated)
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if onClose != nil { Analytics.shared.screenViewed(.accountAdd) }
        Analytics.shared.onboardingStepViewed(.welcome, on: self)
        gallery.isRunning = true
        // Happy Cloud's sign-in opens on the liquid metal cloud.
        LiquidMetalView.prepare()
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        gallery.isRunning = false
        // The screens it opens have their bar, and so does one that
        // takes its place.
        if let stack = hidingBar, stack.topViewController !== self {
            stack.setNavigationBarHidden(false, animated: animated)
        }
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        Analytics.shared.onboardingStepLeft(self)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let bounds = view.bounds
        let safeArea = LayoutInsets(view.safeAreaInsets)
        let layout = Self.layout(size: bounds.size, safeArea: safeArea, start: start, scan: scan, or: or, toggle: toggle,
                                 slides: gallery.slides, dots: gallery.dotsSize)
        scroll.frame = bounds
        scroll.contentSize = CGSize(width: bounds.width, height: view.safeAreaInsets.top + layout.contentHeight + view.safeAreaInsets.bottom)
        gallery.setLayoutFrame(layout.gallery)
        gallery.apply(layout)
        toggle.setLayoutFrame(layout.toggle)
        start.frame = layout.button
        or.setLayoutFrame(layout.separator)
        scan.setLayoutFrame(layout.cloud)
        more.frame = layout.more
        close.frame = layout.close
    }

    private static func layout(size: CGSize, safeArea: LayoutInsets, start: RoundButton, scan: RoundButton, or: StyledLabel, toggle: ConnectToggle,
                               slides: [StartLayout.Slide], dots: CGSize) -> StartLayout {
        StartLayout(size: size, safeArea: safeArea, button: start.layout(width: StartLayout.Metrics.buttonMinWidth).size,
                    cloud: scan.layout(width: StartLayout.Metrics.buttonMinWidth).size,
                    separator: or.measurable.size(fitting: .greatestFiniteMagnitude),
                    slides: slides, dots: dots, toggle: toggle.sizeThatFits(.zero).height)
    }

    /// The first screen's pieces, measured and never shown, for the next
    /// screen to line up with it (Happy Cloud's welcome). Installed hidden,
    /// so they measure at the person's text size.
    @MainActor
    final class Reference {
        private let slides = StartGalleryView.Measure()
        private let toggle = ConnectToggle(titles: [Strings.Start.toggleSelfHosted, Strings.Start.toggleCloud], identifiers: ["", ""],
                                           tags: [nil, Strings.Start.cloudTag])
        private let start = RoundButton(title: Strings.Start.cloudAction)
        private let scan = RoundButton(title: Strings.Onboarding.scanButton)
        private let or = StyledLabel(style: TextStyles.startSeparator, color: Palette.startTextFaint, lines: 1, alignment: .center)

        init() { or.string = Strings.Start.or }

        func install(in view: UIView) {
            for piece in slides.labels.flatMap({ [$0.title, $0.body] }) + [toggle, start, scan, or] as [UIView] {
                piece.isHidden = true
                piece.isAccessibilityElement = false
                piece.accessibilityElementsHidden = true
                view.addSubview(piece)
            }
        }

        /// The first screen's layout in a window this big.
        func layout(size: CGSize, safeArea: LayoutInsets) -> StartLayout {
            StartViewController.layout(size: size, safeArea: safeArea, start: start, scan: scan, or: or, toggle: toggle,
                                       slides: slides.slides, dots: slides.dotsSize)
        }
    }

    private func title(for way: Way) -> String {
        way == .cloud ? Strings.Start.cloudAction : Strings.Start.computerAction
    }

    /// The toggle chose `way`: Start's words, and the next step it opens.
    private func choose(_ way: Way) {
        guard way != self.way else { return }
        self.way = way
        start.title = title(for: way)
        view.setNeedsLayout()
    }

    /// The chosen way's next step: Happy Cloud's sign-in, or getting Happy
    /// for the computer, then its code. Never a waitlisted server's page,
    /// even with one on this phone: the sign-in leads to every server the
    /// account may join, and the waitlist opens only from its own server.
    /// In the mobile-cloud-desktop-first experiment's test variant, Happy
    /// Cloud opens how to start it on a computer first
    /// (`CloudDesktopFirstViewController`); its answer, acted on here, is
    /// the exposure PostHog counts. Harnesses tap Start through this.
    func next() {
        Analytics.shared.onboardingWayChosen(way == .cloud ? .happyCloud : .myComputer)
        let next: UIViewController
        switch way {
        case .computer:
            next = InstallDesktopViewController(context: context)
        case .cloud:
            let flag = FeatureFlag.cloudDesktopFirst
            Analytics.shared.featureFlagCalled(flag)
            next = flag.variant(optedOut: false) == "test" ? CloudDesktopFirstViewController(context: context) : CloudScreens.first(context: context)
        }
        navigationController?.pushViewController(next, animated: true)
    }

    /// The scanner, on either side of the toggle; whatever it reads,
    /// `HappyScan` routes.
    private func startScan() {
        guard !busy else { return }
        Analytics.shared.onboardingWayChosen(.scanCode)
        AccountAdding.begin(context: context, from: self) { [weak self] in self?.busy = $0 }
    }
}

/// ⋯'s menu on the first screen and the screen after Start: the
/// self-hosted ways in besides scanning (`AccountAdding`), and help.
@MainActor
enum StartMenu {
    static func items(context: AppContext, from controller: UIViewController, busy: Bool, setBusy: @escaping (Bool) -> Void) -> [UIMenuElement] {
        let enabled: UIMenuElement.Attributes = busy ? .disabled : []
        let ways = AccountAdding.otherWays(context: context, from: controller, busy: setBusy).map { way in
            let action = UIAction(title: way.title, image: UIImage(systemName: way.symbol), attributes: enabled) { [weak controller] _ in
                // Enter link is Scan QR code's other half, a way chosen on
                // Start. Restore and the relay server are neither clearly
                // a team server nor self-hosted, so they choose no way.
                if way.symbol == "link", controller is StartViewController { Analytics.shared.onboardingWayChosen(.scanCode) }
                way.run()
            }
            if way.symbol == "server.rack" { action.subtitle = context.customServerHost ?? Strings.Onboarding.settingsServerDefault }
            return action
        }
        return [UIMenu(options: .displayInline, children: ways), help(from: controller)]
    }

    /// Get help, on its own: the menu's last part, and all of Happy Cloud's
    /// sign-in's ⋯ (`helpButton`).
    static func help(from controller: UIViewController) -> UIMenu {
        UIMenu(options: .displayInline, children: [
            UIAction(title: Strings.Onboarding.getHelp, image: UIImage(systemName: "questionmark.circle")) { [weak controller] _ in
                guard let controller else { return }
                Alerts.help(on: controller)
            },
        ])
    }

    /// A bar's ⋯ with Get help alone, for a screen with no other ways in.
    static func helpButton(from controller: UIViewController, identifier: String) -> UIBarButtonItem {
        let more = UIBarButtonItem(image: UIImage(systemName: "ellipsis"), menu: UIMenu(children: [help(from: controller)]))
        more.accessibilityLabel = Strings.Start.more
        more.accessibilityIdentifier = identifier
        return more
    }
}
#endif
