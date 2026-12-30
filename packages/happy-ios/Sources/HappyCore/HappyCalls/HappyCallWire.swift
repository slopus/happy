import Foundation
import HappyWire

/// Happy Calls: audio-only calls in channels and DMs, or with an
/// agent on Happy Cloud. Only messaging calls are recorded. These are the app's own shapes for the server's
/// `/v0/calls` routes (happy-cluster API.md "Happy Calls"), read once at the
/// boundary: a value that is not the shape the contract names reads as nil,
/// as the desktop's `callsRead.ts` reads it.
public enum HappyCallWire {
    /// The external feature flag that turns voice calls on, among
    /// `GET /v0/config`'s `featureFlags`.
    public static let featureFlag = "voice_calls"
    /// The one frame encryption scheme calls use.
    public static let frameScheme = "happy-calls-frame-v1"
    /// The events that say a call, or its recording, may have changed.
    public static let callUpdated = "calls.call.updated"
    public static let recordingUpdated = "calls.recording.updated"
    public static let eventPrefix = "calls."
    /// How long a DM rings before the server calls it missed.
    public static let ringSeconds: Double = 45

    public enum Status: String, Sendable, Equatable { case ringing, active, ended }
    public enum EndReason: String, Sendable, Equatable { case hangup, missed, declined, timeout, failed }

    public enum Destination: Sendable, Equatable {
        case channel(String)
        /// From Home the server chooses the member's Happy. A direct call
        /// names the conversation's agent, even before the server answers.
        case agent(id: String?, title: String?)

        public var channelId: String? { if case .channel(let id) = self { id } else { nil } }
        public var isAgent: Bool { if case .agent = self { true } else { false } }
        public var agentTitle: String? { if case .agent(_, let title) = self { title } else { nil } }
    }

    public enum Role: Sendable, Equatable {
        case user(String)
        case agent(id: String, title: String?)
    }

    public struct Participant: Sendable, Equatable {
        public var participantId: String
        public var role: Role
        public var userId: String? { if case .user(let id) = role { id } else { nil } }
        /// The participant's broadcast on the relay, `calls/<callId>/<participantId>`.
        public var broadcast: String?
        public var joinedAt: Double
        public var leftAt: Double?
        public var connected: Bool

        public init(participantId: String, userId: String, broadcast: String? = nil, joinedAt: Double, leftAt: Double? = nil, connected: Bool = true) {
            self.init(participantId: participantId, role: .user(userId), broadcast: broadcast, joinedAt: joinedAt, leftAt: leftAt, connected: connected)
        }

        public init(participantId: String, role: Role, broadcast: String? = nil, joinedAt: Double, leftAt: Double? = nil, connected: Bool = true) {
            self.participantId = participantId
            self.role = role
            self.broadcast = broadcast
            self.joinedAt = joinedAt
            self.leftAt = leftAt
            self.connected = connected
        }
    }

    public struct Call: Sendable, Equatable, Identifiable {
        public var id: String
        public var destination: Destination
        public var channelId: String? { destination.channelId }
        public var status: Status
        public var endReason: EndReason?
        public var startedBy: String
        /// Epoch milliseconds, as every time here.
        public var startedAt: Double
        public var answeredAt: Double?
        public var endedAt: Double?
        public var declinedBy: [String]
        public var recording: Bool
        /// Everyone who joined, in the order they joined, including those who left.
        public var participants: [Participant]

        public init(id: String, channelId: String, status: Status, endReason: EndReason? = nil, startedBy: String, startedAt: Double, answeredAt: Double? = nil,
                    endedAt: Double? = nil, declinedBy: [String] = [], recording: Bool = true, participants: [Participant] = []) {
            self.init(id: id, destination: .channel(channelId), status: status, endReason: endReason, startedBy: startedBy, startedAt: startedAt,
                      answeredAt: answeredAt, endedAt: endedAt, declinedBy: declinedBy, recording: recording, participants: participants)
        }

        public init(id: String, destination: Destination, status: Status, endReason: EndReason? = nil, startedBy: String, startedAt: Double, answeredAt: Double? = nil,
                    endedAt: Double? = nil, declinedBy: [String] = [], recording: Bool = false, participants: [Participant] = []) {
            self.id = id
            self.destination = destination
            self.status = status
            self.endReason = endReason
            self.startedBy = startedBy
            self.startedAt = startedAt
            self.answeredAt = answeredAt
            self.endedAt = endedAt
            self.declinedBy = declinedBy
            self.recording = !destination.isAgent && recording
            self.participants = participants
        }

