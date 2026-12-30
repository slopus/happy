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
        var health: [String: Any] = ["ready": true, "version": ["protocol": 27], "capabilities": ["sidebarOperations": true, "taskDrafts": taskDrafts, "sidebarLayout": sidebar != nil, "sidebarSplits": sidebar != nil, "sidebarFolders": sidebar != nil]]
        if shareLinks || linkChips { health["instanceId"] = Self.instanceId }
        return health
    }

    private func desktop() -> [String: Any] {
        [
            "cursor": "c1", "health": health(), "profile": ["userId": NSNull()],
            "userSettings": userSettings,
            "bots": lengthened(bots), "tasks": lengthened(marked(tasks)),
            "taskMemberships": joined.map { task -> [String: Any] in
                let id = task["id"] as! String
                return ["taskId": id, "orderKey": "a"]
            },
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

    /// The bots and tasks as moved, archived and left here (`POST …/reorder`,
    /// `…/archive`, `…/leave`), as the daemon keeps them; any the person may
    /// archive.
    private var botOrder: [String]?
    private var taskOrder: [String]?
    private var archived: Set<String> = []
    private var left: Set<String> = []
    /// The tasks the person is in: all but those they left.
    private var joined: [[String: Any]] { tasks.filter { !left.contains($0["id"] as? String ?? "") } }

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
    private lazy var base: [[String: Any]] = Self.tasks + (churns ? (1...24).map { n in
        ["id": "busy\(n)", "name": "Busy task number \(n) with a long title", "agent": Self.agent("busy\(n)-agent", "Busy task \(n)", status: n % 3 == 0 ? "idle" : "working", ago: Double(n))]
    } : [])
    private var counts: [String: (Int, Int)] = [:]
    var churns = false
    private var fresh = 0
    func setChurns(_ on: Bool) { churns = on }

    /// `-shareLinks`: the computer names its installation, so links copy
    /// as link.happy.page share links, and Landing page copy's reply holds
    /// three: Happy's, a task's and another server's. The person's ask
    /// shares the crash task, which closes it with that task's card.
    var shareLinks = false
    func setShareLinks(_ on: Bool) { shareLinks = on }
    static let instanceId = "k3x9q2m7p0a4b8c1d5e6f7g2"
    private static var shareLinksRuns: Data {
        let page = "https://link.happy.page/#1/\(instanceId)/agents"
        let reply = "Ask [](\(page)/happy-agent?as=bot) about the tone, and read [the crash](\(page)/crash-agent?as=task) first. "
            + "Theirs: https://link.happy.page/#1/m1n2b3v4c5x6z7l8k9j0h1g2/agents/t7bgxjt05aexj73frl6ul37e?as=task"
        let run: [String: Any] = ["id": "r1", "status": "completed", "startedAt": now - 60_000, "endedAt": now - 50_000, "reason": "completed", "messages": [
            ["id": "u1", "role": "user", "createdAt": now - 60_000, "metadata": [:], "status": "accepted", "delivery": "queue", "runId": "r1", "mode": ["providerId": "claude", "modelId": "opus", "effort": "medium", "serviceTier": NSNull(), "permissionMode": "auto"], "content": [["type": "text", "text": "Who should I ask about the headlines? [Fix login crash](\(page)/crash-agent?as=task)"]]],
            ["id": "m1", "role": "agent", "createdAt": now - 55_000, "metadata": [:], "content": [["type": "text", "text": reply]]],
        ]]
        return (try? JSONSerialization.data(withJSONObject: ["runs": [run], "hasMore": false])) ?? Data()
    }

    /// `-themeChat`: Landing page copy's conversation as the theme
    /// preview's reference: a person's ask, a Markdown reply with bold, a
    /// link and code, an edit's diff and a last word.
    var themeChat = false
    func setThemeChat(_ on: Bool) { themeChat = on }
    private static var themeChatRuns: Data {
        // Today at 9:40, so a screenshot reads the same whenever it is taken.
        let at = ((Calendar.current.date(bySettingHour: 9, minute: 40, second: 0, of: Date()) ?? Date()).timeIntervalSince1970 * 1000).rounded()
        let reply = "Saved **Gruvbox Dark** and switched to it. The [contrast report](https://happy.engineering) passes.\n\n```ts\nconst accent = theme.colors[\"text-link\"]\n// falls back to the base\n```"
        let diff: [String: Any] = ["type": "file_diff", "files": [[
            "path": "src/theme.ts", "kind": "update", "added": 2, "deleted": 1, "language": "ts", "hunks": [[
                "oldStart": 3, "newStart": 3, "lines": [
                    ["kind": "context", "text": "  base: \"dark\","],
                    ["kind": "delete", "text": "  surface: \"#212121\","],
                    ["kind": "add", "text": "  surface: \"#282828\","],
                    ["kind": "add", "text": "  \"text-link\": \"#d79921\","],
                ],
            ]],
        ]]]
        let run: [String: Any] = ["id": "r1", "status": "completed", "startedAt": at, "endedAt": at + 10_000, "reason": "completed", "messages": [
            ["id": "u1", "role": "user", "createdAt": at, "metadata": [:], "status": "accepted", "delivery": "queue", "runId": "r1", "mode": ["providerId": "claude", "modelId": "opus", "effort": "medium", "serviceTier": NSNull(), "permissionMode": "auto"], "content": [["type": "text", "text": "Make me a theme and put it on my phone."]]],
            ["id": "m1", "role": "agent", "createdAt": at + 5_000, "metadata": [:], "content": [
                ["type": "text", "text": reply],
                ["type": "tool_call", "id": "t-edit", "name": "apply_patch", "status": "completed", "presentation": diff],
                ["type": "text", "text": "Done."],
            ]],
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

    func setTaskDrafts(_ on: Bool) { taskDrafts = on }
    /// `-customTheme`: the person's settings hold a saved Gruvbox Dark
    /// theme and choose it, as an agent's `personal_save_theme` leaves them.
    private var customTheme = false
    func setCustomTheme(_ on: Bool) { customTheme = on }

    private var userSettings: [[String: Any]] {
        guard customTheme else { return [] }
        // Exactly happy-desktop's happy-theme-preview/examples/gruvbox-dark.json,
        // so the theme preview renders the same theme as these screens.
        let colors = [
            "groupped-background": "#1d2021", "groupped-section-title": "#a89984", "groupped-chevron": "#928374",
            "surface": "#282828", "surface-high": "#1d2021", "surface-highest": "#32302f",
            "surface-selected": "#3c3836", "surface-pressed": "#3c3836", "divider": "#3c3836",
            "header-background": "#282828", "header-tint": "#ebdbb2", "header-tint-secondary": "#a89984",
            "text": "#ebdbb2", "text-secondary": "#a89984", "text-link": "#fabd2f",
            "text-destructive": "#fe6f5c", "success": "#b8bb26", "warning-critical": "#fb4934",
            "input-background": "#3c3836", "input-text": "#ebdbb2", "input-placeholder": "#928374",
            "user-message-background": "#3c3836", "user-message-text": "#ebdbb2", "agent-message-text": "#ebdbb2",
            "agent-event-text": "#a89984", "button-primary-background": "#fabd2f", "button-primary-tint": "#1d2021",
            "button-secondary-tint": "#bdae93", "composer-send-background": "#fabd2f", "composer-send-icon": "#1d2021",
            "switch-track-active": "#d79921", "switch-track-inactive": "#504945", "radio-active": "#fabd2f",
            "radio-dot": "#fabd2f", "status-connected": "#b8bb26", "status-error": "#fb4934",
            "code-keyword": "#fb4934", "code-string": "#b8bb26", "code-number": "#d3869b",
            "code-type": "#fabd2f", "code-function": "#8ec07c", "code-variable": "#83a598",
            "code-constant": "#d3869b", "code-operator": "#fe8019", "code-comment": "#928374",
            "code-punctuation": "#a89984", "syntax-keyword": "#fb4934", "syntax-string": "#b8bb26",
            "syntax-comment": "#928374", "syntax-number": "#d3869b", "syntax-function": "#8ec07c",
            "syntax-default": "#ebdbb2", "diff-outline": "#3c3836", "diff-context-bg": "#282828",
            "diff-context-text": "#a89984", "diff-line-number-bg": "#282828", "diff-line-number-text": "#7c6f64",
            "diff-hunk-header-bg": "#32302f", "diff-hunk-header-text": "#83a598", "diff-added-bg": "#32361a",
            "diff-added-border": "#b8bb26", "diff-added-text": "#ebdbb2", "diff-removed-bg": "#3c1f1e",
            "diff-removed-border": "#fb4934", "diff-removed-text": "#ebdbb2", "terminal-background": "#1d2021",
            "terminal-stdout": "#ebdbb2", "terminal-command": "#ebdbb2",
        ]
        let theme: [String: Any] = ["id": "gruvbox-dark", "name": "Gruvbox Dark", "base": "dark", "colors": colors]
        return [
            ["key": "ui.themes", "value": ["version": 1, "themes": [theme]], "updatedAt": Self.now, "version": "1"],
            ["key": "ui.theme", "value": "custom:gruvbox-dark", "updatedAt": Self.now, "version": "1"],
        ]
    }

    // MARK: Automata

    /// `GET /v0/automata` (`-automata`, or `-automata empty` for none): a
    /// server's automata in its order, one of each state, two seen by only
    /// some people and one archived, which no list shows; with it, the
    /// new sidebar's Home pins Automations. Without it the route is
    /// missing, as on a computer without automata.
    private var automata: String?

    func setAutomata(_ kind: String?) { automata = kind }

    private func automataAnswer() -> [String: Any] {
        guard automata != "empty" else { return ["automata": []] }
        func automaton(_ id: String, _ name: String, agentId: String, state: String, outcome: String? = nil, title: String, minutes: Double,
                       restricted: Bool = false, picture: Bool = false, archived: Bool = false) -> [String: Any] {
            var status: [String: Any] = ["state": state, "title": title, "summary": "", "updatedAt": Self.now - minutes * 60_000]
            if let outcome { status["outcome"] = outcome }
            let audience: [String: Any] = restricted ? ["kind": "users", "userIds": ["steve"]] : ["kind": "everyone"]
            var value: [String: Any] = ["id": id, "name": name, "username": id, "agentId": agentId, "status": status, "canShare": true, "audience": audience]
            if picture { value["avatar"] = ["url": "/v0/automata/\(id)/avatar"] }
            if archived { value["archivedAt"] = Self.now }
            return value
        }
        return ["automata": [
            automaton("triage", "Nightly issue triage", agentId: "research-agent", state: "ongoing", title: "Sorting 4 new issues by area", minutes: 2, picture: true),
            automaton("release", "Release watcher", agentId: "release-agent", state: "blocked", title: "Waiting for approval to tag 2026.12.5", minutes: 14, restricted: true),
            automaton("digest", "Weekly team digest", agentId: "report-agent", state: "completed", outcome: "success", title: "Sent Friday’s digest to #general", minutes: 190),
            automaton("flaky", "Flaky test hunter", agentId: "crash-agent", state: "completed", outcome: "failure", title: "Couldn’t reproduce the CI failure", minutes: 320, restricted: true),
            automaton("prices", "Competitor price check", agentId: "landing-agent", state: "paused", title: "Paused until Monday", minutes: 2 * 24 * 60),
            automaton("old", "Old backup check", agentId: "onboarding-agent", state: "paused", title: "Archived", minutes: 9000, archived: true),
        ]]
    }

    // MARK: The new sidebar

    /// The new sidebar's layout as the server keeps it (`-sidebarLayout`;
    /// docs/sidebar-layout.md in happy-cluster): Home pins Activity and a
    /// task in a list and two bots as icons, has hidden Artifacts, and
    /// lists the rest in its recents; Work pins the nav items alone. With
    /// `-avatars` Home's first widget is three bots as large avatars, and
    /// its icons two tasks; with `-splits` Home has a split in its list
    /// and one in its recents; with `-folders` its recents start with a
    /// folder of a task and a bot. Each
    /// change is the phone's own optimistic apply, answered with the whole
    /// sidebar and announced as `sidebar.updated`; a creation is named
    /// here and found again by its mutation ID.
    private var sidebar: SidebarArrangement?
    private var sidebarCreated: [String: [String: Any]] = [:]
    private var sidebarNames = 0

    func setSidebarLayout(_ on: Bool, avatars: Bool = false, splits: Bool = false, folders: Bool = false) {
        let pins = SidebarArrangement.Widget(id: "home-pins", kind: .list, items: ["nav:activity"] + (automata == nil ? [] : ["nav:automations"]) + ["task:crash"])
        let home: SidebarArrangement.Space = splits
            ? .init(id: "home", name: "Home", widgets: [
                .init(id: "home-pins", kind: .list, items: ["nav:activity", "split:pins"]),
                .init(id: "home-icons", kind: .icons, items: ["bot:research", "task:onboarding"]),
            ], recents: ["bot:release", "split:recents"], hidden: ["nav:artifacts"], splits: [
                .init(id: "pins", items: ["bot:happy", "task:crash"]),
                .init(id: "recents", items: ["task:landing", "task:report"], ratio: 0.4),
            ])
            : avatars
            ? .init(id: "home", name: "Home", widgets: [
                .init(id: "home-avatars", kind: .avatars, items: ["bot:happy", "bot:research", "bot:release"]),
                pins,
                .init(id: "home-icons", kind: .icons, items: ["task:report", "task:onboarding"]),
            ], recents: ["task:landing"], hidden: ["nav:artifacts"])
            : .init(id: "home", name: "Home", widgets: [
                pins,
                .init(id: "home-icons", kind: .icons, items: ["bot:happy", "bot:release"]),
            ], recents: ["task:landing", "bot:research", "task:report"], hidden: ["nav:artifacts"])
        var first = home
        if folders { first.recents = ["folder:launch"] + first.recents.filter { !["task:landing", "bot:research"].contains($0) } }
        sidebar = on ? SidebarArrangement(spaces: [
            first,
            .init(id: "work", name: "Work", widgets: [
                .init(id: "work-pins", kind: .list, items: SidebarArrangement.startingPins),
            ]),
        ], revision: 1, folders: folders ? [.init(id: "launch", name: "Launch", items: ["task:landing", "bot:research"], createdBy: "harness")] : []) : nil
    }

    /// The bots and tasks every space lists on its own.
    private var implicitItems: [String] {
        bots.filter { $0["status"] as? String != "archived" }.compactMap { ($0["id"] as? String).map { "bot:\($0)" } }
            + joined.compactMap { ($0["id"] as? String).map { "task:\($0)" } }
    }

    /// Every read places what has no entry yet at the bottom of the recents.
    private func placeImplicit() {
        guard var layout = sidebar else { return }
        for index in layout.spaces.indices {
            let space = layout.spaces[index]
            for item in implicitItems where !space.places(item) && !space.hidden.contains(item) && layout.folder(holding: item, in: space) == nil {
                layout.spaces[index].recents.append(item)
            }
        }
        if layout != sidebar {
            layout.revision += 1
            sidebar = layout
        }
    }

    /// Something new happened in `item`: on top of the recents wherever it
    /// isn't pinned, shown again where it was hidden.
    private func raise(_ item: String) {
        guard var layout = sidebar else { return }
        for index in layout.spaces.indices {
            // Half of a split raises the split.
            let item = layout.spaces[index].split(holding: item)?.item ?? item
            guard layout.spaces[index].widget(pinning: item) == nil, layout.folder(holding: item, in: layout.spaces[index]) == nil else { continue }
            layout.spaces[index].hidden.removeAll { $0 == item }
            layout.spaces[index].recents.removeAll { $0 == item }
            layout.spaces[index].recents.insert(item, at: 0)
        }
        layout.revision += 1
        sidebar = layout
        tell("sidebar.updated", ["revision": layout.revision])
    }

    private func sidebarAnswer(_ extra: [String: Any] = [:]) -> [String: Any] {
        guard let layout = sidebar else { return [:] }
        func key(_ index: Int) -> String { String(format: "a%04d", index) }
        var entries: [[String: Any]] = []
        var hidden: [[String: Any]] = []
        var spaces: [[String: Any]] = []
        var splits: [[String: Any]] = []
        for (place, space) in layout.spaces.enumerated() {
            for split in space.splits { splits.append(["id": split.id, "spaceId": space.id, "items": split.items, "ratio": split.ratio]) }
            for widget in space.widgets {
                for (index, item) in widget.items.enumerated() { entries.append(["spaceId": space.id, "item": item, "widgetId": widget.id, "orderKey": key(index)]) }
            }
            for (index, item) in space.recents.enumerated() { entries.append(["spaceId": space.id, "item": item, "widgetId": NSNull(), "orderKey": key(index)]) }
            for item in space.hidden.sorted() { hidden.append(["spaceId": space.id, "item": item]) }
            spaces.append(["id": space.id, "name": space.name, "orderKey": key(place),
                           "widgets": space.widgets.enumerated().map { ["id": $1.id, "kind": $1.kind.rawValue, "orderKey": key($0)] }])
        }
        let folders = layout.folders.map { ["id": $0.id, "name": $0.name, "items": $0.items, "createdBy": $0.createdBy, "revision": $0.revision, "shared": $0.shared] as [String: Any] }
        return ["spaces": spaces, "entries": entries, "hidden": hidden, "splits": splits, "folders": folders, "revision": layout.revision, "cursor": "c\(sequence)"].merging(extra) { $1 }
    }

    /// `/v0/sidebar…`: read, or changed as the server changes it.
    private func sidebarRequest(method: String, parts: [String], sent: [String: Any]) throws -> HTTP1Response {
        guard let layout = sidebar else { return .init(status: 404, body: Data("{}".utf8)) }
        func answer(_ extra: [String: Any] = [:]) throws -> HTTP1Response {
            .init(status: 200, body: try JSONSerialization.data(withJSONObject: sidebarAnswer(extra)))
        }
        func refuse(_ status: Int, _ code: String) throws -> HTTP1Response {
            .init(status: status, body: try JSONSerialization.data(withJSONObject: ["code": code, "error": code]))
        }
        let mutationId = sent["mutationId"] as? String
        if let mutationId, let created = sidebarCreated[mutationId] { return try answer(created) }
        let rest = Array(parts.dropFirst(2))
        var ops: [SidebarArrangement.Op] = []
        var extra: [String: Any] = [:]
        switch (method, rest.first ?? "", rest.count) {
        case ("GET", "", 0):
            placeImplicit()
            return try answer()
        case ("POST", "spaces", 1):
            sidebarNames += 1
            let id = "space-\(sidebarNames)"
            ops = [.spaceCreate(spaceId: id, name: sent["name"] as? String ?? "Space \(layout.spaces.count + 1)")]
            extra["spaceId"] = id
        case ("PATCH", "spaces", 2):
            if let name = sent["name"] as? String { ops.append(.spaceRename(spaceId: rest[1], name: name)) }
            if sent.keys.contains("afterSpaceId") { ops.append(.spaceMove(spaceId: rest[1], afterSpaceId: sent["afterSpaceId"] as? String)) }
        case ("DELETE", "spaces", 2):
            if layout.spaces.count == 1 { return try refuse(409, "last_space") }
            ops = [.spaceRemove(spaceId: rest[1])]
        case ("POST", "spaces", 3) where rest[2] == "widgets":
            sidebarNames += 1
            let id = "widget-\(sidebarNames)"
            // Left out, it goes last; null, first.
            let last = layout.spaces.first { $0.id == rest[1] }?.widgets.last?.id
            ops = [.widgetCreate(spaceId: rest[1], widgetId: id, kind: SidebarArrangement.WidgetKind(rawValue: sent["kind"] as? String ?? "") ?? .list,
                                 afterWidgetId: sent.keys.contains("afterWidgetId") ? sent["afterWidgetId"] as? String : last)]
            extra["widgetId"] = id
        case ("PATCH", "widgets", 2):
            guard let space = layout.spaces.first(where: { $0.widgets.contains { $0.id == rest[1] } }) else { return try refuse(404, "not_found") }
            ops = [.widgetMove(spaceId: space.id, widgetId: rest[1], afterWidgetId: sent["afterWidgetId"] as? String)]
        case ("DELETE", "widgets", 2):
            guard let space = layout.spaces.first(where: { $0.widgets.contains { $0.id == rest[1] } }) else { return try answer() }
            ops = [.widgetRemove(spaceId: space.id, widgetId: rest[1])]
        case ("DELETE", "splits", 2):
            guard let space = layout.spaces.first(where: { $0.splits.contains { $0.id == rest[1] } }) else { return try answer() }
            ops = [.splitRemove(spaceId: space.id, splitId: rest[1])]
        case ("POST", "folders", 4) where rest[2] == "items":
            guard let spaceId = sent["spaceId"] as? String, let item = sent["item"] as? String else { return try refuse(400, "invalid_request") }
            let after: SidebarArrangement.Op.Place = !sent.keys.contains("afterItem") ? .stays : (sent["afterItem"] as? String).map { .after($0) } ?? .first
            ops = [rest[3] == "move" ? .folderItemMove(spaceId: spaceId, folderId: rest[1], item: item, after: after)
                : .folderItemRemove(spaceId: spaceId, folderId: rest[1], item: item)]
        case ("POST", "entries", 2) where rest[1] == "open" && sent["spaceId"] == nil:
            // A visit: into every space it stands nowhere in; a key the
            // server keeps no item for changes nothing.
            guard let item = sent["item"] as? String else { return try refuse(400, "invalid_request") }
            if SidebarArrangement.isItem(item) { ops = layout.spaces.map { .itemOpen(spaceId: $0.id, item: item) } }
        case ("POST", "entries", 2):
            guard let spaceId = sent["spaceId"] as? String, let item = sent["item"] as? String else { return try refuse(400, "invalid_request") }
            switch rest[1] {
            case "move":
                let after: SidebarArrangement.Op.Place = !sent.keys.contains("afterItem") ? .stays : (sent["afterItem"] as? String).map { .after($0) } ?? .first
                // An avatars widget takes three at most; neither it nor icons a split or a folder.
                if let widgetId = sent["widgetId"] as? String,
                   let widget = layout.spaces.first(where: { $0.id == spaceId })?.widgets.first(where: { $0.id == widgetId }), !widget.admits(item) {
                    return try refuse(400, SidebarArrangement.isSplit(item) || SidebarArrangement.isFolder(item) ? "not_a_list" : "too_many_avatars")
                }
                ops = [.itemMove(spaceId: spaceId, item: item, widgetId: sent["widgetId"] as? String, after: after)]
            case "remove": ops = [.itemRemove(spaceId: spaceId, item: item)]
            case "open": ops = [.itemOpen(spaceId: spaceId, item: item)]
            default: return try refuse(404, "not_found")
            }
        default:
            return try refuse(404, "not_found")
        }
        var next = ops.reduce(layout) { $0.applying($1) }
        if next != layout {
            next.revision = layout.revision + 1
            sidebar = next
            placeImplicit()
            var told: [String: Any] = ["revision": sidebar!.revision]
            if let mutationId { told["mutationId"] = mutationId }
            tell("sidebar.updated", told)
        }
        if let mutationId, !extra.isEmpty { sidebarCreated[mutationId] = extra }
        return try answer(extra)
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
        if route == "/v0/automata", automata != nil {
            return .init(status: 200, body: try JSONSerialization.data(withJSONObject: automataAnswer()))
        }
        if route.hasPrefix("/v0/automata/"), route.hasSuffix("/avatar"), automata != nil { return .init(status: 200, body: avatar) }
        if route == "/v0/sidebar" || route.hasPrefix("/v0/sidebar/") {
            return try sidebarRequest(method: method, parts: route.split(separator: "/").map(String.init), sent: sent)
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
                raise("bot:\(made["id"]!)")
                return .init(status: 201, body: try JSONSerialization.data(withJSONObject: ["bot": made]))
            }
            self.made.insert(made, at: 0)
            tell("task.created", ["task": made])
            raise("task:\(made["id"]!)")
            if taskDrafts { tell("task.joined", ["membership": ["taskId": made["id"]!, "orderKey": "0"]]) }
            return .init(status: 200, body: try JSONSerialization.data(withJSONObject: ["task": made, "membership": ["taskId": made["id"]!]]))
        }
        // A bot or task read, moved or archived (`/v0/bots/:id`, `/v0/tasks/:id`).
        let parts = route.split(separator: "/").map(String.init)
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
            case ("POST", "leave") where !bot:
                left.insert(id)
                tell("task.left", ["membership": ["taskId": id]])
            default:
                return .init(status: 404, body: Data("{}".utf8))
            }
            let membership: Any = left.contains(id) ? NSNull() : ["taskId": id]
            let answer: [String: Any] = bot ? ["bot": entry] : ["task": entry, "membership": membership]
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
                        tell("task.updated", ["taskId": made[index]["id"]!, "changes": ["name": text]])
                    } else if let index = madeBots.firstIndex(where: owns) {
                        madeBots[index]["name"] = text
                        tell("bot.updated", ["botId": madeBots[index]["id"]!])
                    }
                }
                return .init(status: 200, body: Data("{}".utf8))
            }
            if route.hasSuffix("/messages") {
                if themeChat, agentId == "landing-agent" { return .init(status: 200, body: Self.themeChatRuns) }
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
        case "/v0/config": object = ["config": [
            "node": ["name": "Personal MacBook Pro"],
            "defaults": ["providerId": "claude", "modelId": "anthropic/opus-5", "permissionMode": "auto"],
            "models": ["anthropic/opus-5": ["name": "Opus 5", "efforts": ["medium", "high"], "defaultEffort": "medium"]],
            "providers": ["claude": ["type": "claude", "enabled": true, "models": [["id": "anthropic/opus-5", "enabled": true]]]],
        ]]
        case "/v0/bootstrap/desktop": object = desktop()
        case "/v0/bots": object = ["bots": bots]
        case "/v0/tasks": object = ["tasks": tasks, "memberships": joined.map { ["taskId": $0["id"]!] }]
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
    private var finger: HarnessFinger?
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
        ViewDump.schedule(window: window, arguments: arguments)
        lineCounts = arguments.contains("-lineCounts")
        longTitles = arguments.contains("-longTitles")
        statusMarks = arguments.contains("-statusMarks")
        if arguments.contains("-dark") { window.overrideUserInterfaceStyle = .dark }
        if arguments.contains("-light") { window.overrideUserInterfaceStyle = .light }
        if arguments.contains("-showFinger"), let window = window as? HarnessWindow { finger = HarnessFinger(window: window) }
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
            if arguments.contains("-dragTour") { await finger?.tour() }
            if arguments.contains("-moveAndArchive") { await moveAndArchive() }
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
        // Compose's list, then its Thread.
        func compose() async {
            controller.compose()
            await pause(1)
            (navigation.topViewController as? NewTabViewController)?.open(.thread)
        }
        // 1 (t≈3): compose opened.
        await compose()
        await pause()
        // 2 (t≈8): words typed, then back home.
        chat()?.card.textView.insertText("Half a thought")
        await pause(1.5)
        chat()?.card.textView.resignFirstResponder()
        navigation.popToRootViewController(animated: true)
        await pause()
        dump("typed draft left")
        // 3 (t≈14): compose again, its first message sent.
        await compose()
        await pause()
        if let card = chat()?.card {
            card.textView.insertText("Audit the billing exports")
            await pause(0.6)
            card.delegate?.agentInputCardDidPressPrimary(card)
        }
        await pause()
        // 4 (t≈23): home.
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
        await transport.setLinkChips(linkChips)
        await transport.setTaskDrafts(ProcessInfo.processInfo.arguments.contains("-taskDrafts"))
        await transport.setCustomTheme(ProcessInfo.processInfo.arguments.contains("-customTheme"))
        await transport.setThemeChat(ProcessInfo.processInfo.arguments.contains("-themeChat"))
        let launch = ProcessInfo.processInfo.arguments
        await transport.setAutomata(launch.firstIndex(of: "-automata").map { launch.indices.contains($0 + 1) && launch[$0 + 1] == "empty" ? "empty" : "list" })
        await transport.setSidebarLayout(launch.contains("-sidebarLayout"), avatars: launch.contains("-avatars"), splits: launch.contains("-splits"), folders: launch.contains("-folders"))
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
            // The open server's themes, as `AppCoordinator` follows them.
            ThemeController.follow(context)
            // `-openAutomations`: the Automations screen over home, as its row
            // opens it; `-select <row>` then as a tap on that row.
            if arguments.contains("-openAutomations") {
                try? await Task.sleep(for: .seconds(2))
                if let session = Session.session(for: connection.id, context: context) {
                    let automations = AutomationsViewController(session: session)
                    navigation.pushViewController(automations, animated: false)
                    if let index = arguments.firstIndex(of: "-select"), arguments.indices.contains(index + 1) {
                        try? await Task.sleep(for: .seconds(1))
                        automations.list.onSelect?(arguments[index + 1])
                    }
                }
            }
            // `-openAppearance`: Settings › Appearance over home.
            if arguments.contains("-openAppearance") {
                try? await Task.sleep(for: .seconds(2))
                let settings = SettingsViewController(context: context, computer: connection.id)
                navigation.pushViewController(settings, animated: false)
                try? await Task.sleep(for: .seconds(1))
                settings.openAppearanceForHarness()
            }
            // `-recordFrames SECONDS`: what the window draws, for a video off a phone.
            if let index = arguments.firstIndex(of: "-recordFrames"), arguments.indices.contains(index + 1), let seconds = Double(arguments[index + 1]) {
                recorder = FrameRecorder(window: window, seconds: seconds, top: nil)
            }
            // `-openChat <agentId>`: that conversation over home, for a run with no finger.
            if let index = arguments.firstIndex(of: "-openChat"), arguments.indices.contains(index + 1) {
                try? await Task.sleep(for: .seconds(2))
                if let session = Session.session(for: connection.id, context: context) {
                    let chat = ChatViewController(session: session, agentId: arguments[index + 1], title: "Landing page copy", spaceId: nil, intro: nil)
                    // `-openTraces`: the fixture's turn open on its work.
                    if arguments.contains("-openTraces") { chat.openTurnForHarness("r1") }
                    navigation.pushViewController(chat, animated: false)
                }
            }
            // `-openShare sheet|sendTo|sendToTask`: the crash task's Share
            // menu's items over home; or Landing page copy's Send to… picker, and
            // with `sendToTask` Fix login crash then chosen there, its
            // draft holding words already (Share anything's screenshots).
            if let index = arguments.firstIndex(of: "-openShare"), arguments.indices.contains(index + 1) {
                try? await Task.sleep(for: .seconds(2))
                if let session = Session.session(for: connection.id, context: context), let top = navigation.topViewController {
                    switch arguments[index + 1] {
                    case "sheet":
                        // The task's Share menu, as its header's button opens it.
                        let subject = ShareSubject(.reference(.init(kind: .agent, id: "crash-agent")), as: .task, title: "Fix login crash")
                        let menu = UIAlertController(title: nil, message: nil, preferredStyle: .actionSheet)
                        for item in ShareActions.menuItems(subject, session: session, from: top) {
                            menu.addAction(UIAlertAction(title: item.title, style: .default) { _ in item.run() })
                        }
                        top.present(menu, animated: true)
                    default:
                        let subject = ShareSubject(.reference(.init(kind: .agent, id: "landing-agent")), as: .task, title: "Landing page copy")
                        guard let link = ShareActions.link(subject, session: session) else { break }
                        let prefill = ChatPrefill.sharedLink(title: subject.title, link: link)
                        await session.drafts.keep("crash-agent", Draft(text: "Before the release, compare with", updatedAt: Date().timeIntervalSince1970 * 1000, synced: true))
                        ShareSending.start(.append(prefill), session: session, from: top)
                        guard arguments[index + 1] == "sendToTask" else { break }
                        try? await Task.sleep(for: .seconds(4))
                        let task = ChatPicker.Chat(destination: .agent("crash-agent"), kind: .task, title: "Fix login crash", mark: .placeholder(seed: "crash-agent"))
                        ShareSending.choose(task, choice: .append(prefill), session: session, host: top) {}
                    }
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
        var checks = 0, staleRows = 0, movingSamples = 0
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
                    if list.isDragging || list.isDecelerating { movingSamples += 1 }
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
            staleRows += bad.count
            list.list.accessibilityValue = "\(checks),\(movingSamples),\(staleRows)"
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
