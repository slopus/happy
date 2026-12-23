#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// Change Icon… and Remove Icon for a task, a Space or a channel, as
/// desktop's menus offer them where the server keeps icons
/// (`capabilities.entityAvatars`), through the picker where it has icons
/// of its own (`capabilities.entityIcons`). Nothing is drawn changed before the
/// server answers: a channel's answer goes to the messaging list at once,
/// a task's comes back as `task.updated`, and a Space's screen reads its
/// list again (`changed`). A refusal is said in an alert naming what the
/// icon was for, with the server's own reason.
@MainActor
final class EntityIconActions {
    typealias Subject = EntityIconPickerViewController.Subject

    private let session: Session
    private weak var controller: UIViewController?
    private var picking: Subject?
    private lazy var picker = ProfilePhotoPicker(maxSide: ProfilePhotoPicker.entityMaxSide) { [weak self] in self?.picked($0) }
    /// The server's icons and palette, read once the picker first opens.
    private var catalog: EntityIconCatalog?
    /// The server took a change to `target`'s icon.
    var changed: ((EntityIconTarget) -> Void)?

    init(session: Session, controller: UIViewController) {
        self.session = session
        self.controller = controller
    }

    /// Whether the session's server keeps icons of their own, as the
    /// health of its latest bootstrap says (kept offline too): read when a
    /// menu is built, never once per screen, so a bootstrap that lands
    /// late, or a reconnect to an updated server, offers it.
    static func offered(_ session: Session) -> Bool {
        session.snapshot.references.servesEntityAvatars
    }

    /// A held row's items: Change Icon…, and Remove Icon where it has one.
    func menuItems(_ subject: Subject) -> [MenuItem] {
        var items = [MenuItem(title: Strings.EntityIcons.change, icon: "image-outline") { [weak self] in self?.choose(subject) }]
        if subject.removable { items.append(MenuItem(title: Strings.EntityIcons.remove, icon: "trash-outline") { [weak self] in self?.remove(subject) }) }
        return items
    }

    /// The same, for a native menu.
    func menuActions(_ subject: Subject) -> [UIMenuElement] {
        menuItems(subject).map { item in
            UIAction(title: item.title, image: Glyphs.image(item.icon, size: 20)) { _ in item.run() }
        }
    }

    /// The picker where the server has icons of its own
    /// (`capabilities.entityIcons`), else a photo as before.
    func choose(_ subject: Subject) {
        guard let controller else { return }
        guard session.snapshot.references.servesEntityIcons else {
            picking = subject
            picker.present(from: controller)
            return
        }
        guard controller.presentedViewController == nil else { return }
        weak var sheet: UIViewController?
        let picker = EntityIconPickerViewController(subject, images: session.images, catalog: { [weak self] in await self?.readCatalog() },
            commit: { [weak self] change in
                guard let self, let host = sheet else { return false }
                return await commit(subject, change, on: host)
            },
            upload: { [weak self] in
                guard let self, let controller = self.controller else { return }
                picking = subject
                self.picker.present(from: controller)
            },
            remove: { [weak self] in
                guard let self, let host = sheet else { return false }
                return await apply(subject, jpeg: nil, on: host)
            })
        let navigation = UINavigationController(rootViewController: picker)
        navigation.modalPresentationStyle = .pageSheet
        if let presentation = navigation.sheetPresentationController {
            presentation.detents = [.medium(), .large()]
            presentation.prefersGrabberVisible = true
            presentation.prefersScrollingExpandsWhenScrolledToEdge = true
        }
        sheet = navigation
        controller.present(navigation, animated: true)
    }

    func remove(_ subject: Subject) {
        guard let controller else { return }
        Task { await apply(subject, jpeg: nil, on: controller) }
    }

    private func readCatalog() async -> EntityIconCatalog? {
        if let catalog { return catalog }
        catalog = try? await session.client.entityIconCatalog()
        return catalog
    }

    private func picked(_ image: UIImage) {
        guard let subject = picking else { return }
        picking = nil
        Task { [weak self] in
            guard let jpeg = await ProfilePhotoPicker.jpeg(image), let self, let controller else { return }
            await apply(subject, jpeg: jpeg, on: controller)
        }
    }

    /// The picker's Done: the name first, then the icon; whether both were
    /// taken. A refusal is said over the sheet, which stays.
    private func commit(_ subject: Subject, _ change: EntityIconPickerViewController.Change, on host: UIViewController) async -> Bool {
        if let name = change.name {
            do {
                switch subject.target {
                case .task(let id):
                    guard await session.engine.rename(kind: "task", id: id, title: name) != nil else { throw AgentClientError.invalidResponse }
                case .channel(let id):
                    let channel = MessagingRules.finishedName(name)
                    if !channel.isEmpty { _ = try await session.engine.messaging.update(id, .init(name: channel)) }
                case .space:
                    break
                }
            } catch {
                Alerts.show(Strings.EntityIcons.renameFailed(Self.shown(subject)), Store.describe(error), on: host)
                return false
            }
        }
        if let icon = change.icon { return await apply(subject, icon: icon, on: host) }
        if let color = change.retint { return await apply(subject, retint: color, on: host) }
        return true
    }

    /// Sets `jpeg` (nil takes the icon away) or `icon` and hands the server's
    /// answer on; whether it took it.
    @discardableResult
    private func apply(_ subject: Subject, jpeg: Data? = nil, icon: EntityIcon? = nil, retint: String? = nil, on host: UIViewController) async -> Bool {
        do {
            let answer = if let icon { try await session.client.setEntityIcon(subject.target, icon: icon) }
                         else if let retint { try await session.client.retintEntityIcon(subject.target, color: retint) }
                         else { try await session.client.setEntityIcon(subject.target, jpeg: jpeg) }
            if case .channel = subject.target, let value = answer["channel"],
               let channel = try? JSONDecoder().decode(MessagingWire.Channel.self, from: JSONEncoder().encode(value)) {
                await session.engine.messaging.changed(channel)
            }
            changed?(subject.target)
            return true
        } catch {
            Alerts.show(Strings.EntityIcons.failed(Self.shown(subject)), Store.describe(error), on: host)
            return false
        }
    }

    /// Its name as an alert says it: a channel's with its hash.
    private static func shown(_ subject: Subject) -> String {
        if case .channel = subject.target, !subject.name.isEmpty { return "#" + subject.name }
        return subject.name
    }
}
#endif
