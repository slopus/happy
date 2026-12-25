import Foundation

/// `GET /v0/permissions` on a Happy Cloud server: what the person's teams
/// let them do (happy-cluster docs/teams.md). Only `granted` decides
/// anything; whether they are an owner and which teams they are in are
/// shown at most, and an owner is granted everything anyway. It is read
/// again on every reconnect, on `team.*` and `member.*`, and on `role.*`
/// from a server before teams.
public struct Permissions: Decodable, Equatable, Sendable {
    public var owner: Bool
    /// Every team they are in, `members` and nested ones included.
    public var teams: [String]
    public var granted: Set<String>
    /// Every permission the server has (`permissions`, its catalog),
    /// granted or not: what it serves. Empty where it doesn't say.
    public var known: Set<String>

    public init(owner: Bool = false, teams: [String] = [], granted: Set<String>, known: Set<String> = []) {
        self.owner = owner
        self.teams = teams
        self.granted = granted
        self.known = known
    }

    enum CodingKeys: String, CodingKey { case owner, teams, role, granted, permissions }
    private struct Known: Decodable { var id: String }

    /// A server from before teams says only `role`: `owner` is an owner.
    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let role = (try? container.decodeIfPresent(String.self, forKey: .role)) ?? nil
        owner = ((try? container.decodeIfPresent(Bool.self, forKey: .owner)) ?? nil) ?? (role == "owner")
        teams = ((try? container.decodeIfPresent([Lossy<String>].self, forKey: .teams)) ?? nil)?.compactMap(\.value) ?? []
        granted = Set(try container.decode([String].self, forKey: .granted))
        known = Set(((try? container.decodeIfPresent([Lossy<Known>].self, forKey: .permissions)) ?? []).compactMap(\.value?.id))
    }

    public func allows(_ permission: Permission) -> Bool { granted.contains(permission.rawValue) }

    /// Whether the server has `permission` at all, for anyone.
    public func knows(_ permission: Permission) -> Bool { known.contains(permission.rawValue) }

    /// The ones the phone has a control for.
    public enum Permission: String, Sendable {
        /// Surfaces, vault files, artifacts, bots, tasks, messages to agents.
        case contentWrite = "content.write"
        case projectsManage = "projects.manage"
        /// Every bot's definition, and naming the Chief of Staff.
        case botsManage = "bots.manage"
        /// The server's own settings, its name among them.
        case configManage = "config.manage"
        /// The server's inference providers; the person's own take `providers.own`.
        case providersManage = "providers.manage"
        case providersOwn = "providers.own"
        /// Everyone's usage on the server; without it, Usage is one's own.
        case usageViewServer = "usage.view_server"
        /// Reading and joining machines, and adding a private one of one's own.
        case computeUse = "compute.use"
        /// Adding a machine in any mode, freeing a held one, and its host facts.
        case poolsManage = "pools.manage"
        /// The server's instructions and security policy (`PolicyDocument`).
        case policyEdit = "policy.edit"
        /// Making, renaming and deleting teams, and who is in them.
        case teamsManage = "teams.manage"
        /// Invites, taking people off the server; an owner also gives and
        /// takes the owner flag.
        case membersManage = "members.manage"
        case messagingChannelsCreate = "messaging.channels.create"
        /// The server's secrets: adding one, and moving one to or from it.
        case secretsManage = "secrets.manage"
        /// The team's payments account: its credit, and paying for more.
        case paymentsManage = "payments.manage"
        /// Secrets of one's own.
        case secretsOwn = "secrets.own"
    }

    /// Whose cloud secrets the person may add: their own, the server's.
    public var secretOwners: [GenUIClusterSecretPrefill.Owner] {
        [allows(.secretsOwn) ? .me : nil, allows(.secretsManage) ? .team : nil].compactMap { $0 }
    }

    public static let refreshEvents = ["team.", "member.updated", "member.removed", "role."]
}

/// What a connection lets the person do. A computer, or a server that is
/// not Happy Cloud, gates nothing, as before roles. A cloud server gates
/// everything until its permissions are read, and keeps it gated if the
/// read fails: a control is never shown only to be refused.
public enum RoleGate: Equatable, Sendable {
    case open
    case cloud(Permissions?)

    public func allows(_ permission: Permissions.Permission) -> Bool {
        switch self {
        case .open: true
        case .cloud(let permissions): permissions?.allows(permission) ?? false
        }
    }

    /// Writing in a conversation: `content.write`. Each person's Chief of
    /// Staff conversation is their own, which they write to as to any;
    /// asking it for an admin's work (renaming it, the server's agent's
    /// name or picture) takes `bots.manage` too.
    public func allowsSending(toChiefOfStaff: Bool) -> Bool {
        allows(.contentWrite) && (!toChiefOfStaff || allows(.botsManage))
    }
}

extension AgentClient {
    public func permissions() async throws -> Permissions {
        try await decode(Permissions.self, "GET", "/v0/permissions")
    }
}

extension AgentClientError {
    /// A route a Happy Cloud server's role table refuses: `403`, code
    /// `forbidden`, "This needs the <id> permission." A computer's own
    /// `403 forbidden` ("Only the owner can archive this task.") says
    /// something worth reading, so it isn't one.
    public var isForbidden: Bool {
        guard case .status(403, "forbidden", let message?) = self else { return false }
        return message.hasPrefix("This needs the ") && message.hasSuffix(" permission.")
    }
}

/// What the person may do in one vault on a Happy Cloud server, as its
/// Surface says (`access`, `policyVault`). A server that doesn't say, an
/// older one or a computer, leaves it writable. The access rules
/// themselves (`accessPolicy`) are not read: the phone doesn't edit them.
public struct VaultAccess: Equatable, Sendable {
    public enum Level: String, Sendable { case none, read, write }
    public var level: Level
    public var policyVault: Bool

    public init(level: Level = .write, policyVault: Bool = false) {
        self.level = level
        self.policyVault = policyVault
    }

    public init(access: String?, policyVault: Bool?) {
        self.init(level: access.flatMap(Level.init(rawValue:)) ?? .write, policyVault: policyVault ?? false)
    }

    /// Listed but closed to the person: its name only, and a lock.
    public var isLocked: Bool { level == .none }

    /// Files can be added, changed, moved and restored: write access, and
    /// a role that may write content.
    public func canWrite(_ gate: RoleGate) -> Bool { level == .write && gate.allows(.contentWrite) }

    /// The retention edit: never on the Policy vault, whose retention is fixed.
    public func canEditSettings(_ gate: RoleGate) -> Bool { canWrite(gate) && !policyVault }

    /// The Policy vault's two folders at its root and the document in each,
    /// which the server never lets be moved, renamed or deleted. Known by
    /// name and place: they have no other mark. `parent` is the folder
    /// holding `entry`, nil at the root; where that isn't known (a file
    /// opened from search), a document of either name is taken as one.
    public func isProtected(_ entry: VaultEntry, in parent: VaultEntry?, parentKnown: Bool = true) -> Bool {
        guard policyVault else { return false }
        if entry.isFolder { return entry.parentId == nil && Self.protectedFiles[entry.name] != nil }
        guard parentKnown else { return Self.protectedFiles.values.contains(entry.name) }
        guard let parent, parent.parentId == nil, parent.id == entry.parentId else { return false }
        return Self.protectedFiles[parent.name] == entry.name
    }

    static let protectedFiles = ["Global": "AGENTS.md", "Security": "SECURITY.md"]
}
