#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// Continue on your computer. The approval belongs to this session's
/// onboarding driver, which either finishes here or follows desktop setup.
/// Laid out as Pair self hosted agent is: its TV and title where the first
/// screen's mark and title are, then three numbered steps in the column
/// (`GuideStepsLayout`): the download, a link; Desktop's welcome with
/// Cloud chosen and Setup Happy Cloud pointed at; Continue mobile
/// onboarding in Desktop's rainbow, pointed at (`DesktopPreviewView`,
/// compact, as wide as the steps' words). Required (no Skip), Scan QR code
/// is where the first screen's Scan QR code is; optional, the step's own
/// actions, Skip for now quiet under Scan QR code as on Connect your AI.
/// Where the words leave no room for that, the TV and title go up under
/// the bar, then the step's own actions return, then the TV goes.
final class OnboardingComputerViewController: CloudStageViewController, OnboardingStepScreen {
    private let session: Session
    private let numbers = ["1.", "2.", "3."].map { OnboardingComputerViewController.stepLabel($0) }
    private let site = SiteLink(prefix: Strings.Start.stepInstallPrefix, label: OnboardingComputerViewController.stepLabel(""), linkColor: Palette.startText)
    private let select = OnboardingComputerViewController.stepLabel(Strings.Start.stepSelectCloud)
    private let resume = OnboardingComputerViewController.stepLabel(Strings.Start.stepContinueMobile)
    /// Desktop's welcome with Cloud chosen, then its Continue mobile onboarding.
    let welcome = DesktopPreviewView(.cloudWelcome)
    let preview = DesktopPreviewView(.cloud)
    /// Required: that AI is set up there, over the steps, one line's room
    /// rather than a body's two, so a short phone keeps Scan QR code.
    private let need: StyledLabel?
    /// The first screen, measured and never shown, for the actions' places.
    private let reference = StartViewController.Reference()
    /// The sparkles, as Pair self hosted agent has them; in what room is left.
    private let sparkles: StateSceneView = {
        let view = StateSceneView(scene: .sparkles, size: InstallDesktopLayout.Metrics.fillerMaxSide, play: .still, replayLabel: "")
        view.isUserInteractionEnabled = false
        view.isAccessibilityElement = false
        view.accessibilityElementsHidden = true
        return view
    }()
    /// The actions in the first screen's places, while the words leave room.
    private var aligned = true
    /// The TV and title where the first screen's are, while the words leave room.
    private var anchored = true

    /// The TV at all, while the words leave room (a short phone).
    private var showsArt = true

    override var anchorsToStart: Bool { anchored && super.anchorsToStart }
    override var artSide: CGFloat { showsArt ? super.artSide : 0 }

    private static func stepLabel(_ string: String) -> StyledLabel {
        let label = StyledLabel(style: TextStyles.startSlideBody, color: Palette.startTextSecondary, alignment: .left)
        label.string = string
        return label
    }

    init(context: AppContext, session: Session, required: Bool) {
        self.session = session
        typealias Text = Strings.ComputerSignIn
        need = required ? CloudStageViewController.bodyLabel(Text.stepBodyRequired) : nil
        super.init(context: context, scene: .tv, title: Text.stepTitle, body: "",
                   primary: Text.scan, secondary: Strings.CloudOnboarding.skip)
        raisesHeader = true
        keepsActionRoom = false
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "onboarding-computer"
        primary.accessibilityIdentifier = "onboarding-primary"
        secondary?.accessibilityIdentifier = "onboarding-secondary"
        primary.action = { [weak self] in await self?.scan() }
        for label in [select, resume] { label.decoration = StartGalleryView.noOrphan }
        for window in [welcome, preview] { window.compact = true }
        site.onTap = { UIApplication.shared.open(Strings.Onboarding.desktopURL) }
        for subview in numbers + [site, select, resume, welcome, preview] + [need].compactMap({ $0 }) as [UIView] { content.addSubview(subview) }
        scroll.insertSubview(sparkles, at: 0)
        reference.install(in: view)
    }

    // MARK: Layout

    /// The first screen's layout in this window, under the same bar.
    private func start() -> StartLayout {
        var insets = view.safeAreaInsets
        if let bar = navigationController?.navigationBar, !bar.isHidden { insets.top = max(0, insets.top - bar.frame.height) }
        return reference.layout(size: view.bounds.size, safeArea: LayoutInsets(insets))
    }

    override var actionsPlacement: (secondaryGap: CGFloat, secondaryHeight: CGFloat, secondaryAbove: Bool, bottomRoom: CGFloat)? {
        // With Skip for now, the step's own actions, Skip under Scan QR
        // code as on Connect your AI.
        guard aligned, secondary?.isHidden != false, view.bounds.height > 0 else { return nil }
        let start = start()
        let resting = view.bounds.height - max(view.safeAreaInsets.bottom, CloudStageLayout.Metrics.bottomPadding) - CloudStageLayout.Metrics.bottomPadding
        let link = max(TextActionLayout.Metrics.minHeight, start.cloud.minY - start.button.maxY)
        return (0, link, true, max(0, resting - start.cloud.maxY))
    }

