#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyWire
import OSLog
import UIKit

/// Every scan in the app: the camera reads any code, and whatever it read
/// goes where `ScanRoute` sends it. A code that can't be used says why; none
/// is ignored.
@MainActor
enum HappyScan {
    enum Result: Equatable {
        /// A computer now has the account in use.
        case computerConnected
        /// Another device now has the account in use.
        case deviceLinked
        /// A new account was made, added and handed to the computer.
        case accountAdded
        /// The direct pairing screen opened.
        case pairing
        /// Signing in to a team server opened.
        case signingIn
        /// A computer's sign-in request opened, for the server open here.
        case signingComputerIn
        /// The team server a code named was already here, and is now shown.
        case serverShown
        /// A Happy Cloud invite went to its invite screen.
        case cloudInvite
        /// A Happy link (a share link, a Happy Cloud server's web link)
        /// went where it opens, as from outside the app.
        case happyLink
        /// Left, failed or refused; whatever needed saying was said.
        case ended
    }

    static let log = Logger(subsystem: "engineering.happy", category: "scan")

    /// Whether a Happy server code read while moving to a direct
    /// connection should link anyway. Tests answer it themselves.
    static var confirmRelay: @MainActor (UIViewController) async -> Bool = { controller in
        await Alerts.confirm(
            Strings.DesktopMigration.relayCodeTitle,
            Strings.DesktopMigration.relayCodeBody,
            confirmTitle: Strings.DesktopMigration.relayCodeLink,
            on: controller
        )
    }

    /// The camera; the first code it reads, nil when closed. Over whatever
    /// `controller` already shows: UIKit drops a second presentation
    /// without a word, and the scan would never end.
    static func read(from controller: UIViewController, otherWays: [ScannerWay] = [], explanation: String? = nil,
                     step: AnalyticsEvent.OnboardingStep? = nil, gate: AnalyticsEvent.OnboardingGate? = nil) async -> QRScannerViewController.Reading? {
        guard !Task.isCancelled else { return nil }
        let scanner = QRScannerViewController()
        scanner.otherWays = otherWays
        scanner.analyticsStep = step
        scanner.analyticsGate = gate
        scanner.explanation = explanation
        let reading = await withTaskCancellationHandler {
            await withCheckedContinuation { continuation in
                scanner.onFinish = { continuation.resume(returning: $0) }
                var presenter = controller
                while let next = presenter.presentedViewController, !next.isBeingDismissed { presenter = next }
                presenter.present(scanner, animated: true)
            }
        } onCancel: {
            Task { @MainActor in scanner.cancelRead() }
        }
        return Task.isCancelled ? nil : reading
    }

    /// Reads a code and opens it. `busy` brackets the network work;
    /// `invite` takes a Happy Cloud invite where the screen opens it itself
    /// (`open`).
    @discardableResult
    static func scan(
        intent: ScanIntent,
        context: AppContext,
        on controller: UIViewController,
        otherWays: [ScannerWay] = [],
        invite: (@MainActor (CloudInviteLink) -> Void)? = nil,
        busy: (Bool) -> Void
    ) async -> Result {
        // Adding, where a computer's code is found: during its setup, or
        // in its settings.
        let explanation = intent == .connect ? nil : Strings.Scanner.explanation
        // Adding an account, it is the getting-in step `pair`.
        guard let reading = await read(from: controller, otherWays: otherWays, explanation: explanation, step: intent == .addAccount ? .pair : nil) else {
            log.debug("scanner closed without a code")
            return .ended
        }
        return await open(reading, intent: intent, context: context, on: controller, invite: invite, busy: busy)
    }

    /// `scan` with nothing to bracket.
    @discardableResult
    static func scan(intent: ScanIntent, context: AppContext, on controller: UIViewController, otherWays: [ScannerWay] = [],
                     invite: (@MainActor (CloudInviteLink) -> Void)? = nil) async -> Result {
        await scan(intent: intent, context: context, on: controller, otherWays: otherWays, invite: invite, busy: { _ in })
    }

