#if canImport(UIKit)
import HappyCore
import HappyIcons
import Photos
import UIKit
import UniformTypeIdentifiers

/// Does a `MediaExportAction` with a whole file, read from the computer,
/// channel or artifact first (the source's `shareable`), never a
/// thumbnail: Share hands it to the share sheet; Save to Photos adds it to
/// the library with add-only access (`NSPhotoLibraryAddUsageDescription`),
/// asked for on the first save; Save to Files exports a copy through the
/// document picker; Copy Image puts its bytes on the pasteboard as their
/// own type. A save or copy that works taps and tells VoiceOver; one that
/// doesn't says why in an alert. Android's `MediaExporter` does the same.
@MainActor
enum MediaExport {
    static func title(_ action: MediaExportAction) -> String {
        switch action {
        case .share: Strings.MediaExport.share
        case .saveToPhotos: Strings.MediaExport.saveToPhotos
        case .saveToFiles: Strings.MediaExport.saveToFiles
        case .copyImage: Strings.MediaExport.copyImage
        case .copyText: Strings.MediaExport.copyText
        }
    }

    static func image(_ action: MediaExportAction) -> UIImage {
        .icon(.ionicons(icon(action)), size: 22)
    }

    private static func icon(_ action: MediaExportAction) -> String {
        switch action {
        case .share: "share-outline"
        case .saveToPhotos: "image-outline"
        case .saveToFiles: "folder-outline"
        case .copyImage, .copyText: "copy-outline"
        }
    }

    /// The share glyph a header or top bar carries, the one place a file's
    /// actions are reached from on every screen: its menu is worked out as
    /// it opens (`offered` may change while the screen shows), and each
    /// item reads the file with `file` first.
    static func barItem(
        host: UIViewController,
        identifier: String,
        offered: @escaping @MainActor () -> [MediaExportAction]?,
        file: @escaping @MainActor () async -> URL?
    ) -> UIBarButtonItem {
        let item = UIBarButtonItem(image: .icon(.ionicons("share-outline"), size: 22), menu: nil)
        item.menu = UIMenu(children: [UIDeferredMenuElement.uncached { [weak host] done in
            guard let host, let offered = offered() else { return done([]) }
            // An iPad's sheets point at the bar's trailing end, where the glyph is.
            let bar: UIView
            if let navigationBar = host.navigationController?.navigationBar { bar = navigationBar } else { bar = host.view }
            let rect = CGRect(x: bar.bounds.maxX - 44, y: 0, width: 44, height: bar.bounds.height)
            done(actions(offered, host: host, source: bar, rect: rect, file: file))
        }])
        item.accessibilityLabel = Strings.MediaExport.actions
        item.accessibilityIdentifier = identifier
        return item
    }

    /// The same for a lifted message's menu (`MessageLiftOverlay`), under
    /// the message's own Share…: the file's is Share file….
    static func menuItems(_ offered: [MediaExportAction], host: UIViewController, source: UIView, rect: CGRect, file: @escaping @MainActor () async -> URL?) -> [MenuItem] {
        offered.map { action in
            MenuItem(title: action == .share ? Strings.Shares.shareFile : title(action), icon: icon(action)) { [weak host, weak source] in
                Task { @MainActor in
                    let url = await file()
                    guard let host else { return }
                    guard let url else { return failed(Strings.MediaExport.readFailed, from: host) }
                    // The row may have gone from the list meanwhile.
                    let shown = source.flatMap { $0.window == nil ? nil : $0 }
                    await perform(action, url: url, host: host, source: shown ?? host.view, rect: shown == nil ? CGRect(x: host.view.bounds.midX, y: host.view.bounds.midY, width: 1, height: 1) : rect)
                }
            }
        }
    }

    /// A menu's items for `offered`: each reads the file with `file`, then
    /// does its action from `host`, its sheets pointing at `source`'s
    /// `rect` on an iPad. `busy` hears when a read starts and ends;
    /// `underShare`: a message's own Share… is over them, so the file's is
    /// Share file….
    static func actions(
        _ offered: [MediaExportAction],
        host: UIViewController,
        source: UIView,
        rect: CGRect? = nil,
        busy: ((Bool) -> Void)? = nil,
        underShare: Bool = false,
        file: @escaping @MainActor () async -> URL?
    ) -> [UIAction] {
        offered.map { action in
            UIAction(title: underShare && action == .share ? Strings.Shares.shareFile : title(action), image: image(action), identifier: UIAction.Identifier("media-export-\(action.rawValue)")) { [weak host, weak source] _ in
                Task { @MainActor in
                    busy?(true)
                    let url = await file()
                    busy?(false)
                    guard let host, let source else { return }
                    guard let url else { return failed(Strings.MediaExport.readFailed, from: host) }
                    await perform(action, url: url, host: host, source: source, rect: rect ?? source.bounds)
                }
            }
        }
    }

