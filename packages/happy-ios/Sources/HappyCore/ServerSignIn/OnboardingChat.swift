import Foundation

// Happy Cloud's onboarding chat (happy-cluster docs/onboarding-chat.md): an
// account with no server gets a temporary one (`new-` and 26 random
// letters) whose chat, with an agent on Happy's team, ends in the server's
// real name. The phone sees only the transcript and what input the agent
// waits for. The connect flow (`CloudFlow`) knows only that the chat is
// open and that it completed; everything here is the chat's own.

/// One message of the transcript. It never changes once sent.
public struct OnboardingChatItem: Decodable, Equatable, Sendable, Identifiable {
    public enum Role: String, Decodable, Equatable, Sendable { case agent, user }

    public var id: String
    public var role: Role
    /// Markdown for the agent's (paragraphs, bold, italic, links, lists);
    /// the person's own words, or an option's label, for theirs.
    public var text: String
    /// The option a person's item picked.
    public var optionId: String?
    public var createdAt: String

    public init(id: String, role: Role, text: String, optionId: String? = nil, createdAt: String = "") {
        self.id = id; self.role = role; self.text = text; self.optionId = optionId; self.createdAt = createdAt
    }

    private enum CodingKeys: String, CodingKey { case id, role, text, optionId = "option_id", createdAt = "created_at" }
}

/// What the agent is doing.
public enum OnboardingChatStatus: String, Decodable, Equatable, Sendable {
    /// Writing: the typing indicator, no input.
    case working
    /// Waiting on the person: the input says how they answer.
    case waiting
    /// Done: Complete, under the last agent item.
    case completable
    /// Completed already (from another device, or a Complete whose answer
    /// was lost): Complete again answers the same server.
    case completed

    /// A status this build doesn't know reads as working: it shows the
    /// indicator and offers nothing to send.
    public init(from decoder: any Decoder) throws {
        self = Self(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .working
    }
}

/// How the person answers, exactly as the server says.
public enum OnboardingChatInput: Decodable, Equatable, Sendable {
    public struct Option: Decodable, Equatable, Sendable, Identifiable {
        public var id: String
        public var label: String
        public init(id: String, label: String) { self.id = id; self.label = label }
    }

    /// No input at all: hidden, not disabled.
    case none
    case text(placeholder: String?)
    case options([Option])

    private enum CodingKeys: String, CodingKey { case kind, placeholder, options }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        switch try container.decode(String.self, forKey: .kind) {
        case "text": self = .text(placeholder: try container.decodeIfPresent(String.self, forKey: .placeholder))
        case "options": self = .options(try container.decode([Option].self, forKey: .options))
        // `none`, or a kind this build doesn't know: nothing to send.
        default: self = .none
        }
    }
}

/// One read of the chat (`GET …/onboarding-chat`), and the answer to a
/// message sent.
public struct OnboardingChatRead: Decodable, Equatable, Sendable {
    public var status: OnboardingChatStatus
    /// Those after the cursor read after; all of them without one.
    public var items: [OnboardingChatItem]
    /// Matters only while `waiting`; otherwise `none`.
    public var input: OnboardingChatInput
    public var server: CloudServer
    public var cursor: String

    public init(status: OnboardingChatStatus, items: [OnboardingChatItem], input: OnboardingChatInput, server: CloudServer, cursor: String) {
        self.status = status; self.items = items; self.input = input; self.server = server; self.cursor = cursor
    }
}

/// What the person sends: their words, or an option picked.
public enum OnboardingChatReply: Equatable, Sendable {
    case text(String)
    case option(OnboardingChatInput.Option)
}

/// Why the chat's API said no, beyond `CloudAccountError`'s.
public enum OnboardingChatError: Error, Equatable, Sendable {
    /// `409 unavailable`: the chat is off; make a server by name instead.
    case unavailable
    /// `409 limit`: the waitlist's one server per account.
    case limit
    /// `409 not_waiting`: the agent isn't waiting on the person.
    case notWaiting
    /// `409` on complete: the chat isn't completable.
    case notCompletable
    /// `429`: past the limits (200 messages, 4 KB each).
    case tooMany
}

/// The account API's additions for the chat. `CloudAccount` is the real
/// one; `OnboardingChatFake` stands in for previews and screenshots.
public protocol OnboardingChatAPI: Sendable {
    /// `POST /v1/servers {onboarding_chat: true}`: a temporary server, or
    /// the account's own one whose chat is open.
    func createOnboardingChat() async throws -> CloudServer
    /// `GET /v1/servers/{id}/onboarding-chat?after&wait`: long-polls up to
    /// `wait` seconds (0…25). The first read starts the chat.
    func onboardingChat(_ server: String, after cursor: String?, wait: Int) async throws -> OnboardingChatRead
    /// `POST …/messages`. A retry sends the same `key`, so a message is
    /// taken once however often it is sent.
    func sendOnboardingChat(_ server: String, key: UUID, reply: OnboardingChatReply) async throws -> OnboardingChatRead
    /// `POST …/complete`: the server under its real name; the same again
    /// when repeated.
    func completeOnboardingChat(_ server: String) async throws -> CloudServer
}

