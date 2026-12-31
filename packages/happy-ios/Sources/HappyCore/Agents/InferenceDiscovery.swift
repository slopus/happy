import Foundation
import HappyWire

/// The look for AI sign-ins and keys on one of the person's own computers
/// (`/v0/computers/{id}/inference-discovery`), as far as importing one
/// needs it: for whom the reader may import, and how each item came out.
/// Nothing here holds a secret; the computer does the import itself.
public struct InferenceDiscovery: Equatable, Sendable {
    public enum Status: String, Sendable { case none, waiting, running, done, failed, unknown }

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
        return InferenceDiscovery(status: body["status"]?.stringValue.flatMap(Status.init(rawValue:)) ?? .unknown,
                                  team: scopes?["team"]?.boolValue == true, personal: scopes?["personal"]?.boolValue == true, items: items)
    }
}

extension AgentClient {
    /// `GET /v0/computers/{id}/inference-discovery`: the latest look at the person's own computer.
    public func inferenceDiscovery(computer: String) async throws -> InferenceDiscovery {
        InferenceDiscovery.read(try await decode(JSONValue.self, "GET", "/v0/computers/\(Self.escape(computer))/inference-discovery"))
    }

    /// Only an explicit Retry can replace an earlier search. An automatic
    /// request may instead return the existing run (200) or conflict (409).
    func searchInference(computer: String, automatic: Bool) async throws -> InferenceDiscovery {
        let query = automatic ? "onboarding=true&automatic=true" : "onboarding=true"
        let path = "/v0/computers/\(Self.escape(computer))/inference-discovery?\(query)"
        do {
            let response = try await send("POST", path, json: .object([:]))
            if response.status == 202 { return InferenceDiscovery.read(try JSONValue.decode(response.body)) }
        } catch AgentClientError.status(409, _, _) {}
        try Task.checkCancellation()
        return try await inferenceDiscovery(computer: computer)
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

/// One per chat host. Reconcile on both the chat's input and gate events:
/// a computer may join after the card appears without changing its phase.
@MainActor
public final class OnboardingInferenceSearch {
    private let client: AgentClient
    private var item: String?
    private var checked: Set<String> = []
    private var pending: [String: Task<Void, Never>] = [:]

    private let refresh: @MainActor () async -> Void
    /// Reads nothing. Stored, never an async closure in the default itself:
    /// see `InvalidateSync.taskSleep`.
    public static let noRefresh: @MainActor () async -> Void = {}

    public init(client: AgentClient, refresh: @escaping @MainActor () async -> Void = OnboardingInferenceSearch.noRefresh) {
        self.client = client
        self.refresh = refresh
    }
    deinit { for task in pending.values { task.cancel() } }

    /// Explicit retry is offered only when a previous denial can be
    /// attributed to one eligible computer. Never guess between computers.
    public static func retryComputer(_ onboarding: Onboarding?) -> String? {
        guard let onboarding, !onboarding.finished, let gate = onboarding.gate("inference"),
              gate.status == .open, gate.canComplete, case .inference(let inference) = gate.kind,
              inference.discoveryAccessDecided, inference.found.isEmpty,
              case .computer(let computer)? = onboarding.gate("computer")?.kind,
              computer.discoveryCandidates.count == 1 else { return nil }
        return computer.discoveryCandidates.first
    }

    public func retry(computer: String, card: String) async {
        guard self.item == card, pending[computer] == nil,
              let look = try? await client.inferenceDiscovery(computer: computer),
              look.status == .failed, look.team || look.personal,
              let current = try? await client.awaitedOnboardingStep(), current.item == card,
              current.step == "inference", self.item == card, !Task.isCancelled else { return }
        _ = try? await client.searchInference(computer: computer, automatic: false)
        await refresh()
    }

    public func update(item: String?, onboarding: Onboarding?) {
        var candidates: Set<String> = []
        if item != nil, let onboarding, !onboarding.finished,
           let gate = onboarding.gate("inference"), gate.status == .open, gate.canComplete,
           case .inference(let inference) = gate.kind, !inference.discoveryAccessDecided,
           case .computer(let computer)? = onboarding.gate("computer")?.kind {
            candidates = computer.discoveryCandidates.subtracting(inference.found.map(\.computerId))
        }
        for (id, task) in pending where self.item != item || !candidates.contains(id) {
            task.cancel()
            pending[id] = nil
        }
        self.item = item
        guard let item else { return }
        for id in candidates where pending[id] == nil && !checked.contains(id) {
            pending[id] = Task { [weak self, client] in
                defer { if !Task.isCancelled { self?.pending[id] = nil } }
                // Only an explicit never-searched response can authorize a search.
                // Waiting, running, completed and failed (including denial) all stand.
                guard let look = try? await client.inferenceDiscovery(computer: id), !Task.isCancelled else { return }
                guard look.status == .none, look.items.isEmpty, look.team || look.personal else {
                    self?.checked.insert(id)
                    return
                }
                // Another device may have advanced while the phone's long poll waits.
                guard let current = try? await client.awaitedOnboardingStep(), current.item == item,
                      current.step == "inference", !Task.isCancelled, let self, self.item == item else { return }
                // A lost response could still have opened the desktop permission prompt.
                checked.insert(id)
                if let state = try? await client.searchInference(computer: id, automatic: true),
                   !Task.isCancelled, state.status == .done || state.status == .failed {
                    await refresh()
                }
            }
        }
    }
}
