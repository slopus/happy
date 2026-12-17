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
/// Where folders nest (§1.11) they are one card at home's top, Notion's
/// way: each folder a row with its icon (an emoji, a glyph or a picture)
/// and a disclosure, its subfolders and then its items under it. A tap
/// folds it; its hold menu makes a subfolder, renames, re-icons, moves
/// it to another place in the tree ("Move to…") or deletes it, as the
/// person's rights in the tree allow; a held finger moves it among its
/// sibling folders, or an item among its folder's items.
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

    /// Whether folders nest (§1.11).
    var folderTree: Bool { agentHome.serves("folderTree") }

    /// The row's hold menu where folders have one; nil elsewhere.
    func folderMenu(for row: Row) -> [[MenuItem]]? {
        guard let folders, foldersEngine != nil else { return nil }
        if row.kind == .section || row.inFolderTree, row.targetKind == "folder", let id = row.targetId, let folder = folders.first(where: { $0.id == id }) {
            return row.inFolderTree ? treeMenu(folder, in: folders) : headingMenu(folder)
        }
        guard let ref = Self.itemRef(row) else { return nil }
        // Where folders nest, only one the person may edit takes or gives up an item.
        let open = folders.filter { !folderTree || $0.canEdit }
        var items = [MenuItem(title: Strings.Folders.addToFolder, icon: "folder-open-outline") { [weak self] in self?.chooseFolder(for: ref, from: row, moving: nil) }]
        if let current = row.folderId, let folder = open.first(where: { $0.id == current }) {
            if open.contains(where: { !$0.holds(ref) }) {
                items.append(MenuItem(title: Strings.Folders.moveToFolder, icon: "arrow-forward") { [weak self] in self?.chooseFolder(for: ref, from: row, moving: current) })
            }
            items.append(MenuItem(title: Strings.Folders.removeFrom(folder.name), icon: "close") { [weak self] in self?.change(.remove(folderId: current, item: ref)) })
        }
        return [items]
    }

    /// The item a row stands for: a task, a bot or a channel at home's top.
    static func itemRef(_ row: Row) -> FolderItemRef? {
        guard row.kind == .space, row.depth == 0 || row.inFolderTree, let id = row.targetId else { return nil }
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

    /// A nested folder's menu (§1.11): what is in it and its subfolders
    /// for whoever may edit the tree; a root's name, icon, sharing and
    /// deletion, a move out of the tree or to the top, and deleting a
    /// subfolder with anything in it for its manager alone.
    private func treeMenu(_ folder: Folder, in folders: [Folder]) -> [[MenuItem]] {
        let root = folder.parentId == nil
        var add: [MenuItem] = []
        if folder.canEdit { add.append(MenuItem(title: Strings.Folders.addTo(folder.name), icon: "add") { [weak self] in self?.addItems(toFolder: folder.id) }) }
        if Folders.roomForSubfolder(in: folder.id, of: folders) {
            add.append(MenuItem(title: Strings.Folders.newSubfolder, icon: "folder-outline") { [weak self] in self?.newSubfolder(in: folder) })
        }
        if root, folder.canManage { add.append(MenuItem(title: Strings.Folders.share, icon: "people-outline") { [weak self] in self?.share(folder) }) }
        var edit: [MenuItem] = []
        if root ? folder.canManage : folder.canEdit {
            edit.append(MenuItem(title: Strings.Folders.rename, icon: "pencil") { [weak self] in self?.rename(folder) })
            edit.append(MenuItem(title: Strings.Folders.changeIcon, icon: "happy-outline") { [weak self] in self?.changeIcon(folder) })
            if folder.icon != nil {
                edit.append(MenuItem(title: Strings.Folders.removeIcon, icon: "close") { [weak self] in self?.change(.edit(folderId: folder.id, name: nil, icon: .some(nil), audience: nil)) })
            }
        }
        let destinations = Folders.destinations(for: folder.id, in: folders)
        if !destinations.folders.isEmpty || destinations.top {
            edit.append(MenuItem(title: Strings.Folders.moveTo, icon: "arrow-forward") { [weak self] in self?.move(folder) })
        }
        let deletes = folder.canManage || !root && folder.canEdit && Folders.isEmpty(folder.id, in: folders)
        let groups = [add, edit].filter { !$0.isEmpty }
        return deletes ? groups + [[MenuItem(title: Strings.Folders.deleteFolder, icon: "trash", destructive: true) { [weak self] in self?.delete(folder) }]] : groups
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
    /// server change takes it out of the one it leaves as it lands. Where
    /// folders nest, the sheet is the tree, those the person may edit.
    private func chooseFolder(for ref: FolderItemRef, from row: Row, moving: String?) {
        guard let folders else { return }
        if folderTree {
            let open = Folders.inTreeOrder(folders).filter { $0.canEdit && !$0.holds(ref) }
            let picker = FolderTreePickerViewController(title: moving == nil ? Strings.Folders.addToFolder : Strings.Folders.moveToFolder,
                                                        folders: open, in: folders, top: nil,
                                                        newFolder: moving == nil ? { [weak self] in self?.newFolder(with: [ref]) } : nil) { [weak self] id in
                if let id { self?.put(ref, into: id, moving: moving) }
            }
            return (parent ?? self).present(UINavigationController(rootViewController: picker), animated: true)
        }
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

    /// A subfolder in `parent`, named first, last among its subfolders;
    /// the parent opens to show it.
    private func newSubfolder(in parent: Folder) {
        askName(Strings.Folders.newSubfolderTitle, text: nil, confirm: Strings.Folders.create) { [weak self] name in
            guard let self, let folders else { return }
            if parent.collapsed, let engine = session?.engine {
                Task { await engine.changeFolders(.place(folderId: parent.id, collapsed: false, after: nil)) }
            }
            let last = Folders.children(folders)[parent.id]?.last?.id
            change(.create(id: ClientID.make(), name: name, icon: nil, audience: parent.audience, parentId: parent.id, afterFolderId: last, items: []))
        }
    }

    /// "Move to…": the tree, each folder it may go into, and the top level
    /// where it may. Out of its tree it takes the other tree's sharing:
    /// the person says so first.
    private func move(_ folder: Folder) {
        guard let folders else { return }
        let destinations = Folders.destinations(for: folder.id, in: folders)
        let picker = FolderTreePickerViewController(title: Strings.Folders.moveTitle(folder.name), folders: destinations.folders, in: folders,
                                                    top: destinations.top ? Strings.Folders.topLevelDetail : nil, newFolder: nil) { [weak self] id in
            guard let self, let folders = self.folders else { return }
            guard let id else {
                self.change(.move(folderId: folder.id, parentId: nil, afterFolderId: nil))
                return
            }
            let last = Folders.children(folders)[id]?.last { $0.id != folder.id }?.id
            let move = FolderChange.move(folderId: folder.id, parentId: id, afterFolderId: last)
            guard Folders.root(id, in: folders) != Folders.root(folder.id, in: folders) else {
                self.change(move)
                return
            }
            Task { [weak self] in
                guard let self, await Alerts.confirm(Strings.Folders.moveUnderTitle(folder.name), Strings.Folders.moveUnderMessage,
                                                     confirmTitle: Strings.Folders.move, destructive: false, on: self) else { return }
                change(move)
            }
        }
        (parent ?? self).present(UINavigationController(rootViewController: picker), animated: true)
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
        var emoji: String?
        if case .glyph(let name) = folder.icon { current = name }
        if case .emoji(let value) = folder.icon { emoji = value }
        PinIconPickerViewController.present(title: Strings.Folders.chooseIcon, current: current, emoji: folderTree, currentEmoji: emoji, from: self) { [weak self] choice in
            switch choice {
            case .glyph(let name): self?.change(.edit(folderId: folder.id, name: nil, icon: .some(.glyph(name)), audience: nil))
            case .emoji(let value): self?.change(.edit(folderId: folder.id, name: nil, icon: .some(.emoji(value)), audience: nil))
            case .photo(let image): Task { await self?.upload(image, to: folder.id) }
            case nil: break
            }
        }
    }

    private func delete(_ folder: Folder) {
        Task { [weak self] in
            let message = folder.parentId == nil && !(self?.folders ?? []).contains(where: { $0.parentId == folder.id }) ? Strings.Folders.deleteMessage : Strings.Folders.deleteSubfolderMessage
            guard let self, await Alerts.confirm(Strings.Folders.deleteTitle(folder.name), message,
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

/// A place in the folder tree, picked (§1.11): the top level where it is
/// offered, then each folder in tree order, indented by its depth, with
/// its icon; "New Folder" last where one may be made.
final class FolderTreePickerViewController: SettingsPageViewController {
    private let folders: [Folder]
    private let all: [Folder]
    private let top: String?
    private let newFolder: (() -> Void)?
    private let pick: (String?) -> Void

    /// `top`: the top level's detail, nil where it isn't offered; `pick`
    /// hears the folder chosen, nil for the top level.
    init(title: String, folders: [Folder], in all: [Folder], top: String?, newFolder: (() -> Void)?, pick: @escaping (String?) -> Void) {
        self.folders = folders
        self.all = all
        self.top = top
        self.newFolder = newFolder
        self.pick = pick
        super.init(title: title)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "folder-tree-picker"
        navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .cancel, primaryAction: UIAction { [weak self] _ in self?.dismiss(animated: true) })
    }

    override func makeRows() -> [[SettingsRow]] {
        var rows: [[SettingsRow]] = []
        if let top {
            var row = SettingsRow(id: "folder-top", title: Strings.Folders.topLevel, icon: ("home", .gray), accessory: .none, action: { [weak self] in self?.chose(nil) })
            row.subtitle = top
            rows.append([row])
        }
        let shown = folders.map { folder in
            // Indented by its depth, as the sidebar nests it.
            let indent = String(repeating: "\u{2003}", count: Folders.depth(folder.id, in: all) - 1)
            var row = SettingsRow(id: "folder-\(folder.id)", title: indent + folder.name, accessory: .none, action: { [weak self] in self?.chose(folder.id) })
            // Its icon in the row's square, as an account's picture stands.
            row.image = Self.mark(folder)
            row.avatar = true
            row.squareImage = true
            return row
        }
        if !shown.isEmpty { rows.append(shown) }
        if let newFolder {
            rows.append([SettingsRow(id: "folder-new", title: Strings.Folders.newFolder, icon: ("add", .blue), accessory: .none, action: { [weak self] in
                self?.dismiss(animated: true, completion: newFolder)
            })])
        }
        return rows
    }

    private func chose(_ id: String?) {
        let pick = pick
        dismiss(animated: true) { pick(id) }
    }

    /// The folder's emoji or glyph as the row's picture; a picture's folder the folder glyph.
    private static func mark(_ folder: Folder) -> UIImage {
        switch SidebarRows.folderMark(folder) {
        case .emoji(let value): .emoji(value, size: 24)
        case .glyph(let name): Glyphs.image(name, size: 20).withTintColor(UIColor(Palette.settingsSecondary), renderingMode: .alwaysOriginal)
        default: Glyphs.image(SidebarRows.pinGlyphPrefix, size: 20).withTintColor(UIColor(Palette.settingsSecondary), renderingMode: .alwaysOriginal)
        }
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
