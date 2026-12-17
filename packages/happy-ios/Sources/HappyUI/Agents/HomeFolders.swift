#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// Home's folders (happy-cluster `docs/sidebar-folders-mentions-presence.md`
/// §1), on a server that has them, in place of pin groups. "Folders +"
/// makes one; a folder's own "+" adds tasks, bots and channels to it; a
/// hold on a task, bot or channel adds it to a folder, moves it from the
/// one it is in, or takes it out; a hold on a folder's heading renames it,
/// changes its icon, shares it or deletes it, for whoever manages it. A
/// tap on a heading folds it, on every device the person has; moving the
/// held finger carries a folder or an item in one (`SidebarReorder`).
///
/// Every change shows at once and is kept until the server has it
/// (`SyncEngine.changeFolders`); a picture goes straight up, as the person
/// waits on it.
extension HomeViewController {
    /// The engine folders go through, while home shows a server with
    /// folders and the person may change them (`content.write`).
    var foldersEngine: SyncEngine? { agentHome.folders != nil && session?.gate.allows(.contentWrite) == true ? session?.engine : nil }

    /// `rows` without the folders' "+", for one who may not change what is
    /// in them; their items stay where they are (`SidebarList.fixedKinds`).
    func filing(_ rows: [Row]) -> [Row] {
        var rows = rows
        // A new page is a write too: without one, no "+", and no Pages heading over nothing.
        if session?.gate.allows(.contentWrite) != true, let at = rows.firstIndex(where: { $0.id == Pages.headingId }) {
            let alone = !rows.indices.contains(at + 1) || rows[at + 1].targetKind != "page"
            if alone { rows.remove(at: at) } else { rows[at].add = nil }
        }
        guard agentHome.folders != nil, foldersEngine == nil else { return rows }
        return rows.map { row in
            guard row.add == .folder || row.add == .folderItems else { return row }
            var row = row
            row.add = nil
            return row
        }
    }

    /// The person's folders as home shows them now.
    var folders: [Folder]? { agentHome.folders }

    /// The row's hold menu where folders have one; nil elsewhere.
    func folderMenu(for row: Row) -> [[MenuItem]]? {
        guard let folders, foldersEngine != nil else { return nil }
        if row.kind == .section, row.targetKind == "folder", let id = row.targetId, let folder = folders.first(where: { $0.id == id }) {
            return headingMenu(folder)
        }
        guard let ref = Self.itemRef(row) else { return nil }
        var items = [MenuItem(title: Strings.Folders.addToFolder, icon: "folder-open-outline") { [weak self] in self?.chooseFolder(for: ref, from: row, moving: nil) }]
        if let current = row.folderId, let folder = folders.first(where: { $0.id == current }) {
            if folders.contains(where: { !$0.holds(ref) }) {
                items.append(MenuItem(title: Strings.Folders.moveToFolder, icon: "arrow-forward") { [weak self] in self?.chooseFolder(for: ref, from: row, moving: current) })
            }
            items.append(MenuItem(title: Strings.Folders.removeFrom(folder.name), icon: "close") { [weak self] in self?.change(.remove(folderId: current, item: ref)) })
        }
        return [items]
    }

    /// The item a row stands for: a task, a bot or a channel at home's top.
    static func itemRef(_ row: Row) -> FolderItemRef? {
        guard row.kind == .space, row.depth == 0, let id = row.targetId else { return nil }
        switch row.targetKind {
        case "task", "bot", "automaton", "space": return FolderItemRef(kind: row.targetKind!, id: id)
        case MessagingRows.channelKind: return FolderItemRef(kind: "channel", id: id)
        default: return nil
        }
    }

    private func headingMenu(_ folder: Folder) -> [[MenuItem]] {
        var add = [MenuItem(title: Strings.Folders.addTo(folder.name), icon: "add") { [weak self] in self?.addItems(toFolder: folder.id) }]
        guard folder.canManage else { return [add] }
        add.append(MenuItem(title: Strings.Folders.share, icon: "people-outline") { [weak self] in self?.share(folder) })
        var edit = [
            MenuItem(title: Strings.Folders.rename, icon: "pencil") { [weak self] in self?.rename(folder) },
            MenuItem(title: Strings.Folders.changeIcon, icon: "image-outline") { [weak self] in self?.changeIcon(folder) },
        ]
        if folder.icon != nil {
            edit.append(MenuItem(title: Strings.Folders.removeIcon, icon: "close") { [weak self] in self?.change(.edit(folderId: folder.id, name: nil, icon: .some(nil), audience: nil)) })
        }
        return [add, edit, [MenuItem(title: Strings.Folders.deleteFolder, icon: "trash", destructive: true) { [weak self] in self?.delete(folder) }]]
    }

    // MARK: Changes

    /// Folding is the person's own place in their sidebar: open to
    /// everyone who sees the folder, `content.write` or not.
    func foldFolder(_ row: Row) {
        guard let id = row.targetId, let collapsed = row.collapsed, agentHome.folders != nil, let engine = session?.engine else { return }
        Haptics.play(.slot)
        Task { await engine.changeFolders(.place(folderId: id, collapsed: !collapsed, after: nil)) }
    }

