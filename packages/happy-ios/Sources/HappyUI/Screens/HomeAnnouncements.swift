#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import OSLog
import UIKit

/// What home announces at its top (`AnnouncementCardView`), and the quiet
/// work behind it. Today one kind: a kept Happy Cloud server that was on
/// the waitlist and has been let in ("You're in! Continue setting up
/// @acme"), found by asking every kept waitlisted server its access on
/// launch and each return to the foreground (`recheck`), with no screen.
/// Only home shows it; with nothing open (the first screen) the server
/// opens instead, as there is no home to announce on.
/// A tap switches to that server, whose onboarding goes on at its next
/// step; the × puts it away for good (`LetInNotices`). Not a modal.
@MainActor
enum HomeAnnouncements {
    static let notices = LetInNotices(store: UserDefaultsStore(suiteName: "engineering.happy.announcements"))
    /// Posted whenever what home shows may have changed.
    static let changed = Notification.Name("HomeAnnouncements.changed")
    private static var rechecking = false

    /// Asks every kept waitlisted server whether it lets the account in
    /// (`AgentConnections.recheckWaitlisted`): one let in is a normal
    /// server from then on, and home announces it. Also registers each
    /// still waiting for push, so the server's "You're in" reaches a
    /// phone that is closed. Quiet: nothing shows while it runs, and a
    /// failure leaves things as they were.
    static func recheck(context: AppContext) {
        let connections = context.account.agentConnections
        guard !rechecking, !connections.waitlisted.isEmpty else { return }
        rechecking = true
        Task { @MainActor in
            defer { rechecking = false }
            let admitted = await connections.recheckWaitlisted()
            if !admitted.isEmpty {
                Logger(subsystem: "engineering.happy", category: "cloud-waitlist").info("let in: \(admitted.count, privacy: .public)")
                // Nothing open (the first screen): there is no home to
                // announce on, and this server is what the person waits for.
                let account = context.account
                if account.session == nil, account.agentConnections.activeID == nil, let first = admitted.first {
                    open(first, context: context)
                } else {
                    notices.letIn(admitted)
                    NotificationCenter.default.post(name: changed, object: nil)
                }
            }
            registerWaitlistedForPush(context: context)
        }
    }

    /// Each kept waitlisted server takes this phone's push registration,
    /// quietly, where notifications are allowed (`CloudPush`).
    static func registerWaitlistedForPush(context: AppContext) {
        guard let push = SettingsHooks.cloudPush else { return }
        let connections = context.account.agentConnections
        for connection in connections.waitlisted where !connections.signedOut(connection.id) {
            guard let client = connections.agentClient(for: connection.id) else { continue }
            let id = connection.id
            Task { _ = try? await push.register(connection: id, client: client, ask: false, cloud: true) }
        }
    }

    /// The server `id` opened: its notice is done.
    static func opened(_ id: String) {
        guard notices.pending.contains(id) else { return }
        notices.opened(id)
        NotificationCenter.default.post(name: changed, object: nil)
    }

    /// The notice to show now, if any: the oldest let-in server still here
    /// and not already the one open.
    static func current(context: AppContext) -> (id: String, title: String, body: String)? {
        let connections = context.account.agentConnections
        let here = Set(connections.usable.filter { !$0.revoked && $0.id != connections.activeID }.map(\.id))
        guard let id = notices.current(among: here) else { return nil }
        let handle = HappyCloud.handle(server: connections.server(for: id)) ?? connections.accounts.first { $0.id == id }?.name ?? ""
        return (id, Strings.HomeAnnouncements.letInTitle(handle), Strings.HomeAnnouncements.letInBody)
    }

    /// Switches to the kept server `id`: its home opens on its onboarding's next step.
    static func open(_ id: String, context: AppContext) {
        opened(id)
        Task { @MainActor in
            let accounts = context.account
            if !accounts.showsAgentConnections { await accounts.setShowsAgentConnections(true) }
            try? await accounts.switchAccount(to: id)
        }
    }
}

/// A home screen's announcement: the card over its view, kept up to date.
/// The screen calls `place` from its layout.
@MainActor
final class HomeAnnouncementSlot {
    let card = AnnouncementCardView()
    private let context: AppContext
    private var shown: String?
    nonisolated(unsafe) private var observers: [NSObjectProtocol] = []

    init(in view: UIView, context: AppContext) {
        self.context = context
        view.addSubview(card)
        card.onRoomChange = { [weak view] in view?.setNeedsLayout() }
        // Happy Cloud's mark in liquid metal, as its welcome shows it.
        let cloud = LiquidMetalView(mark: .cloud)
        cloud.fallbackColor = UIColor(Palette.text)
        cloud.isAccessibilityElement = false
        card.icon = cloud
        card.action = { [weak self] in
            guard let self, let id = shown else { return }
            card.hide()
            Analytics.shared.cloudWaitlistNoticeOpened()
            HomeAnnouncements.open(id, context: context)
        }
        card.onClose = { [weak self] in
            guard let self, let id = shown else { return }
            shown = nil
            Analytics.shared.cloudWaitlistNoticeDismissed()
            HomeAnnouncements.notices.dismiss(id)
            NotificationCenter.default.post(name: HomeAnnouncements.changed, object: nil)
        }
        observers.append(NotificationCenter.default.addObserver(forName: HomeAnnouncements.changed, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.update() }
        })
        update()
    }

    // Not `isolated deinit`, which aborts on the iOS 26.3 runtime: the tokens are only read here.
    deinit { observers.forEach(NotificationCenter.default.removeObserver) }

    func update() {
        guard let notice = HomeAnnouncements.current(context: context) else {
            shown = nil
            return card.hide()
        }
        // Counted once per server a home shows it, not on each update.
        if shown != notice.id { Analytics.shared.cloudWaitlistNoticeShown() }
        shown = notice.id
        card.show(title: notice.title, body: notice.body)
        card.superview?.bringSubviewToFront(card)
    }

    /// Under the bar, or from `top` in `host`, a list's head, which scrolls
    /// it: `bounds` is `view`'s there.
    func place(over view: UIView, in host: UIView? = nil, bounds: CGRect? = nil, top: CGFloat? = nil) {
        let host = host ?? view
        if host.subviews.last !== card { host.addSubview(card) }
        var safeArea = view.safeAreaInsets
        if let top { safeArea.top = top }
        card.place(in: bounds ?? view.bounds, safeArea: safeArea)
    }
}
#endif