    /// The same actions as an action sheet over `host`, for a hold on
    /// something that is no control of its own and lifts no message.
    static func sheet(
        _ offered: [MediaExportAction],
        title: String?,
        host: UIViewController,
        source: UIView,
        rect: CGRect,
        file: @escaping @MainActor () async -> URL?,
        share: MenuItem? = nil,
        reply: MenuItem? = nil,
        forward: MenuItem? = nil
    ) -> UIAlertController {
        let sheet = UIAlertController(title: title, message: nil, preferredStyle: .actionSheet)
        func run(_ action: MediaExportAction) {
            Task { @MainActor [weak host, weak source] in
                let url = await file()
                guard let host, let source else { return }
                guard let url else { return failed(Strings.MediaExport.readFailed, from: host) }
                await perform(action, url: url, host: host, source: source, rect: rect)
            }
        }
        if let reply { sheet.addAction(UIAlertAction(title: reply.title, style: .default) { _ in reply.run() }) }
        if let forward { sheet.addAction(UIAlertAction(title: forward.title, style: .default) { _ in forward.run() }) }
        // Share first: the message's Share… (its link); the file's own is Share file….
        if let share { sheet.addAction(UIAlertAction(title: share.title, style: .default) { _ in share.run() }) }
        for action in offered {
            let title = share != nil && action == .share ? Strings.Shares.shareFile : Self.title(action)
            sheet.addAction(UIAlertAction(title: title, style: .default) { [weak host, weak source] _ in
                Task { @MainActor in
                    let url = await file()
                    guard let host, let source else { return }
                    guard let url else { return failed(Strings.MediaExport.readFailed, from: host) }
                    await perform(action, url: url, host: host, source: source, rect: rect)
                }
            })
        }
        sheet.addAction(UIAlertAction(title: Strings.cancel, style: .cancel))
        sheet.popoverPresentationController?.sourceView = source
        sheet.popoverPresentationController?.sourceRect = rect
        return sheet
    }

    static func perform(_ action: MediaExportAction, url: URL, host: UIViewController, source: UIView, rect: CGRect) async {
        switch action {
        case .share:
            let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
            sheet.popoverPresentationController?.sourceView = source
            sheet.popoverPresentationController?.sourceRect = rect
            top(host).present(sheet, animated: true)
        case .saveToFiles:
            let picker = UIDocumentPickerViewController(forExporting: [url], asCopy: true)
            top(host).present(picker, animated: true)
        case .saveToPhotos:
            await saveToPhotos(url, host: host)
        case .copyImage:
            if await copyImage(url) { done(Strings.MediaExport.copied) } else { failed(Strings.MediaExport.copyFailed, from: host) }
        case .copyText:
            let words = await Task.detached(priority: .userInitiated) { try? String(contentsOf: url, encoding: .utf8) }.value
            if let words { UIPasteboard.general.string = words; done(Strings.MediaExport.copiedText) } else { failed(Strings.MediaExport.copyFailed, from: host) }
        }
    }

    private static func saveToPhotos(_ url: URL, host: UIViewController) async {
        let status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
        guard status == .authorized || status == .limited else {
            let alert = UIAlertController(title: Strings.MediaExport.photosDenied, message: Strings.MediaExport.photosDeniedBody, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: Strings.cancel, style: .cancel))
            alert.addAction(UIAlertAction(title: Strings.MediaExport.openSettings, style: .default) { _ in
                if let settings = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(settings) }
            })
            top(host).present(alert, animated: true)
            return
        }
        let video = UTType(filenameExtension: url.pathExtension)?.conforms(to: .movie) == true
        do {
            // Photos runs this on its own queue: main-actor isolated, it would trap.
            try await PHPhotoLibrary.shared().performChanges { @Sendable in
                PHAssetCreationRequest.forAsset().addResource(with: video ? .video : .photo, fileURL: url, options: nil)
            }
            done(Strings.MediaExport.savedToPhotos)
        } catch {
            failed(Strings.MediaExport.saveFailed, from: host)
        }
    }

    /// The file's own bytes under its own type, so a paste gets the
    /// original; a type the pasteboard doesn't know goes as its picture.
    private static func copyImage(_ url: URL) async -> Bool {
        guard let data = await Task.detached(priority: .userInitiated, operation: { try? Data(contentsOf: url) }).value else { return false }
        if let type = UTType(filenameExtension: url.pathExtension), type.conforms(to: .image), UIImage(data: data) != nil {
            UIPasteboard.general.setItems([[type.identifier: data]])
            return true
        }
        guard let image = UIImage(data: data) else { return false }
        UIPasteboard.general.image = image
        return true
    }

    private static func done(_ message: String) {
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        UIAccessibility.post(notification: .announcement, argument: message)
    }

    private static func failed(_ message: String, from host: UIViewController) {
        let alert = UIAlertController(title: message, message: nil, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: Strings.MediaExport.ok, style: .default))
        top(host).present(alert, animated: true)
    }

    private static func top(_ host: UIViewController) -> UIViewController {
        var top = host
        while let presented = top.presentedViewController, !presented.isBeingDismissed { top = presented }
        return top
    }

    /// A folder of its own in the temporary directory for one shared file,
    /// so two files of one name never meet.
    nonisolated static func folder() -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("MediaExport/\(UUID().uuidString)", isDirectory: true)
    }

    /// `name` as a file's name: its leaf, with the extension `mimeType`
    /// says where it has none, so the share sheet and Photos know it.
    nonisolated static func fileName(_ name: String, mimeType: String?) -> String {
        var leaf = (name as NSString).lastPathComponent
        if leaf.isEmpty || leaf == "/" { leaf = "file" }
        guard (leaf as NSString).pathExtension.isEmpty, let mimeType,
              let ext = UTType(mimeType: String(mimeType.split(separator: ";").first ?? ""))?.preferredFilenameExtension else { return leaf }
        return "\(leaf).\(ext)"
    }
}
#endif
