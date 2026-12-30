import Foundation
import HappyWire

/// One of a Happy Cloud server's access policies (happy-cluster's
/// `/v0/policies`): what may be done to a kind of thing, and who sees it.
/// The phone shows its category and its description, and what decides as
/// the JSON it came as. The server alone understands that JSON: nothing
/// here models, evaluates or filters it, so a category, key or value newer
/// than this app shows as it is.
public struct AccessPolicy: Equatable, Sendable, Identifiable {
    /// Who made a change: a person, and the agent when one made it for them.
    public struct Author: Equatable, Sendable {
        public var userId: String?
        public var agentId: String?
        public init(userId: String? = nil, agentId: String? = nil) { self.userId = userId; self.agentId = agentId }
    }

    public var id: String
    /// What it is about, as the server names it.
    public var category: String
    public var description: String
    /// Everything that decides, as JSON text in the server's own words
    /// (`JSONText`); nil from an older server, or where the server can't
    /// read it.
    public var document: String?
    /// `allow` or `deny`, for the mark alone.
    public var mode: String?
    public var enabled: Bool
    public var updatedBy: Author?
    public var updatedAt: Double?
    /// Why the server ignores it; nil for one that decides.
    public var ignoredReason: String?

    public init(id: String, category: String, description: String, document: String? = nil, mode: String? = nil, enabled: Bool = true,
                updatedBy: Author? = nil, updatedAt: Double? = nil, ignoredReason: String? = nil) {
        self.id = id; self.category = category; self.description = description; self.document = document; self.mode = mode
        self.enabled = enabled; self.updatedBy = updatedBy; self.updatedAt = updatedAt; self.ignoredReason = ignoredReason
    }

    public var denies: Bool { mode == "deny" }

    public static func read(_ value: JSONValue, ignored: Bool = false) -> AccessPolicy? {
        guard let id = value["id"]?.stringValue, !id.isEmpty else { return nil }
        // An older server says the category only in its targets.
        let category = value["category"]?.stringValue ?? value["targets"]?["kind"]?.stringValue ?? ""
        let author = value["updatedBy"].flatMap { by -> Author? in
            let author = Author(userId: by["userId"]?.stringValue, agentId: by["agentId"]?.stringValue)
            return author == Author() ? nil : author
        }
        return AccessPolicy(
            id: id, category: category, description: value["description"]?.stringValue ?? "",
            document: value["document"]?.stringValue, mode: value["mode"]?.stringValue,
            enabled: value["enabled"]?.boolValue ?? true, updatedBy: author, updatedAt: value["updatedAt"]?.numberValue,
            ignoredReason: ignored ? value["reason"]?.stringValue ?? "" : nil
        )
    }
}

/// A category policies are filed under, in the server's words and order
/// (`GET /v0/policies/schema`).
public struct PolicyCategory: Equatable, Sendable {
    public var id: String
    public var label: String
    public init(id: String, label: String) { self.id = id; self.label = label }

    static func read(_ value: JSONValue) -> PolicyCategory? {
        guard let id = value["kind"]?.stringValue, !id.isEmpty else { return nil }
        return PolicyCategory(id: id, label: value["label"]?.stringValue.flatMap { $0.isEmpty ? nil : $0 } ?? id)
    }

    static func list(_ schema: JSONValue?) -> [PolicyCategory] { (schema?["kinds"]?.arrayValue ?? []).compactMap(read) }

    /// `id`'s label; one the server didn't name goes by its ID.
    public static func label(_ id: String, in categories: [PolicyCategory]) -> String {
        categories.first { $0.id == id }?.label ?? id
    }
}

/// A read of the policies: what the server answered, that it refused the
/// person, or that a plugin can't list its tools for the moment. Those are
/// kept like an answer, so what was read before them goes.
public enum PolicyAnswer<Value: PolicyDocumentRead>: Equatable, Sendable {
    case value(Value)
    case forbidden
    case toolsUnavailable

    public static func read(_ value: JSONValue) -> PolicyAnswer? {
        if value["forbidden"]?.boolValue == true { return .forbidden }
        if value["toolsUnavailable"]?.boolValue == true { return .toolsUnavailable }
        return Value.read(value).map(PolicyAnswer.value)
    }

    public var value: Value? { if case .value(let value) = self { value } else { nil } }
}

/// What a policies route answers, read from its JSON.
public protocol PolicyDocumentRead: Equatable, Sendable {
    static func read(_ value: JSONValue) -> Self?
}

/// Every policy of the server, as Settings › Policies lists them.
public struct PolicyList: PolicyDocumentRead {
    public var policies: [AccessPolicy]
    /// Policies the server can't read, which decide nothing.
    public var ignored: [AccessPolicy]
    public var categories: [PolicyCategory]

    public init(policies: [AccessPolicy] = [], ignored: [AccessPolicy] = [], categories: [PolicyCategory] = []) {
        self.policies = policies; self.ignored = ignored; self.categories = categories
    }

