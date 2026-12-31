import Foundation
import HappyWire

/// A Happy Cloud server's inference connections (`GET /v0/cloud/providers`):
/// the operator's ("Happy (free)", `operator:<vendor>`), the team's (one per
/// vendor, its ID the vendor's, or named), and the person's own
/// (`private`, or named). A chat sends the connection's exact ID as
/// `Mode.providerId`. Secrets go in once and never come back: the phone
/// never holds a token a sign-in made.
public struct CloudProvider: Decodable, Equatable, Sendable {
    public enum Scope: String, Decodable, Sendable { case team, `private` }
    public enum Source: String, Decodable, Sendable { case `operator`, tenant }

    public struct Credential: Decodable, Equatable, Sendable {
        public var id: String
        public var vendor: String?
        public var kind: String?
        public var label: String?
        public var enabled: Bool
        public var state: String?
        public enum ErrorKind: String, Decodable, Sendable {
            case network, transient, invalidResponse = "invalid_response"
        }

        public var reason: String?
        public var lastErrorAt: Date?
        public var lastErrorKind: ErrorKind?
        /// Until when a `cooling` one is set aside, where the server says.
        public var coolingUntil: Date?
        /// A sign-in copied from one of the person's computers (`type: imported_oauth`).
        public var imported: Bool

        enum CodingKeys: String, CodingKey { case id, credentialId, vendor, kind, label, enabled, state, coolingUntil, type, reason, lastErrorAt, lastErrorKind }

        public init(id: String, vendor: String? = nil, kind: String? = nil, label: String? = nil, enabled: Bool = true, state: String? = nil,
                    coolingUntil: Date? = nil, imported: Bool = false) {
            self.id = id; self.vendor = vendor; self.kind = kind; self.label = label; self.enabled = enabled; self.state = state
            self.coolingUntil = coolingUntil; self.imported = imported
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decodeIfPresent(String.self, forKey: .credentialId) ?? c.decode(String.self, forKey: .id)
            vendor = try? c.decodeIfPresent(String.self, forKey: .vendor)
            kind = try? c.decodeIfPresent(String.self, forKey: .kind)
            label = try? c.decodeIfPresent(String.self, forKey: .label)
            enabled = (try? c.decodeIfPresent(Bool.self, forKey: .enabled)) ?? true
            state = try? c.decodeIfPresent(String.self, forKey: .state)
            func date(_ key: CodingKeys) -> Date? {
                guard let ms = try? c.decode(Double.self, forKey: key), ms > 0 else { return nil }
                return CloudAccountUsage.date(ms)
            }
            coolingUntil = date(.coolingUntil)
            reason = try? c.decode(String.self, forKey: .reason)
            lastErrorAt = date(.lastErrorAt)
            lastErrorKind = try? c.decode(ErrorKind.self, forKey: .lastErrorKind)
            imported = ((try? c.decodeIfPresent(String.self, forKey: .type)) ?? nil) == "imported_oauth"
        }

        /// Refused by its vendor, or turned off: it serves nothing.
        public var needsAttention: Bool { state == "invalid" }

        /// The words a row shows for it.
        public var title: String {
            if let label, !label.isEmpty { return label }
            switch (vendor, kind) {
            case ("codex", _): return "ChatGPT"
            case ("claude-code", "oauth_token"): return "Claude (setup token)"
            case ("claude-code", _): return "Claude"
            case ("openai", _): return L.native_cloudProviders_openaiApiKey
            case ("anthropic", _): return L.native_cloudProviders_anthropicApiKey
            case ("grok", _): return "Grok API key"
            case ("gemini", _): return L.native_providers_method_gemini
            default: return vendor ?? L.native_cloudProviders_credential
            }
        }
    }

    public var id: String
    public var name: String
    public var scope: Scope
    public var source: Source
    public var vendors: [String]
    public var models: [String]
    public var credentialCount: Int
    /// Serves at least one model for this person now (absent before the
    /// server says: then whether it has a vendor that serves).
    public var enabled: Bool
    /// Listed only for the person's own and, with `providers.manage`, the team's.
    public var credentials: [Credential]?
    /// The tiers beyond Regular each model runs at here for the person now
    /// (`serviceTiers`, API.md "Speed: Fast and Ultrafast"): a model left
    /// out runs at Regular only. Nil from a server that predates it, whose
    /// models keep their own speed menus.
    public var serviceTiers: [String: [String]]?
    /// The pickers' section it is in (`group`); nil from an older server.
    public var group: ModelCatalog.Group?

