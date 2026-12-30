#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// A Happy Cloud server's quest (`Quest`, prototype): its avatar
/// large, its name and its owner, over a body with nothing in it yet.
/// Opened from the Quests page, its tab in the sidebar or a `happy://quests/<id>`
/// link; kept current from home's list, which `quests.changed` reads
/// again. One home doesn't hold yet is read by its ID. Its owner has Edit
/// in the bar: its name and its icon, in the picker every kind's Edit opens
/// (`EntityIconActions`); nobody else has it.
final class QuestViewController: UIViewController {
    private let session: Session
    let questId: String
    private var quest: Quest?
    private var homeWatch: Watch?
    private var reading: Task<Void, Never>?
    private lazy var entityIcons = EntityIconActions(session: session, controller: self)

    private let scroll = DetailScrollView()
    private let header = ProfileHeaderView()

    /// `title`: its name as the opener knows it, shown until it is read.
    init(session: Session, questId: String, title: String = "") {
        self.session = session
        self.questId = questId
        super.init(nibName: nil, bundle: nil)
        self.title = title
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        sidebarVisited(.item("quest:\(questId)"), session: session)
        view.backgroundColor = UIColor(Palette.settingsGround)
        view.accessibilityIdentifier = "quest"
        scroll.alwaysBounceVertical = true
        view.addSubview(scroll)
        header.images = session.images
        scroll.addSubview(header)
        navigationItem.largeTitleDisplayMode = .never
        minimalBackButton()
        homeWatch = session.watchHome { [weak self] home in self?.take(home) }
        if quest == nil { read() }
        apply()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        if isMovingFromParent || navigationController == nil { reading?.cancel() }
    }

    private func take(_ home: HomeSnapshot) {
        guard let listed = home.quests?.first(where: { $0.id == questId }), listed != quest else { return }
        quest = listed
        apply()
    }

    /// One home doesn't list (yet): read by its ID.
    private func read() {
        let client = session.client
        let id = questId
        reading = Task { [weak self] in
            guard let read = try? await client.quest(id), let self, !Task.isCancelled, quest == nil else { return }
            quest = read
            apply()
        }
    }

    private func apply() {
        let name = [quest?.name, title].compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }.first { !$0.isEmpty } ?? Strings.Quests.untitled
        title = name
        header.name.text = name
        header.avatar = .mark(quest?.mark ?? .placeholder(seed: questId))
        let owner = quest?.ownerUserId.flatMap { session.snapshot.references.users[$0] }?.trimmingCharacters(in: .whitespacesAndNewlines)
        header.subtitle.text = owner.flatMap { $0.isEmpty ? nil : Strings.Quests.owner($0) } ?? ""
        header.presence.text = Strings.Quests.empty
        applyEdit()
        view.setNeedsLayout()
    }

    /// Edit for its owner alone, once it is read.
    private func applyEdit() {
        guard let quest, EntityIconActions.questSubject(quest, session: session) != nil else {
            navigationItem.rightBarButtonItem = nil
            return
        }
        guard navigationItem.rightBarButtonItem == nil else { return }
        let item = UIBarButtonItem(image: Glyphs.image("create-outline", size: 20), primaryAction: UIAction { [weak self] _ in self?.edit() })
        item.accessibilityLabel = Strings.EntityIcons.edit
        item.accessibilityIdentifier = "quest-edit"
        navigationItem.rightBarButtonItem = item
    }

    /// The picker for its name and icon, its owner's.
    func edit() {
        guard let quest else { return }
        entityIcons.editQuest(quest)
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
