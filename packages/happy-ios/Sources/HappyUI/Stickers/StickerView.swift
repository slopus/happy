#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// A sticker as a conversation shows it.
struct ChatSticker: Equatable, Sendable {
    /// This one in its message: what has played by itself doesn't again.
    var id: String
    /// Its `Media.key`, which the screen's `ChatMediaSource` reads.
    var media: String
    var art: StickerArt
    /// The pack anybody may open it from; nil where nobody but its owner may.
    var pack: String?

    init(id: String, media: String, art: StickerArt, pack: String? = nil) {
        self.id = id
        self.media = media
        self.art = art
        self.pack = pack
    }

    /// The `index`th sticker of message `message`.
    init(_ media: Media, message: String, index: Int) {
        self.init(id: "\(message)#\(index)", media: media.key, art: StickerArt(media), pack: media.item.sticker?.packId)
    }
}

/// One sticker: its ThumbHash until its picture comes, then the picture
/// with its line and shadow, one flat bitmap. One that moves plays once
/// when it first comes into view and holds its last frame; `play` plays it
/// once more. Under Reduce Motion it stays still until then.
///
/// Its bounds are the whole drawing (`StickerLayout.drawing`), the line and
/// shadow round the picture included.
final class StickerView: UIView {
    enum Plays {
        /// Once, when it first comes into view.
        case once
        /// Over and over while it shows (a held sticker's preview).
        case always
        /// Only when it is told to.
        case asked
    }

    var plays = Plays.once
    /// Where its bytes come from, for one no conversation shows.
    var read: (() async -> Data?)?

    private let placeholder = UIImageView()
    private let picture = UIImageView()
    private var sticker: ChatSticker?
    private var task: Task<Void, Never>?
    private var playback: StickerPlayback?
    private var starting: Task<Void, Never>?
    /// The size its picture was read at.
    private var drawnSize: CGSize = .zero
    private var missing = false

