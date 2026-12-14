#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// Happy Desktop's code for this phone (`PhonePairingLink`), read by the
/// scanner or opened as an app link: the computer is signed in to a Happy
/// Cloud server and offers this phone the same account and server. The
/// pairing screen (`AgentPairingView`) in its own words. The step claims
/// the code (`PhonePairing`, asking again with the same secret when an
/// answer is lost) and shows the four emoji Happy Cloud chose, as they are.
///
/// - Happy Desktop opted in (`confirmation: "phone"`): this phone asks,
///   Don't match or They match, equal and neither chosen. They match
///   confirms (asked again while no answer comes) and then redeems; Don't
///   match cancels the code and closes.
/// - An older Happy Desktop (no field): the computer asks; here the emoji
///   and Cancel only, while the phone waits to redeem.
///
/// Then the phone redeems its own session for that account and server and
/// opens it at once: no sign-in, profile, onboarding or Setup desktop app of
/// its own. Installing the redeemed session is tried again a few times
/// before it gives up, as the code can't be redeemed twice. A server
/// already on the phone as the same member takes the new session in place
/// (`AgentConnections.addServer`); another member's is never replaced.
/// Expired, cancelled on the computer or used elsewhere, it says so and
/// its one button becomes Close.
final class PhonePairingViewController: UIViewController {
    enum Stage: Equatable {
        case claiming
        /// This phone compares and answers.
        case asking([String])
        /// The computer compares and answers (an older Happy Desktop).
        case confirming([String])
        /// They match, or the computer confirmed: signing in.
        case opening([String])
        case failed(String)
    }

    /// The server's sign-in with the redeemed tokens; a test's stands in.
    static var makeFlow: (String) throws -> ServerSignInFlow = { try ServerSignInFlow.cloud($0) }
    /// Between tries at installing the redeemed session.
    static var installRetry: Duration = .seconds(1)
    private let context: AppContext
    private let pairing: PhonePairing
    let screen = AgentPairingView(words: PairingWords(
        title: Strings.PhonePairing.title, connecting: Strings.PhonePairing.checking, hint: Strings.PhonePairing.hint,
        waiting: Strings.PhonePairing.opening, watching: Strings.PhonePairing.watching, cancel: Strings.PhonePairing.cancel,
        back: Strings.PhonePairing.close))
    private var claim: PhonePairing.Claim?
    private var work: Task<Void, Never>?
    private var expiry: Task<Void, Never>?
    private(set) var stage: Stage = .claiming {
        didSet { show() }
    }
    #if DEBUG
    var staged: Stage?
    #endif

    static func flow(_ link: PhonePairingLink, context: AppContext) -> CloudNavigationController {
        let step = PhonePairingViewController(context.account.agentConnections.phonePairing(link), context: context)
        let navigation = CloudNavigationController(rootViewController: step)
        navigation.modalPresentationStyle = .fullScreen
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        return navigation
    }

