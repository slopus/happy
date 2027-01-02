#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
import ObjectiveC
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
/// `unshownGrid` arranges pictures whose paths are only on the agent's machine.
private struct AgentChatComputer: AgentTransport {
    var slash = false
    var unreadable = false
    var ask = false
    var endpointFailure = false
    /// People's messages with web links, which the server reads as cards.
    var linkPreviews = false
    /// `-formsServer on|off`: a server with GenUI Forms routes, whose
    /// health says `genuiForms` (on) or not (off), and whose last turn
    /// has two `join_computer` calls with `formRef`s beside their cards.
    var formsServer: Bool?
    var unshownGrid = false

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
    private static let unshownGridText = """
    **Scene 4: the tour.** The five claims become a plain list of links, with one visual beside them.

    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
    <figure><img src="/var/folders/ab/cd1234/T/claude-resume-1/tool-results/mcp-rig-blob-1796483938428-bg7fww.webp"><figcaption><b>A · The church's app icon</b> (the agent's pick)</figcaption></figure>
    <figure><img src="/var/folders/ab/cd1234/T/claude-resume-1/tool-results/mcp-rig-blob-1796483938432-d2amg3.webp"><figcaption><b>B · One phone in dark mode</b></figcaption></figure>
    </div>

    **Scene 5: every day.** No weekdays, and things people can do on any day.
    """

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

    /// Three messages, each closing with a card: a page with a wide picture,
    /// one with a square, and a picture link.
    private static let linkRun: JSONValue = .object([
        "id": .string("links"), "status": .string("completed"), "startedAt": .number(5_000), "endedAt": .number(5_400), "reason": .string("completed"),
        "messages": .array([
            message("u-link-3", role: "user", [text("https://images.example.com/sunset.png")]),
            message("u-link-2", role: "user", [text("Also see [the docs](https://docs.happy.engineering/link-previews) for how cards are drawn")]),
            message("m-link-1", role: "agent", [text("Got it, reading the issue now.")]),
            message("u-link-1", role: "user", [text("This is the bug we hit: https://github.com/slopus/happy/issues/1234")]),
        ]),
    ])

    private static func linkImage(_ digest: String, _ width: Int, _ height: Int) -> JSONValue {
        .object(["digest": .string(digest), "width": .number(Double(width)), "height": .number(Double(height)), "thumbhash": .string(ThumbHashEncoder.base64(pictureImage(width: 100, height: 100 * height / width)) ?? "")])
    }

    private static let wideDigest = "sha256:" + String(repeating: "a1", count: 32)
    private static let squareDigest = "sha256:" + String(repeating: "b2", count: 32)
    private static let photoDigest = "sha256:" + String(repeating: "c3", count: 32)

    private static let linkPreviewAnswers: [String: JSONValue] = [
        "https://github.com/slopus/happy/issues/1234": .object([
            "kind": .string("page"), "siteName": .string("GitHub"),
            "title": .string("iOS: messages with links show no preview · Issue #1234 · slopus/happy"),
            "description": .string("Desktop draws a card under a message with a web link; the iPhone app shows only the address."),
            "image": linkImage(wideDigest, 1200, 630),
        ]),
        "https://docs.happy.engineering/link-previews": .object([
            "kind": .string("page"), "title": .string("Link previews"),
            "description": .string("How Happy reads a page's title, words and picture for the card under a message."),
            "image": linkImage(squareDigest, 256, 256),
        ]),
        "https://images.example.com/sunset.png": .object(["kind": .string("image"), "image": linkImage(photoDigest, 800, 600)]),
    ]

