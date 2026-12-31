import Foundation
import HappyWire

/// A team's own inference provider on Happy Cloud (`PUT /v0/providers/:id`,
/// owners with `providers.manage`): an endpoint speaking OpenAI's Responses
/// API, the one protocol Happy Cloud serves today, with its models and the
/// team's key. Each model's name is sent to the endpoint exactly as it is
/// here: the provider's ID only names it in Happy. The key is sent once with
/// it and never comes back. Desktop's HappyAgentCustomProviderDialog edits
/// the rest (other protocols, the prompt cache key).
public struct CustomProvider: Equatable, Sendable {
    public var name: String
    public var baseUrl: String
    /// The names the endpoint knows its models by, as typed or picked from
    /// its list, each with its window when the list said.
    public var models: [EndpointModel]
    public var apiKey: String

    public init(name: String, baseUrl: String, models: [EndpointModel], apiKey: String) {
        self.name = name; self.baseUrl = baseUrl; self.models = models; self.apiKey = apiKey
    }

    /// One model, typed.
    public init(name: String, baseUrl: String, model: String, apiKey: String) {
        self.init(name: name, baseUrl: baseUrl, models: [EndpointModel(id: model)], apiKey: apiKey)
    }

    /// The IDs the server keeps for its own providers and their types: a
    /// team's never takes one.
    static let reserved: Set<String> = ["openai", "anthropic", "grok", "bedrock", "codex", "claude-code", "openai-compatible", "private", "team"]

    /// Its ID, made from its name as desktop does: lowercase, runs of
    /// anything else as one `-`, 2 to 32 long, starting with a letter, never
    /// a built-in one's.
    public var id: String {
        var slug = ""
        for scalar in name.lowercased().unicodeScalars {
            if ("a"..."z").contains(scalar) || ("0"..."9").contains(scalar) { slug.unicodeScalars.append(scalar) }
            else if !slug.isEmpty, !slug.hasSuffix("-") { slug.append("-") }
        }
        while let first = slug.unicodeScalars.first, !("a"..."z").contains(first) { slug.removeFirst() }
        slug = String(slug.prefix(32))
        while slug.hasSuffix("-") { slug.removeLast() }
        if slug.count < 2 { slug = "custom" + (slug.isEmpty ? "" : "-" + slug) }
        if Self.reserved.contains(slug) { slug = String((slug + "-custom").prefix(32)) }
        return slug
    }

    /// An https address, which is all the model list needs.
    public static func isAddress(_ baseUrl: String) -> Bool {
        guard let url = URL(string: baseUrl.trimmingCharacters(in: .whitespaces)), url.scheme?.lowercased() == "https", url.host?.isEmpty == false else { return false }
        return true
    }

    /// The models to send: trimmed, the empty and repeated ones left out.
    var sentModels: [EndpointModel] {
        var seen = Set<String>()
        return models.compactMap { model in
            let id = model.id.trimmingCharacters(in: .whitespaces)
            guard !id.isEmpty, seen.insert(id).inserted else { return nil }
            return EndpointModel(id: id, contextWindow: model.contextWindow)
        }
    }

    /// Every part filled in, the address an https URL, at least one model.
    public var isComplete: Bool {
        Self.isAddress(baseUrl) && !sentModels.isEmpty && [name, apiKey].allSatisfy { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
    }

    var body: JSONValue {
        .object([
            "name": .string(name.trimmingCharacters(in: .whitespaces)),
            "baseUrl": .string(baseUrl.trimmingCharacters(in: .whitespaces)),
            "protocol": .string("openai_responses"),
            "models": .array(sentModels.map { model in
                var entry: [String: JSONValue] = ["id": .string(model.id), "name": .string(model.id), "inputTypes": .array([.string("text")])]
                if let window = model.contextWindow { entry["contextWindow"] = .number(Double(window)) }
                return .object(entry)
            }),
            "apiKey": .string(apiKey.trimmingCharacters(in: .whitespaces)),
        ])
    }
}

/// A model an endpoint serves, by the exact name it is sent as.
public struct EndpointModel: Equatable, Sendable {
    public var id: String
    /// Its window in tokens, when the endpoint says.
    public var contextWindow: Int?

    public init(id: String, contextWindow: Int? = nil) {
        self.id = id
        self.contextWindow = contextWindow
    }
}

/// The team already has a provider under the ID this one's name makes,
/// which two different names can share ("River AI", "river-ai").
public struct CustomProviderNameTaken: Error, Equatable, Sendable {
    public init() {}
}

/// What an endpoint's model list said (`POST /v0/providers/models`): its
/// models, sorted, or why it couldn't be read, in the server's words.
public enum EndpointModelList: Equatable, Sendable {
    case models([EndpointModel])
    /// `kind` is `unauthorized`, `not_found`, `unreachable` or `invalid`;
    /// `message` is a sentence to show as it is.
    case refused(kind: String, message: String)
}

extension AgentClient {
    /// Adds the team's own provider and its key. PUT replaces, so an ID
    /// already taken is refused here first (`CustomProviderNameTaken`)
    /// rather than overwritten; a check that fails sends nothing.
    public func addCustomProvider(_ provider: CustomProvider) async throws {
        let path = "/v0/providers/\(Self.escape(provider.id))"
        let taken: Bool
        do {
            _ = try await send("GET", path)
            taken = true
        } catch AgentClientError.status(404, _, _) {
            taken = false
        }
        if taken { throw CustomProviderNameTaken() }
        _ = try await send("PUT", path, json: provider.body)
    }

    /// The models an endpoint serves, read by the server: an unsaved form's
    /// address and key, or a saved provider's (`providerId`), where a typed
    /// address or key stands in for its own. The key is sent only for this.
    public func endpointModels(baseUrl: String?, apiKey: String?, providerId: String? = nil) async throws -> EndpointModelList {
        var body: [String: JSONValue] = [:]
        if let providerId { body["providerId"] = .string(providerId) }
        if let baseUrl = baseUrl?.trimmingCharacters(in: .whitespaces), !baseUrl.isEmpty { body["baseUrl"] = .string(baseUrl) }
        if let apiKey = apiKey?.trimmingCharacters(in: .whitespaces), !apiKey.isEmpty { body["apiKey"] = .string(apiKey) }
        let value = try await decode(JSONValue.self, "POST", "/v0/providers/models", json: .object(body))
        return try Self.endpointModelList(value)
    }

    static func endpointModelList(_ value: JSONValue) throws -> EndpointModelList {
        if value["ok"]?.boolValue == true {
            return .models((value["models"]?.arrayValue ?? []).compactMap { model in
                guard let id = model["id"]?.stringValue, !id.isEmpty else { return nil }
                return EndpointModel(id: id, contextWindow: model["contextWindow"]?.numberValue.map { Int($0) })
            })
        }
        guard let error = value["error"], let message = error["message"]?.stringValue else { throw AgentClientError.invalidResponse }
        return .refused(kind: error["kind"]?.stringValue ?? "invalid", message: message)
    }
}
