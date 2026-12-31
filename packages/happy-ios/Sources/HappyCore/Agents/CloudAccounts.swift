import Foundation
import HappyWire

/// One connection's accounts as the vendors last reported them
/// (`GET /v0/account-usage/{connectionId}`): each credential's quota
/// windows, and the pool of the active, metered ones. `private` is the
/// person's own; a team connection needs `providers.manage`.
public struct CloudAccountUsage: Equatable, Sendable {
    /// A quota window a subscription reports. Desktop's
    /// `HappyAgentCloudWindowId`; a kind this build doesn't know is left out.
    public enum WindowID: String, CaseIterable, Sendable {
        case fiveHour, weekly, monthly, fableWeekly

        /// The order a table shows them in: every vendor's week and
        /// session first, then the windows only some keep.
        public static let columns: [WindowID] = [.weekly, .fiveHour, .fableWeekly, .monthly]
    }

    public struct Window: Equatable, Sendable {
        public var id: WindowID
        /// Share used, 0–100.
        public var utilization: Double
        /// When it starts over; nil once that passed and before the next reading.
        public var resetsAt: Date?

        public init(id: WindowID, utilization: Double, resetsAt: Date? = nil) {
            self.id = id
            self.utilization = utilization
            self.resetsAt = resetsAt
        }

        /// What is left, 0–100, as a whole share.
        public var left: Int { Int(min(100, max(0, 100 - utilization)).rounded()) }
    }

    public struct Account: Equatable, Sendable {
        /// The credential's ID, as `/v0/cloud/providers` lists it.
        public var id: String
        /// The vendor's plan ("pro", "max"), when it reported one.
        public var plan: String?
        /// False while paused or signed out: not counted in the pool.
        public var active: Bool
        /// Short to long, in the server's order.
        public var windows: [Window]
        public var sampledAt: Date?

        public init(id: String, plan: String? = nil, active: Bool = true, windows: [Window] = [], sampledAt: Date? = nil) {
            self.id = id
            self.plan = plan
            self.active = active
            self.windows = windows
            self.sampledAt = sampledAt
        }

        public func window(_ id: WindowID) -> Window? { windows.first { $0.id == id } }
    }

    /// The mean of the active, metered accounts, each counted the same.
    public struct Pool: Equatable, Sendable {
        public var accounts: Int
        public var windows: [Window]

        public init(accounts: Int, windows: [Window]) {
            self.accounts = accounts
            self.windows = windows
        }

        /// What its tightest window has left, as desktop's dial reads it.
        public var left: Int? { windows.map(\.left).min() }
    }

    public var providerId: String
    public var pool: Pool?
    public var accounts: [Account]

    public init(providerId: String, pool: Pool? = nil, accounts: [Account] = []) {
        self.providerId = providerId
        self.pool = pool
        self.accounts = accounts
    }

    public func account(_ id: String) -> Account? { accounts.first { $0.id == id } }

    /// Desktop's `happyAgentCloudUsageRead`; nil for an answer that names no provider.
    public static func read(_ value: JSONValue) -> CloudAccountUsage? {
        guard let providerId = value["providerId"]?.stringValue else { return nil }
        func windows(_ list: JSONValue?) -> [Window] {
            (list?.arrayValue ?? []).compactMap { entry in
                guard let id = entry["id"]?.stringValue.flatMap(WindowID.init(rawValue:)),
                      let used = entry["utilization"]?.numberValue, used.isFinite else { return nil }
                return Window(id: id, utilization: used, resetsAt: entry["resetsAt"]?.numberValue.map(date))
            }
        }
        let pool = value["pool"].flatMap { pool -> Pool? in
            guard pool["utilization"]?.numberValue != nil else { return nil }
            return Pool(accounts: Int(pool["accounts"]?.numberValue ?? 0), windows: windows(pool["windows"]))
        }
        let accounts = (value["accounts"]?.arrayValue ?? []).compactMap { entry -> Account? in
            guard let id = entry["id"]?.stringValue else { return nil }
            let plan = entry["plan"]?.stringValue
            return Account(id: id, plan: plan?.isEmpty == false ? plan : nil, active: entry["active"]?.boolValue == true,
                           windows: windows(entry["windows"]), sampledAt: entry["sampledAt"]?.numberValue.map(date))
        }
        return CloudAccountUsage(providerId: providerId, pool: pool, accounts: accounts)
    }

