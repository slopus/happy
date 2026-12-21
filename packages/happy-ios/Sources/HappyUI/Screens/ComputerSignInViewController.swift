#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// A computer's request to be signed in (`SignInRequestLink`), read by the
/// scanner, typed into Enter link or opened as an app link: the phone
/// approves it for the Happy Cloud server open here, or the one onboarding
/// just set up. The step claims the request (`ComputerSignIn`), verified
/// against the scanned key, and shows the computer's name, what it runs
/// and four emoji derived on the phone, with They match and They don't
/// match. They match asks the cluster for the computer's grant with the
/// server's own session and hands it to the relay; then Finish on your
/// computer, where the person confirms the account. In onboarding the step
/// goes away at once instead, and the walk goes on. They don't
/// match, Cancel and anything else that puts it away while it still
/// waits cancel the request. With no server open it claims nothing and
/// says so. Status template, as Confirm on your computer.
final class ComputerSignInViewController: CloudStageViewController {
    enum Stage: Equatable {
        case claiming
        case confirming(ComputerSignIn.Request)
        case approving
        case done
        case rejected
        case failed(String)
    }

    private let signIn: ComputerSignIn
    private let bearer: ComputerSignIn.Bearer?
    private let connection: String?
    /// The server as the person knows it, for what goes wrong with it.
    private let serverName: String
    /// Only an approval from the last onboarding step has a driver.
    private let onboarding: OnboardingDriver?
    /// The onboarding handoff the grant asks for without a driver (the
    /// onboarding chat's computer step): the server chooses pair or inference.
    private let intent: ComputerSignIn.Intent?
    private let computer = CloudStageViewController.bodyLabel("")
    private let emoji = PairingEmojiLabel()
    private let spinner = UIActivityIndicatorView(style: .medium)
    private var work: Task<Void, Never>?
    /// Opened from the onboarding chat's setup card, for this gate: the
    /// sheet `pairing_confirm`; nil sends nothing.
    var analyticsGate: AnalyticsEvent.OnboardingGate?

    private func used(_ control: AnalyticsEvent.Control) {
        guard let analyticsGate else { return }
        Analytics.shared.controlUsed(control, on: .pairingConfirm, gate: analyticsGate)
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if analyticsGate != nil { Analytics.shared.screenViewed(.pairingConfirm) }
    }

    private(set) var stage: Stage = .claiming {
        didSet { show() }
    }
    /// The computer the request named, once claimed.
    private(set) var computerName: String?

    /// The step in a navigation of its own, full screen, for the
    /// connection `connection` (nil: none open). `whileActive` false keeps
    /// the approval going for a connection that isn't the open one.
    static func flow(_ link: SignInRequestLink, connection: String?, context: AppContext, onboarding: OnboardingDriver? = nil,
                     intent: ComputerSignIn.Intent? = nil, whileActive: Bool = true) -> CloudNavigationController {
        let connections = context.account.agentConnections
        let server = connection.flatMap(connections.server(for:))
        let name = server.flatMap(OnboardingCache.title) ?? HappyCloud.handle(server: server) ?? HappyCloud.name
        let step = ComputerSignInViewController(connections.computerSignIn(link), bearer: connection.flatMap { connections.cloudBearer(for: $0, whileActive: whileActive) },
                                                connection: connection, serverName: name, context: context, onboarding: onboarding, intent: intent)
        let navigation = CloudNavigationController(rootViewController: step)
        navigation.modalPresentationStyle = .fullScreen
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        return navigation
    }

    init(_ signIn: ComputerSignIn, bearer: ComputerSignIn.Bearer?, connection: String?, serverName: String, context: AppContext,
         onboarding: OnboardingDriver? = nil, intent: ComputerSignIn.Intent? = nil) {
        self.signIn = signIn
        self.intent = intent
        self.bearer = bearer
        self.connection = connection
        self.serverName = serverName
        self.onboarding = onboarding
        typealias Text = Strings.ComputerSignIn
        super.init(context: context, scene: .tv, title: Text.title, body: Text.body, primary: Text.match, secondary: Text.cancel, play: .still)
    }

    deinit { work?.cancel() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "computer-sign-in"
        // Its own actions are the only ways out: nothing in the bar.
        navigationItem.rightBarButtonItem = nil
        navigationItem.hidesBackButton = true
        primary.accessibilityIdentifier = "computer-sign-in-match"
        secondary?.accessibilityIdentifier = "computer-sign-in-secondary"
        primary.action = { [weak self] in self?.primaryTapped() }
        secondary?.onTap = { [weak self] in self?.secondaryTapped() }
        computer.accessibilityIdentifier = "computer-sign-in-computer"
        emoji.accessibilityIdentifier = "computer-sign-in-emoji"
        spinner.color = StartViewController.Colors.text
        content.addSubview(computer)
        content.addSubview(emoji)
        content.addSubview(spinner)
        guard bearer != nil else {
            // Nothing claimed: another phone, signed in to a server, may still take it.
            Analytics.shared.computerSignInFailed(nil, connection: nil)
            stage = .failed(Strings.ComputerSignIn.noServer)
            return
        }
        show()
        start()
    }

    private func start() {
        work = Task { [weak self, signIn] in
            do {
                let request = try await signIn.claim()
                self?.computerName = request.computer.name
                self?.stage = .confirming(request)
            } catch is CancellationError {
            } catch {
                guard !Task.isCancelled else { return }
                self?.fail(error, claimed: false)
            }
        }
    }

    private func primaryTapped() {
        switch stage {
        case .confirming(let request):
            used(.pairEmojiMatch)
            approve(request)
        case .done:
            used(.done)
            dismiss(animated: true)
        default: break
        }
    }