    /// The top of the highest action shown.
    private var highestAction: CGFloat {
        min(primary.frame.minY, secondary.flatMap { $0.isHidden ? nil : $0.frame.minY } ?? .infinity)
    }

    /// The steps in the column (`GuideStepsLayout`).
    private func steps(width: CGFloat) -> GuideStepsLayout {
        let window = { (view: DesktopPreviewView) in
            Measurable { width in MainActor.assumeIsolated { view.layout(width: width).size } }
        }
        return GuideStepsLayout(width: width, line: need?.measurable, numbers: numbers.map(\.measurable),
                                words: [site.label.measurable, select.measurable, resume.measurable],
                                windows: [nil, window(welcome), window(preview)])
    }

    override func contentHeight(width: CGFloat) -> CGFloat { steps(width: width).height }

    override func layoutContent() {
        typealias M = InstallDesktopLayout.Metrics
        let steps = steps(width: content.bounds.width)
        need?.setLayoutFrame(steps.line)
        for (label, step) in zip(numbers, steps.steps) { label.setLayoutFrame(step.number) }
        // The site's target: its words, at least a text action's height around their middle.
        let words = steps.steps[0].words
        let target = max(M.linkMinHeight, words.height)
        site.setLayoutFrame(CGRect(x: words.minX - M.linkPadding, y: words.midY - target / 2, width: words.width + M.linkPadding * 2, height: target))
        site.label.setLayoutFrame(CGRect(x: M.linkPadding, y: (target - words.height) / 2, width: words.width, height: words.height))
        select.setLayoutFrame(steps.steps[1].words)
        resume.setLayoutFrame(steps.steps[2].words)
        welcome.setLayoutFrame(steps.steps[1].window)
        preview.setLayoutFrame(steps.steps[2].window)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        // Too little room for the first screen's places: the TV and title
        // up under the bar, then the step's own actions, then no TV.
        let bottom = view.bounds.height - view.safeAreaInsets.bottom
        let crowded = content.frame.maxY + InstallDesktopLayout.Metrics.margin > highestAction || primary.frame.maxY > bottom
            || (secondary.map { !$0.isHidden && $0.frame.maxY > bottom } ?? false)
        if crowded {
            if anchored { anchored = false; return relayout() }
            if aligned { aligned = false; return relayout() }
            if showsArt { showsArt = false; return relayout() }
        }
        placeSparkles()
    }

    /// The sparkles in the room between the picture and the actions, as
    /// Pair self hosted agent places its own; none without room for 44.
    private func placeSparkles() {
        typealias M = InstallDesktopLayout.Metrics
        let top = content.frame.maxY, bottom = highestAction
        let spread = InstallDesktopLayout.spread(M.lowerDegrees)
        let side = min(M.fillerMaxSide, ((bottom - top - 2 * M.fillerMargin) / spread).rounded(.down))
        sparkles.isHidden = side < M.fillerMinSide || primary.isHidden
        guard !sparkles.isHidden else { return }
        let reach = side * spread / 2
        let x = min(view.bounds.width * M.lowerAcross, view.bounds.width - M.fillerEdge - reach)
        let y = min(max(top + (bottom - top) * M.lowerDown, top + M.fillerMargin + reach), bottom - M.fillerMargin - reach)
        sparkles.transform = .identity
        sparkles.bounds = CGRect(x: 0, y: 0, width: side, height: side)
        sparkles.center = CGPoint(x: x, y: y)
        sparkles.transform = CGAffineTransform(rotationAngle: M.lowerDegrees * .pi / 180)
    }

    // MARK: Scanning

    /// The scanner, then the computer's approval for this server.
    func scan() async {
        guard let text = await HappyScan.read(from: self, explanation: Strings.Scanner.onboarding) else { return }
        open(text)
    }

    /// What the scanner read: only a computer's sign-in code goes on.
    func open(_ text: String) {
        let link: SignInRequestLink
        switch HappyCode(text) {
        case .signInRequest(let value): link = value
        case .invalid(.signInRequest): return say(Strings.Scan.invalidSignInRequest)
        default: return say(Strings.ComputerSignIn.notASignInCode)
        }
        say(nil)
        let flow = ComputerSignInViewController.flow(link, connection: session.accountID, context: context, onboarding: session.onboarding)
        var presenter: UIViewController = self
        while let next = presenter.presentedViewController, !next.isBeingDismissed { presenter = next }
        presenter.present(flow, animated: true)
    }

    func say(_ problem: String?) { warn(problem) }
}
#endif
