#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// Your servers: where someone signed in goes while any of their accounts
/// has a server (`Landing`). A card for each account
/// (`CloudAccountSection`), whose servers open with one tap, over two ways
/// to one more:
///
///     Create from computer         Open Happy on your computer (`ConnectViewController`)
///     Create from this phone       the setup chat
///
/// Neither button ever changes its words, its look or its place.
///
/// Only a tap opens or makes a server, through the connect flow
/// (`CloudFlowDriver`), whose steps go over this screen. It comes in with
/// the lists already read (`lists`). One that couldn't be read says so and
/// is asked for again where it is; what comes back never leaves the screen.
/// While every list is empty they are read again every
/// `discoveryInterval`, so a server Happy Desktop is making shows up here
/// by itself.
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
    let primary = RoundButton(title: Strings.CloudConnect.createOnDesktop)
    let secondary = RoundButton(title: ServersViewController.createHere)
    /// "this phone", or "this device" on an iPad.
    static var createHere: String { Strings.CloudConnect.createHere(isPad: UIDevice.current.userInterfaceIdiom == .pad) }
    private lazy var more = StartMenu.button(context: context, from: self, identifier: "servers-more", isBusy: { [weak self] in self?.busy == true },
                                             accounts: { [weak self] in self?.accountItems() ?? [] }) { [weak self] in self?.busy = $0 }
    /// A code or link is being answered.
    private var busy = false {
        didSet { updateBusy() }
    }
    /// Create from this phone reads a list its card doesn't have.
    private var creating = false {
        didSet { updateBusy() }
    }

    /// The lists read before this was made.
    private var lists: Landing.Lists

    /// The frames last applied; a test reads them.
    private(set) var layout: ServersLayout?

    override var onboardingStep: AnalyticsEvent.OnboardingStep? { .servers }

    init(context: AppContext, lists: Landing.Lists = Landing.Lists()) {
        self.context = context
        self.lists = lists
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
        primary.accessibilityIdentifier = "servers-create-desktop"
        primary.onTap = { [weak self] in self?.createOnDesktop() }
        secondary.accessibilityIdentifier = "servers-create-here"
        secondary.glass = .regular
        secondary.label.color = Palette.startText
        secondary.spinner.color = UIColor(Palette.startText)
        secondary.onTap = { [weak self] in
            guard let self, let section = sections.first else { return }
            createHere(section)
        }
        view.addSubview(primary)
        view.addSubview(secondary)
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
        // Under a sign-in until now: nothing was read for it.
        for section in sections where !section.isKnown { section.read() }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        // The last account signed out on a step over it.
        if !context.account.isSignedInToCloud { return Landing.go(from: self, context: context, lists: read) }
        if appeared { refresh() }
        appeared = true
        watch()
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        discovery?.cancel()
        discovery = nil
    }

    private func updateBusy() {
        primary.isEnabled = !busy && !creating
        secondary.isLoading = busy || creating
        more.isEnabled = !busy && !creating
    }

    // MARK: The accounts

    private var isOnTop: Bool { navigationController == nil || navigationController?.topViewController === self }

    /// What the cards know now.
    private var read: Landing.Lists {
        Landing.Lists(answers: sections.compactMap { section in section.home.map { (section.entry, .success($0)) } })
    }

    @objc private func directoryChanged(_ notification: Notification) {
        guard let directory = notification.object as? CloudDirectory, directory === context.account.cloudDirectory else { return }
        // Someone signed out here: where the accounts left, if any, belong.
        let signedOut = sections.contains { section in !directory.entries.contains { $0.id == section.entry.id } }
        let lists = Landing.Lists(answers: read.answers.filter { directory.contains($0.entry) })
        if signedOut, isOnTop, Landing.place(context, lists) != .servers { return Landing.go(from: self, context: context, lists: lists) }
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
        for section in sections {
            // A list its card has already is worth more than a failure to read it again.
            if let answer = lists.answer(section.entry), section.home == nil || (try? answer.get()) != nil { section.show(answer) }
        }
        lists = Landing.Lists()
        // Under a sign-in, its own read comes with it (`Landing`).
        if isOnTop { for section in sections where !section.isKnown { section.read() } }
        sectionChanged()
    }

    /// What was just read, for the screen a sign-in or a link comes back to.
    func show(_ lists: Landing.Lists) {
        self.lists = lists
        if isViewLoaded { reconcile() }
    }

    /// A section read its list, or its account's session ended.
    func sectionChanged() {
        message.isHidden = isEmpty
        // With several accounts, asked which.
        secondary.menu = sections.count < 2 ? nil : { [weak self] in
            UIMenu(children: (self?.sections ?? []).filter { $0.entry.session != nil }.map { section in
                section.entry.choice { [weak self, weak section] in section.map { self?.createHere($0) } }
            })
        }
        view.setNeedsLayout()
        watch()
    }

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
        guard !busy, !creating else { return }
        AccountAdding.signIn(context: context, from: self, again: again)
    }

    /// Open Happy on your computer, over this.
    private func createOnDesktop() {
        guard !busy, !creating else { return }
        Analytics.shared.controlUsed(.open, on: .servers, target: .step(.installDesktop))
        navigationController?.pushViewController(ConnectViewController(context: context, known: read.servers), animated: true)
    }

    /// The setup chat, for `section`'s account; its list is read first where its card has none.
    private func createHere(_ section: CloudAccountSection) {
        guard !busy, !creating else { return }
        if section.home != nil { return section.open(nil) }
        guard let session = section.entry.session else { return signIn(again: true) }
        creating = true
        Task {
            defer { creating = false }
            do {
                let home = try await CloudAccountSection.load(session, for: section.entry, within: Landing.spinning)
                guard isOnTop, context.account.cloudDirectory?.contains(section.entry) == true else { return }
                section.show(home)
                begin(nil, of: section.entry, home: home)
                await CloudScreens.gone(self)
            } catch {
                warn(Strings.HappyCloud.failure(error))
            }
        }
    }

    /// A server of `entry`'s, or a new one (nil), through the connect flow.
    func open(_ server: CloudFlowServer?, of entry: CloudDirectory.Entry, home: CloudFlowDriver.Model.Home) {
        guard !busy, !creating, context.account.cloudDirectory?.contains(entry) == true else { return }
        begin(server, of: entry, home: home)
    }

    private func begin(_ server: CloudFlowServer?, of entry: CloudDirectory.Entry, home: CloudFlowDriver.Model.Home) {
        Analytics.shared.controlUsed(server == nil ? .serversCreate : .serversOpen, on: .servers)
        CloudScreens.driver(for: context).begin(from: self, entry: entry, home: home, server: server)
    }

    /// What a flow it began knows of `owner`'s servers.
    func show(_ home: CloudFlowDriver.Model.Home, of owner: CloudAccount) {
        loadViewIfNeeded()
        sections.first { $0.entry.session === owner }?.show(home)
    }

    /// The Your servers a flow in `stack` goes back to, if there is one.
    static func home(in stack: [UIViewController]) -> ServersViewController? {
        stack.lazy.compactMap { $0 as? ServersViewController }.last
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
        primary.setLayoutFrame(layout.primary)
        secondary.setLayoutFrame(layout.secondary)
        titleLabel.setLayoutFrame(layout.title)
        message.setLayoutFrame(layout.message)
        for (section, frame) in zip(sections, layout.cards) { section.setLayoutFrame(frame) }
    }
}
#endif
