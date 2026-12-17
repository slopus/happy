#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// The first screen, shown while the phone has no Happy account and no
/// agent connection; Android's (ui/start). It is also Connect's, from the
/// account menu and Settings (`AccountAdding.connect`), with Close at the
/// top left. The standard bar, clear over Grain Gradient, has ⋯ at the
/// right (`StartMenu`: the other self-hosted ways in, then Get help).
/// Desktop's welcome slides (`StartGalleryView.startSlides`), what Happy
/// is, are in the middle whichever way is chosen. Over Start is a toggle,
/// Self Hosted (chosen first) or Happy Cloud with its Beta tag
/// (`ConnectToggle`; Steve, 2026-12-14): it only chooses Start's words and
/// next step. Pair my computer opens Open Happy on your computer
/// (`InstallDesktopViewController`), whose Continue on this phone is Happy
/// Cloud's sign-in too; Sign up opens the sign-in (`CloudScreens.first`).
/// Under Start, after a faint "or", Scan QR code opens the scanner straight
/// away on either side (`AccountAdding.begin`): `HappyScan` routes whatever
/// it reads, a computer's code, a team server's or a Happy Cloud invite, so
/// the choice above it never has to be right. `StartLayout` places it all.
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
    /// of this phone's is on the waitlist.
    private let toggle: ConnectToggle
    private static func primary() -> RoundButton {
        RoundButton(wrappingTitle: Strings.Start.computerAction, reserving: [Strings.Start.computerAction, Strings.Start.cloudAction])
    }

    private let start = StartViewController.primary()
    /// Between Start and Scan QR code, faint.
    private let or = StyledLabel(style: TextStyles.startSeparator, color: Palette.startTextFaint, lines: 1, alignment: .center)
    /// Scan QR code: Start's size in regular glass, the secondary action
    /// beside the filled one.
    private let scan = RoundButton(wrappingTitle: Strings.Onboarding.scanButton)
    private(set) var way: Way
    private lazy var more = UIBarButtonItem(image: UIImage(systemName: "ellipsis"), menu: UIMenu(children: [
        UIDeferredMenuElement.uncached { [weak self] done in
            guard let self else { return done([]) }
            done(StartMenu.items(context: context, from: self, busy: busy) { [weak self] in self?.busy = $0 })
        }
    ]))
    /// Connect's Close: shown at the top left when set.
    var onClose: (() -> Void)? {
        didSet { if isViewLoaded { updateClose() } }
    }
    private var busy = false {
        didSet { scan.isLoading = busy; start.isEnabled = !busy; more.isEnabled = !busy }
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
        toggle.choose(way.rawValue, animated: false)
        start.title = title(for: way)
        let bar = UINavigationBarAppearance()
        bar.configureWithTransparentBackground()
        navigationItem.standardAppearance = bar
        navigationItem.scrollEdgeAppearance = bar
        navigationItem.compactAppearance = bar
        minimalBackButton()
        more.accessibilityLabel = Strings.Start.more
        more.accessibilityIdentifier = "start-more"
        navigationItem.rightBarButtonItem = more
        updateClose()
    }

    private func updateClose() {
        navigationItem.leftBarButtonItem = onClose.map { close in
            let item = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { _ in
                Analytics.shared.controlUsed(.close, on: .welcome)
                Analytics.shared.onboardingLeft(.welcome, how: .close)
                close()
            })
            item.accessibilityIdentifier = "start-close"
            return item
        }
    }

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .portraitOnPhone }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        turnsUprightOnPhone()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if onClose != nil { Analytics.shared.screenViewed(.accountAdd) }
        Analytics.shared.onboardingStepViewed(.welcome, on: self)
        stepAppeared()
        gallery.isRunning = true
        // Happy Cloud's sign-in opens on the liquid metal cloud.
        LiquidMetalView.prepare()
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        placeWillDisappear()
        gallery.isRunning = false
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        stepDisappeared(.welcome)
        Analytics.shared.onboardingStepLeft(self)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let bounds = view.bounds
        var insets = view.safeAreaInsets
        if let bar = navigationController?.navigationBar, !bar.isHidden { insets.top = max(0, insets.top - bar.frame.height) }
        let layout = Self.layout(size: bounds.size, safeArea: LayoutInsets(insets), start: start, scan: scan, or: or, toggle: toggle,
                                 slides: gallery.slides, dots: gallery.dotsSize)
        scroll.frame = bounds
        scroll.contentSize = CGSize(width: bounds.width, height: insets.top + layout.contentHeight + insets.bottom)
        gallery.setLayoutFrame(layout.gallery)
        gallery.apply(layout)
        toggle.setLayoutFrame(layout.toggle)
        start.frame = layout.button
        or.setLayoutFrame(layout.separator)
        scan.setLayoutFrame(layout.cloud)
    }

    private static func layout(size: CGSize, safeArea: LayoutInsets, start: RoundButton, scan: RoundButton, or: StyledLabel, toggle: ConnectToggle,
                               slides: [StartLayout.Slide], dots: CGSize) -> StartLayout {
        let width = StartLayout.actionWidth(size: size, safeArea: safeArea, titles: [start.titleMeasure, scan.titleMeasure], matching: toggle.preferredWidth)
        return StartLayout(size: size, safeArea: safeArea, button: start.layout(width: width).size, cloud: scan.layout(width: width).size,
                           separator: or.measurable.size(fitting: width), slides: slides, dots: dots, toggle: toggle.measurable.height(fitting: width))
    }

    /// The first screen's pieces, measured and never shown, for the next
    /// screen to line up with it (Happy Cloud's welcome). Installed hidden,
    /// so they measure at the person's text size.
    @MainActor
    final class Reference {
        private let slides = StartGalleryView.Measure()
        private let toggle = ConnectToggle(titles: [Strings.Start.toggleSelfHosted, Strings.Start.toggleCloud], identifiers: ["", ""],
                                           tags: [nil, Strings.Start.cloudTag])
        private let start = StartViewController.primary()
        private let scan = RoundButton(wrappingTitle: Strings.Onboarding.scanButton)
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

        /// The first screen's art square and title top in `view`, under
        /// the same bar: where every step after it puts its own, so the
        /// mark never moves through onboarding.
        func hero(in view: UIView, bar: UINavigationBar?) -> (art: CGRect, title: CGFloat) {
            var insets = view.safeAreaInsets
            if let bar, !bar.isHidden { insets.top = max(0, insets.top - bar.frame.height) }
            return InstallDesktopLayout.hero(layout(size: view.bounds.size, safeArea: LayoutInsets(insets)))
        }
    }

    private func title(for way: Way) -> String {
        way == .cloud ? Strings.Start.cloudAction : Strings.Start.computerAction
    }

    /// The toggle chose `way`: Start's words, and the next step it opens.
    private func choose(_ way: Way) {
        guard way != self.way else { return }
        Analytics.shared.controlUsed(.welcomeToggle, on: .welcome)
        self.way = way
        start.title = title(for: way)
        view.setNeedsLayout()
    }

    /// The chosen way's next step: Happy Cloud's sign-in, or Open Happy on
    /// your computer (its code, or Continue on this phone). Never a
    /// waitlisted server's page, even with one on this phone: the sign-in
    /// leads to every server the account may join, and the waitlist opens
    /// only from its own server.
    private func next() {
        Analytics.shared.controlUsed(way == .cloud ? .welcomeHappyCloud : .welcomeMyComputer, on: .welcome)
        Analytics.shared.onboardingWayChosen(way == .cloud ? .happyCloud : .myComputer)
        let next: UIViewController = way == .cloud ? CloudScreens.first(context: context) : InstallDesktopViewController(context: context)
        navigationController?.pushViewController(next, animated: true)
    }

    /// The scanner, on either side of the toggle; whatever it reads,
    /// `HappyScan` routes.
    private func startScan() {
        guard !busy else { return }
        Analytics.shared.controlUsed(.welcomeScanCode, on: .welcome)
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
        let step = step(controller)
        if let step { Analytics.shared.controlUsed(.more, on: step) }
        let ways = AccountAdding.otherWays(context: context, from: controller, busy: setBusy).map { way in
            let action = UIAction(title: way.title, image: UIImage(systemName: way.symbol), attributes: enabled) { [weak controller] _ in
                if let step, let control = control(way, on: step) { Analytics.shared.controlUsed(control, on: step) }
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

    /// The getting-in step `controller` is, for its menu's controls.
    private static func step(_ controller: UIViewController) -> AnalyticsEvent.OnboardingStep? {
        switch controller {
        case is StartViewController: .welcome
        case is InstallDesktopViewController: .installDesktop
        case let screen as CloudFullscreenViewController: screen.onboardingStep
        default: nil
        }
    }

    /// The ⋯ way's control on `step`: Enter link, Restore Happy CLI
    /// account or Happy CLI server. Only Start names the last two.
    private static func control(_ way: ScannerWay, on step: AnalyticsEvent.OnboardingStep) -> AnalyticsEvent.Control? {
        switch (way.symbol, step) {
        case ("link", .welcome): .welcomeEnterLink
        case ("link", .installDesktop): .installDesktopEnterLink
        case ("key", .welcome): .welcomeRestoreAccount
        case ("server.rack", .welcome): .welcomeCustomServer
        default: nil
        }
    }

    /// Get help, on its own: the menu's last part, and all of Happy Cloud's
    /// sign-in's ⋯ (`helpButton`).
    static func help(from controller: UIViewController) -> UIMenu {
        UIMenu(options: .displayInline, children: [
            UIAction(title: Strings.Onboarding.getHelp, image: UIImage(systemName: "questionmark.circle")) { [weak controller] _ in
                guard let controller else { return }
                if let place = step(controller).map({ .step($0) }) ?? (controller as? CloudFullscreenViewController)?.analyticsPlace {
                    Analytics.shared.controlUsed(.help, on: place)
                }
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
