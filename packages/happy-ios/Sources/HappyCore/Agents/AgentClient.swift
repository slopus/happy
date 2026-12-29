import Foundation
import HappyWire

/// A refused or failed Happy Agent request.
public enum AgentClientError: Error, Equatable, Sendable {
    /// The daemon answered with an error status; `code` is its error code.
    case status(Int, code: String?, message: String?)
    case retryAfter(Int, until: Date)
    /// The device was unpaired.
    case revoked
    /// An answer that could not be read.
    case invalidResponse

    public var status: Int? {
        if case .status(let status, _, _) = self { return status }
        if case .retryAfter(let status, _) = self { return status }
        return nil
    }

    /// What a workspaceless server would answer a project or workspace
    /// route, said without asking it (`AgentClient.workspaceless`).
    public static let noWorkspaces = AgentClientError.status(404, code: "no_workspaces", message: nil)
}

/// The Happy Agent API over one paired device's private tunnel. Every route is
/// one a device token may use (happy-agent `API.md`, "Mobile connector").
public final class AgentClient: Sendable {
    let transport: any AgentTransport
    let token: String
    /// A team server signed in to: refused, it wants signing in again,
    /// not pairing.
    public let signsIn: Bool
    /// A Happy Cloud server (`HappyCloud.isCloud`), whose vaults are
    /// `/v0/vaults`; false for a Happy Agent daemon, one signed in to
    /// included, whose vaults are Surfaces.
    public let cluster: Bool
    /// The vaults it listed last.
    let listedVaults = ListedVaults()
    let eventLiveness: EventLiveness
    /// A server signed in to (Happy Cloud, a team server) has no projects
    /// or workspaces (happy-cluster 879dff0ad): nothing under `/v0/projects`
    /// or `/v0/workspaces` is asked of it. A conversation there is a bot or
    /// a task, and its files and network are its agent's.
    public var workspaceless: Bool { signsIn }
    /// How the artifact pages read through it ask to be shown.
    public let pageModes = ArtifactPageModes()
    /// Whether the computer takes this device's environment, and what it was last told.
    public let environment: UserEnvironmentReports
    /// Whether the computer was lately found without attachments.
    public let attachmentSupport = AttachmentSupport()
    /// What the computer serves, as its account's bootstrap says.
    let servedHealth: ServedHealth
    /// Chat history reads on their way: what waits for home waits for them
    /// (`SyncEngine`'s P2 stages, a picture's bytes).
    public let chatReads = ChatReads()
    /// Routes of a feature the person turned off for their account.
    public let featureRefusals = FeatureRefusals()
    /// Stickers the server no longer lets this member send.
    public let stickerRefusals = StickerRefusals()
    /// Gen UI `plugin` and `handbook_apply` elements' submissions: one each, under the same IDs.
    public let actionSubmissions = GenUIActionSubmissions()
    /// Gen UI forms' answers: one each, under the same ID on every try.
    public let formSubmissions = GenUIFormSubmissions()
    /// The agents whose delivered notifications go: the person wrote there.
    public let pushClears = CloudPushClears()
    /// The link previews pages of messages carried.
    public let carriedLinkPreviews = CarriedLinkPreviews()

    /// `clientId` names the process whose tools the server may call
    /// (`ClientIdTransport`): the app's own clients have it, the share
    /// extension, which registers none, doesn't. `device` reads this
    /// device's id, for a message sent before its environment is told.
    init(transport: any AgentTransport, token: String, signsIn: Bool = false, cluster: Bool = false, eventLiveness: EventLiveness = .standard, clientId: String? = nil,
         device: (@Sendable () -> String?)? = nil) {
        self.eventLiveness = eventLiveness
        let servedHealth = ServedHealth()
        self.servedHealth = servedHealth
        environment = UserEnvironmentReports(health: servedHealth, device: device)
        self.transport = clientId.map { ClientIdTransport(base: transport, clientId: $0, health: servedHealth) } ?? transport
        self.token = token
        self.signsIn = signsIn
        self.cluster = cluster
    }

    public func close() async { await transport.close() }
    /// Back from the background: see `AgentTransport.resumed`.
    public func resumed() async { await transport.resumed() }
    public func warm(_ count: Int) async { await transport.warm(count) }

    // MARK: Requests

    #if DEBUG
    /// `V2_SLOW_WRITES` seconds before every write, for a test that
    /// watches what shows before the computer answers.
    private static let slowWrites = ProcessInfo.processInfo.environment["HAPPY_SLOW_WRITES"].flatMap(Double.init)
    #endif

    /// Opt in only where Cluster may return messages. Older servers keep sending inline data.
    private static func messageHeaders(_ path: String, _ headers: [String: String]) -> [String: String] {
        let route = path.prefix { $0 != "?" }
        let agent = route.hasPrefix("/v0/agents/") && (route.hasSuffix("/bootstrap") || route.hasSuffix("/send") ||
            route.hasSuffix("/messages") || route.contains("/messages/"))
        guard agent || route.hasPrefix("/v0/bootstrap/") || route == "/v0/events" || route.hasPrefix("/v0/events/") else { return headers }
        var result = headers
        result["X-Happy-Image-Refs"] = "1"
        return result
    }

