import Foundation

/// A task or bot the person is about to start: compose opens its
/// conversation empty, and nothing exists on the computer until its first
/// message is sent, which makes it, as the kind and name chosen then say,
/// and then goes into it. Left unsent, it never existed anywhere but here.
///
/// On a server that keeps task drafts (`capabilities.taskDrafts`) it is a
/// draft task instead: made at once (`POST /v0/tasks` with `draft: true`),
/// private to the person until its first message publishes it, so what is
/// typed is its own agent's draft and it waits in Recent like any task.
///
/// The phone names the task, its workspace and its conversation, so the
/// conversation is the same before and after it is made; the computer
/// takes those names, and the same task ID asked for again answers the
/// same task, so a retry never makes a second one.
public actor NewTask {
    public enum Kind: String, Codable, Equatable, Sendable {
        case task
        case bot
    }

    /// What it will be made as: a task unless a bot was chosen, and the
    /// name given, blank for the computer to name it from its first message.
    /// A task may be private (`capabilities.privateTasks`): its owner's
    /// alone for good, and deleted `selfDestructAfterMs` after it is made
    /// when that is set.
    public struct Choice: Codable, Equatable, Sendable {
        public var kind: Kind
        public var name: String
        public var isPrivate: Bool
        public var selfDestructAfterMs: Double?

        public init(kind: Kind = .task, name: String = "", isPrivate: Bool = false, selfDestructAfterMs: Double? = nil) {
            self.kind = kind
            self.name = name
            self.isPrivate = isPrivate
            self.selfDestructAfterMs = selfDestructAfterMs
        }

        /// Private and its timer as the computer is to have them: a timer
        /// only on a private task.
        var privacy: Privacy {
            Privacy(isPrivate: kind == .task && isPrivate, selfDestructAfterMs: kind == .task && isPrivate ? selfDestructAfterMs : nil)
        }

        enum CodingKeys: String, CodingKey { case kind, name, isPrivate, selfDestructAfterMs }

        /// Work kept from before Private: shared, no timer.
        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            kind = try container.decode(Kind.self, forKey: .kind)
            name = try container.decode(String.self, forKey: .name)
            isPrivate = try container.decodeIfPresent(Bool.self, forKey: .isPrivate) ?? false
            selfDestructAfterMs = try container.decodeIfPresent(Double.self, forKey: .selfDestructAfterMs)
        }
    }

    struct Privacy: Equatable, Sendable {
        var isPrivate: Bool
        var selfDestructAfterMs: Double?
    }

    public nonisolated let identity: Identity
    /// Started by a voice call rather than compose.
    public nonisolated let byVoice: Bool
    /// Made as a draft task the moment it opens (`Store.newTask`), not by
    /// its first message.
    public nonisolated let isDraft: Bool
    /// The conversation's ID as named here, until the computer gives its own.
    public nonisolated var agentId: String { identity.agentId }

    private let client: AgentClient
    private let mutationId = ClientID.make()
    /// The exact request the outbox can finish even after compose is gone.
    /// A draft may already have reached the server without an answer.
    struct Creation: Codable, Equatable, Sendable {
        let identity: Identity
        let mutationId: String
        let choice: Choice
        let draft: Bool

        func make(on client: AgentClient) async throws -> String {
            switch choice.kind {
            case .task: try await client.createTask(identity, mutationId: mutationId, name: choice.name, draft: draft,
                                                    isPrivate: choice.privacy.isPrivate, selfDestructAfterMs: choice.privacy.selfDestructAfterMs)
            case .bot: try await client.createBot(identity, mutationId: mutationId, name: choice.name)
            }
        }
    }

    private var request: Creation?

    func creation(on client: AgentClient) throws -> Creation {
        guard self.client === client else { throw CancellationError() }
        if let request { return request }
        let request = Creation(identity: identity, mutationId: mutationId, choice: choice, draft: isDraft)
        self.request = request
        return request
    }
    private var making: Task<String, Error>?
    /// The conversation's ID once the computer has made the task.
    public private(set) var madeAgentId: String?
    private var waiting: [UUID: CheckedContinuation<String, Error>] = [:]
    /// Set on the main thread as it is chosen, read when it is made: kept
    /// with the unsent work, so compose again opens it as it was left.
    private nonisolated let chosen = Chosen()

    /// A draft's first message went: it is the person's published task now,
    /// and compose opens another.
    public private(set) var isSent = false

    public init(client: AgentClient, identity: Identity = .make(), byVoice: Bool = false, draft: Bool = false) {
        self.client = client
        self.identity = identity
        self.byVoice = byVoice
        self.isDraft = draft
    }

    public var isMade: Bool { madeAgentId != nil }

    /// Its first message was taken: a draft published.
    public func sent() {
        isSent = true
    }

    /// The kind and name as last chosen.
    public nonisolated var choice: Choice {
        get { chosen.value }
        set { chosen.value = newValue }
    }

    /// Makes the task on the computer, once: a second ask while the first
    /// is on its way shares it, and one after it was made answers at once.
    /// A failure is thrown to the ask that made it, and the next ask tries
    /// again under the same names.
    public func make() async throws -> String {
        try await make(retrying: true)
    }

    func make(retrying: Bool) async throws -> String {
        if let madeAgentId {
            try await settlePrivacy()
            return madeAgentId
        }
        if let making { return try await making.value }
        let client = client
        let identity = identity
        let request = try creation(on: client)
        let choice = request.choice
        let byVoice = byVoice
        Happenings.post(.newWorkStarted(agentId: identity.agentId))
        let attempt = Task<String, Error> {
            var tries = 0
            while true {
                do { return try await request.make(on: client) }
                catch let error as AgentClientError where (error.status ?? 500) < 500 { throw error }
                catch {
                    tries += 1
                    if !retrying || tries == 3 || error is CancellationError { throw error }
                    try await Task.sleep(for: .milliseconds(500 * tries))
                }
            }
        }
        making = attempt
        do {
            let agentId = try await withTaskCancellationHandler {
                try await attempt.value
            } onCancel: {
                if !retrying { attempt.cancel() }
            }
            // Only the first answer gets here; later sends read `madeAgentId`.
            Happenings.post(.newWorkMade(choice.kind, agentId: identity.agentId, byVoice: byVoice, .made))
            told = request.choice.privacy
            made(agentId)
            try await settlePrivacy()
            return agentId
        } catch {
            making = nil
            if !(error is CancellationError) { Happenings.post(.newWorkMade(choice.kind, agentId: identity.agentId, byVoice: byVoice, .failure(error))) }
            throw error
        }
    }

    /// A draft made before (an earlier launch, its row opened), opened again
    /// as new work: made already, as the computer keeps it.
    public func adopt(agentId: String, isPrivate: Bool) {
        guard madeAgentId == nil else { return }
        var kept = choice
        kept.isPrivate = isPrivate
        choice = kept
        told = kept.privacy
        made(agentId)
    }

    /// Waits until the task is made, for the conversation to follow it.
    /// Cancelled, it throws.
    public func made() async throws -> String {
        if let madeAgentId { return madeAgentId }
        let id = UUID()
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                if Task.isCancelled { continuation.resume(throwing: CancellationError()) }
                else { waiting[id] = continuation }
            }
        } onCancel: {
            Task { await self.cancel(id) }
        }
    }

    private func made(_ agentId: String) {
        guard madeAgentId == nil else { return }
        madeAgentId = agentId
        making = nil
        let waiters = waiting.values
        waiting = [:]
        for waiter in waiters { waiter.resume(returning: agentId) }
    }

    // MARK: Private

    /// Private and its timer as the computer last took them; nil until it
    /// is made, when the creation itself carries them.
    private var told: Privacy?
    private var settling: Task<Void, Error>?

    /// Tells the computer Private and its timer as last chosen, once it is
    /// made (a draft is made as it opens, before either is chosen): on
    /// first, then the timer; off, the timer cleared first, while the task
    /// may still take one. One at a time; a failure is thrown, and the
    /// next ask tries again. Every send waits for it, so nothing is
    /// published that the person chose to keep private.
    public func settlePrivacy() async throws {
        while let settling { try await settling.value }
        guard madeAgentId != nil, let told, told != choice.privacy else { return }
        let wanted = choice.privacy
        let client = client
        let taskId = identity.taskId
        let attempt = Task<Void, Error> {
            if wanted.isPrivate, !told.isPrivate { try await client.setTaskPrivate(taskId, true) }
            if wanted.isPrivate || told.selfDestructAfterMs != nil, wanted.selfDestructAfterMs != told.selfDestructAfterMs {
                _ = try await client.setTaskSelfDestruct(taskId, afterMs: wanted.selfDestructAfterMs)
            }
            if !wanted.isPrivate, told.isPrivate { try await client.setTaskPrivate(taskId, false) }
        }
        settling = attempt
        defer { settling = nil }
        try await attempt.value
        self.told = wanted
        // Chosen again while it was on its way.
        if choice.privacy != wanted { try await settlePrivacy() }
    }

    private func cancel(_ id: UUID) {
        waiting.removeValue(forKey: id)?.resume(throwing: CancellationError())
    }
}

private final class Chosen: @unchecked Sendable {
    private let lock = NSLock()
    private var stored = NewTask.Choice()

    var value: NewTask.Choice {
        get { lock.withLock { stored } }
        set { lock.withLock { stored = newValue } }
    }
}
