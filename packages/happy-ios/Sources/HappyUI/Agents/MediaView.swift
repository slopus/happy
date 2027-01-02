#if canImport(UIKit)
import HappyCore
import HappyIcons
import HappyLayout
import UIKit

/// The screen that can load a conversation's pictures and recordings, found
/// up the responder chain from the view that shows one.
@MainActor
protocol ChatMediaProviding: AnyObject {
    var chatMedia: ChatMediaSource? { get }
}

/// A conversation's pictures and recordings by `ChatMedia.key`, decoded off
/// the main thread at no more than `pixels` on their longer side. A
/// recording's picture is its first frame.
@MainActor
protocol ChatMediaSource: AnyObject {
    func cachedImage(_ key: String, pixels: Int) -> UIImage?
    func image(_ key: String, pixels: Int) async -> UIImage?
    /// The download behind a key, where the source keeps its media on this
    /// phone (`MediaLibrary`); nil for one it doesn't.
    func download(_ key: String) -> ChatDownload?
    /// Puts where the download is on the board, read off the main thread.
    func publishDownload(_ key: String)
    /// An item's whole file, for what plays its frames; nil when it can't be read now.
    func fileBytes(_ key: String) async -> Data?
}

extension ChatMediaSource {
    func fileBytes(_ key: String) async -> Data? { nil }
    func download(_ key: String) -> ChatDownload? { nil }
    func publishDownload(_ key: String) {}
}

/// One media file on its way to this phone, as a tile follows it: its
/// progress on `DownloadBoard` under `boardKey`, and a video's length once
/// known, for the badge.
struct ChatDownload: Equatable {
    var boardKey: String
    var duration: Double?
}

/// Desktop's MediaImageTile and MediaVideoTile: the thumbhash in
/// `surface-pressed` from the first frame, the picture faded in over it
/// (`ImageFade`), a hairline over the whole tile and corners rounded 8. A
/// recording shows its first frame under Telegram's play button; a tap
/// plays it at once, streaming. A file still to download shows Telegram's
/// ring (the arrow, or how far it is) and its size in the badge; a video
/// its length there too. A picture that failed keeps its placeholder
/// under a quiet glyph and is asked for again when the computer is back
/// (`MediaLoader.retry`).
final class ChatMediaView: UIView, UploadRingTile, DownloadShowing {
    nonisolated static let radius: CGFloat = 8
    static let playIconSize: CGFloat = 22

    private let placeholder = UIImageView()
    private let picture = UIImageView()
    private let outline = UIView()
    private let failure = UIImageView()
    /// Still going to the computer: the tile dimmed under its ring.
    private let dim = UIView()
    /// The upload's or download's ring, and a video's play button.
    private(set) var ring: MediaRingView?
    /// The size, a video's length, how much is here.
    private(set) var badge: MediaBadgeView?
    /// "+N" over the last picture a message shows, for the ones it doesn't.
    private(set) var more: UILabel?
    private var failed = false
    private var media: ChatMedia?
    private var loadedPixels = 0
    private var task: Task<Void, Never>?
    /// A reconnect can arrive before the old request finishes failing.
    private var retryPending = false
    /// The download it follows, and where it is.
    private(set) var download: ChatDownload?
    private(set) var downloadPhase: DownloadPhase?

    /// Rounded by whoever shows it (the onboarding chat's run), its hairline with it.
    func round(_ corners: UICornerConfiguration) {
        cornerConfiguration = corners
        outline.cornerConfiguration = corners
    }

    /// The thumbhash shown under the picture, for tests.
    var placeholderImage: UIImage? { placeholder.image }
    var pictureImage: UIImage? { picture.image }
    /// What it shows, for tests.
    var item: ChatMedia? { media }

