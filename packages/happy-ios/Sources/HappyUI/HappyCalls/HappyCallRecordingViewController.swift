#if canImport(UIKit)
import AVFoundation
import HappyCore
import HappyLayout
import UIKit

/// A call's recording, played back: each participant's track (a fragmented
/// MP4 of AAC or Opus) downloaded once, then played together, each from its
/// own offset into the call, as the desktop's player aligns them by
/// `startOffsetMs`. Play and pause, and a scrubber with the time played and
/// the whole length.
@MainActor
final class HappyCallRecordingViewController: UIViewController {
    private let store: HappyCallsStore
    let callId: String
    private let startedAt: Double
    private let playButton = UIButton(type: .system)
    private let slider = UISlider()
    private let elapsed = UILabel()
    private let total = UILabel()
    private let note = UILabel()
    private let spinner = UIActivityIndicatorView(style: .medium)
    private var players: [(player: AVAudioPlayer, offset: TimeInterval)] = []
    private var lengthMs: Double = 0
    /// Where playback is, in the call's time, while paused.
    private var position: TimeInterval = 0
    /// When playback's zero was on the device's clock, while playing.
    private var zero: TimeInterval?
    private var ticker: CADisplayLink?
    private var loading: Task<Void, Never>?
    private var directory: URL?

