import Foundation
import HappyWire

/// One thing an agent may do in this app: what the server and the model
/// are told of it, how the person is asked, and what it does. Every tool
/// is one entry in `ClientTools.all`.
public struct ClientTool: Sendable {
    public enum Effect: String, Sendable {
        /// Changes nothing.
        case read
        /// Changes only what is on screen.
        case view
        /// Creates or changes something.
        case write
    }

    public enum Confirmation: String, Sendable { case never, always }

    public let name: String
    /// For the model, in English.
    let description: @Sendable (ClientToolScope) -> String
    let inputSchema: @Sendable (ClientToolScope) -> JSONValue
    public let effect: Effect
    public let confirmation: Confirmation
    /// How long running it may take, 1 to 120 seconds.
    public let timeLimit: Duration
    /// Whether the app can do it now.
    let isOffered: @Sendable (ClientToolScope) -> Bool
    /// The prompt's question, what it adds under the request, and what
    /// Settings calls the tool, translated.
    public let question: @Sendable () -> String
    public let note: (@Sendable () -> String)?
    public let title: @Sendable () -> String
    /// The arguments that matter to the person, shown as data; throws
    /// what is wrong with them, before anyone is asked.
    let details: @Sendable (JSONValue) throws -> [ClientToolDetail]
    let run: @Sendable (JSONValue, any ClientToolHost) async throws -> JSONValue

    init<Arguments: Decodable & Sendable>(
        _ name: String,
        description: @escaping @Sendable (ClientToolScope) -> String,
        inputSchema: @escaping @Sendable (ClientToolScope) -> JSONValue,
        effect: Effect,
        confirmation: Confirmation,
        timeLimit: Duration = .seconds(15),
        isOffered: @escaping @Sendable (ClientToolScope) -> Bool = { _ in true },
        question: @escaping @Sendable () -> String,
        note: (@Sendable () -> String)? = nil,
        title: @escaping @Sendable () -> String,
        details: @escaping @Sendable (Arguments) throws -> [ClientToolDetail],
        run: @escaping @Sendable (Arguments, any ClientToolHost) async throws -> JSONValue
    ) {
        self.name = name
        self.description = description
        self.inputSchema = inputSchema
        self.effect = effect
        self.confirmation = confirmation
        self.timeLimit = timeLimit
        self.isOffered = isOffered
        self.question = question
        self.note = note
        self.title = title
        let decode: @Sendable (JSONValue) throws -> Arguments = { json in
            guard let arguments = try? json.decode(as: Arguments.self) else { throw ClientToolError("The arguments don't fit \(name)'s schema.") }
            return arguments
        }
        self.details = { try details(decode($0)) }
        self.run = { try await run(decode($0), $1) }
    }

    /// The tool as `PUT /v0/client-tools/streams/{streamId}` lists it.
    func json(_ scope: ClientToolScope) -> JSONValue {
        .object([
            "name": .string(name), "description": .string(description(scope)), "inputSchema": inputSchema(scope),
            "effect": .string(effect.rawValue), "confirmation": .string(confirmation.rawValue),
            "timeoutMs": .number(Double(timeLimit.components.seconds * 1_000)),
        ])
    }
}

/// What the app can do now, which decides the tools it offers.
public struct ClientToolScope: Equatable, Sendable {
    /// A main section, by the name the model uses, and what the app calls it.
    public struct Tab: Equatable, Sendable {
        public var id: String
        public var label: String
        public init(id: String, label: String) { self.id = id; self.label = label }
    }

    public var tabs: [Tab]
    /// The person's role lets them write to agents.
    public var writes: Bool
    public init(tabs: [Tab] = [], writes: Bool = true) { self.tabs = tabs; self.writes = writes }
}

/// An argument the prompt shows. The words are the agent's, so the screen
/// draws them as data beside its own labels.
public enum ClientToolDetail: Equatable, Sendable {
    /// A web page's whole address.
    case address(String)
    /// A `happy://` link, named by what it opens where the app knows it.
    case link(String)
    case tab(String)
    /// Whose composer; nil for a new task's.
    case conversation(String?)
    case text(String)
}

public struct ClientToolPrompt: Equatable, Sendable {
    public var callId: String
    /// The server asking: Always allow is kept for it alone.
    public var connection: String
    public var tool: String
    public var question: String
    /// What the person should know of it before answering.
    public var note: String?
    /// The conversation asking: the app shows its own title for it.
    public var agentId: String
    public var attended: Bool
    public var details: [ClientToolDetail]

    public init(callId: String, connection: String, tool: String, question: String, note: String? = nil, agentId: String, attended: Bool, details: [ClientToolDetail]) {
        self.callId = callId
        self.connection = connection
        self.tool = tool
        self.question = question
        self.note = note
        self.agentId = agentId
        self.attended = attended
        self.details = details
    }
}

public enum ClientToolAnswer: Sendable { case allowOnce, alwaysAllow, deny }

/// What is on screen, as `get_current_view` answers it.
public struct ClientToolView: Equatable, Sendable {
    public var url: String?
    public var kind: String
    public var title: String?
    public init(url: String? = nil, kind: String, title: String? = nil) { self.url = url; self.kind = kind; self.title = title }

    var json: JSONValue {
        var object: [String: JSONValue] = ["kind": .string(kind)]
        if let url { object["url"] = .string(url) }
        if let title, !title.isEmpty { object["title"] = .string(title) }
        return .object(object)
    }
}

/// Why a tool did nothing, in words for the model.
public struct ClientToolError: Error, Equatable, Sendable {
    public var message: String
    public init(_ message: String) { self.message = message }

    public static let away = ClientToolError("The app is not on screen now, so nothing was done.")
}

/// The app's side of the tools: its screens, on the main thread. Each move
/// returns once it is done, or throws a `ClientToolError` saying what
/// stopped it.
@MainActor
public protocol ClientToolHost: AnyObject, Sendable {
    /// Asks the person. Cancelled, the prompt goes and nil comes back.
    func confirm(_ prompt: ClientToolPrompt) async -> ClientToolAnswer?
    func currentView() throws -> ClientToolView
    func open(link: HappyLink) async throws
    func select(tab: String) async throws
    /// Appends `text` to the conversation's draft, or a new task's, and
    /// shows it; sends nothing. False when it is saved but its composer
    /// has not shown it.
    func draft(_ text: String, agentId: String?) async throws -> Bool
    func open(page: URL) async throws
}