    enum CodingKeys: String, CodingKey { case id, name, scope, source, vendors, models, credentialCount, enabled, credentials, serviceTiers, group }

    public init(id: String, name: String, scope: Scope, source: Source, vendors: [String] = [], models: [String] = [], credentialCount: Int = 0, enabled: Bool? = nil, credentials: [Credential]? = nil,
                serviceTiers: [String: [String]]? = nil, group: ModelCatalog.Group? = nil) {
        self.id = id; self.name = name; self.scope = scope; self.source = source
        self.vendors = vendors; self.models = models; self.credentialCount = credentialCount; self.credentials = credentials
        self.enabled = enabled ?? !vendors.isEmpty
        self.serviceTiers = serviceTiers
        self.group = group
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = (try? c.decodeIfPresent(String.self, forKey: .name)) ?? id
        scope = (try? c.decodeIfPresent(Scope.self, forKey: .scope)) ?? .team
        source = (try? c.decodeIfPresent(Source.self, forKey: .source)) ?? .tenant
        vendors = (try? c.decodeIfPresent([String].self, forKey: .vendors)) ?? []
        models = (try? c.decodeIfPresent([String].self, forKey: .models)) ?? []
        credentialCount = (try? c.decodeIfPresent(Int.self, forKey: .credentialCount)) ?? 0
        credentials = try? c.decodeIfPresent([Credential].self, forKey: .credentials)
        enabled = (try? c.decodeIfPresent(Bool.self, forKey: .enabled)) ?? !vendors.isEmpty
        serviceTiers = (try? c.decodeIfPresent([String: JSONValue].self, forKey: .serviceTiers))?.flatMap { tiers in
            tiers.mapValues { $0.arrayValue?.compactMap(\.stringValue) ?? [] }
        }
        group = ModelCatalog.Group(try? c.decodeIfPresent(JSONValue.self, forKey: .group))
    }

    /// The person's own default connection.
    public static let personal = "private"

    /// The connections in a `GET /v0/cloud/providers` answer; nil when it isn't one.
    public static func listed(_ data: Data) -> [CloudProvider]? {
        struct Response: Decodable { let providers: [CloudProvider] }
        return (try? JSONDecoder().decode(Response.self, from: data))?.providers
    }

    /// Which of the list's sections it is in.
    public enum Section: Int, CaseIterable, Sendable { case included, team, mine }
    public var section: Section {
        if source == .operator { return .included }
        return scope == .private ? .mine : .team
    }

    /// Where a credential or sign-in goes: the person's own, or the team's
    /// container for `vendor`.
    public enum Destination: String, CaseIterable, Sendable {
        case mine = "private", team
        /// The container for it: the person's own, or the team's default for `vendor`.
        public func container(vendor: String) -> String { self == .mine ? CloudProvider.personal : vendor }
    }

    /// The destinations `gate` lets the person add to: their own with
    /// `providers.own`, the team's with `providers.manage`.
    public static func destinations(_ gate: RoleGate) -> [Destination] {
        Destination.allCases.filter { gate.allows($0 == .mine ? .providersOwn : .providersManage) }
    }

    /// A list in the screen's order: Included, Team, My account; by name inside.
    public static func sorted(_ providers: [CloudProvider]) -> [CloudProvider] {
        providers.sorted { ($0.section.rawValue, $0.name.lowercased()) < ($1.section.rawValue, $1.name.lowercased()) }
    }
}

/// A provider an installed plugin offers (`pluginProviders[]`), such as
/// Happy Inference: someone who manages the team's providers picks which of
/// its models everyone may use (`PUT /v0/cloud/providers/plugins/{id}`).
/// Once some are picked, `/v0/config` lists it as a provider, in its group.
public struct PluginProvider: Decodable, Equatable, Sendable {
    public struct Model: Decodable, Equatable, Sendable {
        public var id: String
        public var name: String
        public var contextWindow: Int?

        public init(id: String, name: String, contextWindow: Int? = nil) { self.id = id; self.name = name; self.contextWindow = contextWindow }

