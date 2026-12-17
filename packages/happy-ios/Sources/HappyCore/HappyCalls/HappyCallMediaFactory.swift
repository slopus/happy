import Foundation

/// Where every account's calls get their media: the app sets it once at
/// launch (`HappyCallMediaEngine`, over AVAudioEngine and the calls core);
/// without one, a call is joined and says it can't play or send audio.
public enum HappyCallMediaFactory {
    private static let lock = NSLock()
    nonisolated(unsafe) private static var opener: HappyCallMediaOpen?

    public static func install(_ open: @escaping HappyCallMediaOpen) {
        lock.withLock { opener = open }
    }

    /// Opens a call's media with what the app installed.
    public static let open: HappyCallMediaOpen = { session, events in
        guard let open = lock.withLock({ opener }) else {
            throw HappyCallsError.media("This build can't send or play call audio.")
        }
        return try await open(session, events)
    }
}