    init(store: HappyCallsStore, callId: String, title: String, startedAt: Double) {
        self.store = store
        self.callId = callId
        self.startedAt = startedAt
        super.init(nibName: nil, bundle: nil)
        self.title = title
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(Palette.surface)
        navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak self] _ in self?.dismiss(animated: true) })
        playButton.setImage(UIImage(systemName: "play.circle.fill", withConfiguration: UIImage.SymbolConfiguration(pointSize: 56)), for: .normal)
        playButton.accessibilityLabel = Strings.HappyCalls.play
        playButton.accessibilityIdentifier = "call-recording-play"
        playButton.addAction(UIAction { [weak self] _ in self?.toggle() }, for: .touchUpInside)
        playButton.isEnabled = false
        slider.accessibilityLabel = Strings.HappyCalls.position
        slider.accessibilityIdentifier = "call-recording-position"
        slider.isEnabled = false
        slider.addAction(UIAction { [weak self] _ in self?.scrubbed() }, for: .valueChanged)
        for label in [elapsed, total] {
            label.font = .monospacedDigitSystemFont(ofSize: 13, weight: .regular)
            label.textColor = UIColor(Palette.textSecondary)
        }
        total.textAlignment = .right
        note.font = .systemFont(ofSize: 13)
        note.textColor = UIColor(Palette.textSecondary)
        note.textAlignment = .center
        note.numberOfLines = 0
        note.text = Strings.HappyCalls.voiceCall + " · " + MessageTime.string(startedAt)
        for subview in [playButton, slider, elapsed, total, note, spinner] { view.addSubview(subview) }
        spinner.startAnimating()
        draw()
        loading = Task { [weak self] in await self?.load() }
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        guard isBeingDismissed || navigationController?.isBeingDismissed == true else { return }
        stop()
    }

    private func stop() {
        loading?.cancel()
        pause()
        players = []
        if let directory { try? FileManager.default.removeItem(at: directory) }
        directory = nil
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let safe = view.safeAreaLayoutGuide.layoutFrame
        let width = min(safe.width - 48, 480)
        let left = safe.midX - width / 2
        playButton.setLayoutFrame(CGRect(x: safe.midX - 40, y: safe.minY + 48, width: 80, height: 80))
        slider.setLayoutFrame(CGRect(x: left, y: playButton.frame.maxY + 32, width: width, height: 32))
        elapsed.setLayoutFrame(CGRect(x: left, y: slider.frame.maxY + 4, width: width / 2, height: 18))
        total.setLayoutFrame(CGRect(x: left + width / 2, y: slider.frame.maxY + 4, width: width / 2, height: 18))
        let noteHeight = note.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height
        note.setLayoutFrame(CGRect(x: left, y: elapsed.frame.maxY + 24, width: width, height: noteHeight))
        spinner.center = playButton.center
    }

    // MARK: Loading

    private func load() async {
        do {
            let recording = try await store.recording(callId)
            let tracks = recording.tracks.filter { $0.size > 0 }
            lengthMs = recording.playableMs
            let folder = FileManager.default.temporaryDirectory.appendingPathComponent("call-\(UUID().uuidString)", isDirectory: true)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            directory = folder
            var made: [(AVAudioPlayer, TimeInterval)] = []
            for track in tracks {
                guard !Task.isCancelled else { return }
                let data = try await store.recordingTrack(callId, participantId: track.participantId, track: track.track)
                let file = folder.appendingPathComponent("\(track.participantId)-\(track.track).mp4")
                try data.write(to: file)
                let player = try AVAudioPlayer(contentsOf: file)
                player.prepareToPlay()
                made.append((player, track.startOffsetMs / 1000))
            }
            guard !Task.isCancelled else { return }
            players = made
            spinner.stopAnimating()
            playButton.isEnabled = !made.isEmpty
            slider.isEnabled = !made.isEmpty
            if made.isEmpty { note.text = Strings.HappyCalls.recordingUnavailable }
            draw()
        } catch {
            guard !Task.isCancelled else { return }
            spinner.stopAnimating()
            note.text = Strings.HappyCalls.recordingUnavailable
            view.setNeedsLayout()
        }
    }

    // MARK: Playback

    private var playing: Bool { zero != nil }
    private var lengthSeconds: TimeInterval { lengthMs / 1000 }

    private func toggle() {
        if playing { pause() } else { play() }
    }

    private func play() {
        guard !players.isEmpty, !CallController.shared.holdsMicrophone else { return }
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
        try? AVAudioSession.sharedInstance().setActive(true)
        if position >= lengthSeconds - 0.05 { position = 0 }
        let now = players[0].player.deviceCurrentTime
        let lead: TimeInterval = 0.1
        for (player, offset) in players {
            player.stop()
            if position < offset {
                // Starts later in the call: scheduled for its moment.
                player.currentTime = 0
                player.play(atTime: now + lead + offset - position)
            } else if position - offset < player.duration {
                player.currentTime = position - offset
                player.play(atTime: now + lead)
            }
        }
        zero = now + lead - position
        let ticker = CADisplayLink(target: self, selector: #selector(tick))
        ticker.add(to: .main, forMode: .common)
        self.ticker = ticker
        draw()
    }

    private func pause() {
        if let zero, let first = players.first { position = min(lengthSeconds, max(0, first.player.deviceCurrentTime - zero)) }
        zero = nil
        for (player, _) in players { player.stop() }
        ticker?.invalidate()
        ticker = nil
        draw()
    }

    private func scrubbed() {
        let wasPlaying = playing
        if wasPlaying { pause() }
        position = TimeInterval(slider.value) * lengthSeconds
        if wasPlaying { play() } else { draw() }
    }

    @objc private func tick() {
        guard let zero, let first = players.first else { return }
        let at = first.player.deviceCurrentTime - zero
        if at >= lengthSeconds {
            position = lengthSeconds
            pause()
            return
        }
        position = max(0, at)
        draw()
    }

    private func draw() {
        let name = playing ? "pause.circle.fill" : "play.circle.fill"
        playButton.setImage(UIImage(systemName: name, withConfiguration: UIImage.SymbolConfiguration(pointSize: 56)), for: .normal)
        playButton.accessibilityLabel = playing ? Strings.HappyCalls.pause : Strings.HappyCalls.play
        if !slider.isTracking { slider.value = lengthSeconds > 0 ? Float(position / lengthSeconds) : 0 }
        elapsed.text = Strings.HappyCalls.clock(milliseconds: position * 1000)
        total.text = Strings.HappyCalls.clock(milliseconds: lengthMs)
        slider.accessibilityValue = elapsed.text
    }
}
#endif
