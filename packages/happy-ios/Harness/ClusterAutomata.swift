#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
@testable import HappyCore
import HappyWire
import UIKit

/// The automata on `ClusterServer` (`-screen cluster -automata`), answered over
/// the routes happy-cluster serves (API.md, "Automata", "Activities") from
/// the core's fixtures (`AutomataFixtures`): two automata, Release
/// Captain's canvas of every widget kind and arrow, its root agent's
/// conversation, an activity, a page, a file and a picture. Forms are
/// taken once, as the in-memory server takes them.
enum ClusterAutomata {
    static let server = AutomataFixtures.Server()
    /// `-entries`: every other way in to Release Captain besides: found by
    /// search, in the person's inbox, and linked from Chief of Staff's
    /// conversation; `-shared`: shared with them, which lists it on home.
    static let servesEntries = ProcessInfo.processInfo.arguments.contains("-entries")
    static let entryCapabilities = #""search":true,"searchV2":true,"shares":true,"inbox":true"#
    /// Asked a moment ago, so the chat says it is thinking.
    private static let since = (Date().timeIntervalSince1970 * 1000).rounded() - 14_000

    /// Release Captain with a picture; Market Scout with its placeholder.
    private static func automaton(_ one: Automaton, awaited: Double?) -> JSONValue {
        let status = one.status.map { status -> JSONValue in
            .object(["state": .string(status.state.rawValue), "outcome": status.outcome.map { .string($0.rawValue) } ?? .null, "title": .string(status.title),
                     "summary": .string(status.summary), "updatedAt": .number((Date().timeIntervalSince1970 * 1000).rounded() - 120_000),
                     "status": status.pill.map { .object(["label": $0.label.map(JSONValue.string) ?? .null, "icon": $0.icon.map(JSONValue.string) ?? .null]) } ?? .null])
        }
        return .object(["id": .string(one.id), "name": .string(one.name), "username": one.username.map(JSONValue.string) ?? .null, "agentId": .string(one.agentId ?? ""),
                        "canShare": .bool(one.canShare), "archivedAt": .null, "status": status ?? .null, "audience": .object(["kind": .string("everyone")]),
                        "avatar": one.id == AutomataFixtures.captain.id ? .object(["url": .string("/v0/automata/\(one.id)/avatar"), "digest": .string("captain-1")]) : .null,
                        "replyPending": one.replyPendingSince == nil ? .null : awaited.map { .object(["since": .number($0)]) } ?? .null, "version": .string("v1")])
    }