    static func date(_ milliseconds: Double) -> Date { Date(timeIntervalSince1970: milliseconds / 1000) }
}

extension AgentClient {
    /// `GET /v0/account-usage/{connectionId}`.
    public func cloudAccountUsage(_ connectionId: String) async throws -> CloudAccountUsage {
        guard let usage = CloudAccountUsage.read(try await decode(JSONValue.self, "GET", "/v0/account-usage/\(Self.escape(connectionId))")) else {
            throw AgentClientError.invalidResponse
        }
        return usage
    }

    /// Every listed connection's usage whose accounts the person sees,
    /// read side by side; one that fails is left out.
    public func cloudAccountUsage(of providers: [CloudProvider]) async -> [String: CloudAccountUsage] {
        let ids = providers.filter { $0.source != .operator && $0.credentials?.isEmpty == false }.map(\.id)
        return await withTaskGroup(of: (String, CloudAccountUsage?).self) { group in
            for id in ids { group.addTask { (id, try? await self.cloudAccountUsage(id)) } }
            var read: [String: CloudAccountUsage] = [:]
            for await (id, usage) in group { if let usage { read[id] = usage } }
            return read
        }
    }

    /// `GET /v0/agents/:agentId/account`: the account a chat runs on and the
    /// one it was asked to move to. Nil on a cluster without account pinning.
    public func cloudChatAccount(agentId: String) async throws -> CloudChatAccount? {
        try await chatAccount("GET", agentId: agentId)
    }

    /// `PUT /v0/agents/:agentId/account`: moves the chat to `target` at its
    /// next exchange.
    public func requestCloudChatAccount(agentId: String, _ target: CloudChatAccount.Target) async throws -> CloudChatAccount? {
        try await chatAccount("PUT", agentId: agentId, json: .object([
            "connectionId": .string(target.connectionId), "vendor": .string(target.vendor), "credentialId": .string(target.credentialId),
        ]))
    }

    /// `DELETE /v0/agents/:agentId/account`: withdraws the request, so the
    /// provider picks the account again.
    public func withdrawCloudChatAccount(agentId: String) async throws -> CloudChatAccount? {
        try await chatAccount("DELETE", agentId: agentId)
    }

    private func chatAccount(_ method: String, agentId: String, json: JSONValue? = nil) async throws -> CloudChatAccount? {
        let response: HTTP1Response
        do {
            response = try await send(method, "/v0/agents/\(Self.escape(agentId))/account", json: json)
        } catch AgentClientError.status(404, _, _) where method == "GET" {
            return nil
        }
        // DELETE may answer with nothing: the chat is read again.
        guard let value = try? JSONValue.decode(response.body), value.objectValue != nil else {
            return method == "GET" ? CloudChatAccount() : try await cloudChatAccount(agentId: agentId)
        }
        return CloudChatAccount.read(value)
    }
}

/// What a Happy Cloud chat runs on (desktop's
/// `HappyAgentCloudChatAccountState`): the connection and account of its
/// last exchange, and the account it was asked to move to at its next.
public struct CloudChatAccount: Equatable, Sendable {
    /// An account to move a chat to: a credential of a connection.
    public struct Target: Equatable, Sendable {
        public var connectionId: String
        public var vendor: String
        public var credentialId: String

        public init(connectionId: String, vendor: String, credentialId: String) {
            self.connectionId = connectionId; self.vendor = vendor; self.credentialId = credentialId
        }
    }

