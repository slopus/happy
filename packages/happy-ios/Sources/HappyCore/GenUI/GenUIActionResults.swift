import Foundation
import HappyWire

/// The card a Gen UI action sits in (the cluster's API.md, "Gen UI action
/// results"): a stored version of an artifact, the catalog's or a task's, or the inline card a tool call
/// showed and the server recorded with its result (`request_secret`'s).
/// Results, answers and submissions are keyed by it.
public enum GenUICard: Hashable, Sendable {
    case version(ArtifactSource, version: Int)
    case toolCall(agentId: String, callId: String)

    /// Where the card's elements are submitted.
    public var actionsPath: String {
        switch self {
        case .version(let source, let version): "\(source.path)/versions/\(version)/actions"
        case .toolCall(let agentId, let callId): "/v0/agents/\(AgentClient.escape(agentId))/tool-calls/\(AgentClient.escape(callId))/actions"
        }
    }

    /// Whether `agentId`'s chat says what came of it. A task's artifact is
    /// its own agent's alone, whoever wrote the version.
    public func isTold(by agentId: String) -> Bool {
        if case .version(.task(let id), _) = self { return id == agentId }
        return true
    }

    /// The name its answers are kept under on a client: a version's
    /// `<ArtifactSource.key>/<version>`, a tool call's the same identity its chat
    /// block draws under (`message/<agent>/<call>`).
    public var answersKey: String {
        switch self {
        case .version(let source, let version): "\(source.key)/\(version)"
        case .toolCall(let agentId, let callId): "message/\(agentId)/\(callId)"
        }
    }
}

/// What came of one element of a Gen UI card (the cluster's
/// API.md, "Gen UI action results"): the same object in a submission's
/// answer (`action`) and the message the origin agent was told with
/// (`metadata.genUiAction`), from which cards are joined. It holds IDs and
/// a display name only, never a value. Shared: whoever sees the chat sees it.
public struct GenUIActionResult: Equatable, Sendable, Codable {
    public enum Outcome: Equatable, Sendable {
        public struct Plugin: Equatable, Sendable, Codable {
            public var id: String
            public var installationIds: [String]

            public init(id: String, installationIds: [String] = []) {
                self.id = id
                self.installationIds = installationIds
            }
        }

        public struct Secret: Equatable, Sendable, Codable {
            public var id: String
            public init(id: String) { self.id = id }
        }

        /// Done. What it made, when known: an optimistic new secret has no ID yet.
        case success(plugin: Plugin?, secret: Secret?)
        case failure(code: String, message: String?)
        /// A type this build doesn't know: drawn as nothing, never an error.
        case unknown(String)
    }

    public var card: GenUICard
    public var element: String
    /// The action's type: `plugin`, `cluster_secret` or `handbook_apply`.
    public var kind: String
    /// The plugin's or the secret's name, or the handbook pages' titles.
    public var title: String?
    public var userId: String?
    /// When, in ms.
    public var at: Double
    /// The message the origin agent was told with; nil when none was.
    public var messageId: String?
    public var outcome: Outcome

    public init(card: GenUICard, element: String, kind: String, title: String? = nil, userId: String? = nil, at: Double,
                messageId: String? = nil, outcome: Outcome) {
        self.card = card
        self.element = element
        self.kind = kind
        self.title = title
        self.userId = userId
        self.at = at
        self.messageId = messageId
        self.outcome = outcome
    }

    public var isFailure: Bool { if case .failure = outcome { true } else { false } }
    public var isKnown: Bool { if case .unknown = outcome { false } else { true } }
    public var isPlugin: Bool { kind == "plugin" }
    public var isHandbookApply: Bool { kind == "handbook_apply" }

    /// The secret a success saved: its form reopens on it.
    public var secretId: String? {
        if case .success(_, let secret?) = outcome { return secret.id }
        return nil
    }

