import Foundation
import HappyWire

/// A plugin a Happy Cloud server offers (`GET /v0/plugins`), installed or
/// not: compiled into the server, it gives agents tools. Its auth lists
/// only the ways in that work on this server.
public struct Plugin: Decodable, Equatable, Sendable, Identifiable {
    /// `integration`: a service the team installs and signs in to.
    /// `feature`: one of Happy's own features, which each person installs
    /// or uninstalls for their whole account (API.md, "Feature plugins").
    public enum Kind: String, Equatable, Sendable { case integration, feature }

    public struct Tool: Decodable, Equatable, Sendable {
        public var name: String
        public var summary: String
        public init(name: String, summary: String = "") { self.name = name; self.summary = summary }

        enum CodingKeys: String, CodingKey { case name, summary }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            name = try c.decode(String.self, forKey: .name)
            summary = (try? c.decodeIfPresent(String.self, forKey: .summary)) ?? ""
        }
    }

    public var id: String
    public var name: String
    public var description: String
    public var version: String
    public var image: PluginImage?
    public var tools: [Tool]
    /// Whether an installation does nothing until it signs in.
    public var authRequired: Bool
    public var authMethods: [PluginAuthMethod]
    /// A kind this app doesn't know is an integration's.
    public var kind: Kind
    /// Whose its installations may be; nil from a server that doesn't say,
    /// where they are the team's.
    public var sharing: PluginSharing?
    /// Whether the caller's account has it, as the server lists a feature
    /// plugin; nil where the listing doesn't say.
    public var installed: Bool?
    /// Its store page (PluginStore.swift); nil for a plugin without one
    /// (a custom plugin, or a server from before the store).
    public var store: PluginStorePage?
    /// Which button it shows, as the server decides; nil from a server
    /// from before the store, which the catalog then decides from the
    /// installations.
    public var install: PluginInstallState?

    public init(id: String, name: String, description: String = "", version: String = "", image: PluginImage? = nil,
                tools: [Tool] = [], authRequired: Bool = false, authMethods: [PluginAuthMethod] = [], kind: Kind = .integration, installed: Bool? = nil,
                store: PluginStorePage? = nil, install: PluginInstallState? = nil, sharing: PluginSharing? = nil) {
        self.id = id; self.name = name; self.description = description; self.version = version; self.image = image
        self.tools = tools; self.authRequired = authRequired; self.authMethods = authMethods; self.kind = kind; self.installed = installed
        self.store = store; self.install = install; self.sharing = sharing
    }

    enum CodingKeys: String, CodingKey { case id, name, description, version, image, tools, auth, kind, installed, store, install, sharing }
    struct Auth: Decodable { var required: Bool?; var methods: [Lossy<PluginAuthMethod>]? }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = (try? c.decodeIfPresent(String.self, forKey: .name)).flatMap { $0.isEmpty ? nil : $0 } ?? id
        description = (try? c.decodeIfPresent(String.self, forKey: .description)) ?? ""
        version = (try? c.decodeIfPresent(String.self, forKey: .version)) ?? ""
        image = try? c.decodeIfPresent(PluginImage.self, forKey: .image)
        tools = ((try? c.decodeIfPresent([Lossy<Tool>].self, forKey: .tools)) ?? []).compactMap(\.value)
        let auth = try? c.decodeIfPresent(Auth.self, forKey: .auth)
        authRequired = auth?.required ?? false
        authMethods = (auth?.methods ?? []).compactMap(\.value)
        kind = (try? c.decodeIfPresent(String.self, forKey: .kind)).flatMap(Kind.init(rawValue:)) ?? .integration
        installed = try? c.decodeIfPresent(Bool.self, forKey: .installed)
        store = try? c.decodeIfPresent(PluginStorePage.self, forKey: .store)
        install = try? c.decodeIfPresent(PluginInstallState.self, forKey: .install)
        sharing = kind == .feature ? nil : (try? c.decodeIfPresent(String.self, forKey: .sharing)).flatMap(PluginSharing.init(rawValue:))
    }
}