extension CloudAccount: OnboardingChatAPI {
    private struct ServerAnswer: Decodable { let server: CloudServer }

    public func createOnboardingChat() async throws -> CloudServer {
        try await chatCall("POST", "/v1/servers", body: try JSONEncoder().encode(["onboarding_chat": true]), as: ServerAnswer.self).server
    }

    public func onboardingChat(_ server: String, after cursor: String?, wait: Int) async throws -> OnboardingChatRead {
        var parts = URLComponents()
        parts.queryItems = (cursor.map { [URLQueryItem(name: "after", value: $0)] } ?? []) + [URLQueryItem(name: "wait", value: String(min(max(wait, 0), 25)))]
        return try await chatCall("GET", Self.chatPath(server) + (parts.percentEncodedQuery.map { "?" + $0 } ?? ""), as: OnboardingChatRead.self)
    }

    public func sendOnboardingChat(_ server: String, key: UUID, reply: OnboardingChatReply) async throws -> OnboardingChatRead {
        var body = ["key": key.uuidString.lowercased()]
        switch reply {
        case .text(let text): body["text"] = text
        case .option(let option): body["option_id"] = option.id
        }
        return try await chatCall("POST", Self.chatPath(server) + "/messages", body: try JSONEncoder().encode(body), as: OnboardingChatRead.self)
    }

    public func completeOnboardingChat(_ server: String) async throws -> CloudServer {
        try await chatCall("POST", Self.chatPath(server) + "/complete", body: Data("{}".utf8), as: ServerAnswer.self).server
    }

    private static func chatPath(_ server: String) -> String {
        "/v1/servers/" + (server.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-_"))) ?? server) + "/onboarding-chat"
    }

    private func chatCall<T: Decodable>(_ method: String, _ path: String, body: Data? = nil, as: T.Type) async throws -> T {
        let response = try await send(method, url: URL(string: HappyCloud.api + path)!, body: body, refuse: { Self.chatRefusal($0) })
        guard let value = try? JSONDecoder().decode(T.self, from: response.body) else { throw CloudAccountError.invalidResponse }
        return value
    }

    /// The chat's refusals name themselves in `error` (or `code`); any
    /// other is the account's as usual, a 401 the session's.
    private static func chatRefusal(_ response: HTTPResponse) -> any Error {
        struct Failure: Decodable { let code: String?; let error: String? }
        let failure = try? JSONDecoder().decode(Failure.self, from: response.body)
        let names = [failure?.error, failure?.code].compactMap { $0 }
        if response.status == 429 { return OnboardingChatError.tooMany }
        if response.status == 409 {
            if names.contains("unavailable") { return OnboardingChatError.unavailable }
            if names.contains("limit") { return OnboardingChatError.limit }
            if names.contains("not_waiting") { return OnboardingChatError.notWaiting }
            if names.contains("not_completable") { return OnboardingChatError.notCompletable }
        }
        return refusal(response)
    }
}

/// What the chat's screen draws: the transcript, what the agent is doing,
/// and the message on its way, if any.
public struct OnboardingChatState: Equatable, Sendable {
    /// The person's message on its way, shown at once and sent until it is
    /// taken, always under the same key.
    public struct Sending: Equatable, Sendable {
        public var key: UUID
        public var reply: OnboardingChatReply
        /// It didn't go through: shown with Try again.
        public var failed: Bool

        public var text: String {
            switch reply {
            case .text(let text): text
            case .option(let option): option.label
            }
        }
    }

    /// Why something didn't go through, for the screen to say.
    public enum Reason: Equatable, Sendable {
        /// Offline, a timeout, a server error.
        case unreachable
        /// `429`: past the chat's limits.
        case tooMany
        /// Complete before the chat was finished.
        case notCompletable
        /// The API's own sentence.
        case message(String)

        init(_ error: any Error) {
            switch error {
            case OnboardingChatError.tooMany: self = .tooMany
            case OnboardingChatError.notCompletable: self = .notCompletable
            case CloudAccountError.refused(_, _, let message?) where !message.isEmpty: self = .message(message)
            default: self = .unreachable
            }
        }
    }

    /// What went wrong, shown inline under the transcript with Try again.
    public enum Problem: Equatable, Sendable {
        /// The chat couldn't be read.
        case read(Reason)
        /// The message on its way didn't go through.
        case send(Reason)
        /// Complete didn't go through.
        case complete(Reason)
    }

    public var items: [OnboardingChatItem] = []
    /// nil until the first read answers.
    public var status: OnboardingChatStatus?
    public var input: OnboardingChatInput = .none
    public var server: CloudServer?
    public var sending: Sending?
    public var problem: Problem?
    /// Complete is on its way.
    public var completing = false
    /// The account's session ended under the chat: nothing more is read.
    public var signedOut = false

    public init() {}