    override init(frame: CGRect) {
        super.init(frame: frame)
        clipsToBounds = true
        layer.cornerRadius = Self.radius
        layer.cornerCurve = .continuous
        backgroundColor = UIColor(Palette.surfacePressed)
        isUserInteractionEnabled = false
        // Its own element in a row that shows media, so it can be found and opened.
        isAccessibilityElement = true
        accessibilityIdentifier = "media"
        placeholder.contentMode = .scaleToFill
        picture.contentMode = .scaleAspectFit
        for view in [placeholder, picture] {
            view.clipsToBounds = true
            addSubview(view)
        }
        failure.contentMode = .center
        failure.image = .icon(.ionicons("image-outline"), size: Self.playIconSize - 2)
        failure.tintColor = UIColor(Palette.mediaFailed)
        failure.isHidden = true
        addSubview(failure)
        dim.isUserInteractionEnabled = false
        dim.backgroundColor = UIColor(Palette.uploadDim)
        dim.isHidden = true
        addSubview(dim)
        NotificationCenter.default.addObserver(self, selector: #selector(retry(_:)), name: MediaLoader.retry, object: nil)
        outline.isUserInteractionEnabled = false
        outline.layer.cornerRadius = Self.radius
        outline.layer.cornerCurve = .continuous
        outline.layer.borderWidth = 1
        addSubview(outline)
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeTrait.self]) { (self: Self, _) in self.updateOutline() }
        updateOutline()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    /// A square of a grid (the profile's shared media): the picture fills
    /// it, cropped, with no corners or hairline of its own.
    var fills = false {
        didSet {
            placeholder.contentMode = fills ? .scaleAspectFill : .scaleToFill
            picture.contentMode = fills ? .scaleAspectFill : .scaleAspectFit
            layer.cornerRadius = fills ? 0 : Self.radius
            outline.isHidden = fills
        }
    }

    /// Nil lets go of the picture.
    func apply(_ media: ChatMedia?) {
        guard media != self.media else { return }
        // Only how it is sending changed: the picture stays as it is.
        var same = media
        same?.upload = self.media?.upload
        if let media, same == self.media {
            self.media = media
            follow(media.upload)
            followDownload()
            showMore()
            return
        }
        task?.cancel()
        task = nil
        retryPending = false
        self.media = media
        let covers = fills || media?.covers == true
        placeholder.contentMode = covers ? .scaleAspectFill : .scaleToFill
        picture.contentMode = covers ? .scaleAspectFill : .scaleAspectFit
        // One shape with what is over it: no round corners at its top.
        let corners: CACornerMask = media?.squareTop == true ? .bottom : .all
        layer.maskedCorners = corners
        outline.layer.maskedCorners = corners
        // A channel's picture is rounded corner by corner as its run's
        // bubbles are, with no hairline.
        if media?.corners != nil {
            if layer.mask == nil { layer.mask = CAShapeLayer() }
            outline.isHidden = true
        } else if layer.mask != nil {
            layer.mask = nil
            outline.isHidden = fills
        }
        shapeCorners()
        loadedPixels = 0
        setFailed(false)
        // Now, not once it is on screen: its first frame shows it.
        placeholder.image = ThumbHashImages.image(media?.thumbhash)
        picture.layer.removeAllAnimations()
        picture.alpha = 1
        picture.image = nil
        isAccessibilityElement = media?.thumbnail != true
        accessibilityLabel = media?.label
        accessibilityTraits = media?.isVideo == true ? .button : .image
        accessibilityValue = Strings.mediaLoading
        follow(media?.upload)
        followDownload()
        showMore()
        setNeedsLayout()
        loadIfNeeded()
    }

    private func makeRing() -> MediaRingView {
        if let ring { return ring }
        let ring = MediaRingView()
        insertSubview(ring, belowSubview: outline)
        self.ring = ring
        ring.isHidden = more?.isHidden == false
        setNeedsLayout()
        return ring
    }

    /// "+N" darkens the tile, in place of its ring and glyph. While the
    /// picture is still going to the computer, its ring is what shows.
    private func showMore() {
        let count = media?.upload == nil ? media?.more ?? 0 : 0
        if count > 0, more == nil {
            let more = UILabel()
            more.font = Fonts.ui(.semiBold, size: 22)
            more.textColor = UIColor(Palette.mediaBadgeText)
            more.backgroundColor = UIColor(Palette.mediaBadge)
            more.textAlignment = .center
            more.isAccessibilityElement = false
            insertSubview(more, aboveSubview: failure)
            self.more = more
        }
        more?.text = count > 0 ? "+\(count)" : nil
        more?.isHidden = count == 0
        ring?.isHidden = count > 0
    }

    // MARK: Uploading

    /// The board key this tile shows the ring of, if any.
    private var following: String?

    /// Shows `upload`'s ring and asks `UploadRings` for its frames.
    private func follow(_ upload: ChatUpload?) {
        if let following, following != upload?.key { UploadRings.shared.forget(self, key: following) }
        following = upload?.key
        guard let upload else {
            dim.isHidden = true
            refreshRing(animated: false)
            return
        }
        UploadRings.shared.show(self, key: upload.key)
        setUpload(UploadRings.shared.phase(upload.key), animated: false)
    }

