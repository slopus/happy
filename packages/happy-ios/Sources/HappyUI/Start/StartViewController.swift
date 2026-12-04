#if canImport(UIKit)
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
/// first) or Happy Cloud with its Waitlist tag (`ConnectToggle`): it only
/// chooses Start's words, the quiet lines under it and the next step. Pair
/// my computer opens Open Happy on your computer and its scanner
/// (`InstallDesktopViewController`), with the same ⋯; Join the Happy Cloud
/// waitlist opens Happy Cloud's welcome with the waitlist already chosen,
/// its sign-in showing (`CloudScreens.first`), with Happy Cloud's own
/// slides; Back comes back here. While the words are compared
/// (`StartVariant`), Happy Cloud's half may instead say only "Tell me more"
/// or "Explore Happy Cloud", without the paragraph or its room, and open
/// the welcome on Join waitlist, which then does the selling. Happy Cloud's quiet paragraph over the
/// toggle keeps its room on Self Hosted too, so the toggle moves nothing,
/// and takes it from over the toggle, so Start stays where it was; the
/// slides sit no lower than the welcome's can (`StartLayout.galleryAtMost`),
/// so the art stays put from one screen to the next. Under Start, after a faint "or" 12 from each, Scan QR code (Start's size, in regular glass) opens the scanner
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
    private let toggle = ConnectToggle(titles: [Strings.Start.toggleSelfHosted, Strings.Start.toggleCloud],
                                       identifiers: ["start-toggle-self-hosted", "start-toggle-cloud"],
                                       tags: [nil, StartVariant.current.cloudTag])
    private let start = RoundButton(title: Strings.Start.computerAction)
    /// Start with each half's words, measured and never shown: Start is as
    /// wide as the wider, whichever is chosen, so the toggle moves nothing.
    private let starts = StartViewController.startMeasures()
    /// Over the toggle, quiet: what Happy Cloud gives, shown while it is chosen.
    private let note = StartViewController.noteLabel()
    /// Happy Cloud's welcome, measured and never shown: the slides sit no
    /// lower than its can.
    private let welcome = CloudWelcomeViewController.Measure()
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
        note.accessibilityIdentifier = "start-note"
        scroll.addSubview(note)
        Self.installHidden(starts, in: view)
        welcome.install(in: view)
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
        note.isHidden = way != .cloud || !StartVariant.current.hasNote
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

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let bounds = view.bounds
        let safeArea = LayoutInsets(view.safeAreaInsets)
        let layout = Self.layout(size: bounds.size, safeArea: safeArea, starts: starts, scan: scan, or: or, note: note, toggle: toggle,
                                 slides: gallery.slides, dots: gallery.dotsSize, welcome: welcome)
        scroll.frame = bounds
        scroll.contentSize = CGSize(width: bounds.width, height: view.safeAreaInsets.top + layout.contentHeight + view.safeAreaInsets.bottom)
        gallery.setLayoutFrame(layout.gallery)
        gallery.apply(layout)
        toggle.setLayoutFrame(layout.toggle)
        start.frame = layout.button
        note.setLayoutFrame(layout.note)
        or.setLayoutFrame(layout.separator)
        scan.setLayoutFrame(layout.cloud)
        more.frame = layout.more
        close.frame = layout.close
    }

    private static func layout(size: CGSize, safeArea: LayoutInsets, starts: [RoundButton], scan: RoundButton, or: StyledLabel, note: StyledLabel,
                               toggle: ConnectToggle, slides: [StartLayout.Slide], dots: CGSize, welcome: CloudWelcomeViewController.Measure) -> StartLayout {
        let sizes = starts.map { $0.layout(width: StartLayout.Metrics.buttonMinWidth).size }
        return StartLayout(size: size, safeArea: safeArea,
                    button: CGSize(width: sizes.map(\.width).max() ?? 0, height: sizes.map(\.height).max() ?? 0),
                    cloud: scan.layout(width: StartLayout.Metrics.buttonMinWidth).size,
                    separator: or.measurable.size(fitting: .greatestFiniteMagnitude),
                    note: StartVariant.current.hasNote ? note.measurable.size(fitting: StartLayout.column(width: size.width - safeArea.horizontal)) : .zero,
                    slides: slides, dots: dots, toggle: toggle.sizeThatFits(.zero).height,
                    galleryAtMost: welcome.lowestGallery(size: size, safeArea: safeArea))
    }

    /// Start with each half's words, for measuring.
    static func startMeasures() -> [RoundButton] {
        [RoundButton(title: Strings.Start.computerAction), RoundButton(title: StartVariant.current.cloudAction)]
    }

    /// Pieces measured and never shown: in the view, so they measure at the
    /// person's text size.
    static func installHidden(_ pieces: [UIView], in view: UIView) {
        for piece in pieces {
            piece.isHidden = true
            piece.isAccessibilityElement = false
            piece.accessibilityElementsHidden = true
            view.addSubview(piece)
        }
    }

    /// Happy Cloud's quiet paragraph over the toggle, wrapping to the column.
    static func noteLabel() -> StyledLabel {
        let label = StyledLabel(style: TextStyles.startNote, color: Palette.startTextQuiet, alignment: .center)
        label.string = Strings.Start.cloudNote
        label.decoration = StartGalleryView.noOrphan
        return label
    }

    /// The first screen's pieces, measured and never shown, for the next
    /// screen to line up with it (Happy Cloud's welcome). Installed hidden,
    /// so they measure at the person's text size.
    @MainActor
    final class Reference {
        private let slides = StartGalleryView.Measure()
        private let toggle = ConnectToggle(titles: [Strings.Start.toggleSelfHosted, Strings.Start.toggleCloud], identifiers: ["", ""],
                                           tags: [nil, StartVariant.current.cloudTag])
        private let starts = StartViewController.startMeasures()
        private let scan = RoundButton(title: Strings.Onboarding.scanButton)
        private let or = StyledLabel(style: TextStyles.startSeparator, color: Palette.startTextFaint, lines: 1, alignment: .center)
        private let note = StartViewController.noteLabel()
        private let welcome = CloudWelcomeViewController.Measure()

        init() { or.string = Strings.Start.or }

        func install(in view: UIView) {
            StartViewController.installHidden(slides.labels.flatMap { [$0.title, $0.body] } + [toggle, scan, or, note] + starts, in: view)
            welcome.install(in: view)
        }

        /// The first screen's layout in a window this big.
        func layout(size: CGSize, safeArea: LayoutInsets) -> StartLayout {
            StartViewController.layout(size: size, safeArea: safeArea, starts: starts, scan: scan, or: or, note: note, toggle: toggle,
                                       slides: slides.slides, dots: slides.dotsSize, welcome: welcome)
        }

        /// Where the first screen's slides put their art in a window this
        /// big, for a Happy Cloud step to keep its own art there.
        func anchor(size: CGSize, safeArea: LayoutInsets) -> CloudStageLayout.Anchor {
            CloudStageLayout.Anchor(start: layout(size: size, safeArea: safeArea))
        }

        /// The side of the art there.
        func artSide(size: CGSize, safeArea: LayoutInsets) -> CGFloat {
            layout(size: size, safeArea: safeArea).art.width
        }
    }

    private func title(for way: Way) -> String {
        way == .cloud ? StartVariant.current.cloudAction : Strings.Start.computerAction
    }

    /// The toggle chose `way`: Start's words, the quiet paragraph over the
    /// toggle, and the next step it opens. The paragraph's room stays either way.
    private func choose(_ way: Way) {
        guard way != self.way else { return }
        self.way = way
        start.title = title(for: way)
        let duration = UIAccessibility.isReduceMotionEnabled ? 0 : 0.2
        UIView.transition(with: note, duration: duration, options: [.transitionCrossDissolve, .allowUserInteraction]) {
            self.note.isHidden = way != .cloud || !StartVariant.current.hasNote
        }
        view.setNeedsLayout()
    }

    /// The chosen way's next step: Happy Cloud's welcome, on its sign-in
    /// where this screen sold it (`StartVariant`), else on Join waitlist;
    /// or getting Happy for the computer, then its code.
    private func next() {
        let next: UIViewController = way == .cloud ? CloudScreens.first(context: context, waitlist: StartVariant.current.welcomeOpensOn)
            : InstallDesktopViewController(context: context)
        navigationController?.pushViewController(next, animated: true)
    }

    /// The scanner, on either side of the toggle; whatever it reads,
    /// `HappyScan` routes.
    private func startScan() {
        guard !busy else { return }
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
            let action = UIAction(title: way.title, image: UIImage(systemName: way.symbol), attributes: enabled) { _ in way.run() }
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
