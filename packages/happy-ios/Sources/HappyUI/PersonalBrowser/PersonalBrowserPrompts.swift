#if canImport(UIKit)
import HappyCore
import PhotosUI
import UIKit
import UniformTypeIdentifiers

/// The page's native questions, asked with the phone's own: an alert for
/// `alert`, `confirm`, `prompt` and leaving the page, an action sheet for a
/// `<select>`, and Photos or Files for a file chooser. One at a time,
/// oldest first; one answered on the computer meanwhile is put away.
@MainActor
final class PersonalBrowserPrompts: NSObject, UIDocumentPickerDelegate, PHPickerViewControllerDelegate {
    private unowned let host: PersonalBrowserViewController
    private var waiting: [PersonalBrowserPrompt] = []
    /// The prompt on screen.
    private(set) var presented: String?
    /// Answered here, or put away: never asked again.
    private var handled: Set<String> = []
    private weak var shownController: UIViewController?

    init(host: PersonalBrowserViewController) { self.host = host }

    func update(_ prompts: [PersonalBrowserPrompt]) {
        waiting = prompts.filter { !handled.contains($0.id) }
        if let presented, !prompts.contains(where: { $0.id == presented }) {
            handled.insert(presented)
            self.presented = nil
            if let shownController, shownController.presentingViewController != nil {
                shownController.dismiss(animated: true) { [weak self] in self?.next() }
                return
            }
        }
        next()
    }

    private func next() {
        guard presented == nil, let prompt = waiting.first(where: { !handled.contains($0.id) }), host.viewIfLoaded?.window != nil else { return }
        if let other = host.presentedViewController {
            // Something else is up, or going: ask once it has gone.
            if other.isBeingDismissed { DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { [weak self] in self?.next() } }
            return
        }
        presented = prompt.id
        let controller = make(prompt)
        shownController = controller
        host.present(controller, animated: true)
    }

    private func finish(_ id: String) {
        handled.insert(id)
        if presented == id { presented = nil }
        DispatchQueue.main.async { [weak self] in self?.next() }
    }

    private func answer(_ id: String, _ answer: PersonalBrowserAnswer) {
        host.answer(id, answer)
        finish(id)
    }