    /// H carries only a computer request. Give it the exact same routing,
    /// including onboarding's switch prompt, as the QR for that request.
    @discardableResult
    static func open(_ reading: QRScannerViewController.Reading, intent: ScanIntent, context: AppContext, on controller: UIViewController,
                     invite: (@MainActor (CloudInviteLink) -> Void)? = nil, busy: (Bool) -> Void = { _ in }) async -> Result {
        switch reading {
        case .text(let text):
            return await open(text, intent: intent, context: context, on: controller, start: .scan, invite: invite, busy: busy)
        case .request(let link):
            return await open(.approveSignIn(link), context: context, on: controller, start: .scan, busy: busy)
        }
    }

    /// `open` with nothing to bracket.
    @discardableResult
    static func open(_ text: String, intent: ScanIntent, context: AppContext, on controller: UIViewController, start: PairingStart,
                     invite: (@MainActor (CloudInviteLink) -> Void)? = nil) async -> Result {
        await open(text, intent: intent, context: context, on: controller, start: start, invite: invite, busy: { _ in })
    }

    /// Opens whatever `text` is where it goes: a Happy Cloud invite on its
    /// invite (signing in first, then joining, and the server's waitlist),
    /// a computer's code to pairing, a team server's to its sign-in, and
    /// anything else says why it can't be used. `invite` takes an invite
    /// where the screen opens it itself (Happy Cloud's servers, over their
    /// list); otherwise it opens as the same link from outside the app does
    /// (`AppCoordinator`).
    @discardableResult
    static func open(
        _ text: String,
        intent: ScanIntent,
        context: AppContext,
        on controller: UIViewController,
        start: PairingStart,
        invite opensInvite: (@MainActor (CloudInviteLink) -> Void)? = nil,
        busy: (Bool) -> Void
    ) async -> Result {
        if let invite = CloudInviteLink(text.trimmingCharacters(in: .whitespacesAndNewlines)) {
            guard await OnboardingScan.allows(.invite, from: controller, context: context) else { return .ended }
            log.debug("code is a Happy Cloud invite")
            if let opensInvite {
                opensInvite(invite)
            } else {
                NotificationCenter.default.post(name: AppCoordinator.openLinkRequested, object: controller.view.window, userInfo: ["invite": invite])
            }
            return .cloudInvite
        }
        // A link to something on a server opens there, or says why it can't (`AppCoordinator`).
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if HappyShareLink.parse(trimmed) != nil || CloudWebLink.parse(trimmed) != nil {
            guard await OnboardingScan.allows(.sharedLink, from: controller, context: context) else { return .ended }
            log.debug("code is a Happy link")
            NotificationCenter.default.post(name: AppCoordinator.openLinkRequested, object: controller.view.window, userInfo: ["link": trimmed])
            return .happyLink
        }
        return await open(route(text, intent: intent, context: context), text: text, context: context, on: controller, start: start, busy: busy)
    }

