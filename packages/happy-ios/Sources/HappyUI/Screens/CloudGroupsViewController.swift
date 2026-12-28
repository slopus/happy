#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// The landing page for all saved accounts. Each section owns a read and
/// a set of server rows. Only a deliberate tap enters the connect driver.
@MainActor
final class CloudGroupsViewController: CloudStageViewController {
    override var onboardingStep: AnalyticsEvent.OnboardingStep? { .servers }
    private(set) var sections: [CloudAccountSection] = []
    private var appeared = false
    private var serverActions: [UIBarButtonItem] = []
    private var busy = false {
        didSet { primary.isLoading = busy }
    }

    init(context: AppContext) {
        super.init(context: context, scene: nil, title: Strings.CloudConnect.serversTitle,
                   body: Strings.CloudConnect.serversMessage, primary: Strings.Onboarding.scanButton)
        header = .compact
        pinsActions = true
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "cloud-groups"
        primary.accessibilityIdentifier = "cloud-groups-scan"
        primary.onTap = { [weak self] in
            guard let self, !busy else { return }
            // A Desktop-issued pairing code is usable without a Cloud
            // membership. No account creation or server setup alternatives.
            Task { await HappyScan.scan(intent: .connect, context: context, on: self, busy: { [weak self] in self?.busy = $0 }) }
        }
        let add = UIBarButtonItem(image: UIImage(systemName: "person.badge.plus"), primaryAction: UIAction { [weak self] _ in self?.signIn() })
        add.accessibilityLabel = Strings.CloudDirectory.addAccount
        add.accessibilityIdentifier = "cloud-account-add"
        let more = UIBarButtonItem(image: UIImage(systemName: "ellipsis"))
        more.accessibilityLabel = Strings.Start.more
        more.accessibilityIdentifier = "cloud-groups-more"
        more.menu = UIMenu(children: [UIDeferredMenuElement.uncached { [weak self] done in
            MainActor.assumeIsolated {
                guard let self else { return done([]) }
                let setup = UIAction(title: L.onboarding_setUpServer, image: UIImage(systemName: "server.rack")) { [weak self] _ in
                    guard let self else { return }
                    self.navigationController?.pushViewController(StartViewController(context: self.context, role: .setup(.computer)), animated: true)
                }
                let add = UIAction(title: Strings.CloudDirectory.addAccount, image: UIImage(systemName: "person.badge.plus")) { [weak self] _ in self?.signIn() }
                done([add, setup] + StartMenu.items(context: self.context, from: self, busy: self.busy) { [weak self] in self?.busy = $0 })
            }
        }])
        serverActions = [more, add]
        NotificationCenter.default.addObserver(self, selector: #selector(directoryChanged(_:)), name: CloudDirectory.didChange, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(refresh), name: UIApplication.willEnterForegroundNotification, object: nil)
        reconcile()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if appeared { refresh() }
        appeared = true
    }

    @objc private func directoryChanged(_ notification: Notification) {
        guard let directory = notification.object as? CloudDirectory, directory === context.account.cloudDirectory else { return }
        reconcile()
    }

    @objc private func refresh() {
        guard navigationController?.topViewController === self else { return }
        reconcile(reload: true)
    }

    /// Reuse only a section whose session is still current. In particular
    /// a second sign-in to the same directory ID replaces the entire section.
    private func reconcile(reload: Bool = false) {
        guard let directory = context.account.cloudDirectory else { return }
        let current = sections.filter { directory.contains($0.entry) }
        for old in sections where !directory.contains(old.entry) {
            old.cancel()
            old.removeFromSuperview()
        }
        sections = directory.entries.map { entry in
            if let section = current.first(where: { $0.entry.id == entry.id }) {
                if reload { section.read() }
                return section
            }
            let section = CloudAccountSection(entry: entry, host: self)
            content.addSubview(section)
            section.read()
            return section
        }
        content.accessibilityElements = sections
        sectionChanged()
        if sections.isEmpty, let navigation = navigationController, navigation.topViewController === self {
            // Explicit sign-out of the last account returns to the assigned
            // welcome, with the same dismissal control when presented by Add.
            CloudScreens.whenStill(navigation) { [weak self] in
                guard let self, navigation.topViewController === self, sections.isEmpty else { return }
                CloudScreens.driver(for: context).offScreen()
                CloudScreens.account = nil
                if navigation.viewControllers.first !== self { navigation.popViewController(animated: true); return }
                let welcome = WelcomeEntry.first(context: context)
                if let close = navigationItem.leftBarButtonItem {
                    if let start = welcome as? StartViewController {
                        start.onClose = { [weak navigation, context] in
                            context.account.cancelAddingAccount()
                            navigation?.dismiss(animated: true)
                        }
                    } else { welcome.navigationItem.leftBarButtonItem = close }
                }
                navigation.setViewControllers([welcome], animated: true)
            }
        }
    }

    /// No setup menu, Add Account, create or reserve when no membership
    /// is available. Reauthentication and sign-out stay on their own rows.
    func sectionChanged() {
        let hasServer = sections.contains { !$0.rows.isEmpty }
        let empty = !sections.isEmpty && sections.allSatisfy { $0.home?.servers.isEmpty == true }
        let actions = hasServer ? serverActions : []
        if navigationItem.rightBarButtonItems ?? [] != actions { navigationItem.rightBarButtonItems = actions }
        let copy = empty ? Strings.CloudDirectory.scanDesktop : Strings.CloudConnect.serversMessage
        if bodyLabel.string != copy { bodyLabel.string = copy }
        relayout()
    }

    func signIn() {
        guard let navigation = navigationController, navigation.topViewController === self else { return }
        CloudScreens.driver(for: context).offScreen()
        CloudScreens.pendingJoin = nil
        navigation.pushViewController(CloudWelcomeViewController(context: context), animated: true)
    }

    /// Strip just the provider steps. When sign-in was pushed from these
    /// groups, return to that same screen. Preserve an Add sheet's Close.
    static func afterSignIn(context: AppContext, from controller: UIViewController) {
        guard let navigation = controller.navigationController else { return }
        CloudScreens.whenStill(navigation) {
            guard navigation.topViewController === controller, CloudScreens.isShown(controller) else { return }
            CloudScreens.driver(for: context).offScreen()
            navigation.view.window?.endEditing(true)
            let old = navigation.viewControllers
            if let existing = old.last(where: { $0 is CloudGroupsViewController }) {
                navigation.popToViewController(existing, animated: true)
                return
            }
            let group = CloudGroupsViewController(context: context)
            var base = Array(old.prefix { !($0 is CloudFlowScreen) })
            if base.isEmpty { group.navigationItem.leftBarButtonItem = old.first?.navigationItem.leftBarButtonItem }
            base.append(group)
            navigation.setViewControllers(base, animated: true)
        }
    }

    private func layout(width: CGFloat) -> (frames: [CGRect], height: CGFloat) {
        CloudColumnLayout.stack(sections.map { .init(height: $0.layout(width: width).height, gap: 18) }, width: width)
    }

    override func contentHeight(width: CGFloat) -> CGFloat { layout(width: width).height }
    override func steadyContentHeight(width: CGFloat) -> CGFloat { 0 }
    override func layoutContent() {
        for (section, frame) in zip(sections, layout(width: content.bounds.width).frames) { section.setLayoutFrame(frame) }
    }
}

/// Scoped by account and revision. Its server and image dictionaries are
/// local to this section, even when another member has the same server.
@MainActor
final class CloudAccountSection: UIView {
    private weak var host: CloudGroupsViewController?
    let entry: CloudDirectory.Entry
    private let heading = UILabel()
    private let create = UIButton(type: .system)
    private let more = UIButton(type: .system)
    let status = UIButton(type: .system)
    private var request: Task<Void, Never>?
    private(set) var home: CloudFlowDriver.Model.Home?
    private(set) var rows: [String: CloudServerRow] = [:]
    private var order: [String] = []
    private var images: [String: CloudServer.Image?] = [:]

