#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// Your servers, the other path: what signing in opens, and Connect's
/// second button once an account is signed in. A card for each account
/// (`CloudAccountSection`), whose servers open with one tap, over Create a
/// server. The button never moves; while no account has a server it is the
/// screen's main action, filled.
///
/// Only a tap opens or makes a server, through the connect flow
/// (`CloudFlowDriver`), whose steps go over this screen. While every
/// account's list is empty they are read again every `discoveryInterval`,
/// so a server Happy Desktop is making shows up here by itself. Signing out
/// of the last account goes to Connect.
final class ServersViewController: CloudFullscreenViewController, AccountAddingFlow {
    let context: AppContext
    private(set) var sections: [CloudAccountSection] = []

    /// Every account's list was read and has no server. One on its way,
    /// failed, or whose session is over never looks like it.
    var isEmpty: Bool { !sections.isEmpty && sections.allSatisfy { $0.home?.servers.isEmpty == true } }

    /// As often as the waitlist asks. A returned app checks immediately.
    static var discoveryInterval: Duration = .seconds(5)
    private var discovery: Task<Void, Never>?
    private var appeared = false

    private let scroll = FadingScrollView()
    private let reference = StartViewController.Reference()
    private let titleLabel = StartGalleryView.titleLabel(Strings.CloudConnect.serversTitle)
    private let message = StartGalleryView.bodyLabel(Strings.CloudConnect.serversMessage)
    let create = RoundButton(title: Strings.CloudConnect.createServer)
    private lazy var more = StartMenu.button(context: context, from: self, identifier: "servers-more", isBusy: { [weak self] in self?.busy == true },
                                             accounts: { [weak self] in self?.accountItems() ?? [] }) { [weak self] in self?.busy = $0 }
    private var busy = false {
        didSet {
            create.isLoading = busy
            more.isEnabled = !busy
        }
    }

    /// A list read before this was made, for its account's card.
    private var known: (entry: CloudDirectory.Entry, home: CloudFlowDriver.Model.Home)?

    /// The frames last applied; a test reads them.
    private(set) var layout: ServersLayout?

    override var onboardingStep: AnalyticsEvent.OnboardingStep? { .servers }