        /// Everyone still in the call but `participantId`, with their broadcast's path.
        public func others(than participantId: String?) -> [String: String] {
            var peers: [String: String] = [:]
            for participant in participants where participant.leftAt == nil && participant.participantId != participantId {
                peers[participant.participantId] = participant.broadcast ?? ""
            }
            return peers
        }

        /// Whether `userId` is in it now.
        public func isIn(_ userId: String?) -> Bool {
            guard let userId else { return false }
            return participants.contains { $0.userId == userId && $0.leftAt == nil }
        }
    }

    /// The relay as the server gives it: dialed verbatim, never built or parsed.
    public struct Relay: Sendable, Equatable {
        public var url: String
        public var token: String?
        public var protocols: [String]
        public var expiresAt: Double

        public init(url: String, token: String?, protocols: [String], expiresAt: Double) {
            self.url = url
            self.token = token
            self.protocols = protocols
            self.expiresAt = expiresAt
        }
    }

    /// Everything the media needs to take part in a call. Only its holder
    /// ever gets one; it is never logged.
    public struct Session: Sendable, Equatable, CustomStringConvertible {
        public var relay: Relay
        public var namespace: String
        public var publish: String?
        public var participantId: String
        public var preferredCodec: String
        public var fallbackCodec: String
        /// The call's key, 32 bytes.
        public var key: Data

        public init(relay: Relay, namespace: String, publish: String?, participantId: String, preferredCodec: String, fallbackCodec: String, key: Data) {
            self.relay = relay
            self.namespace = namespace
            self.publish = publish
            self.participantId = participantId
            self.preferredCodec = preferredCodec
            self.fallbackCodec = fallbackCodec
            self.key = key
        }

        /// The relay's URL and the key stay out of logs.
        public var description: String { "Session(\(participantId), \(namespace))" }
    }

    public enum RecordingStatus: String, Sendable, Equatable { case recording, processing, ready, failed }

    public struct Track: Sendable, Equatable {
        public var participantId: String
        public var userId: String
        public var track: String
        public var codec: String
        public var mime: String
        public var startOffsetMs: Double
        public var durationMs: Double
        public var size: Int
        public var finished: Bool

        public init(participantId: String, userId: String, track: String, codec: String, mime: String, startOffsetMs: Double, durationMs: Double, size: Int, finished: Bool) {
            self.participantId = participantId
            self.userId = userId
            self.track = track
            self.codec = codec
            self.mime = mime
            self.startOffsetMs = startOffsetMs
            self.durationMs = durationMs
            self.size = size
            self.finished = finished
        }
    }

    public struct Recording: Sendable, Equatable {
        public var callId: String
        public var status: RecordingStatus
        public var durationMs: Double?
        public var tracks: [Track]

        public init(callId: String, status: RecordingStatus, durationMs: Double? = nil, tracks: [Track] = []) {
            self.callId = callId
            self.status = status
            self.durationMs = durationMs
            self.tracks = tracks
        }

        /// How long it plays: the server's word, else the end of its last track.
        public var playableMs: Double {
            durationMs ?? tracks.map { $0.startOffsetMs + $0.durationMs }.max() ?? 0
        }
    }

    // MARK: Reading

    /// A time in milliseconds, or as an ISO string.
    static func time(_ value: JSONValue?) -> Double? {
        if let number = value?.numberValue, number.isFinite { return number }
        guard let text = value?.stringValue else { return nil }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = formatter.date(from: text) { return date.timeIntervalSince1970 * 1000 }
        formatter.formatOptions = [.withInternetDateTime]
        return formatter.date(from: text).map { $0.timeIntervalSince1970 * 1000 }
    }

    private static func text(_ value: JSONValue?) -> String? {
        guard let text = value?.stringValue, !text.isEmpty else { return nil }
        return text
    }

    private static func count(_ value: JSONValue?) -> Double? {
        guard let number = value?.numberValue, number.isFinite, number >= 0 else { return nil }
        return number
    }

    static func participant(_ value: JSONValue) -> Participant? {
        guard let participantId = text(value["participantId"]), let joinedAt = time(value["joinedAt"]) else { return nil }
        let role: Role
        switch value["role"] {
        case nil, .string("user"):
            guard let userId = text(value["userId"]) else { return nil }
            role = .user(userId)
        case .string("agent"):
            guard let id = text(value["agentId"]) else { return nil }
            role = .agent(id: id, title: text(value["agentTitle"]))
        default: return nil
        }
        return Participant(participantId: participantId, role: role, broadcast: text(value["broadcast"]), joinedAt: joinedAt,
                           leftAt: time(value["leftAt"]), connected: value["connected"]?.boolValue == true)
    }