/// Whose a plugin's installations may be, and whose a new one is unless
/// the installer says (`plugin.sharing`).
public enum PluginSharing: String, Equatable, Sendable {
    /// Always the team's.
    case teamOnly = "team_only"
    /// The team's unless the installer makes it their own.
    case team
    /// The installer's own unless they make it the team's.
    case `private`
    /// Always the installer's own.
    case privateOnly = "private_only"

    /// Any member may install their own.
    public var allowsOwn: Bool { self != .teamOnly }
    /// The installer chooses.
    public var asks: Bool { self == .team || self == .private }
}

/// A plugin's picture: its bytes at `path` on the server, its ThumbHash
/// painted until they come.
public struct PluginImage: Decodable, Equatable, Sendable {
    public var digest: String
    public var thumbhash: String?
    public init(digest: String, thumbhash: String? = nil) { self.digest = digest; self.thumbhash = thumbhash }

    public var path: String { "/v0/plugins/images/\(AgentClient.escape(digest))" }
}

/// One way an installation signs in to the service its plugin wraps: the
/// provider's page (`oauth`), or values typed here (`fields`).
public enum PluginAuthMethod: Decodable, Equatable, Sendable {
    public struct Field: Decodable, Equatable, Sendable {
        /// `endpoint`: picked from the server's endpoints (`PluginEndpoint`),
        /// its secret's ID sent. Anything else is typed.
        public enum Kind: String, Equatable, Sendable { case text, endpoint }

        public var key: String
        public var label: String
        public var help: String
        public var required: Bool
        /// Typed into a secure field, sent once and never shown again.
        public var secret: Bool
        public var multiline: Bool
        /// A kind this app doesn't know, or none, is text.
        public var kind: Kind

        public init(key: String, label: String? = nil, help: String = "", required: Bool = false, secret: Bool = false, multiline: Bool = false, kind: Kind = .text) {
            self.key = key; self.label = label ?? key; self.help = help; self.required = required; self.secret = secret; self.multiline = multiline; self.kind = kind
        }

        enum CodingKeys: String, CodingKey { case key, label, help, required, secret, multiline, kind }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            key = try c.decode(String.self, forKey: .key)
            label = (try? c.decodeIfPresent(String.self, forKey: .label)).flatMap { $0.isEmpty ? nil : $0 } ?? key
            help = (try? c.decodeIfPresent(String.self, forKey: .help)) ?? ""
            required = (try? c.decodeIfPresent(Bool.self, forKey: .required)) ?? false
            secret = (try? c.decodeIfPresent(Bool.self, forKey: .secret)) ?? false
            multiline = (try? c.decodeIfPresent(Bool.self, forKey: .multiline)) ?? false
            kind = (try? c.decodeIfPresent(String.self, forKey: .kind)).flatMap(Kind.init(rawValue:)) ?? .text
        }
    }

    /// `after`: it continues that fields method, once the server the form
    /// named answers that it signs people in; never a way in to pick by itself.
    case oauth(id: String, label: String, scopes: [String], after: String? = nil)
    case fields(id: String, label: String, fields: [Field])

    public var id: String {
        switch self { case .oauth(let id, _, _, _), .fields(let id, _, _): id }
    }

    public var label: String {
        switch self { case .oauth(_, let label, _, _), .fields(_, let label, _): label }
    }

    /// The form this sign-in continues, if it does.
    public var after: String? {
        if case .oauth(_, _, _, let after) = self { after } else { nil }
    }

    enum CodingKeys: String, CodingKey { case type, id, label, scopes, fields, after }
    struct Unknown: Error {}

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let id = try c.decode(String.self, forKey: .id)
        let label = (try? c.decodeIfPresent(String.self, forKey: .label)).flatMap { $0.isEmpty ? nil : $0 } ?? id
        switch try c.decode(String.self, forKey: .type) {
        case "oauth": self = .oauth(id: id, label: label, scopes: (try? c.decodeIfPresent([String].self, forKey: .scopes)) ?? [],
                                  after: (try? c.decodeIfPresent(String.self, forKey: .after)).flatMap { $0.isEmpty ? nil : $0 })
        case "fields": self = .fields(id: id, label: label, fields: ((try? c.decodeIfPresent([Lossy<Field>].self, forKey: .fields)) ?? []).compactMap(\.value))
        default: throw Unknown()
        }
    }
}