    /// A gradient as a link's picture.
    private static func pictureImage(width: Int, height: Int) -> CGImage {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: CGSize(width: width, height: height), format: format).image { context in
            let colors = [UIColor.systemOrange.cgColor, UIColor.systemPurple.cgColor] as CFArray
            let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0, 1])!
            context.cgContext.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: width, y: height), options: [])
        }.cgImage!
    }

    private var history: [JSONValue] {
        if formsServer != nil { return Array(Self.runs.prefix(6)) + [ServedForms.run] }
        if linkPreviews { return Array(Self.runs.prefix(3)) + [Self.linkRun] }
        if unshownGrid, case .object(var last)? = Self.runs.last, case .array(var messages)? = last["messages"] {
            messages[1] = Self.message("m39", role: "agent", [Self.text(Self.unshownGridText)])
            last["messages"] = .array(messages)
            return Self.runs.dropLast() + [.object(last)]
        }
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

    /// The code-review command's picture.
    private static let picture: Data = UIGraphicsImageRenderer(size: CGSize(width: 64, height: 64)).pngData { context in
        let colors = [UIColor.systemIndigo.cgColor, UIColor.systemPink.cgColor] as CFArray
        let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0, 1])!
        context.cgContext.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: 64, y: 64), options: [])
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        if let on = formsServer, let answer = ServedForms.answer(method: method, path: path, body: body, headers: headers, on: on) { return answer }
        let value: JSONValue
        if path.contains("/agents/harness/messages?") {
            value = .object(["hasMore": .bool(false), "runs": .array(history + (slash ? [Self.compaction] : []) + (endpointFailure ? [Self.endpointRefusal] : []))])
        } else if path.prefix(while: { $0 != "?" }).hasSuffix("/agents/harness/bootstrap") {
            var agent: [String: JSONValue] = ["id": .string("harness"), "workspaceId": .string("w"), "status": .string("idle")]
            if ask { agent["pendingQuestionId"] = .string("ask-migrate") }
            value = .object(["agent": .object(agent), "pending": .array([]),
                             "slashCommands": .array(slash ? Self.commands : [])])
        } else if ask, path.hasSuffix("/agents/harness/question") {
            value = .object(["question": Self.question])
        } else if linkPreviews, path.hasPrefix("/v0/link-previews?url="),
                  let url = String(path.dropFirst("/v0/link-previews?url=".count)).removingPercentEncoding, let answer = Self.linkPreviewAnswers[url] {
            value = answer
        } else if linkPreviews, path.hasPrefix("/v0/link-previews/images/") {
            let digest = String(path.dropFirst("/v0/link-previews/images/".count)).removingPercentEncoding ?? ""
            let size = digest == Self.wideDigest ? (1200, 630) : digest == Self.squareDigest ? (256, 256) : (800, 600)
            return HTTP1Response(status: 200, body: UIImage(cgImage: Self.pictureImage(width: size.0, height: size.1)).pngData() ?? Data())
        } else if slash, path.hasSuffix("/slash-commands/code-review/image") {
            return HTTP1Response(status: 200, body: Self.picture)
        } else if let answer = try KnownHome.answer(path, agentId: "harness", title: "Cache") {
            return answer
        } else {
            throw URLError(.cannotConnectToHost)
        }
        return HTTP1Response(status: 200, body: try JSONEncoder().encode(value))
    }

    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { KnownHome.stream(path) }

    func reset() async {}
    func close() async {}
}

/// The GenUI Forms routes of `-formsServer` (contract 4.4), over the
/// fixtures' join form: health, the pending summaries, the conversation's
/// forms and an answer, which resolves the form as the server would and
/// logs the device headers it came with.
private enum ServedForms {
    private static let lock = NSLock()
    nonisolated(unsafe) private static var join: JSONValue = {
        var form = FormFixtures.join("harness", Date().timeIntervalSince1970 * 1000).objectValue ?? [:]
        form["expiresAt"] = .number(Date().timeIntervalSince1970 * 1000 + 600_000)
        return .object(form)
    }()