    @discardableResult
    func change(_ change: FolderChange) -> Task<Intent?, Never>? {
        guard let engine = foldersEngine else { return nil }
        return Task { await engine.changeFolders(change) }
    }

    /// Into `folderId`, last in it; out of `moving` too, when it moves.
    private func put(_ ref: FolderItemRef, into folderId: String, moving: String?) {
        let last = folders?.first { $0.id == folderId }?.items.last { $0.ref != ref }?.ref
        change(.put(folderId: folderId, item: ref, afterItem: last, fromFolderId: moving))
    }

    /// Every folder but those holding it already in a sheet, and, to add
    /// it, a new one. A move goes only into a folder already there: one
    /// server change takes it out of the one it leaves as it lands.
    private func chooseFolder(for ref: FolderItemRef, from row: Row, moving: String?) {
        guard let folders else { return }
        let sheet = UIAlertController(title: moving == nil ? Strings.Folders.addToFolder : Strings.Folders.moveToFolder, message: row.label, preferredStyle: .actionSheet)
        for folder in folders where !folder.holds(ref) {
            sheet.addAction(UIAlertAction(title: folder.name, style: .default) { [weak self] _ in self?.put(ref, into: folder.id, moving: moving) })
        }
        if moving == nil {
            sheet.addAction(UIAlertAction(title: Strings.Folders.newFolder, style: .default) { [weak self] _ in self?.newFolder(with: [ref]) })
        }
        sheet.addAction(UIAlertAction(title: Strings.Folders.cancel, style: .cancel))
        present(sheet, from: row)
    }

    /// A folder, named first, last among the person's, holding `items`.
    func newFolder(with items: [FolderItemRef]) {
        guard let folders else { return }
        // The limit is on folders the person made, not those shared with them.
        let me = session?.home.userId
        guard folders.filter({ $0.ownerUserId == me }).count < Folder.maxFolders else { return Alerts.show(Strings.Folders.tooMany, on: self) }
        askName(Strings.Folders.newFolderTitle, text: nil, confirm: Strings.Folders.create) { [weak self] name in
            guard let self else { return }
            change(.create(id: ClientID.make(), name: name, icon: nil, audience: .private, afterFolderId: self.folders?.last?.id, items: items))
        }
    }

    /// The tasks, bots and channels home lists that aren't in the folder
    /// yet, to pick from.
    func addItems(toFolder folderId: String) {
        guard let session, let folder = folders?.first(where: { $0.id == folderId }) else { return }
        var seen = Set<FolderItemRef>()
        var candidates: [(ref: FolderItemRef, row: Row)] = []
        for row in agentHome.allRows {
            guard let ref = Self.itemRef(row), !folder.holds(ref), seen.insert(ref).inserted else { continue }
            candidates.append((ref, row))
        }
        let picker = FolderItemsPickerViewController(session: session, folder: folder, candidates: candidates) { [weak self] picked in
            guard let self else { return }
            var after = folder.items.last?.ref
            for ref in picked {
                change(.put(folderId: folderId, item: ref, afterItem: after, fromFolderId: nil))
                after = ref
            }
        }
        let navigation = UINavigationController(rootViewController: picker)
        (parent ?? self).present(navigation, animated: true)
    }

