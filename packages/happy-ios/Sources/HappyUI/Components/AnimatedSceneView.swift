#if canImport(UIKit)
import HappyLayout
import ImageIO
import UIKit

/// A state picture played from its pre-rendered animated WebP
/// (`Resources/AnimatedScenes`, `scripts/render-scenes.sh`) rather than its
/// Lottie: the New Tab page's cards and new work's art. Lottie builds a
/// layer tree per scene on the main thread as it goes on screen, tens of
/// milliseconds each, a dozen at once on that page, in its push. Here a
/// still frame is one small decode, and a play is ImageIO's own: it decodes
/// each frame as it is due and hands it over, so nothing waits.
///
/// It keeps `StateSceneView`'s rules (`StateSceneView.Play`): it plays once
/// as it appears, or only when asked, or never; it holds its last frame (its
/// first for a scene that rests on it, `StateScene.restsOnFirstFrame`); a
/// tap or the accessibility action plays it again, never over a play still
/// running; it stops when nobody can see it and resumes where it stopped;
/// and with Reduce Motion it is that held frame for good.
///
/// Its picture is there in the first frame it is on screen: the held frame
/// is decoded with the view (`immediate`), or ahead of need (`preload`).
/// A scene with no rendering at this size draws nothing.
@MainActor
public final class AnimatedSceneView: UIView {
    typealias Play = StateSceneView.Play

    /// The square the view draws in, whatever it is offered.
    let sceneSize: CGFloat

    var scene: StateScene {
        didSet {
            guard scene != oldValue else { return }
            load()
        }
    }

    private let play: Play
    private let immediate: Bool
    private var file: Scene?
    /// The frame a play shows next: where an interrupted one resumes.
    private var nextFrame = 0
    private var hasPlayed = false
    /// Which play is running: a play stopped or replaced ends at its next frame.
    private var playing: Int?
    private var plays = 0

