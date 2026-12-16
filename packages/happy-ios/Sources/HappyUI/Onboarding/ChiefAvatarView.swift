#if canImport(UIKit)
import AVFoundation
import HappyCore
import HappyLayout
import UIKit

/// The Chief of Staff's picture on Meet your Chief of Staff, in home's
/// rounded square (`ChiefAvatarShape`), still and video alike. Its
/// own photo where the app has it (`mark`); else Happy Cloud's default,
/// which comes to life once: `chief-of-staff.mp4` (happy-desktop's
/// animated avatar) plays muted when the page is on screen and rests on
/// its last frame. The still (`chief-of-staff.webp`) shows until the video
/// has a frame to draw, and instead of it under Reduce Motion or when it
/// can't be read.
final class ChiefAvatarView: UIView {
    private let mark = DetailMarkView()
    private var player: AVPlayer?
    private let video = AVPlayerLayer()
    private var ready: NSKeyValueObservation?
    private var played = false

    static var videoURL: URL? {
        Bundle.module.url(forResource: "chief-of-staff", withExtension: "mp4")
            ?? Bundle.module.url(forResource: "chief-of-staff", withExtension: "mp4", subdirectory: "Videos")
    }

    init(mark: Row.Mark, images: Images?) {
        super.init(frame: .zero)
        clipsToBounds = true
        isUserInteractionEnabled = false
        isAccessibilityElement = false
        self.mark.images = images
        addSubview(self.mark)
        video.videoGravity = .resizeAspectFill
        video.isHidden = true
        layer.addSublayer(video)
        show(mark)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func show(_ mark: Row.Mark) {
        self.mark.mark = mark
        if case .happy = mark { return }
        stopVideo()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        layer.cornerRadius = ChiefAvatarShape.radius(side: bounds.width)
        layer.cornerCurve = .continuous
        mark.frame = bounds
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        video.frame = bounds
        CATransaction.commit()
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        guard window != nil else { player?.pause(); return }
        playOnce()
    }

    /// Once per page: a page come back to rests where it ended.
    private func playOnce() {
        guard !played, case .happy = mark.mark, !UIAccessibility.isReduceMotionEnabled, let url = Self.videoURL else { return }
        played = true
        let player = AVPlayer(url: url)
        player.isMuted = true
        player.actionAtItemEnd = .pause
        player.preventsDisplaySleepDuringVideoPlayback = false
        player.allowsExternalPlayback = false
        self.player = player
        video.player = player
        // The still stays until the video has its first frame.
        ready = video.observe(\.isReadyForDisplay, options: [.new]) { [weak self] layer, _ in
            guard layer.isReadyForDisplay else { return }
            DispatchQueue.main.async { self?.video.isHidden = false }
        }
        player.play()
    }

    private func stopVideo() {
        ready = nil
        player?.pause()
        player = nil
        video.player = nil
        video.isHidden = true
    }
}
#endif