    /// For tests.
    var pictureImage: UIImage? { picture.image }
    var placeholderImage: UIImage? { placeholder.image }
    var isPlaying: Bool { playback != nil }
    var item: ChatSticker? { sticker }

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        isAccessibilityElement = false
        accessibilityIdentifier = "sticker"
        for view in [placeholder, picture] {
            view.contentMode = .scaleToFill
            addSubview(view)
        }
        NotificationCenter.default.addObserver(self, selector: #selector(retry), name: MediaLoader.retry, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(retry), name: Images.retry, object: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    /// Nil lets go of what it showed.
    func apply(_ sticker: ChatSticker?) {
        guard sticker != self.sticker else { return }
        // The same one, now the server's: its row was only planned again.
        if let sticker, let shown = self.sticker, sticker.id == shown.id, sticker.art.key == shown.art.key {
            self.sticker = sticker
            return
        }
        stop()
        task?.cancel()
        task = nil
        missing = false
        drawnSize = .zero
        self.sticker = sticker
        picture.layer.removeAllAnimations()
        picture.alpha = 1
        picture.image = nil
        placeholder.image = ThumbHashImages.stickers.picture(sticker?.art.thumbhash)
        accessibilityLabel = sticker?.art.label
        load()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        placeholder.frame = StickerLayout.picture(in: bounds)
        picture.frame = bounds
        load()
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        guard window != nil else { return stop() }
        missing = false
        load()
    }

    private var size: CGSize { StickerLayout.picture(in: bounds).size }
    private var scale: CGFloat { max(1, traitCollection.displayScale) }
    /// What it rests on: one that has played, on its last frame.
    private var resting: StickerImages.Frame {
        guard let sticker, sticker.art.animated else { return .first }
        return StickerImages.shared.hasPlayed(sticker.id) ? .last : .first
    }

    private func load() {
        guard window != nil, let sticker, task == nil, !missing, playback == nil else { return }
        let (size, scale) = (size, scale)
        guard size.width > 0, size.height > 0, size != drawnSize else { return }
        let frame = resting
        if let cached = StickerImages.shared.cached(sticker.art, frame, size: size, scale: scale) {
            show(cached, size: size, fade: false)
            return
        }
        let read = reader(sticker)
        task = Task { [weak self] in
            let image = await StickerImages.shared.picture(sticker.art, frame, size: size, scale: scale, read: read)
            guard !Task.isCancelled, let self, self.sticker?.id == sticker.id else { return }
            task = nil
            guard let image else { missing = true; return }
            show(image, size: size, fade: true)
            // Resized meanwhile.
            load()
        }
    }

    private func show(_ image: UIImage, size: CGSize, fade: Bool) {
        let first = picture.image == nil
        drawnSize = size
        picture.image = image
        if first, fade {
            ImageFade.fadeIn(picture) { [weak self] in self?.placeholder.image = nil }
        } else {
            placeholder.image = nil
        }
        switch plays {
        case .always: play()
        case .once:
            if let sticker, sticker.art.animated, !StickerImages.shared.hasPlayed(sticker.id), !CoverAnimation.reduceMotion() { play() }
        case .asked: break
        }
    }

    /// Plays it from the start, once; nothing for one that doesn't move,
    /// or is playing.
    func play() {
        guard let sticker, sticker.art.animated, playback == nil, starting == nil, window != nil else { return }
        let (size, scale, read) = (size, scale, reader(sticker))
        starting = Task { [weak self] in
            let frames: StickerFrames? = await {
                guard let data = await StickerImages.shared.data(sticker.art, read: read) else { return nil }
                return await Task.detached(priority: .userInitiated) { StickerFrames(data: data, size: size, scale: scale) }.value
            }()
            guard !Task.isCancelled, let self, self.sticker?.id == sticker.id else { return }
            starting = nil
            guard let frames, window != nil else { return }
            playback = StickerPlayback(frames, in: picture, loops: plays == .always, began: {
                StickerImages.shared.markPlayed(sticker.id)
            }, ended: { [weak self] last in
                self?.playback = nil
                StickerImages.shared.keep(last, sticker.art, .last, size: size, scale: scale)
            })
        }
    }

    private func stop() {
        starting?.cancel()
        starting = nil
        guard let playback else { return }
        playback.stop()
        self.playback = nil
        // What it stopped on is no frame to rest on.
        drawnSize = .zero
    }

    @objc private func retry() {
        guard missing else { return }
        missing = false
        load()
    }

    private func reader(_ sticker: ChatSticker) -> () async -> Data? {
        if let read { return read }
        return { [weak self] in await self?.source()?.stickerData(sticker.media) }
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

/// An animated sticker playing in a view: each frame for its delay, painted
/// off the main thread one ahead of the one shown, so it never holds more
/// than two. It waits while its view is off screen or the app isn't in
/// front, and ends on the last frame, whose line and shadow are always
/// drawn.
@MainActor
final class StickerPlayback {
    private let frames: StickerFrames
    private weak var view: UIImageView?
    private let loops: Bool
    private var began: (() -> Void)?
    private let ended: (UIImage) -> Void
    // Let go in `deinit`, which no actor runs.
    nonisolated(unsafe) private var link: CADisplayLink?
    private var index = 0
    private var shownAt: CFTimeInterval?
    private var next: (index: Int, image: UIImage)?
    private var painting = false

    /// `began`: its view was on screen, and it started. `ended`: the frame
    /// it stays on.
    init(_ frames: StickerFrames, in view: UIImageView, loops: Bool, began: @escaping () -> Void, ended: @escaping (UIImage) -> Void) {
        self.frames = frames
        self.view = view
        self.loops = loops
        self.began = began
        self.ended = ended
        let link = CADisplayLink(target: Tick(self), selector: #selector(Tick.tick(_:)))
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 15, maximum: 60, preferred: 30)
        link.add(to: .main, forMode: .common)
        self.link = link
    }

    deinit { link?.invalidate() }

    func stop() {
        link?.invalidate()
        link = nil
        next = nil
    }

    /// On screen: in its window's bounds, nothing over it hidden.
    private var onScreen: Bool {
        guard let view, let window = view.window, UIApplication.shared.applicationState != .background else { return false }
        var ancestor: UIView? = view.superview
        while let current = ancestor {
            if current.isHidden || current.alpha < 0.01 { return false }
            ancestor = current.superview
        }
        return view.convert(view.bounds, to: window).intersects(window.bounds)
    }

    fileprivate func tick(_ link: CADisplayLink) {
        guard onScreen else {
            shownAt = nil
            return
        }
        let now = link.timestamp
        if let began {
            self.began = nil
            view?.image = frames.first
            began()
        }
        guard let shownAt else {
            self.shownAt = now
            return want()
        }
        guard now - shownAt >= frames.delays[index], let next else { return want() }
        view?.image = next.image
        index = next.index
        self.next = nil
        self.shownAt = now
        if index == frames.last, !loops {
            stop()
            ended(next.image)
            return
        }
        want()
    }

    private func want() {
        guard next == nil, !painting else { return }
        let wanted = (index + 1) % frames.delays.count
        painting = true
        frames.paint(wanted) { [weak self] image in
            Task { @MainActor in
                guard let self else { return }
                self.painting = false
                guard self.link != nil else { return }
                // One that can't be read is passed over.
                self.next = (wanted, image ?? self.view?.image ?? self.frames.first)
            }
        }
    }

    /// A display link holds its target: this holds the playback weakly.
    private final class Tick: NSObject {
        weak var playback: StickerPlayback?
        init(_ playback: StickerPlayback) { self.playback = playback }

        @MainActor @objc func tick(_ link: CADisplayLink) {
            guard let playback else { return link.invalidate() }
            playback.tick(link)
        }
    }
}
#endif