        enum CodingKeys: String, CodingKey { case id, name, contextWindow }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            name = (try? c.decodeIfPresent(String.self, forKey: .name)).flatMap { $0.isEmpty ? nil : $0 } ?? id
            contextWindow = try? c.decodeIfPresent(Int.self, forKey: .contextWindow)
        }
    }

    public var id: String
    public var name: String
    public var pluginId: String
    public var pluginName: String
    public var models: [Model]
    /// The models picked for everyone; none: it is not in the pickers.
    public var modelIds: [String]
    public var canManage: Bool
    public var image: PluginImage?

    public init(id: String, name: String, pluginId: String = "", pluginName: String = "", models: [Model] = [], modelIds: [String] = [], canManage: Bool = false, image: PluginImage? = nil) {
        self.id = id; self.name = name; self.pluginId = pluginId; self.pluginName = pluginName
        self.models = models; self.modelIds = modelIds; self.canManage = canManage; self.image = image
    }

    enum CodingKeys: String, CodingKey { case id, name, pluginId, pluginName, models, modelIds, canManage, image }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = (try? c.decodeIfPresent(String.self, forKey: .name)).flatMap { $0.isEmpty ? nil : $0 } ?? id
        pluginId = (try? c.decodeIfPresent(String.self, forKey: .pluginId)) ?? ""
        pluginName = (try? c.decodeIfPresent(String.self, forKey: .pluginName)).flatMap { $0.isEmpty ? nil : $0 } ?? name
        models = (try? c.decodeIfPresent([Model].self, forKey: .models)) ?? []
        modelIds = (try? c.decodeIfPresent([String].self, forKey: .modelIds)) ?? []
        canManage = (try? c.decodeIfPresent(Bool.self, forKey: .canManage)) ?? false
        image = try? c.decodeIfPresent(PluginImage.self, forKey: .image)
    }

    /// Some of its models are picked: it is in the pickers.
    public var added: Bool { !modelIds.isEmpty }
}

extension ModelCatalog {
    /// On Happy Cloud a chat runs on a named connection (ONBOARDING-API §1):
    /// the pickers offer the connections, each under the name the server
    /// gives it with the models it serves, and send its exact ID as
    /// `Mode.providerId`. A model the
    /// configuration doesn't define is left out. Each model's speeds are
    /// the connection's own (`serviceTiers`), as eligibility is per account;
    /// a server that doesn't send them leaves the model's own menu. A list
    /// with no connection keeps the configuration's own accounts. The
    /// team's own endpoints are not connections: the configuration's entries
    /// for them follow, under their own IDs.
    public func connections(_ listed: [CloudProvider]) -> ModelCatalog {
        guard !listed.isEmpty else { return self }
        var catalog = self
        // The words the configuration gives each tier, wherever it names one.
        var labels: [String: String] = [:]
        for speed in (models + providers.flatMap(\.models)).flatMap(\.speeds) {
            if let id = speed.id { labels[id] = speed.label }
        }
        // In the server's order: the pickers keep it within each kind of group.
        catalog.providers = listed.map { connection in
            let offered = connection.models.compactMap { id in
                models.first { $0.id == id }.map { model in
                    connection.serviceTiers.map { model.served(at: $0[id] ?? [], labels: labels) } ?? model
                }
            }
            let vendor = connection.vendors.first ?? connection.id.replacingOccurrences(of: "operator:", with: "")
            return Provider(id: connection.id, name: connection.name, type: vendor, enabled: connection.enabled, hidden: false, models: offered, group: connection.group)
        }
        let ids = Set(catalog.providers.map(\.id))
        // A plugin's provider is the server's too, not a connection.
        catalog.providers += providers.filter {
            (Self.endpointTypes.contains($0.type) || $0.group?.kind == .plugin) && !ids.contains($0.id) && !$0.id.hasPrefix("operator:")
        }
        return catalog
    }

    /// The provider types of an endpoint a team defined itself, which is not a connection.
    private static let endpointTypes: Set<String> = ["openai_compatible", "anthropic_compatible"]
}

/// A sign-in the server runs for a subscription (`/v0/provider-clis`,
/// ONBOARDING-API §4–5): ChatGPT's browser sign-in that comes back to the
/// phone's loopback listener, or its device code (`codex`); or Claude's
/// page whose code is pasted back (`claude`). The server keeps every token;
/// the phone shows the code and the page, and polls until it ends.
public struct CloudSignIn: Equatable, Sendable {
    public enum CLI: String, Sendable {
        case codex, claude
        var method: String { self == .codex ? "device" : "browser" }
    }
    public enum Status: String, Sendable { case running, waiting, succeeded, failed, cancelled }

