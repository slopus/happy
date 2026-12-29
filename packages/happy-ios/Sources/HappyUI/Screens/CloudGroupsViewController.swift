#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// The landing page for all saved accounts, a card for each
/// (`CloudAccountSectionLayout`). Each section owns a read and a set of
/// server rows. Only a deliberate tap enters the connect driver. With every
/// account confirmed empty, the screen says so once under its title, then
/// the computer the QR code is on, and the cards are the accounts alone.
@MainActor
final class CloudGroupsViewController: CloudStageViewController {
    override var onboardingStep: AnalyticsEvent.OnboardingStep? { .servers }
    /// The same interval as the waitlist. A returned app checks immediately.
    static let discoveryInterval: Duration = .seconds(5)
    private var discovery: Task<Void, Never>?
    private var discovered: (CloudDirectory.Entry, CloudFlowDriver.Model.Home)?
    private(set) var sections: [CloudAccountSection] = []
    /// Every account was read and has no server.
    private var isEmpty = false
    /// The computer that shows the QR code, over what to do with it: there
    /// only while the directory is empty.
    private lazy var emptyArt = StateSceneView(scene: .tv, size: CloudDirectoryLayout.Metrics.art, play: .still, replayLabel: "")
    private var hasEmptyArt = false
    private let emptyHint = StyledLabel(style: TextStyles.startSlideBody, color: Palette.startText, alignment: .center)
    private var appeared = false
    private var serverActions: [UIBarButtonItem] = []
    private var busy = false {
        didSet { primary.isLoading = busy }
    }

    init(context: AppContext, discovered: (CloudDirectory.Entry, CloudFlowDriver.Model.Home)? = nil) {
        self.discovered = discovered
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
        emptyHint.string = Strings.CloudDirectory.scanDesktop
        emptyHint.accessibilityIdentifier = "cloud-groups-hint"
        emptyHint.isHidden = true
        content.addSubview(emptyHint)
        NotificationCenter.default.addObserver(self, selector: #selector(directoryChanged(_:)), name: CloudDirectory.didChange, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(refresh), name: UIApplication.willEnterForegroundNotification, object: nil)
        reconcile()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if appeared { refresh() }
        appeared = true
        watchEmptyDirectory()
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        discovery?.cancel()
        discovery = nil
    }

    /// A restart while Desktop is still setting up lands here. Refresh only
    /// while waiting for the first server, leaving the normal picker alone.
    private func watchEmptyDirectory() {
        guard isEmpty else { discovery?.cancel(); discovery = nil; return }
        guard discovery == nil, viewIfLoaded?.window != nil, navigationController?.topViewController === self else { return }
        discovery = Task { [weak self] in
            while !Task.isCancelled {
                do { try await Task.sleep(for: Self.discoveryInterval) } catch { return }
                guard let self else { return }
                if UIApplication.shared.applicationState == .active, !busy, presentedViewController == nil {
                    sections.forEach { $0.read(discovering: true) }
                }
            }
        }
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
            if let (source, home) = discovered, source.id == entry.id, directory.contains(source) {
                section.show(home)
            } else {
                section.read()
            }
            return section
        }
        discovered = nil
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
                    if let start = welcome as? any AssignedWelcome {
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
        show(empty: empty)
        watchEmptyDirectory()
        let actions = hasServer ? serverActions : []
        if navigationItem.rightBarButtonItems ?? [] != actions { navigationItem.rightBarButtonItems = actions }
        let copy = empty ? Strings.CloudDirectory.noServers : Strings.CloudConnect.serversMessage
        if bodyLabel.string != copy { bodyLabel.string = copy }
        relayout()
    }

    private func show(empty: Bool) {
        isEmpty = empty
        emptyHint.isHidden = !empty
        if empty, !hasEmptyArt {
            hasEmptyArt = true
            emptyArt.isUserInteractionEnabled = false
            emptyArt.accessibilityElementsHidden = true
            content.addSubview(emptyArt)
        }
        if hasEmptyArt { emptyArt.isHidden = !empty }
        for section in sections { section.isHeadingOnly = empty }
        let hint: [UIView] = empty ? [emptyHint] : []
        content.accessibilityElements = hint + sections.map { $0 as UIView }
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
            var base = WelcomeEntry.under(old)
            if base.isEmpty { group.navigationItem.leftBarButtonItem = old.first?.navigationItem.leftBarButtonItem }
            base.append(group)
            navigation.setViewControllers(base, animated: true)
        }
    }

    private func layout(width: CGFloat) -> CloudDirectoryLayout {
        CloudDirectoryLayout(width: width, hint: isEmpty ? emptyHint.measurable : nil, sections: sections.map { $0.layout(width: width).height })
    }

    override func contentHeight(width: CGFloat) -> CGFloat { layout(width: width).height }
    override func steadyContentHeight(width: CGFloat) -> CGFloat { 0 }
    override func layoutContent() {
        let frames = layout(width: content.bounds.width)
        if isEmpty {
            emptyArt.setLayoutFrame(frames.art)
            emptyHint.setLayoutFrame(frames.hint)
        }
        for (section, frame) in zip(sections, frames.sections) { section.setLayoutFrame(frame) }
    }
}

