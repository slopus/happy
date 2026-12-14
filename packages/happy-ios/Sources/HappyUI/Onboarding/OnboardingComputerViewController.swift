#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// Continue on your computer. The approval belongs to this session's
/// onboarding driver, which either finishes here or follows desktop setup.
/// Laid out as Pair self hosted agent is: its TV and title where the first
/// screen's mark and title are, two numbered steps from the column's left
/// edge (the download, a link; Desktop's Cloud side, Setup Happy Cloud,
/// then the button shown), and a picture of Desktop with Continue mobile
/// onboarding to click (`DesktopPreviewView`). Scan
/// QR code is where the first screen's Scan QR code is (required: no
/// Skip); optional, the step's own actions, Skip for now quiet under Scan
/// QR code as on Connect your AI.
/// Where the words leave no room for them there, the picture has less
/// sky, then the step's own actions return.
final class OnboardingComputerViewController: CloudStageViewController, OnboardingStepScreen {
    private let session: Session
    private let numbers = ["1.", "2."].map { OnboardingComputerViewController.stepLabel($0) }
    private let site = SiteLink(prefix: Strings.Start.stepDownloadPrefix, label: OnboardingComputerViewController.stepLabel(""), linkColor: Palette.startText)
    private let follow = OnboardingComputerViewController.stepLabel(Strings.Start.stepFollowCloud)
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
        follow.decoration = StartGalleryView.noOrphan
        site.onTap = { UIApplication.shared.open(Strings.Onboarding.desktopURL) }
        for subview in numbers + [site, follow, preview] + [need].compactMap({ $0 }) as [UIView] { content.addSubview(subview) }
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

    private struct Steps {
        var need: CGRect, numbers: [CGRect], words: [CGRect], link: CGRect, linkLabel: CGRect, preview: CGRect, height: CGFloat
    }

    /// Pair self hosted agent's steps (`InstallDesktopLayout`), from the column's left edge.
    private func steps(width: CGFloat) -> Steps {
        typealias M = InstallDesktopLayout.Metrics
        let numberSizes = numbers.map { $0.measurable.size(fitting: width) }
        let numberWidth = numberSizes.map(\.width).max() ?? 0
        let wordSizes = [site.label, follow].map { $0.measurable.size(fitting: max(0, width - numberWidth - M.numberGap)) }
        let needSize = need?.measurable.size(fitting: width) ?? .zero
        let needFrame = CGRect(x: ((width - needSize.width) / 2).rounded(), y: 0, width: needSize.width, height: needSize.height)
        var y: CGFloat = needSize.height > 0 ? needFrame.maxY + M.titleGap : 0
        var numberFrames: [CGRect] = [], wordFrames: [CGRect] = []
        for (number, words) in zip(numberSizes, wordSizes) {
            numberFrames.append(CGRect(x: 0, y: y, width: numberWidth, height: number.height))
            wordFrames.append(CGRect(x: numberWidth + M.numberGap, y: y, width: words.width, height: words.height))
            y += max(number.height, words.height) + M.stepGap
        }
        y -= M.stepGap
        let site = wordFrames[0]
        let target = max(M.linkMinHeight, site.height)
        let link = CGRect(x: site.minX - M.linkPadding, y: site.midY - target / 2, width: site.width + M.linkPadding * 2, height: target)
        let label = CGRect(x: M.linkPadding, y: (target - site.height) / 2, width: site.width, height: site.height)
        let size = preview.sizeThatFits(CGSize(width: width, height: 0))
        let picture = CGRect(x: ((width - size.width) / 2).rounded(), y: y + M.previewGap, width: size.width, height: size.height)
        return Steps(need: needFrame, numbers: numberFrames, words: wordFrames, link: link, linkLabel: label, preview: picture, height: picture.maxY)
    }

    override func contentHeight(width: CGFloat) -> CGFloat { steps(width: width).height }

    override func layoutContent() {
        let steps = steps(width: content.bounds.width)
        need?.setLayoutFrame(steps.need)
        for (label, frame) in zip(numbers, steps.numbers) { label.setLayoutFrame(frame) }
        site.setLayoutFrame(steps.link)
        site.label.setLayoutFrame(steps.linkLabel)
        follow.setLayoutFrame(steps.words[1])
        preview.setLayoutFrame(steps.preview)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        // Too little room for the first screen's places: less sky in the
        // picture, then the step's own actions.
        let bottom = view.bounds.height - view.safeAreaInsets.bottom
        let crowded = content.frame.maxY + InstallDesktopLayout.Metrics.margin > highestAction || primary.frame.maxY > bottom
            || (secondary.map { !$0.isHidden && $0.frame.maxY > bottom } ?? false)
        if crowded {
            if !preview.compact { preview.compact = true; return relayout() }
            if aligned { aligned = false; return relayout() }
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
