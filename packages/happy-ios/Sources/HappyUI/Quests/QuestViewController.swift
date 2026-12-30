#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// What a quest shows under its task's bar (`ServerDocumentPage`), its
/// conversation beside it: its picture large, its name and whose it is.
/// All of it is its task's as home has it, else as the server's list of
/// quests does, whichever says so first.
final class QuestViewController: UIViewController {
    private let session: Session
    private let id: String
    let server: ServerDocumentPage?
    private var homeWatch: Watch?
    private let scroll = DetailScrollView()
    private let header = ProfileHeaderView()

    init(session: Session, id: String, page: ServerDocumentPage) {
        self.session = session
        self.id = id
        server = page
        super.init(nibName: nil, bundle: nil)
        navigationItem.largeTitleDisplayMode = .never
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(Palette.settingsGround)
        view.accessibilityIdentifier = "quest"
        scroll.alwaysBounceVertical = true
        view.addSubview(scroll)
        header.images = session.images
        scroll.addSubview(header)
        minimalBackButton()
        server?.listen { [weak self] in self?.apply() }
        server?.start(in: self)
        homeWatch = session.watchHome { [weak self] _ in self?.apply() }
        // Whose it is, named once read.
        session.viewerPeople.watch(self) { [weak self] in self?.apply() }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        server?.appeared()
    }

    private func apply() {
        guard let server else { return }
        scroll.isHidden = server.closed
        guard !server.closed else { return }
        let home = session.home
        header.name.text = server.shownTitle
        header.avatar = .mark(home.mark(server.ref))
        let owner = home.quest(id)?.ownerUserId ?? home.content(id)?.forwardOwnerUserId
        if let owner { session.viewerPeople.want([owner]) }
        let name = owner.flatMap { session.viewerPeople.user($0)?.name.trimmingCharacters(in: .whitespacesAndNewlines) } ?? ""
        header.subtitle.text = name.isEmpty ? "" : Strings.Quests.owner(name)
        view.setNeedsLayout()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let room = server?.contentFrame(view.bounds) ?? view.bounds
        if scroll.frame != room { scroll.frame = room }
        let width = scroll.readableColumn(width: room.width)
        let layout = ProfileHeaderLayout(width: width, nameHeight: header.nameHeight, nameWidth: header.nameWidth, subtitleHeight: header.subtitleHeight,
                                         lineHeights: header.lineHeights(width: width))
        header.place(layout, width: width)
        let size = CGSize(width: width, height: layout.bottom)
        if scroll.contentSize != size { scroll.contentSize = size }
        server?.laidOut()
    }
}
#endif