    static func answer(method: String, path: String, body: Data?, headers: [String: String], on: Bool) -> HTTP1Response? {
        let json: (JSONValue) -> HTTP1Response = { HTTP1Response(status: 200, body: (try? JSONEncoder().encode($0)) ?? Data()) }
        switch (method, path) {
        case ("GET", "/v0/health"):
            return json(.object(["ready": .bool(true), "capabilities": .object(["genuiForms": .bool(on), "forms": .bool(true)])]))
        case ("GET", "/v0/forms/pending") where on:
            let form = lock.withLock { join }
            let pending = FormRequest(json: form).flatMap { FormSummary(agentId: "harness", forms: [$0]) }
            return json(.object(["summaries": .array(pending.map { [summary($0)] } ?? [])]))
        case ("GET", "/v0/agents/harness/forms?status=all") where on:
            return json(.object(["forms": .array([lock.withLock { join }])]))
        case ("POST", "/v0/forms/frm_join/answer") where on:
            let sent = body.flatMap { try? JSONValue.decode($0) }
            print("FORMS_ANSWER answerId=\(sent?["answerId"]?.stringValue ?? "-") action=\(sent?["action"]?.stringValue ?? "-") device=\(headers["X-Happy-Device-Id"] ?? "-") platform=\(headers["X-Happy-Platform"] ?? "-") version=\(headers["X-Happy-App-Version"] ?? "-") name=\(headers["X-Happy-Device-Name"] ?? "-")")
            let action = sent?["action"]?.stringValue ?? "approve"
            let form: JSONValue = lock.withLock {
                var form = join.objectValue ?? [:]
                form["status"] = .string("answered")
                form["outcome"] = .string(action == "deny" ? "denied" : "approved")
                form["response"] = .object([
                    "action": .string(action), "by": .string("person"), "answeredAt": .number(Date().timeIntervalSince1970 * 1000),
                    "answeredBy": .object(["userId": .string("u-steve"), "name": .string("Steve")]),
                    "device": .object(["deviceId": .string(headers["X-Happy-Device-Id"] ?? ""), "platform": .string(headers["X-Happy-Platform"] ?? "ios"),
                                       "appVersion": .string(headers["X-Happy-App-Version"] ?? ""), "name": .string(headers["X-Happy-Device-Name"] ?? "iPhone")]),
                ])
                join = .object(form)
                return join
            }
            return json(.object(["form": form, "outcome": form["outcome"] ?? .null]))
        default:
            return nil
        }
    }

    private static func summary(_ summary: FormSummary) -> JSONValue {
        .object(["agentId": .string(summary.agentId), "count": .number(Double(summary.count)), "severity": .string(summary.severity.rawValue),
                 "urgent": .bool(summary.urgent), "blocking": .bool(summary.blocking), "security": .bool(summary.security), "topLabel": .string(summary.topLabel)])
    }

    /// A turn with two `join_computer` calls: one answered before (its
    /// `formRef` says how), one whose form waits in the tray. Each still
    /// carries the inline card an older app draws.
    static let run: JSONValue = {
        func call(_ id: String, _ ref: JSONValue) -> JSONValue {
            .object(["type": .string("tool_call"), "id": .string(id), "name": .string("join_computer"), "status": .string("completed"),
                     "result": .object(["status": .string("approval_pending"), "formId": ref["formId"] ?? .null]),
                     "presentation": .object(["type": .string("gen_ui"), "document": FormFixtures.secret("harness", 0)["document"] ?? .null]),
                     "formRef": ref])
        }
        let old = call("call_join_old", .object(["formId": .string("frm_old"), "kind": .string("join_computer"), "title": .string("Let “CI bot” join laptop?"),
                                                 "status": .string("answered"), "outcome": .string("approved")]))
        let pending = call("call_join", .object(["formId": .string("frm_join"), "kind": .string("join_computer"), "title": .string("Let “Deploy bot” join core?"),
                                                 "status": .string("pending"), "outcome": .null]))
        func message(_ id: String, _ role: String, _ content: [JSONValue]) -> JSONValue {
            MessageSchema.withUserFields(.object(["id": .string(id), "role": .string(role), "createdAt": .number(1), "metadata": .object([:]), "content": .array(content)]))
        }
        return .object([
            "id": .string("r-forms"), "status": .string("completed"), "startedAt": .number(1_000), "endedAt": .number(2_000), "reason": .string("completed"),
            "messages": .array([
                message("u-forms", "user", [.object(["type": .string("text"), "text": .string("Deploy the release to core.")])]),
                message("m-forms", "agent", [.object(["type": .string("text"), "text": .string("I need to join core first.")]), old, pending,
                                             .object(["type": .string("text"), "text": .string("Waiting for your approval.")])]),
            ]),
        ])
    }()
}