    public var cli: CLI
    public var id: String
    public var status: Status
    /// `device` or `browser`, once the server gave its page.
    public var method: String?
    public var url: URL?
    public var userCode: String?
    public var acceptsCode: Bool
    public var expiresAt: Date?
    public var errorCode: String?
    public var errorMessage: String?
    public var providerId: String?

    public init(cli: CLI, id: String, status: Status, method: String? = nil, url: URL? = nil, userCode: String? = nil, acceptsCode: Bool = false, expiresAt: Date? = nil,
                errorCode: String? = nil, errorMessage: String? = nil, providerId: String? = nil) {
        self.cli = cli; self.id = id; self.status = status; self.method = method; self.url = url; self.userCode = userCode; self.acceptsCode = acceptsCode
        self.expiresAt = expiresAt; self.errorCode = errorCode; self.errorMessage = errorMessage; self.providerId = providerId
    }

    /// The `providerCli` object's sign-in operation; nil when there is none.
    public init?(cli: CLI, _ object: JSONValue?) {
        let operation = object?["operation"]
        guard let id = operation?["id"]?.stringValue, operation?["kind"]?.stringValue.map({ $0 == "sign_in" }) ?? true else { return nil }
        let authorization = operation?["authorization"]
        let error = operation?["error"]
        self.init(
            cli: cli, id: id,
            // A status this build doesn't know yet is still going.
            status: operation?["status"]?.stringValue.flatMap(Status.init(rawValue:)) ?? .running,
            method: authorization?["method"]?.stringValue,
            url: authorization?["url"]?.stringValue.flatMap(Self.web),
            userCode: authorization?["userCode"]?.stringValue,
            acceptsCode: authorization?["acceptsCode"]?.boolValue ?? false,
            expiresAt: authorization?["expiresAt"]?.numberValue.map { Date(timeIntervalSince1970: $0 / 1000) },
            errorCode: error?["code"]?.stringValue ?? error?.stringValue,
            errorMessage: error?["message"]?.stringValue ?? operation?["message"]?.stringValue,
            providerId: operation?["target"]?["providerId"]?.stringValue
        )
    }

    /// Only an https page opens: a server can't send the phone elsewhere.
    static func web(_ text: String) -> URL? {
        guard let url = URL(string: text), url.scheme?.lowercased() == "https", url.host?.isEmpty == false else { return nil }
        return url
    }

    public var ended: Bool { status == .succeeded || status == .failed || status == .cancelled }

    /// The words for a failed sign-in: the server's, or ONBOARDING-API's
    /// for its code (an unknown one reads as `sign_in_failed`).
    public var failureText: String {
        if let errorMessage, !errorMessage.isEmpty { return errorMessage }
        let vendor = cli == .codex ? "ChatGPT" : "Claude"
        switch errorCode {
        case "expired": return L.native_cloudProviders_theSignInCode
        case "denied": return L.native_cloudProviders_theSignInWas
        case "not_authorized": return L.native_cloudProviders_youNoLongerHave
        case "interrupted": return L.native_cloudProviders_theServerRestartedDuring
        case "unavailable": return L.native_cloudProviders_unreachable(vendor: vendor)
        default: return L.native_cloudProviders_refused(vendor: vendor)
        }
    }
}

/// What a server lets people add (`GET /v0/cloud/providers`'
/// `capabilities`, ONBOARDING-API §2): each way shows only when on. A
/// server that doesn't say offers API keys, the sign-ins its
/// `/v0/provider-clis` lists, no setup token, and no Gemini key.
public struct CloudAddOffer: Equatable, Sendable {
    public var apiKeys: Bool
    public var setupToken: Bool
    public var signIns: Set<CloudSignIn.CLI>
    /// Google Gemini's API key (`geminiApiKey`), which the server's operator
    /// switches: on only where the server says so.
    public var gemini: Bool

    public init(apiKeys: Bool = true, setupToken: Bool = false, signIns: Set<CloudSignIn.CLI> = [], gemini: Bool = false) {
        self.apiKeys = apiKeys
        self.setupToken = setupToken
        self.signIns = signIns
        self.gemini = gemini
    }

    /// Every way the app knows: onboarding's AI step until the server's
    /// `capabilities` are read, or where they can't be. The server refuses
    /// what it doesn't run, in its own words. Not Gemini's key, which is
    /// offered nowhere before the server says it is on.
    public static let everything = CloudAddOffer(apiKeys: true, setupToken: true, signIns: [.codex])

