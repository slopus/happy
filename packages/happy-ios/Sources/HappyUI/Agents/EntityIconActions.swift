#if canImport(UIKit)
import HappyCore
import HappyWire
import UIKit

/// Change Icon… and Remove Icon for a task, a Space or a channel, as
/// desktop's menus offer them where the server keeps icons
/// (`capabilities.entityAvatars`). Nothing is drawn changed before the
/// server answers: a channel's answer goes to the messaging list at once,
/// a task's comes back as `task.updated`, and a Space's screen reads its
/// list again (`changed`). A refusal is said in an alert naming what the
/// icon was for, with the server's own reason.
@MainActor
final class EntityIconActions {
    private let session: Session
    private weak var controller: UIViewController?
    private var picking: (target: EntityIconTarget, name: String)?
    private lazy var picker = ProfilePhotoPicker { [weak self] in self?.picked($0) }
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
    func menuItems(_ target: EntityIconTarget, name: String, set: Bool) -> [MenuItem] {
        var items = [MenuItem(title: Strings.EntityIcons.change, icon: "image-outline") { [weak self] in self?.choose(target, name: name) }]
        if set { items.append(MenuItem(title: Strings.EntityIcons.remove, icon: "trash-outline") { [weak self] in self?.remove(target, name: name) }) }
        return items
    }

    /// The same, for a native menu.
    func menuActions(_ target: EntityIconTarget, name: String, set: Bool) -> [UIMenuElement] {
        menuItems(target, name: name, set: set).map { item in
            UIAction(title: item.title, image: Glyphs.image(item.icon, size: 20)) { _ in item.run() }
        }
    }

    func choose(_ target: EntityIconTarget, name: String) {
        guard let controller else { return }
        picking = (target, name)
        picker.present(from: controller)
    }

    func remove(_ target: EntityIconTarget, name: String) {
        send(target, name: name, jpeg: nil)
    }

    private func picked(_ image: UIImage) {
        guard let (target, name) = picking else { return }
        picking = nil
        Task { [weak self] in
            guard let jpeg = await ProfilePhotoPicker.jpeg(image) else { return }
            self?.send(target, name: name, jpeg: jpeg)
        }
    }

    private func send(_ target: EntityIconTarget, name: String, jpeg: Data?) {
        Task { [session, weak self] in
            do {
                let answer = try await session.client.setEntityIcon(target, jpeg: jpeg)
                if case .channel = target, let value = answer["channel"],
                   let channel = try? JSONDecoder().decode(MessagingWire.Channel.self, from: JSONEncoder().encode(value)) {
                    await session.engine.messaging.changed(channel)
                }
                self?.changed?(target)
            } catch {
                guard let controller = self?.controller else { return }
                Alerts.show(Strings.EntityIcons.failed(name), Store.describe(error), on: controller)
            }
        }
    }
}
#endif