    private func secondaryTapped() {
        switch stage {
        case .confirming(let request):
            used(.pairEmojiMismatch)
            let signIn = signIn
            Task { await signIn.reject(request) }
            stage = .rejected
        case .claiming:
            used(.cancel)
            giveUp()
            dismiss(animated: true)
        case .approving: break
        case .done, .rejected, .failed:
            used(.close)
            dismiss(animated: true)
        }
    }

    /// They match: the grant, then the relay.
    private func approve(_ request: ComputerSignIn.Request) {
        guard let bearer else { return }
        guard Date() < request.expiresAt else { return fail(ComputerSignIn.Failure.expired, claimed: true) }
        stage = .approving
        work = Task { [weak self, signIn, onboarding] in
            do {
                if let onboarding {
                    try await onboarding.approve(signIn, request: request, bearer: bearer) { [weak self] in
                        guard let self, case .failed = stage, navigationController?.presentingViewController != nil else { return }
                        dismiss(animated: true)
                    }
                    self?.dismiss(animated: true)
                } else if let intent = self?.intent {
                    do {
                        _ = try await signIn.approve(request, bearer: bearer, onboarding: intent)
                    } catch ComputerSignIn.Failure.invalid {
                        // A server that doesn't take the handoff for this grant: a plain one.
                        _ = try await signIn.approve(request, bearer: bearer)
                    }
                    self?.stage = .done
                } else {
                    try await signIn.approve(request, bearer: bearer)
                    self?.stage = .done
                }
            } catch is CancellationError {
            } catch {
                self?.fail(error, claimed: true)
            }
        }
    }

    /// Says what went wrong; a request this phone still holds is let go.
    private func fail(_ error: Error, claimed: Bool) {
        let failure = error as? ComputerSignIn.Failure ?? .invalid
        // Unverified was cancelled already; nothing else is claimed before the claim answered.
        if claimed, failure != .unverified {
            let signIn = signIn
            Task { await signIn.cancel() }
        }
        Analytics.shared.computerSignInFailed(failure, connection: connection)
        stage = .failed(Strings.ComputerSignIn.failed(failure, server: serverName))
    }

    /// Put away by anything else (a newer link in its place, say) while
    /// still waiting: the relay is told, as Cancel tells it.
    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        if navigationController?.isBeingDismissed == true || navigationController?.presentingViewController == nil { giveUp() }
    }

    /// Stops waiting; a request still claimed for this scan is cancelled once.
    private func giveUp() {
        switch stage {
        case .claiming, .confirming:
            let signIn = signIn
            Task { await signIn.cancel() }
            stage = .rejected
        case .approving, .done, .rejected, .failed: break
        }
        work?.cancel()
    }

    private func show() {
        guard isViewLoaded else { return }
        typealias Text = Strings.ComputerSignIn
        spinner.isHidden = false
        switch stage {
        case .claiming, .approving:
            computer.string = ""
            emoji.string = ""
            spinner.startAnimating()
        case .confirming(let request):
            spinner.stopAnimating()
            computer.string = Text.computer(request.computer)
            emoji.string = request.emoji.joined(separator: " ")
            emoji.accessibilityLabel = Text.emojiLabel + request.emoji.joined(separator: ", ")
        case .done, .rejected, .failed:
            spinner.stopAnimating()
            computer.string = ""
            emoji.string = ""
        }
        switch stage {
        case .claiming: (titleLabel.string, bodyLabel.string) = (Text.title, Text.body)
        case .confirming: (titleLabel.string, bodyLabel.string) = (Text.title, Text.body)
        case .approving: (titleLabel.string, bodyLabel.string) = (Text.title, Text.approving)
        case .done: (titleLabel.string, bodyLabel.string) = (Text.doneTitle, Text.doneBody(serverName))
        case .rejected: (titleLabel.string, bodyLabel.string) = (Text.rejectedTitle, Text.rejected)
        case .failed(let reason): (titleLabel.string, bodyLabel.string) = (Text.failedTitle, reason)
        }
        let confirming = if case .confirming = stage { true } else { false }
        primary.isHidden = !(confirming || stage == .done)
        primary.title = stage == .done ? Text.done : Text.match
        secondary?.isHidden = stage == .done
        secondary?.title = switch stage {
        case .confirming: Text.noMatch
        case .claiming, .approving: Text.cancel
        case .done, .rejected, .failed: Text.close
        }
        secondary?.isEnabled = stage != .approving
        relayout()
    }

    // MARK: Layout

    private func items(width: CGFloat) -> [CloudColumnLayout.Item] {
        let fits = CGSize(width: width, height: .greatestFiniteMagnitude)
        let name = computer.string.isEmpty ? 0 : computer.sizeThatFits(fits).height
        let words = emoji.string.isEmpty ? 0 : emoji.sizeThatFits(fits).height
        return [
            .init(height: name, gap: 0),
            .init(height: words, gap: name > 0 ? 12 : 0),
            .init(size: CGSize(width: 44, height: spinner.isAnimating ? 44 : 0), gap: 12, centred: true),
        ]
    }

    override func contentHeight(width: CGFloat) -> CGFloat { CloudColumnLayout.stack(items(width: width), width: width).height }

    override func layoutContent() {
        let frames = CloudColumnLayout.stack(items(width: content.bounds.width), width: content.bounds.width).frames
        computer.setLayoutFrame(frames[0])
        emoji.setLayoutFrame(frames[1])
        spinner.setLayoutFrame(frames[2])
    }
}
#endif