    private func share(_ folder: Folder) {
        guard let session else { return }
        let sheet = UIAlertController(title: Strings.Folders.share, message: folder.name, preferredStyle: .actionSheet)
        func set(_ audience: Folder.Audience) { change(.edit(folderId: folder.id, name: nil, icon: nil, audience: audience)) }
        sheet.addAction(UIAlertAction(title: Strings.Folders.onlyMe, style: .default) { _ in set(.private) })
        sheet.addAction(UIAlertAction(title: Strings.Folders.everyone, style: .default) { _ in set(.everyone) })
        sheet.addAction(UIAlertAction(title: Strings.Folders.choosePeople, style: .default) { [weak self] _ in
            guard let self else { return }
            let me = session.home.userId
            var selected: [String] = []
            if case .users(let ids) = folder.audience { selected = ids.filter { $0 != me } }
            let picker = PeoplePickerViewController(session: session, title: Strings.Folders.share, action: Strings.Folders.save, selected: selected, popsAfter: false) { [weak self] ids in
                set(.users(Array(Set(ids + [me].compactMap { $0 })).sorted()))
                self?.presentedViewController?.dismiss(animated: true)
            }
            picker.navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .cancel, primaryAction: UIAction { [weak picker] _ in picker?.dismiss(animated: true) })
            (parent ?? self).present(UINavigationController(rootViewController: picker), animated: true)
        })
        sheet.addAction(UIAlertAction(title: Strings.Folders.cancel, style: .cancel))
        present(sheet, from: nil)
    }

    private func rename(_ folder: Folder) {
        askName(Strings.Folders.renameTitle, text: folder.name, confirm: Strings.Folders.save) { [weak self] name in
            guard name != folder.name else { return }
            self?.change(.edit(folderId: folder.id, name: name, icon: nil, audience: nil))
        }
    }

    private func changeIcon(_ folder: Folder) {
        var current: String?
        if case .glyph(let name) = folder.icon { current = name }
        PinIconPickerViewController.present(title: Strings.Folders.chooseIcon, current: current, from: self) { [weak self] choice in
            switch choice {
            case .glyph(let name): self?.change(.edit(folderId: folder.id, name: nil, icon: .some(.glyph(name)), audience: nil))
            case .photo(let image): Task { await self?.upload(image, to: folder.id) }
            case nil: break
            }
        }
    }

    private func delete(_ folder: Folder) {
        Task { [weak self] in
            guard let self, await Alerts.confirm(Strings.Folders.deleteTitle(folder.name), Strings.Folders.deleteMessage,
                                                 confirmTitle: Strings.Folders.delete, destructive: true, on: self) else { return }
            change(.delete(folderId: folder.id))
        }
    }

    private func upload(_ image: UIImage, to folderId: String) async {
        guard let engine = foldersEngine, let data = await ProfilePhotoPicker.jpeg(image) else { return }
        do {
            try await engine.setFolderImage(folderId, data: data, contentType: "image/jpeg")
        } catch {
            Alerts.show(Strings.Folders.imageFailed, Strings.refusal(error), on: self)
        }
    }

    private func present(_ sheet: UIAlertController, from row: Row?) {
        if let popover = sheet.popoverPresentationController {
            if let row, let view = sidebar.view(for: row.id) {
                popover.sourceView = view
                popover.sourceRect = view.box
            } else {
                popover.sourceView = view
                popover.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 0, height: 0)
            }
        }
        present(sheet, animated: true)
    }

    /// A folder's name, asked for: trimmed, 1–64 characters.
    private func askName(_ title: String, text: String?, confirm: String, done: @escaping (String) -> Void) {
        let alert = UIAlertController(title: title, message: nil, preferredStyle: .alert)
        let create = UIAlertAction(title: confirm, style: .default) { [weak alert] _ in
            guard let name = Folders.name(alert?.textFields?.first?.text ?? "") else { return }
            done(name)
        }
        alert.addTextField { field in
            field.placeholder = Strings.Folders.name
            field.text = text
            field.autocapitalizationType = .sentences
            field.clearButtonMode = .whileEditing
            field.accessibilityIdentifier = "folder-name"
            field.addAction(UIAction { [weak field] _ in create.isEnabled = Folders.name(field?.text ?? "") != nil }, for: .editingChanged)
        }
        alert.addAction(UIAlertAction(title: Strings.Folders.cancel, style: .cancel))
        alert.addAction(create)
        alert.preferredAction = create
        create.isEnabled = Folders.name(text ?? "") != nil
        present(alert, animated: true)
    }
}

/// What a folder's "+" offers: the tasks, bots and channels home lists
/// that aren't in it, a switch each, grouped by kind.
final class FolderItemsPickerViewController: SettingsPageViewController {
    private let candidates: [(ref: FolderItemRef, row: Row)]
    private let pick: ([FolderItemRef]) -> Void
    private var chosen: [FolderItemRef] = []

    init(session: Session, folder: Folder, candidates: [(ref: FolderItemRef, row: Row)], pick: @escaping ([FolderItemRef]) -> Void) {
        self.candidates = candidates
        self.pick = pick
        super.init(title: Strings.Folders.addTo(folder.name))
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "folder-items-picker"
        navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .cancel, primaryAction: UIAction { [weak self] _ in self?.dismiss(animated: true) })
        navigationItem.rightBarButtonItem = UIBarButtonItem(title: Strings.Folders.save, style: .done, target: self, action: #selector(done))
        navigationItem.rightBarButtonItem?.accessibilityIdentifier = "folder-items-done"
        navigationItem.rightBarButtonItem?.isEnabled = false
    }

    override func makeRows() -> [[SettingsRow]] {
        guard !candidates.isEmpty else { return [[SettingsRow(id: "empty", title: Strings.Folders.nothingToAdd, accessory: .none, dimmed: true)]] }
        let kinds: [(String, String)] = [("task", Strings.Folders.tasks), ("bot", Strings.Folders.bots), ("channel", Strings.Folders.channels)]
        return kinds.compactMap { kind, header in
            var rows = candidates.filter { $0.ref.kind == kind }.map { candidate in
                SettingsRow(id: "item-\(candidate.ref.kind)-\(candidate.ref.id)", title: MessagingRows.screenTitle(candidate.row), accessory: .toggle,
                            isOn: chosen.contains(candidate.ref), toggled: { [weak self] on in self?.set(candidate.ref, on) })
            }
            guard !rows.isEmpty else { return nil }
            rows[0].header = header
            return rows
        }
    }

    private func set(_ ref: FolderItemRef, _ on: Bool) {
        if on, !chosen.contains(ref) { chosen.append(ref) }
        if !on { chosen.removeAll { $0 == ref } }
        navigationItem.rightBarButtonItem?.isEnabled = !chosen.isEmpty
    }

    @objc private func done() {
        pick(chosen)
        dismiss(animated: true)
    }
}
#endif
