import Foundation
import HappyWire

/// The wire of client tools: what an agent does in the person's own app
/// (happy-cluster `docs/client-tools.md`, the contract this follows).
public enum ClientToolWire {
    /// `GET /v0/health`'s flag; nothing below is sent without it.
    public static let capability = "clientTools"
    static let callEvent = "client_tool.call"
    static let cancelEvent = "client_tool.cancel"

    public static func isFrame(_ event: String) -> Bool { event == callEvent || event == cancelEvent }

    static let longestError = 1_024
    static let largestResult = 64 * 1_024
}

/// A call the server routed to this client. What is missing reads as the
/// careful choice: ask, and unattended.
public struct ClientToolCall: Equatable, Sendable {
    public var id: String
    /// The conversation asking.
    public var agentId: String
    public var tool: String
    public var arguments: JSONValue
    public var confirm: Bool
    public var attended: Bool
    public var confirmTime: Duration
    public var timeout: Duration

    public init(id: String, agentId: String, tool: String, arguments: JSONValue = .object([:]), confirm: Bool = false, attended: Bool = true,
                confirmTime: Duration = .seconds(120), timeout: Duration = .seconds(15)) {
        self.id = id
        self.agentId = agentId
        self.tool = tool
        self.arguments = arguments
        self.confirm = confirm
        self.attended = attended
        self.confirmTime = confirmTime
        self.timeout = timeout
    }

    /// The call as it stands `time` after it was told: with less time left.
    func after(_ time: Duration) -> ClientToolCall {
        var call = self
        if confirm { call.confirmTime -= time } else { call.timeout -= time }
        return call
    }

    init?(_ json: JSONValue) {
        guard let id = json["id"]?.stringValue, !id.isEmpty, let tool = json["tool"]?.stringValue else { return nil }
        func time(_ key: String, _ otherwise: Double) -> Duration {
            .milliseconds(Int(min(120_000, max(0, json[key]?.numberValue ?? otherwise))))
        }
        self.init(id: id, agentId: json["agentId"]?.stringValue ?? "", tool: tool, arguments: json["arguments"] ?? .object([:]),
                  confirm: json["confirm"]?.boolValue ?? true, attended: json["attended"]?.boolValue ?? false,
                  confirmTime: time("confirmMs", 120_000), timeout: time("timeoutMs", 15_000))
    }
}

/// `PUT /v0/client-tools/streams/{streamId}`'s body.
public struct ClientToolRegistration: Equatable, Sendable {
    public var clientId: String
    public var deviceId: String
    public var deviceKind: String
    public var name: String?
    public var appVersion: String?
    public var active: Bool
    public var tools: [JSONValue]

    var json: JSONValue {
        var object: [String: JSONValue] = [
            "clientId": .string(clientId), "deviceId": .string(deviceId), "deviceKind": .string(deviceKind),
            "platform": .string("ios"), "active": .bool(active), "tools": .array(tools),
        ]
        if let name { object["name"] = .string(name) }
        if let appVersion { object["appVersion"] = .string(appVersion) }
        return .object(object)
    }
}

public enum ClientToolStatus: String, Sendable { case running }

public enum ClientToolOutcome: Equatable, Sendable {
    case completed(JSONValue)
    /// The person said no.
    case denied
    /// Why, for the model.
    case failed(String)

    func json(clientId: String) -> JSONValue {
        var object: [String: JSONValue] = ["clientId": .string(clientId)]
        switch self {
        case .completed(let result):
            guard let size = try? result.encoded().count, size <= ClientToolWire.largestResult else {
                return ClientToolOutcome.failed("It was done, but its result is too large to send.").json(clientId: clientId)
            }
            object["outcome"] = .string("completed")
            object["result"] = result
        case .denied:
            object["outcome"] = .string("denied")
        case .failed(let error):
            object["outcome"] = .string("failed")
            object["error"] = .string(String(error.prefix(ClientToolWire.longestError)))
        }
        return .object(object)
    }
}

/// The three routes, for the store to call; a test's stand in.
public protocol ClientToolRoutes: Sendable {
    /// Replaces what the stream registered; answers this client's calls still open.
    func registerClientTools(streamId: String, _ registration: ClientToolRegistration) async throws -> [ClientToolCall]
    func reportClientTool(_ callId: String, clientId: String, status: ClientToolStatus) async throws
    func finishClientTool(_ callId: String, clientId: String, outcome: ClientToolOutcome) async throws
}

extension AgentClient: ClientToolRoutes {
    public func registerClientTools(streamId: String, _ registration: ClientToolRegistration) async throws -> [ClientToolCall] {
        let answer = try await decode(JSONValue.self, "PUT", "/v0/client-tools/streams/\(Self.escape(streamId))", json: registration.json)
        return (answer["calls"]?.arrayValue ?? []).compactMap(ClientToolCall.init)
    }

    public func reportClientTool(_ callId: String, clientId: String, status: ClientToolStatus) async throws {
        _ = try await send("POST", "/v0/client-tools/calls/\(Self.escape(callId))/status",
                           json: .object(["clientId": .string(clientId), "status": .string(status.rawValue)]))
    }

    public func finishClientTool(_ callId: String, clientId: String, outcome: ClientToolOutcome) async throws {
        _ = try await send("POST", "/v0/client-tools/calls/\(Self.escape(callId))/result", json: outcome.json(clientId: clientId))
    }
}