    /// The change that names no policy: a hint to read them again.
    public static let events = ["policies.changed"]

    /// What `AgentClient.accessPolicies` answers.
    public static func read(_ value: JSONValue) -> PolicyList? {
        guard let policies = value["policies"]?.arrayValue else { return nil }
        return PolicyList(policies: policies.compactMap { AccessPolicy.read($0) }, ignored: (value["ignored"]?.arrayValue ?? []).compactMap { AccessPolicy.read($0, ignored: true) },
                          categories: PolicyCategory.list(value["schema"]))
    }

    public struct Section: Equatable, Sendable, Identifiable {
        public var id: String
        /// The category's label; nil for the ignored ones, whose heading is the app's.
        public var title: String?
        public var policies: [AccessPolicy]
    }

    /// The policies by category, in the server's order, a category it
    /// didn't name after those, by its ID; the ignored ones last.
    public var sections: [Section] {
        let filed = Dictionary(grouping: policies, by: \.category)
        let named = categories.map(\.id)
        let unknown = Set(filed.keys).subtracting(named).sorted()
        var seen = Set<String>()
        var sections = (named + unknown).compactMap { id -> Section? in
            guard let policies = filed[id], seen.insert(id).inserted else { return nil }
            return Section(id: "category:\(id)", title: PolicyCategory.label(id, in: categories), policies: policies)
        }
        if !ignored.isEmpty { sections.append(Section(id: "ignored", title: nil, policies: ignored)) }
        return sections
    }
}

/// One policy as its page shows it, with the server's word for its category.
public struct PolicyPage: PolicyDocumentRead {
    public var policy: AccessPolicy
    public var categories: [PolicyCategory]
    public init(policy: AccessPolicy, categories: [PolicyCategory] = []) { self.policy = policy; self.categories = categories }

    public var category: String { PolicyCategory.label(policy.category, in: categories) }

    /// What `AgentClient.accessPolicy` answers.
    public static func read(_ value: JSONValue) -> PolicyPage? {
        guard let policy = value["policy"].flatMap({ AccessPolicy.read($0, ignored: value["ignored"]?.boolValue == true) }) else { return nil }
        return PolicyPage(policy: policy, categories: PolicyCategory.list(value["schema"]))
    }
}

/// What applies to one installation of a plugin, or to one of its tools, as
/// the server says (`GET /v0/policies/applicable`).
public struct ApplicablePolicies: PolicyDocumentRead {
    public struct Tool: Equatable, Sendable, Identifiable {
        public var name: String
        /// How much it can do, in the server's word (`read`, `destructive`).
        public var kind: String?
        public var id: String { name }
        public init(name: String, kind: String? = nil) { self.name = name; self.kind = kind }
    }

    /// `on_use`: a policy written as code decides when it is used. A word
    /// newer than this app is kept as it is.
    public enum Verdict: Equatable, Sendable {
        case allowed, denied, onUse
        case other(String)

        init(_ word: String) {
            self = switch word {
            case "allowed", "allow": .allowed
            case "denied", "deny": .denied
            case "on_use": .onUse
            default: .other(word)
            }
        }
    }

    public struct Applying: Equatable, Sendable, Identifiable {
        public var policy: AccessPolicy
        public var effect: Verdict?
        /// False where none of its rules is for the reader's agents; nil unsaid.
        public var appliesToYou: Bool?
        public var id: String { policy.id }
        public init(policy: AccessPolicy, effect: Verdict? = nil, appliesToYou: Bool? = nil) { self.policy = policy; self.effect = effect; self.appliesToYou = appliesToYou }
    }

    public struct Outcome: Equatable, Sendable, Identifiable {
        public var id: String
        public var label: String
        public var status: Verdict
        public var message: String?
        public init(id: String, label: String, status: Verdict, message: String? = nil) { self.id = id; self.label = label; self.status = status; self.message = message }
    }

    public var policies: [Applying]
    /// Empty from a server that can't check a tool.
    public var tools: [Tool]
    /// Only for a tool.
    public var outcomes: [Outcome]
    public var categories: [PolicyCategory]

    public init(policies: [Applying] = [], tools: [Tool] = [], outcomes: [Outcome] = [], categories: [PolicyCategory] = []) {
        self.policies = policies; self.tools = tools; self.outcomes = outcomes; self.categories = categories
    }

    public static func read(_ value: JSONValue) -> ApplicablePolicies? {
        guard let policies = value["policies"]?.arrayValue else { return nil }
        return ApplicablePolicies(
            policies: policies.compactMap { entry in
                // An older server lists the policies bare.
                guard let policy = AccessPolicy.read(entry["policy"] ?? entry) else { return nil }
                return Applying(policy: policy, effect: entry["effect"]?.stringValue.map(Verdict.init), appliesToYou: entry["appliesToYou"]?.boolValue)
            },
            tools: (value["tools"]?.arrayValue ?? []).compactMap { tool in
                tool["name"]?.stringValue.flatMap { $0.isEmpty ? nil : Tool(name: $0, kind: tool["class"]?.stringValue) }
            },
            outcomes: (value["outcomes"]?.arrayValue ?? []).compactMap { outcome in
                guard let id = outcome["id"]?.stringValue, let status = outcome["status"]?.stringValue else { return nil }
                return Outcome(id: id, label: outcome["label"]?.stringValue ?? id, status: Verdict(status), message: outcome["message"]?.stringValue.flatMap { $0.isEmpty ? nil : $0 })
            },
            categories: PolicyCategory.list(value["schema"])
        )
    }

