#if canImport(UIKit)
import AVKit
import HappyCore
import HappyLayout
import QuickLook
import UIKit

/// The authenticated range source used for both inline previews and the
/// full file. Each channel gets its own cache key for every variant.
@MainActor
final class ChannelMedia {
    private let channelId: String
    private let client: AgentClient
    private let library: MediaLibrary
    private weak var host: UIViewController?
    private var playerStream: MediaStream?
    private var document: ChannelDocument?

    init(session: Session, channelId: String, host: UIViewController) {
        self.channelId = channelId
        client = session.client
        library = session.media ?? MediaLibrary(namespace: "messaging/preview/\(session.accountID)", directory: FileManager.default.temporaryDirectory.appendingPathComponent("messaging-preview-\(ClientID.make())", isDirectory: true))
        self.host = host
    }

    private func source(_ file: MessagingWire.File, _ variant: MessagingWire.FileVariant? = nil) -> (String, MediaSource) {
        ("messaging/\(channelId)/\(file.digest)/\(variant?.rawValue ?? "original")/\(file.photo?.preview?.digest ?? file.video?.poster?.digest ?? "")",
         client.messagingMedia(channelId, file: file, variant: variant))
    }

    /// The files the transcript shows, by digest, and the sends' files on
    /// this phone by piece ID: what the chat's media keys name.
    var files: [String: MessagingWire.File] = [:]
    var sent: [String: URL] = [:]
    private let pictures = NSCache<NSString, UIImage>()

    /// The file an attachment's key (`Media.key`) names.
    func file(_ key: String) -> MessagingWire.File? {
        guard key.hasPrefix("attachment/") else { return nil }
        return files[String(key.dropFirst("attachment/".count))]
    }

    private func picture(_ file: MessagingWire.File, variant: MessagingWire.FileVariant? = nil, pixels: Int) async -> UIImage? {
        let (id, source) = source(file, variant)
        guard let bytes = try? await library.downloads.data(id, source: source) else { return nil }
        return await Task.detached(priority: .userInitiated) { Images.decode(bytes, maxPixels: pixels) }.value
    }

    func open(_ file: MessagingWire.File) {
        guard let host, host.presentedViewController == nil else { return }
        switch file.kind {
        case .photo:
            let viewer = ChannelPhotoViewer(name: file.name, thumbhash: file.photo?.thumbhash)
            let navigation = UINavigationController(rootViewController: viewer)
            navigation.modalPresentationStyle = .fullScreen
            host.present(navigation, animated: true)
            viewer.load { [weak self] in await self?.picture(file, pixels: 4608) }
        case .video:
            let (id, source) = source(file)
            let stream = MediaStream(downloads: library.downloads, id: id, source: source, name: file.name, mimeType: file.mime)
            let controller = AVPlayerViewController()
            let player = AVPlayer(playerItem: AVPlayerItem(asset: stream.asset()))
            playerStream = stream
            controller.player = player
            controller.modalPresentationStyle = .fullScreen
            host.present(controller, animated: true) { player.play() }
        case .document:
            openDocument(file)
        }
    }

    private func openDocument(_ file: MessagingWire.File) {
        guard document == nil else { return }
        let preview = ChannelDocument()
        document = preview
        preview.onClose = { [weak self] in self?.document = nil }
        let (id, source) = source(file)
        let library = library
        let name = file.name
        Task { [weak self] in
            do {
                try await library.downloads.complete(id, source: source)
                let url = library.store.completeURL(id)
                let controller = try await preview.controller(file: url, name: name)
                guard let host = self?.host, host.viewIfLoaded?.window != nil, host.presentedViewController == nil else {
                    preview.close()
                    return
                }
                if let exported = preview.url, QLPreviewController.canPreview(exported as NSURL) {
                    host.present(controller, animated: true)
                } else {
                    preview.share(from: host)
                }
            } catch {
                preview.close()
                if let host = self?.host, host.viewIfLoaded?.window != nil { Alerts.show(Strings.Messaging.attach, Strings.Messaging.attachmentOpenFailed, on: host) }
            }
        }
    }

}

/// The transcript's pictures, as the chat reads its own (`ChatMediaView`):
/// a photo's preview or a video's poster, through the channel's file
/// route; a send's from its copy on this phone.
extension ChannelMedia: ChatMediaSource {
    func cachedImage(_ key: String, pixels: Int) -> UIImage? {
        pictures.object(forKey: "\(key)#\(pixels)" as NSString)
    }

