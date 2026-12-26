#if canImport(UIKit)
import PhotosUI
import UIKit
import UniformTypeIdentifiers

/// The system's photo picker, for a library the app hasn't been let read:
/// it runs outside the app and needs no permission, so nothing is asked,
/// as desktop's file picker asks nothing. Its picks come back in the order
/// picked, as soon as it is gone, each read when asked for (one in iCloud
/// may take a while); a picker closed with nothing picked is `onCancel`.
@MainActor
final class LibrarySystemPicker: NSObject, PHPickerViewControllerDelegate {
    struct Item {
        var isVideo: Bool
        var read: LibraryChoice
    }

    var onCancel: (() -> Void)?
    private let onPick: ([Item]) -> Void
    /// Kept until it is closed: the picker holds its delegate weakly.
    private var kept: LibrarySystemPicker?

    private init(onPick: @escaping ([Item]) -> Void) {
        self.onPick = onPick
    }

    /// The picker's settings: no library given, so it asks no permission.
    static func configuration(limit: Int, videos: Bool) -> PHPickerConfiguration {
        var configuration = PHPickerConfiguration()
        configuration.filter = videos ? .any(of: [.images, .videos]) : .images
        // Its 0 is any number.
        configuration.selectionLimit = limit == .max ? 0 : limit
        configuration.selection = .ordered
        // The original, not a transcode: pictures are converted on adding.
        configuration.preferredAssetRepresentationMode = .current
        return configuration
    }

    @discardableResult
    static func present(from host: UIViewController, options: LibraryPicker.Options, onPick: @escaping ([Item]) -> Void) -> LibrarySystemPicker {
        let chooser = LibrarySystemPicker(onPick: onPick)
        chooser.kept = chooser
        let picker = PHPickerViewController(configuration: configuration(limit: options.limit, videos: options.videos))
        picker.delegate = chooser
        host.present(picker, animated: true)
        return chooser
    }

    nonisolated func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        let providers = results.map { Provided(provider: $0.itemProvider) }
        MainActor.assumeIsolated {
            let items = providers.map { provided in
                Item(isVideo: provided.isVideo, read: { await Self.read(provided) })
            }
            picker.dismiss(animated: true) { [self] in
                items.isEmpty ? onCancel?() : onPick(items)
                kept = nil
            }
        }
    }

    /// A picked photo or video as a pick. The picker's file lives only
    /// inside its callback, so it is copied out there.
    nonisolated private static func read(_ item: Provided) async -> LibraryPick? {
        let provider = item.provider
        let type: UTType = item.isVideo ? .movie : .image
        let copy: URL? = await withCheckedContinuation { continuation in
            _ = provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { @Sendable url, _ in
                guard let url else { return continuation.resume(returning: nil) }
                let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
                let target = folder.appendingPathComponent(url.lastPathComponent)
                do {
                    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                    try FileManager.default.copyItem(at: url, to: target)
                    continuation.resume(returning: target)
                } catch {
                    try? FileManager.default.removeItem(at: folder)
                    continuation.resume(returning: nil)
                }
            }
        }
        guard let copy else { return nil }
        defer { try? FileManager.default.removeItem(at: copy.deletingLastPathComponent()) }
        let named = provider.suggestedName.map { name in UTType(filenameExtension: copy.pathExtension).map { LibraryPicker.named(name, type: $0) } ?? name }
        var pick = LibraryPicker.document(copy, videos: true)
        pick?.name = named ?? copy.lastPathComponent
        return pick
    }
}

/// A picked item's provider. NSItemProvider may be used from any thread
/// (its loads call back on their own queues), but this SDK doesn't mark it
/// Sendable.
private struct Provided: @unchecked Sendable {
    let provider: NSItemProvider
    var isVideo: Bool { provider.hasItemConformingToTypeIdentifier(UTType.movie.identifier) }
}
#endif
