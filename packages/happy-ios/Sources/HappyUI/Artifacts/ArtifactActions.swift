#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// What a person does to an artifact beside opening it, from the Artifacts
/// list's hold menu and from an editor's bar menu: Edit, the picker where
/// its name and, where the computer keeps pictures (`artifactImages`,
/// `entityAvatars`), its icon change. And the Artifacts list's "New": a
/// todo list or a document, named, then open.
@MainActor
final class ArtifactActions {
    private let session: Session
    private weak var controller: UIViewController?
    private lazy var edits = controller.map { EntityIconActions(session: session, controller: $0) }

    init(session: Session, controller: UIViewController) {
        self.session = session
        self.controller = controller
    }

    /// Edit, read when the menu opens. `renamed` hears the name as it is
    /// set, for a screen showing it.
    func menu(_ artifactId: String, renamed: ((String) -> Void)? = nil) -> UIMenuElement {
        UIDeferredMenuElement.uncached { [weak self] completion in
            guard let self else { return completion([]) }
            Task { @MainActor in completion(await self.edit(artifactId, renamed: renamed)) }
        }
    }

    /// Edit, for its name and picture together: greyed where the person's
    /// role may not write.
    private func edit(_ artifactId: String, renamed: ((String) -> Void)?) async -> [UIMenuElement] {
        let artifact = await session.engine.artifacts.current.items.first { $0.id == artifactId }
        let editable = EntityIconActions.may(session, artifact?.canEdit, else: session.gate.allows(.contentWrite))
        return [UIAction(title: Strings.EntityIcons.edit, image: Glyphs.image("create-outline", size: 20), identifier: .init("entity-edit"),
                         attributes: editable ? [] : .disabled) { [weak self] _ in
            Task { await self?.edits?.editArtifact(artifactId, renamed: renamed) }
        }]
    }

    /// Whether the computer keeps artifacts' pictures.
    static func iconsOffered(_ session: Session) async -> Bool {
        let capabilities = (try? await session.client.health())?.capabilities
        return capabilities?.artifactImages == true || capabilities?.entityAvatars == true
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