/// Scoped by account and revision. Its server and image dictionaries are
/// local to this section, even when another member has the same server.
/// One glass card: the owner and its controls, then its servers.
@MainActor
final class CloudAccountSection: UIView {
    private weak var host: CloudGroupsViewController?
    let entry: CloudDirectory.Entry
    /// Words here have room to wrap, so they grow further than a row's
    /// beside a pill (`CloudStageLayout.Metrics.pillTextMaxScale`), and no
    /// further than keeps the screen's title the largest.
    static let textMaxScale: CGFloat = 1.6
    static let nameStyle = TextStyle(.semiBold, size: 17, lineHeight: 22, maxScale: textMaxScale)
    static let detailStyle = TextStyle(.regular, size: 15, lineHeight: 20, maxScale: textMaxScale)
    private let glass = UIVisualEffectView(effect: UIBlurEffect(style: .systemThinMaterial))
    private let heading = StyledLabel(style: nameStyle, color: Palette.startText)
    /// The account's email under its handle: which of two alike this is.
    private let detail = StyledLabel(style: detailStyle, color: Palette.startTextSecondary)
    /// Why the account's servers aren't here.
    private let note = StyledLabel(style: detailStyle, color: Palette.startTextSecondary)
    private var separators: [UIView] = []
    /// The directory is empty and the screen says so: the owner and its ⋯.
    var isHeadingOnly = false {
        didSet {
            guard isHeadingOnly != oldValue else { return }
            showStatus()
            setNeedsLayout()
        }
    }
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
        clipsToBounds = true
        layer.cornerRadius = CloudAccountSectionLayout.Metrics.radius
        layer.cornerCurve = .continuous
        glass.isUserInteractionEnabled = false
        heading.string = entry.label
        heading.accessibilityTraits = .header
        heading.accessibilityIdentifier = "cloud-account-heading"
        detail.string = entry.detail ?? ""
        detail.accessibilityIdentifier = "cloud-account-detail"
        note.accessibilityIdentifier = "cloud-group-problem"
        create.tintColor = StartViewController.Colors.text
        create.setImage(UIImage(systemName: "plus"), for: .normal)
        create.accessibilityIdentifier = "cloud-group-create"
        create.accessibilityLabel = "\(Strings.CloudConnect.createServer), \(entry.label)"
        create.addAction(UIAction { [weak self] _ in self?.choose(nil) }, for: .touchUpInside)
        more.tintColor = StartViewController.Colors.text
        more.setImage(UIImage(systemName: "ellipsis"), for: .normal)
        more.accessibilityLabel = "\(Strings.Start.more), \(entry.label)"
        more.accessibilityIdentifier = "cloud-group-actions"
        more.showsMenuAsPrimaryAction = true
        more.menu = UIMenu(title: entry.label, children: [CloudAccountMenu.removal(entry, context: host.context, from: host)])
        status.contentHorizontalAlignment = .leading
        status.configurationUpdateHandler = { button in
            // Said rather than offered (loading, no servers), it is a line
            // of the card's words, never a dimmed button.
            let action = button.isEnabled
            let scale = button.traitCollection.textEnvironment?.scale
            let style = action ? CloudAccountSection.nameStyle : CloudAccountSection.detailStyle
            let drawn = scale.map { style.scaled($0) } ?? style
            let color = UIColor(action ? Palette.startText : Palette.startTextSecondary)
            button.configuration?.baseForegroundColor = color
            button.configuration?.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer {
                var attributes = $0
                attributes.font = drawn.font
                attributes.foregroundColor = color
                return attributes
            }
            button.alpha = button.isHighlighted ? 0.5 : 1
        }
        status.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            if self.entry.session == nil { self.host?.signIn() }
            else if home == nil { read() }
        }, for: .touchUpInside)
        registerForTraitChanges(UIView.textSizeTraits) { (section: Self, _: UITraitCollection) in
            section.status.setNeedsUpdateConfiguration()
            section.host?.relayout()
        }
        for item in [glass, heading, detail, note, create, more, status] as [UIView] { addSubview(item) }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func cancel() { request?.cancel(); request = nil }

    /// The computer prompt and the directory accept the same account and
    /// server identities. Pass that first usable list through without a second GET.
    static func load(_ session: CloudAccount, for entry: CloudDirectory.Entry) async throws -> CloudFlowDriver.Model.Home {
        let result = try await CloudScreens.inTime(HappyCloud.name) { try await session.home() }
        guard result.account?.id == entry.me.id else { throw CloudAccountError.invalidResponse }
        var seen = Set<String>()
        let list = result.servers.filter { !$0.id.isEmpty && $0.origin != nil && seen.insert($0.id).inserted }.map { CloudFlowServer($0) }
        return CloudFlowDriver.Model.Home(waitlist: result.serverWaitlist ?? false, servers: list,
            chat: result.onboardingChat ?? false, chats: list.filter { $0.server.onboardingChatOpen == true }, account: result.account)
    }

    func show(_ home: CloudFlowDriver.Model.Home) {
        present(home, message: Strings.CloudDirectory.noServers, id: "cloud-group-empty", enabled: false)
    }

    func read(discovering: Bool = false) {
        guard request == nil else { return }
        guard let session = entry.session else { return present(nil, message: Strings.ServerSignIn.signInAgain, id: "cloud-group-sign-in") }
        if home == nil { present(nil, message: Strings.CloudMetadata.loading, id: "cloud-group-loading", enabled: false) }
        request = Task { [weak self, entry] in
            do {
                let home = try await Self.load(session, for: entry)
                guard let self, !Task.isCancelled, let host, host.context.account.cloudDirectory?.contains(entry) == true else { return }
                request = nil
                if discovering, home.servers.isEmpty { return }
                show(home)
            } catch {
                guard let self, !Task.isCancelled, host?.context.account.cloudDirectory?.contains(entry) == true else { return }
                request = nil
                // Keep the confirmed empty state on a failed background check.
                // Otherwise one transient failure would stop discovery forever.
                if discovering { return }
                // An invalid grant changes the directory itself. A read or
                // identity error can only offer a retry for this section.
                present(nil, message: Strings.HappyCloud.tryAgain, id: "cloud-group-retry", problem: Strings.HappyCloud.failure(error))
            }
        }
    }

    private func choose(_ server: CloudFlowServer?) {
        guard let host, let home, !home.servers.isEmpty, host.context.account.cloudDirectory?.contains(entry) == true else { return }
        Analytics.shared.controlUsed(server == nil ? .serversCreate : .serversOpen, on: .servers)
        CloudScreens.driver(for: host.context).begin(from: host, entry: entry, home: home, server: server)
    }

    private func present(_ home: CloudFlowDriver.Model.Home?, message: String, id: String, enabled: Bool = true, problem: String = "") {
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
            row.isGrouped = true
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
        note.string = problem
        var look = UIButton.Configuration.plain()
        look.title = message
        look.titleLineBreakMode = .byTruncatingTail
        look.image = enabled ? UIImage(systemName: entry.session == nil ? "person.badge.key" : "arrow.clockwise") : nil
        look.preferredSymbolConfigurationForImage = .init(textStyle: .subheadline)
        look.showsActivityIndicator = home == nil && !enabled
        look.imagePadding = 8
        look.contentInsets = .init(top: 0, leading: CloudAccountSectionLayout.Metrics.padding, bottom: 0, trailing: CloudAccountSectionLayout.Metrics.padding)
        status.configuration = look
        status.accessibilityLabel = "\(message), \(entry.label)"
        status.accessibilityIdentifier = id
        status.isEnabled = enabled
        status.accessibilityTraits = enabled ? .button : .staticText
        // From one state to another as off as it was, UIKit asks for no
        // update, and would draw the new words dimmed.
        status.setNeedsUpdateConfiguration()
        showStatus()
        setNeedsLayout()
        host.sectionChanged()
    }

    /// What shows under the owner: its servers, or its state unless the
    /// screen says it for every account. VoiceOver still hears it here.
    private func showStatus() {
        status.isHidden = !order.isEmpty || isHeadingOnly
        note.isHidden = status.isHidden || note.string.isEmpty
        detail.isHidden = detail.string.isEmpty
        heading.accessibilityValue = isHeadingOnly ? Strings.CloudDirectory.noServers : nil
        accessibilityElements = ([heading, detail, create, more, note, status] as [UIView]).filter { !$0.isHidden } + order.compactMap { rows[$0] as UIView? }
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
        CloudAccountSectionLayout(width: width, title: heading.measurable, detail: detail.isHidden ? nil : detail.measurable,
                                  rowHeights: order.compactMap { rows[$0]?.height(width: width) },
                                  note: note.isHidden ? nil : note.measurable, status: status.isHidden ? nil : status.intrinsicContentSize.height,
                                  showsCreate: !create.isHidden, hairline: hairline, rightToLeft: effectiveUserInterfaceLayoutDirection == .rightToLeft)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let frames = layout(width: bounds.width)
        glass.setLayoutFrame(bounds)
        heading.setLayoutFrame(frames.title)
        detail.setLayoutFrame(frames.detail)
        more.setLayoutFrame(frames.more)
        create.setLayoutFrame(frames.create)
        note.setLayoutFrame(frames.note)
        status.setLayoutFrame(frames.status)
        for (id, frame) in zip(order, frames.rows) { rows[id]?.setLayoutFrame(frame) }
        while separators.count > frames.separators.count { separators.removeLast().removeFromSuperview() }
        while separators.count < frames.separators.count {
            let line = UIView()
            line.backgroundColor = StartViewController.Colors.text.withAlphaComponent(0.2)
            line.isUserInteractionEnabled = false
            // Over the rows, whose pressed ground runs under it.
            line.layer.zPosition = 1
            addSubview(line)
            separators.append(line)
        }
        for (line, frame) in zip(separators, frames.separators) { line.setLayoutFrame(frame) }
    }
}
#endif