    private static func open(_ route: ScanRoute, text: String? = nil, context: AppContext, on controller: UIViewController,
                             start: PairingStart, busy: (Bool) -> Void) async -> Result {
        // External links ask before the coordinator clears any presentations.
        if start != .openedLink {
            guard await OnboardingScan.allows(OnboardingScan.destination(route, start: start), from: controller, context: context) else { return .ended }
        }
        // Neither the input (even a malformed fragment) nor the route is safe to log.
        switch route {
        case .phonePairing(let link):
            // Over whatever `controller` already shows, as the scanner is:
            // UIKit drops a second presentation without a word.
            var presenter = controller
            while let next = presenter.presentedViewController, !next.isBeingDismissed { presenter = next }
            presenter.present(PhonePairingViewController.flow(link, context: context), animated: true)
            return .signingIn
        case .approveSignIn(let link):
            if let step = controller as? OnboardingComputerViewController {
                step.approve(link)
                return .signingComputerIn
            }
            // The server on screen signs the computer in; with none, the step says so.
            let connection: String? = if case .agentConnection(let shown) = context.account.state { shown.id } else { nil }
            var presenter = controller
            while let next = presenter.presentedViewController, !next.isBeingDismissed { presenter = next }
            presenter.present(ComputerSignInViewController.flow(link, connection: connection, context: context), animated: true)
            return .signingComputerIn
        case .connectAgent:
            guard let text else { return .ended }
            PairingFlow.openIfAgentPairing(text, context: context, on: controller, start: start)
            return .pairing
        case .connectComputer(let key):
            guard let session = context.account.session else { return .ended }
            return await approve(.terminal(publicKey: key), session: session, start: start, on: controller, busy: busy)
        case .confirmConnectComputer(let key):
            guard let session = context.account.session, await confirmRelay(controller) else { return .ended }
            return await approve(.terminal(publicKey: key), session: session, start: start, on: controller, busy: busy)
        case .connectComputerSwitching(let id, let key):
            return await connect(key, toAccount: id, context: context, start: start, on: controller, busy: busy)
        case .linkDevice(let key):
            guard let session = context.account.session else { return .ended }
            return await approve(.account(publicKey: key), session: session, start: start, on: controller, busy: busy)
        case .newAccountForComputer(let key):
            return await newAccount(for: key, context: context, start: start, on: controller, busy: busy)
        case .signInToServer(let link):
            return await signIn(to: link, context: context, start: start, on: controller)
        case .problem(let problem):
            Analytics.shared.scanFailed(problem, start: start)
            if let step = controller as? OnboardingComputerViewController, problem == .notHappy || problem == .invalidSignInRequest {
                step.say(problem == .notHappy ? Strings.ComputerSignIn.notASignInCode : Strings.Scan.invalidSignInRequest)
            } else {
                report(problem, on: controller)
            }
            return .ended
        }
    }

    /// Where `text` goes from a scan with `intent`, given the accounts here.
    static func route(_ text: String, intent: ScanIntent, context: AppContext) -> ScanRoute {
        let account = context.account
        let hasAccount = account.session != nil
        return ScanRoute.route(HappyCode(text), intent: intent, hasAccount: hasAccount, canShareAccount: account.sessionIsLegacy,
                               lastAccount: hasAccount ? nil : account.accountForComputer?.id)
    }

    /// What asking before `route` says under its title: the Happy account
    /// a computer's code goes to, when one here takes it; nil otherwise.
    static func confirmation(for route: ScanRoute, context: AppContext) -> String? {
        switch route {
        case .connectComputer, .confirmConnectComputer, .connectComputerSwitching:
            context.account.accountForComputer.map { Strings.TerminalLink.connectTo($0.shownName) }
        default:
            nil
        }
    }

    /// A computer's code while an agent connection is shown: the Happy
    /// account used last takes it rather than a new one. That account is
    /// shown first, so the window's screens become its home and the
    /// outcome shows over them.
    private static func connect(
        _ key: Data,
        toAccount id: String,
        context: AppContext,
        start: PairingStart,
        on controller: UIViewController,
        busy: (Bool) -> Void
    ) async -> Result {
        let window = controller.view.window ?? controller.navigationController?.viewIfLoaded?.window
        let root = RootChange(window: window)
        do {
            try await context.account.switchAccount(to: id)
        } catch {
            log.error("switching to the account for a computer failed: \(String(describing: error), privacy: .public)")
            LegacyPairingFlow.report(.failed, kind: .terminal, on: controller)
            return .ended
        }
        guard let session = context.account.session else { return .ended }
        await root.wait()
        return await approve(.terminal(publicKey: key), session: session, start: start, on: window.flatMap(topmost) ?? controller, busy: busy)
    }

