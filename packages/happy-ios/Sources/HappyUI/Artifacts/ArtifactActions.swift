#if canImport(UIKit)
import HappyCore
import UIKit

/// What a person does to an artifact beside opening it, from the Artifacts
/// list's hold menu and from an editor's bar menu: renames it (kept and
/// sent like any rename, docs/offline-first.md), and, where the computer
/// keeps pictures (`artifactImages`), chooses or removes its picture. And
/// the Artifacts list's "New": a todo list or a document, named, then open.
@MainActor
final class ArtifactActions {
    private let session: Session
    private weak var controller: UIViewController?
    private var picking: String?
    private lazy var picker = ProfilePhotoPicker { [weak self] in self?.picked($0) }

    init(session: Session, controller: UIViewController) {
        self.session = session
        self.controller = controller
    }

    /// Rename and the picture's actions, read when the menu opens: the
    /// picture's name and whether it has one now. `renamed` hears the name
    /// as it is set, for a screen showing it.
    func menu(_ artifactId: String, renamed: ((String) -> Void)? = nil) -> UIMenuElement {
        UIDeferredMenuElement.uncached { [weak self] completion in
            guard let self else { return completion([]) }
            Task { @MainActor in completion(await self.elements(artifactId, renamed: renamed)) }
        }
    }

    private func elements(_ artifactId: String, renamed: ((String) -> Void)?) async -> [UIMenuElement] {
        guard session.gate.allows(.contentWrite) else { return [] }
        let artifact = await session.engine.artifacts.current.items.first { $0.id == artifactId }
        var elements: [UIMenuElement] = [
            UIAction(title: Strings.Artifacts.rename, image: UIImage(systemName: "pencil")) { [weak self] _ in
                self?.rename(artifactId, title: artifact?.title ?? "", renamed: renamed)
            },
        ]
        guard (try? await session.client.health())?.capabilities?.artifactImages == true else { return elements }
        elements.append(UIAction(title: Strings.Artifacts.choosePicture, image: UIImage(systemName: "photo")) { [weak self] _ in
            self?.choosePicture(artifactId)
        })
        if let image = artifact?.image, !image.isEmpty {
            elements.append(UIAction(title: Strings.Artifacts.removePicture, image: UIImage(systemName: "photo.badge.minus"), attributes: .destructive) { [weak self] _ in
                self?.removePicture(artifactId)
            })
        }
        return elements
    }

    func rename(_ artifactId: String, title: String, renamed: ((String) -> Void)?) {
        guard let controller else { return }
        Self.ask(Strings.Artifacts.renameTitle, text: title, confirm: Strings.Artifacts.save, on: controller) { [session] text in
            guard text != title else { return }
            renamed?(text)
            let intents = session.engine.intents
            Task { _ = try? await intents.enqueue(.rename, target: artifactId, value: .object(["title": .string(text), "kind": .string("artifact")])) }
        }
    }

    func choosePicture(_ artifactId: String) {
        guard let controller else { return }
        picking = artifactId
        picker.present(from: controller)
    }

    private func picked(_ image: UIImage) {
        guard let artifactId = picking else { return }
        picking = nil
        change { client in
            guard let jpeg = await ProfilePhotoPicker.jpeg(image) else { throw AgentClientError.invalidResponse }
            return try await client.setArtifactImage(artifactId, data: jpeg)
        }
    }

    func removePicture(_ artifactId: String) {
        change { client in try await client.removeArtifactImage(artifactId) }
    }

    /// A picture's change, shown in the list at once from the computer's
    /// answer, before its event comes.
    private func change(_ work: @escaping @Sendable (AgentClient) async throws -> ArtifactSummary) {
        Task { [session, weak self] in
            do {
                await session.engine.artifacts.add(try await work(session.client))
            } catch {
                guard let controller = self?.controller else { return }
                Alerts.show(Strings.Artifacts.pictureFailedTitle, Strings.Artifacts.pictureFailed(Self.reason(error)), on: controller)
            }
        }
    }

    // MARK: New

    /// "New": a todo list or a document, when the computer makes them and
    /// the person's role may write. Nil hides it.
    func newMenu(opened: @escaping (ArtifactSummary) -> Void) async -> UIMenu? {
        guard session.gate.allows(.contentWrite), (try? await session.client.health())?.capabilities?.collaborativeArtifacts == true else { return nil }
        return UIMenu(title: Strings.Artifacts.new, children: [
            UIAction(title: Strings.Artifacts.newDocument, image: UIImage(systemName: "doc.richtext")) { [weak self] _ in
                self?.create("rich_document", title: Strings.Artifacts.newDocument, opened: opened)
            },
            UIAction(title: Strings.Artifacts.newTodoList, image: UIImage(systemName: "checklist")) { [weak self] _ in
                self?.create("todo", title: Strings.Artifacts.newTodoList, opened: opened)
            },
        ])
    }

    private func create(_ type: String, title: String, opened: @escaping (ArtifactSummary) -> Void) {
        guard let controller else { return }
        Self.ask(title, text: "", confirm: Strings.Artifacts.create, on: controller) { [session, weak self] name in
            Task {
                do {
                    let artifact = try await session.client.createArtifact(type: type, title: name)
                    await session.engine.artifacts.add(artifact)
                    opened(artifact)
                } catch {
                    guard let controller = self?.controller else { return }
                    Alerts.show(Strings.Artifacts.notMadeTitle, Strings.Artifacts.notMade(Self.reason(error)), on: controller)
                }
            }
        }
    }

    // MARK: Pieces

    /// A name asked for, trimmed; `confirm` stays off while it is blank.
    static func ask(_ title: String, text: String, confirm: String, on controller: UIViewController, done: @escaping (String) -> Void) {
        let alert = UIAlertController(title: title, message: nil, preferredStyle: .alert)
        let action = UIAlertAction(title: confirm, style: .default) { [weak alert] _ in
            let name = alert?.textFields?.first?.text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            if !name.isEmpty { done(name) }
        }
        func blank(_ text: String?) -> Bool { (text ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        alert.addTextField { field in
            field.text = text
            field.placeholder = Strings.Artifacts.namePlaceholder
            field.autocapitalizationType = .sentences
            field.clearButtonMode = .whileEditing
            field.accessibilityIdentifier = "artifact-name"
            field.addAction(UIAction { [weak field, weak action] _ in action?.isEnabled = !blank(field?.text) }, for: .editingChanged)
        }
        action.isEnabled = !blank(text)
        alert.addAction(UIAlertAction(title: Strings.Artifacts.cancel, style: .cancel))
        alert.addAction(action)
        controller.present(alert, animated: true)
    }

    private static func reason(_ error: Error) -> String {
        if let refusal = Strings.refusal(error) { return refusal }
        if case AgentClientError.status(_, _, let message?) = error, !message.isEmpty { return message }
        return error.localizedDescription
    }
}
#endif
