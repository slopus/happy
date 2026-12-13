import Foundation
import HappyWire

/// A shared HTML app. The older `AgentWire.Space` is the sidebar document.
/// Membership pins a Space to Joined. Only the server can grant access.
public struct SpaceApp: Decodable, Equatable, Sendable {
    public struct Sharing: Decodable, Equatable, Sendable {
        public enum Kind: String, Decodable, Sendable { case server, users }
        public let kind: Kind
        public let userIds: [String]?
    }
    public struct Source: Decodable, Equatable, Sendable {
        public let spaceId: String
        public let version: Int
    }
    public let id: String
    public let type: String
    public let title: String
    public let ownerUserId: String
    public let version: String
    public let publishedVersion: Int?
    public let draftVersion: Int?
    public let joined: Bool?
    /// Present only for a manager and never taken from a chat result.
    public let sharing: Sharing?
    public let forkedFrom: Source?

    var valid: Bool {
        HappyLink.isInstanceID(id) && type == "html" && UUID(uuidString: version) != nil &&
            (publishedVersion ?? 1) > 0 && (draftVersion ?? 1) > 0
    }

    public struct Page: Decodable, Equatable, Sendable {
        public let spaces: [SpaceApp]
        public let nextPageCursor: String?
    }
    public struct Edition: Decodable, Equatable, Sendable {
        public struct Version: Decodable, Equatable, Sendable {
            public let number: Int
            public let title: String
            public let spaceId: String
            public let entryPath: String
            public let files: [AgentWire.ArtifactVersion.File]
        }
        public let space: SpaceApp
        public let version: Version
    }

    public enum Change: Sendable {
        case fork(version: Int)
        case publish, discard
        case shareWithServer, shareWithUsers([String])
    }

    /// Effective access is subject to policy. A previous grant can still
    /// be revoked while Memory is disabled or restricted for this member.
    public struct Memory: Equatable, Sendable {
        public enum Access: String, Decodable, Sendable { case read, write }
        public let access: Access?
        public let maySeekWrite: Bool
        public let canRevoke: Bool
    }

    public struct Opened: Equatable, Sendable {
        public let id: String
        public let title: String
        public let preview: Bool

        var row: Row {
            let key = "open-space:" + id
            var row = Row(id: key, nodeId: key, kind: .space, label: title, mark: .glyph("layers"), targetKind: "openSpace")
            row.openSpace = self
            row.targetId = id
            return row
        }
    }
}

/// One list per connection, independent of membership. Keep the same row
/// across preview/live changes. Revalidation can only replace existing rows.
struct OpenedSpaces: Equatable, Sendable {
    private(set) var items: [SpaceApp.Opened] = []

    mutating func open(_ item: SpaceApp.Opened) {
        guard items.first != item else { return }
        close(item.id)
        items.insert(item, at: 0)
    }

    mutating func close(_ id: String) { items.removeAll { $0.id == id } }

    mutating func reconcile(_ item: SpaceApp.Opened, with space: SpaceApp?) {
        guard let index = items.firstIndex(of: item) else { return }
        guard let space, space.id == item.id, (item.preview ? space.draftVersion : space.publishedVersion) != nil else {
            return close(item.id)
        }
        // A metadata refresh is not an explicit open. Update in place.
        items[index] = .init(id: item.id, title: space.title, preview: item.preview)
    }
}

extension AgentClient {
    /// Check this connection's current bootstrap, including when opening a
    /// historical result or a shared link. No request on an older server.
    func spacePath(_ id: String? = nil) async throws -> String {
        guard try await served()["capabilities"]?["spaces"]?.boolValue == true else { throw BrowserError.unavailable }
        try Task.checkCancellation()
        guard let id else { return "/v0/spaces" }
        guard HappyLink.isInstanceID(id) else { throw AgentClientError.invalidResponse }
        return "/v0/spaces/\(id)"
    }

    public func spaceApps(query: String, joined: Bool, cursor: String? = nil) async throws -> SpaceApp.Page {
        var path = try await spacePath() + "?joined=\(joined)&limit=50"
        if !query.isEmpty { path += "&q=" + Self.escape(query) }
        if let cursor { path += "&pageCursor=" + Self.escape(cursor) }
        let page = try await decode(SpaceApp.Page.self, "GET", path)
        guard page.spaces.allSatisfy(\.valid) else { throw AgentClientError.invalidResponse }
        return page
    }

    private struct SpaceAnswer: Decodable { let space: SpaceApp }

    public func spaceApp(_ id: String) async throws -> SpaceApp {
        let space = try await decode(SpaceAnswer.self, "GET", spacePath(id)).space
        guard space.id == id, space.valid else { throw AgentClientError.invalidResponse }
        return space
    }

