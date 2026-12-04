#if canImport(UIKit)
import AVFoundation
import HappyCore
import ImageIO
import PhotosUI
import UniformTypeIdentifiers
import UIKit

/// Keeps files out of memory and out of the picker’s ephemeral directory.
/// The resulting bytes never change after they have been hashed.
@MainActor
final class ChannelFilePicker: NSObject, PHPickerViewControllerDelegate, UIDocumentPickerDelegate, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    private let directory: URL
    private weak var host: UIViewController?
    private var remaining = 0
    var onPreparing: ((Bool) -> Void)?
    var onFiles: (([MessagingDraftFile]) -> Void)?

    init(directory: URL) { self.directory = directory }

    func show(from host: UIViewController, anchor: UIView, remaining: Int) {
        guard remaining > 0 else { return }
        self.host = host
        self.remaining = remaining
        let sheet = UIAlertController(title: Strings.Messaging.attach, message: nil, preferredStyle: .actionSheet)
        sheet.addAction(UIAlertAction(title: Strings.Messaging.photoLibrary, style: .default) { [weak self] _ in self?.photos() })
        if UIImagePickerController.isSourceTypeAvailable(.camera) {
            sheet.addAction(UIAlertAction(title: Strings.Messaging.camera, style: .default) { [weak self] _ in self?.camera() })
        }
        sheet.addAction(UIAlertAction(title: Strings.Messaging.files, style: .default) { [weak self] _ in self?.documents() })
        sheet.addAction(UIAlertAction(title: Strings.Common.cancel, style: .cancel))
        sheet.popoverPresentationController?.sourceView = anchor
        sheet.popoverPresentationController?.sourceRect = anchor.bounds
        host.present(sheet, animated: true)
    }

    private func photos() {
        let picker = PHPickerViewController(configuration: LibrarySystemPicker.configuration(limit: remaining, videos: true))
        picker.delegate = self
        host?.present(picker, animated: true)
    }

    private func camera() {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.mediaTypes = UIImagePickerController.availableMediaTypes(for: .camera)?.filter { [UTType.image.identifier, UTType.movie.identifier].contains($0) } ?? [UTType.image.identifier]
        picker.delegate = self
        host?.present(picker, animated: true)
    }

    private func documents() {
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.item], asCopy: true)
        picker.delegate = self
        picker.allowsMultipleSelection = remaining > 1
        host?.present(picker, animated: true)
    }

    nonisolated func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        let providers = results.map { Provider($0.itemProvider) }
        MainActor.assumeIsolated {
            picker.dismiss(animated: true)
            guard !providers.isEmpty else { return }
            let chosen = Array(providers.prefix(remaining))
            prepare(count: chosen.count) { directory in
                var files: [MessagingDraftFile] = []
                for provider in chosen {
                    if let file = try? await Self.load(provider, directory: directory) { files.append(file) }
                }
                return files
            }
        }
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        let chosen = Array(urls.prefix(remaining))
        prepare(count: urls.count) { directory in
            var files: [MessagingDraftFile] = []
            for url in chosen {
                if let file = try? await Self.stage(url, directory: directory) { files.append(file) }
            }
            return files
        }
    }

    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { picker.dismiss(animated: true) }

    func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
        if let url = info[.mediaURL] as? URL {
            // The system owns this temporary URL; stay presented until it
            // has been copied and normalized in our own directory.
            prepare(count: 1, finished: { picker.dismiss(animated: true) }) { directory in
                (try? await Self.stage(url, directory: directory, name: "Video.\(url.pathExtension)", type: .movie)).map { [$0] } ?? []
            }
        } else if let image = info[.originalImage] as? UIImage {
            picker.dismiss(animated: true)
            prepare(count: 1) { directory in
                guard let bytes = image.jpegData(compressionQuality: 0.92) else { return [] }
                let temporary = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".jpg")
                defer { try? FileManager.default.removeItem(at: temporary) }
                guard (try? bytes.write(to: temporary)) != nil else { return [] }
                return (try? await Self.stage(temporary, directory: directory, name: "Photo.jpg", type: .jpeg)).map { [$0] } ?? []
            }
        } else { picker.dismiss(animated: true) }
    }

    private func prepare(count: Int, finished: (() -> Void)? = nil, job: @escaping @Sendable (URL) async -> [MessagingDraftFile]) {
        guard count > 0 else { return }
        onPreparing?(true)
        Task { [self] in
            let directory = directory
            let files = await Task.detached(priority: .userInitiated) { await job(directory) }.value
            onFiles?(files)
            onPreparing?(false)
            finished?()
            if files.count < count, let host {
                let message = count > remaining ? Strings.Messaging.attachmentLimit : Strings.Messaging.attachmentFailed
                if let transition = host.transitionCoordinator { transition.animate(alongsideTransition: nil) { _ in Alerts.show(Strings.Messaging.attach, message, on: host) } }
                else { Alerts.show(Strings.Messaging.attach, message, on: host) }
            }
        }
    }

    private struct Provider: @unchecked Sendable { let item: NSItemProvider; init(_ item: NSItemProvider) { self.item = item } }

    nonisolated private static func load(_ provider: Provider, directory: URL) async throws -> MessagingDraftFile {
        let base: UTType = provider.item.hasItemConformingToTypeIdentifier(UTType.movie.identifier) ? .movie : .image
        let identifier = provider.item.registeredTypeIdentifiers.first { UTType($0)?.conforms(to: base) == true } ?? base.identifier
        let copy: URL = try await withCheckedThrowingContinuation { continuation in
            _ = provider.item.loadFileRepresentation(forTypeIdentifier: identifier) { url, error in
                guard let url else { return continuation.resume(throwing: error ?? CocoaError(.fileReadUnknown)) }
                let temporary = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
                let copied = temporary.appendingPathComponent(url.lastPathComponent)
                do {
                    try FileManager.default.createDirectory(at: temporary, withIntermediateDirectories: true)
                    try FileManager.default.copyItem(at: url, to: copied)
                    continuation.resume(returning: copied)
                } catch { try? FileManager.default.removeItem(at: temporary); continuation.resume(throwing: error) }
            }
        }
        defer { try? FileManager.default.removeItem(at: copy.deletingLastPathComponent()) }
        let ext = copy.pathExtension
        let suggested = provider.item.suggestedName.map { ext.isEmpty || $0.lowercased().hasSuffix("." + ext.lowercased()) ? $0 : $0 + "." + ext }
        return try await stage(copy, directory: directory, name: suggested, type: UTType(identifier) ?? base)
    }

    nonisolated private static func stage(_ original: URL, directory: URL, name: String? = nil, type: UTType? = nil) async throws -> MessagingDraftFile {
        let scoped = original.startAccessingSecurityScopedResource()
        defer { if scoped { original.stopAccessingSecurityScopedResource() } }
        let information = try original.resourceValues(forKeys: [.contentTypeKey, .fileSizeKey, .isRegularFileKey])
        guard information.isRegularFile == true, let size = information.fileSize, size > 0 else { throw CocoaError(.fileReadUnknown) }
        let content = information.contentType.flatMap { $0 == .data ? nil : $0 } ?? UTType(filenameExtension: original.pathExtension) ?? type ?? .data
        let photo = content.conforms(to: .image)
        let video = content.conforms(to: .movie) || content.conforms(to: .video)
        let limit = (photo ? 50 : 1024) * 1024 * 1024
        guard size <= limit else { throw CocoaError(.fileReadTooLarge) }
        var filename = ((name ?? original.lastPathComponent) as NSString).lastPathComponent
        if filename.isEmpty || filename == "." || filename == ".." { filename = "Attachment" }
        let heic = content.conforms(to: .heic) || content.conforms(to: .heif) || ["heic", "heif"].contains(original.pathExtension.lowercased())
        if heic { filename = (filename as NSString).deletingPathExtension + ".jpg" }
        let id = ClientID.make()
        let folder = directory.appendingPathComponent(id, isDirectory: true)
        let target = folder.appendingPathComponent(heic ? "content.jpg" : "content.\(original.pathExtension)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        do {
            if heic {
                guard let source = CGImageSourceCreateWithURL(original as CFURL, nil),
                      let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: 8192] as CFDictionary) else { throw CocoaError(.fileReadCorruptFile) }
                try jpeg(image, to: target, quality: 0.92)
            } else {
                try FileManager.default.copyItem(at: original, to: target)
            }
            let bytes = try target.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? size
            guard bytes <= limit else { throw CocoaError(.fileReadTooLarge) }
            var poster: URL?
            if video {
                let images = AVAssetImageGenerator(asset: AVURLAsset(url: target))
                images.appliesPreferredTrackTransform = true
                images.maximumSize = CGSize(width: 1280, height: 1280)
                let frame = try await images.image(at: .zero)
                let path = folder.appendingPathComponent("poster.jpg")
                try jpeg(frame.image, to: path, quality: 0.83)
                guard (try path.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? .max) <= 5 * 1024 * 1024 else { throw CocoaError(.fileReadTooLarge) }
                poster = path
            }
            return try MessagingDraftFile(id: id, url: target, name: filename, mime: heic ? "image/jpeg" : content.preferredMIMEType ?? "application/octet-stream", size: bytes, poster: poster)
        } catch {
            try? FileManager.default.removeItem(at: folder)
            throw error
        }
    }

    nonisolated private static func jpeg(_ image: CGImage, to target: URL, quality: Double) throws {
        guard let output = CGImageDestinationCreateWithURL(target as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else { throw CocoaError(.fileWriteUnknown) }
        CGImageDestinationAddImage(output, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        guard CGImageDestinationFinalize(output) else { throw CocoaError(.fileWriteUnknown) }
    }
}
#endif
