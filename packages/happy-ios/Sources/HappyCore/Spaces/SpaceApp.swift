import Foundation
import HappyWire

/// A shared HTML app. The older `AgentWire.Space` is the sidebar document.
/// Membership pins a Space to Joined. Only the server can grant access.
public struct SpaceApp: Decodable, Equatable, Sendable {
    /// Cluster broadcasts policy, role and team changes as policies.changed.
    /// Keep the more specific membership events for servers that send them.
    public static let refreshEvents = ["spaces.changed", "policies.changed", "team.", "role.", "member.", AccountFeatures.updated]

    /// Signed-in transport has already tried renewing a refused token.
    /// Unreachable servers and malformed responses don't establish a loss of access.
    public static func lostAccess(_ error: Error) -> Bool {
        switch error {
        case AgentClientError.revoked, BrowserError.forbidden: true
        case AgentClientError.status(let status, _, _), BrowserError.upstream(let status): [401, 403, 404, 410].contains(status)
        default: false
        }
    }

    public static func retryDelay(_ attempt: Int) -> Duration {
        .seconds(AgentConnections.retryDelay(attempt))
    }

    /// A transport failure may clear on its own. An app this client can't
    /// interpret needs a new edition or a newer client before it can run.
    public static func shouldRetry(_ error: Error) -> Bool {
        switch error {
        case AgentClientError.revoked, AgentClientError.invalidResponse, is DecodingError,
             BrowserError.malformed, BrowserError.forbidden, BrowserError.tooLarge: false
        case AgentClientError.status(let code, _, _), BrowserError.upstream(let code):
            code >= 500 || [408, 425, 429].contains(code)
        default: true
        }
    }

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
    /// The person may share it with people (`POST /v0/shares`): its owner
    /// or a manager. Missing, from an older server, is no.
    public let canShare: Bool?
    /// Its own icon (`capabilities.entityAvatars`); nil for none, and from
    /// an older server.
    public var avatar: AgentWire.Avatar? = nil
    /// The reader may change its name and avatar (`capabilities.entityCanEdit`).
    public var canEdit: Bool? = nil

    /// What it wears in place of the Spaces glyph: its own picture.
    public var icon: Row.Mark? { AgentWire.Avatar.icon(avatar, path: EntityIconTarget.space(id).path) }

    /// Whether the reader may change it where the server doesn't say
    /// (`canEdit`): its managers alone read who it is shared with.
    public var managed: Bool { canEdit ?? (sharing != nil) }

    var valid: Bool {
        HappyLink.isInstanceID(id) && type == "html" && UUID(uuidString: version) != nil &&
            (publishedVersion ?? 1) > 0 && (draftVersion ?? 1) > 0
    }

    public struct Page: Decodable, Equatable, Sendable {
        public let spaces: [SpaceApp]
        public let nextPageCursor: String?

        /// Only a listing tolerates an unsupported or malformed app. An
        /// individual read, edition or mutation must always validate in full.
        private struct Entry: Decodable {
            let space: SpaceApp?
            init(from decoder: Decoder) { space = try? SpaceApp(from: decoder) }
        }
        private enum CodingKeys: CodingKey { case spaces, nextPageCursor }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            spaces = try container.decode([Entry].self, forKey: .spaces).compactMap(\.space).filter(\.valid)
            nextPageCursor = try container.decodeIfPresent(String.self, forKey: .nextPageCursor)
        }
    }

    /// A single search and membership filter. A new snapshot is read back
    /// through the same depth, following its own cursors from the beginning.
    public struct Pages: Sendable {
        public fileprivate(set) var items: [SpaceApp] = []
        public fileprivate(set) var cursor: String?
        public fileprivate(set) var count = 0
        fileprivate var visited = Set<String>()
        public init() {}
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
        /// The Space's own icon, as its last read said.
        public var icon: Row.Mark? = nil
        /// The reader may rename it and change its icon, as its last read said.
        public var editable = false

        var row: Row {
            let key = "open-space:" + id
            var row = Row(id: key, nodeId: key, kind: .space, label: title, mark: icon ?? .glyph("layers"), targetKind: "openSpace")
            row.openSpace = self
            row.targetId = id
            return row
        }
    }
}

/// One list per connection, independent of membership. Keep the same row
/// across preview/live changes. An open viewer can recover its place after
/// losing access. Removing the shortcut also removes that right to restore.
struct OpenedSpaces: Equatable, Sendable {
    private struct Slot: Equatable, Sendable {
        let id: String
        var viewer: UUID?
        var item: SpaceApp.Opened?
    }
    private var slots: [Slot] = []
    var items: [SpaceApp.Opened] { slots.compactMap(\.item) }

    mutating func open(_ item: SpaceApp.Opened, viewer: UUID? = nil) {
        let slot = Slot(id: item.id, viewer: viewer, item: item)
        guard slots.first != slot else { return }
        close(item.id)
        slots.insert(slot, at: 0)
    }

    mutating func close(_ id: String) { slots.removeAll { $0.id == id } }

    /// Keep only a title-free place for a viewer still on screen. Recovery
    /// requires a fresh authorized edition from this same connection.
    mutating func lostCapability() {
        slots.removeAll { $0.viewer == nil }
        for index in slots.indices { slots[index].item = nil }
    }

    mutating func restore(_ item: SpaceApp.Opened, viewer: UUID) {
        // The shortcut may have become live when a previous draft ended.
        // This same preview viewer has now read a new draft successfully.
        guard let index = slots.firstIndex(where: { $0.id == item.id && $0.viewer == viewer }) else { return }
        slots[index].item = item
    }

    mutating func endViewing(_ viewer: UUID) {
        guard let index = slots.firstIndex(where: { $0.viewer == viewer }) else { return }
        if slots[index].item == nil { slots.remove(at: index) }
        else { slots[index].viewer = nil }
    }

    mutating func reconcile(_ item: SpaceApp.Opened, with space: SpaceApp?) {
        guard let index = slots.firstIndex(where: { $0.item == item }) else { return }
        // Publish and discard both clear the draft. Only the shortcut may
        // retarget an authorized live edition, in its original position.
        let preview = item.preview && space?.draftVersion != nil
        guard let space, space.id == item.id, preview || space.publishedVersion != nil else {
            if slots[index].viewer != nil { slots[index].item = nil }
            else { slots.remove(at: index) }
            return
        }
        slots[index].item = .init(id: item.id, title: space.title, preview: preview, icon: space.icon, editable: space.managed)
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
        return try await decode(SpaceApp.Page.self, "GET", path)
    }

    public func spacePages(query: String, joined: Bool, through count: Int, startingWith pages: SpaceApp.Pages = .init()) async throws -> SpaceApp.Pages {
        var result = pages
        while result.count < count, result.count == 0 || result.cursor != nil {
            try Task.checkCancellation()
            let page = try await spaceApps(query: query, joined: joined, cursor: result.cursor)
            result.items.append(contentsOf: page.spaces)
            result.count += 1
            if let cursor = page.nextPageCursor, !cursor.isEmpty, result.visited.insert(cursor).inserted {
                result.cursor = cursor
            } else { result.cursor = nil }
        }
        return result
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