    /// Where its bytes are: what `UploadRings` applies, a frame at a time.
    func setUpload(_ phase: UploadPhase?, animated: Bool) {
        guard let upload = media?.upload else { return }
        let ring = makeRing()
        let state: MediaRingView.State
        if upload.failed { state = .failed }
        else {
            switch phase {
            case nil, .preparing: state = .waiting
            case .uploading(let share): state = .progress(share)
            case .done: state = .done
            }
        }
        badge?.setLines([])
        let going = state != .done
        if going {
            ring.set(state, animated: animated)
            dim.isHidden = false
            dim.alpha = 1
        } else if animated, !dim.isHidden {
            // Sent: the ring shrinks away, then a video's play button shows.
            ring.set(.done, animated: true)
            UIView.animate(withDuration: 0.25) { self.dim.alpha = 0 } completion: { _ in
                guard self.ring?.state == .done else { return }
                self.dim.isHidden = true
                if self.media?.isVideo == true { self.ring?.set(.play, animated: false) }
            }
        } else {
            dim.isHidden = true
            ring.set(media?.isVideo == true ? .play : .done, animated: false)
        }
        switch state {
        case .waiting: accessibilityValue = Strings.Upload.waiting
        case .progress(let share): accessibilityValue = Strings.Upload.uploading(Int((share * 100).rounded(.down)))
        case .failed: accessibilityValue = Strings.Upload.failed
        default: accessibilityValue = picture.image == nil ? Strings.mediaLoading : Strings.mediaLoaded
        }
    }

    // MARK: Downloading

    /// Follows the download behind the tile, once its source can be found.
    private func followDownload() {
        let found = media.flatMap { $0.upload == nil && !$0.thumbnail ? source()?.download($0.key) : nil }
        if let old = download?.boardKey, old != found?.boardKey { DownloadRings.shared.forget(self, key: old) }
        download = found
        guard let found else {
            downloadPhase = nil
            refreshRing(animated: false)
            return
        }
        DownloadRings.shared.show(self, key: found.boardKey)
        let phase = DownloadRings.shared.phase(found.boardKey)
        if phase == nil, let media { source()?.publishDownload(media.key) }
        setDownload(phase, animated: false)
    }

    /// Where the download is: what `DownloadRings` applies, a frame at a time.
    func setDownload(_ phase: DownloadPhase?, animated: Bool) {
        let was = downloadPhase
        downloadPhase = phase
        refreshRing(animated: animated)
        // Here now: the picture it waited for.
        if phase?.isComplete == true, was?.isComplete != true, picture.image == nil || media?.isVideo == true {
            task?.cancel()
            task = nil
            retryPending = false
            loadedPixels = 0
            setFailed(false)
            loadIfNeeded()
        }
    }

    /// Its video was tapped and waits for its first range: the spinner.
    func setStarting(_ starting: Bool) {
        refreshRing(animated: false)
    }

    /// The ring and badge for what it shows now, when it isn't uploading.
    private func refreshRing(animated: Bool) {
        guard let media, media.upload == nil else { return }
        let video = media.isVideo
        if download == nil {
            if video { makeRing().set(.play, animated: false) } else { ring?.set(.done, animated: false) }
            badge?.setLines([])
            return
        }
        let starting = download.map { DownloadRings.shared.isStarting($0.boardKey) } ?? false
        let state = MediaRingView.state(downloadPhase, video: video, starting: starting)
        if state == .done { ring?.set(.done, animated: animated) } else { makeRing().set(state, animated: animated) }
        var lines: [String] = []
        if video, let duration = download?.duration { lines.append(MediaSizeText.duration(duration)) }
        if let phase = downloadPhase, !phase.isComplete || (video && lines.isEmpty), let size = MediaSizeText.text(phase) { lines.append(size) }
        if !lines.isEmpty, badge == nil {
            let badge = MediaBadgeView()
            insertSubview(badge, belowSubview: outline)
            self.badge = badge
        }
        badge?.setLines(lines)
        setNeedsLayout()
        if failed, downloadPhase.map({ !$0.isComplete }) == true { setFailed(false) }
        switch downloadPhase {
        case .remote(let total)?: accessibilityValue = total.map { Strings.Download.size(MediaSizeText.size($0)) } ?? Strings.Download.notDownloaded
        case .downloading?: accessibilityValue = downloadPhase?.share.map { Strings.Download.downloading(Int(($0 * 100).rounded(.down))) } ?? Strings.Download.waiting
        case .paused?: accessibilityValue = Strings.Download.paused(Int(((downloadPhase?.share ?? 0) * 100).rounded(.down)))
        case .failed?: accessibilityValue = Strings.Download.failed
        case .complete?, nil: accessibilityValue = picture.image == nil ? Strings.mediaLoading : Strings.mediaLoaded
        }
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window != nil, download == nil, media?.upload == nil { followDownload() }
        loadIfNeeded()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        placeholder.frame = bounds
        picture.frame = bounds
        outline.frame = bounds
        shapeCorners()
        failure.frame = MediaFlow.playButton(in: bounds.size)
        dim.frame = bounds
        more?.frame = bounds
        ring?.frame = UploadRingLayout.disc(in: bounds.size)
        if let badge, !badge.isHidden {
            badge.apply(MediaStatusLayout.badge(in: bounds.size, lines: badge.lineSizes()))
        }
        loadIfNeeded()
    }

