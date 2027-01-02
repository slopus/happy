#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// The New Tab page, which compose opens: one plain list of what to start
/// or go to, each row opening its own screen over this one, and nothing
/// typed or picked here. Thread, first, opens new work (`NewWork`); Channel
/// and DM, their pickers (`MessagingPickerViewController`); the rest, the
/// places of Go to. Nothing is made, here or on the server, by opening it.
/// Document and Todo list make one as they are tapped, its title to type.
///
/// It is a step on the way (`ComposeStep`): what it leads to takes its
/// place in the stack, so Back from there goes where compose was opened.
final class NewTabViewController: UIViewController, ComposeStep {
    enum Option: Hashable {
        case thread, channel, dm
        /// A task with content, of a kind the server makes.
        case content(ServerDocument.Kind)
        case spaces, plugins, automations, widgets, artifacts, inbox, activity, handbook, memory, files, quests

        /// The page's rows: what to start, what to make, then the places;
        /// Quests only where the server has them, and Inbox where no drawer
        /// lists it.
        static func all(_ kinds: [ServerDocument.Kind], inbox: Bool, quests: Bool) -> [Option] {
            [.thread, .channel, .dm] + kinds.map(Option.content)
                + [.spaces, .plugins, .automations, .widgets, .artifacts] + (inbox ? [.inbox] : []) + [.activity, .handbook, .memory, .files] + (quests ? [.quests] : [])
        }
    }

    private let session: Session
    private let scroll = NewTabScrollView()
    private var options: [Option] = []
    private var rows: [NewTabRow] = []
    private var messaging: MessagingLibrary.State
    private var following: Task<Void, Never>?
    private var homeWatch: Watch?
    private var snapshotWatch: Watch?
    private var accessWatch: Watch?
    /// New work is on its way: a second tap opens nothing more.
    private var opening = false
    /// Inbox is among the rows, above Activity. Settled before the page is
    /// seen and kept while it is, as it would push the rows under it: a
    /// server's late answer shows the next time, and a window made narrower
    /// or wider settles it again.
    private var offersInbox = false
    private var inboxBeside: Bool?

    init(session: Session) {
        self.session = session
        // As it is known now, so the first frame is the page as it stays.
        messaging = session.engine.messaging.latest
        super.init(nibName: nil, bundle: nil)
        // Named for Back's menu and VoiceOver; the bar shows no title (Steve).
        title = Strings.newWork
        navigationItem.titleView = UIView()
        navigationItem.largeTitleDisplayMode = .never
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    deinit { following?.cancel() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(Palette.surface)
        view.accessibilityIdentifier = "new-tab"
        scroll.alwaysBounceVertical = true
        scroll.accessibilityIdentifier = "new-tab-list"
        view.addSubview(scroll)
        HeaderBar.edge(scroll, in: self)
        showRows()
        homeWatch = session.watchHome { [weak self] _ in self?.showAvailable() }
        snapshotWatch = session.watch { [weak self] _ in self?.showAvailable() }
        accessWatch = session.watchAccess { [weak self] in self?.showAvailable() }
        let library = session.engine.messaging
        following = Task { [weak self] in
            for await state in await library.states() {
                guard let self else { return }
                messaging = state
                showAvailable()
            }
        }
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (self: Self, _) in self.view.setNeedsLayout() }
        showAvailable()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        opening = false
        inboxBeside = isBeside
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        inboxBeside = nil
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        // A window made narrower has the drawer, and one made wider loses it.
        showAvailable()
        scroll.frame = view.bounds
        // In the screen's middle beside an open Duo's side bar too, as the
        // conversation a row opens is.
        let sides = ChatScreenLayout.sides(size: view.bounds.size, safeArea: LayoutInsets(view.safeAreaInsets))
        let layout = NewTabLayout(width: view.bounds.width, sides: sides,
                                  rowHeight: NewTabRow.height(at: TextEnvironment(traitCollection).scale), count: rows.count)
        for (row, frame) in zip(rows, layout.rows) { row.setLayoutFrame(frame) }
        // The rows keep clear of the safe area's sides themselves.
        let content = CGSize(width: scroll.bounds.width, height: layout.contentHeight)
        if scroll.contentSize != content { scroll.contentSize = content }
    }