/// The agents' chat for the keyboard's UI tests (`-screen agentChat`): an
/// offline computer's home with a long conversation pushed over it, and
/// the same probe the sessions' chat has (`ChatScrollProbe`).
/// `-hideKeyboardButton` and `-keyboard` work as they do there;
/// `-unreadable` puts a message that fails the schema in the last turn;
/// `-ask` leaves the agent waiting on a question; `-endpointFailure` ends
/// it on a team endpoint's refusal, its Details under it; `-linkPreviews`
/// makes it a Happy Cloud server's, whose people's links close with cards.
/// `-unshownGrid` makes the last answer a layout block of pictures never shown.
@MainActor
final class AgentChatHarness {
    private var account: AccountController?
    private var probe: ChatScrollProbe?
    private var keyboardScript: AgentChatKeyboardScript?

    init(window: HarnessWindow, arguments: [String]) {
        Task { await open(window: window, arguments: arguments) }
    }

    private func open(window: HarnessWindow, arguments: [String]) async {
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/agent-chat",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in
                AgentChatComputer(slash: arguments.contains("-slash"), unreadable: arguments.contains("-unreadable"),
                                  ask: arguments.contains("-ask"), endpointFailure: arguments.contains("-endpointFailure"),
                                  linkPreviews: arguments.contains("-linkPreviews"),
                                  formsServer: arguments.firstIndex(of: "-formsServer").flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] == "on" : nil },
                                  unshownGrid: arguments.contains("-unshownGrid"))
            },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) }, transport: AgentChatHTTP(), connector: AgentChatSockets()
        )
        self.account = account
        do {
            await account.agentConnections.setForeground(false)
            let connection: AgentConnection
            if arguments.contains("-linkPreviews") {
                let origin = HappyCloud.server(named: "acme")
                connection = try await account.agentConnections.addServer(AgentOrigin(origin),
                    signIn: ServerSignInRecord(method: HappyCloud.method(server: origin), grant: OAuthGrant(clientId: "harness"), userId: "steve"),
                    access: OAuthAccess(token: "harness", expiresAt: nil), name: "Acme")
            } else {
                connection = try await account.agentConnections.add(.init(address: "agent-chat", port: 1, deviceID: UUID().uuidString, deviceToken: "fixture"), name: "Studio Mac")
            }
            let context = AppContext(account: account, variant: .development, version: "agent-chat")
            guard let session = Session.session(for: connection.id, context: context) else { return }
            let home = AgentHomeViewController(context: context, id: connection.id)
            let navigation = UINavigationController(rootViewController: home)
            AppCoordinator.applyAppearance(to: navigation.navigationBar)
            window.rootViewController = navigation
            window.layoutIfNeeded()
            await KnownHome.read(account, session: session, agentId: "harness")
            let chat = ChatViewController(session: session, agentId: "harness", title: "Cache", spaceId: nil, intro: nil)
            navigation.pushViewController(chat, animated: false)
            let probe = ChatScrollProbe(window: window, chat: chat)
            self.probe = probe
            if arguments.contains("-keyboard") { probe.focusComposerWhenFilled() }
            // `-qaScript keyboard`: the keyboard let go of every way, traced
            // (`AgentChatKeyboardScript`); `-qaRun <name>` names its files.
            if let index = arguments.firstIndex(of: "-qaScript"), arguments.indices.contains(index + 1), arguments[index + 1] == "keyboard" {
                let run = arguments.firstIndex(of: "-qaRun").flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil } ?? "script"
                keyboardScript = AgentChatKeyboardScript(chat: chat, run: run)
            }
            // `-formsAnswer`: the tray's form answered with its primary action, as a tap would.
            if arguments.contains("-formsAnswer") {
                Task {
                    try? await Task.sleep(for: .seconds(2.5))
                    chat.answerFormForHarness()
                }
            }
            // `-formsShowChanges`: a handbook form's changes opened.
            if arguments.contains("-formsShowChanges") {
                Task {
                    try? await Task.sleep(for: .seconds(1.5))
                    chat.showFormChangesForHarness()
                }
            }
            // `-formsPage <n>`: the forms' tray on its nth request.
            if let flag = arguments.firstIndex(of: "-formsPage"), arguments.indices.contains(flag + 1), let page = Int(arguments[flag + 1]) {
                Task {
                    try? await Task.sleep(for: .seconds(1.5))
                    chat.pageFormsForHarness(page)
                }
            }
            // `-formsScript next@2,answer@4,...`: the tray driven as a finger
            // would, each step that many seconds after the screen: next, back,
            // answer, changes, scroll, focus.
            if let flag = arguments.firstIndex(of: "-formsScript"), arguments.indices.contains(flag + 1) {
                for step in arguments[flag + 1].split(separator: ",") {
                    let parts = step.split(separator: "@")
                    guard parts.count == 2, let at = Double(parts[1]) else { continue }
                    let name = String(parts[0])
                    Task {
                        try? await Task.sleep(for: .seconds(at))
                        switch name {
                        case "next": chat.turnFormsForHarness(1)
                        case "back": chat.turnFormsForHarness(-1)
                        case "answer": chat.answerFormForHarness()
                        case "changes": chat.showFormChangesForHarness()
                        case "scroll": chat.scrollFormForHarness()
                        case "focus": chat.focusFormFieldForHarness()
                        default: break
                        }
                    }
                }
            }
            // `-focusLoop`: the keyboard up for two seconds, down for two, over and over.
            // `-morphDuration 0.6`, `-morphBounce 0.1`: the card's fold and open, tuned.
            if let index = arguments.firstIndex(of: "-morphDuration"), arguments.indices.contains(index + 1), let value = Double(arguments[index + 1]) { chat.morphDuration = value }
            if let index = arguments.firstIndex(of: "-morphBounce"), arguments.indices.contains(index + 1), let value = Double(arguments[index + 1]) { chat.morphBounce = value }
            // `-cardTrace`: the card's drawn frame every frame, printed and kept
            // in Documents/card-trace.txt, to time its fold against the keyboard.
            if arguments.contains("-cardTrace") || arguments.contains("-focusLoop") {
                objc_setAssociatedObject(chat, "cardTrace", CardTrace(chat: chat), .OBJC_ASSOCIATION_RETAIN)
            }
            if arguments.contains("-focusLoop") {
                Task {
                    try? await Task.sleep(for: .seconds(2))
                    while true {
                        chat.card.focus()
                        try? await Task.sleep(for: .seconds(2))
                        print(String(format: "CARD %.3f blur", CACurrentMediaTime()))
                        chat.view.endEditing(true)
                        try? await Task.sleep(for: .seconds(2))
                    }
                }
            }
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
}

/// `-cardTrace`: the card's drawn top and height and its shape, each
/// frame they change, as `CARD t top … h … compact …`.
@MainActor
private final class CardTrace: NSObject {
    private weak var chat: ChatViewController?
    private var link: CADisplayLink?
    private var last = ""
    private var log = ""
    init(chat: ChatViewController) {
        self.chat = chat
        super.init()
        let link = CADisplayLink(target: self, selector: #selector(tick))
        link.add(to: .main, forMode: .common)
        self.link = link
    }
    @objc private func tick() {
        guard let chat, let window = chat.view.window else { return }
        let card = chat.card.layer.presentation()?.frame ?? chat.card.frame
        _ = window
        let line = String(format: "top %.1f h %.1f bottom %.1f compact %d focused %d", card.minY, card.height, card.maxY, chat.card.configuration.compact ? 1 : 0, chat.card.isTextFocused ? 1 : 0)
        if line != last {
            let entry = String(format: "CARD %.3f ", CACurrentMediaTime()) + line
            print(entry)
            log.append(entry + "\n")
            if let url = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first {
                try? log.write(to: url.appendingPathComponent("card-trace.txt"), atomically: true, encoding: .utf8)
            }
            last = line
        }
    }
}
#endif
