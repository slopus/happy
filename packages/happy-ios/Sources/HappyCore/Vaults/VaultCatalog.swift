import Foundation
import HappyWire

/// The vaults of a Happy Cloud server (`GET /v0/vaults`): each one the
/// person may read is listed, and is a sidebar item (`vault:<id>`), a tab
/// and a link target like any other. Only a cluster has them this way; a
/// Happy Agent daemon keeps its own vaults as Surfaces (`SurfaceKinds`).
public enum Vaults {
    /// The health flag of a cluster that serves `/v0/vaults`. Without it
    /// there are no vaults here, and nothing older is asked for them.
    public static let capability = "vaultsApi"
    /// The health flag of a cluster whose other clients open
    /// `happy://vaults/<id>`: only then is one written where others read it.
    public static let linksCapability = "vaultLinks"
    /// Where the list is kept between launches.
    static let resource = "vaults"
    static let itemPrefix = "vault:"
    /// What the same item was called before.
    static let oldItemPrefix = "surface:"

    /// The sidebar item of the vault `id`.
    public static func item(_ id: String) -> String { itemPrefix + id }

    /// `item` under a vault's own name: a cluster's layout, and one kept
    /// from it, may still call it `surface:<id>`.
    static func named(_ item: String) -> String {
        item.hasPrefix(oldItemPrefix) ? itemPrefix + item.dropFirst(oldItemPrefix.count) : item
    }

    /// Whether an event of `type` may have changed which vaults the person
    /// has: `listed`, or their access. A lost vault says nothing itself:
    /// only the policy, the member or the team that took it away does.
    public static func moved(_ type: String) -> Bool {
        listed(type) || type == "policies.changed" || type == "member.updated" || type.hasPrefix("team.")
    }

    /// Whether an event of `type` may have changed which vaults there are,
    /// what they are called or who may read them: any `vault.*` but those
    /// about what a vault holds.
    public static func listed(_ type: String) -> Bool {
        type.hasPrefix("vault.") && !["vault.file.", "vault.folder.", "vault.version."].contains(where: type.hasPrefix)
    }
}

extension AgentWire {
    /// One vault as a cluster lists it.
    public struct Vault: Codable, Equatable, Sendable {
        public var id: String
        public var name: String
        public var slug: String?
        /// Its picture's ThumbHash, read at `/v0/vaults/<id>/image`; nil while it has none.
        public var image: Avatar?
        /// What the person may do in it, and whether it is the Policy vault (`VaultAccess`).
        public var access: String?
        public var policyVault: Bool?
        public var updatedAt: Double?

        public init(id: String, name: String, slug: String? = nil, image: Avatar? = nil, access: String? = nil, policyVault: Bool? = nil, updatedAt: Double? = nil) {
            self.id = id
            self.name = name
            self.slug = slug
            self.image = image
            self.access = access
            self.policyVault = policyVault
            self.updatedAt = updatedAt
        }

        enum CodingKeys: String, CodingKey { case id, name, slug, image, access, policyVault, updatedAt }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            id = try container.decode(String.self, forKey: .id)
            name = try container.decode(String.self, forKey: .name)
            slug = try? container.decodeIfPresent(String.self, forKey: .slug)
            // A picture it can't read is none, never a lost vault.
            image = try? container.decodeIfPresent(Avatar.self, forKey: .image)
            access = try? container.decodeIfPresent(String.self, forKey: .access)
            policyVault = try? container.decodeIfPresent(Bool.self, forKey: .policyVault)
            updatedAt = try? container.decodeIfPresent(Double.self, forKey: .updatedAt)
        }

        /// The vault as the screens both kinds of server share take one.
        public var record: Surface {
            Surface(id: id, type: "vault", name: name, access: access, policyVault: policyVault, updatedAt: updatedAt)
        }

        /// A list as kept or sent, without what can't be read.
        static func list(_ value: JSONValue?) -> [Vault]? {
            guard let list = value?.arrayValue else { return nil }
            return list.compactMap { value in
                (try? JSONEncoder().encode(value)).flatMap { try? JSONDecoder().decode(Vault.self, from: $0) }
            }
        }
    }
}

/// The IDs `GET /v0/vaults` last listed: what may be named `vault:<id>` to the server.
final class ListedVaults: @unchecked Sendable {
    private let lock = NSLock()
    private var ids: Set<String> = []

    func take(_ list: [AgentWire.Vault]) { lock.withLock { ids = Set(list.map(\.id)) } }
    func add(_ id: String) { lock.withLock { _ = ids.insert(id) } }
    func contains(_ id: String) -> Bool { lock.withLock { ids.contains(id) } }
}

extension AgentClient {
    private func says(_ capability: String) -> Bool {
        cluster && servedHealth.said?["capabilities"]?[capability]?.boolValue == true
    }

    /// Whether this cluster serves vaults, as its health last said.
    public var servesVaults: Bool { says(Vaults.capability) }

    /// Whether `happy://vaults/<id>` may be written where others read it.
    public var writesVaultLinks: Bool { says(Vaults.linksCapability) }

    /// Every vault the person may read; nil from a cluster without them.
    public func vaults() async throws -> [AgentWire.Vault]? {
        guard cluster, try await health().capabilities?.vaultsApi == true else { return nil }
        let answer = try await decode(JSONValue.self, "GET", "/v0/vaults")
        guard let list = AgentWire.Vault.list(answer["vaults"]) else { throw AgentClientError.invalidResponse }
        listedVaults.take(list)
        return list
    }

    /// Renames a vault for everyone who has it.
    public func renameVault(_ vaultId: String, name: String, mutationId: String = ClientID.make()) async throws {
        guard cluster else { return try await renameSurface(vaultId, name: name, mutationId: mutationId) }
        _ = try await send("PATCH", "/v0/vaults/\(Self.escape(vaultId))", json: .object(["name": .string(name), "mutationId": .string(mutationId)]))
    }

    /// A cluster's vaults, or a Happy Agent's Surfaces: what search, links
    /// and the Files page name; nil where there are none to list.
    public func catalog() async throws -> [AgentWire.Surface]? {
        cluster ? try await vaults()?.map(\.record) : try await surfaces()
    }

    /// `body` naming each vault as the server takes it: `vault:<id>` once
    /// it lists that vault. Anything else kept under that name (a shortcut
    /// an older app placed), and every one on a cluster without the vault
    /// routes, goes by the name it always had, which the server still takes.
    func namingItems(_ body: JSONValue) -> JSONValue {
        guard cluster, case .object(var fields) = body else { return body }
        func named(_ value: JSONValue) -> JSONValue {
            guard let item = value.stringValue, item.hasPrefix(Vaults.itemPrefix) else { return value }
            let id = String(item.dropFirst(Vaults.itemPrefix.count))
            return listedVaults.contains(id) ? value : .string(Vaults.oldItemPrefix + id)
        }
        for key in ["item", "afterItem"] { if let value = fields[key] { fields[key] = named(value) } }
        if let items = fields["items"]?.arrayValue { fields["items"] = .array(items.map(named)) }
        return .object(fields)
    }
}
