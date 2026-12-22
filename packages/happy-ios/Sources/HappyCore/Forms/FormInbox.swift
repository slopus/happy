import Foundation
import HappyWire

/// A form changed on the server (contract 4.5), with the conversation's
/// new pending summary for the chat list (nil when nothing is left).
public enum FormEvent: Equatable, Sendable {
    case created(FormRequest, FormSummary?)
    case updated(FormRequest, FormSummary?)
    case resolved(FormRequest, FormSummary?)

    public var form: FormRequest {
        switch self { case .created(let form, _), .updated(let form, _), .resolved(let form, _): form }
    }

    public var summary: FormSummary? {
        switch self { case .created(_, let summary), .updated(_, let summary), .resolved(_, let summary): summary }
    }

    /// `form.created` / `form.updated` / `form.resolved` frames.
    public init?(type: String, payload: JSONValue) {
        guard let form = payload["form"].flatMap(FormRequest.init(json:)) else { return nil }
        let summary = payload["summary"].flatMap(FormSummary.init(json:))
        switch type {
        case "form.created": self = .created(form, summary)
        case "form.updated": self = .updated(form, summary)
        case "form.resolved": self = .resolved(form, summary)
        default: return nil
        }
    }
}

/// What the server made of an answer (`POST /v0/forms/{id}/answer`).
public enum FormReply: Equatable, Sendable {
    /// `200`: the form as it is now (also on a retry of the same answer).
    case taken(FormRequest)
    /// `409`: already answered, expired or withdrawn.
    case closed(FormRequest)
    /// `422`: these fields, by name, with the server's words.
    case invalid([String: String])
    /// `403` / `404`: nothing changed; why.
    case refused(String?)
    /// Never reached it, or it failed: the same answer may go again.
    case failed
}

/// The one seam between the tray and where forms come from: the server's
/// routes (`AgentClient`), or fixtures. Everything above it reads only
/// `FormInbox`.
public protocol FormTransport: AnyObject, Sendable {
    /// One conversation's forms, pending and resolved, in tray order.
    func forms(agentId: String) async throws -> [FormRequest]
    /// Every conversation's pending summary.
    func pending() async throws -> [FormSummary]
    func answer(formId: String, _ answer: FormAnswer) async -> FormReply
    /// Form events as they happen; it ends when the transport closes.
    func events() -> AsyncStream<FormEvent>
}

/// The forms a connection has, as the phone last heard them, and the one
/// place an answer goes from. Main thread only; reads and events are
/// awaited off it and only their result lands here.
@MainActor
public final class FormInbox {
    /// The harness's inbox, over fixtures. With a real server, each
    /// connection gets its own over its `AgentClient`
    /// (`ClientFormTransport`), once its health says `capabilities.genuiForms`.
    public static let shared = FormInbox()
    /// Set by the harness: every connection shows this one's forms in
    /// place of its server's.
    public static var fixtures: FormInbox?

    public private(set) var transport: FormTransport?
    /// Each conversation's forms by agent, pending and resolved.
    private var forms: [String: [FormRequest]] = [:]
    private var summaries: [String: FormSummary] = [:]
    private var listening: Task<Void, Never>?
    /// The conversations asked for (`load`): read again on a gap.
    private var loaded: Set<String> = []
    private var watchers: [(owner: () -> AnyObject?, handler: () -> Void)] = []

    public init() {}

    /// Starts reading from `transport`, or stops with nil: everything
    /// heard before is dropped.
    public func connect(_ transport: FormTransport?) {
        listening?.cancel()
        self.transport = transport
        forms = [:]
        summaries = [:]
        changed()
        guard let transport else { return }
        listening = Task { [weak self] in
            for await event in transport.events() {
                guard !Task.isCancelled else { return }
                self?.heard(event)
            }
        }
        refresh()
    }

    /// Whether forms come from somewhere: the tray and its records show,
    /// in place of the inline cards their tool calls drew.
    public var isOn: Bool { transport != nil }

    /// Reads a conversation's forms: when its chat opens, and after a gap.
    /// Asked for before a transport is connected, it is read once one is.
    public func load(agentId: String) {
        loaded.insert(agentId)
        guard let transport else { return }
        Task { [weak self] in
            guard let read = try? await transport.forms(agentId: agentId), self?.transport === transport else { return }
            self?.heard(agentId: agentId, read)
        }
    }

    /// Everything read again: the pending summaries and each conversation
    /// asked for. After the event stream had a gap, whose events are lost.
    public func refresh() {
        guard let transport else { return }
        Task { [weak self] in
            guard let pending = try? await transport.pending(), self?.transport === transport else { return }
            self?.heard(pending)
        }
        for agentId in loaded { load(agentId: agentId) }
    }