    static func answer(_ method: String, _ path: String, body: Data?) async -> HTTP1Response? {
        func json(_ value: JSONValue, status: Int = 200) -> HTTP1Response {
            HTTP1Response(status: status, headers: ["content-type": "application/json"], body: (try? JSONEncoder().encode(value)) ?? Data())
        }
        let captain = AutomataFixtures.captain
        let base = "/v0/automata/\(captain.id)"
        let captainAgent = captain.agentId ?? ""
        let agent = "/v0/agents/\(captainAgent)"
        if servesEntries, let answer = entry(method, path, body: body) { return json(answer) }
        switch (method, path) {
        case ("GET", "/v0/automata"):
            let arguments = ProcessInfo.processInfo.arguments
            if let index = arguments.firstIndex(of: "-slowAutomata"), arguments.indices.contains(index + 1), let seconds = Double(arguments[index + 1]) {
                try? await Task.sleep(for: .seconds(seconds))
            }
            let awaited = ClusterAutomataLooks.served ? await ClusterAutomataLooks.shared.awaited : since
            return json(.object(["automata": .array(AutomataFixtures.automata.map { automaton($0, awaited: awaited) })]))
        case ("GET", let path) where path.hasPrefix("/v0/automata/") && path.hasSuffix("/avatar"):
            return HTTP1Response(status: 200, headers: ["content-type": "image/png"], body: avatar)
        case ("GET", base + "/canvas"):
            return json(canvas(try! await server.canvas(captain.id)))
        case ("GET", let path) where path.hasPrefix(base + "/canvas/widgets/"):
            let parts = path.dropFirst((base + "/canvas/widgets/").count).split(separator: "/").map(String.init)
            guard let id = parts.first else { return nil }
            switch parts.dropFirst().first {
            case nil:
                guard let found = try? await server.canvasWidget(captain.id, id) else { return json(.object(["code": .string("not_found")]), status: 404) }
                return json(.object(["widget": widget(found)]))
            case "html": return HTTP1Response(status: 200, headers: ["content-type": "text/html"], body: Data(AutomataFixtures.html.utf8))
            case "file": return HTTP1Response(status: 200, headers: ["content-type": "application/pdf"], body: changelog)
            default: return HTTP1Response(status: 404, body: Data())
            }
        case ("POST", let path) where path.hasPrefix(base + "/canvas/widgets/") && path.hasSuffix("/form"):
            let id = String(path.dropFirst((base + "/canvas/widgets/").count).dropLast("/form".count))
            guard let sent = body.flatMap({ try? JSONValue.decode($0) }) else { return json(.object([:]), status: 400) }
            let submission = AutomataWire.FormSubmission(id: sent["id"]?.stringValue ?? "", element: sent["element"]?.stringValue ?? "",
                                                         values: sent["values"]?.objectValue ?? [:], version: sent["version"]?.stringValue ?? "")
            // A moment on the wire, so "Sending…" shows.
            try? await Task.sleep(for: .milliseconds(600))
            switch await server.submitCanvasForm(captain.id, widgetId: id, submission: submission) {
            case .taken(let next): return json(.object(["widget": widget(next)]))
            case .answered(let next): return json(.object(["widget": widget(next), "form": form(next) ?? .null]), status: 409)
            case .replaced(let next): return json(.object(["widget": widget(next)]), status: 409)
            case .invalid(let fields): return json(.object(["fields": .array(fields.map { .object(["name": .string($0.key), "message": .string($0.value)]) })]), status: 422)
            case .refused(let code, let message): return json(.object(["code": .string(code), "error": message.map(JSONValue.string) ?? .null]), status: 404)
            case .failed: return json(.object([:]), status: 503)
            }
        case ("DELETE", let path) where path.hasPrefix(base + "/canvas/widgets/"):
            let id = String(path.dropFirst((base + "/canvas/widgets/").count))
            let version = body.flatMap { try? JSONValue.decode($0) }?["version"]?.stringValue ?? ""
            guard (try? await server.dismissCanvasWidget(captain.id, widgetId: id, version: version)) != nil else { return json(.object(["code": .string("conflict")]), status: 409) }
            return json(.object([:]))
        case ("GET", "/v0/activities/act-android"):
            return json(.object(["activity": activity]))
        case ("GET", let path) where path.prefix(while: { $0 != "?" }) == agent + "/bootstrap":
            return json(.object(["agent": .object(["id": .string(captainAgent), "workspaceId": .string("w-release"), "status": .string("running"), "title": .string(captain.name)]),
                                 "pending": .array([]), "slashCommands": .array([])]))
        case ("GET", let path) where path.hasPrefix(agent + "/messages?"):
            return json(.object(["hasMore": .bool(false), "runs": .array(ClusterAutomataLooks.served ? await ClusterAutomataLooks.shared.runs(captainAgent) : runs)]))
        case ("GET", let path) where ClusterAutomataLooks.served && path.prefix(while: { $0 != "?" }) == "/v0/agents/\(ClusterAutomataLooks.ordinaryId)/bootstrap":
            return json(.object(["agent": .object(["id": .string(ClusterAutomataLooks.ordinaryId), "workspaceId": .string("w-ordinary"), "status": .string("idle"), "title": .string("Ship 2026.12.6")]),
                                 "pending": .array([]), "slashCommands": .array([])]))
        case ("GET", let path) where ClusterAutomataLooks.served && path.hasPrefix("/v0/agents/\(ClusterAutomataLooks.ordinaryId)/messages?"):
            return json(.object(["hasMore": .bool(false), "runs": .array(await ClusterAutomataLooks.shared.runs(ClusterAutomataLooks.ordinaryId))]))
        default:
            return nil
        }
    }