    init(entry: CloudDirectory.Entry, host: CloudGroupsViewController) {
        self.host = host
        self.entry = entry
        super.init(frame: .zero)
        heading.text = entry.label
        heading.textColor = StartViewController.Colors.text
        heading.font = .preferredFont(forTextStyle: .headline)
        heading.adjustsFontForContentSizeCategory = true
        heading.accessibilityTraits = .header
        heading.lineBreakMode = .byTruncatingMiddle
        heading.accessibilityIdentifier = "cloud-account-heading"
        create.tintColor = StartViewController.Colors.text
        create.setImage(UIImage(systemName: "plus"), for: .normal)
        create.accessibilityIdentifier = "cloud-group-create"
        create.accessibilityLabel = "\(Strings.CloudConnect.createServer), \(entry.label)"
        create.addAction(UIAction { [weak self] _ in self?.choose(nil) }, for: .touchUpInside)
        more.tintColor = StartViewController.Colors.text.withAlphaComponent(0.72)
        more.setImage(UIImage(systemName: "ellipsis.circle"), for: .normal)
        more.accessibilityLabel = "\(Strings.Start.more), \(entry.label)"
        more.accessibilityIdentifier = "cloud-group-actions"
        more.showsMenuAsPrimaryAction = true
        more.menu = UIMenu(title: entry.label, children: [CloudAccountMenu.removal(entry, context: host.context, from: host)])
        status.tintColor = StartViewController.Colors.text
        status.titleLabel?.font = .preferredFont(forTextStyle: .body)
        status.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            if self.entry.session == nil { self.host?.signIn() }
            else if home == nil { read() }
        }, for: .touchUpInside)
        for item in [heading, create, more, status] { addSubview(item) }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func cancel() { request?.cancel(); request = nil }

