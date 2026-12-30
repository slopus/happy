#if canImport(UIKit)
import HappyCore
import QuickLook
import UIKit

/// Where a previewed file's bytes come from: the paired computer for an
/// agent's (`MediaLoader`), a channel for an attachment (`ChannelMedia`).
@MainActor
protocol ChatFileSource: AnyObject {
    /// The whole file `media` names, at `url`; false when it couldn't be read.
    func download(_ media: Media, to url: URL) async -> Bool
}

extension MediaLoader: ChatFileSource {}

/// A tool's document, a task file or a channel attachment,
/// shown in Quick Look, or a 3D model in the model viewer: its bytes are read into a folder of its own in the
/// caches, under the name it was presented with, previewed from there, and
/// removed when the preview closes.
@MainActor
final class FilePreview: NSObject, QLPreviewControllerDataSource, QLPreviewControllerDelegate {
    private let name: String
    private let mimeType: String
    private let download: @MainActor (URL) async -> Bool
    private let folder = FilePreview.root.appendingPathComponent(UUID().uuidString, isDirectory: true)
    private var url: URL?

    private static var cleared = false

    /// Where previews are read to; what a preview left (the app ended while
    /// one showed) goes at the next launch's first preview. Not when a
    /// computer is forgotten: the folders aren't filed by computer, and
    /// clearing them all would pull the file from under another computer's
    /// open preview.
    static let root = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("Agents/files", isDirectory: true)

    init(loader: ChatFileSource, media: Media) {
        name = (media.item.name as NSString).lastPathComponent
        mimeType = media.item.mimeType
        download = { await loader.download(media, to: $0) }
    }

    init(client: AgentClient, file: ContextFile) {
        name = file.name
        mimeType = "application/octet-stream"
        download = { url in
            do {
                try await client.download(file, to: url)
                return true
            } catch { return false }
        }
    }

    // The folder goes with the preview: a model's viewer holds this one while it shows.
    deinit { try? FileManager.default.removeItem(at: folder) }

    /// Nil when the bytes could not be read. A 3D model opens in the
    /// model viewer, as desktop's FilePreview shows one, with the file's
    /// Share and Save in its header; anything else in Quick Look, whose own
    /// share button saves it to Files.
    func controller() async -> UIViewController? {
        // By its name, else its `model/*` type: read under its format's
        // extension then, which is what the readers go by.
        if let format = ModelFormat(path: name, mimeType: mimeType) {
            let exports = MediaExportAction.offered(mimeType: mimeType, name: name)
            let file = ModelFormat(path: name) == nil ? "\(name.isEmpty ? "model" : name).\(format.rawValue)" : name
            return ModelViewController.presented(name: name, format: format, exports: exports) { [self] in await read(file) }
        }
        guard await read(name) != nil else { return nil }
        let controller = QLPreviewController()
        controller.dataSource = self
        controller.delegate = self
        return controller
    }

    /// The whole file, read once into this preview's own folder.
    private func read(_ name: String) async -> URL? {
        if let url { return url }
        if !Self.cleared {
            Self.cleared = true
            let root = Self.root
            await Task.detached(priority: .userInitiated) { try? FileManager.default.removeItem(at: root) }.value
        }
        let target = folder.appendingPathComponent(name.isEmpty ? "file" : name)
        guard await download(target) else { return nil }
        url = target
        return target
    }

    nonisolated func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }

    nonisolated func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> any QLPreviewItem {
        MainActor.assumeIsolated { (url ?? URL(fileURLWithPath: "/dev/null")) as NSURL }
    }

    nonisolated func previewControllerDidDismiss(_ controller: QLPreviewController) {
        MainActor.assumeIsolated {
            let folder = folder
            Task.detached(priority: .utility) { try? FileManager.default.removeItem(at: folder) }
        }
    }
}
#endif