/// One installation of a plugin on the team; a plugin may be installed
/// more than once, each counted from 1 (`ordinal`), never reused.
public struct PluginInstallation: Decodable, Equatable, Sendable, Identifiable {
    /// `notConfigured`: installed, waiting for a sign-in.
    /// `methodUnavailable`: signed in a way this server no longer offers.
    /// `installing`: the server is still setting it up; `failed`: that
    /// didn't work, and it can be set up again.
    public enum Status: Equatable, Sendable { case active, installing, failed, notConfigured, methodUnavailable }

    public var id: String
    public var pluginId: String
    /// Nil once the server stops offering the plugin.
    public var pluginName: String?
    public var ordinal: Int
    public var label: String?
    public var status: Status
    public var authMethod: String?
    /// What the agent's tools from it are called with.
    public var toolPrefix: String
    public var image: PluginImage?
    /// False for a plugin this server no longer offers: it can't be changed or removed then.
    public var available: Bool
    /// What the service it is connected to calls itself, such as an MCP
    /// server's own name; the label is only what someone typed.
    public var presentedName: String?
    /// Whose private installation it is; nil for the team's. The server
    /// lists no one else's, so an owner is the reader.
    public var ownerUserId: String?
    /// Switched off, no agent gets its tools.
    public var enabled: Bool
    /// The accounts and servers it is connected to, such as `mcp.example.com`.
    public var connectedTo: [String]
    /// Who connected it, or installed it while it has no connection.
    public var connectedBy: Connector?

    public struct Connector: Decodable, Equatable, Sendable {
        public var userId: String
        public var name: String
        public init(userId: String, name: String) { self.userId = userId; self.name = name }
    }

    public init(id: String, pluginId: String, pluginName: String? = nil, ordinal: Int = 1, label: String? = nil, status: Status = .active,
                authMethod: String? = nil, toolPrefix: String = "", image: PluginImage? = nil, available: Bool = true,
                presentedName: String? = nil, ownerUserId: String? = nil, enabled: Bool = true, connectedTo: [String] = [], connectedBy: Connector? = nil) {
        self.id = id; self.pluginId = pluginId; self.pluginName = pluginName; self.ordinal = ordinal; self.label = label; self.status = status
        self.authMethod = authMethod; self.toolPrefix = toolPrefix; self.image = image; self.available = available
        self.presentedName = presentedName; self.ownerUserId = ownerUserId; self.enabled = enabled
        self.connectedTo = connectedTo; self.connectedBy = connectedBy
    }

