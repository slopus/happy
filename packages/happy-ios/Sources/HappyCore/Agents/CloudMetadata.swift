import Foundation
import HappyWire

/// Only the metadata displayed in settings. This does not decode or fetch secret values.
public struct CloudSecretMetadata: Decodable, Sendable {
    public let id: String
    public let name: String
    public let description: String?
    public let owner: String?
    /// What a change names in `If-Match`.
    public let version: String?

    public init(id: String, name: String, description: String? = nil, owner: String? = nil, version: String? = nil) {
        self.id = id
        self.name = name
        self.description = description
        self.owner = owner
        self.version = version
    }

    /// `team` for the server's (which a newer cluster may call `server`),
    /// `me`, `agent`, or nil for an owner the phone doesn't know.
    public var group: String? {
        switch owner {
        case "team", "server": "team"
        case "me", "agent": owner
        default: nil
        }
    }

    /// The owner it would move to, `team` or `me`, where `permissions` let
    /// the person: to the server's takes `secrets.manage`; back to their
    /// own, that and `secrets.own`. An agent's secret stays the agent's.
    public func move(_ permissions: Permissions?) -> GenUIClusterSecretPrefill.Owner? {
        guard let permissions, version != nil else { return nil }
        switch group {
        case "me": return permissions.allows(.secretsManage) ? .team : nil
        case "team": return permissions.allows(.secretsManage) && permissions.allows(.secretsOwn) ? .me : nil
        default: return nil
        }
    }
}

extension AgentClient {
    public func cloudSecretMetadata() async throws -> [CloudSecretMetadata] {
        struct Page: Decodable {
            let secrets: [Lossy<CloudSecretMetadata>]
            let nextCursor: String?
        }
        let path = "/v0/cluster/secrets?limit=100"
        var secrets: [CloudSecretMetadata] = []
        var cursor: String?
        var cursors: Set<String> = []
        repeat {
            try Task.checkCancellation()
            let page = try await decode(Page.self, "GET", path + (cursor.map { "&cursor=\(Self.escape($0))" } ?? ""))
            secrets.append(contentsOf: page.secrets.compactMap(\.value))
            cursor = page.nextCursor
            if let cursor, !cursors.insert(cursor).inserted { throw AgentClientError.invalidResponse }
        } while cursor != nil
        return secrets
    }

    /// Gives `secret` to `owner`, keeping its values (`PATCH
    /// /v0/cluster/secrets/:id` with only `owner`, `If-Match` its version).
    /// A refusal is the server's `AgentClientError.status`, its words in
    /// `message`.
    public func moveCloudSecret(_ secret: CloudSecretMetadata, to owner: GenUIClusterSecretPrefill.Owner) async throws -> CloudSecretMetadata {
        struct Answer: Decodable { let secret: Lossy<CloudSecretMetadata>? }
        let body: JSONValue = .object(["owner": .string(owner.rawValue), "mutationId": .string(ClientID.make())])
        let response = try await send("PATCH", "/v0/cluster/secrets/\(Self.escape(secret.id))", json: body,
                                      headers: secret.version.map { ["If-Match": $0] } ?? [:])
        let moved = (try? JSONDecoder().decode(Answer.self, from: response.body))?.secret?.value
        return moved ?? CloudSecretMetadata(id: secret.id, name: secret.name, description: secret.description, owner: owner.rawValue, version: nil)
    }
}
