#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// Continue on your computer (`Onboarding.computerStep`), after the AI and
/// Tools steps: get Happy on the computer from happy.engineering, follow
/// its setup until it shows a QR code, and Scan QR code here, which signs
/// the computer in to this server (`ComputerSignInViewController`) and
/// goes on with the walk once it has (`signedIn`), with no Done of its
/// own. `required` (nothing linked for AI, which is then set up on the
/// computer): no Skip for now, the only way on. Status template, as the
/// notifications step.
final class OnboardingComputerViewController: CloudStageViewController, OnboardingStepScreen {
    private let session: Session
    /// The computer has its grant; the walk goes on.
    var signedIn: (@MainActor () -> Void)?

    init(context: AppContext, session: Session, required: Bool) {
        self.session = session
        typealias Text = Strings.ComputerSignIn
        super.init(context: context, scene: .tv, title: Text.stepTitle, body: required ? Text.stepBodyRequired : Text.stepBody,
                   primary: Text.scan, secondary: Strings.CloudOnboarding.skip)
        raisesHeader = true
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "onboarding-computer"
        primary.accessibilityIdentifier = "onboarding-primary"
        secondary?.accessibilityIdentifier = "onboarding-secondary"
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
        let flow = ComputerSignInViewController.flow(link, connection: session.accountID, context: context) { [weak self] in self?.signedIn?() }
        var presenter: UIViewController = self
        while let next = presenter.presentedViewController, !next.isBeingDismissed { presenter = next }
        presenter.present(flow, animated: true)
    }

    func say(_ problem: String?) { warn(problem) }
}
#endif