    enum CodingKeys: String, CodingKey { case id, plugin, pluginName, ordinal, label, status, reason, authMethod, toolPrefix, image, available, presentation, ownerUserId, enabled, connectedTo, connectedBy }
    struct Presentation: Decodable { var name: String? }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        pluginId = try c.decode(String.self, forKey: .plugin)
        pluginName = (try? c.decodeIfPresent(String.self, forKey: .pluginName)).flatMap { $0.isEmpty ? nil : $0 }
        ordinal = (try? c.decodeIfPresent(Int.self, forKey: .ordinal)) ?? 1
        label = (try? c.decodeIfPresent(String.self, forKey: .label)).flatMap { $0.isEmpty ? nil : $0 }
        let status = try? c.decodeIfPresent(String.self, forKey: .status)
        let reason = try? c.decodeIfPresent(String.self, forKey: .reason)
        self.status = switch status {
        case "active": .active
        case "installing": .installing
        case "failed": .failed
        default: reason == "method_unavailable" ? .methodUnavailable : .notConfigured
        }
        authMethod = (try? c.decodeIfPresent(String.self, forKey: .authMethod)).flatMap { $0.isEmpty ? nil : $0 }
        toolPrefix = (try? c.decodeIfPresent(String.self, forKey: .toolPrefix)) ?? ""
        image = try? c.decodeIfPresent(PluginImage.self, forKey: .image)
        available = (try? c.decodeIfPresent(Bool.self, forKey: .available)) ?? true
        presentedName = (try? c.decodeIfPresent(Presentation.self, forKey: .presentation))?.name.flatMap { $0.isEmpty ? nil : $0 }
        ownerUserId = (try? c.decodeIfPresent(String.self, forKey: .ownerUserId)).flatMap { $0.isEmpty ? nil : $0 }
        enabled = (try? c.decodeIfPresent(Bool.self, forKey: .enabled)) ?? true
        connectedTo = (try? c.decodeIfPresent([String].self, forKey: .connectedTo)) ?? []
        connectedBy = try? c.decodeIfPresent(Connector.self, forKey: .connectedBy)
    }

    /// Signed in with a method, and serving: it has a way out (Sign Out).
    public var isSignedIn: Bool { status == .active && authMethod != nil }

    /// The reader's own, rather than the team's.
    public var isPrivate: Bool { ownerUserId != nil }

    /// What it is connected to, as that service names itself, else its plugin's name.
    public var connectedName: String { presentedName ?? pluginName ?? pluginId }

    /// What it leads with in a list: until it is connected, its label says the most.
    public var integrationName: String { presentedName ?? (status == .active ? nil : label) ?? pluginName ?? pluginId }

    /// How it is named to people: what it is connected to, with its label when it has one.
    public var title: String {
        let name = connectedName
        if let label { return "\(name) · \(label)" }
        return name
    }
}

/// A member's private installation of a plugin, which the server tells
/// people who manage plugins: whose it is and what it is connected to,
/// never its secret, nor its ID, as only its owner opens or changes it.
public struct PluginMemberInstallation: Decodable, Equatable, Sendable {
    public var pluginId: String
    public var userId: String
    /// Nil for someone whose profile is gone.
    public var name: String?
    public var status: PluginInstallation.Status
    public var enabled: Bool
    public var label: String?
    /// What the service it is connected to calls itself.
    public var presentedName: String?
    public var connectedTo: [String]

    public init(pluginId: String, userId: String, name: String? = nil, status: PluginInstallation.Status = .active, enabled: Bool = true,
                label: String? = nil, presentedName: String? = nil, connectedTo: [String] = []) {
        self.pluginId = pluginId; self.userId = userId; self.name = name; self.status = status; self.enabled = enabled
        self.label = label; self.presentedName = presentedName; self.connectedTo = connectedTo
    }

    enum CodingKeys: String, CodingKey { case plugin, userId, name, status, enabled, label, presentation, connectedTo }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        pluginId = try c.decode(String.self, forKey: .plugin)
        userId = try c.decode(String.self, forKey: .userId)
        name = (try? c.decodeIfPresent(String.self, forKey: .name)).flatMap { $0.isEmpty ? nil : $0 }
        status = switch try? c.decodeIfPresent(String.self, forKey: .status) {
        case "active": .active
        case "installing": .installing
        case "failed": .failed
        default: .notConfigured
        }
        enabled = (try? c.decodeIfPresent(Bool.self, forKey: .enabled)) ?? true
        label = (try? c.decodeIfPresent(String.self, forKey: .label)).flatMap { $0.isEmpty ? nil : $0 }
        presentedName = (try? c.decodeIfPresent(PluginInstallation.Presentation.self, forKey: .presentation))?.name.flatMap { $0.isEmpty ? nil : $0 }
        connectedTo = (try? c.decodeIfPresent([String].self, forKey: .connectedTo)) ?? []
    }
}

/// One person's own installations of a plugin, as its page groups them.
public struct PluginMemberGroup: Equatable, Sendable {
    public var userId: String
    /// Nil for someone whose profile is gone.
    public var name: String?
    public var installations: [PluginMemberInstallation]
}

