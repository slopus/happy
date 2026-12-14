#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyWire
import UIKit

private struct AgentChatHTTP: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse { throw URLError(.notConnectedToInternet) }
}

private struct AgentChatSockets: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection { throw URLError(.notConnectedToInternet) }
}

/// One agent, `harness`, with forty turns of a question and a few lines of
/// answer, and nothing streaming. With `slash`, it offers slash commands
/// (one with a picture), and its last turn is a `/compact`. With
/// `unreadable`, its last turn holds the cluster's cancelled question card
/// (`answers: null`) between the question and the answer. With
/// `endpointFailure`, a last turn failed at a team's own endpoint that has
/// no model by the name sent (River AI's `Kimi-K3.1-Pro`).
private struct AgentChatComputer: AgentTransport {
    var slash = false
    var unreadable = false
    var ask = false
    /// `-askMany`: two prompts, the second ticking several, answered in the transcript.
    var askMany = false
    /// `-askContext`: the question comes with the agent's words above it.
    var askContext = false
    var endpointFailure = false

    /// The turn River AI refused: the cluster's `provider_error` with what it sent.
    private static let endpointRefusal: JSONValue = .object([
        "id": .string("river"), "status": .string("failed"), "startedAt": .number(5_000), "endedAt": .number(5_400), "reason": .string("error"),
        "messages": .array([
            message("u-river", role: "user", [text("Summarize yesterday’s deploy log.")]),
            .object([
                "id": .string("s-river"), "role": .string("service"), "createdAt": .number(5_400), "metadata": .object([:]),
                "content": .array([]),
                "failure": .object([
                    "kind": .string("provider_error"), "status": .number(404), "code": .string("model_not_found"),
                    "message": .string("The endpoint has no model named \"Kimi-K3.1-Pro\" (HTTP 404, model_not_found). Check the model name in the provider's settings."),
                    "request": .object(["url": .string("https://api.river.ai/v1/responses"), "model": .string("Kimi-K3.1-Pro")]),
                    "provider": .object(["id": .string("river-ai"), "type": .string("openai_compatible"), "label": .string("River AI")]),
                    "modelId": .string("river-ai/Kimi-K3.1-Pro"),
                ]),
            ]),
        ]),
    ])

    private static let cancelledCard: JSONValue = .object([
        "id": .string("cancelled-card"), "role": .string("agent"), "createdAt": .number(1), "metadata": .object([:]),
        "content": .array([.object([
            "type": .string("tool_call"), "id": .string("question"), "name": .string("request_user_input"), "status": .string("completed"),
            "presentation": .object([
                "type": .string("user_input"), "status": .string("canceled"), "answers": .null,
                "questions": .array([.object(["id": .string("reviewer"), "header": .string(""), "question": .string("Who reviews?"), "multiSelect": .bool(false), "options": .array([])])]),
            ]),
        ])]),
    ])

    private var history: [JSONValue] {
        guard unreadable, case .object(var last)? = Self.runs.last, case .array(var messages)? = last["messages"] else { return Self.runs }
        messages.insert(Self.cancelledCard, at: 1)
        last["messages"] = .array(messages)
        return Self.runs.dropLast() + [.object(last)]
    }

    private static func text(_ text: String) -> JSONValue { .object(["type": .string("text"), "text": .string(text)]) }

    private static func message(_ id: String, role: String, _ content: [JSONValue]) -> JSONValue {
        MessageSchema.withUserFields(.object(["id": .string(id), "role": .string(role), "createdAt": .number(1), "metadata": .object([:]), "content": .array(content)]))
    }

    private static let runs: [JSONValue] = (0..<40).map { index in
        let answer = "Answer \(index). " + String(repeating: "The cache keeps what it read and drops it when the file changes. ", count: 1 + index % 4)
        return .object([
            "id": .string("r\(index)"), "status": .string("completed"), "startedAt": .number(1_000), "endedAt": .number(2_000), "reason": .string("completed"),
            "messages": .array([
                message("u\(index)", role: "user", [text("Question \(index): why does the cache test fail?")]),
                message("m\(index)", role: "agent", [text(answer)]),
            ]),
        ])
    }

    private static func command(_ name: String, _ description: String, kind: String?, arguments: Bool, thumbhash: String? = nil) -> JSONValue {
        var command: [String: JSONValue] = ["name": .string(name), "description": .string(description), "hasArguments": .bool(arguments)]
        if let kind { command["kind"] = .string(kind) }
        if let thumbhash { command["image"] = .object(["thumbhash": .string(thumbhash)]) }
        return .object(command)
    }