    private static func approve(
        _ link: LegacyPairingLink,
        session: AccountSession,
        start: PairingStart,
        on controller: UIViewController,
        busy: (Bool) -> Void
    ) async -> Result {
        let kind: LegacyPairingFlow.Kind = if case .account = link { .account } else { .terminal }
        busy(true)
        let outcome = await LegacyPairingFlow.approve(link, session: session)
        busy(false)
        log.debug("approval \(String(describing: outcome), privacy: .public)")
        Analytics.shared.relayPairingEnded(outcome, start: start)
        LegacyPairingFlow.report(outcome, kind: kind, on: controller)
        guard outcome == .approved else { return .ended }
        // happy-app lets the computer turning up say it; from a settings
        // page nothing turns up, and a scan that seems to do nothing reads
        // as broken.
        if kind == .terminal { Alerts.show(Strings.Common.success, Strings.Modals.terminalConnectedSuccessfully, on: controller) }
        return kind == .account ? .deviceLinked : .computerConnected
    }

    /// A new account for the computer, made without asking, as happy-app's
    /// first run makes one (`AccountController.addAccount`), always: beside
    /// a Happy account or an agent connection too, since there can be many.
    /// Kept and made active only once the computer has it, so the window's
    /// screens become its home then, and the success shows over them; a
    /// used code or a failure keeps nothing and says so.
    private static func newAccount(
        for key: Data,
        context: AppContext,
        start: PairingStart,
        on controller: UIViewController,
        busy: (Bool) -> Void
    ) async -> Result {
        // The window outlives signIn's screens; a newly pushed page may
        // still be attaching to its navigation controller's window.
        let window = controller.view.window ?? controller.navigationController?.viewIfLoaded?.window
        let root = RootChange(window: window)
        busy(true)
        let outcome: LegacyPairingFlow.Outcome
        do {
            outcome = try await context.account.addAccount(approvingTerminal: key) == .alreadyHandled ? .alreadyHandled : .approved
        } catch LegacyPairingError.terminalNeedsUpdate {
            outcome = .terminalNeedsUpdate
        } catch {
            log.error("adding an account for a computer failed: \(String(describing: type(of: error)), privacy: .public)")
            outcome = .failed
        }
        busy(false)
        Analytics.shared.accountForComputerEnded(outcome, start: start)
        guard outcome == .approved else {
            LegacyPairingFlow.report(outcome, kind: .terminal, on: window.flatMap(topmost) ?? controller)
            return .ended
        }
        // The new home takes the window and puts away anything over the
        // old one, so the alert waits for it. A settings page stays on top
        // and turns to the new account; with nothing else changing there,
        // a scan that only buzzed read as broken.
        await root.wait()
        LegacyPairingFlow.report(.approved, kind: .terminal, on: window.flatMap(topmost) ?? controller)
        Alerts.show(Strings.Common.success, Strings.Modals.terminalConnectedSuccessfully, on: window.flatMap(topmost) ?? controller)
        return .accountAdded
    }

    /// Whether the window's screens were replaced (`AppCoordinator`) since
    /// this was made; a window with no coordinator never is, so waiting
    /// gives up after a few seconds.
    @MainActor
    private final class RootChange {
        private var changed = false
        nonisolated(unsafe) private var token: NSObjectProtocol?

        init(window: UIWindow?) {
            guard let window else { return }
            token = NotificationCenter.default.addObserver(forName: AppCoordinator.rootDidChange, object: window, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.changed = true }
            }
        }

        deinit {
            if let token { NotificationCenter.default.removeObserver(token) }
        }

