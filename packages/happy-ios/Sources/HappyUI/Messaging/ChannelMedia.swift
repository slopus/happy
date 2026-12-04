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

    func tile(_ file: MessagingWire.File) -> UIView {
        if file.kind == .document {
            let button = UIButton(type: .system)
            var style = UIButton.Configuration.tinted()
            style.title = file.name
            style.titleLineBreakMode = .byTruncatingMiddle
            let size = ByteCountFormatter.string(fromByteCount: Int64(file.size), countStyle: .file)
            style.subtitle = [size, file.document?.pages.map(Strings.Messaging.pageCount)].compactMap { $0 }.joined(separator: " · ")
            style.image = Glyphs.image("document-outline", size: 24)
            style.imagePadding = 10
            style.titleAlignment = .leading
            style.cornerStyle = .medium
            button.contentHorizontalAlignment = .leading
            button.configuration = style
            button.addAction(UIAction { [weak self] _ in self?.open(file) }, for: .touchUpInside)
            return button
        }
        let variant: MessagingWire.FileVariant? = file.kind == .video ? .poster : (file.photo?.preview != nil ? .preview : nil)
        let placeholder = file.video?.poster?.thumbhash ?? file.photo?.preview?.thumbhash ?? file.photo?.thumbhash
        let duration = file.video.map { Self.duration($0.durationMs) }
        let tile = ChannelMediaTile(placeholder: placeholder, duration: duration, name: file.name) { [weak self] in self?.open(file) }
        if file.kind == .photo || file.video?.poster != nil {
            tile.load { [weak self] in
                guard let self else { return nil }
                return await picture(file, variant: variant, pixels: 1100)
            }
        }
        return tile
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

    private static func duration(_ ms: Double) -> String {
        let total = Int(ms.isFinite ? min(86_400_000, max(0, ms / 1000)) : 0)
        if total >= 3600 { return String(format: "%d:%02d:%02d", total / 3600, total / 60 % 60, total % 60) }
        return String(format: "%d:%02d", total / 60, total % 60)
    }
}

@MainActor
private final class ChannelMediaTile: UIControl {
    private let image = UIImageView()
    private let play = UIImageView(image: Glyphs.image("play-circle", size: 42))
    private let badge = UILabel()
    private var loading: Task<Void, Never>?

    init(placeholder: String?, duration: String?, name: String, open: @escaping @MainActor () -> Void) {
        super.init(frame: .zero)
        isAccessibilityElement = true
        accessibilityTraits = .button
        accessibilityLabel = [name, duration].compactMap { $0 }.joined(separator: ", ")
        backgroundColor = UIColor(Palette.messageOwn)
        clipsToBounds = true
        layer.cornerRadius = 10
        layer.cornerCurve = .continuous
        image.contentMode = .scaleAspectFill
        image.image = ThumbHashImages.image(placeholder)
        addSubview(image)
        if let duration {
            play.tintColor = .white
            play.contentMode = .center
            addSubview(play)
            badge.text = duration
            badge.textAlignment = .center
            badge.font = UIFont.monospacedDigitSystemFont(ofSize: 12, weight: .semibold)
            badge.textColor = .white
            badge.backgroundColor = UIColor.black.withAlphaComponent(0.68)
            badge.layer.cornerRadius = 5
            badge.clipsToBounds = true
            addSubview(badge)
        }
        addAction(UIAction { _ in open() }, for: .touchUpInside)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
    deinit { loading?.cancel() }

    func load(_ read: @escaping @MainActor () async -> UIImage?) {
        loading = Task { [weak self] in
            guard let picture = await read(), !Task.isCancelled, let self else { return }
            image.image = picture
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let layout = MessageMediaTileLayout(size: bounds.size, badge: badge.sizeThatFits(bounds.size))
        image.frame = bounds
        play.frame = layout.play
        badge.frame = layout.duration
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