    /// `raw` is sent as is, in place of `json` (an upload's bytes).
    /// `sent` hears the body's bytes as they are written.
    func send(_ method: String, _ path: String, json: JSONValue? = nil, raw: Data? = nil, headers: [String: String] = [:], category: RequestCategory = .query,
              sent: (@Sendable (Int) -> Void)? = nil) async throws -> HTTP1Response {
        #if DEBUG
        if method != "GET", let slow = Self.slowWrites { try await Task.sleep(for: .seconds(slow)) }
        #endif
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.withoutEscapingSlashes]
        let body = try raw ?? json.map { try encoder.encode($0) }
        let headers = Self.messageHeaders(path, headers)
        let response: HTTP1Response
        if let sent, let body, headers.isEmpty {
            // An upload whose progress is heard.
            response = try await transport.send(method: method, path: path, credential: token, body: body, category: category, sent: sent)
            if response.status == 401 { throw AgentClientError.revoked }
            featureRefusals.heard(response)
            return try Self.checked(response)
        }
        if let sent, let body {
            response = try await transport.send(method: method, path: path, credential: token, body: body, headers: headers, category: category, sent: sent)
        } else {
            response = try await transport.request(method: method, path: path, credential: token, body: body, headers: headers, category: category)
        }
        if response.status == 401 { throw AgentClientError.revoked }
        featureRefusals.heard(response)
        return try Self.checked(response)
    }

    static func retryDeadline(_ header: String, now: Date = Date()) -> Date? {
        let value = header.trimmingCharacters(in: .whitespacesAndNewlines)
        if let seconds = UInt(value) { return now.addingTimeInterval(Double(min(seconds, 86_400))) }
        let date = DateFormatter()
        date.locale = Locale(identifier: "en_US_POSIX")
        date.timeZone = TimeZone(secondsFromGMT: 0)
        date.dateFormat = "EEE, dd MMM yyyy HH:mm:ss zzz"
        guard let deadline = date.date(from: value), deadline > now else { return nil }
        return min(deadline, now.addingTimeInterval(86_400))
    }

    static func checked(_ response: HTTP1Response) throws -> HTTP1Response {
        guard (200..<300).contains(response.status) || response.status == 304 || response.status == 206 else {
            if response.status == 408 || response.status == 429,
               let value = response.headers.first(where: { $0.key.lowercased() == "retry-after" })?.value,
               let deadline = retryDeadline(value) {
                throw AgentClientError.retryAfter(response.status, until: deadline)
            }
            // Flat (`{error, code}`) or nested (`{error: {code, message}}`).
            let failure = try? JSONValue.decode(response.body)
            let nested = failure?["error"]?.objectValue
            throw AgentClientError.status(response.status, code: failure?["code"]?.stringValue ?? nested?["code"]?.stringValue,
                                          message: failure?["error"]?.stringValue ?? nested?["message"]?.stringValue)
        }
        return response
    }

    func decode<T: Decodable>(_ type: T.Type, _ method: String, _ path: String, json: JSONValue? = nil) async throws -> T {
        let response = try await send(method, path, json: json)
        if T.self == JSONValue.self {
            guard let value = try? JSONValue.decode(response.body) as? T else { throw AgentClientError.invalidResponse }
            return value
        }
        do { return try JSONDecoder().decode(T.self, from: response.body) }
        catch { throw AgentClientError.invalidResponse }
    }

    // MARK: Health and settings

    public func health() async throws -> AgentWire.Health {
        let value = try await served()
        let capabilities = value["capabilities"].flatMap { try? JSONDecoder().decode(AgentWire.Health.Capabilities.self, from: JSONEncoder().encode($0)) }
        return AgentWire.Health(ready: value["ready"]?.boolValue ?? true, capabilities: capabilities)
    }

    /// `GET /v0/health`'s answer. An engine's client takes it from the
    /// engine's bootstrap (`ServedHealth`) and never asks for it.
    func served() async throws -> JSONValue {
        try await servedHealth.value { try await self.decode(JSONValue.self, "GET", "/v0/health") }
    }

    /// Tells the computer this device's environment (`PUT /v0/environment`),
    /// when its health says it takes one and it changed since it was last
    /// told. Health is asked until it says yes: a computer updated while
    /// the app runs starts taking reports. A 404 is a computer that doesn't.
    /// `again` tells it though nothing changed: the server lost it.
    public func reportEnvironment(_ environment: UserEnvironment, deviceId: String, again: Bool = false) async throws {
        if self.environment.takesReports != true {
            let takes = try await health().capabilities?.userEnvironment == true
            self.environment.serves(takes, deviceId: deviceId)
            guard takes else { return }
        }
        guard again || !self.environment.told(environment) else { return }
        do { _ = try await send("PUT", "/v0/environment", json: environment.report(deviceId: deviceId)) }
        catch AgentClientError.status(404, _, _) {
            self.environment.serves(false, deviceId: deviceId)
            return
        }
        self.environment.remember(environment)
    }

    public func userSetting(_ key: String) async throws -> JSONValue? {
        struct Response: Decodable { let setting: AgentWire.Setting }
        do { return try await decode(Response.self, "GET", "/v0/user-settings/\(Self.escape(key))").setting.value }
        catch AgentClientError.status(404, _, _) { return nil }
    }

    public func setUserSetting(_ key: String, _ value: JSONValue) async throws {
        _ = try await send("PUT", "/v0/user-settings/\(Self.escape(key))", json: .object(["value": value]))
    }

    // MARK: Spaces

    public func sidebar(widgets: Bool) async throws -> AgentWire.SidebarResponse {
        try await decode(AgentWire.SidebarResponse.self, "GET", widgets ? "/v0/spaces/sidebar?widgets=true" : "/v0/spaces/sidebar")
    }

    public func applySidebarOperations(mutationId: String, baseVersion: Int, operations: [SpaceSidebarOperation]) async throws -> AgentWire.OperationsResponse {
        let json: JSONValue = .object([
            "mutationId": .string(mutationId), "baseVersion": .number(Double(baseVersion)),
            "operations": .array(operations.map(\.json)),
        ])
        let value = try await decode(JSONValue.self, "POST", "/v0/spaces/sidebar/operations", json: json)
        guard let artifactId = value["artifactId"]?.stringValue, let version = value["version"]?.numberValue,
              let html = value["html"]?.stringValue else { throw AgentClientError.invalidResponse }
        let operations = try (value["operations"]?.arrayValue ?? []).map {
            guard let operation = SpaceSidebarOperation(json: $0) else { throw AgentClientError.invalidResponse }
            return operation
        }
        return AgentWire.OperationsResponse(artifactId: artifactId, version: Int(version), html: html, operations: operations)
    }

    public func reportAttention(_ state: String) async throws {
        _ = try await send("POST", "/v0/spaces/attention", json: .object(["state": .string(state)]))
    }

    public func tidy(mutationId: String) async throws {
        _ = try await send("POST", "/v0/spaces/tidy", json: .object(["mutationId": .string(mutationId)]))
    }

    // MARK: Bots and tasks

    /// Every bot as sent, so its embedded agent can be normalized.
    public func bots() async throws -> [JSONValue] {
        try await decode(JSONValue.self, "GET", "/v0/bots")["bots"]?.arrayValue ?? []
    }

    /// Makes a task the person owns and joins (`POST /v0/tasks`), named by
    /// this phone; the same `id` again answers the same task. Unnamed, it is
    /// "New Task" until its first message names it, as desktop's blank
    /// name does. Its conversation's ID, as the computer gives it.
    /// `draft` makes it private to the person and leaves its agent unstarted
    /// until its first message (`capabilities.taskDrafts`).
    /// `isPrivate` makes it the person's alone for good, and
    /// `selfDestructAfterMs` deletes it that long after it is made
    /// (`capabilities.privateTasks`).
    public func createTask(_ identity: Identity, mutationId: String, name: String? = nil, draft: Bool = false, isPrivate: Bool = false, selfDestructAfterMs: Double? = nil) async throws -> String {
        try await makeTask(identity, mutationId: mutationId, name: name, draft: draft, isPrivate: isPrivate, selfDestructAfterMs: selfDestructAfterMs).agentId
    }

    /// `createTask`, with content of `about`'s kind from the start
    /// (`ServerDocument`); the task and its conversation as the computer
    /// answers them, which for a draft may be an empty one it already had.
    func makeTask(_ identity: Identity, mutationId: String, name: String? = nil, draft: Bool = false, isPrivate: Bool = false, selfDestructAfterMs: Double? = nil, about: ServerDocument.Kind? = nil) async throws -> (taskId: String, agentId: String) {
        var body = creation(identity, mutationId: mutationId, name: name)
        if case .object(var fields) = body {
            if draft { fields["draft"] = .bool(true) }
            if let about { fields["about"] = .object(["kind": .string(about.wire)]) }
            if isPrivate {
                fields["private"] = .bool(true)
                if let selfDestructAfterMs { fields["selfDestructAfterMs"] = .number(selfDestructAfterMs) }
            }
            body = .object(fields)
        }
        let answer = try await decode(JSONValue.self, "POST", "/v0/tasks", json: body)
        guard let agentId = answer["task"]?["agent"]?["id"]?.stringValue else { throw AgentClientError.invalidResponse }
        return (answer["task"]?["id"]?.stringValue ?? identity.taskId, agentId)
    }

    /// Makes a document or todo list: a task with content, unnamed, which
    /// the server names once there is something to name it from. Where it
    /// keeps drafts it is one, its creator's alone until its first title,
    /// content or message. The same names again answer the same one; its
    /// own answer stands over the names given.
    public func makeDocument(_ kind: ServerDocument.Kind, _ identity: Identity, mutationId: String) async throws -> (taskId: String, ref: ServerDocument.Ref) {
        let made = try await makeTask(identity, mutationId: mutationId, draft: await servesTaskDrafts(), about: kind)
        return (made.taskId, .init(kind, made.agentId))
    }

    /// Whether the server has documents and todo lists on for this account,
    /// and which kinds it makes.
    public func serverDocumentsOffer() async throws -> ServerDocument.Offer {
        ServerDocument.Offer(config: try await decode(JSONValue.self, "GET", "/v0/config"))
    }

    /// Makes a bot (`POST /v0/bots`) under the names this phone gives it,
    /// as desktop's `createBot` does; the same `mutationId` again answers
    /// the same bot. Unnamed, the computer names it from its first message
    /// ("New Bot" until then). Its conversation's ID, as the computer gives it.
    public func createBot(_ identity: Identity, mutationId: String, name: String? = nil) async throws -> String {
        let answer = try await decode(JSONValue.self, "POST", "/v0/bots", json: creation(identity, mutationId: mutationId, name: name))
        guard let agentId = answer["bot"]?["agent"]?["id"]?.stringValue else { throw AgentClientError.invalidResponse }
        return agentId
    }

    /// A task's or bot's names; a blank name is left out rather than sent,
    /// which the computer would refuse.
    /// A workspaceless server takes no `workspaceId`.
    private func creation(_ identity: Identity, mutationId: String, name: String?) -> JSONValue {
        var fields: [String: JSONValue] = [
            "id": .string(identity.taskId), "mutationId": .string(mutationId),
            "agentId": .string(identity.agentId),
        ]
        if !workspaceless { fields["workspaceId"] = .string(identity.workspaceId) }
        if let name = name?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty { fields["name"] = .string(name) }
        return .object(fields)
    }

    /// The tasks the person joined, as sent, each holding the person's own
    /// membership of it (`memberships[]`, matched by `taskId`) as `membership`.
    public func tasks() async throws -> [JSONValue] {
        let answer = try await decode(JSONValue.self, "GET", "/v0/tasks?scope=joined")
        var memberships: [String: JSONValue] = [:]
        for membership in answer["memberships"]?.arrayValue ?? [] {
            if let taskId = membership["taskId"]?.stringValue { memberships[taskId] = membership }
        }
        return (answer["tasks"]?.arrayValue ?? []).map { task in
            guard var object = task.objectValue, let id = object["id"]?.stringValue, let membership = memberships[id] else { return task }
            object["membership"] = membership
            return .object(object)
        }
    }

    // MARK: People

    /// The person this device is paired as, and their name. Standalone,
    /// `GET /v0/users` names only guests, so the reader's own name is read here.
    public func profileUser() async throws -> (id: String, name: String)? {
        let profile = try await decode(JSONValue.self, "GET", "/v0/profile")["profile"]
        guard let id = profile?["userId"]?.stringValue else { return nil }
        return (id, profile?["name"]?.stringValue ?? "")
    }

    /// People by ID (at most 100 a read), as named; unknown ones are left out.
    public func userNames(_ ids: [String]) async throws -> [String: String] {
        guard !ids.isEmpty else { return [:] }
        let answer = try await decode(JSONValue.self, "GET", "/v0/users?ids=" + ids.prefix(100).map(Self.escape).joined(separator: ","))
        var names: [String: String] = [:]
        for user in answer["users"]?.arrayValue ?? [] {
            if let id = user["id"]?.stringValue { names[id] = user["name"]?.stringValue ?? "" }
        }
        return names
    }

    /// `mutationId`: the same for every try of one rename, so the computer
    /// does it once (an intent's ID, `IntentOutbox`).
    public func renameTask(_ taskId: String, name: String, mutationId: String = ClientID.make()) async throws {
        try await rename("/v0/tasks/\(Self.escape(taskId))", key: "task", name: name, mutationId: mutationId)
    }

    public func renameBot(_ botId: String, name: String, mutationId: String = ClientID.make()) async throws {
        try await rename("/v0/bots/\(Self.escape(botId))", key: "bot", name: name, mutationId: mutationId)
    }

    public func leaveTask(_ taskId: String, mutationId: String = ClientID.make()) async throws {
        _ = try await send("POST", "/v0/tasks/\(Self.escape(taskId))/leave", json: .object(["mutationId": .string(mutationId)]))
    }

    /// Makes the task private (`PATCH /v0/tasks/:id`), the owner's alone for
    /// good. Back to shared only while it is an unpublished draft: a
    /// published one answers `409 private_is_final`.
    public func setTaskPrivate(_ taskId: String, _ isPrivate: Bool) async throws {
        _ = try await send("PATCH", "/v0/tasks/\(Self.escape(taskId))", json: .object(["private": .bool(isPrivate)]))
    }

    /// Sets a private task's self-destruct timer to `afterMs` from now, or
    /// clears it with nil; the time it now goes, as the computer answers.
    public func setTaskSelfDestruct(_ taskId: String, afterMs: Double?) async throws -> Double? {
        let answer = try await decode(JSONValue.self, "PATCH", "/v0/tasks/\(Self.escape(taskId))", json: .object(["selfDestructAfterMs": afterMs.map(JSONValue.number) ?? .null]))
        return answer["task"]?["selfDestructAt"]?.numberValue ?? answer["selfDestructAt"]?.numberValue
    }

    /// Deletes a private task for good, and everything of it
    /// (`DELETE /v0/tasks/:id`). Safe to ask again: one already gone is gone.
    public func deleteTask(_ taskId: String) async throws {
        do {
            _ = try await send("DELETE", "/v0/tasks/\(Self.escape(taskId))")
        } catch AgentClientError.status(404, _, _) {
            return
        }
    }

    /// Puts the task back in the person's list (`POST /v0/tasks/:id/join`);
    /// joining one they are in changes nothing.
    public func joinTask(_ taskId: String, mutationId: String = ClientID.make()) async throws {
        _ = try await send("POST", "/v0/tasks/\(Self.escape(taskId))/join", json: .object(["mutationId": .string(mutationId)]))
    }

    public func archiveTask(_ taskId: String) async throws {
        try await archive("/v0/tasks/\(Self.escape(taskId))", key: "task")
    }

    /// Brings an archived task back, naming the version it restores
    /// (`If-Match`); one that lost a race reads the newer version and
    /// restores that. One still being archived changes nothing until that ends.
    public func unarchiveTask(_ taskId: String, mutationId: String = ClientID.make()) async throws {
        let path = "/v0/tasks/\(Self.escape(taskId))"
        for attempt in 0..<2 {
            guard let version = try await decode(JSONValue.self, "GET", path)["task"]?["version"]?.stringValue else { throw AgentClientError.invalidResponse }
            do {
                _ = try await send("POST", path + "/unarchive", json: .object(["mutationId": .string(mutationId)]), headers: ["If-Match": version])
                return
            } catch AgentClientError.status(409, _, _) where attempt == 0 {
                continue
            }
        }
    }

    public func archiveBot(_ botId: String) async throws {
        try await archive("/v0/bots/\(Self.escape(botId))", key: "bot")
    }

    /// A subtask's conversation (`POST /v0/agents/:agentId/archive`).
    public func archiveAgent(_ agentId: String, mutationId: String = ClientID.make()) async throws {
        _ = try await send("POST", "/v0/agents/\(Self.escape(agentId))/archive", json: .object(["mutationId": .string(mutationId)]))
    }

    /// Moves a task in the person's own list, after `afterId` (nil: first).
    public func reorderTask(_ taskId: String, after afterId: String?, mutationId: String = ClientID.make()) async throws {
        _ = try await send("POST", "/v0/tasks/\(Self.escape(taskId))/reorder", json: .object(["afterId": afterId.map(JSONValue.string) ?? .null, "mutationId": .string(mutationId)]))
    }

    /// Moves a bot among the bots, after `afterId` (nil: first). It names
    /// the version it moves (`If-Match`); one that lost a race reads the
    /// newer version and moves that.
    public func reorderBot(_ botId: String, after afterId: String?, mutationId: String = ClientID.make()) async throws {
        let path = "/v0/bots/\(Self.escape(botId))"
        let body: JSONValue = .object(["afterId": afterId.map(JSONValue.string) ?? .null, "mutationId": .string(mutationId)])
        for attempt in 0..<2 {
            guard let version = try await decode(JSONValue.self, "GET", path)["bot"]?["version"]?.stringValue else { throw AgentClientError.invalidResponse }
            do {
                _ = try await send("POST", path + "/reorder", json: body, headers: ["If-Match": version])
                return
            } catch AgentClientError.status(409, _, _) where attempt == 0 {
                continue
            }
        }
    }

    /// Archival names the version it archives (`If-Match`).
    private func archive(_ path: String, key: String) async throws {
        guard let version = try await decode(JSONValue.self, "GET", path)[key]?["version"]?.stringValue else { throw AgentClientError.invalidResponse }
        _ = try await send("POST", path + "/archive", json: .object([:]), headers: ["If-Match": version])
    }

    /// A rename names the version it renames (`If-Match`); one that lost a
    /// race reads the newer version and renames that.
    private func rename(_ path: String, key: String, name: String, mutationId: String) async throws {
        for attempt in 0..<2 {
            guard let version = try await decode(JSONValue.self, "GET", path)[key]?["version"]?.stringValue else { throw AgentClientError.invalidResponse }
            do {
                _ = try await send("PATCH", path, json: .object(["name": .string(name), "mutationId": .string(mutationId)]), headers: ["If-Match": version])
                return
            } catch AgentClientError.status(409, _, _) where attempt == 0 {
                continue
            }
        }
    }

    // MARK: Surfaces

    // A Happy Agent daemon's only: a cluster has none (`VaultCatalog`).

    /// Renames a Surface (`PATCH /v0/surfaces/:id` `{name}`), for everyone;
    /// `surface.updated` follows.
    public func renameSurface(_ surfaceId: String, name: String, mutationId: String = ClientID.make()) async throws {
        _ = try await send("PATCH", "/v0/surfaces/\(Self.escape(surfaceId))", json: .object(["name": .string(name), "mutationId": .string(mutationId)]))
    }

    /// Puts a Surface in the reader's sidebar, at its end; one already there stays where it is.
    public func joinSurface(_ surfaceId: String, mutationId: String = ClientID.make()) async throws {
        _ = try await send("POST", "/v0/surfaces/\(Self.escape(surfaceId))/join", json: .object(["mutationId": .string(mutationId)]))
    }

    /// Takes a Surface out of the reader's sidebar; its content stays for everyone.
    public func leaveSurface(_ surfaceId: String, mutationId: String = ClientID.make()) async throws {
        _ = try await send("POST", "/v0/surfaces/\(Self.escape(surfaceId))/leave", json: .object(["mutationId": .string(mutationId)]))
    }

    /// One Surface (`GET /v0/surfaces/:id`); a server without that route
    /// finds it in the list.
    public func surface(_ surfaceId: String) async throws -> AgentWire.Surface? {
        struct Response: Decodable { let surface: AgentWire.Surface }
        do { return try await decode(Response.self, "GET", "/v0/surfaces/\(Self.escape(surfaceId))").surface }
        catch AgentClientError.status(404, _, _) { return nil }
        catch AgentClientError.status(405, _, _) { return try await surfaces()?.first { $0.id == surfaceId } }
    }

    /// The joined Surfaces; nil where the daemon serves none (`404`, `501`).
    public func surfaces() async throws -> [AgentWire.Surface]? {
        struct Response: Decodable { let surfaces: [Lossy<AgentWire.Surface>] }
        do { return try await decode(Response.self, "GET", "/v0/surfaces").surfaces.compactMap(\.value) }
        catch AgentClientError.status(404, _, _), AgentClientError.status(501, _, _) { return nil }
    }

    // MARK: Conversations

    public func agent(_ agentId: String) async throws -> AgentWire.Agent {
        struct Response: Decodable { let agent: AgentWire.Agent }
        return try await decode(Response.self, "GET", "/v0/agents/\(Self.escape(agentId))").agent
    }

    struct Chat: Decodable, Sendable {
        let bootstrap: AgentWire.Bootstrap
        let history: AgentWire.MessagesResponse
    }

    /// Load the opening window together where the server offered it.
    /// An older server can ignore `history` and give just the bootstrap.
    func chat(_ agentId: String, after: String?, store: Store) async throws -> Chat {
        if after == nil {
            if !ChatReads.speculative, let chat = await store.takeOpening(agentId) {
                carriedLinkPreviews.carried(chat.history.linkPreviews)
                return chat
            }
            try Task.checkCancellation()
            if servedHealth.chatBootstrap {
                struct Combined: Decodable, Sendable {
                    let bootstrap: AgentWire.Bootstrap
                    let history: AgentWire.MessagesResponse?
                    enum CodingKeys: CodingKey { case history }
                    init(from decoder: Decoder) throws {
                        bootstrap = try AgentWire.Bootstrap(from: decoder)
                        history = try? decoder.container(keyedBy: CodingKeys.self).decode(AgentWire.MessagesResponse.self, forKey: .history)
                    }
                }
                do {
                    let (page, _) = try await bootstrap(Combined.self, at: "/v0/agents/\(Self.escape(agentId))/bootstrap?history=true" + toolView)
                    guard page.bootstrap.agent.id == agentId else { throw AgentClientError.invalidResponse }
                    if let history = page.history {
                        guard let cursor = page.bootstrap.cursor, !cursor.isEmpty, history.cursor == cursor else {
                            throw AgentClientError.invalidResponse
                        }
                        carriedLinkPreviews.carried(history.linkPreviews)
                        return Chat(bootstrap: page.bootstrap, history: history)
                    }
                    return try await Chat(bootstrap: page.bootstrap, history: messages(agentId))
                } catch AgentClientError.status(400, _, _), AgentClientError.status(422, _, _), AgentClientError.invalidResponse {
                    // An unsupported or inconsistent combined read can't replace
                    // the saved conversation. Read the two original routes.
                }
            }
        }
        // A speculative refresh can outlive a capability change. Leave a
        // legacy or inconsistent server's two full reads for an actual open.
        guard !ChatReads.speculative else { throw AgentClientError.invalidResponse }
        async let start = bootstrap(agentId)
        async let page = messages(agentId, after: after)
        let chat = try await Chat(bootstrap: start, history: page)
        guard chat.bootstrap.agent.id == agentId else { throw AgentClientError.invalidResponse }
        return chat
    }

    /// Only running terminals are used on the phone. Older servers may
    /// ignore the projection or reject it. Keep the original path intact
    /// for a retry, including any bundled history or selected chat.
    func bootstrap<T: Decodable>(_ type: T.Type, at path: String, includesAgent: Bool = true) async throws -> (T, Data) {
        let data: Data
        if cluster, includesAgent {
            let query = path.contains("?") ? "&processView=running" : "?processView=running"
            do { data = try await send("GET", path + query).body }
            catch AgentClientError.status(400, _, _), AgentClientError.status(422, _, _) {
                data = try await send("GET", path).body
            }
        } else { data = try await send("GET", path).body }
        guard let value = try? JSONDecoder().decode(type, from: data) else { throw AgentClientError.invalidResponse }
        return (value, data)
    }

    public func bootstrap(_ agentId: String) async throws -> AgentWire.Bootstrap {
        try await bootstrap(AgentWire.Bootstrap.self, at: "/v0/agents/\(Self.escape(agentId))/bootstrap").0
    }

    /// The same snapshot, read for a conversation's detail.
    public func sessionDetail(_ agentId: String) async throws -> AgentWire.Detail {
        try await bootstrap(AgentWire.Detail.self, at: "/v0/agents/\(Self.escape(agentId))/bootstrap").0
    }

    /// Without this marker a single history can include megabytes of tool
    /// data, even when the server respects `omitToolData`.
    public var supportsCompactHistory: Bool { servedHealth.chatBootstrap }

    /// A display label until the reader opens the call. A server ignoring
    /// this field still sends its usual summary or the call itself.
    var toolView: String { cluster ? "&toolView=labels" : "" }

    /// Newest runs first page, or the runs before `before`, or the messages after `after`.
    /// `limit` is desktop's page (`DEFAULT_HISTORY_LIMIT`).
    public func messages(_ agentId: String, before: String? = nil, after: String? = nil, limit: Int = 100) async throws -> AgentWire.MessagesResponse {
        var query = "limit=\(limit)&omitToolData=true"
        if servedHealth.chatBootstrap { query += "&toolData=summary" }
        if let before { query += "&before=\(Self.escape(before))" }
        if let after { query += "&after=\(Self.escape(after))" }
        return try await history(agentId, query: query)
    }

    /// The reader's own `emoji` on message `messageId`, added or taken back.
    public func react(_ agentId: String, messageId: String, emoji: String, on: Bool) async throws -> ReactionsAnswer {
        try await decode(ReactionsAnswer.self, on ? "PUT" : "DELETE",
                         "/v0/agents/\(Self.escape(agentId))/messages/\(Self.escape(messageId))/reactions/\(Self.escape(emoji))")
    }

    /// A message's reactions read again (an event was missed).
    public func reactions(_ agentId: String, messageId: String) async throws -> ReactionsAnswer {
        try await decode(ReactionsAnswer.self, "GET", "/v0/agents/\(Self.escape(agentId))/messages/\(Self.escape(messageId))/reactions")
    }

    /// The runs around one message, whole, about `limit / 2` messages
    /// either side (a link to it, a mention); 404 when it isn't there.
    public func messages(_ agentId: String, around messageId: String, limit: Int = 100) async throws -> AgentWire.MessagesResponse {
        var query = "limit=\(limit)&omitToolData=true&around=\(Self.escape(messageId))"
        if servedHealth.chatBootstrap { query += "&toolData=summary" }
        return try await history(agentId, query: query)
    }

    private func history(_ agentId: String, query: String) async throws -> AgentWire.MessagesResponse {
        let path = "/v0/agents/\(Self.escape(agentId))/messages?\(query)"
        let page: AgentWire.MessagesResponse
        do { page = try await decode(AgentWire.MessagesResponse.self, "GET", path + toolView) }
        catch let error as AgentClientError {
            guard cluster, error.status == 400 || error.status == 422 else { throw error }
            page = try await decode(AgentWire.MessagesResponse.self, "GET", path)
        }
        carriedLinkPreviews.carried(page.linkPreviews)
        return page
    }

    /// One summary expanded by the exact visible message and call it came
    /// from. Keep the unbounded fields here, out of the conversation cache.
    struct ToolData: Decodable, Sendable {
        let id: String
        let type: String
        let name: String
        let status: String
        var presentation: AgentWire.Presentation?
        var arguments: JSONValue?
        var result: JSONValue?
    }

    func toolData(_ agentId: String, messageId: String, id: String) async throws -> ToolData {
        struct Response: Decodable { let tool: ToolData }
        let path = "/v0/agents/\(Self.escape(agentId))/messages/\(Self.escape(messageId))/tools/\(Self.escape(id))"
        var tool = try await decode(Response.self, "GET", path).tool
        guard tool.type == "tool_call", tool.id == id else { throw AgentClientError.invalidResponse }
        if tool.name == ServerPreview.toolName { tool.result = ServerPreview.keptResult(tool.result) }
        return tool
    }

    /// One tool call's whole block, raw data included: the run `before`
    /// names the run after it (nil for the newest run), read alone with its
    /// tool data, which the transcript's own pages leave out. Nil when the
    /// run has no such call.
    public func toolCall(_ agentId: String, id: String, before: String?) async throws -> JSONValue? {
        var query = "limit=1&omitToolData=false"
        if let before { query += "&before=\(Self.escape(before))" }
        let page = try await decode(JSONValue.self, "GET", "/v0/agents/\(Self.escape(agentId))/messages?\(query)")
        for run in page["runs"]?.arrayValue ?? [] {
            for message in run["messages"]?.arrayValue ?? [] {
                for block in message["content"]?.arrayValue ?? [] where block["type"]?.stringValue == "tool_call" && block["id"]?.stringValue == id {
                    if block["name"]?.stringValue == ServerPreview.toolName, var fields = block.objectValue {
                        fields["result"] = ServerPreview.keptResult(block["result"])
                        return .object(fields)
                    }
                    return block
                }
            }
        }
        return nil
    }

    /// The mode a conversation with no last composer mode sends with, and
    /// new work when nothing was picked: what the person's preferences start
    /// on over the computer's catalog (`ModelCatalog.startMode`).
    public func defaultMode(_ preferences: ModelPreferences) async throws -> AgentWire.Mode {
        try await modelCatalog().startMode(preferences)
    }

    /// The models every account offers, in the daemon's order.
    public func modelCatalog() async throws -> ModelCatalog {
        try await modelCatalogResponse().catalog
    }

    /// The catalog with the response it was read from, to keep offline.
    public func modelCatalogResponse() async throws -> (catalog: ModelCatalog, text: String) {
        let body = try await send("GET", "/v0/config").body
        guard let catalog = ModelCatalog(response: body) else { throw AgentClientError.invalidResponse }
        return (catalog, String(decoding: body, as: UTF8.self))
    }

    /// Each account's plan usage, by provider ID.
    public func accountUsage() async throws -> [String: AccountUsage] {
        AccountUsage.project(try await decode(JSONValue.self, "GET", "/v0/usage"))
    }

    /// `GET /v0/usage` as it came: each account's plan reading and the
    /// rolling token windows Settings › Usage reads (`UsageOverview`).
    public func usageResponse() async throws -> JSONValue {
        try await decode(JSONValue.self, "GET", "/v0/usage")
    }

    /// Whether the server makes draft tasks (`capabilities.taskDrafts`):
    /// new work is then a draft task from the moment it opens.
    public func servesTaskDrafts() async -> Bool {
        (try? await served())?["capabilities"]?["taskDrafts"]?.boolValue == true
    }

    /// Whether the server makes private tasks (`capabilities.privateTasks`):
    /// new work offers Private.
    public func servesPrivateTasks() async -> Bool {
        (try? await served())?["capabilities"]?["privateTasks"]?.boolValue == true
    }

    /// Whether the server makes private tasks, from the health already had;
    /// nil before it is (`servesPrivateTasks` asks).
    public var knownToServePrivateTasks: Bool? {
        servedHealth.known.map { $0["capabilities"]?["privateTasks"]?.boolValue == true }
    }

    /// Whether the server keeps a daily history (`capabilities.dailyUsage`).
    public func servesDailyUsage() async throws -> Bool {
        try await served()["capabilities"]?["dailyUsage"]?.boolValue == true
    }

    /// `GET /v0/usage/daily`: the last `days` local days in `timeZone`
    /// (an IANA name) that spent tokens (`DailyUsage.read`).
    public func dailyUsage(days: Int, timeZone: String) async throws -> JSONValue {
        try await decode(JSONValue.self, "GET", "/v0/usage/daily?days=\(days)&tz=\(Self.escape(timeZone))")
    }

    /// Asks for fresher readings of these accounts; they arrive as
    /// `provider.usage.updated`.
    public func refreshAccountUsage(_ providerIds: [String]) async throws {
        _ = try await send("POST", "/v0/usage/refresh", json: .object(["providerIds": .array(providerIds.map { .string($0) })]))
    }

    /// The mode the agent's last message carried; nil before its first.
    public func agentMode(_ agentId: String) async throws -> AgentWire.Mode? {
        struct Response: Decodable { let mode: AgentWire.Mode? }
        return try await decode(Response.self, "GET", "/v0/agents/\(Self.escape(agentId))/mode").mode
    }

    /// Always steering, as desktop sends: mid-turn it is taken at the next
    /// boundary rather than waiting behind the run; idle, it starts one.
    /// `progress` hears each image's share written, in order, as the body goes out.
    /// `files` are `file` blocks naming attachments already uploaded;
    /// `forward` a channel message sent on with it, of which `text`, which
    /// may then be empty, is the comment.
    /// `mode` is left out only to an automaton's own agent (API.md, "Automata").
    public func sendMessage(_ agentId: String, id: String, text: String, images: [(mimeType: String, data: Data)], files: [JSONValue] = [], toolRequest: AgentWire.ToolCallRequest? = nil,
        forward: MessagingWire.ForwardSource? = nil, replyToId: String? = nil, mode: AgentWire.Mode?, progress: (@Sendable ([Double]) -> Void)? = nil) async throws {
        guard images.allSatisfy({ $0.data.count <= AttachmentRules.maxInlineImageBytes }),
              images.reduce(0, { $0 + $1.data.count }) <= AttachmentRules.maxInlineImageTotalBytes else {
            throw AttachmentRules.invalid("Inline images exceed the model's image limit.")
        }
        let caption = text.isEmpty && !images.isEmpty && forward == nil ? (images.count == 1 ? "Attached image." : "Attached images.") : text
        var object: [String: JSONValue] = [
            "id": .string(id), "text": .string(caption), "delivery": .string("steer"),
            "clientMetadata": .object(["composer": .string("mobile")]),
        ]
        let encoded = images.map { $0.data.base64EncodedString() }
        if !images.isEmpty || !files.isEmpty || toolRequest != nil {
            // /send prepends its required top-level text to these rich blocks.
            object["content"] = .array(zip(images, encoded).map {
                .object(["type": .string("image"), "mimeType": .string($0.0.mimeType), "data": .string($0.1)])
            } + files + (toolRequest.map { [$0.json] } ?? []))
        }
        if let replyToId {
            guard forward == nil else { throw AgentClientError.invalidResponse }
            object["replyToId"] = .string(replyToId)
        }
        if let forward { object["forward"] = forward.json }
        if let mode { object["mode"] = try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(mode)) }
        // Only to a computer that takes it: an older one refuses the whole send.
        if let deviceId = environment.sendingDeviceId { object["deviceId"] = .string(deviceId) }
        let path = "/v0/agents/\(Self.escape(agentId))/send"
        // Pictures make it a file's size: a file's client and deadline.
        let category: RequestCategory = images.isEmpty ? .query : .file
        guard let progress, !images.isEmpty else {
            _ = try await send("POST", path, json: .object(object), category: category)
            return
        }
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.withoutEscapingSlashes]
        let body = try encoder.encode(JSONValue.object(object))
        // Where each picture's base64 is in the body: the bytes written
        // so far say how far each one is.
        let ranges = UploadRanges(body: body, encoded: encoded)
        progress(ranges.shares(sent: 0))
        _ = try await send("POST", path, raw: body, category: category, sent: { progress(ranges.shares(sent: $0)) })
    }

    /// A sticker is a message of its own: no words and no other block. The
    /// server makes the image and its description from `stickerId`.
    func sendSticker(_ agentId: String, id: String, stickerId: String, replyToId: String? = nil, mode: AgentWire.Mode?) async throws {
        var object: [String: JSONValue] = [
            "id": .string(id), "text": .string(""), "delivery": .string("steer"),
            "clientMetadata": .object(["composer": .string("mobile")]),
            "content": .array([.object(["type": .string("sticker"), "stickerId": .string(stickerId)])]),
        ]
        if let replyToId { object["replyToId"] = .string(replyToId) }
        if let mode { object["mode"] = try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(mode)) }
        if let deviceId = environment.sendingDeviceId { object["deviceId"] = .string(deviceId) }
        let body = JSONValue.object(object)
        _ = try await sendingSticker { try await send("POST", "/v0/agents/\(Self.escape(agentId))/send", json: body) }
    }

    /// Runs one slash command on the module that offers it
    /// (`POST /v0/agents/:agentId/slash-commands/:name`), under the mode a
    /// message would go with. `arguments` only for one that takes them.
    /// The catalog as the computer has it after its refresh; what the
    /// command does comes as events. 404: no such command now; 409: it
    /// can't run in the agent's current state.
    public func invokeSlashCommand(_ agentId: String, name: String, arguments: String?, mode: AgentWire.Mode, mutationId: String) async throws -> [AgentWire.SlashCommand]? {
        var body: [String: JSONValue] = [
            "mode": try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(mode)),
            "mutationId": .string(mutationId),
        ]
        if let arguments { body["arguments"] = .string(arguments) }
        let answer = try await decode(JSONValue.self, "POST", "/v0/agents/\(Self.escape(agentId))/slash-commands/\(Self.escape(name))", json: .object(body))
        return AgentWire.SlashCommand.catalog(answer["slashCommands"])
    }

    /// The connection's global skills new work's `/` offers before it has
    /// an agent (`GET /v0/skills`, every page; a page cursor a change made
    /// stale starts the list again), as `SlashCommands.globalSkills` keeps
    /// them. Nil from a computer without skill management (404, 501).
    public func globalSkills() async throws -> [AgentWire.SlashCommand]? {
        var summaries: [JSONValue] = []
        var page: String?
        var restarts = 0
        while true {
            let answer: JSONValue
            do {
                answer = try await decode(JSONValue.self, "GET", "/v0/skills?limit=100" + (page.map { "&pageCursor=\(Self.escape($0))" } ?? ""))
            } catch AgentClientError.status(let status, _, _) where status == 404 || status == 501 {
                return nil
            } catch AgentClientError.status(409, _, _) where page != nil && restarts < 3 {
                summaries = []
                page = nil
                restarts += 1
                continue
            }
            summaries += answer["skills"]?.arrayValue ?? []
            guard let next = answer["nextPageCursor"]?.stringValue else { break }
            page = next
        }
        return SlashCommands.globalSkills(summaries)
    }

    /// The composer's draft as the computer keeps it for this person.
    public func draft(_ agentId: String) async throws -> AgentWire.Draft {
        struct Response: Decodable { var draft: AgentWire.Draft }
        return try await decode(Response.self, "GET", "/v0/agents/\(Self.escape(agentId))/draft").draft
    }

    /// Saves the draft, or clears it with nil. A write older than the one
    /// kept is ignored; the answer is what is kept either way.
    public func saveDraft(_ agentId: String, value: AgentWire.DraftValue?, updatedAt: Double, mutationId: String) async throws -> AgentWire.Draft {
        struct Response: Decodable { var draft: AgentWire.Draft }
        let draft: JSONValue = try value.map { try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode($0)) } ?? .null
        let body: JSONValue = .object(["draft": draft, "updatedAt": .number(updatedAt), "mutationId": .string(mutationId)])
        return try await decode(Response.self, "PUT", "/v0/agents/\(Self.escape(agentId))/draft", json: body).draft
    }

    public func abort(_ agentId: String) async throws {
        _ = try await send("POST", "/v0/agents/\(Self.escape(agentId))/abort", json: .object([:]))
    }

    /// A failed turn run again (`…/messages/:id/retry`), or moved to another
    /// model and continued there (`…/switch`): the failure's message, now
    /// carrying its resolution. The continued run comes as events.
    public func resolveFailure(_ agentId: String, messageId: String, switchTo mode: AgentWire.Mode?, mutationId: String) async throws -> AgentWire.Message {
        struct Response: Decodable { var message: AgentWire.Message }
        var body: [String: JSONValue] = ["mutationId": .string(mutationId)]
        if let mode {
            body["providerId"] = .string(mode.providerId)
            body["modelId"] = .string(mode.modelId)
        }
        let path = "/v0/agents/\(Self.escape(agentId))/messages/\(Self.escape(messageId))/\(mode == nil ? "retry" : "switch")"
        return try await decode(Response.self, "POST", path, json: .object(body)).message
    }

    /// The question the agent is waiting on, or nil when none is.
    public func question(_ agentId: String) async throws -> AgentWire.Question? {
        struct Response: Decodable { var question: AgentWire.Question? }
        return try await decode(Response.self, "GET", "/v0/agents/\(Self.escape(agentId))/question").question
    }

    /// Answers a question: each prompt's option labels or typed text, by
    /// its ID. The first answer wins; a late one is refused with the
    /// question as it now stands.
    public func answerQuestion(_ agentId: String, questionId: String, answers: [String: [String]], mutationId: String) async throws -> AgentWire.Question {
        struct Response: Decodable { var question: AgentWire.Question }
        let body: JSONValue = .object([
            "answers": .object(answers.mapValues { .array($0.map(JSONValue.string)) }),
            "mutationId": .string(mutationId),
        ])
        return try await decode(Response.self, "POST", "/v0/agents/\(Self.escape(agentId))/question/\(Self.escape(questionId))/answer", json: body).question
    }

    public func markRead(_ agentId: String) async throws {
        _ = try await send("POST", "/v0/agents/\(Self.escape(agentId))/read", json: .object([:]))
    }

    /// Message images are returned whole. Attachments and tool media also support ranges.
    public func media(_ agentId: String, item: Media, range: ClosedRange<Int>? = nil) async throws -> HTTP1Response {
        if let blob = item.imageBlob {
            return try await send("GET", "/v0/agents/\(Self.escape(agentId))/messages/\(Self.escape(item.toolCallId))/images/\(Self.escape(blob))", category: .picture)
        }
        let category: RequestCategory = item.isVisual && !item.isVideo ? .picture : .file
        if let id = item.attachment { return try await attachment(agentId, id: id, range: range, category: category) }
        return try await media(agentId, toolCallId: item.toolCallId, index: item.index, range: range, category: category)
    }

    /// A media item's bytes, whole or one range of them.
    public func media(_ agentId: String, toolCallId: String, index: Int, range: ClosedRange<Int>? = nil, category: RequestCategory = .file) async throws -> HTTP1Response {
        let headers = range.map { ["Range": "bytes=\($0.lowerBound)-\($0.upperBound)"] } ?? [:]
        return try await send("GET", "/v0/agents/\(Self.escape(agentId))/tool-calls/\(Self.escape(toolCallId))/media/\(index)", headers: headers, category: category)
    }

    // MARK: Sidebar proposals

    /// A proposal Prioritizing made, with its latest document.
    public func sidebarProposal(_ artifactId: String) async throws -> AgentWire.SidebarProposalResponse {
        try await decode(AgentWire.SidebarProposalResponse.self, "GET", "/v0/spaces/sidebar/proposals/\(Self.escape(artifactId))")
    }

    /// Takes the proposal as the person's own change of the sidebar.
    public func acceptSidebarProposal(_ artifactId: String, mutationId: String) async throws -> AgentWire.SidebarProposal {
        struct Answer: Decodable { let proposal: AgentWire.SidebarProposal }
        return try await decode(Answer.self, "POST", "/v0/spaces/sidebar/proposals/\(Self.escape(artifactId))/accept", json: .object(["mutationId": .string(mutationId)])).proposal
    }

    /// Keeps the sidebar as it is.
    public func declineSidebarProposal(_ artifactId: String, mutationId: String) async throws -> AgentWire.SidebarProposal {
        struct Answer: Decodable { let proposal: AgentWire.SidebarProposal }
        return try await decode(Answer.self, "POST", "/v0/spaces/sidebar/proposals/\(Self.escape(artifactId))/decline", json: .object(["mutationId": .string(mutationId)])).proposal
    }

    // MARK: Link previews

    /// What a Happy Cloud server read about a web link
    /// (`GET /v0/link-previews?url=`); `LinkPreview.read` takes it.
    public func linkPreview(_ url: String) async throws -> JSONValue {
        try await decode(JSONValue.self, "GET", "/v0/link-previews?url=\(Self.escape(url))")
    }

    // MARK: Artifacts

    /// An artifact object, a deleted one's too (`GET /v0/artifacts/:artifactId`).
    public func artifact(_ artifactId: String) async throws -> JSONValue {
        guard let artifact = try await decode(JSONValue.self, "GET", "/v0/artifacts/\(Self.escape(artifactId))")["artifact"] else { throw AgentClientError.invalidResponse }
        return artifact
    }

    /// What the daemon serves every page beside its files: `api/v1/style.css`,
    /// `client.js` and the rest (`GET /v0/artifacts/:id/api/v1/*`). `path` is
    /// what follows `api/v1/`, escaped as the page wrote it.
    public func artifactAPI(_ artifactId: String, path: String) async throws -> HTTP1Response {
        try await send("GET", "/v0/artifacts/\(Self.escape(artifactId))/api/v1/\(path)", category: .file)
    }

    /// One version of an artifact, `nil` for the latest: its entry, its files
    /// and how it wants to be shown.
    public func artifactVersion(_ artifactId: String, version: Int?) async throws -> AgentWire.ArtifactVersion {
        struct Answer: Decodable { let version: AgentWire.ArtifactVersion }
        return try await decode(Answer.self, "GET", "/v0/artifacts/\(Self.escape(artifactId))/versions/\(version.map(String.init) ?? "latest")").version
    }

    /// One file of a numbered version, whole or one range of it. `path` is
    /// the manifest's, each segment escaped on its own. `range` is a `Range` header as a player sent it.
    public func artifactFile(_ artifactId: String, version: Int, path: String, range: String? = nil) async throws -> HTTP1Response {
        let headers = range.map { ["Range": $0] } ?? [:]
        let escaped = path.split(separator: "/", omittingEmptySubsequences: false).map { Self.escape(String($0)) }.joined(separator: "/")
        return try await send("GET", "/v0/artifacts/\(Self.escape(artifactId))/versions/\(version)/files/\(escaped)", headers: headers, category: .file)
    }

    /// A `gen_ui` version's render document (`GenUIRenderDocument.path`),
    /// whole, read by its path whether or not the version's files list it:
    /// a Happy Agent lists it, a Happy Cloud server leaves it out and serves
    /// it all the same (happy-cluster API.md, "Gen UI artifacts").
    public func genUIRender(_ artifactId: String, version: Int) async throws -> Data {
        var data = Data()
        try await Self.read({ range in
            try await artifactFile(artifactId, version: version, path: GenUIRenderDocument.path, range: range.map { "bytes=\($0.lowerBound)-\($0.upperBound)" })
        }, each: { piece, _, _ in data.append(piece) })
        return data
    }

    /// One answer holds at most 8 MiB, so a whole file is read in ranges
    /// of this size.
    public static let rangeChunk = 4 * 1024 * 1024

    /// Reads a file a range at a time through `fetch` (nil: the whole file,
    /// for one that is empty). `each` takes the pieces in order, with the
    /// first answer's head on the first and the file's whole length.
    public static func read(
        isolation: isolated (any Actor)? = #isolation,
        _ fetch: (ClosedRange<Int>?) async throws -> HTTP1Response,
        each: (_ piece: Data, _ head: HTTP1Response?, _ total: Int) async throws -> Void
    ) async throws {
        var offset = 0
        var total = Int.max
        while offset < total {
            try Task.checkCancellation()
            let response: HTTP1Response
            do {
                response = try await fetch(offset...(offset + rangeChunk - 1))
            } catch AgentClientError.status(416, _, _) where offset == 0 {
                let whole = try await fetch(nil)
                return try await each(whole.body, whole, whole.body.count)
            }
            // A server that ignores ranges answers with the whole file.
            if response.status == 200, offset == 0 { return try await each(response.body, response, response.body.count) }
            guard response.status == 206, !response.body.isEmpty,
                  let length = length(contentRange: response.headers["content-range"]) else { throw AgentClientError.invalidResponse }
            if offset == 0 { total = length }
            try await each(response.body, offset == 0 ? response : nil, total)
            offset += response.body.count
        }
    }

    /// A single `Range` no longer than one answer may hold, as a server may
    /// answer: `bytes=0-` asks for the first piece, and a player asks on.
    /// Anything else (several ranges, a suffix) is left as it is.
    public static func bounded(range header: String) -> String {
        let spec = header.trimmingCharacters(in: .whitespaces)
        guard spec.hasPrefix("bytes="), !spec.contains(",") else { return header }
        let bounds = spec.dropFirst(6).split(separator: "-", maxSplits: 1, omittingEmptySubsequences: false)
        guard bounds.count == 2, let start = Int(bounds[0].trimmingCharacters(in: .whitespaces)) else { return header }
        let last = start + rangeChunk - 1
        let end = Int(bounds[1].trimmingCharacters(in: .whitespaces)).map { min($0, last) } ?? last
        return "bytes=\(start)-\(end)"
    }

    /// The whole length in a `Content-Range` such as `bytes 0-1/28560`.
    public static func length(contentRange: String?) -> Int? {
        contentRange?.split(separator: "/").last.flatMap { Int($0) }
    }

    /// A daemon-relative image such as a bot's avatar.
    public func image(_ path: String) async throws -> Data {
        guard path.hasPrefix("/v0/") else { throw AgentClientError.invalidResponse }
        return try await send("GET", path, category: .picture).body
    }

    // MARK: Events

    /// The journal as it happens, from `after` when given. The first frame is
    /// `hello`; the stream ends when the connection does, or when nothing,
    /// not even a heartbeat, has come for `silence`.
    public func events(after cursor: String?, resetOnSilence: Bool = true) async throws -> AsyncThrowingStream<ServerSentEvent, Error> {
        try await events(after: cursor, resetOnSilence: resetOnSilence, onQuiet: nil)
    }

    func events(after cursor: String?, resetOnSilence: Bool, onHeartbeat: (@Sendable () async -> Void)? = nil, onQuiet: (@Sendable () async -> Void)?) async throws -> AsyncThrowingStream<ServerSentEvent, Error> {
        let path = "/v0/events/stream"
        var headers = Self.messageHeaders(path, [:])
        if let cursor { headers["Last-Event-ID"] = cursor }
        // The first stream opens alongside home. Cloud servers ignoring
        // this option send full events, which are read the same way.
        var response = try await transport.stream(path: cluster ? path + "?toolData=summary" + toolView : path, credential: token, headers: headers)
        if cluster, [400, 404, 422].contains(response.status) {
            response = try await transport.stream(path: path, credential: token, headers: headers)
        }
        if response.status == 401 { throw AgentClientError.revoked }
        guard response.status == 200 else { throw AgentClientError.status(response.status, code: nil, message: nil) }
        let body = response.body
        let transport = transport
        let policy = eventLiveness
        return AsyncThrowingStream { continuation in
            let reader = Task {
                var parser = ServerSentEventParser()
                var opened = false
                let heard = Heard()
                let watchdog = Self.watch(continuation, transport: transport, heard: heard, resetOnSilence: resetOnSilence, policy: policy, onQuiet: onQuiet)
                defer { watchdog.cancel() }
                do {
                    for try await bytes in body {
                        heard.now()
                        RadioWake.shared.noted()
                        for frame in parser.append(bytes) {
                            if !opened, frame.event == "hello" { opened = true }
                            continuation.yield(frame)
                        }
                        // Beside the stream: a busy listener holds back no frame.
                        if opened, parser.heardComment, let onHeartbeat { Task { await onHeartbeat() } }
                    }
                    continuation.finish()
                } catch { continuation.finish(throwing: error) }
            }
            continuation.onTermination = { _ in reader.cancel() }
        }
    }

    /// Set by the account, independent of endpoint, auth and metrics wrappers.
    struct EventLiveness: Sendable, Equatable {
        let probeAfter: Duration?
        let silence: Duration
        static let standard = Self(probeAfter: nil, silence: .seconds(40))
        // Cloud comments every 15 s. Race one replacement after a missed beat
        // plus jitter, then close a silent pair at the two-beat deadline.
        static let cloud = Self(probeAfter: .seconds(20), silence: .seconds(32))
    }

    /// When the stream last brought bytes.
    private final class Heard: @unchecked Sendable {
        private let lock = NSLock()
        private var last = ContinuousClock.now
        func now() { lock.withLock { last = .now } }
        var lastHeard: ContinuousClock.Instant { lock.withLock { last } }
    }

    /// One sleeper for the stream's life, woken at the silence deadline and
    /// put back to sleep if bytes came meanwhile: not a task made and
    /// cancelled for every chunk.
    private static func watch(_ continuation: AsyncThrowingStream<ServerSentEvent, Error>.Continuation, transport: any AgentTransport, heard: Heard, resetOnSilence: Bool,
                              policy: EventLiveness, onQuiet: (@Sendable () async -> Void)?) -> Task<Void, Never> {
        Task {
            var probed: ContinuousClock.Instant?
            while true {
                let last = heard.lastHeard
                let probe = onQuiet != nil && probed != last ? policy.probeAfter : nil
                let due = last + (probe ?? policy.silence)
                guard (try? await Task.sleep(until: due, tolerance: .milliseconds(100), clock: .continuous)) != nil else { return }
                guard last == heard.lastHeard else { continue }
                if ContinuousClock.now >= last + policy.silence { break }
                probed = last
                await onQuiet?()
            }
            if resetOnSilence { await transport.reset(.realtime) }
            continuation.finish(throwing: PairingError.unavailable)
        }
    }

    static func escape(_ component: String) -> String {
        component.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-._~"))) ?? component
    }
}