        func wait(upTo limit: Duration = .seconds(3)) async {
            let deadline = ContinuousClock.now + limit
            while !changed, token != nil, ContinuousClock.now < deadline {
                try? await Task.sleep(for: .milliseconds(30))
            }
        }
    }

    /// A team server's code (edge SSO contract §8), from the scanner only:
    /// one opened as a link, pasted or tapped in a conversation adds
    /// nothing. A server already here is shown instead of added again; one
    /// under a path prefix can't be reached yet, so nothing starts.
    private static func signIn(to link: ServerLink, context: AppContext, start: PairingStart, on controller: UIViewController) async -> Result {
        guard start == .scan else {
            Alerts.show(Strings.ServerSignIn.scanOnlyTitle, Strings.ServerSignIn.scanOnly, on: controller)
            return .ended
        }
        let account = context.account
        if let id = InstanceLinkRoute.connection(for: link.instanceId, in: account.agentConnections.accounts, active: account.agentConnections.activeID) {
            do {
                let alreadyShown = account.showsAgentConnections && account.agentConnections.activeID == id
                if !account.showsAgentConnections { await account.setShowsAgentConnections(true) }
                try await account.switchAccount(to: id)
                let root = controller.view.window?.rootViewController
                if root?.presentedViewController != nil { root?.dismiss(animated: true) }
                // Add Account has its own navigation. On iPhone, Settings can
                // itself be the drawer's root behind it. A switch builds the
                // other server's home, but a rescan must bring this one back.
                if alreadyShown, let shell = root as? ShellViewController, !shell.isExpanded,
                   let drawer = PhoneDrawer.of(shell.phone) {
                    drawer.showHome()
                } else {
                    controller.navigationController?.popToRootViewController(animated: true)
                }
                return .serverShown
            } catch {
                Alerts.show(Strings.Common.error, error.localizedDescription, on: controller)
                return .ended
            }
        }
        guard link.path == "/" else {
            Alerts.show(Strings.ServerSignIn.cantAddTitle, Strings.ServerSignIn.pathPrefix, on: controller)
            return .ended
        }
        AccountAdding.signInToServer(context: context, from: controller, server: link.origin.value, instanceId: link.instanceId)
        return .signingIn
    }

    private static func report(_ problem: ScanProblem, on controller: UIViewController) {
        switch problem {
        case .notHappy:
            Alerts.show(Strings.Scan.notHappyTitle, Strings.Scan.notHappy, on: controller)
        case .downloadCode:
            Alerts.show(Strings.Scan.downloadCodeTitle, Strings.Scan.downloadCode, on: controller)
        case .invalidTerminal, .invalidAccount:
            Alerts.show(Strings.Common.error, Strings.Modals.invalidAuthUrl, on: controller)
        case .agentConnection(let error):
            Alerts.show(L.native_pairing_couldNotPair, error.localizedDescription, on: controller)
        case .invalidServer:
            Alerts.show(Strings.ServerSignIn.invalidCodeTitle, Strings.ServerSignIn.invalidCode, on: controller)
        case .deviceNeedsAccount:
            Alerts.show(Strings.Scan.deviceNeedsAccountTitle, Strings.Scan.deviceNeedsAccount, on: controller)
        case .accountNotShareable:
            Alerts.show(Strings.Scan.accountNotShareableTitle, Strings.Scan.accountNotShareable, on: controller)
        case .invalidPhonePairing:
            Alerts.show(Strings.Scan.invalidPhonePairingTitle, Strings.Scan.invalidPhonePairing, on: controller)
        case .invalidSignInRequest:
            Alerts.show(Strings.Scan.invalidPhonePairingTitle, Strings.Scan.invalidSignInRequest, on: controller)
        case .retiredDesktopSignIn:
            Alerts.show(Strings.Scan.retiredDesktopSignInTitle, Strings.Scan.retiredDesktopSignIn, on: controller)
        }
    }

    /// The screen an alert shows over: the topmost presented, not one
    /// going away.
    static func topmost(in window: UIWindow) -> UIViewController? {
        guard var top = window.rootViewController else { return nil }
        while let next = top.presentedViewController, !next.isBeingDismissed, !(next is UIAlertController) { top = next }
        return top
    }
}
#endif