    /// The answers `-entries` adds, as API.md has them ("Search", "Sharing",
    /// "Inbox"), and the agent read by its ID, as a link to it is.
    private static func entry(_ method: String, _ path: String, body: Data?) -> JSONValue? {
        let captain = AutomataFixtures.captain
        let agentId = captain.agentId ?? ""
        let at = (Date().timeIntervalSince1970 * 1000).rounded() - 300_000
        switch (method, path) {
        case ("POST", "/v0/search"):
            let asked = body.flatMap { try? JSONValue.decode($0) }?["q"]?.stringValue?.lowercased() ?? ""
            let found: [JSONValue] = !asked.isEmpty && captain.name.lowercased().contains(asked) ? [.object([
                "type": .string("automaton"), "key": .string("automaton:\(captain.id)"), "rank": .number(1), "automatonId": .string(captain.id),
                "agentId": .string(agentId), "name": .string(captain.name), "username": .string(captain.username ?? ""), "match": .string("name"),
            ])] : []
            return .object(["results": .array(found), "truncated": .bool(false), "partial": .bool(false)])
        case ("GET", "/v0/shares"):
            guard ProcessInfo.processInfo.arguments.contains("-shared") else { return .object(["shares": .array([])]) }
            return .object(["shares": .array([.object([
                "item": .string("automaton:\(captain.id)"), "title": .string(captain.name), "byUserId": .string("olga"), "at": .number(at),
                "message": .null, "new": .bool(true), "agentId": .string(agentId), "canShare": .bool(true),
            ])])])
        case ("GET", let path) where path.hasPrefix("/v0/inbox?"):
            return .object(["entries": .array([.object([
                "id": .string("inbox1"), "kind": .string("reaction"), "actor": .object(["kind": .string("agent"), "id": .string(agentId)]),
                "conversation": .object(["kind": .string("agent"), "agentId": .string(agentId), "taskId": .null, "botId": .null, "automatonId": .string(captain.id)]),
                "messageId": .string("m2"), "emoji": .string("🚢"), "excerpt": .string("How’s it going?"), "createdAt": .number(at), "readAt": .null,
            ])]), "unread": .number(1), "nextBefore": .null])
        case ("POST", "/v0/inbox/read"):
            return .object(["unread": .number(0)])
        case ("GET", "/v0/agents/\(agentId)"):
            return .object(["agent": .object(["id": .string(agentId), "workspaceId": .string("w-release"), "status": .string("running"), "title": .string(captain.name)])])
        default:
            return nil
        }
    }

    // MARK: Wire shapes

    static func widget(_ widget: AutomataWire.Widget) -> JSONValue {
        var content: [String: JSONValue] = ["kind": .string(widget.content.kind)]
        switch widget.content {
        case .genui(let render, let images, _):
            content["render"] = render ?? .null
            content["images"] = images ?? .array([])
            content["form"] = form(widget) ?? .null
        case .activity(let activityId): content["activityId"] = .string(activityId)
        case .html(let digest, let size): content["digest"] = .string(digest); content["size"] = .number(Double(size))
        case .markdown(let text): content["text"] = text.map(JSONValue.string) ?? .null
        case .file(let digest, let name, let mediaType, let size):
            content["digest"] = .string(digest); content["name"] = .string(name); content["mediaType"] = .string(mediaType); content["size"] = .number(Double(size))
        case .unknown: break
        }
        return .object([
            "id": .string(widget.id), "x": .number(Double(widget.x)), "y": .number(Double(widget.y)), "w": .number(Double(widget.w)), "h": .number(Double(widget.h)),
            "title": widget.title.map(JSONValue.string) ?? .null, "content": .object(content), "needsInput": .bool(widget.needsInput), "auto": .bool(widget.auto),
            "version": .string(widget.version), "updatedAt": .number(widget.updatedAt),
        ])
    }