    func image(_ key: String, pixels: Int) async -> UIImage? {
        var image: UIImage?
        if let file = file(key) {
            let variant: MessagingWire.FileVariant? = file.kind == .video ? .poster : (file.photo?.preview != nil ? .preview : nil)
            guard file.kind == .photo || file.video?.poster != nil else { return nil }
            image = await picture(file, variant: variant, pixels: pixels)
        } else if key.hasPrefix("sent/"), let url = sent[String(key.dropFirst("sent/".count))] {
            image = await Task.detached(priority: .userInitiated) { (try? Data(contentsOf: url)).flatMap { Images.decode($0, maxPixels: pixels) } }.value
        }
        if let image { pictures.setObject(image, forKey: "\(key)#\(pixels)" as NSString) }
        return image
    }

    /// A video's length for its badge; it plays from the channel when tapped.
    func download(_ key: String) -> ChatDownload? {
        guard let video = file(key)?.video else { return nil }
        return ChatDownload(boardKey: "messaging/\(channelId)/\(key)", duration: video.durationMs / 1000)
    }
}

/// A real full-screen scroll view: the image fits at rest and pinches to 5×.
@MainActor
private final class ChannelPhotoViewer: UIViewController, UIScrollViewDelegate {
    private let scroll = UIScrollView()
    private let image = UIImageView()
    private let waiting = UIActivityIndicatorView(style: .large)
    private let failure = UILabel()
    private var loading: Task<Void, Never>?
    private var laidOut = CGSize.zero

    init(name: String, thumbhash: String?) {
        image.image = ThumbHashImages.image(thumbhash)
        super.init(nibName: nil, bundle: nil)
        title = name
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
    deinit { loading?.cancel() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .done, primaryAction: UIAction { [weak self] _ in self?.dismiss(animated: true) })
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.delegate = self
        scroll.maximumZoomScale = 5
        scroll.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        image.contentMode = .scaleAspectFit
        scroll.addSubview(image)
        view.addSubview(scroll)
        waiting.color = .white
        waiting.startAnimating()
        view.addSubview(waiting)
        failure.text = Strings.Messaging.attachmentOpenFailed
        failure.textColor = .white
        failure.textAlignment = .center
        failure.numberOfLines = 0
        failure.isHidden = true
        view.addSubview(failure)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        scroll.frame = view.safeAreaLayoutGuide.layoutFrame
        let layout = MessagePhotoViewerLayout(viewport: scroll.bounds.size, spinner: waiting.intrinsicContentSize, label: failure.sizeThatFits(scroll.bounds.size))
        if laidOut != scroll.bounds.size {
            laidOut = scroll.bounds.size
            scroll.setZoomScale(1, animated: false)
            image.frame = layout.image
            scroll.contentSize = layout.image.size
        }
        waiting.frame = view.convert(layout.spinner, from: scroll)
        failure.frame = view.convert(layout.failure, from: scroll)
    }

    func viewForZooming(in scrollView: UIScrollView) -> UIView? { image }

    func load(_ read: @escaping @MainActor () async -> UIImage?) {
        loading = Task { [weak self] in
            let full = await read()
            guard let self, !Task.isCancelled else { return }
            waiting.stopAnimating()
            if let full { image.image = full } else { failure.isHidden = false }
        }
    }
}

@MainActor
private final class ChannelDocument: NSObject, QLPreviewControllerDataSource, QLPreviewControllerDelegate {
    private let folder = FilePreview.root.appendingPathComponent("messaging-\(ClientID.make())", isDirectory: true)
    private(set) var url: URL?
    var onClose: (() -> Void)?

    func controller(file: URL, name: String) async throws -> QLPreviewController {
        let basename = (name as NSString).lastPathComponent
        let target = folder.appendingPathComponent(basename.isEmpty || basename == "." || basename == ".." ? "Attachment" : basename)
        let folder = folder
        try await Task.detached(priority: .utility) {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            do { try FileManager.default.linkItem(at: file, to: target) }
            catch { try FileManager.default.copyItem(at: file, to: target) }
        }.value
        url = target
        let preview = QLPreviewController()
        preview.dataSource = self
        preview.delegate = self
        return preview
    }

    func share(from host: UIViewController) {
        guard let url else { close(); return }
        let share = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        share.popoverPresentationController?.sourceView = host.view
        share.popoverPresentationController?.sourceRect = host.view.bounds
        share.completionWithItemsHandler = { [weak self] _, _, _, _ in self?.close() }
        host.present(share, animated: true)
    }

    func close() {
        onClose?()
        let folder = folder
        Task.detached { try? FileManager.default.removeItem(at: folder) }
    }

    nonisolated func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }
    nonisolated func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> any QLPreviewItem {
        MainActor.assumeIsolated { (url ?? folder) as NSURL }
    }
    nonisolated func previewControllerDidDismiss(_ controller: QLPreviewController) { MainActor.assumeIsolated { close() } }
}
#endif