/// A plugin made on the server itself (happy-cluster's API.md, "Custom
/// plugins"): the team's, or the reader's own. There is nothing to install
/// or set up. Its plugin ID may be a catalog plugin's too, so it is known
/// by its installation's, as the policies know it.
public struct CustomPlugin: Decodable, Equatable, Sendable, Identifiable {
    /// Its installation's ID.
    public var id: String
    public var pluginId: String
    public var name: String
    public var description: String
    public var image: PluginImage?
    /// The reader's own, rather than the team's.
    public var isPrivate: Bool

    public init(id: String, pluginId: String, name: String, description: String = "", image: PluginImage? = nil, isPrivate: Bool = false) {
        self.id = id; self.pluginId = pluginId; self.name = name; self.description = description; self.image = image; self.isPrivate = isPrivate
    }

    enum CodingKeys: String, CodingKey { case id, installationId, name, description, image, owner }

    /// One without an `installationId` (a server from before it) isn't
    /// read: the list it is in leaves it out.
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        pluginId = try c.decode(String.self, forKey: .id)
        id = try c.decode(String.self, forKey: .installationId)
        guard !id.isEmpty else { throw DecodingError.dataCorruptedError(forKey: .installationId, in: c, debugDescription: "Empty") }
        name = (try? c.decodeIfPresent(String.self, forKey: .name)).flatMap { $0.isEmpty ? nil : $0 } ?? pluginId
        description = (try? c.decodeIfPresent(String.self, forKey: .description)) ?? ""
        image = try? c.decodeIfPresent(PluginImage.self, forKey: .image)
        isPrivate = (try? c.decodeIfPresent(String.self, forKey: .owner)) == "me"
    }
}

/// The plugins one server offers and the team's installations of them, as
/// the Plugins page shows them.
public struct PluginCatalog: Equatable, Sendable {
    /// Sorted by name.
    public var plugins: [Plugin]
    /// By plugin and ordinal, as the server lists them; nil while the
    /// person may not read them.
    public var installations: [PluginInstallation]?
    /// Whether the person may install, set up and remove the team's plugins.
    public var canManage: Bool
    /// Who else installed one of their own; empty for a person who doesn't manage plugins.
    public var memberInstallations: [PluginMemberInstallation]
    /// Those made on the server that the person sees, sorted by name.
    public var custom: [CustomPlugin]

    public init(plugins: [Plugin], installations: [PluginInstallation]?, canManage: Bool, memberInstallations: [PluginMemberInstallation] = [], custom: [CustomPlugin] = []) {
        self.custom = custom.sorted { ($0.name.lowercased(), $0.id) < ($1.name.lowercased(), $1.id) }
        self.memberInstallations = memberInstallations
        self.plugins = plugins.sorted { ($0.name.lowercased(), $0.id) < ($1.name.lowercased(), $1.id) }
        self.installations = installations
        self.canManage = canManage
    }

    /// By its installation's ID.
    public func custom(_ id: String) -> CustomPlugin? { custom.first { $0.id == id } }

    public func plugin(_ id: String) -> Plugin? { plugins.first { $0.id == id } }

    public func installations(of pluginId: String) -> [PluginInstallation] {
        (installations ?? []).filter { $0.pluginId == pluginId }
    }

    public func memberInstallations(of pluginId: String) -> [PluginMemberInstallation] {
        memberInstallations.filter { $0.pluginId == pluginId }
    }

    /// Its installations as its page groups them: the team's, the
    /// reader's own, then each other person's, by name.
    public func installationGroups(of pluginId: String) -> (team: [PluginInstallation], mine: [PluginInstallation], others: [PluginMemberGroup]) {
        let all = installations(of: pluginId)
        let others = Dictionary(grouping: memberInstallations(of: pluginId), by: \.userId)
            .map { PluginMemberGroup(userId: $0.key, name: $0.value.first?.name, installations: $0.value) }
            .sorted { ($0.name?.lowercased() ?? "\u{10FFFF}", $0.userId) < ($1.name?.lowercased() ?? "\u{10FFFF}", $1.userId) }
        return (all.filter { !$0.isPrivate }, all.filter(\.isPrivate), others)
    }

