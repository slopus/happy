#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// The onboarding chat's computer step, handed off to the computer (Steve,
/// 2026-12-21): Continue on desktop on the step's card opens this over the
/// chat. It says what to do there, in the three numbered steps Continue on
/// your computer has, with Scan QR code as desktop's rainbow pill. Once the
/// phone approved the computer it says setup goes on there, and it stays
/// until the chat says onboarding is finished; then the chat completes, as
/// its Complete does. Skip in the bar goes back to the chat and answers the
/// card as skipped. The mirror of Happy Desktop's Continue on the phone.
final class ComputerHandoffViewController: CloudStageViewController {
    /// Scan QR code: the step's own scan and approval, over this screen.
    var onScan: ((ComputerHandoffViewController) -> Void)?
    var onSkip: (() -> Void)?
    /// The computer was approved: the screen waits for setup there.
    private(set) var continuing = false
    private let numbers = Strings.ComputerSignIn.steps.indices.map { ComputerHandoffViewController.stepLabel("\($0 + 1).") }
    private let steps = Strings.ComputerSignIn.steps.map { ComputerHandoffViewController.stepLabel($0) }
    private let spinner = UIActivityIndicatorView(style: .medium)

    /// `copy`: the agent's own words for it (the card's `screen_title`,
    /// `screen_body` and `skip_label`), each over the app's own.
    init(context: AppContext, copy: StepCopy? = nil) {
        typealias Text = Strings.ComputerSignIn
        super.init(context: context, scene: .tv, title: copy?.screenTitle ?? Text.handoffTitle, body: copy?.screenBody ?? "", primary: Text.scan,
                   secondary: copy?.skipLabel ?? Strings.CloudOnboarding.skipAction)
        raisesHeader = true
        secondaryInBar = true
        pinsActions = true
        scrollsHeader = true
        primary.rainbow = true
        for (index, step) in steps.enumerated() {
            step.decoration = { text in Text.stepControls.forEach { Self.bold($0, in: text) } }
            step.accessibilityLabel = "\(index + 1). \(step.string)"
        }
        for number in numbers { number.isAccessibilityElement = false }
        modalPresentationStyle = .fullScreen
    }

    private static func stepLabel(_ string: String) -> StyledLabel {
        let label = StyledLabel(style: TextStyles.cloudStageBody, color: Palette.startTextSecondary, alignment: .left)
        label.string = string
        return label
    }

    private static func bold(_ name: String, in text: NSMutableAttributedString) {
        let range = (text.string as NSString).range(of: name)
        guard range.location != NSNotFound else { return }
        text.enumerateAttribute(.font, in: range) { value, part, _ in
            guard let font = value as? UIFont else { return }
            text.addAttribute(.font, value: Fonts.ui(.semiBold, size: font.pointSize), range: part)
        }
        text.addAttribute(.foregroundColor, value: UIColor(Palette.startText), range: range)
    }

    override var anchorsToStart: Bool { art != nil }

    private func stepsLayout(width: CGFloat) -> NumberedStepsLayout {
        NumberedStepsLayout(width: width, numbers: numbers.map(\.measurable), words: steps.map(\.measurable))
    }

    override func contentHeight(width: CGFloat) -> CGFloat { continuing ? 0 : stepsLayout(width: width).size.height }

    override func layoutContent() {
        for (labels, frame) in zip(zip(numbers, steps), stepsLayout(width: content.bounds.width).centred(in: content.bounds.width)) {
            labels.0.setLayoutFrame(frame.number)
            labels.1.setLayoutFrame(frame.text)
        }
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "computer-handoff"
        for label in numbers + steps { content.addSubview(label) }
        primary.accessibilityIdentifier = "computer-handoff-scan"
        secondary?.accessibilityIdentifier = "computer-handoff-skip"
        primary.action = { [weak self] in
            guard let self else { return }
            onScan?(self)
        }
        secondary?.action = { [weak self] in self?.onSkip?() }
    }

    /// The step as its card stands: working while the scan or approval is
    /// under way, and from the computer's approval on, setup going on there.
    func show(_ card: SetupStepCard) {
        primary.isLoading = card.phase == .working
        let approved: Bool = switch card.phase {
        case .waiting, .done: true
        default: false
        }
        guard approved, !continuing else { return }
        continuing = true
        typealias Text = Strings.ComputerSignIn
        titleLabel.string = Text.handoffWaitingTitle
        bodyLabel.string = Text.handoffWaitingBody
        for label in numbers + steps { label.isHidden = true }
        primary.isLoading = false
        spinner.startAnimating()
        primaryReplacement = spinner
        relayout()
    }
}
#endif