    /// From the server's `capabilities`; nil when it sent none.
    public init?(capabilities: JSONValue?) {
        guard let capabilities, capabilities.objectValue != nil else { return nil }
        func on(_ key: String) -> Bool { capabilities[key]?.boolValue == true }
        self.init(apiKeys: on("apiKeys"), setupToken: on("claudeSetupToken"),
                  signIns: Set([on("codexSignIn") ? .codex : nil, on("claudeSignIn") ? .claude : nil].compactMap { $0 }), gemini: on("geminiApiKey"))
    }

    /// Whether it takes an API key of `vendor`.
    public func takesKey(vendor: String) -> Bool { apiKeys && (vendor != "gemini" || gemini) }
}

/// The chooser's rows: one per vendor family, in this order, each with
/// the ways this server offers to add it. A family it offers no way for
/// isn't shown; Custom only where the role may add for the team.
public struct ProviderFamily: Equatable, Sendable {
    public enum Kind: String, Sendable { case chatGPT = "chatgpt", claude, grok, gemini, custom }
    public enum Method: Equatable, Sendable { case signIn, setupToken, apiKey(vendor: String), custom }
    public var kind: Kind
    public var methods: [Method]

    public static func offered(_ offer: CloudAddOffer, custom: Bool) -> [ProviderFamily] {
        let keys = offer.apiKeys
        let all = [
            ProviderFamily(kind: .chatGPT, methods: [offer.signIns.contains(.codex) ? .signIn : nil, keys ? .apiKey(vendor: "openai") : nil].compactMap { $0 }),
            ProviderFamily(kind: .claude, methods: [offer.setupToken ? .setupToken : nil, keys ? .apiKey(vendor: "anthropic") : nil].compactMap { $0 }),
            ProviderFamily(kind: .grok, methods: keys ? [.apiKey(vendor: "grok")] : []),
            ProviderFamily(kind: .gemini, methods: offer.takesKey(vendor: "gemini") ? [.apiKey(vendor: "gemini")] : []),
            ProviderFamily(kind: .custom, methods: custom ? [.custom] : []),
        ]
        return all.filter { !$0.methods.isEmpty }
    }
}

/// A credential the server refused to store, with its words for why.
public struct CloudCredentialRefusal: Error, Equatable, Sendable {
    public var kind: String
    public var message: String
}

public struct CloudSignInDestinationConflict: LocalizedError, Equatable, Sendable {
    public var errorDescription: String? {
        L.native_cloudProviders_theSignInIs
    }
}

extension AgentClient {
    public func cloudProviders() async throws -> [CloudProvider] {
        try await cloudProviderListing().providers
    }

    /// The connections with the response they were read from, to keep offline.
    public func cloudProvidersResponse() async throws -> (providers: [CloudProvider], text: String) {
        let body = try await send("GET", "/v0/cloud/providers").body
        guard let providers = CloudProvider.listed(body) else { throw AgentClientError.invalidResponse }
        return (providers, String(decoding: body, as: UTF8.self))
    }

    /// The connections, and what the server lets people add when it says.
    public func cloudProviderListing() async throws -> (providers: [CloudProvider], offer: CloudAddOffer?, plugins: [PluginProvider]) {
        struct Response: Decodable {
            let providers: [CloudProvider]
            let capabilities: JSONValue?
            let pluginProviders: [Lossy<PluginProvider>]?
        }
        let response = try await decode(Response.self, "GET", "/v0/cloud/providers")
        return (response.providers, CloudAddOffer(capabilities: response.capabilities), (response.pluginProviders ?? []).compactMap(\.value))
    }

    /// Picks the models of a plugin's provider everyone may use; none takes
    /// it out of the pickers, the plugin staying installed.
    public func setPluginProviderModels(_ id: String, modelIds: [String]) async throws -> PluginProvider {
        struct Response: Decodable { let provider: PluginProvider }
        let body: JSONValue = .object(["modelIds": .array(modelIds.map(JSONValue.string))])
        return try await decode(Response.self, "PUT", "/v0/cloud/providers/plugins/\(Self.escape(id))", json: body).provider
    }

    /// Checks and stores a secret the person typed (an API key, Claude's
    /// setup token) in `container`. It is sent once and kept nowhere here.
    public func addCloudCredential(container: String, vendor: String, kind: String, secret: String) async throws {
        let body: JSONValue = .object(["vendor": .string(vendor), "kind": .string(kind), "secret": .string(secret)])
        do {
            _ = try await send("POST", "/v0/cloud/providers/\(Self.escape(container))/credentials", json: body)
        } catch AgentClientError.status(let status, let code, let message) where (400..<500).contains(status) && status != 403 {
            throw CloudCredentialRefusal(kind: code ?? "invalid", message: message ?? "The credential could not be added.")
        }
    }

