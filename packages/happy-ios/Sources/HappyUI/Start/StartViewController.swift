#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// The slides, the first screen (`computer-first`; the other is
/// `CloudWelcomeViewController`'s): what Happy is, over
/// Continue, which goes to Connect (`ConnectViewController`). Continue is
/// where Connect's first button is, and the room of its second is kept
/// under it, so nothing jumps between the two.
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

    let context: AppContext
    /// A link opens over it before anybody sees it: that arrival is not one of the experiment's.
    var isUnderLink = false
    private let gradient = GrainGradientView(palette: Colors.grain)
    private let scroll = UIScrollView()
    private let gallery = StartGalleryView(slides: StartGalleryView.startSlides)
    /// Measured and never shown: where every onboarding screen's art, title and buttons are.
    private let reference = Reference()
    let onward = RoundButton(title: Strings.Common.continueAction)
    private lazy var more = StartMenu.button(context: context, from: self, identifier: "intro-more", isBusy: { [weak self] in self?.busy == true }) { [weak self] in self?.busy = $0 }
    private var busy = false {
        didSet {
            onward.isLoading = busy
            more.isEnabled = !busy
        }
    }

    init(context: AppContext) {
        self.context = context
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
        gallery.accessibilityIdentifier = "start-slides"
        scroll.addSubview(gallery)
        onward.accessibilityIdentifier = "intro-continue"
        onward.onTap = { [weak self] in self?.goOn() }
        scroll.addSubview(onward)
        reference.install(in: view)
        let bar = UINavigationBarAppearance()
        bar.configureWithTransparentBackground()
        navigationItem.standardAppearance = bar
        navigationItem.scrollEdgeAppearance = bar
        navigationItem.compactAppearance = bar
        minimalBackButton()
        navigationItem.rightBarButtonItem = more
    }

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .portraitOnPhone }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        turnsUprightOnPhone()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        Analytics.shared.onboardingStepViewed(.welcome, on: self, welcomeVariant: isUnderLink ? nil : context.welcome.kept)
        isUnderLink = false
        stepAppeared()
        gallery.isRunning = true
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
        let layout = reference.layout(in: view, bar: navigationController?.navigationBar)
        onward.setLayoutFrame(layout.button)
        scroll.frame = bounds
        scroll.contentSize = CGSize(width: bounds.width, height: layout.contentHeight + reference.safeArea(in: view, bar: navigationController?.navigationBar).vertical)
        gallery.setLayoutFrame(layout.gallery)
        gallery.apply(layout)
    }

    func goOn() {
        guard !busy else { return }
        Analytics.shared.controlUsed(.continue, on: .welcome)
        navigationController?.pushViewController(ConnectViewController(context: context), animated: true)
    }

    /// The first screens' pieces, measured and never shown, for every
    /// onboarding screen to line up with. Installed hidden, so they
    /// measure at the person's text size.
    @MainActor
    final class Reference {
        private let slides = StartGalleryView.Measure()
        /// Every title the slides', Connect's and Your servers' buttons take: as wide
        /// as the widest, the buttons are one size on all of them.
        private let buttons = [Strings.Common.continueAction, Strings.Onboarding.scanButton, Strings.CloudConnect.signInTitle, Strings.CloudConnect.continueOnMobile,
                               Strings.CloudConnect.createOnDesktop, ServersViewController.createHere]
            .map { RoundButton(title: $0) }
        /// The ways to sign in, Apple's, Google's, GitHub's and email's.
        private let providers = [CloudProviderButton(.apple, title: Strings.CloudConnect.apple, identifier: ""),
                                 CloudProviderButton(.google, title: Strings.CloudConnect.google, identifier: ""),
                                 CloudProviderButton(.github, title: Strings.CloudConnect.github, identifier: ""),
                                 CloudProviderButton(.email, title: Strings.CloudEmail.action, identifier: "")]

        func install(in view: UIView) {
            for piece in slides.labels.flatMap({ [$0.title, $0.body] }) + buttons + providers as [UIView] {
                piece.isHidden = true
                piece.isAccessibilityElement = false
                piece.accessibilityElementsHidden = true
                view.addSubview(piece)
            }
        }

        /// `view`'s safe area without its bar, which sits over the slides' top row.
        func safeArea(in view: UIView, bar: UINavigationBar?) -> LayoutInsets {
            var insets = view.safeAreaInsets
            if let bar, !bar.isHidden { insets.top = max(0, insets.top - bar.frame.height) }
            return LayoutInsets(insets)
        }

        /// The slides' layout in `view`: their art where it is centred over
        /// the two buttons, or as near as the sign-in has room for, whose
        /// buttons are the tallest. One place for all, so nothing jumps
        /// from one screen to the next.
        func layout(in view: UIView, bar: UINavigationBar?) -> StartLayout {
            layout(size: view.bounds.size, safeArea: safeArea(in: view, bar: bar))
        }

        func layout(size: CGSize, safeArea: LayoutInsets) -> StartLayout {
            let button = CGSize(width: buttons.map(\.pillWidth).max() ?? 0,
                                height: buttons.map { $0.layout(width: StartLayout.Metrics.buttonMinWidth).size.height }.max() ?? 0)
            func slides(_ top: CGFloat?) -> StartLayout {
                StartLayout(size: size, safeArea: safeArea, button: button, cloud: button, slides: self.slides.slides, dots: self.slides.dotsSize, galleryTop: top)
            }
            let signIn = CloudWelcomeViewController.layout(size: size, safeArea: safeArea, buttons: providers, slides: self.slides.slides,
                                                           dots: self.slides.dotsSize, galleryTop: slides(nil).gallery.minY)
            return slides(signIn.start.gallery.minY)
        }

        /// The slides' art square and title top in `view`, under the same
        /// bar: where every step after them puts its own, so the mark never
        /// moves through onboarding.
        func hero(in view: UIView, bar: UINavigationBar?) -> (art: CGRect, title: CGFloat) { layout(in: view, bar: bar).hero }
    }
}

