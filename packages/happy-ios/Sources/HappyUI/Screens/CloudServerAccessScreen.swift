#if canImport(UIKit)
import HappyCore
import UIKit

extension CloudScreens {
    /// A server the account may not use yet: waitlisted or banned, as the
    /// server said (`CloudAccount.admission`) when it was joined.
    struct Unavailable: Error {
        let access: CloudServer.Access
        let server: CloudServer
    }
}

/// The access screen's own navigation, over a signed-in server's home.
final class CloudAccessNavigationController: UINavigationController {
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { topOrientations }
}

/// A Happy Cloud server the account may not use yet. Waitlisted: "You're
/// on the waitlist", who will write and to where (the account's email,
/// read once, bold) and the server's card (`CloudWaitlistCard`, its handle
/// from the server's address), as after reserving one; asked again
/// (`check`) every 15 seconds while it is on screen with the app in front,
/// and at once when the app comes back; no button asks. Banned: "This
/// server is unavailable". Both have Back to servers, full screen, their
/// art where the first screen's slides keep theirs. ⋯ in the bar has Get help. Nothing here signs the
/// account or the server out; `answered` hears an answer that isn't the
/// one shown (let in, or banned meanwhile). Joining one (`replace`) and a
/// signed-in server's home (`AppCoordinator`) show the same screen.
/// Android has the same screens and words.
final class CloudServerAccessViewController: CloudStageViewController {
    let access: CloudServer.Access
    private let check: () async throws -> CloudServer.Access
    private let answered: (CloudServerAccessViewController, CloudServer.Access) -> Void
    private let back: (CloudServerAccessViewController) -> Void
    private var checking = false
    private var polling: Task<Void, Never>?
    /// Waitlisted: the server's card; nil without its name.
    let card: CloudWaitlistCard?
    /// The account's email, read once; nil where none is known.
    private let email: (() async -> String?)?
    /// Between asks while the screen is up.
    static var pollInterval: Duration = .seconds(15)

    /// `name` is the server's (its card's handle), `email` reads the
    /// account's once; either may be nil.
    init(context: AppContext, access: CloudServer.Access, name: String? = nil, email: (() async -> String?)? = nil,
         check: @escaping () async throws -> CloudServer.Access,
         answered: @escaping (CloudServerAccessViewController, CloudServer.Access) -> Void,
         back: @escaping (CloudServerAccessViewController) -> Void) {
        self.access = access
        self.check = check
        self.answered = answered
        self.back = back
        let waitlisted = access == .waitlisted
        card = waitlisted ? name.map { CloudWaitlistCard(name: $0) } : nil
        self.email = waitlisted ? email : nil
        super.init(context: context, scene: waitlisted ? .snail : .closedLock,
                   title: waitlisted ? Strings.CloudWaitlist.title : Strings.HappyCloud.bannedTitle,
                   body: waitlisted ? Strings.CloudWaitlist.body(email: nil) : Strings.HappyCloud.bannedBody,
                   primary: Strings.CloudConnect.backToServers)
        keepsArtWithSlides = true
    }

    /// `unavailable` in `step`'s place, over the servers' list where there
    /// is one. Let in: Connecting takes its place and signs in as Join
    /// does. Banned meanwhile: the banned screen does.
    static func replace(_ step: UIViewController, context: AppContext, account: CloudAccount, unavailable: CloudScreens.Unavailable) {
        let server = unavailable.server
        let screen = CloudServerAccessViewController(context: context, access: unavailable.access, name: server.name, email: {
            try? await account.me().email
        }, check: {
            try await account.admission(to: server).access
        }, answered: { screen, access in
            guard access != .active else { return CloudConnectingViewController.replace(screen, context: context, account: account, server: server) }
            replace(screen, context: context, account: account, unavailable: .init(access: access, server: server))
        }, back: { screen in
            guard let navigation = screen.navigationController else { return }
            if let list = navigation.viewControllers.last(where: { $0 is CloudServersViewController }) {
                navigation.popToViewController(list, animated: true)
                return
            }
            let list = CloudServersViewController(context: context, account: account)
            list.signsOutOnBack = true
            CloudScreens.replace(from: screen, with: list)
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
        if let card { content.addSubview(card.row) }
        if let email {
            Task { [weak self] in
                let address = await email()
                guard let self else { return }
                CloudWaitlistCard.say(email: address, on: bodyLabel)
                relayout()
            }
        }
    }

    override func contentHeight(width: CGFloat) -> CGFloat { card?.row.height ?? 0 }
    override func layoutContent() { card?.row.setLayoutFrame(content.bounds) }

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
        } catch CloudAccountError.signInRequired {
            CloudScreens.signedOut(context: context, from: self)
        } catch {}
    }
}
#endif