    // MARK: What there is

    /// The rows there are; one already here stays as it is.
    private func showRows() {
        let beside = isBeside
        if inboxBeside != beside {
            offersInbox = beside && session.home.allRows.contains { $0.targetKind == "inbox" }
            if inboxBeside != nil { inboxBeside = beside }
        }
        let next = Option.all(session.home.documents?.kinds ?? [], inbox: offersInbox, quests: session.home.questsOn)
        guard next != options else { return }
        let old = Dictionary(uniqueKeysWithValues: zip(options, rows))
        for (option, row) in old where !next.contains(option) { row.removeFromSuperview() }
        options = next
        rows = next.map { old[$0] ?? row($0) }
        view.setNeedsLayout()
    }

    private func row(_ option: Option) -> NewTabRow {
        let row = NewTabRow(name: option.name, detail: option.detail, scene: option.scene)
        row.accessibilityIdentifier = option.identifier
        row.addAction(UIAction { [weak self, weak row] _ in
            row?.play()
            self?.open(option)
        }, for: .touchUpInside)
        scroll.addSubview(row)
        return row
    }

    /// What this server has: a row it hasn't is dimmed and can't be tapped.
    private func showAvailable() {
        showRows()
        let kinds = Set(session.home.allRows.compactMap(\.targetKind))
        for (row, option) in zip(rows, options) {
            let has = switch option {
            case .thread: session.gate.allows(.contentWrite)
            case .channel, .dm: messaging.loaded && messaging.available
            case .content: session.gate.allows(.contentWrite)
            case .spaces: session.snapshot.references.servesSpaces
            case .plugins: kinds.contains("plugins")
            case .automations: kinds.contains("automations")
            case .widgets: kinds.contains(WidgetRows.placeKind)
            case .artifacts: kinds.contains("artifacts")
            case .inbox: true
            case .activity: kinds.contains("feed")
            case .handbook: kinds.contains("handbook")
            case .memory: kinds.contains("memory")
            case .files: kinds.contains("files")
            case .quests: kinds.contains(Quest.pageKind)
            }
            if row.isEnabled != has { row.isEnabled = has }
        }
        showUnread()
    }

    /// There is no drawer: beside an iPad's sidebar, which by default lists
    /// no places.
    private var isBeside: Bool { ShellViewController.over(self)?.isExpanded == true }

    /// Inbox's and Activity's counts, as the drawer's rows have them, where
    /// there is no drawer.
    private func showUnread() {
        let beside = isBeside
        for (option, kind) in [(Option.inbox, "inbox"), (.activity, "feed")] {
            guard let index = options.firstIndex(of: option) else { continue }
            rows[index].holdsCount = beside
            rows[index].count = beside ? session.home.allRows.first { $0.targetKind == kind }?.count : nil
        }
    }

    // MARK: Opening

    func open(_ option: Option) {
        guard !opening, let navigation = navigationController, navigation.topViewController === self, navigation.transitionCoordinator == nil else { return }
        switch option {
        case .thread: openThread(on: navigation)
        case .channel: navigation.pushViewController(MessagingPickerViewController(session: session, kind: .channel), animated: true)
        case .dm: navigation.pushViewController(MessagingPickerViewController(session: session, kind: .dm), animated: true)
        case .content(let kind): make(kind)
        case .spaces: go(to: ArtifactsViewController(session: session, opensOnSpaces: true))
        case .plugins: go(to: PluginsViewController(session: session))
        case .automations: go(to: AutomationsViewController(session: session))
        case .widgets: go(to: WidgetsViewController(session: session))
        case .artifacts: go(to: ArtifactsViewController(session: session))
        case .inbox: go(to: InboxViewController(session: session))
        case .activity: go(to: FeedViewController(session: session))
        case .handbook: go(to: HandbookViewController(session: session))
        case .memory: go(to: MemoryViewController(session: session))
        case .files: go(to: FilesViewController(session: session))
        case .quests: go(to: QuestsViewController(session: session))
        }
    }