    private func shapeCorners() {
        guard let corners = media?.corners, let mask = layer.mask as? CAShapeLayer else { return }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        mask.frame = bounds
        mask.path = corners.path(in: bounds)
        CATransaction.commit()
    }

    private func updateOutline() {
        outline.layer.borderColor = UIColor(Palette.divider).resolvedColor(with: traitCollection).cgColor
    }

    private var pixels: Int {
        Int((max(bounds.width, bounds.height) * max(1, traitCollection.displayScale)).rounded(.up))
    }

    private func loadIfNeeded() {
        guard window != nil, let media, bounds.width > 0, let source = source() else { return }
        let pixels = pixels
        guard task == nil, pixels > loadedPixels else { return }
        if let image = source.cachedImage(media.key, pixels: pixels) {
            show(image, pixels: pixels, fade: false)
            return
        }
        task = Task { @MainActor [weak self] in
            let image = await source.image(media.key, pixels: pixels)
            guard !Task.isCancelled, let self, self.media == media else { return }
            self.task = nil
            // A video's length is known once its first frame is.
            if media.isVideo, let found = source.download(media.key), found != self.download {
                self.download = found
                self.refreshRing(animated: false)
            }
            guard let image else {
                if self.retryPending {
                    self.retryPending = false
                    self.loadedPixels = 0
                    self.setFailed(false)
                    self.loadIfNeeded()
                    return
                }
                // Not again until asked: the computer may be away.
                self.loadedPixels = pixels
                // Waiting for a tap, or showing how its download went: the ring says so.
                let waiting = self.download != nil && self.downloadPhase?.isComplete != true
                if self.picture.image == nil, !waiting { self.setFailed(true) }
                return
            }
            self.show(image, pixels: pixels, fade: true)
        }
    }

    /// Every tile still without its picture asks again: one that failed,
    /// and one whose ring stood in for it (a recording's first frame).
    @objc private func retry(_ notification: Notification) {
        guard failed || picture.image == nil, let source = source(), notification.object as AnyObject? === source else { return }
        if task != nil {
            retryPending = true
            return
        }
        setFailed(false)
        loadedPixels = 0
        loadIfNeeded()
    }

    private func setFailed(_ value: Bool) {
        failed = value
        failure.isHidden = !value || media?.isVideo == true || (media?.more ?? 0) > 0
        if value { accessibilityValue = Strings.mediaFailed } else if picture.image == nil { accessibilityValue = Strings.mediaLoading }
    }

    private func show(_ image: UIImage, pixels: Int, fade: Bool) {
        retryPending = false
        setFailed(false)
        let first = picture.image == nil
        loadedPixels = pixels
        picture.image = image
        if downloadPhase == nil || downloadPhase?.isComplete == true { accessibilityValue = Strings.mediaLoaded }
        guard first, fade else {
            placeholder.image = nil
            return
        }
        ImageFade.fadeIn(picture) { [weak self] in
            guard let self, self.picture.image === image else { return }
            self.placeholder.image = nil
        }
    }

    private func source() -> ChatMediaSource? {
        var responder: UIResponder? = self
        while let current = responder {
            if let provider = current as? ChatMediaProviding { return provider.chatMedia }
            responder = current.next
        }
        return nil
    }
}
#endif