    static func form(_ widget: AutomataWire.Widget) -> JSONValue? {
        guard case .genui(_, _, let form?) = widget.content, let data = try? JSONEncoder().encode(form) else { return nil }
        return try? JSONValue.decode(data)
    }

    static func canvas(_ canvas: AutomataWire.Canvas) -> JSONValue {
        func point(_ point: AutomataWire.Point) -> JSONValue {
            .object(["widget": .string(point.widget), "side": .string(point.side), "index": .number(Double(point.index))])
        }
        let arrows: [JSONValue] = canvas.arrows.map { arrow in
            .object(["id": .string(arrow.id), "from": point(arrow.from), "to": point(arrow.to), "shape": .string(arrow.shape), "line": .string(arrow.line),
                     "width": .number(Double(arrow.width)), "color": .string(arrow.color), "heads": .string(arrow.heads), "label": arrow.label.map(JSONValue.string) ?? .null])
        }
        return .object(["widgets": .array(canvas.widgets.map(widget)), "arrows": .array(arrows), "version": canvas.version.map(JSONValue.string) ?? .null])
    }

    // MARK: The conversation

    /// Three turns as the root agent ran them: its log, tool calls and
    /// thinking (none of which its chat shows), its replies, a reply left
    /// empty, and its form; the last message still waiting on a reply.
    private static var runs: [JSONValue] {
        let now = (Date().timeIntervalSince1970 * 1000).rounded()
        func person(_ id: String, _ text: String, at: Double) -> JSONValue {
            .object(["id": .string(id), "role": .string("user"), "createdAt": .number(at), "status": .string("accepted"), "delivery": .string("queue"),
                     "mode": .null, "runId": .string("r-\(id)"), "metadata": .object(["userId": .string("steve")]),
                     "content": .array([.object(["type": .string("text"), "text": .string(text)])])])
        }
        func call(_ id: String, _ name: String, _ arguments: [String: JSONValue], presentation: JSONValue? = nil, form: JSONValue? = nil) -> JSONValue {
            var block: [String: JSONValue] = ["type": .string("tool_call"), "id": .string(id), "name": .string(name), "status": .string("completed"),
                                              "arguments": .object(arguments), "result": .object(["ok": .bool(true)])]
            if let presentation { block["presentation"] = presentation }
            if let form { block["form"] = form }
            return .object(block)
        }
        func agent(_ id: String, at: Double, _ content: [JSONValue]) -> JSONValue {
            .object(["id": .string(id), "role": .string("agent"), "createdAt": .number(at), "metadata": .object([:]), "content": .array(content)])
        }
        func run(_ id: String, at: Double, _ messages: [JSONValue], running: Bool = false) -> JSONValue {
            var run: [String: JSONValue] = ["id": .string(id), "status": .string(running ? "running" : "completed"), "startedAt": .number(at), "messages": .array(messages)]
            if !running { run["endedAt"] = .number(at + 60_000); run["reason"] = .string("completed") }
            return .object(run)
        }
        let text = { (words: String) -> JSONValue in .object(["type": .string("text"), "text": .string(words)]) }
        let t0 = now - 40 * 60_000, t1 = now - 12 * 60_000, t2 = now - 14_000
        let pick = AutomataFixtures.formRender
        return [
            run("r1", at: t0, [
                person("m1", "Ship 2026.12.6 when it’s ready. iOS first, then Android.", at: t0),
                agent("a1", at: t0 + 5_000, [
                    .object(["type": .string("reasoning"), "text": .string("The release skill says main must match origin/main.")]),
                    text("Checking the release skill first."),
                    call("c1", "automaton_log", ["text": .string("Picked up the 2026.12.6 release")]),
                    call("c2", "bash", ["command": .string("git fetch && git status")]),
                    call("c3", "automaton_reply", ["text": .string("On it. I’ll build iOS first and tell you when it’s on **TestFlight**, then Android.")]),
                ]),
            ]),
            run("r2", at: t1, [
                person("m2", "How’s it going?", at: t1),
                agent("a2", at: t1 + 8_000, [
                    call("c4", "automaton_log", ["text": .string("TestFlight build 195 is ready to test")]),
                    call("c5", "automaton_reply", ["text": .string("iOS build 195 is on TestFlight. Android is building on happy-mac-1 now.")]),
                    call("c6", "automaton_reply", ["text": .string("")]),
                    call("c7", "automaton_reply", ["text": .string("Once it’s built, where should Android go?")]),
                    call("c8", "gen_ui", ["title": .string("Track")],
                         presentation: .object(["type": .string("gen_ui"), "document": pick]),
                         form: .object(["mode": .string("background"), "state": .string("open"), "expiresAt": .null, "submission": .null])),
                ]),
            ]),
            run("r3", at: t2, [person("m3", "Also draft the release notes, short please.", at: t2)], running: true),
        ]
    }

