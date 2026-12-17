#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// Home's pinned tasks (happy-cluster `docs/pinned-tasks.md`), as desktop
/// offers them: a hold on a task in Recent pins it into a group, or a new
/// one; on a pinned task it unpins or moves it; on a group's heading it
/// renames the group, changes or removes its icon, or deletes it. A tap on
/// a heading folds it, on every device the person has. Moving the held
/// finger carries a pinned task or a group (`SidebarReorder`).
///
/// Every change shows at once and is kept until the server has it
/// (`SyncEngine.changePins`); a picture goes straight up, as the person
/// waits on it.
extension HomeViewController {
    /// How many groups a hold lists by name before the rest go to a sheet.
    private static let groupsInMenu = 5

    func pinMenu(for row: Row) -> [[MenuItem]]? {
        guard let pins = taskPins, pinsEngine != nil else { return nil }
        if row.kind == .section, row.targetKind == "pinGroup", let id = row.targetId, let group = pins.group(id) {
            return groupMenu(group, row: row)
        }
        guard row.kind == .space, row.depth == 0, row.targetKind == "task", row.pinnable, let taskId = row.targetId else { return nil }
        if let groupId = row.pinGroupId {
            return [[
                MenuItem(title: Strings.Pins.moveToGroup, icon: "folder-open-outline") { [weak self] in self?.chooseGroup(for: taskId, from: row, leaving: groupId) },
                MenuItem(title: Strings.Pins.unpin, icon: SidebarRows.pinGlyphPrefix + "pin-off") { [weak self] in self?.change(.unpin(taskId: taskId)) },
            ]]
        }
        var items: [MenuItem] = []
        let named = pins.groups.count <= Self.groupsInMenu ? pins.groups : []
        for group in named {
            items.append(MenuItem(title: Strings.Pins.pinTo(group.name), icon: Self.menuGlyph(group)) { [weak self] in self?.pin(taskId, into: group.id) })
        }
        if named.count < pins.groups.count {
            items.append(MenuItem(title: Strings.Pins.pinToGroup, icon: SidebarRows.pinGlyphPrefix + "pin") { [weak self] in self?.chooseGroup(for: taskId, from: row, leaving: nil) })
        }
        items.append(MenuItem(title: Strings.Pins.newGroup, icon: "add-circle-outline") { [weak self] in self?.newGroup(for: taskId) })
        return [items]
    }

    private func groupMenu(_ group: PinGroup, row: Row) -> [[MenuItem]] {
        var edit = [
            MenuItem(title: Strings.Pins.rename, icon: "pencil") { [weak self] in self?.rename(group) },
            MenuItem(title: Strings.Pins.changeIcon, icon: "image-outline") { [weak self] in self?.changeIcon(group) },
        ]
        switch group.icon {
        case .image: edit.append(MenuItem(title: Strings.Pins.removeImage, icon: "close") { [weak self] in self?.change(.edit(groupId: group.id, name: nil, icon: .some(nil), collapsed: nil)) })
        case .glyph, .emoji: edit.append(MenuItem(title: Strings.Pins.removeIcon, icon: "close") { [weak self] in self?.change(.edit(groupId: group.id, name: nil, icon: .some(nil), collapsed: nil)) })
        case nil: break
        }
        return [edit, [MenuItem(title: Strings.Pins.deleteGroup, icon: "trash", destructive: true) { [weak self] in self?.delete(group) }]]
    }

    /// A group's icon in a menu: its glyph, or the folder.
    private static func menuGlyph(_ group: PinGroup) -> String {
        if case .glyph(let name) = group.icon { return SidebarRows.pinGlyphPrefix + name }
        return SidebarRows.pinGlyphPrefix + PinGlyphs.fallback
    }

    // MARK: Changes

    func fold(_ row: Row) {
        if row.targetKind == "folder" { return foldFolder(row) }
        guard row.targetKind == "pinGroup", let id = row.targetId, let collapsed = row.collapsed else { return }
        Haptics.play(.slot)
        change(.edit(groupId: id, name: nil, icon: nil, collapsed: !collapsed))
    }

    @discardableResult
    private func change(_ change: PinChange) -> Task<Intent?, Never>? {
        guard let engine = pinsEngine else { return nil }
        return Task { await engine.changePins(change) }
    }

    /// Into `groupId`, last in it.
    private func pin(_ taskId: String, into groupId: String) {
        let last = taskPins?.group(groupId)?.tasks.last { $0.taskId != taskId }?.taskId
        change(.pin(taskId: taskId, groupId: groupId, afterTaskId: last, newGroup: nil))
    }

