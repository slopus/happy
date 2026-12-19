import Foundation
import HappyWire

/// The look for AI sign-ins and keys on one of the person's own computers
/// (`/v0/computers/{id}/inference-discovery`), as far as importing one
/// needs it: for whom the reader may import, and how each item came out.
/// Nothing here holds a secret; the computer does the import itself.
public struct InferenceDiscovery: Equatable, Sendable {
    public enum Status: String, Sendable { case none, running, done, failed }

    /// How an item came out of the latest run.
    public enum Result: Equatable, Sendable {
        case checking
        /// Found, and not imported.
        case available
        /// Imported now, already there, or working as it is.
        case imported
        case failed
        /// Happy Cloud can't use it yet.
        case unsupported
    }

    public var status: Status
    /// The team's connections (`providers.manage`) and the reader's own (`providers.own`).
    public var team: Bool
    public var personal: Bool
    /// By item ID.
    public var items: [String: Result]

    public init(status: Status = .none, team: Bool = true, personal: Bool = true, items: [String: Result] = [:]) {
        self.status = status; self.team = team; self.personal = personal; self.items = items
    }

    static func read(_ body: JSONValue) -> InferenceDiscovery {
        var items: [String: Result] = [:]
        for item in body["items"]?.arrayValue ?? [] {
            guard let id = item["id"]?.stringValue, !id.isEmpty else { continue }
            items[id] = switch item["result"]?["kind"]?.stringValue {
            case "checking": .checking
            case "available": .available
            case "imported", "duplicate", "works": .imported
            case "unsupported": .unsupported
            default: .failed
            }
        }
        let scopes = body["scopes"]
        return InferenceDiscovery(status: body["status"]?.stringValue.flatMap(Status.init(rawValue:)) ?? .none,
                                  team: scopes?["team"]?.boolValue != false, personal: scopes?["personal"]?.boolValue != false, items: items)
    }
}

extension AgentClient {
    /// `GET /v0/computers/{id}/inference-discovery`: the latest look at the person's own computer.
    public func inferenceDiscovery(computer: String) async throws -> InferenceDiscovery {
        InferenceDiscovery.read(try await decode(JSONValue.self, "GET", "/v0/computers/\(Self.escape(computer))/inference-discovery"))
    }

    /// `POST /v0/computers/{id}/inference-discovery` `{ import }`: the computer
    /// imports the item, to the team's connections (`personal` false) or the
    /// reader's own. `409 discovery_running` while a look runs.
    public func importInference(computer: String, item: String, personal: Bool) async throws -> InferenceDiscovery {
        var pick: [String: JSONValue] = ["itemId": .string(item)]
        if personal { pick["scope"] = .string("personal") }
        let body = JSONValue.object(["import": .array([.object(pick)])])
        return InferenceDiscovery.read(try await decode(JSONValue.self, "POST", "/v0/computers/\(Self.escape(computer))/inference-discovery", json: body))
    }
}