    private enum CodingKeys: String, CodingKey { case artifactId, taskArtifactId, version, toolCall, element, kind, title, userId, at, messageId, outcome }
    private enum ToolCallKeys: String, CodingKey { case agentId, callId }
    private enum OutcomeKeys: String, CodingKey { case type, plugin, secret, code, message }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        // An inline card is named by its tool call, an artifact's by its version, the
        // catalog's or a task's: a result has exactly one of the three. One that
        // names more is no card's, or a chosen ID could mark another's.
        let named = [CodingKeys.artifactId, .taskArtifactId, .toolCall].filter { c.contains($0) && (try? c.decodeNil(forKey: $0)) != true }
        guard named.count == 1 else { throw DecodingError.dataCorrupted(.init(codingPath: c.codingPath, debugDescription: "names \(named.count) cards")) }
        if named[0] == .toolCall {
            let call = try c.nestedContainer(keyedBy: ToolCallKeys.self, forKey: .toolCall)
            let agentId = try call.decode(String.self, forKey: .agentId), callId = try call.decode(String.self, forKey: .callId)
            guard !agentId.isEmpty, !callId.isEmpty else { throw DecodingError.dataCorruptedError(forKey: .toolCall, in: c, debugDescription: "empty tool call") }
            card = .toolCall(agentId: agentId, callId: callId)
        } else {
            let id = try c.decode(String.self, forKey: named[0])
            card = .version(named[0] == .taskArtifactId ? .task(id) : .catalog(id), version: try c.decode(Int.self, forKey: .version))
        }
        element = try c.decode(String.self, forKey: .element)
        kind = try c.decode(String.self, forKey: .kind)
        title = try? c.decodeIfPresent(String.self, forKey: .title)
        userId = try? c.decodeIfPresent(String.self, forKey: .userId)
        at = (try? c.decodeIfPresent(Double.self, forKey: .at)) ?? 0
        messageId = try? c.decodeIfPresent(String.self, forKey: .messageId)
        let o = try c.nestedContainer(keyedBy: OutcomeKeys.self, forKey: .outcome)
        switch try o.decode(String.self, forKey: .type) {
        case "success":
            outcome = .success(plugin: try? o.decodeIfPresent(Outcome.Plugin.self, forKey: .plugin),
                               secret: try? o.decodeIfPresent(Outcome.Secret.self, forKey: .secret))
        case "failure":
            outcome = .failure(code: (try? o.decodeIfPresent(String.self, forKey: .code)) ?? "", message: try? o.decodeIfPresent(String.self, forKey: .message))
        case let other:
            outcome = .unknown(other)
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        switch card {
        case .version(let source, let version):
            try c.encode(source.id, forKey: source.isTask ? .taskArtifactId : .artifactId)
            try c.encode(version, forKey: .version)
        case .toolCall(let agentId, let callId):
            var call = c.nestedContainer(keyedBy: ToolCallKeys.self, forKey: .toolCall)
            try call.encode(agentId, forKey: .agentId)
            try call.encode(callId, forKey: .callId)
        }
        try c.encode(element, forKey: .element)
        try c.encode(kind, forKey: .kind)
        try c.encodeIfPresent(title, forKey: .title)
        try c.encodeIfPresent(userId, forKey: .userId)
        try c.encode(at, forKey: .at)
        try c.encode(messageId, forKey: .messageId)
        var o = c.nestedContainer(keyedBy: OutcomeKeys.self, forKey: .outcome)
        switch outcome {
        case .success(let plugin, let secret):
            try o.encode("success", forKey: .type)
            try o.encodeIfPresent(plugin, forKey: .plugin)
            try o.encodeIfPresent(secret, forKey: .secret)
        case .failure(let code, let message):
            try o.encode("failure", forKey: .type)
            try o.encode(code, forKey: .code)
            try o.encodeIfPresent(message, forKey: .message)
        case .unknown(let type):
            try o.encode(type, forKey: .type)
        }
    }
}

/// One version's results, element by element, joined on this phone: what
/// the messages loaded for the origin agent's conversation say (its
/// optimistic copies included), and this phone's own submission in flight
/// or refused. An element's state is the newest of them by `at`; nothing
/// else marks it.
public struct GenUIActionBoard: Equatable, Sendable {
    private var messages: [String: GenUIActionResult] = [:]
    private var local: [String: GenUIActionResult] = [:]

    public init() {}

    /// What the loaded messages say of this version now, in place of what
    /// they said before: a message gone takes its mark with it.
    public mutating func join(_ results: [GenUIActionResult]) {
        var newest: [String: GenUIActionResult] = [:]
        for result in results where newest[result.element].map({ $0.at <= result.at }) ?? true { newest[result.element] = result }
        messages = newest
    }

    /// This phone's own result for `element`; nil takes it back.
    public mutating func setLocal(_ element: String, _ result: GenUIActionResult?) {
        local[element] = result
    }

    public func result(_ element: String) -> GenUIActionResult? {
        switch (local[element], messages[element]) {
        case (let mine?, let told?): mine.at > told.at ? mine : told
        case (let mine, let told): mine ?? told
        }
    }

    public var elements: Set<String> { Set(local.keys).union(messages.keys) }
}

/// One submission of an element (`POST /v0/artifacts/:id/versions/:n/actions`,
/// or an inline card's `POST /v0/agents/:agent/tool-calls/:call/actions`):
/// its retry key and the ID of the message the origin agent will be told
/// with, both the same on every try.
public struct GenUIActionSubmission: Equatable, Sendable {
    public var card: GenUICard
    public var element: String
    public var id: String
    public var messageId: String

    public init(card: GenUICard, element: String, id: String = ClientID.make(), messageId: String = ClientID.make()) {
        self.card = card
        self.element = element
        self.id = id
        self.messageId = messageId
    }

