#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
import HappyCore
@testable import HappyUI
import HappyWire

/// A seeded Happy Cloud with the two ordinary call start routes. Only the
/// network and audio device are fixtures. CallKit, the parser, lifecycle,
/// screen, actions and account are the app's.
final class ClusterAgentCalls: HappyCallMedia, Sendable {
    static var enabled: Bool { ProcessInfo.processInfo.arguments.contains("-agentcalls") }

    @MainActor static func install() {
        AgentCallPresentation.microphoneFixture = !ProcessInfo.processInfo.arguments.contains("-voice-deny-mic")
        HappyCallMediaFactory.install { session, events in
            guard session.participantId == "phone", ["calls/voice", "calls/call-live"].contains(session.namespace) else { throw HappyCallsError.gone }
            events.microphone(.on)
            if !ProcessInfo.processInfo.arguments.contains("-voice-connecting") { events.connection(.connected) }
            return ClusterAgentCalls()
        }
    }

    func participantsUpdate(_ peers: [String: String]) {}
    func relayUpdate(_ relay: HappyCallWire.Relay) {}
    func microphoneRetry() {}
    func mutedUpdate(_ muted: Bool) {}
    func level(_ participantId: String?) -> Float { 0 }
    func stats() -> HappyCallsStore.MediaStats { .init() }
    func close() {}

    static func answer(_ method: String, _ path: String, sent: JSONValue?, focus: inout String?, price: inout Int) -> HTTP1Response? {
        func json(_ text: String, code: Int = 200) -> HTTP1Response {
            HTTP1Response(status: code, headers: ["content-type": "application/json"], body: Data(text.utf8))
        }
        let now = Int(Date().timeIntervalSince1970 * 1000)
        switch (method, path) {
        case ("GET", "/v0/config"):
            let enabled = !ProcessInfo.processInfo.arguments.contains("-voice-disabled")
            let offer = #"{"pluginId":"elevenlabs_voice","name":"ElevenLabs Voice","provider":"ElevenLabs","enabled":\#(enabled),"pricePerMinuteMicros":\#(price)}"#
            return json(#"{"featureFlags":["voice_calls","agent_calls"],"voicePlugins":[\#(offer)],"agentVoice":\#(enabled ? offer : "null"),"# + ClusterAgentForwards.config.dropFirst())
        case ("POST", "/v0/calls/agent"): focus = "cos-agent"
        case ("POST", "/v0/agents/t1-agent/call"): focus = "t1-agent"
        case ("POST", "/v0/calls/call-live/join"): focus = "channel"
        case ("POST", "/v0/calls/voice/heartbeat"), ("POST", "/v0/calls/call-live/heartbeat"), ("POST", "/v0/calls/voice/focus"): return json("", code: 204)
        case ("POST", "/v0/calls/voice/token") where focus != "channel": break
        case ("GET", "/v0/calls/voice"), ("POST", "/v0/calls/voice/leave"), ("POST", "/v0/calls/call-live/leave"): break
        default: return nil
        }
        guard let id = focus else { return nil }
        let leaving = path.hasSuffix("/leave")
        let human = id == "channel"
        let title = id == "cos-agent" ? "Happy" : "Plan the launch"
        let target = human ? #""channelId":"humans""# : #""kind":"agent","channelId":null,"agentId":"\#(id)","agentTitle":"\#(title)""#
        let peer = human ? #""userId":"olga""# : #""role":"agent","userId":null,"agentId":"\#(id)","agentTitle":"\#(title)""#
        let callId = human ? "call-live" : "voice"
        let call = #"""
        {"id":"\#(callId)",\#(target),"status":"\#(leaving ? "ended" : "active")","startedBy":"steve","startedAt":\#(now),"answeredAt":\#(now),"recording":\#(human),
         "participants":[{"participantId":"other",\#(peer),"broadcast":"calls/\#(callId)/other","joinedAt":\#(now),"connected":true},
                         {"participantId":"phone","role":"user","userId":"steve","broadcast":"calls/\#(callId)/phone","joinedAt":\#(now),"connected":true}]}
        """#
        if leaving { focus = nil }
        if method == "GET" || leaving { return json(#"{"call":\#(call)}"#) }
        let session = #"""
        {"relay":{"url":"https://relay.invalid","protocols":["moq-transport-18"],"expiresAt":\#(now + 3600000)},
          "namespace":"calls/\#(callId)","publish":"calls/\#(callId)/phone","participantId":"phone","codecs":{"preferred":"mp4a.40.2","fallback":"opus"},
          "media":{"scheme":"happy-calls-frame-v1","key":"\#(Data(repeating: 7, count: 32).base64EncodedString())"}}
        """#
        // Resync renews an existing session without starting or billing a new call.
        if path == "/v0/calls/voice/token" { return json(#"{"session":\#(session)}"#) }
        guard sent?["mutationId"]?.stringValue != nil else { return json("{}", code: 400) }
        if !human {
            guard sent?["pluginId"] == .string("elevenlabs_voice"), sent?["pricePerMinuteMicros"] == .number(Double(price)) else {
                return json(#"{"code":"voice_price_changed","error":"The rate changed."}"#, code: 409)
            }
            if ProcessInfo.processInfo.arguments.contains("-voice-repriced"), price == 120_000 {
                price = 175_000
                focus = nil
                return json(#"{"code":"voice_price_changed","error":"The rate changed."}"#, code: 409)
            }
            if ProcessInfo.processInfo.arguments.contains("-voice-no-credit") {
                return json(#"{"code":"voice_payment_required","error":"This server needs more credits for voice calls."}"#, code: 402)
            }
            if ProcessInfo.processInfo.arguments.contains("-voice-revoked") {
                return json(#"{"code":"voice_disabled","error":"Your access to voice calls was revoked."}"#, code: 403)
            }
        }
        if ProcessInfo.processInfo.arguments.contains("-agentcallfailure") {
            return json(#"{"code":"calls_unavailable","error":"Voice is temporarily unavailable."}"#, code: 503)
        }
        return json(#"{"call":\#(call),"session":\#(session)}"#)
    }
}
#endif