    /// The connection of the chat's last exchange and its credential (none
    /// on an operator connection).
    public struct Current: Equatable, Sendable {
        public var connectionId: String
        public var credentialId: String?

        public init(connectionId: String, credentialId: String?) { self.connectionId = connectionId; self.credentialId = credentialId }
    }

    /// Nil before the chat's first turn.
    public var current: Current?
    /// Taken at the chat's next exchange on that connection, then cleared.
    public var requested: Target?

    public init(current: Current? = nil, requested: Target? = nil) {
        self.current = current
        self.requested = requested
    }

    /// The account the chat is on, or moves to, on `connection` (desktop's
    /// `composerCloudAccountOf` member): the request first, then where it is.
    public func member(on connection: String) -> String? {
        if let requested, requested.connectionId == connection { return requested.credentialId }
        return current?.connectionId == connection ? current?.credentialId : nil
    }

    static func read(_ value: JSONValue) -> CloudChatAccount {
        func text(_ value: JSONValue?) -> String? { value?.stringValue.flatMap { $0.isEmpty ? nil : $0 } }
        var account = CloudChatAccount()
        if let current = value["current"], let connection = text(current["connectionId"]) {
            account.current = Current(connectionId: connection, credentialId: text(current["account"]?["credentialId"]))
        }
        if let requested = value["requested"], let connection = text(requested["connectionId"]),
           let vendor = text(requested["vendor"]), let credential = text(requested["credentialId"]) {
            account.requested = Target(connectionId: connection, vendor: vendor, credentialId: credential)
        }
        return account
    }
}

/// A Happy Cloud account's own name: its label without the service, plan
/// or kind it repeats (desktop's `happyAgentCloudAccountName`). "Claude
/// Code Steve" is "Steve", "ChatGPT pro (ann@x.com)" is "ann@x.com"; a
/// label that names nothing more ("Anthropic API key") is nil.
public enum CloudAccountName {
    static let serviceWords: [String: [String]] = [
        "claude-code": ["Claude Code", "Claude"],
        "anthropic": ["Anthropic", "Claude"],
        "codex": ["ChatGPT", "OpenAI", "Codex"],
        "openai": ["ChatGPT", "OpenAI"],
        "grok": ["Grok", "xAI"],
        "gemini": ["Google Gemini", "Gemini", "Google"],
        "bedrock": ["Amazon Bedrock", "Bedrock", "AWS"],
    ]
    static let plans: Set<String> = ["free", "plus", "pro", "max", "team", "business", "enterprise"]
    static let kinds: Set<String> = ["api key", "key", "setup token", "token", "access keys", "aws access keys", "aws keys", "subscription", "sign-in"]

    private static func separator(_ character: Character) -> Bool { " ·:–—-".contains(character) }

    private static func nameless(_ text: String) -> Bool {
        var bare = text.trimmingCharacters(in: .whitespaces)
        if bare.hasPrefix("("), bare.hasSuffix(")") { bare = String(bare.dropFirst().dropLast()) }
        bare = bare.trimmingCharacters(in: .whitespaces).lowercased()
        return bare.isEmpty || plans.contains(bare) || kinds.contains(bare)
    }

    public static func name(_ label: String, vendor: String) -> String? {
        let whole = label.trimmingCharacters(in: .whitespaces)
        if nameless(whole) { return nil }
        let words = ([CloudVendor.name(vendor)] + (serviceWords[vendor] ?? [])).sorted { $0.count > $1.count }
        let word = words.first { candidate in
            guard whole.lowercased().hasPrefix(candidate.lowercased()) else { return false }
            let next = whole.dropFirst(candidate.count).first
            return next == nil || next == "(" || next.map(separator) == true
        }
        guard let word else { return whole }
        let rest = String(whole.dropFirst(word.count).drop(while: separator))
        // "max (ann@x.com)": what the parentheses hold after a plan is the account.
        if rest.hasSuffix(")"), let open = rest.firstIndex(of: "(") {
            let before = rest[..<open].trimmingCharacters(in: .whitespaces)
            let held = rest[rest.index(after: open)..<rest.index(before: rest.endIndex)].trimmingCharacters(in: .whitespaces)
            if before.isEmpty || plans.contains(before.lowercased()) { return nameless(held) ? nil : held }
        }
        return nameless(rest) ? nil : rest
    }