    // MARK: Bytes

    /// The activity an `activity` widget shows: Android's build, its steps.
    private static var activity: JSONValue {
        let render = AutomataFixtures.json(#"""
        {"genuiRender":1,"compiler":"1.0.0","fallback":"Android build: compiling, then signing and upload.","root":"card","elements":{
          "card":{"type":"box","props":{"role":"card","gap":"blocks"},"children":["steps"]},
          "steps":{"type":"box","props":{"gap":"items"},"children":["s0","s1","s2"]},
          "s0":{"type":"box","props":{"direction":"row","gap":"inline","align":"start"},"children":["s0.m","s0.t"]},
          "s0.m":{"type":"marker","props":{"status":"done","rail":true}},
          "s0.t":{"type":"text","props":{"spans":[{"text":"Bump versionCode to 412"}]}},
          "s1":{"type":"box","props":{"direction":"row","gap":"inline","align":"start"},"children":["s1.m","s1.t"]},
          "s1.m":{"type":"marker","props":{"status":"active","rail":true}},
          "s1.t":{"type":"text","props":{"spans":[{"text":"Build the release bundle"}]}},
          "s2":{"type":"box","props":{"direction":"row","gap":"inline","align":"start"},"children":["s2.m","s2.t"]},
          "s2.m":{"type":"marker","props":{"status":"pending"}},
          "s2.t":{"type":"text","props":{"spans":[{"text":"Upload to Google Play"}]}}}}
        """#)
        return .object([
            "id": .string("act-android"), "agentId": .string("agent-android"), "rootAgentId": .string("agent-release"), "title": .string("Android build"),
            "summary": .string("Compiling the release bundle."), "state": .string("ongoing"), "outcome": .null,
            "status": .object(["label": .string("Building"), "icon": .string("hammer")]), "render": render, "images": .array([]),
            "version": .string("v3"), "createdAt": .number(AutomataFixtures.now - 600_000), "updatedAt": .number(AutomataFixtures.now - 60_000), "completedAt": .null,
        ])
    }

    /// Release Captain's picture: a ship's wheel colours on a gradient.
    private static let avatar: Data = UIGraphicsImageRenderer(size: CGSize(width: 192, height: 192)).pngData { context in
        let colors = [UIColor.systemIndigo.cgColor, UIColor.systemTeal.cgColor] as CFArray
        let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0, 1])!
        context.cgContext.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: 192, y: 192), options: [])
        let symbol = UIImage(systemName: "helm", withConfiguration: UIImage.SymbolConfiguration(pointSize: 96, weight: .semibold))?
            .withTintColor(.white, renderingMode: .alwaysOriginal)
        symbol?.draw(in: CGRect(x: 40, y: 40, width: 112, height: 112))
    }

    /// The changelog the `file` widget opens: one page of PDF.
    private static let changelog: Data = UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 612, height: 792)).pdfData { context in
        context.beginPage()
        ("2026.12.6\n\n• Automata on iOS and Android\n• Faster cold start\n• Fixes" as NSString)
            .draw(in: CGRect(x: 72, y: 72, width: 468, height: 600), withAttributes: [.font: UIFont.systemFont(ofSize: 22)])
    }
}
#endif