    private func make(_ prompt: PersonalBrowserPrompt) -> UIViewController {
        typealias Words = Strings.PersonalBrowser
        let id = prompt.id
        switch prompt.kind {
        case .dialog(let dialog, let message, let defaultPrompt, let url):
            let site = PersonalBrowserPresentation.host(url)
            if dialog == .beforeunload {
                let alert = UIAlertController(title: Words.leavePage, message: Words.leavePageMessage, preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: Words.stay, style: .cancel) { [weak self] _ in self?.answer(id, .dialog(accept: false, text: nil)) })
                alert.addAction(UIAlertAction(title: Words.leave, style: .destructive) { [weak self] _ in self?.answer(id, .dialog(accept: true, text: nil)) })
                return alert
            }
            let alert = UIAlertController(title: site.isEmpty ? nil : site, message: message, preferredStyle: .alert)
            alert.view.accessibilityIdentifier = "personal-browser-dialog"
            switch dialog {
            case .alert:
                alert.addAction(UIAlertAction(title: Words.ok, style: .default) { [weak self] _ in self?.answer(id, .dialog(accept: true, text: nil)) })
            case .confirm:
                alert.addAction(UIAlertAction(title: Words.cancel, style: .cancel) { [weak self] _ in self?.answer(id, .dialog(accept: false, text: nil)) })
                alert.addAction(UIAlertAction(title: Words.ok, style: .default) { [weak self] _ in self?.answer(id, .dialog(accept: true, text: nil)) })
            case .prompt:
                alert.addTextField { field in
                    field.text = defaultPrompt
                    field.accessibilityIdentifier = "personal-browser-dialog-field"
                }
                alert.addAction(UIAlertAction(title: Words.cancel, style: .cancel) { [weak self] _ in self?.answer(id, .dialog(accept: false, text: nil)) })
                alert.addAction(UIAlertAction(title: Words.ok, style: .default) { [weak self, weak alert] _ in
                    self?.answer(id, .dialog(accept: true, text: alert?.textFields?.first?.text ?? ""))
                })
            case .beforeunload:
                break
            }
            return alert
        case .select(let options, let selectedIndex):
            let sheet = UIAlertController(title: nil, message: nil, preferredStyle: .actionSheet)
            sheet.view.accessibilityIdentifier = "personal-browser-select"
            for option in options {
                let label = option.label.isEmpty ? " " : option.label
                let title = option.index == selectedIndex ? "✓ \(label)" : label
                let action = UIAlertAction(title: option.group.map { "\($0) · \(title)" } ?? title, style: .default) { [weak self] _ in
                    self?.answer(id, .select(index: option.index))
                }
                action.isEnabled = !option.disabled
                sheet.addAction(action)
            }
            sheet.addAction(UIAlertAction(title: Words.cancel, style: .cancel) { [weak self] _ in self?.answer(id, .select(index: nil)) })
            anchor(sheet)
            return sheet
        case .file(let multiple, let accept):
            let sheet = UIAlertController(title: Words.uploadFile, message: nil, preferredStyle: .actionSheet)
            sheet.view.accessibilityIdentifier = "personal-browser-file"
            if let filter = Self.photos(accept) {
                sheet.addAction(UIAlertAction(title: Words.photoLibrary, style: .default) { [weak self] _ in
                    var configuration = PHPickerConfiguration()
                    configuration.filter = filter
                    configuration.selectionLimit = multiple ? 0 : 1
                    let picker = PHPickerViewController(configuration: configuration)
                    picker.delegate = self
                    self?.presentPicker(picker)
                })
            }
            sheet.addAction(UIAlertAction(title: Words.chooseFile, style: .default) { [weak self] _ in
                let picker = UIDocumentPickerViewController(forOpeningContentTypes: Self.types(accept), asCopy: true)
                picker.allowsMultipleSelection = multiple
                picker.delegate = self
                self?.presentPicker(picker)
            })
            sheet.addAction(UIAlertAction(title: Words.cancel, style: .cancel) { [weak self] _ in self?.answer(id, .file(uploadIds: [])) })
            anchor(sheet)
            return sheet
        }
    }

    /// An iPad's sheet points at the page.
    private func anchor(_ sheet: UIAlertController) {
        guard host.traitCollection.userInterfaceIdiom == .pad, let popover = sheet.popoverPresentationController else { return }
        popover.sourceView = host.page
        popover.sourceRect = CGRect(origin: CGPoint(x: host.page.bounds.midX, y: host.page.bounds.midY), size: .zero)
        popover.permittedArrowDirections = []
    }

    /// The chooser's picker, once its sheet has gone; the prompt stays on
    /// screen until the picker answers.
    private func presentPicker(_ picker: UIViewController) {
        shownController = picker
        DispatchQueue.main.async { [weak self] in self?.host.present(picker, animated: true) }
    }

    // MARK: Files

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let id = presented else { return }
        finish(id)
        Task { [weak self] in
            let files = await Task.detached { urls.compactMap { url in (try? Data(contentsOf: url)).map { (name: url.lastPathComponent, data: $0) } } }.value
            self?.host.answer(id, files: files)
        }
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        guard let id = presented else { return }
        answer(id, .file(uploadIds: []))
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        guard let id = presented else { return }
        guard !results.isEmpty else { answer(id, .file(uploadIds: [])); return }
        finish(id)
        let providers = results.map(\.itemProvider)
        Task { [weak self] in
            var files: [(name: String, data: Data)] = []
            for provider in providers {
                if let file = await Self.load(provider) { files.append(file) }
            }
            self?.host.answer(id, files: files)
        }
    }

    /// A picked photo or video's bytes, read while its file exists.
    private static func load(_ provider: NSItemProvider) async -> (name: String, data: Data)? {
        guard let type = provider.registeredTypeIdentifiers.first else { return nil }
        let suggested = provider.suggestedName
        return await withCheckedContinuation { continuation in
            provider.loadFileRepresentation(forTypeIdentifier: type) { url, _ in
                guard let url, let data = try? Data(contentsOf: url) else { continuation.resume(returning: nil); return }
                let ext = url.pathExtension
                let name = suggested.map { ext.isEmpty || $0.hasSuffix(".\(ext)") ? $0 : "\($0).\(ext)" } ?? url.lastPathComponent
                continuation.resume(returning: (name, data))
            }
        }
    }

    /// The input's `accept` as the types Files offers: extensions, MIME
    /// types and their `/*` families; anything when it says nothing.
    nonisolated static func types(_ accept: String?) -> [UTType] {
        let parts = (accept ?? "").split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces).lowercased() }.filter { !$0.isEmpty }
        let types = parts.compactMap { part -> UTType? in
            if part.hasPrefix(".") { return UTType(filenameExtension: String(part.dropFirst())) }
            switch part {
            case "image/*": return .image
            case "video/*": return .movie
            case "audio/*": return .audio
            case "*/*": return .item
            default: return UTType(mimeType: part)
            }
        }
        return types.isEmpty ? [.item] : types
    }

    /// What Photos offers for `accept`, or nil when it takes neither
    /// pictures nor videos.
    nonisolated static func photos(_ accept: String?) -> PHPickerFilter? {
        guard let accept, !accept.trimmingCharacters(in: .whitespaces).isEmpty else { return .any(of: [.images, .videos]) }
        let types = types(accept)
        if types.contains(.item) { return .any(of: [.images, .videos]) }
        let images = types.contains { $0.conforms(to: .image) }
        let videos = types.contains { $0.conforms(to: .movie) || $0.conforms(to: .video) }
        switch (images, videos) {
        case (true, true): return .any(of: [.images, .videos])
        case (true, false): return .images
        case (false, true): return .videos
        case (false, false): return nil
        }
    }
}
#endif
