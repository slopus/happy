#if canImport(UIKit)
import HappyCore
import UIKit

/// The access screen's own navigation, over a signed-in server's home.
final class CloudAccessNavigationController: UINavigationController {
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { topOrientations }
}

/// A Happy Cloud server that has banned the account: "This server is
/// unavailable", with Back to servers; ⋯ in the bar has Get help. Nothing
/// here signs the account or the server out. The connect flow and a
/// signed-in server's home (`AppCoordinator`) show it. Android has the
/// same screen and words.
final class CloudServerAccessViewController: CloudStageViewController {
    private let back: (CloudServerAccessViewController) -> Void

    init(context: AppContext, back: @escaping (CloudServerAccessViewController) -> Void) {
        self.back = back
        super.init(context: context, scene: .closedLock, title: Strings.HappyCloud.bannedTitle, body: Strings.HappyCloud.bannedBody,
                   primary: Strings.CloudConnect.backToServers)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "cloud-banned"
        navigationItem.rightBarButtonItem = StartMenu.helpButton(from: self, identifier: "cloud-access-more")
        primary.accessibilityIdentifier = "cloud-access-back"
        primary.onTap = { [weak self] in self.map { $0.back($0) } }
    }
}
#endif
