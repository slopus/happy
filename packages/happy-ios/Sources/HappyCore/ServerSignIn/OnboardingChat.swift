import HappyWire
import Foundation

// Happy Cloud's onboarding chat (happy-cluster docs/onboarding-chat.md): an
// account with no server gets a temporary one (`new-` and 26 random
// letters) whose chat, with an agent on Happy's team, ends in the server's
// real name. The phone sees only the transcript and what input the agent
// waits for. The connect flow (`CloudFlow`) knows only that the chat is
// open and that it completed; everything here is the chat's own.

public typealias ChatSetup = GenUIConnection

/// One message of the transcript. It never changes once sent.
public struct OnboardingChatItem: Codable, Equatable, Sendable, Identifiable {
    public enum Role: String, Codable, Equatable, Sendable { case agent, user }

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
    public struct Option: Codable, Equatable, Sendable, Identifiable {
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

/// What became of an answer (`POST …/messages`).
public struct OnboardingChatAnswer: Decodable, Equatable, Sendable {
    public enum Outcome: String, Decodable, Equatable, Sendable {
        /// Taken: `item` is the person's message as the transcript has it.
        case accepted
        /// The agent moved past the message it answered: dropped.
        case superseded
    }

    public var replyTo: String
    public var outcome: Outcome
    public var item: OnboardingChatItem?

    public init(replyTo: String, outcome: Outcome, item: OnboardingChatItem? = nil) {
        self.replyTo = replyTo; self.outcome = outcome; self.item = item
    }

    private enum CodingKeys: String, CodingKey { case replyTo = "reply_to", outcome, item }
}

/// The account service assigns this once. Only an explicit `happy` uses the app avatar.
public enum InterviewAvatar: String, CaseIterable, Decodable, Sendable {
    case founder, happy

    public init(from decoder: Decoder) throws {
        self = (try? decoder.singleValueContainer().decode(String.self)) == "happy" ? .happy : .founder
    }
}

/// One read of the chat (`GET …/onboarding-chat`), and the answer to a
/// message sent, which also says what became of it (`answer`).
public struct OnboardingChatRead: Decodable, Equatable, Sendable {
    public var status: OnboardingChatStatus
    /// Those after the cursor read after; all of them without one.
    public var items: [OnboardingChatItem]
    /// Matters only while `waiting`; otherwise `none`.
    public var input: OnboardingChatInput
    /// The agent item the input answers: an answer's `reply_to`.
    public var awaiting: String?
    public var textReplyTo: String?
    public var server: CloudServer
    public var cursor: String
    public var answer: OnboardingChatAnswer?
    private var avatar: InterviewAvatar?
    public var interviewer: InterviewAvatar { avatar ?? .founder }
    private var question: JSONValue?
    private var setup: JSONValue?
    private enum CodingKeys: String, CodingKey {
        case status, items, input, awaiting, server, cursor, answer, avatar, textReplyTo = "text_reply_to", question = "question_ui", setup = "setup_ui"
    }
    public var questionUI: OnboardingQuestion? {
        guard status == .waiting, let awaiting, !awaiting.isEmpty,
              case .options(let options) = input, let question else { return nil }
        return OnboardingQuestion(question, awaiting: awaiting, options: options)
    }
    public var setupUI: ConnectionStack? {
        status == .completable ? setup.flatMap(ConnectionStack.init) : nil
    }

    public init(status: OnboardingChatStatus, items: [OnboardingChatItem], input: OnboardingChatInput, awaiting: String?, server: CloudServer,
                cursor: String, answer: OnboardingChatAnswer? = nil, setupUI: JSONValue? = nil, questionUI: JSONValue? = nil, textReplyTo: String? = nil) {
        self.status = status; self.items = items; self.input = input; self.awaiting = awaiting; self.server = server; self.cursor = cursor
        self.answer = answer
        self.textReplyTo = textReplyTo
        question = questionUI
        setup = setupUI
    }
}

/// What the person sends: their words, or an option picked.
public enum OnboardingChatReply: Codable, Equatable, Sendable {
    case text(String)
    case option(OnboardingChatInput.Option)