    /// The tools whose name holds every word typed.
    public func tools(matching query: String) -> [Tool] {
        let words = query.split(whereSeparator: \.isWhitespace).map(String.init)
        return tools.filter { tool in words.allSatisfy { tool.name.range(of: $0, options: [.caseInsensitive, .diacriticInsensitive]) != nil } }
    }
}

extension AgentClient {
    /// What a policies route answers, each policy's `document` as its own
    /// text (`AccessPolicy.document`).
    private func policyJSON(_ path: String) async throws -> JSONValue {
        let response = try await send("GET", path)
        guard let value = try? JSONText.parse(response.body).value(keepingText: "document") else { throw AgentClientError.invalidResponse }
        return value
    }

    private func policySchema() async throws -> JSONValue { try await policyJSON("/v0/policies/schema") }

    /// `answer`'s fields with the schema beside them, as one document kept on the phone.
    private static func filed(_ answer: JSONValue, schema: JSONValue?) -> JSONValue {
        var fields = answer.objectValue ?? [:]
        fields["schema"] = schema
        return .object(fields)
    }

    /// `read`, with a refusal and a plugin that can't list its tools as
    /// answers (`PolicyAnswer`), and nil for what isn't there.
    private static func policyAnswer(_ read: () async throws -> JSONValue?) async throws -> JSONValue? {
        do {
            return try await read()
        } catch let error as AgentClientError {
            if case .status(502, "provider_unavailable", _) = error { return .object(["toolsUnavailable": .bool(true)]) }
            switch error.status {
            case 403: return .object(["forbidden": .bool(true)])
            case 404, 501: return nil
            default: throw error
            }
        }
    }

    /// Every policy with the server's categories (`PolicyList`); nil from a server without policies.
    public func accessPolicies() async throws -> JSONValue? {
        async let schema = try? policySchema()
        let answer = try await Self.policyAnswer { try await self.policyJSON("/v0/policies") }
        guard let answer, answer["forbidden"] == nil else { return answer }
        return Self.filed(answer, schema: await schema)
    }

    /// One policy (`PolicyPage`); nil once it is gone. One the server
    /// ignores is only in the list.
    public func accessPolicy(_ id: String, ignored: Bool = false) async throws -> JSONValue? {
        async let schema = try? policySchema()
        let answer = try await Self.policyAnswer {
            guard ignored else { return try await self.policyJSON("/v0/policies/\(Self.escape(id))") }
            let list = try await self.policyJSON("/v0/policies")
            func find(_ key: String) -> JSONValue? { list[key]?.arrayValue?.first { $0["id"]?.stringValue == id } }
            // Fixed since, it decides again.
            if let policy = find("policies") { return .object(["policy": policy]) }
            return find("ignored").map { .object(["policy": $0, "ignored": .bool(true)]) }
        }
        guard let answer, answer["forbidden"] == nil else { return answer }
        return Self.filed(answer, schema: await schema)
    }

    /// What applies to installation `id` of a plugin, or to its `tool`
    /// (`ApplicablePolicies`); nil where it is hidden from the person. A
    /// server from before the route answers 404 too, as for a policy whose
    /// ID is "applicable". It is told by its schema, whose kinds have no
    /// `example`, and its own list of the installation's policies stands in,
    /// as it does where the plugin can't list its tools for now.
    public func applicablePolicies(installation id: String, tool: String? = nil) async throws -> JSONValue? {
        let query = "?kind=plugin&id=\(Self.escape(id))"
        async let schema = Self.policyAnswer { try await self.policySchema() }
        let path = "/v0/policies/applicable" + query + (tool.map { "&tool=\(Self.escape($0))" } ?? "")
        let answer = try await Self.policyAnswer { try await self.policyJSON(path) }
        let busy = tool == nil && answer?["toolsUnavailable"] != nil
        if let answer, !busy {
            guard answer["policies"] != nil else { return answer }
            return Self.filed(answer, schema: try? await schema)
        }
        let kinds = try await schema
        guard tool == nil, busy || kinds?["kinds"]?.arrayValue?.contains(where: { $0["example"] != nil }) != true else { return nil }
        let list = try await Self.policyAnswer { try await self.policyJSON("/v0/policies" + query) }
        guard let list, list["forbidden"] == nil else { return list }
        return Self.filed(.object(["policies": list["policies"] ?? .array([])]), schema: kinds)
    }
}