    /// Removes one credential from the connection that holds it, by their two
    /// IDs and nothing else: no other key can go with it.
    public func removeCloudCredential(connection: String, credential: String) async throws {
        _ = try await send("DELETE", "/v0/cloud/providers/\(Self.escape(connection))/credentials/\(Self.escape(credential))")
    }

    /// Where a sign-in or import stores its result.
    static func target(_ container: String) -> JSONValue {
        container == CloudProvider.personal ? .object(["scope": .string("private")]) : .object(["providerId": .string(container)])
    }

    private static func mutation() -> JSONValue { .string(mutationId()) }

    private func signIn(_ cli: CloudSignIn.CLI, _ method: String, _ path: String, json: JSONValue? = nil) async throws -> CloudSignIn {
        let value = try await decode(JSONValue.self, method, path, json: json)
        guard let signIn = CloudSignIn(cli: cli, value["providerCli"]) else { throw AgentClientError.invalidResponse }
        return signIn
    }

    /// Starts (or joins the person's running) sign-in for `cli` into
    /// `container`: in the browser when `loopbackPort` is the port the
    /// phone's listener bound, else the CLI's own way. A server without it
    /// answers 404 or 501.
    public func startCloudSignIn(_ cli: CloudSignIn.CLI, container: String, loopbackPort: Int? = nil) async throws -> CloudSignIn {
        var body: [String: JSONValue] = ["method": .string(cli.method), "target": Self.target(container), "mutationId": Self.mutation()]
        if let loopbackPort {
            body["method"] = .string("browser")
            body["loopbackPort"] = .number(Double(loopbackPort))
        }
        let started = try await signIn(cli, "POST", "/v0/provider-clis/\(cli.rawValue)/sign-in", json: .object(body))
        guard started.providerId == container else { throw CloudSignInDestinationConflict() }
        return started
    }

    public func cloudSignIn(_ cli: CloudSignIn.CLI) async throws -> CloudSignIn {
        try await signIn(cli, "GET", "/v0/provider-clis/\(cli.rawValue)")
    }

    /// Claude's code, pasted back from its page.
    public func finishCloudSignIn(_ cli: CloudSignIn.CLI, code: String) async throws -> CloudSignIn {
        try await signIn(cli, "POST", "/v0/provider-clis/\(cli.rawValue)/sign-in/code", json: .object(["code": .string(code), "mutationId": Self.mutation()]))
    }

    public func cancelCloudSignIn(_ cli: CloudSignIn.CLI) async {
        _ = try? await send("POST", "/v0/provider-clis/\(cli.rawValue)/cancel", json: .object(["mutationId": Self.mutation()]))
    }

    /// Polls the sign-in every 3 seconds until it ends, `tick` hearing each
    /// reading. A reading that fails on the network is tried again.
    public func waitForCloudSignIn(_ start: CloudSignIn, every interval: Double = 3, sleep: @Sendable (Double) async throws -> Void = { try await Task.sleep(for: .seconds($0)) },
                                   tick: @Sendable (CloudSignIn) -> Void = { _ in }) async throws -> CloudSignIn {
        var current = start
        while !current.ended {
            try await sleep(interval)
            try Task.checkCancellation()
            do {
                let next = try await cloudSignIn(current.cli)
                // Another flow replaced this one: it ended for us.
                current = next.id == current.id ? next : CloudSignIn(cli: current.cli, id: current.id, status: .cancelled)
            }
            catch let error as AgentClientError { throw error }
            catch { continue }
            tick(current)
        }
        return current
    }

    /// The provider CLIs a server lists (`GET /v0/provider-clis`): which
    /// sign-ins it runs.
    public func providerCLIs() async throws -> [String] {
        let value = try await decode(JSONValue.self, "GET", "/v0/provider-clis")
        let list = value["providerClis"]?.arrayValue ?? value.arrayValue ?? []
        return list.compactMap { $0["id"]?.stringValue }
    }

    /// Whether `error` says the server has no such sign-in yet: hide it.
    public static func unavailable(_ error: any Error) -> Bool {
        guard case AgentClientError.status(let status, let code, _) = error else { return false }
        return status == 404 || status == 501 || code == "machine_local" || code == "unsupported"
    }
}