    public var text: String {
        switch self {
        case .text(let text): text
        case .option(let option): option.label
        }
    }
}

/// Why the chat's API said no, beyond `CloudAccountError`'s. Each is final:
/// sending the same again gets the same answer.
public enum OnboardingChatError: Error, Equatable, Sendable {
    /// `409 unavailable`: the chat is off; make a server by name instead.
    case unavailable
    /// `409 limit`: the waitlist's one server per account.
    case limit
    /// `404 unknown_message`: the message answered isn't the chat's.
    case unknownMessage
    /// `422 invalid_answer`: not an answer the input takes.
    case invalidAnswer(String?)
    /// `413`: longer than a message may be (4 KB).
    case tooLong
    /// `429`: past the limits (200 messages).
    case tooMany
    /// `409` on complete: the chat isn't completable.
    case notCompletable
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
    /// `POST …/messages`: the answer to the agent item `replyTo`, which is
    /// also its idempotency key, so it is taken once however often it is sent.
    func sendOnboardingChat(_ server: String, replyTo: String, reply: OnboardingChatReply) async throws -> OnboardingChatRead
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
        // The cursor is opaque: every character but the unreserved ones is
        // percent-encoded, `+` included, which a query would otherwise read as a space.
        let after = cursor.map { "after=" + ($0.addingPercentEncoding(withAllowedCharacters: Self.unreserved) ?? $0) + "&" } ?? ""
        return try await chatCall("GET", Self.chatPath(server) + "?" + after + "wait=\(min(max(wait, 0), 25))", as: OnboardingChatRead.self)
    }

    public func sendOnboardingChat(_ server: String, replyTo: String, reply: OnboardingChatReply) async throws -> OnboardingChatRead {
        var body = ["reply_to": replyTo]
        switch reply {
        case .text(let text): body["text"] = text
        case .option(let option): body["option_id"] = option.id
        }
        return try await chatCall("POST", Self.chatPath(server) + "/messages", body: try JSONEncoder().encode(body), as: OnboardingChatRead.self)
    }

    public func completeOnboardingChat(_ server: String) async throws -> CloudServer {
        try await chatCall("POST", Self.chatPath(server) + "/complete", body: Data("{}".utf8), as: ServerAnswer.self).server
    }

    private static let unreserved = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")

    private static func chatPath(_ server: String) -> String {
        "/v1/servers/" + (server.addingPercentEncoding(withAllowedCharacters: unreserved) ?? server) + "/onboarding-chat"
    }

    private func chatCall<T: Decodable>(_ method: String, _ path: String, body: Data? = nil, as: T.Type) async throws -> T {
        let response = try await send(method, url: URL(string: HappyCloud.api + path)!, body: body, refuse: { Self.chatRefusal($0) })
        guard let value = try? JSONDecoder().decode(T.self, from: response.body) else { throw CloudAccountError.invalidResponse }
        return value
    }

    /// The chat's refusals name themselves in `error` (or `code`); any
    /// other is the account's as usual, a 401 the session's.
    private static func chatRefusal(_ response: HTTPResponse) -> any Error {
        struct Failure: Decodable { let code: String?; let error: String?; let message: String? }
        let failure = try? JSONDecoder().decode(Failure.self, from: response.body)
        let names = [failure?.error, failure?.code].compactMap { $0 }
        switch response.status {
        case 404 where names.contains("unknown_message"): return OnboardingChatError.unknownMessage
        case 409 where names.contains("unavailable"): return OnboardingChatError.unavailable
        case 409 where names.contains("limit"): return OnboardingChatError.limit
        case 409 where names.contains("not_completable"): return OnboardingChatError.notCompletable
        case 413: return OnboardingChatError.tooLong
        case 422: return OnboardingChatError.invalidAnswer(failure?.message)
        case 429: return OnboardingChatError.tooMany
        default: return refusal(response)
        }
    }
}

/// The answer on its way, kept on the phone until the server has said what
/// became of it, so it is sent again after the app was killed. One per
/// server at most. `standard` keeps it in UserDefaults; `memory` only for
/// the process (previews).
public struct OnboardingChatPendingStore: Sendable {
    public struct Pending: Codable, Equatable, Sendable {
        public var replyTo: String
        public var reply: OnboardingChatReply
        public init(replyTo: String, reply: OnboardingChatReply) { self.replyTo = replyTo; self.reply = reply }
    }

    public var load: @Sendable (String) -> Pending?
    public var save: @Sendable (String, Pending?) -> Void

    public init(load: @escaping @Sendable (String) -> Pending?, save: @escaping @Sendable (String, Pending?) -> Void) {
        self.load = load
        self.save = save
    }

