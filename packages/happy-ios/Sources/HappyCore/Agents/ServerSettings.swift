import Foundation
import HappyWire

/// Owner settings from a single `/v0/config` response. A missing Happy MCP
/// switch means the server doesn't support it. Supported servers default to off.
public struct ServerSettings: Equatable, Sendable {
    public private(set) var receipts: ServerReceiptSettings
    public private(set) var happyMcpEnabled: Bool?

    public init(config answer: JSONValue) {
        let config = answer["config"] ?? answer
        receipts = ServerReceiptSettings(config: answer)
        happyMcpEnabled = config["happyMcp"]?["enabled"]?.boolValue
    }

    public enum Change: Sendable {
        case happyMcp(Bool)
        case receiptsEnabled(Bool)
        case readTimesDays(Int)
        case smallGroupMaxMembers(Int)

        public var key: String {
            switch self {
            case .happyMcp: "happyMcp"
            case .receiptsEnabled: ServerReceiptSettings.enabledKey
            case .readTimesDays: ServerReceiptSettings.readTimesDaysKey
            case .smallGroupMaxMembers: ServerReceiptSettings.smallGroupKey
            }
        }

        var patch: JSONValue {
            let value: JSONValue
            switch self {
            case .happyMcp(let enabled):
                return .object(["happyMcp": .object(["enabled": .bool(enabled)]), "mutationId": .string(UUID().uuidString.lowercased())])
            case .receiptsEnabled(let enabled): value = .bool(enabled)
            case .readTimesDays(let days): value = .number(Double(days))
            case .smallGroupMaxMembers(let members): value = .number(Double(members))
            }
            return .object(["settings": .object([key: value])])
        }
    }

    public mutating func apply(_ change: Change) {
        switch change {
        case .happyMcp(let enabled):
            if happyMcpEnabled != nil { happyMcpEnabled = enabled }
        case .receiptsEnabled(let enabled): receipts.enabled = enabled
        case .readTimesDays(let days): receipts.readTimesDays = days
        case .smallGroupMaxMembers(let members): receipts.smallGroupMaxMembers = members
        }
    }
}

extension AgentClient {
    public func serverSettings() async throws -> ServerSettings {
        ServerSettings(config: try await serverConfig())
    }

    public func setServerSetting(_ change: ServerSettings.Change) async throws -> ServerSettings {
        ServerSettings(config: try await decode(JSONValue.self, "PATCH", "/v0/config", json: change.patch))
    }
}