/// The task, workspace and conversation a client names for a new task.
public struct Identity: Codable, Equatable, Sendable {
    public let taskId: String
    public let workspaceId: String
    public let agentId: String

    public static func make() -> Identity {
        Identity(taskId: ClientID.make(), workspaceId: ClientID.make(), agentId: ClientID.make())
    }
}

extension AgentConnections {
    /// A client for a paired device, sharing nothing with its identity refresh.
    public func agentClient(for accountID: String, startup: StartupLink? = nil) -> AgentClient? {
        guard let credential = credential(for: accountID) else { return nil }
        let cluster = HappyCloud.isCloud(server(for: accountID))
        let client = AgentClient(transport: transport(credential, for: accountID, startup: startup), token: credential.deviceToken, signsIn: credential.signIn != nil,
                                 cluster: cluster, eventLiveness: cluster ? .cloud : .standard, clientId: ClientToolsStore.processClientId,
                                 device: environment?.deviceId)
        client.pushClears.listen { [weak self] agentId, notificationIds in
            Task { @MainActor in self?.pushesCleared(on: accountID, agentId: agentId, notificationIds: notificationIds) }
        }
        return client
    }
}

/// What a computer serves (`GET /v0/health`'s answer) as the bootstrap its
/// account's engine reads carries it: everyone who asks what it serves is
/// answered from there, after the first bootstrap lands. A bootstrap
/// without `health` serves nothing optional. A client no running engine
/// follows asks the computer, as does one waiting when a bootstrap fails.
final class ServedHealth: @unchecked Sendable {
    private let lock = NSLock()
    private var followed = false
    private var ended = false
    private var health: JSONValue?
    private var servesChatBootstrap = false
    /// What the computer last said when asked, no engine having told.
    private var asked: JSONValue?
    private var waiting: [CheckedContinuation<JSONValue?, Error>] = []