    public static let standard: OnboardingChatPendingStore = {
        let key: @Sendable (String) -> String = { "happy-ios:onboarding-chat-pending:" + $0 }
        return OnboardingChatPendingStore(
            load: { server in UserDefaults.standard.data(forKey: key(server)).flatMap { try? JSONDecoder().decode(Pending.self, from: $0) } },
            save: { server, pending in
                if let pending, let data = try? JSONEncoder().encode(pending) {
                    UserDefaults.standard.set(data, forKey: key(server))
                } else {
                    UserDefaults.standard.removeObject(forKey: key(server))
                }
            })
    }()

    public static func memory() -> OnboardingChatPendingStore {
        final class Box: @unchecked Sendable {
            let lock = NSLock()
            var kept: [String: Pending] = [:]
        }
        let box = Box()
        return OnboardingChatPendingStore(
            load: { server in box.lock.withLock { box.kept[server] } },
            save: { server, pending in box.lock.withLock { box.kept[server] = pending } })
    }
}

/// What the chat's screen draws: the transcript, what the agent is doing,
/// and the answer on its way, if any.
public struct OnboardingChatState: Equatable, Sendable {
    /// Why something didn't go through, for the screen to say.
    public enum Reason: Equatable, Sendable {
        /// The message answered isn't the chat's (`404`).
        case unknownMessage
        /// Not an answer the input takes (`422`), with the server's words.
        case invalidAnswer(String?)
        /// Longer than a message may be (`413`).
        case tooLong
        /// Past the chat's limits (`429`).
        case tooMany
        /// Complete before the chat was finished.
        case notCompletable
        /// An answer the phone couldn't read, or a request it couldn't make.
        case unreadable
        /// Another refusal, with the API's sentence if it gave one.
        case refused(String?)

        init(_ error: any Error) {
            switch error {
            case OnboardingChatError.unknownMessage: self = .unknownMessage
            case OnboardingChatError.invalidAnswer(let message): self = .invalidAnswer(message)
            case OnboardingChatError.tooLong: self = .tooLong
            case OnboardingChatError.tooMany: self = .tooMany
            case OnboardingChatError.notCompletable: self = .notCompletable
            case CloudAccountError.refused(_, _, let message): self = .refused(message.flatMap { $0.isEmpty ? nil : $0 })
            case CloudAccountError.invalidResponse, is DecodingError, is EncodingError: self = .unreadable
            default: self = .refused(nil)
            }
        }
    }

    /// What went wrong for good: said inline. Only a read offers Try again;
    /// a send gives its input back, and Complete can be tapped again.
    public enum Problem: Equatable, Sendable {
        case read(Reason)
        case send(Reason)
        case complete(Reason)
    }

    public var items: [OnboardingChatItem] = []
    public var questionUI: OnboardingQuestion?
    public var avatar: InterviewAvatar?
    public var setupUI: ConnectionStack?
    /// nil until the first read answers.
    public var status: OnboardingChatStatus?
    public var input: OnboardingChatInput = .none
    /// The agent item the input answers.
    public var awaiting: String?
    private var textReplyTo: String?
    public var server: CloudServer?
    /// The answer on its way: shown as sending, the input hidden, until the
    /// server says it was accepted or superseded.
    public var sending: OnboardingChatPendingStore.Pending?
    /// Several tries in a row haven't reached the server: a quiet hint.
    public var reconnecting = false
    public var problem: Problem?
    /// Complete is on its way.
    public var completing = false
    /// The account's session ended under the chat: nothing more is read.
    public var signedOut = false
    /// The words of a send refused for good, given back to the field.
    public var returned: String?

    public init() {}

    /// The agent is writing: the typing indicator. Before the first read
    /// answers it is too, since the agent speaks first.
    public var typing: Bool {
        guard sending == nil, !signedOut else { return false }
        if case .read? = problem { return false }
        return status == nil || status == .working
    }

    /// What goes under the transcript: exactly what `input` says, only
    /// while the agent waits on an item and nothing is on its way.
    public var shownInput: OnboardingChatInput {
        guard status == .waiting, awaiting != nil, sending == nil else { return .none }
        if case .read? = problem { return .none }
        return input
    }

    /// The text composer is independent of the suggested answers. A delta can
    /// name a message in the previous page, so validate after merging the items.
    public var composerReplyTo: String? {
        guard !signedOut, !completing, sending == nil else { return nil }
        if case .read? = problem { return nil }
        if case .text = shownInput { return awaiting }
        guard let id = textReplyTo, !id.isEmpty, items.last?.role == .agent, items.last?.id == id else { return nil }
        if status == .completable { return id }
        if case .options = shownInput, awaiting == id { return id }
        return nil
    }