    public static func call(_ value: JSONValue?) -> Call? {
        guard let value, let id = text(value["id"]),
              let status = text(value["status"]).flatMap(Status.init(rawValue:)),
              let startedBy = text(value["startedBy"]), let startedAt = time(value["startedAt"]) else { return nil }
        let destination: Destination
        switch value["kind"] {
        case nil:
            guard let channel = text(value["channelId"]) else { return nil }
            destination = .channel(channel)
        case .string("agent"):
            guard let agent = text(value["agentId"]), text(value["channelId"]) == nil, status != .ringing,
                  value["recording"]?.boolValue == false else { return nil }
            destination = .agent(id: agent, title: text(value["agentTitle"]))
        default: return nil
        }
        return Call(id: id, destination: destination, status: status, endReason: text(value["endReason"]).flatMap(EndReason.init(rawValue:)),
                    startedBy: startedBy, startedAt: startedAt, answeredAt: time(value["answeredAt"]), endedAt: time(value["endedAt"]),
                    declinedBy: (value["declinedBy"]?.arrayValue ?? []).compactMap { text($0) },
                    recording: value["recording"]?.boolValue == true,
                    participants: (value["participants"]?.arrayValue ?? []).compactMap(participant))
    }

    static func relay(_ value: JSONValue?) -> Relay? {
        guard let value, let url = text(value["url"]), let expiresAt = time(value["expiresAt"]) else { return nil }
        let protocols = (value["protocols"]?.arrayValue ?? []).compactMap { text($0) }
        guard !protocols.isEmpty else { return nil }
        return Relay(url: url, token: text(value["token"]), protocols: protocols, expiresAt: expiresAt)
    }

    /// A session, or nil for one this app can't take part with (another
    /// frame scheme, a key that isn't 32 bytes).
    public static func session(_ value: JSONValue?) -> Session? {
        guard let value, let relay = relay(value["relay"]), let namespace = text(value["namespace"]),
              let participantId = text(value["participantId"]),
              let preferred = text(value["codecs"]?["preferred"]), let fallback = text(value["codecs"]?["fallback"]),
              value["media"]?["scheme"]?.stringValue == frameScheme,
              let encoded = text(value["media"]?["key"]), let key = Data(base64Encoded: encoded), key.count == 32 else { return nil }
        return Session(relay: relay, namespace: namespace, publish: text(value["publish"]), participantId: participantId,
                       preferredCodec: preferred, fallbackCodec: fallback, key: key)
    }

    static func track(_ value: JSONValue) -> Track? {
        guard let participantId = text(value["participantId"]), let userId = text(value["userId"]), let track = text(value["track"]),
              let codec = text(value["codec"]), let mime = text(value["mime"]), let offset = count(value["startOffsetMs"]),
              let duration = count(value["durationMs"]), let size = count(value["size"]) else { return nil }
        return Track(participantId: participantId, userId: userId, track: track, codec: codec, mime: mime, startOffsetMs: offset,
                     durationMs: duration, size: Int(size), finished: value["finished"]?.boolValue == true)
    }

    public static func recording(_ value: JSONValue?) -> Recording? {
        guard let value, let callId = text(value["callId"]), let status = text(value["status"]).flatMap(RecordingStatus.init(rawValue:)) else { return nil }
        return Recording(callId: callId, status: status, durationMs: count(value["durationMs"]), tracks: (value["tracks"]?.arrayValue ?? []).compactMap(track))
    }

    /// The call an event names: `calls.call.updated { call }` or
    /// `calls.recording.updated { callId }`. Only which call it is matters;
    /// it is read again from the server.
    public static func eventTarget(_ payload: JSONValue?) -> (callId: String, channelId: String?)? {
        if let id = text(payload?["call"]?["id"]) { return (id, text(payload?["call"]?["channelId"])) }
        return text(payload?["callId"]).map { ($0, nil) }
    }

    /// Whether `GET /v0/config`'s answer turns calls on: its `featureFlags`
    /// (at the top or under `config`) holds `voice_calls`.
    public static func flagOn(config: JSONValue?, flag: String = featureFlag) -> Bool {
        let flags = config?["featureFlags"]?.arrayValue ?? config?["config"]?["featureFlags"]?.arrayValue ?? []
        return flags.contains(.string(flag))
    }
}

/// What a call route's refusal means to the person, by the server's code.
public enum HappyCallRefusal {
    /// Codes that only say there was nothing left to do, such as leaving an ended call.
    public static func moot(_ error: any Error) -> Bool {
        guard case AgentClientError.status(409, let code, _) = error else { return false }
        return code == "call_ended" || code == "not_in_call" || code == "not_ringing"
    }

    public static func code(_ error: any Error) -> String? {
        guard case AgentClientError.status(_, let code, _) = error else { return nil }
        return code
    }
}