/// The slides' and Connect's ⋯: the ways in besides scanning
/// (`AccountAdding.otherWays`) and help. Your servers' is one too, with its accounts.
@MainActor
enum StartMenu {
    /// `accounts`: what the screen adds between the ways in and Get help.
    static func button(context: AppContext, from controller: UIViewController, identifier: String, isBusy: @escaping () -> Bool,
                       accounts: @escaping () -> [UIMenuElement] = { [] }, setBusy: @escaping (Bool) -> Void) -> UIBarButtonItem {
        let more = UIBarButtonItem(image: UIImage(systemName: "ellipsis"), menu: UIMenu(children: [
            UIDeferredMenuElement.uncached { [weak controller] done in
                MainActor.assumeIsolated {
                    guard let controller else { return done([]) }
                    done(items(context: context, from: controller, busy: isBusy(), accounts: accounts(), setBusy: setBusy))
                }
            },
        ]))
        more.accessibilityLabel = Strings.Start.more
        more.accessibilityIdentifier = identifier
        return more
    }

    static func items(context: AppContext, from controller: UIViewController, busy: Bool, accounts: [UIMenuElement] = [],
                      setBusy: @escaping (Bool) -> Void) -> [UIMenuElement] {
        let step = step(controller)
        if let step { Analytics.shared.controlUsed(.more, on: step) }
        // The first screen, either one, has no Scan button of its own.
        let isFirst = controller is StartViewController || (controller as? CloudWelcomeViewController)?.isFirst == true
        let scan = !isFirst ? [] : [
            UIAction(title: Strings.Onboarding.scanButton, image: UIImage(systemName: "qrcode.viewfinder"), attributes: busy ? .disabled : []) { [weak controller] _ in
                guard let controller else { return }
                Analytics.shared.controlUsed(.welcomeScanCode, on: .welcome)
                Analytics.shared.onboardingWayChosen(.scanCode)
                AccountAdding.begin(context: context, from: controller, busy: setBusy)
            },
        ]
        let ways = scan + AccountAdding.otherWays(context: context, from: controller, busy: setBusy).map { way in
            UIAction(title: way.title, image: UIImage(systemName: way.symbol), attributes: busy ? .disabled : []) { _ in
                if let step, let control = control(way, on: step) { Analytics.shared.controlUsed(control, on: step) }
                // Enter link is Scan QR code's other half. Restore is
                // neither a team server nor self-hosted, so it chooses no way.
                if way.symbol == "link" { Analytics.shared.onboardingWayChosen(.scanCode) }
                way.run()
            }
        }
        return [UIMenu(options: .displayInline, children: ways)]
            + (accounts.isEmpty ? [] : [UIMenu(options: .displayInline, children: accounts)])
            + [help(from: controller)]
            + (context.variant == .production ? [] : [UIMenu(options: .displayInline, children: [welcomes(context: context, from: controller)])])
    }

    /// Development and preview builds only: either of the experiment's
    /// first screens, from any onboarding screen, kept as this phone's.
    static func welcomes(context: AppContext, from controller: UIViewController) -> UIMenu {
        let titles: [(WelcomeVariant, String)] = [(.computerFirst, "A: computer first"), (.loginFirst, "B: login first")]  // localization: ignore (developer-only)
        return UIMenu(title: "First screen (test)", image: UIImage(systemName: "ladybug"), children: titles.map { variant, title in  // localization: ignore (developer-only)
            UIAction(title: title, state: context.welcome.kept == variant ? .on : .off) { [weak controller] _ in
                guard let controller, let navigation = controller.navigationController else { return }
                context.welcome.choose(variant)
                CloudScreens.whenStill(navigation) {
                    CloudScreens.driver(for: context).offScreen()
                    CloudScreens.put([Landing.screen(.first, context: context)], on: navigation, animated: false)
                }
            }
        })
    }

    /// The getting-in step `controller` is, for its menu's controls.
    private static func step(_ controller: UIViewController) -> AnalyticsEvent.OnboardingStep? {
        controller is StartViewController ? .welcome : (controller as? CloudFullscreenViewController)?.onboardingStep
    }

    /// The ⋯ way's control on `step`: Enter link, or Restore Happy CLI
    /// account, which only the slides name.
    private static func control(_ way: ScannerWay, on step: AnalyticsEvent.OnboardingStep) -> AnalyticsEvent.Control? {
        switch (way.symbol, step) {
        case ("link", .welcome): .welcomeEnterLink
        case ("link", .installDesktop): .installDesktopEnterLink
        case ("link", .servers): .serversPasteLink
        case ("key", .welcome): .welcomeRestoreAccount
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
            FeedbackScreens.menuAction(from: controller),
        ])
    }

    /// A bar's ⋯ with Get help and feedback after any actions specific to this screen.
    static func helpButton(from controller: UIViewController, identifier: String, actions: [UIMenuElement] = []) -> UIBarButtonItem {
        let more = UIBarButtonItem(image: UIImage(systemName: "ellipsis"), menu: UIMenu(children: actions + [help(from: controller)]))
        more.accessibilityLabel = Strings.Start.more
        more.accessibilityIdentifier = identifier
        return more
    }
}
#endif
