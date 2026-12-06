#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// The phone drawer's Sessions (Kirill: some people still work in projects,
/// and home on a phone lists only bots and tasks): a card per project of
/// its conversations, its own first and then each worktree's, the first of
/// each wearing the project's face or the branch (`Drawer.sessions`).
/// Drawn as home's rows are (`SidebarList`) and live as home is: each
/// bootstrap the engine reads again comes with them, worked out off the
/// main thread (`HomeSnapshot.sessions`). Every row opens its chat as
/// home's row does.
final class SessionsViewController: UIViewController {
    private let session: Session
    let list = SidebarList()
    private var watching: Task<Void, Never>?

    init(session: Session) {
        self.session = session
        super.init(nibName: nil, bundle: nil)
        title = Strings.Drawer.sessions
        navigationItem.largeTitleDisplayMode = .never
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    // Not `isolated deinit`: that aborts on the iOS 26.3 runtime (see
    // `Watch`). Cancelling needs no actor.
    deinit { watching?.cancel() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(Palette.groupedGround)
        view.accessibilityIdentifier = "direct-sessions"
        list.list.accessibilityIdentifier = "sessions-list"
        list.images = session.images
        list.onSelect = { [weak self] row in self?.open(row) }
        list.onIntent = { [weak self] row in
            guard let agentId = row.agentId else { return }
            self?.session.warm.intent(agentId)
        }
        list.preview = { [weak self] row in self?.preview(for: row) }
        list.onOpenPreview = { [weak self] row in self?.open(row, animated: false) }
        list.swipeAction = { row in
            guard ListArchive.archivable(row) else { return nil }
            return SidebarList.SwipeAction(title: Strings.ListArchive.archive, icon: "archive-outline", destructive: false)
        }
        list.onSwipeAction = { [weak self] row in self?.archive(row) }
        list.menu = { [weak self] row in
            guard ListArchive.archivable(row) else { return nil }
            return [[MenuItem(title: Strings.ListArchive.archive, icon: "archive") { [weak self] in self?.archive(row) }]]
        }
        view.addSubview(list)
        HeaderBar.edge(list.edge, in: self)
        watching = Task { [weak self, engine = session.engine] in
            for await home in await engine.snapshots() {
                guard !Task.isCancelled, let self else { return }
                let sessions = home.quietingSubtasks(!session.localSettings.highlightsSubtasks).sessions
                if sessions != list.rows { list.apply(sessions) }
            }
        }
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        // As home's: the row opened lets go once its screen is in.
        list.selectedRowId = nil
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        list.frame = view.bounds
        let insets = UIEdgeInsets(top: view.safeAreaInsets.top, left: 0, bottom: view.safeAreaInsets.bottom, right: 0)
        list.setInsets(insets, indicator: insets, keepsTop: list.isAtTop)
    }

    private func open(_ row: Row, animated: Bool = true) {
        guard let agentId = row.agentId else { return }
        Task { [store = session.store] in await store.attentionInput() }
        list.selectedRowId = row.id
        session.warm.tap(agentId)
        let chat = ChatViewController(session: session, agentId: agentId, title: row.label, spaceId: nil, intro: nil)
        navigationController?.pushViewController(chat, animated: animated)
    }

    private func archive(_ row: Row) {
        guard ListArchive.archivable(row), let agentId = row.agentId else { return }
        Task { [engine = session.engine] in await engine.archiveFromList([agentId]) }
    }

    /// A hold shows the conversation's newest messages, as home's rows do.
    private func preview(for row: Row) -> UIViewController? {
        guard let agentId = row.agentId else { return nil }
        let chat = ChatViewController(session: session, agentId: agentId, title: row.label, spaceId: nil, intro: nil, previewing: true)
        let window = view.window
        let screen = window?.bounds.size ?? view.bounds.size
        let insets = window?.safeAreaInsets ?? view.safeAreaInsets
        chat.preferredContentSize = PreviewLayout.size(screen: screen, top: insets.top, bottom: insets.bottom, regular: traitCollection.horizontalSizeClass == .regular)
        return chat
    }
}
#endif
