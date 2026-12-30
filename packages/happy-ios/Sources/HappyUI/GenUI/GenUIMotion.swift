#if canImport(UIKit)
import HappyCore
import ImageIO
import UIKit

/// An animated picture as it was read: its frames, not yet decoded, and how long each shows.
struct GenUIFilm: @unchecked Sendable {
    /// What tells it from another picture: its digest, where it has one.
    let name: String
    let frames: CoverAnimation.Frames
    let delays: [Double]

    /// Off the main thread: it reads the whole file's timing. Nil for a picture of one frame.
    init?(_ data: Data, name: String, pixels: Int) {
        guard let source = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
              let timing = CoverAnimation.timing(source) else { return nil }
        self.name = name
        frames = CoverAnimation.Frames(source: source, pixels: pixels)
        delays = timing.delays
    }
}

/// Plays a card's animated picture as its `animate` says (RENDER.md,
/// Animated pictures). At rest it is its first frame until it has played,
/// then its last. It plays only while it can be seen, holding one decoded
/// frame and the next; the file's own loop count is ignored. With Reduce
/// Motion it rests. The picture viewer's always plays.
@MainActor
final class GenUIMotionView: UIImageView, Seeable {
    /// The pictures played since the app was opened, by name: one shown again isn't played again.
    private static var played: Set<String> = []
    #if DEBUG
    static func forgetPlayed() { played = [] }
    #endif

    let film: GenUIFilm
    /// Nil in the viewer, which always plays.
    let animate: GenUIImage.Animate?
    /// Said once, when it has a frame to show.
    var onReady: (() -> Void)?
    /// The frame shown; nil until the first is decoded.
    private(set) var index: Int?
    private(set) var isPlaying = false
    /// Frames shown while playing, for tests.
    private(set) var advanced = 0
    var holdsNextFrame: Bool { upcoming != nil }
    private var isSeen = false
    /// The pointer is over it.
    var isHovered = false {
        didSet { if isHovered != oldValue { update() } }
    }

    nonisolated(unsafe) private var link: CADisplayLink?
    /// When the frame shown came up; nil starts its time again.
    private var shownAt: CFTimeInterval?
    private var upcoming: (index: Int, image: UIImage)?
    private var decoding = false
    /// A play begins from the last frame it rested on, with no wait for it.
    private var begins = false
    nonisolated(unsafe) private var motionReduced: (any NSObjectProtocol)?

    init(_ film: GenUIFilm, animate: GenUIImage.Animate?) {
        self.film = film
        self.animate = animate
        super.init(frame: .zero)
        contentMode = .scaleAspectFill
        clipsToBounds = true
        isAccessibilityElement = false
        motionReduced = NotificationCenter.default.addObserver(forName: UIAccessibility.reduceMotionStatusDidChangeNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.reduced() }
        }
        show(rest)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    // Not `isolated deinit` (see `Watch`): a view is let go on the main thread.
    deinit {
        link?.invalidate()
        if let motionReduced { NotificationCenter.default.removeObserver(motionReduced) }
    }

    private var still: Bool { animate != nil && CoverAnimation.reduceMotion() }
    private var last: Int { film.delays.count - 1 }
    private var playsOnce: Bool { animate == .once || animate == .onceHover }

    /// The frame it rests on.
    private var rest: Int {
        if still { return playsOnce ? last : 0 }
        return animate != nil && Self.played.contains(film.name) ? last : 0
    }

    /// Whether it goes round again at its end.
    private var loops: Bool {
        switch animate {
        case nil, .always: true
        case .hover, .onceHover: isHovered
        case .once: false
        }
    }

    // MARK: What it is told

    override func didMoveToWindow() {
        super.didMoveToWindow()
        SeenWatch.shared.look(at: self)
    }

    func seen(_ seen: Bool) {
        isSeen = seen
        update()
    }

    /// A finger came down on it: it plays one time, unless it is playing.
    func touched() {
        guard isSeen, !still, !isPlaying else { return }
        play()
    }

    private func reduced() {
        if still {
            isPlaying = false
            show(rest)
        }
        update()
    }

    private func update() {
        if isSeen, !still, !isPlaying, index != nil, loops || (playsOnce && !Self.played.contains(film.name)) { play() }
        let runs = isPlaying && isSeen
        if runs, link == nil {
            // The link holds its target: this one holds the view weakly.
            let link = CADisplayLink(target: Tick(self), selector: #selector(Tick.tick(_:)))
            link.preferredFrameRateRange = CAFrameRateRange(minimum: 8, maximum: 60, preferred: 30)
            link.add(to: .main, forMode: .common)
            self.link = link
        } else if !runs {
            link?.invalidate()
            link = nil
            upcoming = nil
            shownAt = nil
        }
    }

    // MARK: Playing

    private func play() {
        isPlaying = true
        begins = true
        if animate != nil { Self.played.insert(film.name) }
        update()
    }

    private func tick(_ link: CADisplayLink) {
        guard isPlaying, let index else { return }
        // The pointer left while its last frame showed: that play is done.
        if index == last, !begins, !loops {
            isPlaying = false
            return update()
        }
        let now = link.timestamp
        if shownAt == nil { shownAt = now }
        let wait = begins && index == last ? 0 : film.delays[index]
        guard let next = upcoming else { return decode(index == last ? 0 : index + 1) }
        guard let shownAt, now - shownAt >= wait else { return }
        show(next.image, next.index)
        advanced += 1
        upcoming = nil
        self.shownAt = now
        begins = false
        if next.index == last, !loops {
            isPlaying = false
            return update()
        }
        decode(next.index == last ? 0 : next.index + 1)
    }

    private func decode(_ wanted: Int) {
        guard upcoming == nil, !decoding else { return }
        decoding = true
        film.frames.decode(wanted) { image in
            Task { @MainActor [weak self] in
                guard let self else { return }
                decoding = false
                guard let image, isPlaying, link != nil else { return }
                upcoming = (wanted, image)
            }
        }
    }

    /// Shows frame `wanted` at rest, once it is decoded.
    private func show(_ wanted: Int) {
        guard index != wanted else { return }
        film.frames.decode(wanted) { image in
            Task { @MainActor [weak self] in
                guard let self, let image, !isPlaying else { return }
                show(image, wanted)
                update()
            }
        }
    }

    private func show(_ image: UIImage, _ index: Int) {
        self.image = image
        self.index = index
        onReady?()
        onReady = nil
    }

    private final class Tick: NSObject {
        weak var view: GenUIMotionView?
        init(_ view: GenUIMotionView) { self.view = view }

        @MainActor @objc func tick(_ link: CADisplayLink) {
            guard let view else { return link.invalidate() }
            view.tick(link)
        }
    }
}

/// Hears a finger come down anywhere on the card, and takes no touch from anything.
@MainActor
final class GenUITouchDown: UIGestureRecognizer, UIGestureRecognizerDelegate {
    private let onDown: (CGPoint) -> Void

    init(onDown: @escaping (CGPoint) -> Void) {
        self.onDown = onDown
        super.init(target: nil, action: nil)
        cancelsTouchesInView = false
        delaysTouchesEnded = false
        // A pointer's press is its hover's.
        allowedTouchTypes = [UITouch.TouchType.direct, .pencil].map { NSNumber(value: $0.rawValue) }
        delegate = self
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        if let touch = touches.first { onDown(touch.location(in: view)) }
        state = .failed
    }

    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }
}
#endif