    func read() {
        guard request == nil else { return }
        guard let session = entry.session else { return present(nil, message: Strings.ServerSignIn.signInAgain, id: "cloud-group-sign-in") }
        if home == nil { present(nil, message: Strings.CloudMetadata.loading, id: "cloud-group-loading", enabled: false) }
        request = Task { [weak self] in
            do {
                let result = try await CloudScreens.inTime(HappyCloud.name) { try await session.home() }
                guard let self, !Task.isCancelled, let host, host.context.account.cloudDirectory?.contains(entry) == true else { return }
                guard result.account?.id == entry.me.id else { throw CloudAccountError.invalidResponse }
                var seen = Set<String>()
                let list = result.servers.filter { !$0.id.isEmpty && $0.origin != nil && seen.insert($0.id).inserted }.map { CloudFlowServer($0) }
                let home = CloudFlowDriver.Model.Home(waitlist: result.serverWaitlist ?? false, servers: list,
                    chat: result.onboardingChat ?? false, chats: list.filter { $0.server.onboardingChatOpen == true }, account: result.account)
                request = nil
                present(home, message: Strings.CloudDirectory.noServers, id: "cloud-group-empty", enabled: false)
            } catch {
                guard let self, !Task.isCancelled, host?.context.account.cloudDirectory?.contains(entry) == true else { return }
                request = nil
                // An invalid grant changes the directory itself. A read or
                // identity error can only offer a retry for this section.
                present(nil, message: Strings.HappyCloud.tryAgain, id: "cloud-group-retry")
            }
        }
    }

    private func choose(_ server: CloudFlowServer?) {
        guard let host, let home, !home.servers.isEmpty, host.context.account.cloudDirectory?.contains(entry) == true else { return }
        Analytics.shared.controlUsed(server == nil ? .serversCreate : .serversOpen, on: .servers)
        CloudScreens.driver(for: host.context).begin(from: host, entry: entry, home: home, server: server)
    }

    private func present(_ home: CloudFlowDriver.Model.Home?, message: String, id: String, enabled: Bool = true) {
        guard let host else { return }
        self.home = home
        let listed = home?.servers ?? []
        let visible = Set(listed.map(\.server.id))
        for id in Set(rows.keys).subtracting(visible) {
            rows.removeValue(forKey: id)?.removeFromSuperview()
            images[id] = nil
        }
        var buckets = [[String]](repeating: [], count: 4)
        for item in listed {
            let server = item.server
            let joined = CloudScreens.connection(to: server, context: host.context, owner: entry) != nil
            let row = rows[server.id] ?? CloudServerRow()
            if row.superview == nil { addSubview(row) }
            rows[server.id] = row
            if images[server.id] == nil || images[server.id] != .some(server.image) { picture(server, row: row) }
            row.configure(server, isHere: joined) { [weak self] in self?.choose(item) }
            row.accessibilityLabel = [entry.label, row.accessibilityLabel].compactMap { $0 }.joined(separator: ", ")
            let bucket = server.onboardingChatOpen == true ? 0 : server.isPrivate == true ? 1 : joined ? 2 : 3
            buckets[bucket].append(server.id)
        }
        order = buckets.flatMap { $0 }
        create.isHidden = listed.isEmpty
        status.isHidden = !listed.isEmpty
        status.setTitle(message, for: .normal)
        status.accessibilityLabel = "\(message), \(entry.label)"
        status.accessibilityIdentifier = id
        status.isEnabled = enabled
        status.accessibilityTraits = enabled ? .button : .staticText
        accessibilityElements = [heading, create, more, status] + order.compactMap { rows[$0] as UIView? }
        setNeedsLayout()
        host.sectionChanged()
    }

    private func picture(_ server: CloudServer, row: CloudServerRow) {
        images[server.id] = .some(server.image)
        let side = CloudServerRowLayout.Metrics.picture
        row.picture.image = ThumbHashImages.image(server.image?.thumbhash) ?? AvatarPlaceholderImages.cached(seed: server.name, side: side)
            ?? AvatarPlaceholderImages.pending(side: side)
        Task { [weak self, weak row, session = entry.session] in
            var image: UIImage?
            if let picture = server.image, let data = try? await session?.image(picture) {
                image = await Task.detached { AccountPictureImages.decode(data)?.picture as? UIImage }.value
            }
            if image == nil { image = await AvatarPlaceholderImages.image(seed: server.name, side: side) }
            guard let self, let row, rows[server.id] === row, images[server.id] == .some(server.image) else { return }
            if let image { row.picture.image = image }
        }
    }

    func layout(width: CGFloat) -> CloudAccountSectionLayout {
        CloudAccountSectionLayout(width: width, rowHeights: order.compactMap { rows[$0]?.height },
                                  showsCreate: !create.isHidden, rightToLeft: effectiveUserInterfaceLayoutDirection == .rightToLeft)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let frames = layout(width: bounds.width)
        heading.setLayoutFrame(frames.title)
        more.setLayoutFrame(frames.more)
        create.setLayoutFrame(frames.create)
        status.setLayoutFrame(frames.status)
        for (id, frame) in zip(order, frames.rows) { rows[id]?.setLayoutFrame(frame) }
    }
}
#endif
