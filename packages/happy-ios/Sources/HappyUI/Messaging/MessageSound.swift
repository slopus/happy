#if canImport(UIKit)
import AVFoundation
import HappyCore
import UIKit

/// The "human" sound (`human.caf`, rendered by `App/Sounds/render_human.py`)
/// when another person's message arrives in a channel or DM that notifies
/// the reader (`MessagingRules.chimes`), while Happy is open: the same file
/// a messaging push names. It plays in the ambient session, so the silent
/// switch keeps it quiet and other audio goes on undimmed, and never while
/// a call or dictation holds the session. Not for the conversation on
/// screen, at most once in two seconds, and not when the person turned
/// Message sound off (Settings › Notifications).
@MainActor
public final class MessageSound {
    public static let shared = MessageSound()

    /// Message sound, on unless turned off.
    nonisolated static let defaultsKey = "messaging.messageSound"
    static var isOn: Bool {
        get { UserDefaults.standard.object(forKey: defaultsKey) as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: defaultsKey) }
    }

    static let interval: TimeInterval = 2

    /// The conversation on screen, which its own screen shows arriving.
    var onScreen: String?
    private var lastPlayed: Date?
    private var player: AVAudioPlayer?
    private var observer: NSObjectProtocol?

    /// Starts listening; the app calls it once.
    public func start() {
        guard observer == nil else { return }
        observer = NotificationCenter.default.addObserver(forName: MessagingLibrary.chimed, object: nil, queue: .main) { note in
            guard let channelId = note.object as? String else { return }
            MainActor.assumeIsolated { MessageSound.shared.arrived(in: channelId) }
        }
    }

    func arrived(in channelId: String, now: Date = Date()) {
        guard Self.isOn, channelId != onScreen, UIApplication.shared.applicationState == .active else { return }
        if let lastPlayed, now.timeIntervalSince(lastPlayed) < Self.interval { return }
        guard play() else { return }
        lastPlayed = now
    }

    private func play() -> Bool {
        let session = AVAudioSession.sharedInstance()
        guard session.category == .ambient || session.category == .soloAmbient else { return false }
        if session.category != .ambient { try? session.setCategory(.ambient) }
        if player == nil, let url = Bundle.main.url(forResource: "human", withExtension: "caf") {
            player = try? AVAudioPlayer(contentsOf: url)
            player?.prepareToPlay()
        }
        guard let player else { return false }
        player.currentTime = 0
        return player.play()
    }
}
#endif