    /// The result drawn before the server answers: done, now, by `userId`.
    public func optimistic(kind: String, title: String?, userId: String?, at: Double = Date().timeIntervalSince1970 * 1000,
                           plugin: String? = nil, secret: String? = nil) -> GenUIActionResult {
        GenUIActionResult(card: card, element: element, kind: kind, title: title, userId: userId, at: at,
                          messageId: messageId, outcome: .success(plugin: plugin.map { .init(id: $0) }, secret: secret.map { .init(id: $0) }))
    }
}

/// What the server answered a submission.
public enum GenUIActionAnswer: Equatable, Sendable {
    /// `200`/`201`, with the stored result when it gave one.
    case stored(GenUIActionResult?)
    /// `409 not_set_up`: the plugin has no active installation yet.
    case notSetUp
    /// Refused: `404`, `409 no_origin`, any other 4xx.
    case refused(code: String, message: String?)
    /// Never reached it, or it failed (5xx): tried again under the same IDs.
    case failed

    public static func of(_ error: Error) -> GenUIActionAnswer {
        guard let error = error as? AgentClientError else { return .failed }
        switch error {
        case .status(409, let code?, _) where code == "not_set_up": return .notSetUp
        case .status(let status, _, _) where status >= 500: return .failed
        case .retryAfter(let status, _): return .refused(code: "http_\(status)", message: nil)
        case .status(let status, let code, let message): return .refused(code: code ?? "http_\(status)", message: message)
        case .revoked: return .refused(code: "revoked", message: nil)
        // A success whose body couldn't be read: it was taken.
        case .invalidResponse: return .stored(nil)
        }
    }
}

extension AgentClient {
    /// Submits an element that carries nothing of its own: a `plugin` once
    /// its plugin is set up, a `handbook_apply`. The server reads what it
    /// names from the stored document.
    public func submitAction(_ submission: GenUIActionSubmission) async throws -> GenUIActionResult? {
        struct Answer: Decodable { var action: Lossy<GenUIActionResult>? }
        let body: JSONValue = .object(["id": .string(submission.id), "element": .string(submission.element), "messageId": .string(submission.messageId)])
        let answer = try await decode(Answer.self, "POST", submission.card.actionsPath, json: body)
        return answer.action?.value
    }

    /// What the reader may do in the team's handbook (`GET /v0/handbook`'s
    /// `access`, which the handbook's policies decide); nil from a server
    /// that doesn't say.
    public func handbookRights() async throws -> GenUIHandbookRights? {
        struct Answer: Decodable {
            struct Access: Decodable { var apply: Bool?; var security: Bool? }
            var access: Access?
        }
        guard let access = try await decode(Answer.self, "GET", "/v0/handbook").access else { return nil }
        return GenUIHandbookRights(apply: access.apply == true, security: access.security == true)
    }
}

/// Each `plugin` or `handbook_apply` element's submission on one client:
/// its IDs kept for every try, one request at a time, and none once it was
/// stored. A failed try is tried again after each of `delays`; past them,
/// the next call tries again under the same IDs.
public actor GenUIActionSubmissions {
    private struct Key: Hashable { var card: GenUICard; var element: String }

    private let delays: [Duration]
    private var made: [Key: GenUIActionSubmission] = [:]
    private var stored: [Key: GenUIActionAnswer] = [:]
    private var running: [Key: Task<GenUIActionAnswer, Never>] = [:]

    public init(delays: [Duration] = [.seconds(1), .seconds(3), .seconds(10)]) {
        self.delays = delays
    }

    /// `element`'s submission: the same IDs every time it is asked.
    public func submission(card: GenUICard, element: String) -> GenUIActionSubmission {
        let key = Key(card: card, element: element)
        if let held = made[key] { return held }
        let submission = GenUIActionSubmission(card: card, element: element)
        made[key] = submission
        return submission
    }

    /// Drops what was sent from the cards of an artifact the person may no longer read.
    public func forget(_ source: ArtifactSource) {
        func of(_ key: Key) -> Bool { if case .version(source, _) = key.card { true } else { false } }
        for key in running.keys where of(key) { running[key]?.cancel() }
        made = made.filter { !of($0.key) }
        stored = stored.filter { !of($0.key) }
    }

    /// Sends `submission`, unless it was stored; a call while one runs waits for that one.
    public func submit(_ submission: GenUIActionSubmission, via client: AgentClient) async -> GenUIActionAnswer {
        let key = Key(card: submission.card, element: submission.element)
        if let stored = stored[key] { return stored }
        if let running = running[key] { return await running.value }
        let delays = delays
        let task = Task { () -> GenUIActionAnswer in
            var answer = GenUIActionAnswer.failed
            for attempt in 0...delays.count {
                do { return .stored(try await client.submitAction(submission)) }
                catch { answer = .of(error) }
                guard answer == .failed, attempt < delays.count, !Task.isCancelled else { return answer }
                try? await Task.sleep(for: delays[attempt])
            }
            return answer
        }
        running[key] = task
        let answer = await task.value
        running[key] = nil
        if case .stored = answer { stored[key] = answer }
        return answer
    }
}