    /// The agent is writing: the typing indicator. Before the first read
    /// answers it is too, since the agent speaks first.
    public var typing: Bool {
        problem == nil && (sending != nil || status == nil || status == .working)
    }

    /// What goes under the transcript: exactly what `input` says, only
    /// while the agent waits and nothing is on its way.
    public var shownInput: OnboardingChatInput {
        guard status == .waiting, sending == nil, problem == nil else { return .none }
        return input
    }

    /// Complete shows under the last agent item.
    public var completable: Bool { status == .completable || status == .completed }

    /// `read` applied: its items added once each, the rest replaced.
    mutating func apply(_ read: OnboardingChatRead) {
        var known = Set(items.map(\.id))
        for item in read.items where known.insert(item.id).inserted { items.append(item) }
        status = read.status
        input = read.status == .waiting ? read.input : .none
        server = read.server
    }
}

/// One onboarding chat, while its screen is up: reads it, long-polling
/// while on screen (`resume`, `pause`), sends the person's message under
/// one idempotency key until it is taken, and completes it. Off the main
/// thread; every change goes to `changed`.
public actor OnboardingChat {
    public nonisolated let server: String
    private let api: any OnboardingChatAPI
    private let changed: @Sendable (OnboardingChatState) -> Void
    private var state = OnboardingChatState() { didSet { if state != oldValue { changed(state) } } }
    private var cursor: String?
    private var polling: Task<Void, Never>?
    private var sending: Task<Void, Never>?
    private var onScreen = false
    /// Which reading loop is current: a cancelled one ending late leaves
    /// the next alone.
    private var generation = 0
    /// How long one read waits for something new.
    static let wait = 25

    public init(server: String, api: any OnboardingChatAPI, changed: @escaping @Sendable (OnboardingChatState) -> Void) {
        self.server = server
        self.api = api
        self.changed = changed
    }

    /// On screen: read, then long-poll until `pause`.
    public func resume() {
        onScreen = true
        poll()
    }

    /// Off screen: no more reads.
    public func pause() {
        onScreen = false
        stopPolling()
    }

    private func stopPolling() {
        generation += 1
        polling?.cancel()
        polling = nil
    }

    /// The person's words, or an option: shown at once, then sent.
    public func send(_ reply: OnboardingChatReply) {
        guard state.sending == nil, state.status == .waiting else { return }
        state.sending = .init(key: UUID(), reply: reply, failed: false)
        deliver()
    }

    /// Try again: the message under its same key, the read, or nothing
    /// (Complete retries through `complete`).
    public func retry() {
        switch state.problem {
        case .send?:
            state.sending?.failed = false
            state.problem = nil
            deliver()
        case .read?:
            state.problem = nil
            poll()
        case .complete?:
            state.problem = nil
        case nil: break
        }
    }

    /// Complete: the server under its real name, or nil when it didn't go
    /// through (said inline).
    public func complete() async -> CloudServer? {
        guard state.completable, !state.completing else { return nil }
        state.completing = true
        state.problem = nil
        defer { state.completing = false }
        do {
            return try await api.completeOnboardingChat(server)
        } catch {
            if case CloudAccountError.signInRequired = error { ended() } else { state.problem = .complete(.init(error)) }
            return nil
        }
    }

    private func ended() {
        state.signedOut = true
        pause()
    }

    private func poll() {
        guard onScreen, polling == nil, sending == nil, state.problem == nil, !state.signedOut else { return }
        generation += 1
        let current = generation
        polling = Task { [weak self] in await self?.reads(current) }
    }

    private func reads(_ current: Int) async {
        defer { if generation == current { polling = nil } }
        // The first read answers at once, so the screen fills; then each waits.
        var wait = cursor == nil ? 0 : Self.wait
        while !Task.isCancelled, onScreen, generation == current {
            do {
                let read = try await api.onboardingChat(server, after: cursor, wait: wait)
                guard !Task.isCancelled, generation == current else { return }
                take(read)
                wait = Self.wait
            } catch {
                guard !Task.isCancelled, generation == current, !(error is CancellationError) else { return }
                if case CloudAccountError.signInRequired = error { return ended() }
                state.problem = .read(.init(error))
                return
            }
        }
    }

    private func take(_ read: OnboardingChatRead) {
        state.apply(read)
        cursor = read.cursor
    }

    /// Sends the message on its way; reading stops meanwhile, so an older
    /// read never lands after the answer.
    private func deliver() {
        guard let message = state.sending, sending == nil else { return }
        stopPolling()
        sending = Task { [weak self] in await self?.deliver(message) }
    }

    private func deliver(_ message: OnboardingChatState.Sending) async {
        defer {
            sending = nil
            poll()
        }
        do {
            let read = try await api.sendOnboardingChat(server, key: message.key, reply: message.reply)
            state.sending = nil
            take(read)
        } catch OnboardingChatError.notWaiting {
            // Not taken: the agent moved on; the next read says where it is.
            state.sending = nil
        } catch {
            if case CloudAccountError.signInRequired = error { return ended() }
            state.sending?.failed = true
            state.problem = .send(.init(error))
        }
    }
}
