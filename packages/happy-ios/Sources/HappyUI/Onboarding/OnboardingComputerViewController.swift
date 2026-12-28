#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// Continue on your computer, or Set up your computer while it is optional
/// (AI already linked). The approval belongs to this session's
/// onboarding driver, which either finishes here or follows desktop setup.
///
/// Under the line, three numbered steps (`NumberedStepsLayout`, as Open
/// Happy on your computer's) name desktop's controls as it labels them, in
/// bold; Scan QR code is desktop's rainbow pill (`RoundButton.rainbow`), so
/// the two buttons the steps name look alike.
final class OnboardingComputerViewController: CloudStageViewController, OnboardingStepScreen {
    private let session: Session
    private let numbers = Strings.ComputerSignIn.steps.indices.map { OnboardingComputerViewController.stepLabel("\($0 + 1).") }
    private let steps = Strings.ComputerSignIn.steps.map { OnboardingComputerViewController.stepLabel($0) }

    /// `server` is the server as onboarding names it, drawn bold.
    init(context: AppContext, session: Session, server: String, required: Bool) {
        self.session = session
        typealias Text = Strings.ComputerSignIn
        super.init(context: context, scene: .tv, title: required ? Text.stepTitle : Text.stepTitleOptional,
                   body: required ? Text.stepBodyRequired(server) : Text.stepBody(server),
                   primary: Text.scan, secondary: Strings.CloudOnboarding.skipAction)
        raisesHeader = true
        secondaryInBar = true
        // Scan QR code stays on the bottom line and the words scroll under
        // the bar and over its foot fade where they don't fit (an iPhone SE),
        // as the other onboarding steps' do.
        pinsActions = true
        scrollsHeader = true
        primary.rainbow = true
        bodyLabel.decoration = { text in
            StartGalleryView.noOrphan(text)
            Self.bold(server, in: text)
        }
        for (index, step) in steps.enumerated() {
            step.decoration = { text in Text.stepControls.forEach { Self.bold($0, in: text) } }
            step.accessibilityLabel = "\(index + 1). \(step.string)"
        }
        for number in numbers { number.isAccessibilityElement = false }
    }

    /// A step's number or words: the line's type, from the left.
    private static func stepLabel(_ string: String) -> StyledLabel {
        let label = StyledLabel(style: TextStyles.cloudStageBody, color: Palette.startTextSecondary, alignment: .left)
        label.string = string
        return label
    }

    /// `name` in the text, in its face at its weight and the title's ink.
    private static func bold(_ name: String, in text: NSMutableAttributedString) {
        let range = (text.string as NSString).range(of: name)
        guard range.location != NSNotFound else { return }
        text.enumerateAttribute(.font, in: range) { value, part, _ in
            guard let font = value as? UIFont else { return }
            text.addAttribute(.font, value: Fonts.ui(.semiBold, size: font.pointSize), range: part)
        }
        text.addAttribute(.foregroundColor, value: UIColor(Palette.startText), range: range)
    }

    /// The TV and the title stay where the first screen has its mark and
    /// title, pinned actions or not (Kirill, 2026-12-13).
    override var anchorsToStart: Bool { art != nil }

    private func stepsLayout(width: CGFloat) -> NumberedStepsLayout {
        NumberedStepsLayout(width: width, numbers: numbers.map(\.measurable), words: steps.map(\.measurable))
    }

    override func contentHeight(width: CGFloat) -> CGFloat { stepsLayout(width: width).size.height }

    override func layoutContent() {
        for (labels, frame) in zip(zip(numbers, steps), stepsLayout(width: content.bounds.width).centred(in: content.bounds.width)) {
            labels.0.setLayoutFrame(frame.number)
            labels.1.setLayoutFrame(frame.text)
        }
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "onboarding-computer"
        for label in numbers + steps { content.addSubview(label) }
        primary.accessibilityIdentifier = "onboarding-primary"
        secondary?.accessibilityIdentifier = "onboarding-secondary"
        primary.action = { [weak self] in await self?.scan() }
    }

    /// The scanner, then the computer's approval for this server.
    func scan() async {
        Analytics.shared.controlUsed(.gateComputerAdd, on: .gate(.computer))
        guard let text = await HappyScan.read(from: self) else { return }
        await HappyScan.open(text, intent: .addAccount, context: context, on: self, start: .scan)
    }

    /// Only a computer sign-in can advance this onboarding session. Other
    /// known codes can start their own flow with the person's consent.
    func open(_ text: String) {
        Task { await HappyScan.open(text, intent: .addAccount, context: context, on: self, start: .scan) }
    }

    func approve(_ link: SignInRequestLink) {
        say(nil)
        let flow = ComputerSignInViewController.flow(link, connection: session.accountID, context: context, onboarding: session.onboarding)
        var presenter: UIViewController = self
        while let next = presenter.presentedViewController, !next.isBeingDismissed { presenter = next }
        presenter.present(flow, animated: true)
    }

    func say(_ problem: String?) { warn(problem) }
}
#endif