    /// A plan as a line names it: `pro` reads "Pro".
    public static func plan(_ plan: String) -> String { plan.prefix(1).uppercased() + plan.dropFirst() }
}

/// The names Happy Cloud's vendors go by (desktop's `CLOUD_VENDOR_NAMES`).
public enum CloudVendor {
    public static func name(_ vendor: String) -> String {
        switch vendor {
        case "openai": "OpenAI"
        case "anthropic": "Anthropic"
        case "codex": "ChatGPT"
        case "claude-code": "Claude"
        case "grok": "Grok"
        case "gemini": "Google Gemini"
        case "bedrock": "Amazon Bedrock"
        default: vendor
        }
    }

    /// The quota windows each vendor keeps, read or not yet.
    static func windows(_ vendor: String) -> [CloudAccountUsage.WindowID] {
        switch vendor {
        case "claude-code": [.weekly, .fableWeekly, .fiveHour]
        case "codex": [.weekly, .fiveHour]
        default: []
        }
    }

    /// A vendor's own team connection, or the person's default one: anything
    /// else is a connection someone named.
    static let defaultConnections: Set<String> = ["openai", "anthropic", "codex", "grok", "gemini", "bedrock", "claude-code", "antigravity", CloudProvider.personal]
}

/// Settings › Inference's accounts, as desktop groups them:
/// Team (every team connection) and Personal (the person's own), each with
/// one table per vendor, every account with what each of its windows has
/// left and when it starts over.
public struct CloudAccountGroup: Equatable, Sendable {
    public enum Kind: String, Sendable { case team, personal }

    public struct Row: Equatable, Sendable {
        public enum Auth: Equatable, Sendable { case setupToken, signIn, apiKey, awsKeys, imported }
        public struct KeyHealth: Equatable, Sendable {
            public enum Status: Sendable { case ready, invalid, disabled, rateLimited, usageLimit, cooling }
            public var status: Status?
            public var lastErrorAt: Date?
            public var lastErrorKind: CloudProvider.Credential.ErrorKind?

            init(_ key: CloudProvider.Credential) {
                if key.state == "invalid" { status = .invalid }
                else if !key.enabled || key.state == "disabled" { status = .disabled }
                else if key.state == "ready" { status = .ready }
                else if key.state == "cooling" {
                    status = switch key.reason {
                    case "usage_limit": .usageLimit
                    case "rate_limited": .rateLimited
                    default: .cooling
                    }
                }
                lastErrorAt = status == .ready ? key.lastErrorAt : nil
                lastErrorKind = lastErrorAt == nil ? nil : key.lastErrorKind
            }
        }

        public var keyHealth: KeyHealth?
        /// Why its windows aren't shown, when they aren't.
        public enum Note: Equatable, Sendable { case signedOut, paused, noUsage }

        public var id: String
        /// Its own name; nil for a label that names nothing more ("Unlabeled").
        public var name: String?
        public var plan: String?
        public var auth: Auth
        public var note: Note?
        /// Set aside after a limit until then, when it is.
        public var restingUntil: Date?
        /// Its windows in the vendor's columns, those read.
        public var windows: [CloudAccountUsage.Window]
        /// What Remove takes out; nil for an account managed on desktop.
        public var removal: Removal?
    }