    /// Every installation of it the person knows of, other members' own included.
    public func installationCount(of pluginId: String) -> Int {
        installations(of: pluginId).count + memberInstallations(of: pluginId).count
    }

    /// Whether the person may install `plugin`: a feature always, their
    /// own where it may be one, the team's when they manage plugins.
    public func mayInstall(_ plugin: Plugin) -> Bool {
        plugin.kind == .feature || canManage || plugin.sharing?.allowsOwn == true
    }

    /// Whether installing asks whose it is: the plugin leaves it open and
    /// the person may do either.
    public func asksWhose(_ plugin: Plugin) -> Bool { canManage && plugin.sharing?.asks == true }

    /// What an install not asked about sends: a member who doesn't manage
    /// plugins can only make their own; else as the plugin says.
    public func installsPrivately(_ plugin: Plugin) -> Bool? {
        plugin.kind == .integration && !canManage && plugin.sharing?.allowsOwn == true ? true : nil
    }

    /// Whether the person may set up, sign out and remove it: their own
    /// always, the team's when they manage plugins.
    public func mayChange(_ installation: PluginInstallation) -> Bool { canManage || installation.isPrivate }

    /// Whether `pluginId` has an installation that serves, `installationId`
    /// where one is named: a Gen UI `plugin` element that opened its page
    /// is submitted then.
    public func isSetUp(_ pluginId: String, installationId: String? = nil) -> Bool {
        installations(of: pluginId).contains { $0.status == .active && (installationId == nil || $0.id == installationId) }
    }

    /// Happy's own features, which every member installs or uninstalls for
    /// themselves, whatever `canManage` says.
    public var features: [Plugin] { plugins.filter { $0.kind == .feature } }
    /// What the team installs and signs in to.
    public var integrations: [Plugin] { plugins.filter { $0.kind == .integration } }

    /// Whether the person's account has a feature plugin: as the listing
    /// says, else by its installation.
    public func installed(_ plugin: Plugin) -> Bool {
        plugin.installed ?? !installations(of: plugin.id).isEmpty
    }

    /// One plugin's name and picture, from the catalog or, once the server
    /// stops offering it, its installations.
    public func name(of pluginId: String) -> String {
        plugin(pluginId)?.name ?? installations(of: pluginId).first?.pluginName ?? pluginId
    }

    /// What one installation still needs before its tools work, given the
    /// ways its plugin offers: nothing, a sign-in, or nothing it can do here.
    public enum Setup: Equatable, Sendable {
        case ready
        case signIn([PluginAuthMethod])
        /// Its plugin is gone from the server, or offers no way in.
        case unavailable
    }

    public func setup(_ installation: PluginInstallation) -> Setup {
        guard installation.available, let plugin = plugin(installation.pluginId) else { return .unavailable }
        if installation.status == .active || installation.status == .installing { return .ready }
        return plugin.authMethods.isEmpty ? .unavailable : .signIn(plugin.authMethods)
    }

    /// The events after which it is read again: every installation write
    /// journals `plugins.changed`; a role change can change `canManage`.
    public static let refreshEvents = ["plugins.changed"] + Permissions.refreshEvents
}

/// A setup the server refused (`422 invalid_fields`): what is wrong with
/// each field, by key. The messages never repeat a value.
public struct PluginFieldsRefusal: Error, Equatable, Sendable {
    public var message: String?
    public var fields: [String: String]
    public init(message: String?, fields: [String: String]) { self.message = message; self.fields = fields }
}

/// A form the server took (`409 sign_in_required`): what it names signs
/// people in, so setting up goes on with the sign-in `method`.
public struct PluginSignInRequired: Error, Equatable, Sendable {
    public var method: String
    public init(method: String) { self.method = method }
}

