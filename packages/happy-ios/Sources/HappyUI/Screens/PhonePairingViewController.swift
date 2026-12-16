#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// Happy Desktop's code for this phone (`PhonePairingLink`), read by the
/// scanner or opened as an app link: the computer is signed in to a Happy
/// Cloud server and offers this phone the same account and server. The
/// step claims the code (`PhonePairing`) and shows the four emoji Happy
/// Cloud chose, as they are, under "Confirm on your computer"; Cancel is
/// its only action. The computer approves. Then the phone redeems its own
/// session for that account and server and opens the server at once: no
/// sign-in, profile or onboarding of its own, and no Done. A server
/// already on the phone as the same member takes the new session in place
/// (`AgentConnections.addServer`); another member's is never replaced.
/// Expired, cancelled on the computer or used elsewhere, it says so and
/// Cancel becomes Close.
final class PhonePairingViewController: CloudStageViewController {
    enum Stage: Equatable {
        case claiming
        case confirming([String])
        case opening
        case failed(String)
    }

    /// The server's sign-in with the redeemed tokens; a test's stands in.
    static var makeFlow: (String) throws -> ServerSignInFlow = { try ServerSignInFlow.cloud($0) }
    private let pairing: PhonePairing
    private let emoji = PairingEmojiLabel()
    private let spinner = UIActivityIndicatorView(style: .medium)
    private var work: Task<Void, Never>?
    /// The sign-in's outcome, its surface read as the code was opened.
    private let report: QRSignInReport
    private var keptServer = false
    private(set) var stage: Stage = .claiming {
        didSet { show() }
    }

    static func flow(_ link: PhonePairingLink, context: AppContext) -> CloudNavigationController {
        let step = PhonePairingViewController(context.account.agentConnections.phonePairing(link), context: context)
        let navigation = CloudNavigationController(rootViewController: step)
        navigation.modalPresentationStyle = .fullScreen
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        return navigation
    }

    init(_ pairing: PhonePairing, context: AppContext) {
        self.pairing = pairing
        report = Analytics.shared.qrSignIn()
        typealias Text = Strings.PhonePairing
        super.init(context: context, scene: .tv, title: Text.title, body: Text.body, primary: "", secondary: Text.cancel, play: .still)
        keepsActionRoom = false
        primary.isHidden = true
    }

    deinit { work?.cancel() }

    override var onboardingStep: AnalyticsEvent.OnboardingStep? { .qrSignIn }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "phone-pairing"
        // Cancel is the step's one way out: nothing in the bar.
        navigationItem.rightBarButtonItem = nil
        navigationItem.hidesBackButton = true
        secondary?.accessibilityIdentifier = "phone-pairing-cancel"
        secondary?.onTap = { [weak self] in self?.cancel() }
        emoji.accessibilityIdentifier = "phone-pairing-emoji"
        spinner.color = StartViewController.Colors.text
        content.addSubview(emoji)
        content.addSubview(spinner)
        show()
        start()
    }

    private func start() {
        work = Task { [weak self, pairing] in
            do {
                let claim = try await pairing.claim()
                try Task.checkCancellation()
                self?.stage = .confirming(claim.emoji)
                let redeemed = try await pairing.waitForApproval(until: claim.expiresAt)
                try Task.checkCancellation()
                self?.stage = .opening
                try await self?.open(redeemed)
            } catch is CancellationError {
            } catch let failure as PhonePairing.Failure {
                guard !Task.isCancelled else { return }
                self?.report.failed(failure)
                self?.stage = .failed(Strings.PhonePairing.failed(failure))
            } catch {
                guard !Task.isCancelled else { return }
                // Opening the server kept is no failed sign-in.
                if self?.keptServer == false { self?.report.failed(error) }
                self?.stage = .failed(self?.keptServer == true ? Strings.PhonePairing.openFailed : Strings.PhonePairing.saveFailed)
            }
        }
    }

    /// The server, signed in with the session the computer let this phone
    /// redeem, opened over everything; no step of its own on the way.
    private func open(_ redeemed: PhonePairing.Redeemed) async throws {
        let flow = try Self.makeFlow(redeemed.server)
        let signedIn = try await flow.signedIn(access: redeemed.access, grant: redeemed.grant, installation: .recorded)
        let (id, added) = try await context.account.addServer(signedIn, open: false)
        keptServer = true
        report.completed(connection: id, added: added)
        try Task.checkCancellation()
        try await CloudScreens.open(id, context: context, from: self)
    }

    private func cancel() {
        guard stage != .opening else { return }
        Analytics.shared.controlUsed(.cancel, on: .qrSignIn)
        Analytics.shared.onboardingLeft(.qrSignIn, how: .close)
        giveUp()
        dismiss(animated: true)
    }

    /// Put away by anything else (a newer link in its place, say) while
    /// still waiting: Happy Cloud is told, as Cancel tells it.
    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        if navigationController?.isBeingDismissed == true || navigationController?.presentingViewController == nil { giveUp() }
    }

    /// Stops waiting; a code still claimed for this scan is cancelled once.
    private func giveUp() {
        switch stage {
        case .claiming, .confirming:
            report.cancelled()
            let pairing = pairing
            Task { await pairing.cancel() }
            stage = .failed(Strings.PhonePairing.failed(.cancelled))
        case .opening, .failed: break
        }
        work?.cancel()
    }

    private func show() {
        guard isViewLoaded else { return }
        typealias Text = Strings.PhonePairing
        switch stage {
        case .claiming, .opening:
            emoji.string = ""
            spinner.startAnimating()
        case .confirming(let words):
            spinner.stopAnimating()
            emoji.string = words.joined(separator: " ")
            emoji.accessibilityLabel = Text.emojiLabel + words.joined(separator: ", ")
        case .failed:
            spinner.stopAnimating()
            emoji.string = ""
        }
        if case .failed(let reason) = stage {
            titleLabel.string = keptServer ? Text.openFailedTitle : Text.failedTitle
            bodyLabel.string = reason
            secondary?.title = Text.close
        } else {
            titleLabel.string = Text.title
            bodyLabel.string = stage == .opening ? Text.opening : Text.body
            secondary?.title = Text.cancel
        }
        secondary?.isEnabled = stage != .opening
        relayout()
    }

    // MARK: Layout

    private func items(width: CGFloat) -> [CloudColumnLayout.Item] {
        let words = emoji.string.isEmpty ? 0 : emoji.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height
        return [
            .init(height: words, gap: 0),
            .init(size: CGSize(width: 44, height: spinner.isAnimating ? 44 : 0), gap: 12, centred: true),
        ]
    }

    override func contentHeight(width: CGFloat) -> CGFloat { CloudColumnLayout.stack(items(width: width), width: width).height }

    override func layoutContent() {
        let frames = CloudColumnLayout.stack(items(width: content.bounds.width), width: content.bounds.width).frames
        emoji.setLayoutFrame(frames[0])
        spinner.setLayoutFrame(frames[1])
    }
}
#endif