    /// Complete and a text reply on the same turn are mutually exclusive.
    public var completable: Bool { sending == nil && (status == .completable || status == .completed) }

    /// `read` applied: its items added once each, the rest replaced.
    mutating func apply(_ read: OnboardingChatRead) {
        var known = Set(items.map(\.id))
        for item in read.items where known.insert(item.id).inserted { items.append(item) }
        if let item = read.answer?.item, known.insert(item.id).inserted { items.append(item) }
        if textReplyTo != read.textReplyTo || awaiting != read.awaiting { returned = nil }
        if case .send? = problem, textReplyTo != read.textReplyTo { problem = nil }
        textReplyTo = read.textReplyTo
        status = read.status
        avatar = read.interviewer
        questionUI = read.questionUI
        setupUI = items.last?.role == .agent ? read.setupUI : nil
        input = read.status == .waiting ? read.input : .none
        let asking = read.status == .waiting ? read.awaiting : nil
        // A send refused for good is said until the agent asks something else.
        if case .send? = problem, asking != awaiting { problem = nil }
        awaiting = asking
        server = read.server
    }
}

/// One onboarding chat, while its screen is up: reads it, long-polling
/// while on screen (`resume`, `pause`), sends the person's answer until the
/// server says what became of it, and completes it. A try that doesn't
/// reach the server (offline, a timeout, a 5xx) is made again, the same,
/// for as long as the chat is on screen: after 1 s, doubling to 30 s, with
/// jitter. Off the main thread; every change goes to `changed`.
public actor OnboardingChat {
    public nonisolated let server: String
    private let api: any OnboardingChatAPI
    private let store: OnboardingChatPendingStore
    private let changed: @Sendable (OnboardingChatState) -> Void
    private var completed: (@Sendable (CloudServer) -> Void)?
    private var state = OnboardingChatState() { didSet { if state != oldValue { changed(state) } } }
    private var cursor: String?
    /// Reading, sending or completing: one at a time, so an older read
    /// never lands after a send's answer.
    private var work: Task<Void, Never>?
    /// Which `work` is current: a cancelled one ending late leaves the next alone.
    private var generation = 0
    private var onScreen = false
    private var wantsComplete = false
    /// How long one read waits for something new.
    static let wait = 25
    /// Failed tries in a row before the hint shows.
    static let hintAfter = 3

    /// Seconds before try `n + 1` after `n + 1` failures: 1 s doubling to
    /// 30 s, then ±20%.
    public static func backoff(_ n: Int, jitter: Double = Double.random(in: 0.8...1.2)) -> Double {
        min(30, pow(2, Double(min(n, 5)))) * jitter
    }

    public init(server: String, api: any OnboardingChatAPI, store: OnboardingChatPendingStore = .standard,
                changed: @escaping @Sendable (OnboardingChatState) -> Void) {
        self.server = server
        self.api = api
        self.store = store
        self.changed = changed
    }

    /// Called with the named server once Complete went through.
    public func onCompleted(_ completed: @escaping @Sendable (CloudServer) -> Void) { self.completed = completed }

    /// On screen: send what is pending (kept from before a kill), complete
    /// if asked, else read; then long-poll until `pause`.
    public func resume() {
        if state.sending == nil, let kept = store.load(server) { state.sending = kept }
        onScreen = true
        next()
    }

    /// Off screen: nothing more is sent or read until `resume`.
    public func pause() {
        onScreen = false
        stop()
    }

    /// The person's words, or an option, answering the item the agent waits on.
    public func send(_ reply: OnboardingChatReply, replyingTo awaiting: String) {
        guard onScreen, !state.signedOut, !state.completing, !awaiting.isEmpty else { return }
        switch reply {
        case .text(let text):
            guard state.composerReplyTo == awaiting, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        case .option(let option):
            guard state.awaiting == awaiting, case .options(let options) = state.shownInput, options.contains(option) else { return }
        }
        let pending = OnboardingChatPendingStore.Pending(replyTo: awaiting, reply: reply)
        store.save(server, pending)
        if case .send? = state.problem { state.problem = nil }
        state.returned = nil
        state.sending = pending
        stop()
        next()
    }

    /// Try again after a read failed for good.
    public func retry() {
        guard case .read? = state.problem else { return }
        state.problem = nil
        next()
    }

    /// Complete: tried until it goes through (`onCompleted`) or is refused for good.
    public func complete(offer: String?) {
        guard onScreen, !state.signedOut, state.completable, !wantsComplete, state.items.last?.id == offer else { return }
        wantsComplete = true
        state.completing = true
        if case .complete? = state.problem { state.problem = nil }
        stop()
        next()
    }

    private func stop() {
        generation += 1
        work?.cancel()
        work = nil
    }

    /// Whatever comes first: the answer pending, Complete, or reading.
    private func next() {
        guard onScreen, work == nil, !state.signedOut else { return }
        generation += 1
        let current = generation
        var readFailed = false
        if case .read? = state.problem { readFailed = true }
        if let pending = state.sending {
            work = Task { [weak self] in await self?.deliver(pending, current) }
        } else if wantsComplete {
            work = Task { [weak self] in await self?.completing(current) }
        } else if !readFailed {
            work = Task { [weak self] in await self?.reads(current) }
        }
    }

    private func finished(_ current: Int) {
        guard generation == current else { return }
        work = nil
        next()
    }

    /// Runs `call` until it answers or fails for good: a try that doesn't
    /// reach the server waits out the backoff and goes again. nil: cancelled.
    private func tried<T: Sendable>(_ current: Int, _ call: () async throws -> T) async -> Result<T, any Error>? {
        var failures = 0
        while generation == current, !Task.isCancelled {
            do {
                let value = try await call()
                guard generation == current else { return nil }
                state.reconnecting = false
                return .success(value)
            } catch {
                guard generation == current, !Task.isCancelled, !(error is CancellationError) else { return nil }
                guard Self.transient(error) else {
                    state.reconnecting = false
                    return .failure(error)
                }
                failures += 1
                if failures >= Self.hintAfter { state.reconnecting = true }
                try? await Task.sleep(for: .seconds(Self.backoff(failures - 1)))
            }
        }
        return nil
    }

    /// A try that may go through if made again: the request didn't get an
    /// answer (the network, a timeout, the session's refresh not reached), or
    /// the server's own trouble (5xx, 408). Everything else is final: a
    /// refusal (4xx), the session ending, and anything the phone itself
    /// failed at, such as encoding a request or reading a 200, which would
    /// fail the same way forever.
    static func transient(_ error: any Error) -> Bool {
        switch error {
        case CloudAccountError.refused(let status, _, _): status >= 500 || status == 408
        case OAuthError.network: true
        case let error as URLError: ![.badURL, .unsupportedURL].contains(error.code)
        default: false
        }
    }

    private func reads(_ current: Int) async {
        // The first read answers at once, so the screen fills; then each waits.
        var wait = cursor == nil ? 0 : Self.wait
        while generation == current, onScreen {
            let after = cursor, seconds = wait
            switch await tried(current, { try await api.onboardingChat(server, after: after, wait: seconds) }) {
            case .success(let read)?:
                take(read)
                wait = Self.wait
            case .failure(let error)?:
                if case CloudAccountError.signInRequired = error { return ended() }
                state.problem = .read(.init(error))
                return finished(current)
            case nil: return
            }
        }
    }

    private func deliver(_ pending: OnboardingChatPendingStore.Pending, _ current: Int) async {
        switch await tried(current, { try await api.sendOnboardingChat(server, replyTo: pending.replyTo, reply: pending.reply) }) {
        case .success(let read)?:
            // Accepted or superseded, it is settled: the read says what is
            // now, in the same change, so the answer sent becomes the
            // transcript's item without a moment between.
            store.save(server, nil)
            var next = state
            next.sending = nil
            next.apply(read)
            cursor = read.cursor
            state = next
        case .failure(let error)?:
            if case CloudAccountError.signInRequired = error { return ended() }
            store.save(server, nil)
            var next = state
            next.sending = nil
            next.problem = .send(.init(error))
            if case .text(let words) = pending.reply { next.returned = words }
            state = next
        case nil: return
        }
        finished(current)
    }

    private func completing(_ current: Int) async {
        guard let result = await tried(current, { try await api.completeOnboardingChat(server) }) else { return }
        wantsComplete = false
        state.completing = false
        switch result {
        case .success(let named):
            completed?(named)
            // The flow connects; nothing more to read here.
            onScreen = false
            work = nil
        case .failure(let error):
            if case CloudAccountError.signInRequired = error { return ended() }
            state.problem = .complete(.init(error))
            finished(current)
        }
    }

    private func take(_ read: OnboardingChatRead) {
        state.apply(read)
        cursor = read.cursor
    }

    private func ended() {
        state.signedOut = true
        onScreen = false
        stop()
    }
}
