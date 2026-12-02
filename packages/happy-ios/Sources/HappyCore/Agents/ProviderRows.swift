import Foundation
import HappyWire

/// Onboarding's AI step's rows (happy-desktop appCloudProviderConnect.ts):
/// one per provider in desktop's order, plans first, each with the ways
/// this server offers and the role allows to connect it, and how many of
/// its accounts are connected, the person's own and the team's, as the
/// server lists them. A provider with no way to connect it isn't shown.
public struct ProviderRow: Equatable, Sendable {
    public enum Provider: String, CaseIterable, Sendable {
        case chatGPT = "chatgpt", claude, xai, bedrock, custom
    }

    /// One way to connect a provider: its plan's sign-in (ChatGPT's device
    /// code), Claude's setup token, an API key (Bedrock's keys too), or a
    /// custom endpoint.
    public enum Way: String, Equatable, Sendable { case plan, token, key, endpoint }

    public var provider: Provider
    /// Connected accounts of it, the person's and the team's.
    public var accounts: Int
    /// The ways offered, plan first.
    public var ways: [Way]

    public init(provider: Provider, accounts: Int, ways: [Way]) {
        self.provider = provider
        self.accounts = accounts
        self.ways = ways
    }

    /// The credential vendors a row counts as its accounts: a plan and an
    /// API key of the same family are one row. A custom endpoint is
    /// counted from the team's own providers instead.
    public static func vendors(_ provider: Provider) -> Set<String> {
        switch provider {
        case .chatGPT: ["codex", "openai"]
        case .claude: ["claude-code", "anthropic"]
        case .xai: ["grok"]
        case .bedrock: ["bedrock"]
        case .custom: []
        }
    }

    /// The API key's vendor, as the server stores it.
    public static func keyVendor(_ provider: Provider) -> String? {
        switch provider {
        case .chatGPT: "openai"
        case .claude: "anthropic"
        case .xai: "grok"
        case .bedrock: "bedrock"
        case .custom: nil
        }
    }

    /// The ways `offer` and the role (`destinations`) leave for `provider`.
    /// Bedrock's keys and a custom endpoint are the team's alone.
    public static func ways(_ provider: Provider, offer: CloudAddOffer, destinations: [CloudProvider.Destination]) -> [Way] {
        guard !destinations.isEmpty else { return [] }
        let team = destinations.contains(.team)
        let keys = offer.apiKeys
        return switch provider {
        case .chatGPT: [offer.signIns.contains(.codex) ? .plan : nil, keys ? .key : nil].compactMap { $0 }
        case .claude: [offer.setupToken ? .token : nil, keys ? .key : nil].compactMap { $0 }
        case .xai: keys ? [.key] : []
        case .bedrock: keys && team ? [.key] : []
        case .custom: team ? [.endpoint] : []
        }
    }

    /// How many of `provider`'s accounts `listed` holds: each credential of
    /// its vendors where the server lists them, else one for a connection
    /// that serves one of its vendors. The operator's ("Happy (free)") are
    /// no one's accounts.
    public static func accounts(_ provider: Provider, in listed: [CloudProvider]) -> Int {
        let vendors = vendors(provider)
        return listed.filter { $0.source != .operator }.reduce(0) { count, connection in
            if let credentials = connection.credentials {
                return count + credentials.filter { $0.vendor.map(vendors.contains) ?? false }.count
            }
            return count + (connection.vendors.contains(where: vendors.contains) ? 1 : 0)
        }
    }

    /// The rows the step shows, in desktop's order. `custom` is how many
    /// providers the team made itself.
    public static func rows(offer: CloudAddOffer, destinations: [CloudProvider.Destination], listed: [CloudProvider], custom: Int) -> [ProviderRow] {
        Provider.allCases.compactMap { provider in
            let ways = ways(provider, offer: offer, destinations: destinations)
            guard !ways.isEmpty else { return nil }
            return ProviderRow(provider: provider, accounts: provider == .custom ? custom : accounts(provider, in: listed), ways: ways)
        }
    }
}

extension AgentClient {
    /// The team's own providers (`GET /v0/config`): those whose entry names
    /// the protocol they speak, as desktop counts them. Built-ins and the
    /// operator's carry none.
    public func customProviderIDs() async throws -> [String] {
        let config = try await decode(JSONValue.self, "GET", "/v0/config")
        guard let providers = config["providers"]?.objectValue else { return [] }
        return providers.filter { $0.value["protocol"]?.stringValue?.isEmpty == false }.map(\.key).sorted()
    }

    /// The region every team Bedrock key routes to (`PATCH /v0/config`):
    /// team configuration, not part of a key; needs `providers.manage`.
    public func setBedrockRegion(_ region: String) async throws {
        _ = try await send("PATCH", "/v0/config", json: .object(["providers": .object(["bedrock": .object(["region": .string(region)])])]))
    }
}
