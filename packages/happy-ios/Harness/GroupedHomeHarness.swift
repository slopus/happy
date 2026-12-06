#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
import CoreText
@testable import HappyCore
import HappyLayout
@testable import HappyUI
import UIKit

private struct GroupedHomeHTTP: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse { throw URLError(.notConnectedToInternet) }
}
private struct GroupedHomeSockets: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection { throw URLError(.notConnectedToInternet) }
}

/// A computer with bots, tasks, Surfaces and a project, each with nested
/// conversations. A task or bot made here (`POST /v0/tasks`, `/v0/bots`)
/// is a row of its own each time it is asked for, so one asked for twice
/// shows twice; given no name, it names itself after its first message, as
/// the daemon does.
private actor GroupedHomeTransport: AgentTransport {
    /// The cloned repo's picture, as the daemon serves it.
    let avatar: Data
    let lineCounts: Bool
    /// Every name but Happy's runs past its row (`-longTitles`).
    let longTitles: Bool
    /// Onboarding emails waits, its clock after counts, beside the signal
    /// and the question (`-statusMarks`).
    let statusMarks: Bool
    init(avatar: Data, lineCounts: Bool = false, longTitles: Bool = false, statusMarks: Bool = false) { self.avatar = avatar; self.lineCounts = lineCounts; self.longTitles = longTitles; self.statusMarks = statusMarks }

    /// `tasks` with `-statusMarks`' wait.
    private func marked(_ tasks: [[String: Any]]) -> [[String: Any]] {
        guard statusMarks else { return tasks }
        return tasks.map { task in
            guard task["id"] as? String == "onboarding", var agent = task["agent"] as? [String: Any] else { return task }
            var task = task
            agent["status"] = "working"
            agent["wait"] = ["startedAt": Self.now - 60_000, "dueAt": Self.now + 3_600_000]
            task["agent"] = agent
            return task
        }
    }

    /// `entries` with each name and title (a subtask's too) run long.
    private func lengthened(_ entries: [[String: Any]]) -> [[String: Any]] {
        guard longTitles else { return entries }
        func long(_ value: Any?) -> Any? {
            guard let text = value as? String, text != "Happy" else { return value }
            return text + " for the autumn launch and everything around it"
        }
        func agent(_ value: [String: Any]) -> [String: Any] {
            var copy = value
            copy["title"] = long(copy["title"])
            if let subtasks = copy["subtasks"] as? [[String: Any]] { copy["subtasks"] = subtasks.map(agent) }
            if let agents = copy["agents"] as? [[String: Any]] { copy["agents"] = agents.map(agent) }
            return copy
        }
        return entries.map { entry in
            var entry = agent(entry)
            entry["name"] = long(entry["name"])
            if let inner = entry["agent"] as? [String: Any] { entry["agent"] = agent(inner) }
            return entry
        }
    }

    /// Tasks and bots made here, newest first, the ones still to be named
    /// by their first message, and the events stream to tell of them.
    private var made: [[String: Any]] = []
    private var madeBots: [[String: Any]] = []
    private var unnamed: Set<String> = []
    /// Says `capabilities.taskDrafts` (`-taskDrafts`): a task asked for as a
    /// draft stays one until its first message, as happy-cluster's does.
    private var taskDrafts = false
    /// Each agent's composer draft, as `PUT /v0/agents/:id/draft` left it.
    private var composerDrafts: [String: Any] = [:]
    private var events: AsyncThrowingStream<Data, Error>.Continuation?
    private var sequence = 1

    // Whole milliseconds: the schema's `createdAt` is an integer.
    private static let now = (Date().timeIntervalSince1970 * 1000).rounded()

    private static func agent(_ id: String, _ title: String, status: String = "idle", question: Bool = false, unread: Bool = false, line: String? = nil, subtasks: [[String: Any]] = [], parent: String? = nil, ago minutes: Double = 240) -> [String: Any] {
        var agent: [String: Any] = ["id": id, "workspaceId": "w-\(id)", "title": title, "status": status, "subtasks": subtasks, "lastActivityAt": now - minutes * 60_000]
        if question { agent["pendingQuestionId"] = "q-\(id)" }
        if unread { agent["unread"] = ["reason": "message", "since": now] }
        if let line { agent["statusLine"] = ["text": line, "updatedAt": now - 6 * 60_000] }
        if let parent { agent["parentAgentId"] = parent }
        return agent
    }

    static var bots: [[String: Any]] { [
        ["id": "happy", "name": "Happy", "systemKey": "chief_of_staff", "status": "active", "agent": agent("happy-agent", "Happy", line: "Watching the release", subtasks: [
            agent("happy-sub1", "Triage new issues", status: "working", parent: "happy-agent", ago: 7),
            agent("happy-sub2", "Weekly digest", parent: "happy-agent"),
        ], ago: 25)],
        ["id": "research", "name": "Research Assistant", "status": "active", "agent": agent("research-agent", "Research Assistant", status: "working", line: "Reading the papers", ago: 3)],
        ["id": "release", "name": "Release Bot", "status": "active", "agent": agent("release-agent", "Release Bot", question: true, line: "Ship 2026.10.4 to TestFlight?", ago: 12)],
    ] }

    static var tasks: [[String: Any]] { [
        ["id": "landing", "name": "Landing page copy", "agent": agent("landing-agent", "Landing page copy", unread: true, line: "Drafted three headlines", ago: 5)],
        ["id": "crash", "name": "Fix login crash", "agent": agent("crash-agent", "Fix login crash", status: "working", line: "Bisecting the keychain change", subtasks: [
            agent("crash-sub1", "Reproduce on iOS 26", parent: "crash-agent"),
            agent("crash-sub2", "Write the regression test", status: "working", parent: "crash-agent", ago: 2),
        ], ago: 1)],
        ["id": "report", "name": "Quarterly report", "agent": agent("report-agent", "Quarterly report", line: "Charts are in the doc", ago: 40)],
        ["id": "onboarding", "name": "Onboarding emails", "agent": agent("onboarding-agent", "Onboarding emails")],
    ] }

    static var surfaces: [[String: Any]] { [
        ["id": "groceries", "name": "Groceries", "type": "todo", "members": [["userId": NSNull(), "orderKey": "a"]]],
        ["id": "notes", "name": "Design notes", "type": "document", "members": [["userId": NSNull(), "orderKey": "b"]]],
        ["id": "calendar", "name": "Team calendar", "type": "calendar", "members": [["userId": NSNull(), "orderKey": "c"]]],
    ] }

    /// `GET /v0/health`'s answer, which the bootstrap carries too.
    private func health() -> [String: Any] {
        var health: [String: Any] = ["ready": true, "version": ["protocol": 27], "capabilities": ["sidebarOperations": true, "taskDrafts": taskDrafts]]
        if shareLinks || linkChips { health["instanceId"] = Self.instanceId }
        return health
    }

    private func desktop() -> [String: Any] {
        [
            "cursor": "c1", "health": health(), "profile": ["userId": NSNull()],
            "userSettings": userSettings.map { ["key": $0.key, "value": $0.value, "updatedAt": Self.now] },
            "bots": lengthened(bots), "tasks": lengthened(marked(tasks)),
            "taskMemberships": tasks.map { task -> [String: Any] in
                let id = task["id"] as! String
                return ["taskId": id, "orderKey": "a", "returnedAt": returnedAt[id] ?? NSNull()]
            },
            "taskPins": pins.map(Self.json) ?? NSNull(),
            "surfaces": Self.surfaces,
            "projects": lengthened([
                ["id": "p1", "name": "happy", "status": "active", "orderKey": "a", "avatar": ["kind": "image", "source": "user", "thumbhash": "1QcSHQRnh493V4dIh4eXh1h4kJUI"], "agents": [Self.agent("root", "Root chat")]],
                ["id": "p2", "name": "website", "status": "active", "orderKey": "b", "agents": []],
            ]),
            "workspaces": lengthened([
                ["id": "w1", "projectId": "p1", "parentId": "p1", "name": "ios-grouped-home", "kind": "worktree", "status": "active", "orderKey": "a", "agents": [Self.agent("w1-agent", "Grouped home", ago: 18)]],
            ]),
        ]
    }

    private var tasks: [[String: Any]] { arranged(made + base, taskOrder) }
    private var bots: [[String: Any]] { arranged(madeBots + Self.bots, botOrder) }

    /// The bots and tasks as moved and archived here (`POST …/reorder`,
    /// `…/archive`), as the daemon keeps them; any the person may archive.
    private var botOrder: [String]?
    private var taskOrder: [String]?
    private var archived: Set<String> = []

    private func arranged(_ entries: [[String: Any]], _ order: [String]?) -> [[String: Any]] {
        let live = entries.map { entry -> [String: Any] in
            var entry = entry
            entry["canArchive"] = true
            entry["version"] = "v1"
            if let id = entry["id"] as? String, archived.contains(id) { entry["status"] = "archived" }
            return entry
        }
        guard let order else { return live }
        // One made since the last move comes first, as made.
        let rank = Dictionary(order.enumerated().map { ($1, $0) }, uniquingKeysWith: { first, _ in first })
        return live.enumerated().sorted { (rank[$0.element["id"] as? String ?? ""] ?? -1, $0.offset) < (rank[$1.element["id"] as? String ?? ""] ?? -1, $1.offset) }.map(\.element)
    }

    private static func moved(_ ids: [String], _ id: String, after: String?) -> [String] {
        var ids = ids.filter { $0 != id }
        ids.insert(id, at: after.flatMap { ids.firstIndex(of: $0).map { $0 + 1 } } ?? 0)
        return ids
    }
    private lazy var base: [[String: Any]] = Self.tasks + (pins != nil ? Self.pinTasks : []) + (churns ? (1...24).map { n in
        ["id": "busy\(n)", "name": "Busy task number \(n) with a long title", "agent": Self.agent("busy\(n)-agent", "Busy task \(n)", status: n % 3 == 0 ? "idle" : "working", ago: Double(n))]
    } : [])
    private var counts: [String: (Int, Int)] = [:]
    var churns = false
    private var fresh = 0
    func setChurns(_ on: Bool) { churns = on }

    /// `-shareLinks`: the computer names its installation, so links copy
    /// as link.happy.page share links, and Landing page copy's reply holds
    /// three: Happy's, a task's and another server's.
    var shareLinks = false
    func setShareLinks(_ on: Bool) { shareLinks = on }

    /// `-routeSpeeds`: the models the effort list's Speed and Harness are
    /// shown against, all made up. Codex is served three ways, two with
    /// Fast; Claude two ways, neither. `PUT /v0/user-settings/:key` is
    /// kept, so Ruflo's switch in Settings holds (`-rufloOn` starts it on).
    var routeSpeeds = false
    func setRouteSpeeds(_ on: Bool, rufloOn: Bool) {
        routeSpeeds = on
        if rufloOn { userSettings["happy-desktop.ruflo"] = ["enabled": true, "maxAgents": 4, "usageLimit": "standard-stop", "projects": [String](), "onDisable": "keep-resume"] }
    }
    private var userSettings: [String: Any] = [:]
    /// Written out, so the accounts keep their order as the daemon's do.
    private static let routeSpeedsConfig = Data(#"""
    {"config": {
        "node": {"name": "Personal MacBook Pro"},
        "defaults": {"providerId": "agent-openai", "modelId": "openai/gpt-6.2-sol", "permissionMode": "auto"},
        "models": {
            "openai/gpt-6.2-sol": {"name": "GPT-6.2 Sol", "efforts": ["medium", "high", "max"], "defaultEffort": "high", "serviceTiers": ["priority"],
                "serviceTierOptions": [{"id": null, "label": "Regular"}, {"id": "priority", "label": "Fast"}]},
            "openai/gpt-6.2-astra": {"name": "GPT-6.2 Astra", "efforts": ["medium", "high"], "defaultEffort": "high", "serviceTiers": ["priority"],
                "serviceTierOptions": [{"id": null, "label": "Regular"}, {"id": "priority", "label": "Fast"}]},
            "anthropic/opus-5.5": {"name": "Opus 5.5", "efforts": ["high", "max"], "defaultEffort": "high", "serviceTiers": [],
                "serviceTierOptions": [{"id": null, "label": "Regular"}]},
            "anthropic/fable-5.2": {"name": "Fable 5.2 1M", "efforts": ["high", "max"], "defaultEffort": "high", "serviceTiers": [],
                "serviceTierOptions": [{"id": null, "label": "Regular"}]}
        },
        "providers": {
            "agent-openai": {"name": "Happy Agent · OpenAI", "type": "codex", "enabled": true,
                "models": [{"id": "openai/gpt-6.2-sol", "enabled": true}, {"id": "openai/gpt-6.2-astra", "enabled": true}]},
            "codex-cli": {"name": "Codex CLI · OpenAI", "type": "codex", "enabled": true,
                "models": [{"id": "openai/gpt-6.2-sol", "enabled": true}, {"id": "openai/gpt-6.2-astra", "enabled": true}]},
            "opencode-openai": {"name": "OpenCode · OpenAI", "type": "codex", "enabled": true,
                "models": [{"id": "openai/gpt-6.2-sol", "enabled": true, "serviceTiers": [], "serviceTierOptions": [{"id": null, "label": "Regular"}]}]},
            "agent-claude": {"name": "Happy Agent · Claude", "type": "claude", "enabled": true,
                "models": [{"id": "anthropic/opus-5.5", "enabled": true}, {"id": "anthropic/fable-5.2", "enabled": true}]},
            "claude-code": {"name": "Claude Code · OmniRoute", "type": "claude", "enabled": true,
                "models": [{"id": "anthropic/opus-5.5", "enabled": true}, {"id": "anthropic/fable-5.2", "enabled": true}]}
        }
    }}
    """#.utf8)
    static let instanceId = "k3x9q2m7p0a4b8c1d5e6f7g2"
    private static var shareLinksRuns: Data {
        let page = "https://link.happy.page/#1/\(instanceId)/agents"
        let reply = "Ask [](\(page)/happy-agent?as=bot) about the tone, and read [the crash](\(page)/crash-agent?as=task) first. "
            + "Theirs: https://link.happy.page/#1/m1n2b3v4c5x6z7l8k9j0h1g2/agents/t7bgxjt05aexj73frl6ul37e?as=task"
        let run: [String: Any] = ["id": "r1", "status": "completed", "startedAt": now - 60_000, "endedAt": now - 50_000, "reason": "completed", "messages": [
            ["id": "u1", "role": "user", "createdAt": now - 60_000, "metadata": [:], "status": "accepted", "delivery": "queue", "runId": "r1", "mode": ["providerId": "claude", "modelId": "opus", "effort": "medium", "serviceTier": NSNull(), "permissionMode": "auto"], "content": [["type": "text", "text": "Who should I ask about the headlines?"]]],
            ["id": "m1", "role": "agent", "createdAt": now - 55_000, "metadata": [:], "content": [["type": "text", "text": reply]]],
        ]]
        return (try? JSONSerialization.data(withJSONObject: ["runs": [run], "hasMore": false])) ?? Data()
    }

    /// `-linkChips`: as `-shareLinks`, and Landing page copy's conversation
    /// links a task, a bot at work, an artifact, a task in bold, an agent
    /// this phone doesn't hold and another server's task, each read as what
    /// it names now whatever words it was written with, and a task by a
    /// bare share link; the person's message links one task, and the
    /// artifact is a Markdown brief whose links keep the words they were
    /// written with, an empty `[]` reading as the name or the placeholder.
    var linkChips = false
    func setLinkChips(_ on: Bool) { linkChips = on }
    private static var linkChipsRuns: Data {
        let page = "https://link.happy.page/#1/\(instanceId)/agents"
        let reply = "Here is where things stand.\n\n"
            + "- Task: [](\(page)/report-agent?as=task) has its charts.\n"
            + "- Bot: [a stale name](happy://agents/research-agent) is reading the papers.\n"
            + "- Artifact: [](happy://artifacts/brief) is ready.\n"
            + "- Bold: **[](\(page)/onboarding-agent?as=task)** go out Monday.\n"
            + "- Archived: [](\(page)/gone-agent?as=session)\n"
            + "- Bare: \(page)/report-agent?as=task\n"
            + "- Theirs: [](https://link.happy.page/#1/m1n2b3v4c5x6z7l8k9j0h1g2/agents/t7bgxjt05aexj73frl6ul37e?as=task)"
        let run: [String: Any] = ["id": "r1", "status": "completed", "startedAt": now - 60_000, "endedAt": now - 50_000, "reason": "completed", "messages": [
            ["id": "u1", "role": "user", "createdAt": now - 60_000, "metadata": [:], "status": "accepted", "delivery": "queue", "runId": "r1", "mode": ["providerId": "claude", "modelId": "opus", "effort": "medium", "serviceTier": NSNull(), "permissionMode": "auto"], "content": [["type": "text", "text": "How is [](\(page)/crash-agent?as=task) going?"]]],
            ["id": "m1", "role": "agent", "createdAt": now - 55_000, "metadata": [:], "content": [["type": "text", "text": reply]]],
        ]]
        return (try? JSONSerialization.data(withJSONObject: ["runs": [run], "hasMore": false])) ?? Data()
    }
    static let brief = """
        # Launch brief

        Owner: [](https://link.happy.page/#1/\(instanceId)/agents/crash-agent?as=task)

        Ask [the researcher](happy://agents/research-agent) for sources, and tick off [the list](happy://\(instanceId)/surfaces/groceries).

        Before: [the old plan](https://link.happy.page/#1/\(instanceId)/agents/gone-agent?as=task), [](https://link.happy.page/#1/\(instanceId)/agents/gone-agent?as=task)

        Their plan: https://link.happy.page/#1/m1n2b3v4c5x6z7l8k9j0h1g2/agents/t7bgxjt05aexj73frl6ul37e?as=task
        """
    private static var briefFile: [String: Any] { ["path": "brief.md", "mimeType": "text/markdown", "size": brief.utf8.count] }

    /// One step of a computer whose agents work: line counts tick, a run
    /// starts or ends, an agent does something, a new task arrives on top.
    func churn(_ step: Int) {
        var random = SystemRandomNumberGenerator()
        let working = (made + base).compactMap { $0["agent"] as? [String: Any] }.filter { $0["status"] as? String == "working" }
        for agent in working.shuffled().prefix(3) {
            guard let workspace = agent["workspaceId"] as? String else { continue }
            var count = counts[workspace] ?? (Int.random(in: 1...300, using: &random), Int.random(in: 0...90, using: &random))
            count.0 += Int.random(in: 1...40, using: &random)
            if Bool.random(using: &random) { count.1 += Int.random(in: 1...9, using: &random) }
            counts[workspace] = count
            tell("git.updated", ["workspaceId": workspace, "git": ["comparison": "ready", "insertions": count.0, "deletions": count.1, "countsExact": true, "scannedAt": Date().timeIntervalSince1970 * 1000]])
        }
        switch Int.random(in: 0..<8, using: &random) {
        case 0:
            fresh += 1
            let n = fresh
            let agentId = "fresh\(n)-agent"
            let task: [String: Any] = ["id": "fresh\(n)", "name": "Fresh work \(n): Creating and Writing Artifacts", "status": "active", "agent": Self.agent(agentId, "Fresh \(n)", status: "working", ago: 0)]
            made.insert(task, at: 0)
            tell("task.created", ["task": task])
        case 1, 2:
            var all = made + base
            guard !all.isEmpty else { return }
            let index = Int.random(in: 0..<all.count, using: &random)
            guard var agent = all[index]["agent"] as? [String: Any] else { return }
            agent["status"] = agent["status"] as? String == "working" ? "idle" : "working"
            agent["lastActivityAt"] = Date().timeIntervalSince1970 * 1000
            all[index]["agent"] = agent
            if index < made.count { made[index] = all[index] } else { base[index - made.count] = all[index] }
            tell("agent.updated", ["agent": agent])
        case 3, 4:
            if made.count > 6 {
                let gone = made.remove(at: Int.random(in: 0..<made.count, using: &random))
                tell("task.updated", ["taskId": gone["id"]!])
            }
        default:
            break
        }
    }

    // MARK: Pins (`-pins`)

    /// The person's pins, as the server keeps them; nil: a server without them.
    private var pins: TaskPins?
    private var returnedAt: [String: Double] = [:]
    private var groupImages: [String: Data] = [:]
    func setPins(_ on: Bool) { pins = on ? Self.startPins : nil }
    func setTaskDrafts(_ on: Bool) { taskDrafts = on }

    static var pinTasks: [[String: Any]] { [
        ["id": "pricing", "name": "Pricing experiment", "agent": agent("pricing-agent", "Pricing experiment", line: "Two variants live", ago: 90)],
        ["id": "docs", "name": "Docs cleanup", "agent": agent("docs-agent", "Docs cleanup", ago: 300)],
    ] }

    static var startPins: TaskPins {
        TaskPins(revision: 3, groups: [
            PinGroup(id: "glaunch", name: "Launch", icon: .glyph("sparkles-outline"), createdAt: now, updatedAt: now,
                     tasks: [PinnedTask(taskId: "crash", pinnedAt: now), PinnedTask(taskId: "landing", pinnedAt: now)]),
            PinGroup(id: "gsomeday", name: "Someday", icon: nil, collapsed: true, createdAt: now, updatedAt: now,
                     tasks: [PinnedTask(taskId: "docs", pinnedAt: now)]),
        ])
    }

    static func json<T: Encodable>(_ value: T) -> Any {
        (try? JSONEncoder().encode(value)).flatMap { try? JSONSerialization.jsonObject(with: $0) } ?? NSNull()
    }

    /// A pin route, as happy-cluster answers it: the whole state, and the
    /// events the change causes.
    private func pinRoute(_ change: PinChange, mutationId: String?) throws -> HTTP1Response {
        guard let held = pins else { return .init(status: 404, body: Data("{}".utf8)) }
        var returned: [String: Double] = [:]
        let now = (Date().timeIntervalSince1970 * 1000).rounded()
        var next = held.applying(change, now: now, returned: &returned)
        if next != held {
            next.revision = held.revision + 1
            pins = next
            var payload: [String: Any] = ["taskPins": Self.json(next)]
            if let mutationId { payload["mutationId"] = mutationId }
            tell("task_pins.updated", payload)
            for (taskId, at) in returned {
                returnedAt[taskId] = at
                tell("task.membership.updated", ["membership": ["taskId": taskId, "orderKey": "a", "returnedAt": at]])
            }
        }
        return .init(status: 200, body: try JSONSerialization.data(withJSONObject: ["taskPins": Self.json(pins!)]))
    }

    private func groupRoute(method: String, parts: [String], sent: [String: Any], body: Data?) throws -> HTTP1Response {
        let id = parts[2], rest = parts.count > 3 ? parts[3] : ""
        let mutationId = sent["mutationId"] as? String
        switch (method, rest) {
        case ("PATCH", ""):
            var icon: PinIcon??
            if let set = sent["icon"] { icon = .some((set as? [String: Any])?["name"].flatMap { $0 as? String }.map(PinIcon.glyph)) }
            return try pinRoute(.edit(groupId: id, name: sent["name"] as? String, icon: icon, collapsed: sent["collapsed"] as? Bool), mutationId: mutationId)
        case ("POST", "reorder"):
            return try pinRoute(.move(groupId: id, afterGroupId: sent["afterGroupId"] as? String), mutationId: mutationId)
        case ("DELETE", ""):
            return try pinRoute(.delete(groupId: id), mutationId: mutationId)
        case ("PUT", "image"):
            guard var held = pins, let index = held.groups.firstIndex(where: { $0.id == id }), let body else { return .init(status: 404, body: Data("{}".utf8)) }
            let digest = "d\(body.count)-\(sequence)"
            groupImages[id] = body
            held.groups[index].icon = .image(digest: digest, mime: "image/jpeg", thumbhash: digest)
            held.revision += 1
            pins = held
            tell("task_pins.updated", ["taskPins": Self.json(held)])
            return .init(status: 200, body: try JSONSerialization.data(withJSONObject: ["taskPins": Self.json(held)]))
        case ("GET", "image"):
            guard let image = groupImages[id] else { return .init(status: 404, body: Data("{}".utf8)) }
            return .init(status: 200, body: image)
        default:
            return .init(status: 404, body: Data("{}".utf8))
        }
    }

    private func tell(_ type: String, _ payload: [String: Any]) {
        sequence += 1
        guard let data = try? JSONSerialization.data(withJSONObject: ["type": type, "payload": payload]) else { return }
        events?.yield(Data("id: c\(sequence)\nevent: event\ndata: ".utf8) + data + Data("\n\n".utf8))
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        let route = path.split(separator: "?").first.map(String.init) ?? path
        if route == "/v0/projects/p1/avatar" { return .init(status: 200, body: avatar) }
        let sent = body.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
        if routeSpeeds, method == "PUT", route.hasPrefix("/v0/user-settings/") {
            let key = String(route.dropFirst("/v0/user-settings/".count)).removingPercentEncoding ?? ""
            userSettings[key] = sent["value"] ?? NSNull()
            let setting: [String: Any] = ["key": key, "value": sent["value"] ?? NSNull(), "updatedAt": sent["updatedAt"] ?? Self.now]
            return .init(status: 200, body: try JSONSerialization.data(withJSONObject: ["setting": setting]))
        }
        if route == "/v0/git/watch" {
            if churns {
                var snapshots: [String: Any] = [:]
                for id in sent["workspaceIds"] as? [String] ?? [] {
                    let count = counts[id] ?? (0, 0)
                    snapshots[id] = ["comparison": "ready", "insertions": count.0, "deletions": count.1, "countsExact": true, "scannedAt": Self.now]
                }
                return .init(status: 200, body: try JSONSerialization.data(withJSONObject: ["snapshots": snapshots]))
            }
            var samples: [String: (Int, Int, Bool)] = lineCounts ? [
                "w-happy-sub1": (42, 7, true), "w-research-agent": (1250, 0, true),
                "w-release-agent": (0, 18, true), "w-landing-agent": (128, 34, true),
                "w-crash-agent": (309, 324, true), "w-crash-sub1": (1, 0, true),
                "w-crash-sub2": (12345, 1234, false), "p1": (76, 9, true), "w1": (25, 4, true),
            ] : [:]
            if lineCounts, statusMarks { samples["w-onboarding-agent"] = (64, 3, true) }
            var snapshots: [String: Any] = [:]
            for id in sent["workspaceIds"] as? [String] ?? [] {
                let counts = samples[id] ?? (0, 0, true)
                snapshots[id] = ["comparison": "ready", "insertions": counts.0, "deletions": counts.1, "countsExact": counts.2, "scannedAt": Self.now]
            }
            return .init(status: 200, body: try JSONSerialization.data(withJSONObject: ["snapshots": snapshots]))
        }
        if method == "POST", route == "/v0/tasks" || route == "/v0/bots" {
            let bot = route == "/v0/bots"
            let agentId = sent["agentId"] as? String ?? "made-\(made.count + madeBots.count)"
            let name = sent["name"] as? String ?? (bot ? "New Bot" : "New Task")
            if sent["name"] == nil { unnamed.insert(agentId) }
            var agent = Self.agent(agentId, name, ago: 0)
            agent["workspaceId"] = sent["workspaceId"] as? String ?? "w-\(agentId)"
            var made: [String: Any] = ["id": sent["id"] as? String ?? agentId, "name": name, "status": "active", "agent": agent]
            if taskDrafts, !bot, sent["draft"] as? Bool == true { made["draft"] = true }
            if bot {
                madeBots.insert(made, at: 0)
                tell("bot.created", ["bot": made])
                return .init(status: 201, body: try JSONSerialization.data(withJSONObject: ["bot": made]))
            }
            self.made.insert(made, at: 0)
            tell("task.created", ["task": made])
            if taskDrafts { tell("task.joined", ["membership": ["taskId": made["id"]!, "orderKey": "0"]]) }
            return .init(status: 200, body: try JSONSerialization.data(withJSONObject: ["task": made, "membership": ["taskId": made["id"]!]]))
        }
        // A bot or task read, moved or archived (`/v0/bots/:id`, `/v0/tasks/:id`).
        let parts = route.split(separator: "/").map(String.init)
        if parts.count >= 3, parts[1] == "task-pin-groups" { return try groupRoute(method: method, parts: parts, sent: sent, body: body) }
        if method == "POST", parts.count == 4, parts[1] == "tasks", parts[3] == "pin" || parts[3] == "unpin" {
            let taskId = parts[2], mutationId = sent["mutationId"] as? String
            if parts[3] == "unpin" { return try pinRoute(.unpin(taskId: taskId), mutationId: mutationId) }
            if let group = sent["newGroup"] as? [String: Any], let id = group["id"] as? String, let name = group["name"] as? String {
                let icon = (group["icon"] as? [String: Any])?["name"].flatMap { $0 as? String }.map(PinIcon.glyph)
                let newGroup = PinChange.NewGroup(id: id, name: name, icon: icon, afterGroupId: group["afterGroupId"] as? String)
                return try pinRoute(.pin(taskId: taskId, groupId: id, afterTaskId: nil, newGroup: newGroup), mutationId: mutationId)
            }
            guard let groupId = sent["groupId"] as? String else { return .init(status: 400, body: Data(#"{"error":"bad","code":"invalid_request"}"#.utf8)) }
            return try pinRoute(.pin(taskId: taskId, groupId: groupId, afterTaskId: sent["afterTaskId"] as? String, newGroup: nil), mutationId: mutationId)
        }
        if parts.count >= 3, parts[0] == "v0", parts[1] == "bots" || parts[1] == "tasks", parts[2] != "" {
            let bot = parts[1] == "bots", id = parts[2]
            let entries = bot ? bots : tasks
            guard let entry = entries.first(where: { $0["id"] as? String == id }) else { return .init(status: 404, body: Data("{}".utf8)) }
            switch (method, parts.count > 3 ? parts[3] : "") {
            case ("GET", ""):
                break
            case ("POST", "reorder"):
                let ids = entries.compactMap { $0["id"] as? String }
                if bot { botOrder = Self.moved(ids, id, after: sent["afterId"] as? String) } else { taskOrder = Self.moved(ids, id, after: sent["afterId"] as? String) }
                tell(bot ? "bot.updated" : "task.reordered", bot ? ["botId": id] : ["taskId": id])
            case ("POST", "archive"):
                archived.insert(id)
                tell(bot ? "bot.updated" : "task.updated", bot ? ["botId": id] : ["taskId": id])
            default:
                return .init(status: 404, body: Data("{}".utf8))
            }
            let answer: [String: Any] = bot ? ["bot": entry] : ["task": entry, "membership": ["taskId": id]]
            return .init(status: 200, body: try JSONSerialization.data(withJSONObject: answer))
        }
        if linkChips, route.hasPrefix("/v0/artifacts/brief") {
            switch route {
            case "/v0/artifacts/brief":
                return .init(status: 200, body: try JSONSerialization.data(withJSONObject: ["artifact": ["id": "brief", "type": "markdown", "title": "Launch brief", "status": "active", "latestVersion": 1]]))
            case "/v0/artifacts/brief/versions/latest", "/v0/artifacts/brief/versions/1":
                return .init(status: 200, body: try JSONSerialization.data(withJSONObject: ["version": ["artifactId": "brief", "number": 1, "title": "Launch brief", "entry": Self.briefFile, "files": [Self.briefFile]]]))
            case "/v0/artifacts/brief/versions/1/files/brief.md":
                return .init(status: 200, body: Data(Self.brief.utf8))
            default:
                return .init(status: 404, body: Data("{}".utf8))
            }
        }
        if route.hasPrefix("/v0/agents/") {
            let agentId = route.split(separator: "/")[2]
            if route.hasSuffix("/draft") {
                if method == "PUT" { composerDrafts[String(agentId)] = ["value": sent["draft"] ?? NSNull(), "updatedAt": sent["updatedAt"] ?? NSNull()] }
                let draft = composerDrafts[String(agentId)] ?? ["value": NSNull(), "updatedAt": NSNull()]
                return .init(status: 200, body: try JSONSerialization.data(withJSONObject: ["draft": draft]))
            }
            if method == "POST", route.hasSuffix("/send") {
                // A draft task's first message publishes it.
                if let index = made.firstIndex(where: { ($0["agent"] as? [String: Any])?["id"] as? String == String(agentId) && $0["draft"] as? Bool == true }) {
                    made[index]["draft"] = false
                    tell("task.updated", ["taskId": made[index]["id"]!, "changes": ["draft": false]])
                }
                // The first message names its task or bot, if it has no name.
                if unnamed.remove(String(agentId)) != nil, let text = sent["text"] as? String {
                    func owns(_ entry: [String: Any]) -> Bool { (entry["agent"] as? [String: Any])?["id"] as? String == String(agentId) }
                    if let index = made.firstIndex(where: owns) {
                        made[index]["name"] = text
                        tell("task.updated", ["taskId": made[index]["id"]!])
                    } else if let index = madeBots.firstIndex(where: owns) {
                        madeBots[index]["name"] = text
                        tell("bot.updated", ["botId": madeBots[index]["id"]!])
                    }
                }
                return .init(status: 200, body: Data("{}".utf8))
            }
            if route.hasSuffix("/messages") {
                if linkChips, agentId == "landing-agent" { return .init(status: 200, body: Self.linkChipsRuns) }
                if shareLinks, agentId == "landing-agent" { return .init(status: 200, body: Self.shareLinksRuns) }
                return .init(status: 200, body: Data(#"{"runs":[],"hasMore":false}"#.utf8))
            }
            if route.hasSuffix("/bootstrap") {
                return .init(status: 200, body: try JSONSerialization.data(withJSONObject: ["agent": ["id": String(agentId), "workspaceId": "w-\(agentId)", "status": "idle"], "pending": []]))
            }
        }
        let object: [String: Any]
        switch route {
        case "/v0/health": object = health()
        case "/v0/config" where routeSpeeds: return .init(status: 200, body: Self.routeSpeedsConfig)
        case "/v0/config": object = ["config": [
            "node": ["name": "Personal MacBook Pro"],
            "defaults": ["providerId": "claude", "modelId": "anthropic/opus-5", "permissionMode": "auto"],
            "models": ["anthropic/opus-5": ["name": "Opus 5", "efforts": ["medium", "high"], "defaultEffort": "medium"]],
            "providers": ["claude": ["type": "claude", "enabled": true, "models": [["id": "anthropic/opus-5", "enabled": true]]]],
        ]]
        case "/v0/bootstrap/desktop": object = desktop()
        case "/v0/bots": object = ["bots": bots]
        case "/v0/tasks": object = ["tasks": tasks, "memberships": tasks.map { ["taskId": $0["id"]!] }]
        case "/v0/surfaces": object = ["surfaces": Self.surfaces.map { ["id": $0["id"]!, "name": $0["name"]!, "type": $0["type"]!] }]
        default: return .init(status: 404, body: Data("{}".utf8))
        }
        return .init(status: 200, body: try JSONSerialization.data(withJSONObject: object))
    }

    func stream(path: String, credential: String, headers: [String: String]) throws -> HTTP1Stream {
        let (body, continuation) = AsyncThrowingStream<Data, Error>.makeStream()
        continuation.yield(Data("event: hello\ndata: {\"cursor\":\"c1\",\"resumed\":true}\n\n".utf8))
        events = continuation
        return .init(status: 200, body: body)
    }
    func reset() {}
    func close() {}
}

/// Home as the person sees it, grouped (`-screen groupedHome`): the real
/// home screen over a computer serving bots, tasks and Surfaces with
/// nested conversations, and a cloned repo wearing its
/// picture.
@MainActor
final class GroupedHomeHarness {
    private var lineCounts = false
    private var longTitles = false
    private var statusMarks = false
    private var account: AccountController?
    private var home: AgentHomeViewController?

    init(window: UIWindow, arguments: [String]) {
        if arguments.contains("-fontMetrics") {
            let fonts = [Fonts.ui(.medium, size: 17), Fonts.ui(.bold, size: 17), UIFont.monospacedSystemFont(ofSize: 17, weight: .medium), SidebarLineChanges.font]
            let report = fonts.map { font in
                let line = CTLineCreateWithAttributedString(NSAttributedString(string: "0123456789", attributes: [.font: font]))
                let ink = CTLineGetBoundsWithOptions(line, .useGlyphPathBounds)
                return "\(font.fontName) size=\(font.pointSize) xHeight=\(font.xHeight) capHeight=\(font.capHeight) ascender=\(font.ascender) descender=\(font.descender) lineHeight=\(font.lineHeight) digits=\(ink)"
            }.joined(separator: "\n")
            try? report.write(to: URL.documentsDirectory.appendingPathComponent("font-metrics.txt"), atomically: true, encoding: .utf8)
        }
        lineCounts = arguments.contains("-lineCounts")
        longTitles = arguments.contains("-longTitles")
        statusMarks = arguments.contains("-statusMarks")
        if arguments.contains("-dark") { window.overrideUserInterfaceStyle = .dark }
        if arguments.contains("-light") { window.overrideUserInterfaceStyle = .light }
        let bottom = arguments.contains("-bottom")
        let churns = arguments.contains("-churn")
        let shareLinks = arguments.contains("-shareLinks")
        let linkChips = arguments.contains("-linkChips")
        // Every shimmer parked at one point of its loop, for a screenshot.
        if let index = arguments.firstIndex(of: "-shimmerPhase"), arguments.indices.contains(index + 1) {
            ShimmerClock.shared.frozenPhase = Double(arguments[index + 1])
        }
        if let index = arguments.firstIndex(of: "-drawDelay"), arguments.indices.contains(index + 1) {
            SidebarItemDrawing.testDrawDelay = Double(arguments[index + 1]) ?? 0
        }
        Task {
            await open(window: window, churns: churns, shareLinks: shareLinks, linkChips: linkChips)
            if churns { await churn(window: window, jumps: !arguments.contains("-noJumps"), flips: !arguments.contains("-noFlips")) }
            if arguments.contains("-moveAndArchive") { await moveAndArchive() }
            if arguments.contains("-pinTour") { await pinTour() }
            if arguments.contains("-composeTour") { await composeTour() }
            // With `-bottom`, the list's end, where the projects are.
            guard bottom else { return }
            try? await Task.sleep(for: .seconds(1.5))
            guard let list = home?.view.firstSubview(of: SidebarList.self) else { return }
            list.setContentOffsetY(max(-list.contentInsets.top, list.edge.contentSize.height + list.contentInsets.bottom - list.bounds.height))
        }
    }

    /// `-moveAndArchive`: on a phone whose UI tests can't take a finger, the
    /// list's own hold, carry and swipe steps, at a finger's pace: Quarterly
    /// report held, which lifts it, then carried up above Landing page copy
    /// and set down;
    /// Onboarding emails swiped all the way across; Fix login crash swiped
    /// open on Archive, then put back.
    /// `-pins -pinTour`: pinning as a finger would do it, a step every
    /// four seconds for screenshots: a Recent task held (its menu), pinned
    /// into Launch; Someday unfolded; Launch's heading held (its menu);
    /// Quarterly report carried into Someday; Landing page copy unpinned,
    /// back on top of Recent; Someday carried above Launch; Someday deleted.
    private func pinTour() async {
        func pause(_ seconds: Double = 4) async { try? await Task.sleep(for: .seconds(seconds)) }
        func homeController() -> HomeViewController? {
            var queue: [UIViewController] = home.map { [$0] } ?? []
            while !queue.isEmpty {
                let next = queue.removeFirst()
                if let found = next as? HomeViewController { return found }
                queue += next.children
            }
            return nil
        }
        func closeHold() {
            for window in UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).flatMap(\.windows) {
                window.firstSubview(of: HoldOverlay.self)?.close(animated: false)
            }
        }
        await pause(3)
        guard let list = home?.view.firstSubview(of: SidebarList.self), let controller = homeController() else { return }
        func carry(_ id: String, to target: String, below: Bool) async {
            guard let view = list.view(for: id), let goal = list.view(for: target) else { return }
            let start = view.convert(CGPoint(x: view.box.midX, y: view.box.midY), to: list)
            let end = goal.convert(CGPoint(x: goal.box.midX, y: below ? goal.box.maxY - 4 : goal.box.minY + 4), to: list)
            list.openHold(view, at: start)
            await pause(0.6)
            for step in 1...40 {
                let t = CGFloat(step) / 40
                list.holdMoved(view, to: CGPoint(x: start.x, y: start.y + (end.y - start.y) * t), from: start)
                await pause(1.0 / 40)
            }
            await pause(0.4)
            list.holdEnded(view, cancelled: false)
        }
        // 1 (t≈4.5): a Recent task held: its menu.
        list.setContentOffsetY(list.contentOffsetY + 300, animated: true)
        await pause(1)
        guard let report = list.view(for: "task:report") else { return }
        list.openHold(report)
        await pause()
        // 2 (t≈8.5): pinned into Launch.
        closeHold()
        list.menu?(report.row)?.first?.first?.run()
        await pause()
        // 3 (t≈12.5): Someday unfolded.
        if let someday = list.view(for: "pin-group:gsomeday") { list.tap(someday, at: CGPoint(x: someday.box.midX, y: someday.box.midY)) }
        await pause()
        // 4 (t≈16.5): Launch's heading held: its menu.
        if let launch = list.view(for: "pin-group:glaunch") { list.openHold(launch) }
        await pause()
        closeHold()
        // 5 (t≈22): Quarterly report carried into Someday, under Docs cleanup.
        await carry("task:report", to: "task:docs", below: true)
        await pause()
        // 6 (t≈26): Landing page copy unpinned: back on top of Recent.
        await controller.pinsEngine?.changePins(.unpin(taskId: "landing"))
        await pause()
        // 7 (t≈32): Someday carried above Launch.
        await carry("pin-group:gsomeday", to: "pin-group:glaunch", below: false)
        await pause()
        // 8 (t≈36): Someday deleted: its tasks on top of Recent, in its order.
        await controller.pinsEngine?.changePins(.delete(groupId: "gsomeday"))
        await pause()
        // 9 (t≈40): Launch wears a picture; Pricing experiment pinned into a
        // new group, Bugs, with a glyph, after Launch.
        try? await controller.pinsEngine?.setPinGroupImage("glaunch", data: Self.repoPicture(), contentType: "image/png")
        await controller.pinsEngine?.changePins(.pin(taskId: "pricing", groupId: "gbugs", afterTaskId: nil,
                                                     newGroup: .init(id: "gbugs", name: "Bugs", icon: .glyph("bug-outline"), afterGroupId: "glaunch")))
        await pause()
        // 10 (t≈44): the icon picker, as Change icon… opens it.
        PinIconPickerViewController.present(title: Strings.Pins.chooseIcon, current: "bug-outline", from: controller) { _ in }
    }

    /// `-composeTour` (with `-taskDrafts`, on a server that keeps task
    /// drafts): new work as compose's button opens it, a step every four
    /// seconds for screenshots: compose opened; words typed, back home;
    /// compose again (a new one where a typed draft is kept), its first
    /// message sent; home, scrolled to Recent. The task rows are logged
    /// after each return home.
    private func composeTour() async {
        func pause(_ seconds: Double = 4) async { try? await Task.sleep(for: .seconds(seconds)) }
        func homeController() -> HomeViewController? {
            var queue: [UIViewController] = home.map { [$0] } ?? []
            while !queue.isEmpty {
                let next = queue.removeFirst()
                if let found = next as? HomeViewController { return found }
                queue += next.children
            }
            return nil
        }
        func chat() -> ChatViewController? { home?.navigationController?.topViewController as? ChatViewController }
        // The task rows as home has them, for a run nobody watches.
        func dump(_ step: String) {
            guard let list = home?.view.firstSubview(of: SidebarList.self) else { return }
            let tasks = list.rows.filter { $0.id.hasPrefix("task:") }.map { "\($0.label)\($0.isDraft ? " [Draft]" : "")" }
            NSLog("composeTour rows %@: %@", step, tasks.joined(separator: " | "))
        }
        await pause(3)
        guard let controller = homeController(), let navigation = home?.navigationController else { return }
        // 1 (t≈3): compose opened.
        controller.compose()
        await pause()
        // 2 (t≈7): words typed, then back home.
        chat()?.card.textView.insertText("Half a thought")
        await pause(1.5)
        chat()?.card.textView.resignFirstResponder()
        navigation.popToRootViewController(animated: true)
        await pause()
        dump("typed draft left")
        // 3 (t≈13): compose again, its first message sent.
        controller.compose()
        await pause()
        if let card = chat()?.card {
            card.textView.insertText("Audit the billing exports")
            await pause(0.6)
            card.delegate?.agentInputCardDidPressPrimary(card)
        }
        await pause()
        // 4 (t≈21): home.
        chat()?.card.textView.resignFirstResponder()
        navigation.popToRootViewController(animated: true)
        await pause()
        dump("published")
        if let list = home?.view.firstSubview(of: SidebarList.self) { list.setContentOffsetY(list.contentOffsetY + 700, animated: true) }
    }

    private func moveAndArchive() async {
        func pause(_ seconds: Double) async { try? await Task.sleep(for: .seconds(seconds)) }
        await pause(2.5)
        guard let list = home?.view.firstSubview(of: SidebarList.self) else { return }
        // The tasks up the screen.
        list.setContentOffsetY(list.contentOffsetY + 260, animated: true)
        await pause(1.2)
        guard let report = list.view(for: "task:report"), let landing = list.view(for: "task:landing") else { return }
        let start = report.convert(CGPoint(x: report.box.midX, y: report.box.midY), to: list)
        let end = landing.convert(CGPoint(x: landing.box.midX, y: landing.box.minY + 6), to: list)
        list.openHold(report, at: start)
        await pause(0.6)
        for step in 1...40 {
            let t = CGFloat(step) / 40
            list.holdMoved(report, to: CGPoint(x: start.x, y: start.y + (end.y - start.y) * t), from: start)
            await pause(1.0 / 40)
        }
        await pause(0.4)
        list.holdEnded(report, cancelled: false)
        await pause(2.5)
        guard let onboarding = list.view(for: "task:onboarding") else { return }
        list.swipeBegan(onboarding)
        let width = onboarding.box.width
        for step in 1...24 {
            let reveal = width * 0.8 * CGFloat(step) / 24
            onboarding.setReveal(reveal, full: SidebarSwipeLayout.isFull(reveal, width: width), animated: SidebarSwipeLayout.isFull(reveal, width: width) != onboarding.revealFull)
            await pause(1.0 / 40)
        }
        list.swipeEnded(onboarding, outcome: .full)
        await pause(2.5)
        guard let crash = list.view(for: "task:crash") else { return }
        list.swipeBegan(crash)
        for step in 1...12 {
            crash.setReveal(110 * CGFloat(step) / 12, full: false, animated: false)
            await pause(1.0 / 40)
        }
        list.swipeEnded(crash, outcome: .open)
        await pause(1.8)
        list.closeSwipe()
    }

    /// A repo's picture: a GitHub-like square, its initial on a gradient.
    private static func repoPicture() -> Data {
        let size = CGSize(width: 96, height: 96)
        return UIGraphicsImageRenderer(size: size).pngData { context in
            let colors = [UIColor(red: 0.42, green: 0.36, blue: 0.95, alpha: 1).cgColor, UIColor(red: 0.95, green: 0.38, blue: 0.62, alpha: 1).cgColor] as CFArray
            let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0, 1])!
            context.cgContext.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: size.width, y: size.height), options: [])
            let text = NSAttributedString(string: "h", attributes: [.font: UIFont.systemFont(ofSize: 60, weight: .bold), .foregroundColor: UIColor.white])
            let box = text.size()
            text.draw(at: CGPoint(x: (size.width - box.width) / 2, y: (size.height - box.height) / 2 - 4))
        }
    }

    private var transport: GroupedHomeTransport?
    private var recorder: FrameRecorder?

    private func open(window: UIWindow, churns: Bool, shareLinks: Bool, linkChips: Bool = false) async {
        let transport = GroupedHomeTransport(avatar: Self.repoPicture(), lineCounts: lineCounts, longTitles: longTitles, statusMarks: statusMarks)
        await transport.setChurns(churns)
        await transport.setShareLinks(shareLinks)
        await transport.setRouteSpeeds(ProcessInfo.processInfo.arguments.contains("-routeSpeeds"), rufloOn: ProcessInfo.processInfo.arguments.contains("-rufloOn"))
        await transport.setLinkChips(linkChips)
        await transport.setPins(ProcessInfo.processInfo.arguments.contains("-pins"))
        await transport.setTaskDrafts(ProcessInfo.processInfo.arguments.contains("-taskDrafts"))
        self.transport = transport
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/grouped-home",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in transport },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) }, transport: GroupedHomeHTTP(), connector: GroupedHomeSockets()
        )
        self.account = account
        do {
            let connection = try await account.agentConnections.add(.init(address: "grouped-home", port: 1, deviceID: UUID().uuidString, deviceToken: "fixture"), name: "Personal MacBook Pro")
            let context = AppContext(account: account, variant: .development, version: "grouped-home")
            let home = AgentHomeViewController(context: context, id: connection.id)
            self.home = home
            let navigation = UINavigationController(rootViewController: home)
            AppCoordinator.applyAppearance(to: navigation.navigationBar)
            // Under the app's own root, whose stack delegate gives screens
            // their own pushes (new work's waits for its keyboard).
            window.rootViewController = ShellViewController(context: context, phone: navigation)
            window.layoutIfNeeded()
            let arguments = ProcessInfo.processInfo.arguments
            // `-recordFrames SECONDS`: what the window draws, for a video off a phone.
            if let index = arguments.firstIndex(of: "-recordFrames"), arguments.indices.contains(index + 1), let seconds = Double(arguments[index + 1]) {
                recorder = FrameRecorder(window: window, seconds: seconds, top: nil)
            }
            // `-openChat <agentId>`: that conversation over home, for a run with no finger.
            if let index = arguments.firstIndex(of: "-openChat"), arguments.indices.contains(index + 1) {
                try? await Task.sleep(for: .seconds(2))
                if let session = Session.session(for: connection.id, context: context) {
                    navigation.pushViewController(ChatViewController(session: session, agentId: arguments[index + 1], title: "Landing page copy", spaceId: nil, intro: nil), animated: false)
                }
            }
            // `-openArtifact <id>`: that Markdown artifact over home, the same way.
            if let index = arguments.firstIndex(of: "-openArtifact"), arguments.indices.contains(index + 1) {
                try? await Task.sleep(for: .seconds(2))
                if let session = Session.session(for: connection.id, context: context) {
                    let artifact = Artifact(id: arguments[index + 1], version: 1, type: "markdown", title: "Launch brief", followsLatest: true)
                    navigation.pushViewController(ArtifactViewController(session: session, artifact: artifact), animated: false)
                }
            }
        } catch {
            print("GROUPED_HOME error: \(error)")
        }
    }
}

extension GroupedHomeHarness {
    /// `-churn`: the computer keeps working, the list scrolls now and then,
    /// and every few seconds, after a quiet moment, each row on the list is
    /// checked: it shows its own latest drawing, at its size, with nothing
    /// else in its bitmap's view. What it finds goes to the log and to
    /// Documents/stale-rows.txt, with a picture of the screen.
    private func churn(window: UIWindow, jumps: Bool, flips: Bool) async {
        let log = URL.documentsDirectory.appendingPathComponent("stale-rows.txt")
        try? "".write(to: log, atomically: true, encoding: .utf8)
        func note(_ line: String) {
            print("STALE_ROWS \(line)")
            if let handle = try? FileHandle(forWritingTo: log) {
                handle.seekToEndOfFile(); handle.write(Data((line + "\n").utf8)); try? handle.close()
            }
        }
        try? await Task.sleep(for: .seconds(2))
        var step = 0
        var checks = 0
        var samples = 0, wrongSamples = 0, wrongRows = 0, pictured = false
        var kinds: [String: Int] = [:]
        while true {
            let burst = ContinuousClock.now + .seconds(Double.random(in: 4...9))
            while ContinuousClock.now < burst {
                step += 1
                await transport?.churn(step)
                if jumps, Int.random(in: 0..<6) == 0, let list = home?.view.firstSubview(of: SidebarList.self) {
                    let end = max(-list.contentInsets.top, list.edge.contentSize.height + list.contentInsets.bottom - list.bounds.height)
                    list.setContentOffsetY(Bool.random() ? -list.contentInsets.top : CGFloat.random(in: -list.contentInsets.top...end), animated: Bool.random())
                }
                if Int.random(in: 0..<40) == 0, let navigation = home?.navigationController, navigation.viewControllers.count == 1 {
                    // A chat opens over home, and comes back a moment later.
                    let pushed = UIViewController()
                    pushed.view.backgroundColor = .systemBackground
                    navigation.pushViewController(pushed, animated: Bool.random())
                    let away = Double.random(in: 0.2...3)
                    Task { @MainActor in
                        try? await Task.sleep(for: .seconds(away))
                        navigation.popViewController(animated: Bool.random())
                    }
                }
                if flips, Int.random(in: 0..<40) == 0 {
                    // To the background and back: iOS draws the app in both
                    // appearances for the switcher.
                    let style = window.overrideUserInterfaceStyle
                    window.overrideUserInterfaceStyle = style == .dark ? .light : .dark
                    window.layoutIfNeeded()
                    if Bool.random() { try? await Task.sleep(for: .milliseconds(Int.random(in: 1...120))) }
                    window.overrideUserInterfaceStyle = style
                    window.layoutIfNeeded()
                }
                try? await Task.sleep(for: .milliseconds(Int.random(in: 30...350)))
                // Mid-stream: rows on screen whose words or counts aren't their row's.
                if let list = home?.view.firstSubview(of: SidebarList.self) {
                    let visible = list.bounds.inset(by: UIEdgeInsets(top: list.contentInsets.top, left: 0, bottom: list.contentInsets.bottom, right: 0))
                    func reason(_ view: SidebarItemView) -> String? {
                        guard view.convert(view.box, to: list).intersects(visible), view.row.kind != .separator else { return nil }
                        let shown = view.shownDrawing.shown
                        guard shown.count == 1, let drawing = shown[0].drawing else { return "no host (\(view.shownDrawing.hidden) waiting)" }
                        let current = view.item.entry.drawing
                        if drawing.dark != current.dark { return "drawn \(drawing.dark ? "dark" : "light")" }
                        if drawing.frame != current.frame { return "frame label.y \(drawing.frame.label.minY) -> \(current.frame.label.minY)" }
                        if drawing.row.label != view.row.label || drawing.row.lineChanges != view.row.lineChanges { return "words" }
                        return nil
                    }
                    let reasons = list.mountedViews.compactMap { view in reason(view).map { (view, $0) } }
                    let off = reasons.map(\.0)
                    for (_, why) in reasons { kinds[String(why.prefix(8)), default: 0] += 1 }
                    samples += 1
                    if !off.isEmpty { wrongSamples += 1; wrongRows += off.count }
                    if off.count >= 2, !pictured {
                        pictured = true
                        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in _ = window.drawHierarchy(in: window.bounds, afterScreenUpdates: false) }
                        try? image.pngData()?.write(to: URL.documentsDirectory.appendingPathComponent("mid-stream.png"))
                        note("pictured mid-stream: " + reasons.map { "\($0.0.row.label): \($0.1)" }.joined(separator: ", "))
                    }
                }
            }
            note("stream so far: \(wrongSamples) of \(samples) samples had rows on screen showing other words or counts than their row (\(wrongRows) rows in all: \(kinds.sorted { $0.key < $1.key }.map { "\($0.key) \($0.value)" }.joined(separator: ", ")))")
            if let navigation = home?.navigationController, navigation.viewControllers.count > 1 { navigation.popToRootViewController(animated: false) }
            try? await Task.sleep(for: .seconds(2.5))
            guard let list = home?.view.firstSubview(of: SidebarList.self) else { continue }
            checks += 1
            // What is wrong now and still wrong a moment later, at rest:
            // a reveal mid-glide is not a stale row.
            func wrong(_ list: SidebarList) -> [ObjectIdentifier: String] {
                var found: [ObjectIdentifier: String] = [:]
                for view in list.mountedViews {
                    let current = view.item.entry
                    let shown = view.shownDrawing
                    var problems: [String] = []
                    if shown.shown.count != 1 { problems.append("\(shown.shown.count) hosts shown") }
                    if let host = shown.shown.first {
                        if host.drawing != current.drawing {
                            let what = host.drawing.map { "\"\($0.row.label)\" \($0.row.lineChanges.map { "+\($0.insertions)-\($0.deletions)" } ?? "") label.y \($0.frame.label.minY) dark \($0.dark)" } ?? "nothing"
                            problems.append("shows \(what); current \(current.row.lineChanges.map { "+\($0.insertions)-\($0.deletions)" } ?? "") label.y \(current.drawing.frame.label.minY) dark \(current.drawing.dark)")
                        }
                        if abs(host.size.height - current.size.height) > 0.5 { problems.append("host \(host.size.height) tall, slot \(current.size.height)") }
                        if host.bitmap == nil, view.row.kind != .separator { problems.append("no bitmap") }
                    }
                    if shown.hidden != 0 { problems.append("\(shown.hidden) hidden hosts waiting") }
                    if shown.others != 0 { problems.append("\(shown.others) leftover views") }
                    if !problems.isEmpty { found[ObjectIdentifier(view)] = "\(view.row.id) r\(view.item.revision) \"\(view.row.label)\": " + problems.joined(separator: "; ") + " | " + view.drawingDiagnostics }
                }
                // A row view still on screen that the list no longer shows.
                let mounted = Set(list.mountedViews.map(ObjectIdentifier.init))
                func strays(in view: UIView) -> [SidebarItemView] {
                    if let row = view as? SidebarItemView {
                        return !mounted.contains(ObjectIdentifier(row)) && !row.isHidden && row.alpha > 0.01 && row.layer.opacity > 0.01 ? [row] : []
                    }
                    if view.isHidden || view.alpha < 0.01 { return [] }
                    return view.subviews.flatMap(strays)
                }
                for stray in strays(in: list.list) {
                    found[ObjectIdentifier(stray)] = "STRAY \(stray.row.id) \"\(stray.row.label)\" in \(type(of: stray.superview!)) at \(stray.convert(stray.bounds, to: list)) | " + stray.drawingDiagnostics
                }
                return found
            }
            var bad: [String] = []
            let first = wrong(list)
            if !first.isEmpty {
                try? await Task.sleep(for: .seconds(1.5))
                let second = wrong(list)
                bad = first.keys.compactMap { key in first[key] == second[key] ? second[key] : nil }
                if list.isDragging || list.isDecelerating { bad = [] }
            }
            note("check \(checks) step \(step): \(list.mountedViews.count) rows, \(bad.count) wrong")
            for line in bad { note("  " + line) }
            if !bad.isEmpty || checks % 5 == 1 {
                let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in _ = window.drawHierarchy(in: window.bounds, afterScreenUpdates: false) }
                try? image.pngData()?.write(to: URL.documentsDirectory.appendingPathComponent(bad.isEmpty ? "latest.png" : "stale-rows-\(checks).png"))
            }
        }
    }
}

private extension UIView {
    func firstSubview<T: UIView>(of type: T.Type) -> T? {
        if let view = self as? T { return view }
        return subviews.lazy.compactMap { $0.firstSubview(of: type) }.first
    }
}
#endif