    func follow() { lock.withLock { followed = true } }

    /// The health already had, without asking.
    var known: JSONValue? { lock.withLock { health } }
    var chatBootstrap: Bool { lock.withLock { servesChatBootstrap } }
    /// `known`, else what it last answered.
    var said: JSONValue? { lock.withLock { health ?? asked } }

    func take(_ health: JSONValue?, chatBootstrap: Bool = false) {
        let health = health ?? .object([:])
        let waiters = lock.withLock {
            self.health = health
            servesChatBootstrap = chatBootstrap
            defer { waiting = [] }
            return waiting
        }
        for waiter in waiters { waiter.resume(returning: health) }
    }

    /// The engine paused: those waiting ask the computer themselves.
    func letGo() {
        let waiters = lock.withLock {
            followed = false
            defer { waiting = [] }
            return waiting
        }
        for waiter in waiters { waiter.resume(returning: nil) }
    }

    /// A bootstrap failed: those waiting ask the computer themselves.
    func missed() {
        let waiters = lock.withLock {
            defer { waiting = [] }
            return waiting
        }
        for waiter in waiters { waiter.resume(returning: nil) }
    }

    /// The engine stopped (signed out, removed): nothing is asked of its
    /// computer again, and those waiting are told so.
    func close() {
        let waiters = lock.withLock {
            followed = false
            ended = true
            defer { waiting = [] }
            return waiting
        }
        for waiter in waiters { waiter.resume(throwing: CancellationError()) }
    }

