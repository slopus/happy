import Foundation
import HappyWire

/// The routes the calls store uses, so tests and the harness can stand in
/// for a server.
public protocol HappyCallRoutes: Sendable {
    /// Whether the server offers calls: `capabilities.calls` and
    /// `voice_calls` among `GET /v0/config`'s `featureFlags`.
    func callsOffered() async throws -> Bool
    func callFeatures() async throws -> HappyCallFeatures
    func callAgent(_ agentId: String?, sidebarSpaceId: String?, quote: AgentVoiceOffer) async throws -> (HappyCallWire.Call, HappyCallWire.Session)
    func callFocus(_ callId: String, agentId: String?, sidebarSpaceId: String?) async throws
    /// Starts the channel's call, or joins the one going on there.
    func callStart(channelId: String) async throws -> (HappyCallWire.Call, HappyCallWire.Session)
    func callJoin(_ callId: String) async throws -> (HappyCallWire.Call, HappyCallWire.Session)
    func callToken(_ callId: String) async throws -> HappyCallWire.Session
    func callHeartbeat(_ callId: String) async throws
    func callLeave(_ callId: String) async throws -> HappyCallWire.Call?
    func callDecline(_ callId: String) async throws -> HappyCallWire.Call?
    func call(_ callId: String) async throws -> HappyCallWire.Call
    /// A channel's newest calls, newest first: only ever read for the one
    /// going on there, never for its history.
    func channelCalls(_ channelId: String, limit: Int) async throws -> [HappyCallWire.Call]
    func callRecording(_ callId: String) async throws -> HappyCallWire.Recording
    func callRecordingTrack(_ callId: String, participantId: String, track: String) async throws -> Data
}

public struct HappyCallFeatures: Equatable, Sendable {
    public let messaging: Bool
    public let offer: AgentVoiceOffer?
    public let voicePlugins: [AgentVoiceOffer]
    public var agent: Bool { offer != nil }

    public init(messaging: Bool = false, offer: AgentVoiceOffer? = nil, voicePlugins: [AgentVoiceOffer] = []) {
        self.messaging = messaging
        self.offer = messaging && offer?.enabled == true ? offer : nil
        self.voicePlugins = voicePlugins
    }

    public init(capabilities: JSONValue?, config: JSONValue) {
        let calls = capabilities?["calls"]?.boolValue == true && HappyCallWire.flagOn(config: config)
        let agents = capabilities?["agentCalls"]?.boolValue == true && HappyCallWire.flagOn(config: config, flag: "agent_calls")
        let plugins = (config["voicePlugins"]?.arrayValue ?? []).compactMap { AgentVoiceOffer($0) }
        let selected = AgentVoiceOffer(config["agentVoice"])
        self.init(messaging: calls, offer: agents ? selected : nil, voicePlugins: plugins)
    }
}

extension HappyCallRoutes {
    public func callFeatures() async throws -> HappyCallFeatures { HappyCallFeatures(messaging: try await callsOffered()) }
    public func callAgent(_ agentId: String?, sidebarSpaceId: String?, quote: AgentVoiceOffer) async throws -> (HappyCallWire.Call, HappyCallWire.Session) { throw HappyCallsError.off }
    public func callFocus(_ callId: String, agentId: String?, sidebarSpaceId: String?) async throws {}
}

extension AgentClient: HappyCallRoutes {
    private static func callPath(_ callId: String) -> String { "/v0/calls/" + escape(callId) }

    private func callAnswer(_ method: String, _ path: String, sidebarSpaceId: String? = nil, quote: AgentVoiceOffer? = nil) async throws -> (HappyCallWire.Call, HappyCallWire.Session) {
        var parameters: [String: JSONValue] = ["mutationId": .string(UUID().uuidString.lowercased())]
        if let sidebarSpaceId, !sidebarSpaceId.isEmpty { parameters["sidebarSpaceId"] = .string(sidebarSpaceId) }
        if let quote {
            parameters["pluginId"] = .string(quote.pluginId)
            parameters["pricePerMinuteMicros"] = .number(Double(quote.pricePerMinuteMicros))
        }
        let body = try JSONValue.decode(try await send(method, path, json: .object(parameters)).body)
        guard let call = HappyCallWire.call(body["call"]), let session = HappyCallWire.session(body["session"]) else { throw AgentClientError.invalidResponse }
        return (call, session)
    }

    public func callsOffered() async throws -> Bool {
        try await callFeatures().messaging
    }

    public func callFeatures() async throws -> HappyCallFeatures {
        let capabilities = try await served()["capabilities"]
        let config = try await decode(JSONValue.self, "GET", "/v0/config")
        return HappyCallFeatures(capabilities: capabilities, config: config)
    }

    public func callAgent(_ agentId: String?, sidebarSpaceId: String?, quote: AgentVoiceOffer) async throws -> (HappyCallWire.Call, HappyCallWire.Session) {
        // ClientIdTransport adds the ID this process registered for client tools.
        let path = agentId.map { "/v0/agents/" + Self.escape($0) + "/call" } ?? "/v0/calls/agent"
        do {
            return try await callAnswer("POST", path, sidebarSpaceId: sidebarSpaceId, quote: quote)
        } catch AgentClientError.status(402, "voice_payment_required"?, _) {
            // The same refusal covers exhausted credit and the monthly cap.
            throw AgentClientError.status(402, code: "voice_payment_required",
                                          message: "Check this server’s credits and monthly spending cap.")
        }
    }

    public func callFocus(_ callId: String, agentId: String?, sidebarSpaceId: String?) async throws {
        var body: [String: JSONValue] = ["agentId": agentId.map(JSONValue.string) ?? .null]
        if let sidebarSpaceId, !sidebarSpaceId.isEmpty { body["sidebarSpaceId"] = .string(sidebarSpaceId) }
        _ = try await send("POST", Self.callPath(callId) + "/focus", json: .object(body))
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

    public func channelCalls(_ channelId: String, limit: Int) async throws -> [HappyCallWire.Call] {
        let body = try await decode(JSONValue.self, "GET", Self.messaging("/channels/\(Self.escape(channelId))/calls?limit=\(limit)"))
        return (body["calls"]?.arrayValue ?? []).compactMap(HappyCallWire.call)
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