    /// A key the phone can remove, named by its connection's ID and its own.
    public struct Removal: Hashable, Sendable {
        public var connection: String
        public var credential: String
        /// What the question calls it.
        public var title: String
        /// Whose it is: everyone's on the server, or the person's own.
        public var kind: Kind

        /// Gemini API keys only, by the key's own vendor: the connection's ID
        /// doesn't say (`private` holds any vendor's, and an endpoint of the
        /// team's may be called `gemini`), nor do its `vendors`, empty while
        /// the server has Gemini off.
        init?(_ key: CloudProvider.Credential, in connection: CloudProvider) {
            guard key.vendor == "gemini", key.kind == "api_key" else { return nil }
            self.connection = connection.id
            credential = key.id
            // The label the server gives an unnamed key is English and says no
            // more than its vendor: that one is told in the app's language.
            title = CloudAccountName.name(key.label ?? "", vendor: "gemini") ?? L.native_providers_method_gemini
            kind = connection.scope == .team ? .team : .personal
        }
    }

    public struct Section: Equatable, Sendable {
        public var id: String
        /// The vendor's or the connection's name.
        public var name: String
        /// What the vendor's accounts have left, in their tightest window
        /// on average, where more than one reports.
        public var pool: CloudAccountUsage.Pool?
        public var rows: [Row]
        /// The connection holds accounts the person may not see.
        public var hidden: Bool
    }

    public var kind: Kind
    public var sections: [Section]
    public var accounts: Int
    public var invalidKeys: Int
    public var signedOut: Int
    public var paused: Int

    /// The Team group where there are team connections or the person may
    /// add one, then Personal likewise. Connections someone named come
    /// after the vendors' own, under their own names.
    public static func build(_ providers: [CloudProvider], usage: [String: CloudAccountUsage], team teamAllowed: Bool = false, personal personalAllowed: Bool = false) -> [CloudAccountGroup] {
        let listed = providers.filter { $0.source != .operator && !$0.id.hasPrefix("operator:") }
        func named(_ provider: CloudProvider) -> Bool { !CloudVendor.defaultConnections.contains(provider.id) }
        var groups: [CloudAccountGroup] = []
        for kind in [Kind.team, .personal] {
            let connections = listed.filter { ($0.scope == .team) == (kind == .team) }
                .enumerated().sorted { (named($0.element) ? 1 : 0, $0.offset) < (named($1.element) ? 1 : 0, $1.offset) }.map(\.element)
            guard !connections.isEmpty || (kind == .team ? teamAllowed : personalAllowed) else { continue }
            let sections = connections.flatMap { section($0, usage: usage[$0.id], named: named($0)) }
            let rows = sections.flatMap(\.rows)
            groups.append(CloudAccountGroup(
                kind: kind, sections: sections,
                accounts: connections.reduce(0) { $0 + $1.credentialCount },
                invalidKeys: rows.filter { $0.keyHealth?.status == .invalid }.count,
                signedOut: rows.filter { $0.note == .signedOut }.count,
                paused: rows.filter { $0.note == .paused }.count
            ))
        }
        return groups
    }

    private static func section(_ connection: CloudProvider, usage: CloudAccountUsage?, named: Bool) -> [Section] {
        guard let credentials = connection.credentials else {
            return connection.credentialCount == 0 ? [] : [Section(id: connection.id, name: connection.name, pool: nil, rows: [], hidden: true)]
        }
        var vendors: [String] = []
        for credential in credentials {
            let vendor = credential.vendor ?? ""
            if !vendors.contains(vendor) { vendors.append(vendor) }
        }
        return vendors.map { vendor in
            let own = credentials.filter { ($0.vendor ?? "") == vendor }
            let name = named ? "\(connection.name) · \(CloudVendor.name(vendor))" : connection.scope == .team ? connection.name : CloudVendor.name(vendor)
            let pool = vendors.count == 1 && (usage?.pool?.accounts ?? 0) >= 2 ? usage?.pool : nil
            return Section(id: "\(connection.id):\(vendor)", name: name, pool: pool, rows: own.map { row($0, usage?.account($0.id), in: connection) }, hidden: false)
        }
    }

