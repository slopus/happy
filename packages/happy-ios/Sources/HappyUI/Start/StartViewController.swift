#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// The first screen, shown while the phone has no Happy account and no
/// agent connection; Android's (ui/start). It is also Connect's, from the
/// account menu and Settings (`AccountAdding.connect`), presented with
/// Close at the top left: one screen asks where agents run, however the
/// person arrives. No bar: Grain Gradient fills the window behind the
/// status bar. ? at the top right is Get help, with the logotype, small, on
/// its row. Over Start is a toggle, Happy Cloud or My computer
/// (`ConnectToggle`): it only chooses, changing the slides in the middle
/// to that way's (Happy Cloud's, as desktop's Cloud deck says them, or
/// what running on your computer gives) and Start's words to its next step:
/// Sign in to Happy Cloud opens the sign-in (`CloudScreens.first`), whose
/// welcome no longer repeats the slides; Pair my computer opens Open Happy
/// on your computer and its scanner (`InstallDesktopViewController`), whose
/// ⋯ has the other self-hosted ways in. Where Happy Cloud isn't offered
/// there is no toggle: the computer's slides and Pair my computer. There
/// is no Create account: a computer's code or Happy Cloud makes one.
/// `StartLayout` places it all.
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
        case cloud, computer
    }

    private let context: AppContext
    private let gradient = GrainGradientView(palette: Colors.grain)
    private let scroll = UIScrollView()
    private let logo = UIImageView()
    /// Each way's slides, in one place, the chosen one's showing.
    private let cloudGallery = StartGalleryView(slides: StartGalleryView.cloudSlides, interval: StartGalleryView.cloudInterval)
    private let computerGallery = StartGalleryView(slides: StartGalleryView.computerSlides)
    private let toggle = ConnectToggle(titles: [Strings.Start.toggleCloud, Strings.Start.toggleComputer],
                                       identifiers: ["start-toggle-cloud", "start-toggle-computer"])
    private let start = RoundButton(title: Strings.Start.cloudAction)
    /// ?, Get help: the other ways in are on the next screens.
    private let help = UIButton(type: .system)
    /// Close, where this is Connect's (`onClose`).
    private let close = UIButton(type: .system)
    private(set) var way: Way
    /// Connect's Close: shown at the top left when set.
    var onClose: (() -> Void)? {
        didSet { close.isHidden = onClose == nil }
    }
    private var offersCloud: Bool { HappyCloud.isOffered(in: context.variant) }
    /// The stack whose bar this screen hid. Replaced rather than pushed
    /// over (an account made from a link opened here), it has left the
    /// stack by the time it disappears, with no navigationController to
    /// give the bar back to, and the new home came without it.
    private weak var hidingBar: UINavigationController?
    private var isShowing = false

    init(context: AppContext, way: Way = .cloud) {
        self.context = context
        self.way = HappyCloud.isOffered(in: context.variant) ? way : .computer
        super.init(nibName: nil, bundle: nil)
        followsTextSize()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    private var gallery: StartGalleryView { way == .cloud ? cloudGallery : computerGallery }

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
        logo.contentMode = .scaleAspectFit
        logo.isAccessibilityElement = true
        logo.accessibilityLabel = Strings.Start.logo
        logo.accessibilityTraits = .header
        scroll.addSubview(logo)
        start.accessibilityIdentifier = "start-button"
        start.onTap = { [weak self] in self?.next() }
        cloudGallery.accessibilityIdentifier = "start-cloud-slides"
        computerGallery.accessibilityIdentifier = "start-computer-slides"
        scroll.addSubview(cloudGallery)
        scroll.addSubview(computerGallery)
        toggle.isHidden = !offersCloud
        toggle.onChange = { [weak self] number in self?.choose(Way(rawValue: number) ?? .cloud) }
        scroll.addSubview(toggle)
        scroll.addSubview(start)
        help.setImage(UIImage(systemName: "questionmark.circle", withConfiguration: UIImage.SymbolConfiguration(pointSize: 20, weight: .semibold)), for: .normal)
        help.tintColor = Colors.text
        help.accessibilityLabel = Strings.Onboarding.getHelp
        help.accessibilityIdentifier = "start-help"
        help.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            Alerts.help(on: self)
        }, for: .touchUpInside)
        view.addSubview(help)
        close.setImage(UIImage(systemName: "xmark", withConfiguration: UIImage.SymbolConfiguration(pointSize: 18, weight: .semibold)), for: .normal)
        close.tintColor = Colors.text
        close.accessibilityLabel = Strings.Start.close
        close.accessibilityIdentifier = "start-close"
        close.isHidden = onClose == nil
        close.addAction(UIAction { [weak self] _ in self?.onClose?() }, for: .touchUpInside)
        view.addSubview(close)
        toggle.choose(way.rawValue, animated: false)
        show(way, animated: false)
        updateLogo()
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (self: Self, _) in self.updateLogo() }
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
        isShowing = true
        gallery.isRunning = true
        // Happy Cloud's slides and its sign-in open on the liquid metal cloud.
        if offersCloud { LiquidMetalView.prepare() }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        isShowing = false
        gallery.isRunning = false
        // The screens it opens have their bar, and so does one that
        // takes its place.
        if let stack = hidingBar, stack.topViewController !== self {
            stack.setNavigationBarHidden(false, animated: animated)
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let bounds = view.bounds
        let safeArea = LayoutInsets(view.safeAreaInsets)
        let button = start.layout(width: StartLayout.Metrics.buttonMinWidth).size
        let toggleHeight = offersCloud ? toggle.sizeThatFits(.zero).height : 0
        // Both ways' slides keep the room of the tallest words, so the
        // toggle moves nothing.
        func layout(_ shown: StartGalleryView, _ other: StartGalleryView) -> StartLayout {
            StartLayout(size: bounds.size, safeArea: safeArea, button: button, slides: shown.slides, room: offersCloud ? other.slides : [],
                        dots: shown.dotsSize, toggle: toggleHeight)
        }
        let cloud = layout(cloudGallery, computerGallery)
        let computer = layout(computerGallery, cloudGallery)
        let shown = way == .cloud ? cloud : computer
        scroll.frame = bounds
        scroll.contentSize = CGSize(width: bounds.width, height: view.safeAreaInsets.top + shown.contentHeight + view.safeAreaInsets.bottom)
        logo.frame = shown.logo
        cloudGallery.setLayoutFrame(cloud.gallery)
        cloudGallery.apply(cloud)
        computerGallery.setLayoutFrame(computer.gallery)
        computerGallery.apply(computer)
        toggle.setLayoutFrame(shown.toggle)
        start.frame = shown.button
        help.frame = shown.help
        close.frame = shown.close
    }

    /// The light logotype on the dark gradient, the dark one on the light.
    private func updateLogo() {
        logo.image = UIImage.happy(traitCollection.userInterfaceStyle == .dark ? "logotype-light" : "logotype-dark")
    }

    /// The toggle chose `way`: its slides, from the first, and Start's words.
    private func choose(_ way: Way) {
        guard way != self.way else { return }
        gallery.isRunning = false
        self.way = way
        show(way, animated: true)
        gallery.show(0, animated: false)
        gallery.isRunning = isShowing
    }

    private func show(_ way: Way, animated: Bool) {
        start.title = way == .cloud ? Strings.Start.cloudAction : Strings.Start.computerAction
        let animated = animated && !UIAccessibility.isReduceMotionEnabled
        UIView.animate(withDuration: animated ? StartGalleryView.crossfade : 0) {
            self.cloudGallery.alpha = way == .cloud ? 1 : 0
            self.computerGallery.alpha = way == .computer ? 1 : 0
        }
        for gallery in [cloudGallery, computerGallery] {
            let shown = gallery === self.gallery
            gallery.isUserInteractionEnabled = shown
            gallery.accessibilityElementsHidden = !shown
        }
        view.setNeedsLayout()
        UIAccessibility.post(notification: .layoutChanged, argument: nil)
    }

    /// The chosen way's next step: Happy Cloud's sign-in, or getting Happy
    /// for the computer, then its code.
    private func next() {
        let next: UIViewController = way == .cloud ? CloudScreens.first(context: context) : InstallDesktopViewController(context: context)
        navigationController?.pushViewController(next, animated: true)
    }
}

/// ⋯'s menu on the screen after Start: the self-hosted ways in besides
/// scanning (`AccountAdding`), and help. The first screen has no ⋯.
@MainActor
enum StartMenu {
    static func items(context: AppContext, from controller: UIViewController, busy: Bool, setBusy: @escaping (Bool) -> Void) -> [UIMenuElement] {
        let enabled: UIMenuElement.Attributes = busy ? .disabled : []
        let ways = AccountAdding.otherWays(context: context, from: controller, busy: setBusy).map { way in
            let action = UIAction(title: way.title, image: UIImage(systemName: way.symbol), attributes: enabled) { _ in way.run() }
            if way.symbol == "server.rack" { action.subtitle = context.customServerHost ?? Strings.Onboarding.settingsServerDefault }
            return action
        }
        return [
            UIMenu(options: .displayInline, children: ways),
            UIMenu(options: .displayInline, children: [
                UIAction(title: Strings.Onboarding.getHelp, image: UIImage(systemName: "questionmark.circle")) { [weak controller] _ in
                    guard let controller else { return }
                    Alerts.help(on: controller)
                },
            ]),
        ]
    }
}
#endif
