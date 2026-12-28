#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// A Happy Cloud server's project (`ServerProject`, prototype): its avatar
/// large, its name and its owner, over a body with nothing in it yet.
/// Opened from its row in home's Projects or a `happy://projects/<id>`
/// link; kept current from home's list, which `projects.changed` reads
/// again. One home doesn't hold yet is read by its ID. Its owner has Edit
/// in the bar: its name and its icon, in the picker every kind's Edit opens
/// (`EntityIconActions`); nobody else has it.
final class ServerProjectViewController: UIViewController {
    private let session: Session
    let projectId: String
    private var project: ServerProject?
    private var homeWatch: Watch?
    private var reading: Task<Void, Never>?
    private lazy var entityIcons = EntityIconActions(session: session, controller: self)

    private let scroll = DetailScrollView()
    private let header = ProfileHeaderView()

    /// `title`: its name as the opener knows it, shown until it is read.
    init(session: Session, projectId: String, title: String = "") {
        self.session = session
        self.projectId = projectId
        super.init(nibName: nil, bundle: nil)
        self.title = title
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        sidebarVisited(.item("project:\(projectId)"), session: session)
        view.backgroundColor = UIColor(Palette.settingsGround)
        view.accessibilityIdentifier = "server-project"
        scroll.alwaysBounceVertical = true
        view.addSubview(scroll)
        header.images = session.images
        scroll.addSubview(header)
        navigationItem.largeTitleDisplayMode = .never
        minimalBackButton()
        homeWatch = session.watchHome { [weak self] home in self?.take(home) }
        if project == nil { read() }
        apply()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        if isMovingFromParent || navigationController == nil { reading?.cancel() }
    }

    private func take(_ home: HomeSnapshot) {
        guard let listed = home.serverProjects?.first(where: { $0.id == projectId }), listed != project else { return }
        project = listed
        apply()
    }

    /// One home doesn't list (yet): read by its ID.
    private func read() {
        let client = session.client
        let id = projectId
        reading = Task { [weak self] in
            guard let read = try? await client.serverProject(id), let self, !Task.isCancelled, project == nil else { return }
            project = read
            apply()
        }
    }

    private func apply() {
        let name = [project?.name, title].compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }.first { !$0.isEmpty } ?? Strings.ServerProjects.untitled
        title = name
        header.name.text = name
        header.avatar = .mark(project?.mark ?? .placeholder(seed: projectId))
        let owner = project?.ownerUserId.flatMap { session.snapshot.references.users[$0] }?.trimmingCharacters(in: .whitespacesAndNewlines)
        header.subtitle.text = owner.flatMap { $0.isEmpty ? nil : Strings.ServerProjects.owner($0) } ?? ""
        header.presence.text = Strings.ServerProjects.empty
        applyEdit()
        view.setNeedsLayout()
    }

    /// Edit for its owner alone, once it is read.
    private func applyEdit() {
        guard let project, EntityIconActions.projectSubject(project, session: session) != nil else {
            navigationItem.rightBarButtonItem = nil
            return
        }
        guard navigationItem.rightBarButtonItem == nil else { return }
        let item = UIBarButtonItem(image: Glyphs.image("create-outline", size: 20), primaryAction: UIAction { [weak self] _ in self?.edit() })
        item.accessibilityLabel = Strings.EntityIcons.edit
        item.accessibilityIdentifier = "server-project-edit"
        navigationItem.rightBarButtonItem = item
    }

    /// The picker for its name and icon, its owner's.
    func edit() {
        guard let project else { return }
        entityIcons.editProject(project)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        if scroll.frame != view.bounds { scroll.frame = view.bounds }
        let width = scroll.readableColumn(width: view.bounds.width)
        let layout = ProfileHeaderLayout(width: width, nameHeight: header.nameHeight, nameWidth: header.nameWidth, subtitleHeight: header.subtitleHeight,
                                         lineHeights: header.lineHeights(width: width))
        header.place(layout, width: width)
        let size = CGSize(width: width, height: layout.bottom)
        if scroll.contentSize != size { scroll.contentSize = size }
    }
}
#endif