    private static func row(_ credential: CloudProvider.Credential, _ read: CloudAccountUsage.Account?, in connection: CloudProvider) -> Row {
        let auth: Row.Auth = switch (credential.imported, credential.kind) {
        case (true, _): .imported
        case (_, "api_key"): .apiKey
        case (_, "aws_keys"): .awsKeys
        case (_, "oauth_token"): .setupToken
        default: .signIn
        }
        let key = auth == .apiKey || auth == .awsKeys ? Row.KeyHealth(credential) : nil
        let windows = key == nil ? CloudAccountUsage.WindowID.columns.compactMap { read?.window($0) } : []
        let note: Row.Note? = if credential.state == "invalid" { key == nil ? .signedOut : nil }
            else if !credential.enabled || credential.state == "disabled" { .paused }
            else if key != nil || !windows.isEmpty { nil }
            else { .noUsage }
        return Row(
            keyHealth: key, id: credential.id, name: CloudAccountName.name(credential.label ?? "", vendor: credential.vendor ?? ""),
            plan: key == nil ? read?.plan.map(CloudAccountName.plan) : nil, auth: auth, note: note,
            restingUntil: credential.state == "cooling" && credential.enabled ? credential.coolingUntil : nil,
            windows: windows, removal: Removal(credential, in: connection)
        )
    }
}

extension AccountUsage {
    /// A Happy Cloud connection's accounts as the composer's pickers read
    /// them (desktop's `happyAgentComposerModelCloudProject`): the
    /// connection itself is its pool's week and session, each resetting
    /// when the next of its counted accounts does; each credential is its
    /// own windows, or that it is signed out.
    public static func cloud(_ usage: CloudAccountUsage, credentials: [CloudProvider.Credential], now: Date) -> [String: AccountUsage] {
        var read: [String: AccountUsage] = [:]
        func window(_ kind: Window.Kind, _ id: CloudAccountUsage.WindowID, in windows: [CloudAccountUsage.Window], resets: Date?) -> Window? {
            windows.first { $0.id == id }.map { Window(kind: kind, usedPercent: $0.utilization, resetsAt: resets, capturedAt: nil, blocking: false) }
        }
        for credential in credentials {
            let account = usage.account(credential.id)
            let windows = account?.windows ?? []
            let signedOut = credential.state == "invalid"
            let week = window(.week, .weekly, in: windows, resets: windows.first { $0.id == .weekly }?.resetsAt)
            let session = window(.session, .fiveHour, in: windows, resets: windows.first { $0.id == .fiveHour }?.resetsAt)
            guard week != nil || session != nil || signedOut else { continue }
            let resting = credential.state == "cooling" ? credential.coolingUntil.flatMap { $0 > now ? $0 : nil } : nil
            read[credential.id] = AccountUsage(week: week, session: session, updatedAt: account?.sampledAt, limited: resting != nil, limitResets: resting,
                                               signedOut: signedOut, planName: account?.plan.map(CloudAccountName.plan))
        }
        guard let pool = usage.pool else { return read }
        let counted = usage.accounts.filter { account in
            account.active && !account.windows.isEmpty && credentials.contains { $0.id == account.id && $0.state != "invalid" }
        }
        func next(_ id: CloudAccountUsage.WindowID) -> Date? {
            counted.compactMap { $0.window(id)?.resetsAt }.filter { $0 > now }.min()
        }
        read[usage.providerId] = AccountUsage(
            week: window(.week, .weekly, in: pool.windows, resets: next(.weekly)),
            session: window(.session, .fiveHour, in: pool.windows, resets: next(.fiveHour)),
            updatedAt: usage.accounts.compactMap(\.sampledAt).max()
        )
        return read
    }
}