    public func spaceEdition(_ id: String, preview: Bool) async throws -> SpaceApp.Edition {
        let path = try await spacePath(id) + "/versions/" + (preview ? "preview" : "latest")
        let edition = try await decode(SpaceApp.Edition.self, "GET", path)
        let space = edition.space, version = edition.version
        guard space.id == id, space.valid, version.spaceId == id,
              version.number == (preview ? space.draftVersion : space.publishedVersion),
              version.entryPath == "index.html", version.files.contains(where: { $0.path == version.entryPath }) else {
            throw AgentClientError.invalidResponse
        }
        return edition
    }

    public func setSpaceJoined(_ id: String, joined: Bool) async throws {
        let path = try await spacePath(id) + (joined ? "/join" : "/leave")
        let answer = try await decode(JSONValue.self, "POST", path, json: .object([:]))
        guard answer["spaceId"]?.stringValue == id, answer["joined"]?.boolValue == joined else { throw AgentClientError.invalidResponse }
    }

    private struct MemoryGrant: Decodable { let access: SpaceApp.Memory.Access }
    private struct MemoryAnswer: Decodable { let grant: MemoryGrant? }
    private struct MemoryPolicy: Decodable {
        let access: SpaceApp.Memory.Access
        let maySeekWrite: Bool
        let grant: MemoryGrant?
    }

    private func spaceMemoryBase(_ id: String, preview: Bool) async throws -> String {
        guard signsIn else { throw BrowserError.forbidden }
        return try await spacePath(id) + (preview ? "/preview" : "")
    }

    /// Only the signed-in credential identifies the member. Never infer a
    /// right to grant writes from a Space role or a stored grant alone.
    public func spaceMemory(_ id: String, preview: Bool) async throws -> SpaceApp.Memory {
        let base = try await spaceMemoryBase(id, preview: preview)
        do {
            let state = try await decode(MemoryPolicy.self, "GET", base + "/api/v1/memory/access")
            let granted = state.grant?.access == .write || state.access == .write
            return .init(access: state.access, maySeekWrite: !granted && state.maySeekWrite, canRevoke: granted)
        } catch AgentClientError.status(403, _, _) {
            try Task.checkCancellation()
            let stored = try await decode(MemoryAnswer.self, "GET", base + "/memory-access")
            return .init(access: nil, maySeekWrite: false, canRevoke: stored.grant?.access == .write)
        }
    }

    /// Grants span versions of just this scope. The management endpoint is
    /// native-only, outside the page's /api/v1/ bridge. DELETE restores the
    /// default read policy, including when Memory is currently unavailable.
    public func setSpaceMemoryWrite(_ id: String, preview: Bool, enabled: Bool) async throws {
        let path = try await spaceMemoryBase(id, preview: preview) + "/memory-access"
        if enabled {
            let answer = try await decode(MemoryAnswer.self, "PUT", path, json: .object(["access": .string("write")]))
            guard answer.grant?.access == .write else { throw AgentClientError.invalidResponse }
        } else {
            let response = try await send("DELETE", path)
            guard response.status == 204 else { throw AgentClientError.invalidResponse }
        }
    }

    /// A mutation uses exactly the revision that was on screen when the
    /// person decided. A conflict must be reviewed before another attempt.
    public func changeSpace(_ space: SpaceApp, _ change: SpaceApp.Change) async throws -> SpaceApp {
        let base = try await spacePath(space.id)
        guard space.valid else { throw AgentClientError.invalidResponse }
        var method = "POST", headers = ["If-Match": space.version]
        let route: String, body: JSONValue
        switch change {
        case .fork(let number):
            guard number > 0 else { throw AgentClientError.invalidResponse }
            route = "/fork"
            headers = [:]
            body = .object(["version": .number(Double(number))])
        case .publish, .discard:
            guard let number = space.draftVersion, space.sharing != nil else { throw AgentClientError.invalidResponse }
            if case .publish = change { route = "/publish" } else { route = "/discard" }
            body = .object(["draftVersion": .number(Double(number))])
        case .shareWithServer, .shareWithUsers:
            guard space.sharing != nil else { throw AgentClientError.invalidResponse }
            method = "PUT"
            route = "/sharing"
            if case .shareWithUsers(let ids) = change {
                body = .object(["kind": .string("users"), "userIds": .array(ids.map(JSONValue.string))])
            } else { body = .object(["kind": .string("server")]) }
        }
        let response = try await send(method, base + route, json: body, headers: headers)
        let next = try JSONDecoder().decode(SpaceAnswer.self, from: response.body).space
        guard next.valid else { throw AgentClientError.invalidResponse }
        if case .fork(let number) = change {
            guard next.id != space.id, next.forkedFrom?.spaceId == space.id, next.forkedFrom?.version == number else { throw AgentClientError.invalidResponse }
        } else if next.id != space.id { throw AgentClientError.invalidResponse }
        return next
    }
}