    private static let commands: [JSONValue] = [
        command("compact", "Summarize older messages to free context space.", kind: "compaction", arguments: false),
        command("code-review", "Review the current changes for bugs and risky edges.", kind: "skill", arguments: true, thumbhash: "1QcSHQRnh493V4dIh4eXh1h4kJUI"),
        command("commit", "Write a commit message for the staged changes.", kind: "skill", arguments: true),
        command("deploy", "Ship the current build to staging.", kind: "release", arguments: true),
        command("context", "Show what is in the context window.", kind: nil, arguments: false),
    ]

    /// `/compact`'s maintenance run, done.
    private static let compaction: JSONValue = .object([
        "id": .string("compaction"), "status": .string("completed"), "startedAt": .number(3_000), "endedAt": .number(4_200), "reason": .string("compaction"),
        "messages": .array([.object([
            "id": .string("compaction"), "role": .string("service"), "createdAt": .number(3_000), "metadata": .object([:]),
            "content": .array([.object([
                "type": .string("compaction"), "trigger": .string("manual"), "status": .string("completed"),
                "tokensBefore": .number(201_000), "tokensAfter": .number(43_200), "failureReason": .null,
                "startedAt": .number(3_000), "completedAt": .number(4_200),
            ])]),
        ])]),
    ])

    /// `-ask`'s question: one prompt, two options.
    private static let question: JSONValue = .object([
        "id": .string("ask-migrate"), "agentId": .string("harness"), "status": .string("pending"),
        "questions": .array([.object([
            "id": .string("migrate"), "header": .string("Staging"),
            "question": .string("Run pnpm db:migrate on staging?"),
            "options": .array([.object(["label": .string("Deny")]), .object(["label": .string("Allow")])]),
        ])]),
    ])

    /// `-askMany`'s question: two prompts, the second ticking several.
    private static let questions: JSONValue = .object([
        "id": .string("ask-migrate"), "agentId": .string("harness"), "status": .string("pending"),
        "questions": .array([
            .object([
                "id": .string("migrate"), "header": .string("Staging"),
                "question": .string("Run pnpm db:migrate on staging?"),
                "options": .array([.object(["label": .string("Deny")]), .object(["label": .string("Allow")])]),
            ]),
            .object([
                "id": .string("notify"), "header": .string("Notify"), "multiSelect": .bool(true),
                "question": .string("Who should hear about it?"),
                "options": .array([.object(["label": .string("Ops")]), .object(["label": .string("QA")]), .object(["label": .string("Design")])]),
            ]),
        ]),
    ])

    /// `-askContext`'s words above the question, as the agent wrote them.
    private static let context = "The migration adds **two columns** to `deploys` and backfills them.\n\nIt takes about a minute on staging."

    /// The question this computer waits on, as `GET …/question` reads it.
    private var pending: JSONValue {
        guard case .object(var question) = askMany ? Self.questions : Self.question else { return Self.question }
        if askContext { question["context"] = .string(Self.context) }
        return .object(question)
    }

    /// The code-review command's picture.
    private static let picture: Data = UIGraphicsImageRenderer(size: CGSize(width: 64, height: 64)).pngData { context in
        let colors = [UIColor.systemIndigo.cgColor, UIColor.systemPink.cgColor] as CFArray
        let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0, 1])!
        context.cgContext.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: 64, y: 64), options: [])
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        let value: JSONValue
        if path.contains("/agents/harness/messages?") {
            value = .object(["hasMore": .bool(false), "runs": .array(history + (slash ? [Self.compaction] : []) + (endpointFailure ? [Self.endpointRefusal] : []))])
        } else if path.hasSuffix("/agents/harness/bootstrap") {
            var agent: [String: JSONValue] = ["id": .string("harness"), "workspaceId": .string("w"), "status": .string("idle")]
            if ask { agent["pendingQuestionId"] = .string("ask-migrate") }
            value = .object(["agent": .object(agent), "pending": .array([]),
                             "slashCommands": .array(slash ? Self.commands : [])])
        } else if ask, path.hasSuffix("/agents/harness/question") {
            value = .object(["question": pending])
        } else if ask, method == "POST", path.contains("/agents/harness/question/"), path.hasSuffix("/answer") {
            // Taken: the answer stands as sent.
            guard case .object(var question) = pending else { throw URLError(.cannotParseResponse) }
            question["status"] = .string("answered")
            question["answers"] = body.flatMap { try? JSONDecoder().decode(JSONValue.self, from: $0) }?["answers"] ?? .object([:])
            value = .object(["question": .object(question)])
        } else if slash, path.hasSuffix("/slash-commands/code-review/image") {
            return HTTP1Response(status: 200, body: Self.picture)
        } else {
            throw URLError(.cannotConnectToHost)
        }
        return HTTP1Response(status: 200, body: try JSONEncoder().encode(value))
    }

    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream {
        throw URLError(.cannotConnectToHost)
    }

    func reset() async {}
    func close() async {}
}

