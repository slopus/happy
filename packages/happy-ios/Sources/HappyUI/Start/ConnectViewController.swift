#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import UIKit

/// The neutral first screen, also presented by Add with Close. The server
/// setup choices are a push away, so Back returns here with no way chosen.
final class ConnectViewController: StageViewController {
    override var onboardingStep: AnalyticsEvent.OnboardingStep? { .welcome }
    var onClose: (() -> Void)? {
        didSet { if isViewLoaded { updateClose() } }
    }

    init(context: AppContext) {
        super.init(context: context, scene: .tv, title: L.onboarding_connectTitle, body: L.onboarding_connectBody,
                   primary: Strings.Onboarding.scanButton, play: .still)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "connect"
        primary.accessibilityIdentifier = "connect-scan"
        primary.onTap = { [weak self] in self?.scan() }
        let more = UIBarButtonItem(image: UIImage(systemName: "ellipsis"), menu: UIMenu(children: [
            UIDeferredMenuElement.uncached { [weak self] done in
                guard let self else { return done([]) }
                Analytics.shared.controlUsed(.more, on: .welcome)
                done([UIAction(title: L.onboarding_setUpServer, image: UIImage(systemName: "server.rack")) { [weak self] _ in
                    self?.setUpServer()
                }, StartMenu.help(from: self)])
            }
        ]))
        more.accessibilityLabel = Strings.Start.more
        more.accessibilityIdentifier = "connect-more"
        navigationItem.rightBarButtonItem = more
        updateClose()
    }

    private func updateClose() {
        navigationItem.leftBarButtonItem = onClose.map { close in
            let item = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { _ in
                Analytics.shared.controlUsed(.close, on: .welcome)
                Analytics.shared.onboardingLeft(.welcome, how: .close)
                close()
            })
            item.accessibilityIdentifier = "start-close"
            return item
        }
    }

    override func viewDidAppear(_ animated: Bool) {
        if onClose != nil { Analytics.shared.screenViewed(.accountAdd) }
        super.viewDidAppear(animated)
    }

    func setUpServer() {
        navigationController?.pushViewController(StartViewController(context: context), animated: true)
    }

    private func scan() {
        guard !primary.isLoading else { return }
        Analytics.shared.controlUsed(.welcomeScanCode, on: .welcome)
        Analytics.shared.onboardingWayChosen(.scanCode)
        AccountAdding.begin(context: context, from: self) { [weak self] busy in
            self?.primary.isLoading = busy
            self?.navigationItem.rightBarButtonItem?.isEnabled = !busy
        }
    }
}
#endif