    /// Every group but `leaving`, and a new one, in a sheet.
    private func chooseGroup(for taskId: String, from row: Row, leaving: String?) {
        guard let pins = taskPins else { return }
        let sheet = UIAlertController(title: leaving == nil ? Strings.Pins.pinToGroup : Strings.Pins.moveToGroup, message: nil, preferredStyle: .actionSheet)
        for group in pins.groups where group.id != leaving {
            sheet.addAction(UIAlertAction(title: group.name, style: .default) { [weak self] _ in self?.pin(taskId, into: group.id) })
        }
        sheet.addAction(UIAlertAction(title: Strings.Pins.newGroup, style: .default) { [weak self] _ in self?.newGroup(for: taskId) })
        sheet.addAction(UIAlertAction(title: Strings.Pins.cancel, style: .cancel))
        if let popover = sheet.popoverPresentationController {
            if let view = sidebar.view(for: row.id) {
                popover.sourceView = view
                popover.sourceRect = view.box
            } else {
                popover.sourceView = view
                popover.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 0, height: 0)
            }
        }
        present(sheet, animated: true)
    }

    /// A group made for `taskId`, last among them: its name asked for,
    /// then, if the person wants one, its icon.
    private func newGroup(for taskId: String) {
        guard let pins = taskPins else { return }
        guard pins.groups.count < TaskPins.maxGroups else { return Alerts.show(Strings.Pins.tooManyGroups, on: self) }
        askName(Strings.Pins.newGroupTitle, text: nil, confirm: Strings.Pins.create, withIcon: true) { [weak self] name, wantsIcon in
            guard let self else { return }
            let groupId = ClientID.make()
            let made = { (icon: PinIcon?) -> Task<Intent?, Never>? in
                let newGroup = PinChange.NewGroup(id: groupId, name: name, icon: icon, afterGroupId: self.taskPins?.groups.last?.id)
                return self.change(.pin(taskId: taskId, groupId: groupId, afterTaskId: nil, newGroup: newGroup))
            }
            guard wantsIcon else { made(nil); return }
            PinIconPickerViewController.present(title: Strings.Pins.chooseIcon, current: nil, from: self) { [weak self] choice in
                switch choice {
                case .glyph(let name): made(.glyph(name))
                case .emoji: made(nil)
                case .photo(let image):
                    // An image is only ever set by its upload, once the group is there.
                    let making = made(nil)
                    Task { [weak self] in
                        guard let intent = await making?.value, let engine = self?.pinsEngine else { return }
                        guard case .taken = await engine.intents.verdict(intent.id, within: .seconds(30)) else { return }
                        await self?.upload(image, to: groupId)
                    }
                case nil: made(nil)
                }
            }
        }
    }

    private func rename(_ group: PinGroup) {
        askName(Strings.Pins.renameTitle, text: group.name, confirm: Strings.Pins.save, withIcon: false) { [weak self] name, _ in
            guard name != group.name else { return }
            self?.change(.edit(groupId: group.id, name: name, icon: nil, collapsed: nil))
        }
    }

    private func changeIcon(_ group: PinGroup) {
        var current: String?
        if case .glyph(let name) = group.icon { current = name }
        PinIconPickerViewController.present(title: Strings.Pins.chooseIcon, current: current, from: self) { [weak self] choice in
            switch choice {
            case .glyph(let name): self?.change(.edit(groupId: group.id, name: nil, icon: .some(.glyph(name)), collapsed: nil))
            case .photo(let image): Task { await self?.upload(image, to: group.id) }
            case .emoji, nil: break
            }
        }
    }

    private func delete(_ group: PinGroup) {
        Task { [weak self] in
            guard let self, await Alerts.confirm(Strings.Pins.deleteGroupTitle(group.name), Strings.Pins.deleteGroupMessage,
                                                 confirmTitle: Strings.Pins.delete, destructive: true, on: self) else { return }
            change(.delete(groupId: group.id))
        }
    }

    /// The group's picture, sent as JPEG; the person hears if it didn't go.
    private func upload(_ image: UIImage, to groupId: String) async {
        guard let engine = pinsEngine, let data = await ProfilePhotoPicker.jpeg(image) else { return }
        do {
            try await engine.setPinGroupImage(groupId, data: data, contentType: "image/jpeg")
        } catch {
            Alerts.show(Strings.Pins.imageFailed, Strings.refusal(error), on: self)
        }
    }

    /// A group's name, asked for: trimmed, 1–64 characters. `withIcon`
    /// offers a second way on, choosing an icon first.
    private func askName(_ title: String, text: String?, confirm: String, withIcon: Bool, done: @escaping (String, Bool) -> Void) {
        let alert = UIAlertController(title: title, message: nil, preferredStyle: .alert)
        var actions: [UIAlertAction] = []
        alert.addTextField { field in
            field.placeholder = Strings.Pins.groupName
            field.text = text
            field.autocapitalizationType = .sentences
            field.clearButtonMode = .whileEditing
            field.addAction(UIAction { [weak field] _ in
                let valid = PinChange.groupName(field?.text ?? "") != nil
                for action in actions { action.isEnabled = valid }
            }, for: .editingChanged)
        }
        alert.addAction(UIAlertAction(title: Strings.Pins.cancel, style: .cancel))
        let named = { [weak alert] (icon: Bool) in
            guard let name = PinChange.groupName(alert?.textFields?.first?.text ?? "") else { return }
            done(name, icon)
        }
        let create = UIAlertAction(title: confirm, style: .default) { _ in named(false) }
        actions.append(create)
        if withIcon {
            let iconFirst = UIAlertAction(title: Strings.Pins.withIcon, style: .default) { _ in named(true) }
            actions.append(iconFirst)
            alert.addAction(iconFirst)
        }
        alert.addAction(create)
        alert.preferredAction = create
        let valid = PinChange.groupName(text ?? "") != nil
        for action in actions { action.isEnabled = valid }
        present(alert, animated: true)
    }
}
#endif
