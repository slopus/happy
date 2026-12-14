#if canImport(UIKit)
import HappyCore
import UIKit

/// Setup Desktop: a Happy Cloud server's last offer on the phone, after
/// its onboarding walked here (`OnboardingPresenter`, `SetupDesktopOffer`).
/// Pair my computer opens Happy Cloud's instructions
/// (`InstallDesktopViewController`, `.cloud`): Happy Desktop's Resume
/// mobile onboarding shows a code this phone approves after the emoji
/// match (`DesktopSignInViewController`), which answers the offer. Skip
/// for now answers it too, and the server opens at once. Either way it is
/// never offered again for this server; one left unanswered (the app
/// closed on it) is offered again when the server's home next shows.
final class SetupDesktopViewController: CloudStageViewController {
    /// Skip for now: the presenter answers the offer and goes on.
    var onSkip: (() -> Void)?

    init(context: AppContext, server: String) {
        typealias Text = Strings.PairMyComputer
        super.init(context: context, scene: .tv, title: Text.setupTitle, body: Text.setupBody(server), primary: Text.setupPair, secondary: Text.setupSkip, play: .still)
        raisesHeader = true
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "setup-desktop"
        primary.accessibilityIdentifier = "setup-desktop-pair"
        secondary?.accessibilityIdentifier = "setup-desktop-skip"
        primary.onTap = { [weak self] in
            guard let self else { return }
            navigationController?.pushViewController(InstallDesktopViewController(context: context, kind: .cloud), animated: true)
        }
        secondary?.onTap = { [weak self] in
            self?.secondary?.isLoading = true
            self?.primary.isEnabled = false
            self?.onSkip?()
        }
    }
}
#endif
