#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// Pair self hosted agent and Setup desktop app: how to get Happy Desktop
/// to its QR code, for this phone's scanner. Self Hosted's comes straight
/// from the first screen's Pair self hosted agent; Happy Cloud's (Setup
/// desktop app) is a server's last step on the phone, once its walk is
/// done (`OnboardingPresenter`, `SetupDesktopOffer`), with Skip for now
/// under Scan QR code (`onSkip`), which opens the server. Two numbered
/// steps (download from happy.engineering, a link; install and open, and
/// for Self Hosted keep Self Hosted selected), then a small, inert picture
/// of the button to click in Happy Desktop (`DesktopPreviewView`): Self
/// host on this computer, or Resume mobile onboarding with the Happy Cloud
/// mark, as wide as the steps. For Happy Cloud a faint line under it says what comes next; Scan QR code
/// opens the scanner, whose code (Self Hosted's pairing, or Happy
/// Desktop's sign-in to approve, which answers the server's offer)
/// `HappyScan` routes. Manual entry stays in ⋯ and the scanner. Its
/// picture is still: nothing here moves beside the instructions. Two more
/// of Happy's pictures fill what room is left, tilted and as still
/// (`InstallDesktopLayout.Filler`): decoration only, so they take no touch
/// and assistive technology is told nothing of them.
final class InstallDesktopViewController: UIViewController {
    /// Which of Happy Desktop's welcome buttons the steps lead to.
    enum Kind { case local, cloud }

    private let context: AppContext
    let kind: Kind
    private let gradient = GrainGradientView(palette: StartViewController.Colors.grain)
    private let scroll = UIScrollView()
    /// The first screen, measured and never shown, so this one lines up with it.
    private let reference = StartViewController.Reference()
    private let art: StateSceneView
    /// A slide's title and line, as the first screen draws them.
    let titleLabel: StyledLabel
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
    private let site = SiteLink(prefix: Strings.PairMyComputer.downloadPrefix, label: InstallDesktopViewController.stepLabel(""), linkColor: Palette.startText)
    private let follow: StyledLabel
    /// The button to click in Happy Desktop, pictured.
    let preview: DesktopPreviewView
    /// Under the picture, faint: what comes next.
    private let hint = StyledLabel(style: TextStyles.startSeparator, color: Palette.startTextSecondary, lines: 0, alignment: .center)

    /// A step's number or words: a slide's line, from the left.
    private static func stepLabel(_ string: String) -> StyledLabel {
        let label = StyledLabel(style: TextStyles.startSlideBody, color: Palette.startTextSecondary, alignment: .left)
        label.string = string
        return label
    }
    private let scan = RoundButton(title: Strings.Onboarding.scanButton)
    /// Skip for now, a quiet text action under Scan QR code, as a step's
    /// (`CloudStageViewController.quiet`); only with `onSkip`.
    let skip = RoundButton(title: Strings.PairMyComputer.skip, size: .normal, display: .inverted)
    /// Skip for now: shown when set, and the presenter answers the offer.
    var onSkip: (() -> Void)?
    private lazy var more = UIBarButtonItem(
        image: UIImage(systemName: "ellipsis"),
        menu: UIMenu(children: [UIDeferredMenuElement.uncached { [weak self] done in
            guard let self else { return done([]) }
            done(StartMenu.items(context: context, from: self, busy: busy) { [weak self] in self?.busy = $0 })
        }])
    )
    private var busy = false {
        didSet { scan.isLoading = busy; skip.isEnabled = !busy; more.isEnabled = !busy }
    }

    init(context: AppContext, kind: Kind) {
        self.context = context
        self.kind = kind
        let title = kind == .local ? Strings.PairMyComputer.titleLocal : Strings.PairMyComputer.titleCloud
        art = StateSceneView(scene: .tv, size: StartLayout.Metrics.art, play: .still, replayLabel: Strings.Start.replay(title))
        titleLabel = StartGalleryView.titleLabel(title)
        follow = Self.stepLabel(kind == .local ? Strings.PairMyComputer.installLocal : Strings.PairMyComputer.installCloud)
        preview = DesktopPreviewView(kind == .local ? .local : .cloud)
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
        // Self Hosted's picture says it all; Happy Cloud's says what comes next.
        hint.string = kind == .cloud ? Strings.PairMyComputer.hint : ""
        hint.accessibilityIdentifier = "install-desktop-hint"
        skip.accessibilityIdentifier = "install-desktop-skip"
        CloudStageViewController.quiet(skip)
        skip.isHidden = onSkip == nil
        skip.onTap = { [weak self] in
            guard let self, !busy else { return }
            skip.isLoading = true
            scan.isEnabled = false
            onSkip?()
        }
        // Under everything else: a filler never covers a word or a control.
        for subview in [upperFiller, lowerFiller, art, titleLabel] + numbers + [site, follow, preview, hint, scan, skip] as [UIView] {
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
        let button = scan.layout(width: StartLayout.Metrics.buttonMinWidth).size
        let layout = InstallDesktopLayout(
            size: view.bounds.size,
            safeArea: safeArea,
            barBottom: view.safeAreaInsets.top,
            // The first screen's own: the TV where its mark is, Scan QR
            // code where its Start is.
            start: reference.layout(size: view.bounds.size, safeArea: safeArea),
            title: titleLabel.measurable,
            numbers: numbers.map(\.measurable),
            steps: [site.label.measurable, follow.measurable],
            button: button,
            skip: onSkip == nil ? .zero : skip.layout(width: StartLayout.Metrics.buttonMinWidth).size,
            preview: preview.measurable(compact: false),
            compactPreview: preview.measurable(compact: true),
            hint: kind == .cloud ? hint.measurable : nil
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
        skip.setLayoutFrame(layout.secondary)
        preview.compact = layout.compactPreview
        preview.setLayoutFrame(layout.preview)
        hint.isHidden = layout.hint == .zero
        hint.setLayoutFrame(layout.hint)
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
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        Analytics.shared.onboardingStepLeft(self)
    }

    /// The scanner; whatever it reads, `HappyScan` routes.
    private func startScan() {
        guard !busy else { return }
        AccountAdding.begin(context: context, from: self, explanation: Strings.Scanner.onboarding) { [weak self] in self?.busy = $0 }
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