/// The agents' chat for the keyboard's UI tests (`-screen agentChat`): an
/// offline computer's home with a long conversation pushed over it, and
/// the same probe the sessions' chat has (`ChatScrollProbe`).
/// `-hideKeyboardButton` and `-keyboard` work as they do there;
/// `-unreadable` puts a message that fails the schema in the last turn;
/// `-ask` leaves the agent waiting on a question (docked on the card),
/// `-askMany` on one of two prompts (in the transcript), `-askContext`
/// with the agent's words above it; `-pages` turns the chat's pages on,
/// `-shell` puts it in the app's shell (an iPad's split view);
/// `-endpointFailure` ends
/// it on a team endpoint's refusal, its Details under it.
@MainActor
final class AgentChatHarness {
    private var account: AccountController?
    private var probe: ChatScrollProbe?
    private var questionProbe: ProbeElement?

    init(window: HarnessWindow, arguments: [String]) {
        Task { await open(window: window, arguments: arguments) }
    }

    private func open(window: HarnessWindow, arguments: [String]) async {
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/agent-chat",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in AgentChatComputer(
                slash: arguments.contains("-slash"), unreadable: arguments.contains("-unreadable"),
                ask: arguments.contains("-ask") || arguments.contains("-askMany"), askMany: arguments.contains("-askMany"),
                askContext: arguments.contains("-askContext"), endpointFailure: arguments.contains("-endpointFailure")
            ) },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) }, transport: AgentChatHTTP(), connector: AgentChatSockets()
        )
        self.account = account
        do {
            await account.agentConnections.setForeground(false)
            let connection = try await account.agentConnections.add(.init(address: "agent-chat", port: 1, deviceID: UUID().uuidString, deviceToken: "fixture"), name: "Studio Mac")
            let context = AppContext(account: account, variant: .development, version: "agent-chat")
            guard let session = Session.session(for: connection.id, context: context) else { return }
            let home = AgentHomeViewController(context: context, id: connection.id)
            let navigation = UINavigationController(rootViewController: home)
            AppCoordinator.applyAppearance(to: navigation.navigationBar)
            // `-pages`: the chat's pages on, under the app's own shell, as
            // Settings turns them on (`AgentToolsHarness`); `-shell`: the
            // shell without them (an iPad's split view).
            let pages = arguments.contains("-pages")
            let shell = pages || arguments.contains("-shell") ? ShellViewController(context: context, phone: navigation) : nil
            window.rootViewController = shell ?? navigation
            window.layoutIfNeeded()
            if pages { account.localSettings.chatPages = true }
            let chat = ChatViewController(session: session, agentId: "harness", title: "Cache", spaceId: nil, intro: nil)
            // The shell opens it in its main panel, beside home on an iPad.
            if let shell { shell.setStack([home, chat], animated: false) } else { navigation.pushViewController(chat, animated: false) }
            let probe = ChatScrollProbe(window: window, chat: chat)
            self.probe = probe
            if arguments.contains("-keyboard") { probe.focusComposerWhenFilled() }
            questionProbe = Self.questionProbe(in: window)
            // `-draft /co`: the composer holds it, as typed.
            if let index = arguments.firstIndex(of: "-draft"), arguments.indices.contains(index + 1) {
                let draft = arguments[index + 1]
                try? await Task.sleep(for: .seconds(1))
                chat.card.setText(draft, selection: NSRange(location: (draft as NSString).length, length: 0))
                chat.agentInputCardDidChangeText(chat.card)
            }
        } catch {
            print("AGENT_CHAT error: \(error)")
        }
    }

    /// Where the transcript's question takes taps, in the window, for the
    /// UI tests to tap (`question-probe`): each option by its prompt and
    /// place (`migrate.1`), and `submit`.
    private static func questionProbe(in window: UIWindow) -> ProbeElement {
        let element = ProbeElement(frame: CGRect(x: 0, y: 0, width: 2, height: 2))
        element.isAccessibilityElement = true
        element.accessibilityIdentifier = "question-probe"
        element.isUserInteractionEnabled = false
        element.alpha = 0.02
        element.read = { [weak window] in
            guard let window else { return "{}" }
            var frames: [String: String] = [:]
            func walk(_ view: UIView) {
                if let row = view as? ChatPlanView, let plan = row.plan, !row.isHidden {
                    for hit in plan.hits {
                        let frame = row.convert(hit.frame, to: window)
                        switch hit.action {
                        case .questionOption(_, let prompt, let option): frames["\(prompt).\(option)"] = NSCoder.string(for: frame)
                        case .questionSubmit: frames["submit"] = NSCoder.string(for: frame)
                        default: break
                        }
                    }
                }
                view.subviews.forEach(walk)
            }
            walk(window)
            return String(decoding: (try? JSONSerialization.data(withJSONObject: frames, options: [.sortedKeys])) ?? Data(), as: UTF8.self)
        }
        window.addSubview(element)
        return element
    }
}
#endif
