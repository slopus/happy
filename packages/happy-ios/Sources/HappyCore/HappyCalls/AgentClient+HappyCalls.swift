import Foundation
import HappyWire

/// The routes the calls store uses, so tests and the harness can stand in
/// for a server.
public protocol HappyCallRoutes: Sendable {
    /// Whether the server offers calls: `capabilities.calls` and
    /// `voice_calls` among `GET /v0/config`'s `featureFlags`.
    func callsOffered() async throws -> Bool
    /// Starts the channel's call, or joins the one going on there.
    func callStart(channelId: String) async throws -> (HappyCallWire.Call, HappyCallWire.Session)
    func callJoin(_ callId: String) async throws -> (HappyCallWire.Call, HappyCallWire.Session)
    func callToken(_ callId: String) async throws -> HappyCallWire.Session
    func callHeartbeat(_ callId: String) async throws
    func callLeave(_ callId: String) async throws -> HappyCallWire.Call?
    func callDecline(_ callId: String) async throws -> HappyCallWire.Call?
    func call(_ callId: String) async throws -> HappyCallWire.Call
    func channelCalls(_ channelId: String, before: String?, limit: Int) async throws -> (calls: [HappyCallWire.Call], next: String?)
    func callRecording(_ callId: String) async throws -> HappyCallWire.Recording
    func callRecordingTrack(_ callId: String, participantId: String, track: String) async throws -> Data
}

extension AgentClient: HappyCallRoutes {
    private static func callPath(_ callId: String) -> String { "/v0/calls/" + escape(callId) }

    private func callAnswer(_ method: String, _ path: String) async throws -> (HappyCallWire.Call, HappyCallWire.Session) {
        let body = try JSONValue.decode(try await send(method, path, json: .object(["mutationId": .string(UUID().uuidString.lowercased())])).body)
        guard let call = HappyCallWire.call(body["call"]), let session = HappyCallWire.session(body["session"]) else { throw AgentClientError.invalidResponse }
        return (call, session)
    }

    public func callsOffered() async throws -> Bool {
        guard try await served()["capabilities"]?["calls"]?.boolValue == true else { return false }
        return HappyCallWire.flagOn(config: try await decode(JSONValue.self, "GET", "/v0/config"))
    }

    public func callStart(channelId: String) async throws -> (HappyCallWire.Call, HappyCallWire.Session) {
        try await callAnswer("POST", Self.messaging("/channels/\(Self.escape(channelId))/call"))
    }

    public func callJoin(_ callId: String) async throws -> (HappyCallWire.Call, HappyCallWire.Session) {
        try await callAnswer("POST", Self.callPath(callId) + "/join")
    }

    public func callToken(_ callId: String) async throws -> HappyCallWire.Session {
        let body = try await decode(JSONValue.self, "POST", Self.callPath(callId) + "/token")
        guard let session = HappyCallWire.session(body["session"]) else { throw AgentClientError.invalidResponse }
        return session
    }

    public func callHeartbeat(_ callId: String) async throws {
        _ = try await send("POST", Self.callPath(callId) + "/heartbeat")
    }

    public func callLeave(_ callId: String) async throws -> HappyCallWire.Call? {
        HappyCallWire.call(try await decode(JSONValue.self, "POST", Self.callPath(callId) + "/leave", json: .object([:]))["call"])
    }

    public func callDecline(_ callId: String) async throws -> HappyCallWire.Call? {
        HappyCallWire.call(try await decode(JSONValue.self, "POST", Self.callPath(callId) + "/decline", json: .object([:]))["call"])
    }

    public func call(_ callId: String) async throws -> HappyCallWire.Call {
        guard let call = HappyCallWire.call(try await decode(JSONValue.self, "GET", Self.callPath(callId))["call"]) else { throw AgentClientError.invalidResponse }
        return call
    }

    public func channelCalls(_ channelId: String, before: String?, limit: Int) async throws -> (calls: [HappyCallWire.Call], next: String?) {
        var path = Self.messaging("/channels/\(Self.escape(channelId))/calls?limit=\(limit)")
        if let before { path += "&before=" + Self.escape(before) }
        let body = try await decode(JSONValue.self, "GET", path)
        return ((body["calls"]?.arrayValue ?? []).compactMap(HappyCallWire.call), body["next"]?.stringValue)
    }

    public func callRecording(_ callId: String) async throws -> HappyCallWire.Recording {
        guard let recording = HappyCallWire.recording(try await decode(JSONValue.self, "GET", Self.callPath(callId) + "/recording")["recording"]) else {
            throw AgentClientError.invalidResponse
        }
        return recording
    }

    public func callRecordingTrack(_ callId: String, participantId: String, track: String) async throws -> Data {
        try await send("GET", Self.callPath(callId) + "/recording/tracks/\(Self.escape(participantId))/\(Self.escape(track))", category: .file).body
    }
}
