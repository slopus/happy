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
                                  team: scopes?["team"]?.boolValue == true, personal: scopes?["personal"]?.boolValue == true, items: items)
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

    /// Imports only the selected discovery item, on the computer that found it.
    /// If the scope read fails, let the person retry instead of guessing team.
    public func importFoundSignIn(_ found: OnboardingGate.Found) async -> FoundSignIn.State {
        guard let look = try? await inferenceDiscovery(computer: found.computerId), look.team || look.personal else { return .failed }
        let personal = !look.team
        var asked = false
        // A look that runs now is waited for, a little.
        for _ in 0..<5 where !asked {
            do {
                _ = try await importInference(computer: found.computerId, item: found.itemId, personal: personal)
                asked = true
            } catch AgentClientError.status(409, _, _) {
                guard (try? await Task.sleep(for: .seconds(2))) != nil else { return .failed }
            } catch {
                return .failed
            }
        }
        guard asked else { return .failed }
        let until = ContinuousClock.now + .seconds(90)
        while ContinuousClock.now < until {
            guard (try? await Task.sleep(for: .milliseconds(1500))) != nil else { return .failed }
            guard let look = try? await inferenceDiscovery(computer: found.computerId) else { continue }
            switch look.items[found.itemId] {
            case .imported?: return .imported
            case .failed?, .unsupported?: return .failed
            default:
                // Over without it imported: not found again, or not taken.
                if look.status == .done || look.status == .failed { return .failed }
            }
        }
        return .failed
    }
}