    init(scene: StateScene, size: CGFloat, play: Play = .onAppear, replayLabel: String, immediate: Bool = false) {
        self.scene = scene
        self.sceneSize = size
        self.play = play
        self.immediate = immediate
        super.init(frame: CGRect(x: 0, y: 0, width: size, height: size))
        layer.contentsGravity = .resizeAspect
        accessibilityLabel = replayLabel
        addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(tapped)))
        for name in [
            UIApplication.didBecomeActiveNotification,
            UIApplication.didEnterBackgroundNotification,
            UIAccessibility.reduceMotionStatusDidChangeNotification,
        ] {
            NotificationCenter.default.addObserver(self, selector: #selector(conditionsChanged), name: name, object: nil)
        }
        applyAccessibility()
        load()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    public override var intrinsicContentSize: CGSize { CGSize(width: sceneSize, height: sceneSize) }

    public override func sizeThatFits(_ size: CGSize) -> CGSize { intrinsicContentSize }

    // MARK: Loading

    /// The scene's file and its held frames, read once and shared.
    final class Scene: @unchecked Sendable {
        let url: URL
        let count: Int
        let first: CGImage
        let last: CGImage

        init?(url: URL) {
            guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
            let count = CGImageSourceGetCount(source)
            let options = [kCGImageSourceShouldCacheImmediately: true] as CFDictionary
            guard count > 0, let first = CGImageSourceCreateImageAtIndex(source, 0, options),
                  let last = CGImageSourceCreateImageAtIndex(source, count - 1, options) else { return nil }
            self.url = url
            self.count = count
            self.first = first
            self.last = last
        }
    }

    private nonisolated(unsafe) static let cache = NSCache<NSString, Scene>()

    /// The rendering of `scene` for a square `size` points wide: drawn at
    /// three times that, as `render-scenes.sh` names it.
    nonisolated static func read(_ scene: StateScene, size: CGFloat) -> Scene? {
        let name = "\(scene.rawValue)-\(Int((size * 3).rounded()))"
        if let kept = cache.object(forKey: name as NSString) { return kept }
        guard let url = Bundle.module.url(forResource: name, withExtension: "webp")
            ?? Bundle.module.url(forResource: name, withExtension: "webp", subdirectory: "AnimatedScenes"),
            let read = Scene(url: url) else { return nil }
        cache.setObject(read, forKey: name as NSString)
        return read
    }

    /// Reads the held frames of `scenes` at `size` off the main thread,
    /// ahead of need, so a view made `immediate` finds them read.
    static func preload(_ scenes: [StateScene], size: CGFloat) {
        Task.detached(priority: .utility) {
            for scene in scenes { _ = read(scene, size: size) }
        }
    }

    /// New work's art and the New Tab page's rows, from app launch.
    public static func preloadNewWork() {
        preload([.magicWand, .robot, .monkeyHearNoEvil], size: NewWorkLayout.Metrics.art)
        preload(NewTabViewController.scenes, size: NewTabLayout.Metrics.icon)
    }

    private func load() {
        stop()
        file = nil
        nextFrame = 0
        hasPlayed = false
        layer.contents = nil
        let scene = scene, size = sceneSize
        if immediate {
            file = Self.read(scene, size: size)
            apply()
            return
        }
        Task { [weak self] in
            let read = await Task.detached(priority: .userInitiated) { Self.read(scene, size: size) }.value
            guard let self, self.scene == scene else { return }
            file = read
            apply()
        }
    }

    // MARK: Playing

    /// Plays it again, if it is not already playing and motion is allowed.
    func replay() {
        guard play != .still, !UIAccessibility.isReduceMotionEnabled, file != nil, playing == nil else { return }
        nextFrame = 0
        start()
    }

    /// Hears every tap, motion reduced or not.
    var onTap: (() -> Void)? {
        didSet { applyAccessibility() }
    }

    @objc private func tapped() {
        onTap?()
        replay()
    }

    public override func accessibilityActivate() -> Bool {
        guard isAccessibilityElement else { return false }
        replay()
        return true
    }

    @objc private func conditionsChanged() {
        applyAccessibility()
        apply()
    }

    public override func didMoveToWindow() {
        super.didMoveToWindow()
        apply()
    }

    public override var isHidden: Bool {
        didSet { if isHidden != oldValue { apply() } }
    }

    var isVisible: Bool {
        window != nil && !isHidden && UIApplication.shared.applicationState != .background
    }

    /// Whether frames are moving now.
    var isAnimating: Bool { playing != nil }

    /// The frame it holds: its first, or its last.
    private func hold() {
        guard let file else { return }
        show(scene.restsOnFirstFrame ? file.first : file.last)
    }

    private func show(_ image: CGImage) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        layer.contents = image
        CATransaction.commit()
    }

    /// Whether frames should be moving, from what it has and what the reader asked for.
    private func apply() {
        guard let file else { return }
        guard !UIAccessibility.isReduceMotionEnabled, play != .still else {
            stop()
            return hold()
        }
        guard isVisible else {
            // It keeps `nextFrame`: an interrupted play has not been seen.
            stop()
            // Not on screen yet: what it will show first, its first frame
            // where it is about to play, else its held one.
            if layer.contents == nil {
                if play == .onAppear, !hasPlayed { show(file.first) } else { hold() }
            }
            return
        }
        guard playing == nil else { return }
        if scene.restsOnFirstFrame || (play == .onDemand && !hasPlayed) {
            // It moves only when asked; a play cut short goes back to rest.
            nextFrame = 0
            return hold()
        }
        if !hasPlayed || (nextFrame > 0 && nextFrame < file.count) { return start() }
        hold()
    }

    private func start() {
        guard let file else { return }
        hasPlayed = true
        plays += 1
        let play = plays
        playing = play
        if nextFrame == 0 { show(file.first) }
        let options = [kCGImageAnimationStartIndex: nextFrame, kCGImageAnimationLoopCount: 1] as CFDictionary
        let count = file.count
        // ImageIO calls back on the main queue, a frame as each is due.
        CGAnimateImageAtURLWithBlock(file.url as CFURL, options) { [weak self] index, image, stop in
            MainActor.assumeIsolated {
                guard let self, self.playing == play else {
                    stop.pointee = true
                    return
                }
                self.show(image)
                self.nextFrame = index + 1
                if index >= count - 1 {
                    stop.pointee = true
                    self.playing = nil
                    self.nextFrame = count
                    // A scene that rests on its first frame goes back to it.
                    if self.scene.restsOnFirstFrame {
                        self.nextFrame = 0
                        self.hold()
                    }
                }
            }
        }
    }

    private func stop() {
        playing = nil
    }

    /// The picture says nothing its text doesn't: VoiceOver hears it only
    /// as something to play again, where it can be.
    private func applyAccessibility() {
        let offered = !UIAccessibility.isReduceMotionEnabled && play != .still
        isAccessibilityElement = offered
        accessibilityTraits = offered ? .button : .none
        isUserInteractionEnabled = offered || onTap != nil
    }
}
#endif