    private func make(_ kind: ServerDocument.Kind) {
        opening = true
        Haptics.play(.newWork)
        ServerDocumentScreens.create(kind, session: session, on: self) { [weak self] screen in
            guard let self, navigationController?.topViewController === self else { return }
            go(to: screen)
        } done: { [weak self] in self?.opening = false }
    }

    private func go(to place: UIViewController) {
        ComposeNavigation.replace(self, with: place)
    }

    /// New work, over the page: Back from it, before its first message,
    /// comes back here.
    private func openThread(on navigation: UINavigationController) {
        opening = true
        let session = session
        Task { @MainActor [weak self] in
            let chat = await NewWork.chat(session, task: session.store.newTask(drafts: session.drafts), keyboard: true)
            guard let self, navigation.topViewController === self else {
                self?.opening = false
                return
            }
            Haptics.play(.newWork)
            NewWork.push(chat, on: navigation)
        }
    }
}

extension NewTabViewController {
    /// Every row's animated emoji, read ahead at launch (`AnimatedSceneView.preloadNewWork`).
    nonisolated static var scenes: [StateScene] { Option.all(ServerDocument.Kind.allCases.filter(\.isMade), inbox: true, quests: true).map(\.scene) }
}

extension NewTabViewController.Option {
    var identifier: String {
        switch self {
        case .thread, .channel, .dm: "new-tab-\(self)"
        case .content(let kind): "new-tab-\(kind.rawValue)"
        default: "new-tab-go-\(self)"
        }
    }

    /// The app's own animated emoji, as Android and desktop show them.
    var scene: StateScene {
        switch self {
        case .thread: .robot
        case .channel: .mirrorBall
        case .dm: .openHands
        case .content(let kind): kind.scene
        case .spaces: .magicWand
        case .plugins: .sparkles
        case .automations: .owl
        case .widgets: .tickets
        case .artifacts: .cloudVariation
        // Document's 📝, until Inbox has a 📬 of its own: this line and its file.
        case .inbox: .memo
        case .activity: .llama
        case .handbook: .wand
        case .memory: .alienMonster
        case .files: .closedLock
        case .quests: .tv
        }
    }

    @MainActor var name: String {
        switch self {
        case .thread: Strings.NewTab.thread
        case .channel: Strings.NewTab.channel
        case .dm: Strings.NewTab.dm
        case .content(let kind): kind.label
        case .spaces: Strings.NewTab.spaces
        case .plugins: Strings.NewTab.plugins
        case .automations: Strings.NewTab.automations
        case .widgets: Strings.NewTab.widgets
        case .artifacts: Strings.NewTab.artifacts
        case .inbox: Strings.NewTab.inbox
        case .activity: Strings.NewTab.activity
        case .handbook: Strings.Handbook.title
        case .memory: Strings.Memory.title
        case .files: Strings.Files.title
        case .quests: Strings.Quests.title
        }
    }

    @MainActor var detail: String {
        switch self {
        case .thread: Strings.NewTab.threadDetail
        case .channel: Strings.NewTab.channelDetail
        case .dm: Strings.NewTab.dmDetail
        case .content(let kind): kind.screen.detail
        case .spaces: Strings.NewTab.spacesDetail
        case .plugins: Strings.NewTab.pluginsDetail
        case .automations: Strings.NewTab.automationsDetail
        case .widgets: Strings.NewTab.widgetsDetail
        case .artifacts: Strings.NewTab.artifactsDetail
        case .inbox: Strings.NewTab.inboxDetail
        case .activity: Strings.NewTab.activityDetail
        case .handbook: Strings.NewTab.handbookDetail
        case .memory: Strings.NewTab.memoryDetail
        case .files: Strings.NewTab.filesDetail
        case .quests: Strings.NewTab.questsDetail
        }
    }
}

/// A finger that starts on a row and moves scrolls, however slowly, instead
/// of holding the row pressed.
private final class NewTabScrollView: UIScrollView {
    override func touchesShouldCancel(in view: UIView) -> Bool { true }
}
#endif
