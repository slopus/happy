#if canImport(UIKit)
import HappyCore
import UIKit

extension CloudScreens {
    /// An invite's server the account may not use yet: waitlisted or
    /// banned, as the server said (`CloudAccount.admission`) when it was
    /// joined (`CloudScreens.join`).
    struct Unavailable: Error {
        let access: CloudServer.Access
        let server: CloudServer
    }
}

/// The access screen's own navigation, over a signed-in server's home,
/// and a kept waitlisted server's (the connect flow's, from the
/// switcher's row). Put away whole (a link coming in, the coordinator's
/// new home), the connect flow in it is off screen, so the server it was
/// asking opens nothing after.
final class CloudAccessNavigationController: UINavigationController {
    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        if isBeingDismissed { CloudScreens.closing(self) }
    }

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { topOrientations }
}

/// A Happy Cloud server the account may not use yet. Waitlisted: "You're
/// on the waitlist", asked again (`check`) every 15 seconds while it is on
/// screen with the app in front, and at once when the app comes back; no
/// button asks. Banned: "This server is unavailable". Both have Back to
/// servers. ⋯ in the bar has Get help. Nothing here signs the
/// account or the server out; `answered` hears an answer that isn't the
/// one shown (let in, or banned meanwhile). An invite's server that
/// isn't open to the account yet (`replace`), a signed-in server's home
/// (`AppCoordinator`), and the connect flow's banned server
/// (`CloudFlowDriver`, whose Back to servers is the flow's) show the same
/// screen. The flow never shows the waitlisted one: its waitlisted server
/// is on its reservation (`CloudWaitlistViewController`).
/// Android has the same screens and words.
final class CloudServerAccessViewController: CloudStageViewController {
    let access: CloudServer.Access
    private let check: () async throws -> CloudServer.Access
    private let answered: (CloudServerAccessViewController, CloudServer.Access) -> Void
    private let back: (CloudServerAccessViewController) -> Void
    private var checking = false
    private var polling: Task<Void, Never>?
    /// Between asks while the screen is up.
    static var pollInterval: Duration = .seconds(15)
    /// The session an ask went out under was found ended.
    struct Ended: Error {
        let session: CloudAccount
    }

    init(context: AppContext, access: CloudServer.Access, check: @escaping () async throws -> CloudServer.Access,
         answered: @escaping (CloudServerAccessViewController, CloudServer.Access) -> Void,
         back: @escaping (CloudServerAccessViewController) -> Void) {
        self.access = access
        self.check = check
        self.answered = answered
        self.back = back
        let waitlisted = access == .waitlisted
        super.init(context: context, scene: waitlisted ? .snail : .closedLock,
                   title: waitlisted ? Strings.HappyCloud.waitlistedTitle : Strings.HappyCloud.bannedTitle,
                   body: waitlisted ? Strings.HappyCloud.waitlistedBody : Strings.HappyCloud.bannedBody,
                   primary: Strings.CloudConnect.backToServers)
    }

    /// An invite's server, `unavailable`, in `step`'s place, over the
    /// servers' list where there is one. Let in: Connecting takes its
    /// place and signs in as the invite's Join does. Banned meanwhile:
    /// the banned screen does. Back to servers is the list under it, or
    /// the connect flow in the place of every step.
    static func replace(_ step: UIViewController, context: AppContext, account: CloudAccount, unavailable: CloudScreens.Unavailable) {
        let server = unavailable.server
        let screen = CloudServerAccessViewController(context: context, access: unavailable.access, check: {
            // The same account signed in again since: asked under its new session.
            let session = CloudScreens.session(for: account)
            do { return try await session.admission(to: server).access } catch CloudAccountError.signInRequired {
                throw Ended(session: session)
            }
        }, answered: { screen, access in
            guard access != .active else { return CloudConnectingViewController.replace(screen, context: context, account: account, server: server) }
            replace(screen, context: context, account: account, unavailable: .init(access: access, server: server))
        }, back: { screen in
            guard let navigation = screen.navigationController else { return }
            if let list = navigation.viewControllers.last(where: { $0 is CloudServersViewController }) {
                navigation.popToViewController(list, animated: true)
                return
            }
            CloudScreens.servers(context: context, from: screen)
        })
        let list = step.navigationController?.viewControllers.last { $0 is CloudServersViewController }
        CloudScreens.replace(from: step, with: screen, keeping: list)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = access == .waitlisted ? "cloud-waitlisted" : "cloud-banned"
        navigationItem.rightBarButtonItem = StartMenu.helpButton(from: self, identifier: "cloud-access-more")
        primary.accessibilityIdentifier = "cloud-access-back"
        primary.onTap = { [weak self] in self.map { $0.back($0) } }
        if access == .waitlisted {
            NotificationCenter.default.addObserver(self, selector: #selector(foregrounded), name: UIApplication.willEnterForegroundNotification, object: nil)
        }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard access == .waitlisted, polling == nil else { return }
        polling = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: Self.pollInterval)
                guard !Task.isCancelled, let self else { return }
                if UIApplication.shared.applicationState == .active { await self.askAgain() }
            }
        }
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        polling?.cancel()
        polling = nil
    }

    @objc private func foregrounded() {
        guard isOnTop else { return }
        Task { await askAgain() }
    }

    private var isOnTop: Bool { navigationController?.topViewController === self && viewIfLoaded?.window != nil }

    /// Asks again. The same answer leaves the screen as it is; another
    /// goes to `answered`. A failure leaves it too, for the next ask.
    func askAgain() async {
        guard access == .waitlisted, !checking else { return }
        checking = true
        defer { checking = false }
        do {
            let now = try await check()
            guard isOnTop, now != access else { return }
            polling?.cancel()
            polling = nil
            answered(self, now)
        } catch let ended as Ended {
            CloudScreens.signedOut(context: context, from: self, under: ended.session)
        } catch {}
    }
}
#endif
