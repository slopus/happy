#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// Continue on your computer, or Set up your desktop while it is optional
/// (AI already linked). The approval belongs to this session's
/// onboarding driver, which either finishes here or follows desktop setup.
final class OnboardingComputerViewController: CloudStageViewController, OnboardingStepScreen {
    private let session: Session

    init(context: AppContext, session: Session, required: Bool) {
        self.session = session
        typealias Text = Strings.ComputerSignIn
        super.init(context: context, scene: .tv, title: required ? Text.stepTitle : Text.stepTitleOptional, body: required ? Text.stepBodyRequired : Text.stepBody,
                   primary: Text.scan, secondary: Strings.CloudOnboarding.skip, secondaryDisplay: .filled)
        raisesHeader = true
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "onboarding-computer"
        primary.accessibilityIdentifier = "onboarding-primary"
        secondary?.accessibilityIdentifier = "onboarding-secondary"
        // Skip for now a ghost pill under Scan, as Invite your team's.
        secondary?.glass = .regular
        primary.action = { [weak self] in await self?.scan() }
    }

    /// The scanner, then the computer's approval for this server.
    func scan() async {
        guard let text = await HappyScan.read(from: self) else { return }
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
