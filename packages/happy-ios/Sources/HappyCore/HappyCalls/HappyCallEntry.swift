import Foundation

/// A call in a channel's transcript, where its call message is, on the
/// side of whoever started it: how it went, who was in it, and its
/// recording. The desktop's `ConversationCallEntry`.
public struct HappyCallEntry: Equatable, Sendable {
    /// How an ended call went.
    public enum Outcome: Equatable, Sendable {
        /// Someone answered, and it ran.
        case connected
        /// Nobody answered before it stopped ringing or was hung up.
        case missed
        /// The person rung turned it down.
        case declined
        /// It ended as it began, under a second after it started.
        case notConnected
    }

    public enum Recording: Equatable, Sendable {
        /// Not recorded, or not read yet.
        case none
        case recording
        case processing
        case ready(durationMs: Double)
        /// Nothing to play: it failed, or holds no voice.
        case failed
    }

    /// What the card offers under its head.
    public enum Band: Equatable, Sendable {
        /// The call goes on: join it, or say the reader is in it.
        case join
        case recording
    }

    /// A call that ended this soon after it started never connected anyone.
    public static let connectMs: Double = 1000

    public var id: String
    public var status: HappyCallWire.Status
    /// Nil while it rings or runs.
    public var outcome: Outcome?
    /// How long it lasted, once ended.
    public var durationMs: Double?
    public var startedBy: String
    public var startedAt: Double
    /// Everyone who joined, each once, in the order they first joined.
    public var people: [String]
    public var recording: Recording
    /// This phone is in it.
    public var joined = false

    public init(_ call: HappyCallWire.Call, recording: HappyCallWire.Recording?) {
        id = call.id
        status = call.status
        outcome = Self.outcome(call)
        durationMs = call.endedAt.map { max(0, $0 - call.startedAt) }
        startedBy = call.startedBy
        startedAt = call.startedAt
        var seen: Set<String> = []
        people = call.participants.compactMap { seen.insert($0.userId).inserted ? $0.userId : nil }
        self.recording = call.recording ? Self.recording(recording) : .none
    }

    /// A call message's card before its call is read: only who started it
    /// and when, as the message says.
    public static func unread(callId: String, startedBy: String, startedAt: Double) -> HappyCallEntry {
        HappyCallEntry(id: callId, startedBy: startedBy, startedAt: startedAt)
    }

    private init(id: String, startedBy: String, startedAt: Double) {
        self.id = id
        status = .ended
        outcome = nil
        durationMs = nil
        self.startedBy = startedBy
        self.startedAt = startedAt
        people = []
        recording = .none
    }

    public var band: Band? {
        if status != .ended { return .join }
        guard outcome == .connected, recording != .none else { return nil }
        return .recording
    }

    static func outcome(_ call: HappyCallWire.Call) -> Outcome? {
        guard call.status == .ended else { return nil }
        if call.endReason == .declined { return .declined }
        // A channel's call is answered as it starts; a direct message's only once someone picks up.
        if call.endReason == .missed || call.endReason == .timeout || call.answeredAt == nil { return .missed }
        if let endedAt = call.endedAt, endedAt - call.startedAt < connectMs { return .notConnected }
        return .connected
    }

    static func recording(_ recording: HappyCallWire.Recording?) -> Recording {
        guard let recording else { return .none }
        switch recording.status {
        case .recording: return .recording
        case .processing: return .processing
        case .failed: return .failed
        case .ready:
            let durationMs = recording.durationMs ?? recording.tracks.map { $0.startOffsetMs + $0.durationMs }.max() ?? 0
            // A recording that holds no voice has nothing to play: it reads as unavailable, not as 0:00.
            guard durationMs > 0, recording.tracks.contains(where: { $0.size > 0 }) else { return .failed }
            return .ready(durationMs: durationMs)
        }
    }
}