    init(_ pairing: PhonePairing, context: AppContext) {
        self.pairing = pairing
        self.context = context
        super.init(nibName: nil, bundle: nil)
        followsTextSize()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    deinit {
        work?.cancel()
        expiry?.cancel()
    }

    override func loadView() { view = screen }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "phone-pairing"
        screen.bar = { [weak self] in self?.navigationController?.navigationBar }
        let bar = UINavigationBarAppearance()
        bar.configureWithTransparentBackground()
        navigationItem.standardAppearance = bar
        navigationItem.scrollEdgeAppearance = bar
        navigationItem.compactAppearance = bar
        navigationItem.hidesBackButton = true
        screen.decline.accessibilityIdentifier = "phone-pairing-cancel"
        screen.accept.onTap = { [weak self] in self?.match() }
        screen.decline.onTap = { [weak self] in self?.cancel() }
        #if DEBUG
        if let staged { stage = staged; return }
        #endif
        show()
        start()
    }

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .portraitOnPhone }

    private func show() {
        guard isViewLoaded else { return }
        let heading = Strings.PhonePairing.heading
        switch stage {
        case .claiming: screen.show(.connecting, name: heading)
        case .asking(let emoji): screen.show(.asking(emoji: emoji), name: heading)
        case .confirming(let emoji): screen.show(.watching(emoji: emoji), name: heading)
        case .opening(let emoji): screen.show(.pairing(emoji: emoji), name: heading)
        case .failed(let reason): screen.show(.ended(reason), name: heading)
        }
    }

    private func start() {
        work = Task { [weak self, pairing] in
            do {
                let claim = try await pairing.claimRetrying()
                guard let self, !Task.isCancelled else { return }
                self.claim = claim
                watchExpiry(claim.expiresAt)
                switch claim.confirmation {
                case .phone:
                    // Nothing more until the person answers.
                    stage = .asking(claim.emoji)
                case .desktop:
                    stage = .confirming(claim.emoji)
                    let redeemed = try await pairing.waitForApproval(until: claim.expiresAt)
                    try await open(redeemed, emoji: claim.emoji)
                }
            } catch {
                self?.fail(error)
            }
        }
    }

    /// They match: confirmed (again while no answer comes), then redeemed.
    private func match() {
        guard case .asking(let emoji) = stage, let claim else { return }
        stage = .opening(emoji)
        work = Task { [weak self, pairing] in
            do {
                try await pairing.confirmRetrying(until: claim.expiresAt)
                let redeemed = try await pairing.waitForApproval(until: claim.expiresAt)
                try await self?.open(redeemed, emoji: emoji)
            } catch {
                self?.fail(error)
            }
        }
    }

    private func watchExpiry(_ expiresAt: Date) {
        expiry = Task { [weak self] in
            try? await Task.sleep(for: .seconds(max(0, expiresAt.timeIntervalSinceNow)))
            guard !Task.isCancelled, let self else { return }
            switch stage {
            case .asking, .confirming: giveUp(as: .expired)
            default: break
            }
        }
    }

    /// The server, signed in with the session the computer let this phone
    /// redeem, opened over everything; no step of its own on the way. The
    /// session can't be redeemed again, so installing it is tried again.
    private func open(_ redeemed: PhonePairing.Redeemed, emoji: [String]) async throws {
        stage = .opening(emoji)
        expiry?.cancel()
        var attempt = 0
        while true {
            do {
                let flow = try Self.makeFlow(redeemed.server)
                let signedIn = try await flow.signedIn(access: redeemed.access, grant: redeemed.grant, installation: .recorded)
                let (id, _) = try await context.account.addServer(signedIn, open: false)
                try Task.checkCancellation()
                try await CloudScreens.open(id, context: context, from: self)
                return
            } catch is CancellationError {
                throw CancellationError()
            } catch {
                attempt += 1
                guard attempt < 3 else { throw error }
                try await Task.sleep(for: Self.installRetry * attempt)
            }
        }
    }

    private func fail(_ error: any Error) {
        guard !(error is CancellationError), !Task.isCancelled else { return }
        expiry?.cancel()
        if let failure = error as? PhonePairing.Failure {
            stage = .failed(Strings.PhonePairing.failed(failure))
        } else {
            stage = .failed(Strings.PhonePairing.openFailed)
        }
    }

    /// Don't match, Cancel or Close: a code still claimed for this scan is
    /// cancelled once, and the step goes.
    private func cancel() {
        if case .opening = stage { return }
        if case .asking = stage { giveUp(as: nil) } else { giveUp(as: .cancelled) }
        dismissFlow()
    }

    /// Put away by anything else (a newer link in its place, say) while
    /// still waiting: Happy Cloud is told, as Cancel tells it.
    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        if navigationController?.isBeingDismissed == true || navigationController?.presentingViewController == nil { giveUp(as: .cancelled) }
    }

    /// Stops waiting; a code still claimed for this scan is cancelled
    /// once. `reason` nil: the emoji didn't match.
    private func giveUp(as reason: PhonePairing.Failure?) {
        switch stage {
        case .claiming, .asking, .confirming:
            let pairing = pairing
            Task { await pairing.cancel() }
            stage = .failed(reason.map(Strings.PhonePairing.failed) ?? Strings.PhonePairing.mismatch)
        case .opening, .failed: break
        }
        work?.cancel()
        expiry?.cancel()
    }

    private func dismissFlow() {
        guard let navigation = navigationController, navigation.presentingViewController != nil, !navigation.isBeingDismissed else { return }
        navigation.dismiss(animated: true)
    }
}

#if DEBUG
extension PhonePairingViewController {
    /// The step in one state with nothing asked, for the harness's
    /// screenshots (`-cloudScreen phonePairing -cloudName …`): `claiming`,
    /// `asking`, `confirming` (an older Happy Desktop's), `opening`, `expired`.
    static func preview(_ stage: String, context: AppContext) -> PhonePairingViewController? {
        guard let link = PhonePairingLink(PhonePairingLink.prefix + String(repeating: "A", count: 43)) else { return nil }
        let step = PhonePairingViewController(PhonePairing(link, http: NoRedirectURLSessionTransport()), context: context)
        let emoji = ["🦊", "🌵", "🚲", "🍋"]
        step.staged = switch stage {
        case "asking": .asking(emoji)
        case "confirming": .confirming(emoji)
        case "opening": .opening(emoji)
        case "expired": .failed(Strings.PhonePairing.failed(.expired))
        default: .claiming
        }
        return step
    }
}
#endif
#endif
