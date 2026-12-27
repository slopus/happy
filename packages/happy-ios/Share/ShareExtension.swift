import HappyCore
import HappyShare
import Intents
import UIKit

/// The share extension's way in: what the system hands over goes to the
/// share sheet (`ShareViewController`), and the request ends with it.
final class ShareExtension: UIViewController {
    private var sheet: ShareViewController?
    /// This sheet's own: another app's may be open beside it.
    private let temporary = FileManager.default.temporaryDirectory.appendingPathComponent("share-" + UUID().uuidString, isDirectory: true)

    override func viewDidLoad() {
        super.viewDidLoad()
        clearLeftovers()
        guard let group = Bundle.main.bundleIdentifier.flatMap(ShareGroup.init(extension:)) else { return end(sent: false) }
        // Without the group nothing was left here: the same as signed out.
        let services = ShareServices(group: group) ?? ShareServices(snapshot: { nil }, source: group.access, pictures: { _ in NoPictures() })
        let parcels = (extensionContext?.inputItems ?? []).compactMap { $0 as? NSExtensionItem }.map {
            ShareParcel(providers: $0.attachments ?? [], title: $0.attributedTitle?.string, words: $0.attributedContentText?.string)
        }
        let target = (extensionContext?.intent as? INSendMessageIntent)?.conversationIdentifier.flatMap(ShareTarget.init(identifier:))
        let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group.id)
        let sheet = ShareViewController(parcels: parcels, target: target, services: services, temporary: temporary,
                                        own: [URL(fileURLWithPath: NSHomeDirectory()), container].compactMap { $0 }) { [weak self] sent in self?.end(sent: sent) }
        self.sheet = sheet
        addChild(sheet)
        view.addSubview(sheet.view)
        sheet.didMove(toParent: self)
        NotificationCenter.default.addObserver(forName: .NSExtensionHostWillEnterForeground, object: nil, queue: .main) { [weak sheet] _ in
            MainActor.assumeIsolated { sheet?.returned() }
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        sheet?.view.frame = view.bounds
    }

    private func end(sent: Bool) {
        try? FileManager.default.removeItem(at: temporary)
        if sent { extensionContext?.completeRequest(returningItems: nil) }
        else { extensionContext?.cancelRequest(withError: CocoaError(.userCancelled)) }
    }

    /// A sheet that was swiped away, or killed, removed nothing.
    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        if isBeingDismissed || view.window == nil { try? FileManager.default.removeItem(at: temporary) }
    }

    private func clearLeftovers() {
        let folder = FileManager.default.temporaryDirectory
        Task.detached(priority: .utility) {
            let day = Date().addingTimeInterval(-24 * 3600)
            for url in (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.contentModificationDateKey])) ?? [] where url.lastPathComponent.hasPrefix("share-") {
                let changed = try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate
                if (changed ?? .distantPast) < day { try? FileManager.default.removeItem(at: url) }
            }
        }
    }
}

private struct NoPictures: PictureKeep {
    func picture(_ path: String, thumbhash: String?) -> Data? { nil }
    func keepPicture(_ data: Data, path: String, thumbhash: String?) {}
}