    init(context: AppContext, known: (entry: CloudDirectory.Entry, home: CloudFlowDriver.Model.Home)? = nil) {
        self.context = context
        self.known = known
        super.init(nibName: nil, bundle: nil)
        followsTextSize()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "servers"
        navigationItem.rightBarButtonItem = more
        view.addSubview(scroll)
        titleLabel.accessibilityIdentifier = "servers-title"
        scroll.addSubview(titleLabel)
        scroll.addSubview(message)
        create.accessibilityIdentifier = "servers-create"
        create.onTap = { [weak self] in self?.creators.first?.open(nil) }
        view.addSubview(create)
        reference.install(in: view)
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(directoryChanged(_:)), name: CloudDirectory.didChange, object: nil)
        center.addObserver(self, selector: #selector(refresh), name: UIApplication.willEnterForegroundNotification, object: nil)
        reconcile()
    }

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .portraitOnPhone }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        turnsUprightOnPhone()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if appeared { refresh() }
        appeared = true
        // The last account signed out on a step over it.
        if !context.account.isSignedInToCloud { return Self.takePlace(of: self, context: context) }
        watch()
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        discovery?.cancel()
        discovery = nil
    }

    // MARK: The accounts

    private var isOnTop: Bool { navigationController == nil || navigationController?.topViewController === self }

    @objc private func directoryChanged(_ notification: Notification) {
        guard let directory = notification.object as? CloudDirectory, directory === context.account.cloudDirectory else { return }
        // The last account signed out: to Connect.
        if directory.entries.isEmpty, isOnTop { return Self.takePlace(of: self, context: context) }
        reconcile()
    }

    @objc private func refresh() {
        guard isOnTop else { return }
        for section in sections { section.read() }
    }

    /// Reuse only a section whose session is still current. In particular
    /// a second sign-in to the same directory ID replaces the entire section.
    private func reconcile() {
        guard let directory = context.account.cloudDirectory else { return }
        let current = sections.filter { directory.contains($0.entry) }
        for old in sections where !directory.contains(old.entry) {
            old.cancel()
            old.removeFromSuperview()
        }
        sections = directory.entries.map { entry in
            if let section = current.first(where: { $0.entry.id == entry.id }) { return section }
            let section = CloudAccountSection(entry: entry, host: self)
            scroll.addSubview(section)
            return section
        }
        if let known { sections.first { $0.entry.id == known.entry.id }?.show(known.home) }
        known = nil
        // Under a sign-in, its own read comes with it (`takePlace`).
        if isOnTop { for section in sections where !section.isKnown { section.read() } }
        sectionChanged()
    }

    /// A section read its list, or its account's session ended.
    func sectionChanged() {
        message.isHidden = isEmpty
        create.glass = isEmpty ? nil : .regular
        create.label.color = isEmpty ? Palette.roundButtonText : Palette.startText
        create.isEnabled = !creators.isEmpty
        // With several accounts, asked which.
        create.menu = sections.count < 2 ? nil : { [weak self] in
            UIMenu(children: (self?.creators ?? []).map { section in
                UIAction(title: section.entry.label, subtitle: section.entry.detail, image: UIImage(systemName: "person.circle")) { [weak section] _ in section?.open(nil) }
            })
        }
        view.setNeedsLayout()
        watch()
    }

    /// Only an account whose list was read says how it makes a server.
    private var creators: [CloudAccountSection] { sections.filter { $0.home != nil && $0.entry.session != nil } }

    /// ⋯'s Add account; each account's Sign out is on its card.
    func accountItems() -> [UIMenuElement] {
        let add = UIAction(title: Strings.CloudDirectory.addAccount, image: UIImage(systemName: "person.badge.plus")) { [weak self] _ in self?.signIn() }
        add.accessibilityIdentifier = "cloud-account-add"
        return [add]
    }

    /// While no account has a server, look for the first: Happy Desktop
    /// may still be making it. A list with servers is left alone.
    private func watch() {
        guard isEmpty, viewIfLoaded?.window != nil, isOnTop else {
            discovery?.cancel()
            discovery = nil
            return
        }
        guard discovery == nil else { return }
        discovery = Task { [weak self] in
            while !Task.isCancelled {
                do { try await Task.sleep(for: Self.discoveryInterval) } catch { return }
                guard let self else { return }
                if UIApplication.shared.applicationState == .active, !busy, presentedViewController == nil { refresh() }
            }
        }
    }

    // MARK: Its ways on

    /// One more account, or, `again`, one whose session ended.
    func signIn(again: Bool = false) {
        guard !busy else { return }
        AccountAdding.signIn(context: context, from: self, again: again)
    }

    /// A server of `entry`'s, or a new one (nil), through the connect flow.
    func open(_ server: CloudFlowServer?, of entry: CloudDirectory.Entry, home: CloudFlowDriver.Model.Home) {
        guard !busy, context.account.cloudDirectory?.contains(entry) == true else { return }
        Analytics.shared.controlUsed(server == nil ? .serversCreate : .serversOpen, on: .servers)
        CloudScreens.driver(for: context).begin(from: self, entry: entry, home: home, server: server)
    }

    /// What a flow it began knows of `owner`'s servers.
    func show(_ home: CloudFlowDriver.Model.Home, of owner: CloudAccount) {
        sections.first { $0.entry.session === owner }?.show(home)
    }

    // MARK: Being where a flow ends

    /// The Your servers a flow in `stack` goes back to, if there is one.
    static func home(in stack: [UIViewController]) -> ServersViewController? {
        stack.lazy.compactMap { $0 as? ServersViewController }.last
    }

    /// Your servers in the place of `controller` and the Happy Cloud steps
    /// under it: the one they came from, else a new one over what they were
    /// on. With nobody signed in, Connect. `read`: a list just read, so what
    /// it says is there as the screen comes in. `signingIn`: with the
    /// sign-in over it.
    static func takePlace(of controller: UIViewController, context: AppContext, read: (entry: CloudDirectory.Entry, home: CloudFlowDriver.Model.Home)? = nil,
                          signingIn: Bool = false) {
        guard let navigation = controller.navigationController else { return }
        CloudScreens.whenStill(navigation) {
            guard navigation.viewControllers.contains(controller), CloudScreens.isShown(controller) else { return }
            CloudScreens.driver(for: context).offScreen()
            navigation.view.window?.endEditing(true)
            var stack = Array(navigation.viewControllers.prefix { !($0 is CloudFlowScreen) && !($0 is ServersViewController) })
            if context.account.isSignedInToCloud {
                if stack.last is StartViewController { stack.append(ConnectViewController(context: context)) }
                let servers = home(in: navigation.viewControllers) ?? ServersViewController(context: context, known: read)
                servers.loadViewIfNeeded()
                for section in servers.sections {
                    if let read, section.entry.id == read.entry.id { section.show(read.home) } else if !section.isKnown { section.read() }
                }
                stack.append(servers)
            } else if !(stack.last is ConnectViewController) {
                stack.append(ConnectViewController(context: context))
            }
            if signingIn { stack.append(CloudWelcomeViewController(context: context)) }
            CloudScreens.put(stack, on: navigation)
        }
    }

    // MARK: Layout

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let size = view.bounds.size
        let bar = navigationController?.navigationBar
        let safeArea = reference.safeArea(in: view, bar: bar)
        let column = ServersLayout.column(size: size, safeArea: safeArea)
        let layout = ServersLayout(size: size, safeArea: safeArea, barBottom: view.safeAreaInsets.top, start: reference.layout(in: view, bar: bar),
                                   title: titleLabel.measurable, message: message.isHidden ? nil : message.measurable, cards: sections.map { $0.layout(width: column).height })
        self.layout = layout
        scroll.setLayoutFrame(view.bounds)
        scroll.contentSize = CGSize(width: size.width, height: layout.contentHeight)
        scroll.fade = layout.fade
        create.setLayoutFrame(layout.button)
        titleLabel.setLayoutFrame(layout.title)
        message.setLayoutFrame(layout.message)
        for (section, frame) in zip(sections, layout.cards) { section.setLayoutFrame(frame) }
    }
}
#endif