    /// The form by its ID, as last heard, in `agentId`'s conversation.
    public func form(_ formId: String, agentId: String) -> FormRequest? {
        forms[agentId]?.first { $0.id == formId }
    }

    /// The forms waiting in `agentId`'s conversation, in tray order.
    public func pending(agentId: String) -> [FormRequest] { FormOrder.tray(forms[agentId] ?? []) }

    /// Every form of the conversation, as last heard.
    public func all(agentId: String) -> [FormRequest] { forms[agentId] ?? [] }

    /// The chat list's summary for `agentId`; nil when nothing waits.
    public func summary(agentId: String) -> FormSummary? { summaries[agentId] }

    public var summariesByAgent: [String: FormSummary] { summaries }

    /// `handler` runs on every change while `owner` lives.
    public func watch(_ owner: AnyObject, _ handler: @escaping () -> Void) {
        watchers.append(({ [weak owner] in owner }, handler))
    }

    /// Sends `answer`; the form the server returns replaces the one here.
    public func answer(_ form: FormRequest, _ answer: FormAnswer) async -> FormReply {
        guard let transport else { return .failed }
        let reply = await transport.answer(formId: form.id, answer)
        switch reply {
        case .taken(let now), .closed(let now): store(now)
        case .invalid, .refused, .failed: break
        }
        changed()
        return reply
    }

    private func heard(_ pending: [FormSummary]) {
        summaries = Dictionary(pending.map { ($0.agentId, $0) }, uniquingKeysWith: { a, _ in a })
        changed()
    }

    private func heard(agentId: String, _ read: [FormRequest]) {
        forms[agentId] = read
        summaries[agentId] = FormSummary(agentId: agentId, forms: read)
        changed()
    }

    private func heard(_ event: FormEvent) {
        store(event.form)
        summaries[event.form.agentId] = event.summary
        changed()
    }

    private func store(_ form: FormRequest) {
        var list = forms[form.agentId] ?? []
        if let index = list.firstIndex(where: { $0.id == form.id }) { list[index] = form } else { list.append(form) }
        forms[form.agentId] = list
    }

    private func changed() {
        watchers.removeAll { $0.owner() == nil }
        for watcher in watchers { watcher.handler() }
    }
}

/// The server's routes (contract 4.4) over a connection's client.
public final class ClientFormTransport: FormTransport, @unchecked Sendable {
    private let client: AgentClient
    private let stream: AsyncStream<FormEvent>
    private let continuation: AsyncStream<FormEvent>.Continuation

    public init(client: AgentClient) {
        self.client = client
        (stream, continuation) = AsyncStream.makeStream(of: FormEvent.self)
    }

    /// A `form.*` frame off the connection's event stream.
    public func heard(type: String, payload: JSONValue) {
        if let event = FormEvent(type: type, payload: payload) { continuation.yield(event) }
    }

    public func forms(agentId: String) async throws -> [FormRequest] {
        let body = try await client.send("GET", "/v0/agents/\(AgentClient.escape(agentId))/forms?status=all").body
        return (try JSONValue.decode(body)["forms"]?.arrayValue ?? []).compactMap(FormRequest.init(json:))
    }

    public func pending() async throws -> [FormSummary] {
        let body = try await client.send("GET", "/v0/forms/pending").body
        return (try JSONValue.decode(body)["summaries"]?.arrayValue ?? []).compactMap(FormSummary.init(json:))
    }

    public func answer(formId: String, _ answer: FormAnswer) async -> FormReply {
        do {
            let body = try JSONEncoder().encode(answer.body)
            let response = try await client.transport.request(method: "POST", path: "/v0/forms/\(AgentClient.escape(formId))/answer", credential: client.token,
                                                              body: body, headers: answer.headers, category: .query)
            let json = try? JSONValue.decode(response.body)
            let form = json?["form"].flatMap(FormRequest.init(json:))
            switch response.status {
            case 200..<300: return form.map(FormReply.taken) ?? .failed
            case 409: return form.map(FormReply.closed) ?? .refused(json?["error"]?.stringValue)
            case 422:
                var fields: [String: String] = [:]
                for field in json?["fields"]?.arrayValue ?? [] {
                    if let name = field["name"]?.stringValue { fields[name] = field["message"]?.stringValue ?? "" }
                }
                return .invalid(fields)
            case 400..<500: return .refused(json?["error"]?.stringValue)
            default: return .failed
            }
        } catch {
            return .failed
        }
    }

    public func events() -> AsyncStream<FormEvent> { stream }
}