    func value(asking ask: () async throws -> JSONValue) async throws -> JSONValue {
        let (known, follows, over) = lock.withLock { (health, followed, ended) }
        if let known { return known }
        guard !over else { throw CancellationError() }
        guard follows else { return try await answered(ask) }
        let taken: JSONValue? = try await withCheckedThrowingContinuation { (waiter: CheckedContinuation<JSONValue?, Error>) in
            lock.withLock {
                if let health { waiter.resume(returning: health) }
                else if ended { waiter.resume(throwing: CancellationError()) }
                else if followed { waiting.append(waiter) }
                else { waiter.resume(returning: nil) }
            }
        }
        if let taken { return taken }
        return try await answered(ask)
    }

    private func answered(_ ask: () async throws -> JSONValue) async throws -> JSONValue {
        let value = try await ask()
        lock.withLock { asked = value }
        return value
    }
}

/// How many chat history reads are on their way (`AgentClient.chatReads`).
public final class ChatReads: @unchecked Sendable {
    private let lock = NSLock()
    private var reading = 0
    private var waiting: [CheckedContinuation<Void, Never>] = []
    private var warming = false
    private var queued: [CheckedContinuation<Void, Never>] = []
    @TaskLocal static var speculative = false

    /// The sidebar starts one at a time. A stream reset can also wake
    /// several kept conversations together. Serialize those reads too,
    /// without ever making an open, a picture or a sync stage wait on us.
    func warm<T: Sendable>(_ read: @Sendable () async throws -> T) async throws -> T {
        await withCheckedContinuation { waiter in
            lock.withLock { queued.append(waiter) }
            startNext()
        }
        defer {
            lock.withLock { warming = false }
            startNext()
        }
        try Task.checkCancellation()
        return try await Self.$speculative.withValue(true, operation: read)
    }

    private func startNext() {
        let next: CheckedContinuation<Void, Never>? = lock.withLock {
            guard !warming, reading == 0, !queued.isEmpty else { return nil }
            warming = true
            return queued.removeFirst()
        }
        next?.resume()
    }

    public func began() { lock.withLock { reading += 1 } }

    public func ended() {
        let waiters = lock.withLock {
            reading -= 1
            guard reading == 0 else { return [CheckedContinuation<Void, Never>]() }
            defer { waiting = [] }
            return waiting
        }
        for waiter in waiters { waiter.resume() }
        startNext()
    }

    /// Returns once no chat history read is on its way.
    public func landed() async {
        await withCheckedContinuation { (waiter: CheckedContinuation<Void, Never>) in
            let now = lock.withLock {
                if reading == 0 { return true }
                waiting.append(waiter)
                return false
            }
            if now { waiter.resume() }
        }
    }
}