extension AgentClient {
    /// The catalog and the installations, which every member reads, with
    /// whether the person may change them (`canManage`). A server from
    /// before installations were open to every member refuses a member
    /// them (`403`): nil, and unable to manage.
    public func pluginCatalog() async throws -> PluginCatalog {
        struct Catalog: Decodable { var plugins: [Lossy<Plugin>]; var customPlugins: [Lossy<CustomPlugin>]? }
        struct Installed: Decodable { var installations: [Lossy<PluginInstallation>]; var canManage: Bool?; var memberInstallations: [Lossy<PluginMemberInstallation>]? }
        async let catalog = decode(Catalog.self, "GET", "/v0/plugins")
        let installed: Installed?
        do { installed = try await decode(Installed.self, "GET", "/v0/plugins/installations") }
        catch AgentClientError.status(403, _, _) { installed = nil }
        return PluginCatalog(plugins: try await catalog.plugins.compactMap(\.value),
                             installations: installed?.installations.compactMap(\.value),
                             canManage: installed.map { $0.canManage ?? true } ?? false,
                             memberInstallations: (installed?.memberInstallations ?? []).compactMap(\.value),
                             custom: (try await catalog.customPlugins ?? []).compactMap(\.value))
    }

    /// Installs `pluginId` once more and answers the new installation:
    /// the person's own (`private`), the team's, or as the plugin says (nil).
    public func installPlugin(_ pluginId: String, label: String? = nil, private own: Bool? = nil) async throws -> PluginInstallation {
        struct Response: Decodable { var installation: PluginInstallation }
        var body: [String: JSONValue] = ["plugin": .string(pluginId)]
        if let label { body["label"] = .string(label) }
        if let own { body["private"] = .bool(own) }
        return try await decode(Response.self, "POST", "/v0/plugins/installations", json: .object(body)).installation
    }

    /// Removes an installation with its secrets; one already gone counts as removed.
    public func removePluginInstallation(_ id: String) async throws {
        do { _ = try await send("DELETE", Self.installation(id)) }
        catch AgentClientError.status(404, _, _) {}
    }

    /// Signs an installation in with a fields method. Refused fields throw
    /// `PluginFieldsRefusal`; a server that signs people in throws
    /// `PluginSignInRequired`, whose method goes on from there.
    public func configurePluginInstallation(_ id: String, method: String, values: [String: String]) async throws -> PluginInstallation {
        struct Response: Decodable { var installation: PluginInstallation }
        let body = try JSONEncoder().encode(JSONValue.object(["method": .string(method), "values": .object(values.mapValues(JSONValue.string))]))
        let response = try await transport.request(method: "POST", path: Self.installation(id) + "/configure", credential: token, body: body, headers: [:], category: .query)
        if response.status == 401 { throw AgentClientError.revoked }
        if response.status == 422, let refusal = try? JSONValue.decode(response.body), refusal["code"]?.stringValue == "invalid_fields",
           let fields = refusal["fields"]?.objectValue {
            throw PluginFieldsRefusal(message: refusal["error"]?.stringValue ?? refusal["message"]?.stringValue, fields: fields.compactMapValues(\.stringValue))
        }
        if response.status == 409, let refusal = try? JSONValue.decode(response.body), refusal["code"]?.stringValue == "sign_in_required",
           let method = refusal["method"]?.stringValue {
            throw PluginSignInRequired(method: method)
        }
        let checked = try Self.checked(response)
        do { return try JSONDecoder().decode(Response.self, from: checked.body).installation }
        catch { throw AgentClientError.invalidResponse }
    }

    /// Starts an OAuth sign-in: the provider's page to send the person to.
    /// Only an https page is taken.
    public func connectPluginInstallation(_ id: String, method: String) async throws -> URL {
        struct Response: Decodable { var authorizeUrl: String }
        let answer = try await decode(Response.self, "POST", Self.installation(id) + "/connect", json: .object(["method": .string(method)]))
        guard let url = URL(string: answer.authorizeUrl), url.scheme?.lowercased() == "https", url.host?.isEmpty == false else {
            throw AgentClientError.invalidResponse
        }
        return url
    }

    /// Forgets every secret of an installation, revoked upstream where it can be.
    public func disconnectPluginInstallation(_ id: String) async throws {
        _ = try await send("POST", Self.installation(id) + "/disconnect", json: .object([:]))
    }

    static func installation(_ id: String) -> String { "/v0/plugins/installations/\(escape(id))" }
}
