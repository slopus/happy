#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyLayout
import HappyWire
import ImageIO
import UIKit

private struct FeedOffline: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse { throw URLError(.notConnectedToInternet) }
}

private struct FeedNoSocket: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection { throw URLError(.notConnectedToInternet) }
}

/// A team computer that keeps a Feed, as API.md's Feed chapter has it:
/// Steve signed in, Ada and Bo beside him, a bot, three tasks (Ada's two
/// in Team, one archived), two todo lists and a document, artifacts as
/// desktop makes them, more artifacts (one deleted) and a week and more
/// of entries on them. The entries are references only: no title, no
/// picture, no text; the app finds each in what it syncs. Steve's task
/// is still "New Task", as it was when the entry was made, until
/// `rename()` names it on desktop. Seeing, read-all, following and
/// peeking answer as the daemon does; with `live`, a new entry arrives
/// over the stream a few seconds in. Two artifacts carry covers, a title
/// card under a summary long enough to cut and a square chart, which it
/// draws and serves as their files, and one only a short summary; a
/// teaser's cover is an animated WebP. As a daemon that reads its media
/// does, it hashes each cover (ThumbHash) and serves stills (`previews/`)
/// of some, and of a photo whose own file it never serves; the photo's
/// still comes late, so its ThumbHash shows first;
/// it filters the feed by subject unless `filtering` is off, as an older
/// daemon's doesn't.
private actor FeedComputer: AgentTransport {
    static let steveHash = "1QcSHQRnh493V4dIh4eXh1h4kJUI"
    static let adaHash = "HBkSHYSIeHiPiHh8eJd4eTN0EEQG"
    static let botHash = "HwgKPJxwd3dweHiHiHdwgAf3iA"
    static let bootstrap = #"""
    {"cursor":"cursor-1","feedUnread":4,"profile":{"userId":"steve","name":"Steve","photo":{"thumbhash":"1QcSHQRnh493V4dIh4eXh1h4kJUI"}},"userSettings":[],
     "projects":[{"id":"p","name":"happy","status":"active","orderKey":"a","agents":[]}],
     "workspaces":[],
     "bots":[{"id":"research","name":"Research","status":"active","avatar":{"thumbhash":"HwgKPJxwd3dweHiHiHdwgAf3iA"},"agent":{"id":"research-agent","workspaceId":"r","status":"idle"}}],
     "tasks":[
       {"id":"mine","name":"New Task","ownerUserId":"steve","status":"active","agent":{"id":"mine-agent","workspaceId":"w1","status":"idle"}},
       {"id":"adas","name":"Fix the login redirect","ownerUserId":"ada","status":"archived","agent":{"id":"adas-agent","workspaceId":"w2","status":"idle"}},
       {"id":"billing","name":"Move billing to the v2 API","ownerUserId":"ada","status":"active","agent":{"id":"billing-agent","workspaceId":"w3","status":"idle"}}],
     "taskMemberships":[{"taskId":"mine"},{"taskId":"adas"},{"taskId":"billing"}],
     "surfaces":[]}
    """#
    static let renamed = "Ship the iOS feed"
    static let users = #"""
    {"users":[
      {"id":"ada","name":"Ada","photo":{"thumbhash":"HBkSHYSIeHiPiHh8eJd4eTN0EEQG"},"version":"1","updatedAt":1},
      {"id":"bo","name":"Bo","photo":null,"version":"1","updatedAt":1},
      {"id":"steve","name":"Steve","photo":{"thumbhash":"1QcSHQRnh493V4dIh4eXh1h4kJUI"},"version":"1","updatedAt":1}]}
    """#
    /// The catalog, its times from now: covered ones, plain ones and a tombstone.
    static func artifacts() -> String {
        let now = Date().timeIntervalSince1970 * 1000
        func ago(_ minutes: Double) -> Int { Int(now - minutes * 60_000) }
        return #"""
        {"artifacts":[
          {"id":"groceries","type":"todo","title":"Groceries","latestVersion":1,"version":"0199a000-0000-7000-8000-000000000001","createdAt":1,"updatedAt":\#(ago(38)),
           "image":{"thumbhash":\#(Self.quoted(Self.media.groceriesHash))}},
          {"id":"errands","type":"todo","title":"Errands","latestVersion":1,"version":"0199a000-0000-7000-8000-000000000002","createdAt":1,"updatedAt":\#(ago(60 * 2))},
          {"id":"launch","type":"rich_document","title":"Launch notes","latestVersion":1,"version":"0199a000-0000-7000-8000-000000000003","createdAt":1,"updatedAt":\#(ago(60 * 24 * 3))},
          {"id":"roadmap","type":"html","title":"Q4 roadmap","latestVersion":3,"createdAt":1,"updatedAt":\#(ago(190)),
           "summary":"What ships this quarter: the Feed, covers in every artifact list, and the new onboarding."},
          {"id":"mockups","type":"image_series","title":"Onboarding mockups","latestVersion":1,"createdAt":1,"updatedAt":1,"deleted":true},
          {"id":"revenue","type":"html","title":"Q3 revenue review","latestVersion":2,"createdAt":1,"updatedAt":\#(ago(12)),
           "entry":{"path":"index.html","mimeType":"text/html","size":2048},
           "cover":{"path":"cover.png","mimeType":"image/png","width":1600,"height":900,"aspect":"wide",
                    "thumbhash":\#(Self.quoted(Self.media.revenueHash)),"preview":{"width":640,"height":360}},
           "summary":"Revenue up 18% QoQ, driven by enterprise seats.\n\nEnterprise grew 31% on three new logos (Northwind, Globex, Initech) and 12% expansion across the existing base. Self-serve was flat at $2.1M, with churn down to 1.8% after the onboarding changes.\n\nGross margin held at 78%. Next quarter: price the team plan, ship SSO to every tier, and close the two renewals still in legal.","background":"#0b1f33"},
          {"id":"latency","type":"image","title":"API latency, last 30 days","latestVersion":1,"createdAt":1,"updatedAt":\#(ago(300)),
           "entry":{"path":"chart.png","mimeType":"image/png","size":4096},
           "cover":{"path":"chart.png","mimeType":"image/png","width":1200,"height":1200,"aspect":"square"},
           "summary":null,"background":null},
          {"id":"teaser","type":"html","title":"Launch teaser","latestVersion":1,"createdAt":1,"updatedAt":\#(ago(25)),
           "entry":{"path":"index.html","mimeType":"text/html","size":1024},
           "cover":{"path":"cover.webp","mimeType":"image/webp","width":640,"height":360,"aspect":"wide",
                    "thumbhash":\#(Self.quoted(Self.media.teaserHash)),"preview":{"width":640,"height":360}},
           "summary":"The teaser loop for the launch page.","background":"#0b1f33"},
          {"id":"whiteboard","type":"image","title":"Whiteboard sketch","latestVersion":1,"createdAt":1,"updatedAt":\#(ago(60 * 30)),
           "entry":{"path":"sketch.png","mimeType":"image/png","size":80000,"width":1200,"height":900,
                    "thumbhash":\#(Self.quoted(Self.media.sketchHash)),"preview":{"width":640,"height":480}}},
          {"id":"notes","type":"markdown","title":"Interview notes with the design partner, the longer write-up","latestVersion":1,"createdAt":1,"updatedAt":\#(ago(60 * 26))},
          {"id":"walkthrough","type":"video","title":"Onboarding walkthrough","latestVersion":1,"createdAt":1,"updatedAt":\#(ago(60 * 24 * 4))}],
         "nextPageCursor":null}
        """#
    }
    static let todos: [String: String] = [
        "groceries/oat": #"{"todo":{"id":"oat","artifactId":"groceries","text":"Oat milk","status":"active","version":"1"}}"#,
        "errands/keys": #"{"todo":{"id":"keys","artifactId":"errands","text":"Pick up the keys","status":"active","version":"1"}}"#,
    ]
    /// Groceries' todos, as the list reads them.
    static let groceries = #"""
    {"todos":[
      {"id":"produce","artifactId":"groceries","text":"# Produce","status":"active","orderKey":"a0","authorUserId":"steve","createdAt":1,"updatedAt":1,"version":"1"},
      {"id":"oat","artifactId":"groceries","text":"Oat milk","status":"active","orderKey":"a1","authorUserId":"ada","createdAt":1,"updatedAt":1,"version":"1"},
      {"id":"apples","artifactId":"groceries","text":"Apples, the green ones","status":"active","orderKey":"a2","authorUserId":"steve","createdAt":1,"updatedAt":1,"version":"1"},
      {"id":"basil","artifactId":"groceries","text":"Basil","status":"active","orderKey":"a3","authorUserId":"bo","createdAt":1,"updatedAt":1,"version":"1"},
      {"id":"bakery","artifactId":"groceries","text":"# Bakery","status":"active","orderKey":"a4","authorUserId":"steve","createdAt":1,"updatedAt":1,"version":"1"},
      {"id":"sourdough","artifactId":"groceries","text":"Sourdough loaf","status":"active","orderKey":"a5","authorUserId":"steve","createdAt":1,"updatedAt":1,"version":"1"}]}
    """#

    private var desktop = FeedComputer.bootstrap
    private var items: [JSONValue]
    private var clusters: [JSONValue]
    private var counter = 0
    private let live: Bool
    private let liveOnAll: Bool
    private let filtering: Bool
    private var continuations: [AsyncThrowingStream<Data, Error>.Continuation] = []
    /// The live entry comes once, however often the stream opens again.
    private var arriving = false
    private(set) var requested: [String] = []

    init(live: Bool, filtering: Bool = true, liveOnAll: Bool = false) {
        self.liveOnAll = liveOnAll
        self.live = live
        self.filtering = filtering
        let now = Date().timeIntervalSince1970 * 1000
        func ago(_ minutes: Double) -> Double { (now - minutes * 60_000).rounded() }
        func item(_ n: Int, _ type: String, _ id: String, cluster: String, latest: String, todo: String? = nil, minutes: Double, created: Bool = false,
                  updates: Int = 0, actors: [JSONValue], count: Int? = nil, seen: Bool = false, view: String = "main") -> JSONValue {
            var newest: [String: JSONValue] = ["type": .string(latest)]
            if let todo { newest["todoId"] = .string(todo) }
            let last = ago(minutes)
            return .object([
                "id": .string("item-\(n)"), "version": .string(Self.uuid(last, n)), "cursor": .string(Self.uuid(last, n)),
                "subject": .object(["type": .string(type), "id": .string(id)]), "cluster": .string(cluster),
                "created": .bool(created), "updates": .number(Double(updates)), "actors": .array(actors), "actorCount": .number(Double(count ?? actors.count)),
                "latest": .object(newest), "firstAt": .number(last - 600_000), "lastAt": .number(last),
                "seenAt": seen ? .number(last + 1000) : .null, "view": .string(view),
            ])
        }
        func person(_ id: String) -> JSONValue { .object(["userId": .string(id), "agentId": .null]) }
        func agent(_ id: String) -> JSONValue { .object(["userId": .null, "agentId": .string(id)]) }
        items = [
            item(1, "task", "mine", cluster: "task:mine", latest: "task.created", minutes: 4, updates: 3, actors: [agent("mine-agent"), person("steve")]),
            item(2, "artifact", "groceries", cluster: "team", latest: "todo.created", todo: "oat", minutes: 38, updates: 4,
                 actors: [person("ada"), person("bo"), person("steve"), agent("research-agent")], count: 5),
            item(3, "artifact", "roadmap", cluster: "bot:research", latest: "artifact.updated", minutes: 190, created: true, updates: 2,
                 actors: [agent("research-agent")], seen: true),
            item(4, "bot", "research", cluster: "bot:research", latest: "bot.created", minutes: 60 * 26, updates: 1, actors: [agent("research-agent")]),
            item(5, "artifact", "launch", cluster: "team", latest: "document.edited", minutes: 60 * 24 * 3, updates: 4,
                 actors: [person("ada"), person("bo")], seen: true),
            item(6, "task", "adas", cluster: "task:adas", latest: "task.created", minutes: 60 * 24 * 10, created: true,
                 actors: [person("ada"), agent("adas-agent")], seen: true, view: "team"),
            item(11, "task", "billing", cluster: "task:billing", latest: "task.created", minutes: 50, created: true, updates: 2,
                 actors: [person("ada"), agent("billing-agent")], view: "team"),
            item(7, "artifact", "mockups", cluster: "team", latest: "artifact.created", minutes: 60 * 24 * 45, created: true,
                 actors: [person("bo")], seen: true),
            item(8, "artifact", "revenue", cluster: "bot:research", latest: "artifact.updated", minutes: 12, created: true, updates: 1,
                 actors: [agent("research-agent"), person("ada")]),
            item(9, "artifact", "latency", cluster: "team", latest: "artifact.created", minutes: 60 * 5, created: true,
                 actors: [person("bo")], seen: true),
            item(10, "artifact", "teaser", cluster: "bot:research", latest: "artifact.created", minutes: 25, created: true,
                 actors: [agent("research-agent")], seen: true),
        ].sorted { ($0["cursor"]?.stringValue ?? "") > ($1["cursor"]?.stringValue ?? "") }
        func cluster(_ id: String, _ kind: String, state: String?) -> JSONValue {
            .object(["cluster": .string(id), "kind": .string(kind), "state": state.map(JSONValue.string) ?? .null, "lastAt": .number(now)])
        }
        clusters = [
            cluster("*", "everything", state: nil),
            cluster("team", "team", state: "subscribed"),
            cluster("bot:research", "bot", state: nil),
            cluster("task:mine", "task", state: nil),
            cluster("task:adas", "task", state: "muted"),
            cluster("project:p", "project", state: nil),
        ]
    }

    /// A UUIDv7's shape from a time, so cursors and versions sort as text.
    static func uuid(_ ms: Double, _ n: Int) -> String {
        let hex = String(format: "%012llx", UInt64(ms))
        return "\(hex.prefix(8))-\(hex.suffix(4))-7000-8000-\(String(format: "%012x", n))"
    }

    private var unread: Int { items.filter { $0["seenAt"] == .null }.count }
    private var teamUnread: Int { items.filter { $0["seenAt"] == .null && $0["view"]?.stringValue == "team" }.count }
    private var unreadByView: JSONValue { .object(["main": .number(Double(unread - teamUnread)), "team": .number(Double(teamUnread))]) }
    /// The covered and summarised artifacts: the person's highlights.
    private static let highlighted: Set<String> = ["revenue", "latency", "teaser", "roadmap"]
    private static func marked(_ item: JSONValue) -> JSONValue {
        guard case .object(var object) = item else { return item }
        let highlight = item["subject"]?["type"]?.stringValue == "artifact" && highlighted.contains(item["subject"]?["id"]?.stringValue ?? "")
        object["preview"] = .bool(highlight)
        object["highlight"] = .bool(highlight)
        return .object(object)
    }
    private var highlightsUnread: JSONValue { .number(Double(items.map(Self.marked).filter { $0["seenAt"] == .null && $0["highlight"]?.boolValue == true }.count)) }

    private var health: JSONValue {
        .object(["ok": .bool(true), "capabilities": .object([
            "feed": .bool(true), "feedSubjectFilter": .bool(filtering), "artifactCovers": .bool(true), "feedViews": .bool(true), "feedHighlights": .bool(true),
            "collaborativeArtifacts": .bool(true), "artifactImages": .bool(true), "hostSystemMonitor": .bool(true),
        ])])
    }

    private func json(_ value: JSONValue, status: Int = 200) throws -> HTTP1Response {
        HTTP1Response(status: status, body: try JSONEncoder().encode(value))
    }

    /// Closes the open entries `matching` says, a new version each.
    private func close(_ matching: (JSONValue) -> Bool) -> [JSONValue] {
        var closed: [JSONValue] = []
        let now = Date().timeIntervalSince1970 * 1000
        for index in items.indices where items[index]["seenAt"] == .null && matching(items[index]) {
            guard case .object(var object) = items[index] else { continue }
            counter += 1
            object["seenAt"] = .number(now)
            object["version"] = .string(Self.uuid(now, 100 + counter))
            items[index] = .object(object)
            closed.append(items[index])
        }
        return closed
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        requested.append("\(method) \(path)")
        let sent = body.flatMap { try? JSONDecoder().decode(JSONValue.self, from: $0) } ?? .null
        // The bootstrap carries health, as `GET /v0/health` answers it.
        if path == "/v0/bootstrap/desktop" {
            guard case .object(var bootstrap) = try JSONDecoder().decode(JSONValue.self, from: Data(desktop.utf8)) else { return try json(.null) }
            bootstrap["health"] = health
            return try json(.object(bootstrap))
        }
        if path == "/v0/health" { return try json(health) }
        if path.hasPrefix("/v0/users?ids=") { return HTTP1Response(status: 200, body: Data(Self.users.utf8)) }
        if path.hasPrefix("/v0/artifacts?") { return HTTP1Response(status: 200, body: Data(Self.artifacts().utf8)) }
        if path.hasPrefix("/v0/artifacts/"), path.contains("/todos/"),
           let todo = Self.todos[String(path.dropFirst("/v0/artifacts/".count)).replacingOccurrences(of: "/todos/", with: "/")] {
            return HTTP1Response(status: 200, body: Data(todo.utf8))
        }
        if path.hasPrefix("/v0/artifacts/groceries/todos") {
            return HTTP1Response(status: 200, body: Data((path.contains("scope=") && !path.contains("scope=active") ? #"{"todos":[]}"# : Self.groceries).utf8))
        }
        if path.hasPrefix("/v0/artifacts/"), path.hasSuffix("/todos") || path.contains("/todos?") {
            return HTTP1Response(status: 200, body: Data(#"{"todos":[]}"#.utf8))
        }
        if path == "/v0/artifacts/groceries/image" { return HTTP1Response(status: 200, headers: ["content-type": "image/png"], body: Self.media.groceries) }
        if path == "/v0/artifacts", method == "POST" {
            let artifact: JSONValue = .object([
                "id": sent["id"] ?? .string(UUID().uuidString), "type": sent["type"] ?? .string("todo"), "title": sent["title"] ?? .string(""),
                "latestVersion": .number(1), "version": .string(Self.uuid(Date().timeIntervalSince1970 * 1000, 300)),
                "createdAt": .number(Date().timeIntervalSince1970 * 1000), "updatedAt": .number(Date().timeIntervalSince1970 * 1000),
            ])
            return try json(.object(["artifact": artifact]), status: 201)
        }
        if path == "/v0/system-monitor" {
            return HTTP1Response(status: 200, body: Data(Self.monitor().utf8))
        }
        if path.hasPrefix("/v0/feed?") {
            let query = URLComponents(string: path)?.queryItems ?? []
            let before = query.first { $0.name == "before" }?.value
            // An older daemon reads past `subjects`.
            let subjects = filtering ? query.first { $0.name == "subjects" }?.value.map { $0.split(separator: ",").map(String.init) } : nil
            let view = query.first { $0.name == "view" }?.value
            let highlights = query.first { $0.name == "highlights" }?.value == "true"
            // In the UI test the first visit reads all existing entries. Send
            // a new one only after the person switches to All.
            if liveOnAll, !highlights, !arriving {
                arriving = true
                Task { try? await Task.sleep(for: .seconds(2)); await self.arrive() }
            }
            let about = items.map(Self.marked).filter { item in
                (subjects.map { $0.contains(item["subject"]?["type"]?.stringValue ?? "") } ?? true) && (view.map { item["view"]?.stringValue == $0 } ?? true)
                    && (!highlights || item["highlight"]?.boolValue == true)
            }
            let page = about.filter { before == nil || ($0["cursor"]?.stringValue ?? "") < before! }
            var answer: [String: JSONValue] = ["items": .array(page), "unread": .number(Double(unread)), "unreadByView": unreadByView,
                                               "highlightsUnread": highlightsUnread, "hasMore": .bool(false)]
            if subjects != nil { answer["filteredUnread"] = .number(Double(about.filter { $0["seenAt"] == .null }.count)) }
            return try json(.object(answer))
        }
        if path == "/v0/feed/seen", method == "POST" {
            let subjects = sent["subjects"]?.arrayValue ?? []
            var closed: [JSONValue] = []
            for subject in subjects {
                let through = subject["through"]?.stringValue
                closed += close { item in
                    item["subject"]?["type"] == subject["type"] && item["subject"]?["id"] == subject["id"]
                        && through.map { (item["cursor"]?.stringValue ?? "") <= $0 } ?? true
                }
            }
            return try json(.object(["items": .array(closed.map(Self.marked)), "unread": .number(Double(unread)), "unreadByView": unreadByView, "highlightsUnread": highlightsUnread]))
        }
        if path == "/v0/feed/read-all", method == "POST" {
            let through = sent["through"]?.stringValue
            let subjects = filtering ? sent["subjects"]?.arrayValue?.compactMap(\.stringValue) : nil
            let view = sent["view"]?.stringValue
            _ = close { item in
                (through.map { (item["cursor"]?.stringValue ?? "") <= $0 } ?? true)
                    && (subjects.map { $0.contains(item["subject"]?["type"]?.stringValue ?? "") } ?? true)
                    && (view.map { item["view"]?.stringValue == $0 } ?? true)
            }
            return try json(.object(["unread": .number(Double(unread)), "unreadByView": unreadByView, "highlightsUnread": highlightsUnread]))
        }
        if path == "/v0/feed/clusters" { return try json(.object(["clusters": .array(clusters)])) }
        if path.hasPrefix("/v0/feed/subscriptions/") {
            let id = String(path.dropFirst("/v0/feed/subscriptions/".count)).removingPercentEncoding ?? ""
            guard let index = clusters.firstIndex(where: { $0["cluster"]?.stringValue == id }), case .object(var object) = clusters[index] else {
                return try json(.object(["error": .string("Not here."), "code": .string("not_found")]), status: 404)
            }
            object["state"] = .string(method == "PUT" ? "subscribed" : "muted")
            clusters[index] = .object(object)
            return try json(.object(["cluster": clusters[index]]))
        }
        if path.hasPrefix("/v0/feed/clusters/") {
            let raw = String(path.dropFirst("/v0/feed/clusters/".count).prefix { $0 != "?" })
            let id = raw.removingPercentEncoding ?? raw
            let cluster = clusters.first { $0["cluster"]?.stringValue == id } ?? .null
            let entries: [JSONValue] = items.filter { $0["cluster"]?.stringValue == id || id == "*" }.map { item in
                guard case .object(var object) = item else { return item }
                object["id"] = nil; object["version"] = nil; object["seenAt"] = nil
                return .object(object)
            }
            return try json(.object(["cluster": cluster, "entries": .array(entries)]))
        }
        if let served = Self.media.served(path) {
            if served.late { try? await Task.sleep(for: .seconds(2.5)) }
            return HTTP1Response(status: 200, headers: ["content-type": served.mimeType], body: served.data)
        }
        if let picture = Self.picture(path) ?? Self.cover(path) { return HTTP1Response(status: 200, headers: ["content-type": "image/png"], body: picture) }
        return HTTP1Response(status: 404, body: Data(#"{"error":"Not here.","code":"not_found"}"#.utf8))
    }

    /// Faces served solid in their ThumbHash's colours: Steve blue, Ada
    /// red, the bot a gradient.
    private static func picture(_ path: String) -> Data? {
        let colors: [UIColor]
        switch path {
        case "/v0/users/steve/photo", "/v0/profile/photo": colors = [.systemBlue, .systemTeal]
        case "/v0/users/ada/photo": colors = [.systemRed, .systemOrange]
        case "/v0/bots/research/avatar": colors = [.systemIndigo, .systemPink]
        default: return nil
        }
        return UIGraphicsImageRenderer(size: CGSize(width: 120, height: 120)).pngData { context in
            let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors.map(\.cgColor) as CFArray, locations: [0, 1])!
            context.cgContext.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: 120, y: 120), options: [])
        }
    }

    /// The computer's own System Monitor snapshot (`GET /v0/system-monitor`).
    static func monitor() -> String {
        let now = Date().timeIntervalSince1970 * 1000
        let history = (0..<60).map { i -> String in
            let t = Double(i)
            return #"{"sampledAt":\#(now - Double(59 - i) * 1000),"cpuPercent":\#((34 + 18 * sin(t / 5)).rounded()),"memoryUsedBytes":\#(Int(21e9 + 2e9 * sin(t / 12))),"gpuPercent":\#((14 + 9 * sin(t / 7)).rounded()),"diskReadBytesPerSecond":\#(Int(3e6 + 2e6 * sin(t / 4))),"diskWriteBytesPerSecond":\#(Int(1e6 + 8e5 * cos(t / 5)))}"#
        }
        let names: [(String, Double, Double)] = [("WindowServer", 12.4, 1.1e9), ("node", 9.1, 6.4e8), ("Xcode", 6.3, 4.6e9), ("happy-agent", 3.2, 3.8e8), ("Safari", 2.8, 2.2e9), ("kernel_task", 2.1, 3.1e9)]
        let processes = names.enumerated().map { index, item in
            #"{"pid":\#(200 + index * 41),"parentPid":1,"name":"\#(item.0)","user":"steve","state":"running","cpuPercent":\#(item.1),"memoryBytes":\#(Int(item.2)),"threads":\#(6 + index * 4),"startedAt":null}"#
        }
        return #"""
        {"sampledAt":\#(now),"intervalMs":1000,
         "host":{"hostname":"Studio-Mac","platform":"darwin","arch":"arm64","osName":"macOS 27.0","uptimeSeconds":302400},
         "cpu":{"model":"Apple M3 Max","logicalCores":8,"usagePercent":41,"perCoreUsagePercent":[52,38,61,29,44,35,57,31],"loadAverage":[3.1,2.8,2.4],"speedMhz":4050,"temperatureCelsius":null},
         "memory":{"totalBytes":38654705664,"usedBytes":22000000000,"availableBytes":14000000000,"cachedBytes":5600000000,"swapTotalBytes":2147483648,"swapUsedBytes":402653184},
         "gpus":[{"name":"Apple M3 Max","vendor":"apple","usagePercent":17,"memoryTotalBytes":null,"memoryUsedBytes":null,"temperatureCelsius":null,"powerWatts":7.4}],
         "disks":[{"mountPoint":"/","device":"/dev/disk3s1","fileSystem":"apfs","totalBytes":994662584320,"usedBytes":612000000000,"availableBytes":382662584320}],
         "diskIo":{"readBytesPerSecond":3400000,"writeBytesPerSecond":1250000},
         "processes":{"total":612,"threads":2841,"items":[\#(processes.joined(separator: ","))]},
         "history":[\#(history.joined(separator: ","))]}
        """#
    }

    static func quoted(_ value: String?) -> String { value.map { "\"\($0)\"" } ?? "null" }

    /// The teaser's animated WebP (`teaser-cover.webp`), the photo, the
    /// stills a daemon makes of them and of the revenue card, and their
    /// ThumbHashes, made once.
    struct Media: Sendable {
        let teaser: Data
        let teaserStill: Data
        let sketchStill: Data
        let revenue: Data
        let teaserHash: String?
        let sketchHash: String?
        let revenueHash: String?
        /// Groceries' picture, as a person set it.
        let groceries: Data
        let groceriesHash: String?

        init() {
            teaser = Bundle.main.url(forResource: "teaser-cover", withExtension: "webp").flatMap { try? Data(contentsOf: $0) } ?? Data()
            teaserStill = Self.still(teaser) ?? Data()
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1
            let sketch = UIGraphicsImageRenderer(size: CGSize(width: 640, height: 480), format: format).pngData { context in
                UIColor(white: 0.97, alpha: 1).setFill()
                context.fill(CGRect(x: 0, y: 0, width: 640, height: 480))
                for (index, color) in [UIColor.systemBlue, .systemRed, .systemGreen].enumerated() {
                    let path = UIBezierPath()
                    path.move(to: CGPoint(x: 60, y: 120 + index * 110))
                    path.addCurve(to: CGPoint(x: 580, y: 140 + index * 100), controlPoint1: CGPoint(x: 220, y: 40 + index * 120), controlPoint2: CGPoint(x: 420, y: 240 + index * 90))
                    color.setStroke()
                    path.lineWidth = 14
                    path.lineCapStyle = .round
                    path.stroke()
                }
            }
            sketchStill = sketch
            revenue = FeedComputer.cover("/v0/artifacts/revenue/versions/2/files/cover.png") ?? Data()
            teaserHash = Self.hash(teaser)
            sketchHash = Self.hash(sketch)
            revenueHash = Self.hash(revenue)
            groceries = UIGraphicsImageRenderer(size: CGSize(width: 240, height: 240), format: format).pngData { context in
                let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: [UIColor.systemGreen.cgColor, UIColor.systemYellow.cgColor] as CFArray, locations: [0, 1])!
                context.cgContext.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: 240, y: 240), options: [])
                UIColor(white: 1, alpha: 0.85).setFill()
                UIBezierPath(ovalIn: CGRect(x: 70, y: 70, width: 100, height: 100)).fill()
            }
            groceriesHash = Self.hash(groceries)
        }

        /// The first frame as a PNG, as a daemon's preview is a still.
        static func still(_ data: Data) -> Data? {
            guard let source = CGImageSourceCreateWithData(data as CFData, nil), let frame = CGImageSourceCreateImageAtIndex(source, 0, nil) else { return nil }
            return UIImage(cgImage: frame).pngData()
        }

        static func hash(_ data: Data) -> String? {
            guard let source = CGImageSourceCreateWithData(data as CFData, nil),
                  let frame = CGImageSourceCreateThumbnailAtIndex(source, 0, [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: 100] as CFDictionary)
            else { return nil }
            return ThumbHashEncoder.base64(frame)
        }

        /// What it serves at `path`, and whether it comes late.
        func served(_ path: String) -> (data: Data, mimeType: String, late: Bool)? {
            switch path {
            case "/v0/artifacts/teaser/versions/1/files/cover.webp": return (teaser, "image/webp", false)
            case "/v0/artifacts/teaser/versions/1/previews/cover.webp": return (teaserStill, "image/png", false)
            case "/v0/artifacts/whiteboard/versions/1/previews/sketch.png": return (sketchStill, "image/png", true)
            case "/v0/artifacts/revenue/versions/2/previews/cover.png": return (revenue, "image/png", false)
            default: return nil
            }
        }
    }

    static let media = Media()

    /// The covers, drawn as an agent would make them: a title card with
    /// its headline number, and a square chart, at their own pixel sizes.
    fileprivate static func cover(_ path: String) -> Data? {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        switch path {
        case "/v0/artifacts/revenue/versions/2/files/cover.png":
            let size = CGSize(width: 1600, height: 900)
            return UIGraphicsImageRenderer(size: size, format: format).pngData { context in
                UIColor(red: 0.043, green: 0.122, blue: 0.2, alpha: 1).setFill()
                context.fill(CGRect(origin: .zero, size: size))
                func text(_ value: String, _ font: UIFont, _ color: UIColor, at point: CGPoint) {
                    NSAttributedString(string: value, attributes: [.font: font, .foregroundColor: color]).draw(at: point)
                }
                text("Q3 REVENUE REVIEW", .systemFont(ofSize: 48, weight: .semibold), UIColor(white: 1, alpha: 0.6), at: CGPoint(x: 110, y: 110))
                text("+18%", .systemFont(ofSize: 300, weight: .heavy), .white, at: CGPoint(x: 96, y: 170))
                text("quarter over quarter, led by enterprise seats", .systemFont(ofSize: 52, weight: .regular), UIColor(white: 1, alpha: 0.75), at: CGPoint(x: 110, y: 560))
                let bars: [CGFloat] = [0.42, 0.5, 0.47, 0.61, 0.66, 0.74, 0.88]
                for (index, value) in bars.enumerated() {
                    let height = 260 * value
                    let color = index == bars.count - 1 ? UIColor.systemGreen : UIColor(white: 1, alpha: 0.22)
                    color.setFill()
                    UIBezierPath(roundedRect: CGRect(x: 1010 + CGFloat(index) * 70, y: 760 - height, width: 46, height: height), cornerRadius: 10).fill()
                }
            }
        case "/v0/artifacts/latency/versions/1/files/chart.png":
            let size = CGSize(width: 1200, height: 1200)
            return UIGraphicsImageRenderer(size: size, format: format).pngData { context in
                UIColor(red: 0.98, green: 0.97, blue: 0.94, alpha: 1).setFill()
                context.fill(CGRect(origin: .zero, size: size))
                NSAttributedString(string: "p95 latency", attributes: [.font: UIFont.systemFont(ofSize: 64, weight: .bold), .foregroundColor: UIColor.black]).draw(at: CGPoint(x: 90, y: 90))
                NSAttributedString(string: "212 ms → 148 ms", attributes: [.font: UIFont.systemFont(ofSize: 110, weight: .heavy), .foregroundColor: UIColor.systemIndigo]).draw(at: CGPoint(x: 86, y: 180))
                let line = UIBezierPath()
                let values: [CGFloat] = [0.8, 0.78, 0.82, 0.75, 0.7, 0.72, 0.6, 0.55, 0.52, 0.48, 0.5, 0.42, 0.4]
                for (index, value) in values.enumerated() {
                    let point = CGPoint(x: 100 + CGFloat(index) * 83, y: 450 + (1 - value) * 600)
                    index == 0 ? line.move(to: point) : line.addLine(to: point)
                }
                UIColor.systemIndigo.setStroke()
                line.lineWidth = 14
                line.lineJoinStyle = .round
                line.stroke()
                UIColor(white: 0, alpha: 0.15).setFill()
                context.fill(CGRect(x: 100, y: 1100, width: 1000, height: 3))
            }
        default:
            return nil
        }
    }

    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream {
        let (body, continuation) = AsyncThrowingStream<Data, Error>.makeStream()
        continuations.append(continuation)
        continuation.yield(Data("event: hello\ndata: {\"cursor\":\"cursor-1\",\"resumed\":true}\n\n".utf8))
        if live, !arriving {
            arriving = true
            Task { try? await Task.sleep(for: .seconds(4)); await self.arrive() }
        }
        return HTTP1Stream(status: 200, body: body)
    }

    private func frame(_ type: String, _ payload: JSONValue, cursor: String, at now: Double) -> Data {
        let envelope: JSONValue = .object(["cursor": .string(cursor), "type": .string(type), "occurredAt": .number(now), "payload": payload])
        let data = String(data: (try? JSONEncoder().encode(envelope)) ?? Data(), encoding: .utf8) ?? "{}"
        return Data("event: \(type)\ndata: \(data)\n\n".utf8)
    }

    /// Bo adds a todo: a new entry at the top, unread, and its count.
    private func arrive() {
        let now = (Date().timeIntervalSince1970 * 1000).rounded()
        let cursor = Self.uuid(now, 50)
        let item: JSONValue = .object([
            "id": .string("item-50"), "version": .string(cursor), "cursor": .string(cursor),
            "subject": .object(["type": .string("artifact"), "id": .string("errands")]), "cluster": .string("team"),
            "created": .bool(false), "updates": .number(1), "actors": .array([.object(["userId": .string("bo"), "agentId": .null])]), "actorCount": .number(1),
            "latest": .object(["type": .string("todo.created"), "todoId": .string("keys")]),
            "firstAt": .number(now), "lastAt": .number(now), "seenAt": .null, "view": .string("main"),
        ])
        items.insert(item, at: 0)
        for continuation in continuations {
            continuation.yield(frame("feed.item.created", .object(["item": item]), cursor: cursor, at: now))
            continuation.yield(frame("feed.unread.updated", .object(["unread": .number(Double(unread)), "unreadByView": unreadByView]), cursor: cursor, at: now))
        }
    }

    /// Steve names his task on desktop. Nothing in the Feed changes on
    /// the computer: the entry still points at the task, and the app,
    /// told the task changed, reads it again.
    func rename() {
        let now = (Date().timeIntervalSince1970 * 1000).rounded()
        counter += 1
        desktop = desktop.replacingOccurrences(of: #""name":"New Task""#, with: #""name":"\#(Self.renamed)""#)
        let payload: JSONValue = .object(["taskId": .string("mine"), "changes": .object(["name": .string(Self.renamed)])])
        continuations.forEach { $0.yield(frame("task.updated", payload, cursor: Self.uuid(now, 200 + counter), at: now)) }
    }

    func reset() async {}
    func close() async { continuations.forEach { $0.finish() }; continuations.removeAll() }
}

/// The Feed on a team computer that keeps one (`-screen agentFeed`): home,
/// with the Feed row and its count; `-open feed` pushes the Feed over it,
/// `-tab following` or `-tab team` turns it there, `-live` brings a new
/// entry in over the stream a few seconds after it opens. `-open drawer`
/// opens the phone's drawer, `-open artifacts` the Artifacts list,
/// `-open todo` Groceries, `-open settings` Settings at System Monitor,
/// and `-open monitor` the System Monitor.
@MainActor
final class AgentFeedHarness {
    private var account: AccountController?

    init(window: HarnessWindow, arguments: [String]) {
        Task { await open(window: window, arguments: arguments) }
    }

    private func open(window: HarnessWindow, arguments: [String]) async {
        let computer = FeedComputer(live: arguments.contains("-live"), filtering: !arguments.contains("-noSubjectFilter"),
                                    liveOnAll: arguments.contains("-liveOnAll"))
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/agent-feed",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in computer },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) }, transport: FeedOffline(), connector: FeedNoSocket()
        )
        self.account = account
        do {
            let connection = try await account.agentConnections.add(.init(address: "agent-feed", port: 1, deviceID: UUID().uuidString, deviceToken: "fixture"), name: "Studio Mac")
            let context = AppContext(account: account, variant: .development, version: "agent-feed")
            guard let session = Session.session(for: connection.id, context: context) else { return }
            let home = AgentHomeViewController(context: context, id: connection.id)
            let navigation = UINavigationController(rootViewController: home)
            AppCoordinator.applyAppearance(to: navigation.navigationBar)
            // Under the app's own shell, which puts home in an iPad's sidebar.
            let shell = ShellViewController(context: context, phone: navigation)
            window.rootViewController = shell
            window.layoutIfNeeded()
            if arguments.contains("-dark") { window.overrideUserInterfaceStyle = .dark }
            if arguments.contains("-script") {
                await FeedScript(window: window, navigation: navigation, session: session, computer: computer, style: arguments.contains("-dark") ? "dark" : "light").run()
                return
            }
            guard let index = arguments.firstIndex(of: "-open"), arguments.indices.contains(index + 1) else { return }
            switch arguments[index + 1] {
            case "feed": break
            case "drawer":
                for _ in 0..<100 where PhoneDrawer.of(navigation) == nil { try? await Task.sleep(for: .milliseconds(100)) }
                PhoneDrawer.of(navigation)?.open(animated: false)
                return
            case "artifacts":
                shell.setStack(shell.stack + [ArtifactsViewController(session: session)], animated: false)
                return
            case "todo":
                let groceries = Artifact(id: "groceries", version: 1, type: "todo", title: "Groceries", followsLatest: true)
                shell.setStack(shell.stack + [ArtifactScreens.make(session: session, artifact: groceries)], animated: false)
                return
            case "settings":
                SettingsViewController.open(context: context, computer: connection.id, reveal: SettingsIndex.systemMonitor.id, from: home)
                return
            case "monitor":
                let monitor = await MonitorScreens.make(session: session)
                shell.setStack(shell.stack + [monitor], animated: false)
                return
            default: return
            }
            let feed = FeedViewController(session: session)
            shell.setStack(shell.stack + [feed], animated: false)
            if let index = arguments.firstIndex(of: "-filter"), arguments.indices.contains(index + 1), let filter = FeedFilter(rawValue: arguments[index + 1]) {
                feed.loadViewIfNeeded()
                feed.choose(filter)
            }
        } catch {
            print("AGENT_FEED error: \(error)")
        }
    }
}

/// The Feed walked through on a device where UI testing can't run: the
/// same steps as `FeedUITests`, taken through the screens' own handlers
/// (a row's select, the bar's acts), each screen drawn to
/// `Documents/feed-shots/<step>-<style>.png` and what it checked written
/// to `report-<style>.json`, for `devicectl` to copy off.
@MainActor
private final class FeedScript {
    let window: UIWindow
    let navigation: UINavigationController
    let session: Session
    private let computer: FeedComputer
    let style: String
    private var checks: [[String: Any]] = []
    private let folder: URL

    init(window: UIWindow, navigation: UINavigationController, session: Session, computer: FeedComputer, style: String) {
        self.window = window
        self.navigation = navigation
        self.session = session
        self.computer = computer
        self.style = style
        folder = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("feed-shots")
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    private func check(_ name: String, _ passed: Bool, _ detail: String = "") {
        checks.append(["check": name, "passed": passed, "detail": detail])
        print("FEED_SCRIPT \(passed ? "PASS" : "FAIL") \(name) \(detail)")
    }

    private func until(_ seconds: Double = 10, _ condition: () -> Bool) async -> Bool {
        let deadline = Date().addingTimeInterval(seconds)
        while !condition(), Date() < deadline { try? await Task.sleep(for: .milliseconds(100)) }
        return condition()
    }

    private func shoot(_ name: String) async {
        try? await Task.sleep(for: .milliseconds(900))
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        try? image.pngData()?.write(to: folder.appendingPathComponent("\(name)-\(style).png"))
    }

    /// A post's cover has its picture, somewhere on screen.
    private func coverCount(in view: UIView) -> Int {
        ((view as? FeedCoverView)?.loaded == true ? 1 : 0) + view.subviews.reduce(0) { $0 + coverCount(in: $1) }
    }

    private func coverShown(in view: UIView) -> Bool {
        (view as? FeedCoverView)?.loaded == true || view.subviews.contains { coverShown(in: $0) }
    }

    private func feedRow() -> Row? { session.home.rows.first { $0.targetKind == "feed" } }

    private func entry(_ id: String, in list: CardListView) -> CardItem? { list.items.first { $0.id == id } }

    private func title(_ id: String, in list: CardListView) -> String { entry(id, in: list)?.accessibilityLabel ?? "" }

    private func unread(_ id: String, in list: CardListView) -> Bool { entry(id, in: list)?.accessibilityValue?.hasPrefix("Unread") == true }

    func run() async {
        let started = Date()
        check("home lists the Feed", await until(20) { feedRow() != nil })
        check("the Feed row counts what is unread", await until { feedRow()?.count == 4 }, "count \(String(describing: feedRow()?.count))")
        await shoot("feed-home")

        let feed = FeedViewController(session: session)
        navigation.pushViewController(feed, animated: true)
        let list = feed.activity
        check("the entries load", await until { entry("item-2", in: list) != nil })
        check("an open entry is unread", unread("item-2", in: list), entry("item-2", in: list)?.accessibilityValue ?? "")
        check("a seen entry isn't", entry("item-3", in: list).map { $0.accessibilityValue?.hasPrefix("Unread") != true } ?? false)
        check("the entries are under their dates", list.items.filter { $0.kind == .heading }.count >= 4, list.items.filter { $0.kind == .heading }.map(\.accessibilityLabel).joined(separator: ", "))
        check("each row is named from what the app syncs", ["item-1": "New Task", "item-2": "Groceries", "item-3": "Q4 roadmap", "item-4": "Research", "item-5": "Launch notes"]
            .allSatisfy { title($0.key, in: list) == $0.value }, (1...7).map { title("item-\($0)", in: list) }.joined(separator: ", "))
        check("other people's tasks are Team's, not here", entry("item-6", in: list) == nil && entry("item-11", in: list) == nil)
        check("a deleted artifact is named and opens nothing", title("item-7", in: list) == "Onboarding mockups" && entry("item-7", in: list)?.opens == false)
        check("a todo list says its newest todo", entry("item-2", in: list)?.accessibilityValue?.contains("Oat milk") == true, entry("item-2", in: list)?.accessibilityValue ?? "")
        await shoot("feed-activity")

        // A covered artifact is a post: its row, its summary, its cover at
        // the cover's shape; one without a cover stays a row.
        let post = entry("item-8", in: list)
        check("a covered artifact is a post", post?.overlays.contains { $0.kind == FeedListItems.coverKind } == true && (post?.size.height ?? 0) > 200,
              "height \(post?.size.height ?? 0)")
        let cover = post?.overlays.first { $0.kind == FeedListItems.coverKind }?.frame
        check("its cover is 16:9 across the card", cover.map { abs($0.height - ($0.width * 9 / 16)) < 1 } ?? false, "\(cover.map { "\($0)" } ?? "none")")
        check("and says its summary", post?.accessibilityValue?.contains("Revenue up 18% QoQ") == true, post?.accessibilityValue ?? "")
        let caption = { (id: String) in self.entry(id, in: list)?.overlays.first { $0.kind == FeedListItems.toggleKind } }
        let collapsed = post?.size.height ?? 0
        check("a long summary is cut with Show more", caption("item-8")?.key.hasSuffix("|false") == true, caption("item-8")?.key ?? "none")
        let square = entry("item-9", in: list)?.overlays.first { $0.kind == FeedListItems.coverKind }?.frame
        check("a square chart is as tall as it is wide", square.map { abs($0.height - $0.width) < 1 } ?? false)
        check("a summary without a cover is a post of words", entry("item-3", in: list).map {
            !$0.overlays.contains { $0.kind == FeedListItems.coverKind } && caption("item-3") == nil && $0.size.height > 64 && $0.size.height < 160
        } ?? false, "height \(entry("item-3", in: list)?.size.height ?? 0)")
        check("an artifact with neither stays a row", entry("item-7", in: list).map { item in
            !item.overlays.contains { $0.kind == FeedListItems.coverKind || $0.kind == FeedListItems.toggleKind } && item.size.height < 70
        } ?? false, "height \(entry("item-7", in: list)?.size.height ?? 0)")
        check("the cover arrives", await until { coverShown(in: feed.view) }, "")
        await shoot("feed-covers")

        // Show more opens the summary in place; the cover keeps its shape
        // under it; a tap on Show less cuts it again.
        feed.toggleSummary("item-8")
        check("Show more opens it in full", await until { caption("item-8")?.key.hasSuffix("|true") == true && (self.entry("item-8", in: list)?.size.height ?? 0) > collapsed + 60 },
              "\(collapsed) → \(entry("item-8", in: list)?.size.height ?? 0)")
        let opened = entry("item-8", in: list)?.overlays.first { $0.kind == FeedListItems.coverKind }?.frame
        check("the cover keeps its shape under it", opened.map { abs($0.height - ($0.width * 9 / 16)) < 1 && $0.minY > (cover?.minY ?? 0) } ?? false, "\(opened.map { "\($0)" } ?? "none")")
        await shoot("feed-expanded")
        if let less = caption("item-8")?.frame { list.onSelectAt?("item-8", CGPoint(x: less.midX, y: less.midY)) }
        check("Show less cuts it again", await until { caption("item-8")?.key.hasSuffix("|false") == true && self.entry("item-8", in: list)?.size.height == collapsed })
        check("and the screen stayed", navigation.topViewController === feed)

        // The teaser's cover is an animated WebP: it plays while it is on
        // screen, holds its frame off it, and stands still under Reduce Motion.
        func teaser() -> FeedCoverView? {
            guard let cover = feed.rows["item-10"]?.post?.cover else { return nil }
            return list.rowView("item-10")?.overlay(FeedListItems.coverKey("item-10", cover)) as? FeedCoverView
        }
        check("a moving cover is a post", entry("item-10", in: list)?.overlays.contains { $0.kind == FeedListItems.coverKind } == true)
        list.scroll(to: "item-10", animated: false)
        check("it plays", await until { (teaser()?.animation?.advanced ?? 0) > 6 }, "\(teaser()?.animation?.advanced ?? -1) frames")
        check("frame by frame, as the file says", (teaser()?.animation?.timing.delays.count ?? 0) > 10 && teaser()?.animation?.timing.loops == 0,
              "\(teaser()?.animation?.timing.delays.count ?? 0) frames, \(teaser()?.animation?.timing.delays.first ?? 0) s")
        await shoot("feed-animated")
        let played = teaser()
        list.scroll(to: "item-7", animated: false)
        try? await Task.sleep(for: .milliseconds(300))
        let held = played?.animation?.advanced ?? 0
        try? await Task.sleep(for: .seconds(1))
        check("off screen it holds its frame", (played?.animation?.advanced ?? 0) == held, "\(held) → \(played?.animation?.advanced ?? 0)")
        list.scroll(to: "item-10", animated: false)
        check("back on screen it plays again", await until {
            guard let again = teaser()?.animation, again.playing else { return false }
            return again.advanced > (teaser() === played ? held : 0) + 3
        })
        CoverAnimation.reduceMotion = { true }
        NotificationCenter.default.post(name: UIAccessibility.reduceMotionStatusDidChangeNotification, object: nil)
        try? await Task.sleep(for: .milliseconds(200))
        let still = teaser()?.animation?.advanced ?? 0
        try? await Task.sleep(for: .seconds(1))
        check("under Reduce Motion it shows its first frame", teaser()?.animation?.index == 0 && teaser()?.animation?.advanced == still && teaser()?.animation?.playing == false)
        await shoot("feed-reduce-motion")
        CoverAnimation.reduceMotion = { UIAccessibility.isReduceMotionEnabled }
        NotificationCenter.default.post(name: UIAccessibility.reduceMotionStatusDidChangeNotification, object: nil)
        list.scrollToTop(animated: false)

        // Highlights: artifacts and tasks only, as the bar's filter picks it.
        feed.choose(.highlights)
        // Todo lists and documents are artifacts, so they are highlights too.
        let highlighted: Set<String> = ["item-1", "item-2", "item-3", "item-5", "item-7", "item-8", "item-9", "item-10"]
        check("Highlights shows artifacts and tasks only", await until {
            let rows = Set(list.items.filter { $0.kind == .row }.map(\.id))
            return rows == highlighted
        }, list.items.filter { $0.kind == .row }.map(\.id).joined(separator: ", "))
        check("the post shows there too", entry("item-8", in: list)?.overlays.contains { $0.kind == FeedListItems.coverKind } == true)
        check("the cover arrives there too", await until { coverShown(in: feed.view) })
        list.scrollToTop(animated: false)
        await shoot("feed-highlights")
        // The square chart whole.
        list.scroll(to: "item-3", animated: false)
        check("the square's cover arrives", await until { coverShown(in: feed.view) })
        await shoot("feed-highlights-square")
        list.scrollToTop(animated: false)
        feed.choose(.all)
        check("All shows everything again", await until { entry("item-2", in: list) != nil && entry("item-4", in: list) != nil })

        // Steve names his task on desktop: that row follows, no other is touched.
        let others = Dictionary(uniqueKeysWithValues: list.items.filter { $0.kind == .row && $0.id != "item-1" }.map { ($0.id, $0.revision) })
        await computer.rename()
        check("a renamed task's row follows", await until { title("item-1", in: list) == FeedComputer.renamed }, title("item-1", in: list))
        let touched = list.items.filter { item in others[item.id].map { $0 != item.revision } ?? false }.map(\.id)
        check("and no other row is redrawn", touched.isEmpty, touched.joined(separator: ", "))
        await shoot("feed-renamed")

        check("a new entry arrives over the stream", await until(15) { unread("item-50", in: list) })
        check("it is named from its artifact", title("item-50", in: list) == "Errands", title("item-50", in: list))
        check("and says the todo added", await until { entry("item-50", in: list)?.accessibilityValue?.contains("Pick up the keys") == true }, entry("item-50", in: list)?.accessibilityValue ?? "")
        check("its count follows on home", await until { feedRow()?.count == 5 }, "count \(String(describing: feedRow()?.count))")
        list.scrollToTop(animated: false)
        await shoot("feed-live")

        list.onSelect?("item-2")
        check("opening an entry opens its subject", await until { navigation.topViewController !== feed })
        try? await Task.sleep(for: .seconds(1))
        await shoot("feed-opened")
        navigation.popViewController(animated: true)
        _ = await until { navigation.topViewController === feed }
        check("an opened entry is seen", await until { !unread("item-2", in: list) })
        check("and counted off", await until { feedRow()?.count == 4 }, "count \(String(describing: feedRow()?.count))")

        // Being on Activity read everything: leaving and coming back marks nothing new.
        navigation.popViewController(animated: true)
        _ = await until { navigation.topViewController !== feed }
        let again = FeedViewController(session: session)
        navigation.pushViewController(again, animated: true)
        check("coming back marks nothing new", await until { entry("item-2", in: again.activity) != nil && again.activity.items.allSatisfy { $0.accessibilityValue?.hasPrefix("Unread") != true } })
        check("and the row's count goes", await until { feedRow()?.count == nil })
        await shoot("feed-read")
        navigation.popViewController(animated: false)

        // The artifacts list: a 16:9 slot in every row, a wide cover filling
        // it, a square whole in its middle, the rest their kind's glyph.
        let artifacts = ArtifactsViewController(session: session)
        navigation.pushViewController(artifacts, animated: true)
        let catalog = artifacts.list
        check("the artifacts list loads", await until { catalog.items.filter { $0.kind == .row }.count == 10 },
              catalog.items.filter { $0.kind == .row }.map(\.id).joined(separator: ", "))
        let rows = catalog.items.filter { $0.kind == .row }
        check("every artifact row is one height", Set(rows.map(\.size.height)).count == 1, rows.map { "\($0.size.height)" }.joined(separator: ", "))
        let wideSlot = rows.first { $0.id == "revenue" }?.overlays.first?.frame
        check("a wide cover fills its slot", wideSlot?.size == ArtifactListMetrics.slot, "\(wideSlot.map { "\($0)" } ?? "none")")
        let squareSlot = rows.first { $0.id == "latency" }?.overlays.first?.frame
        check("a square stands whole in the middle", squareSlot?.size == CGSize(width: 40, height: 40), "\(squareSlot.map { "\($0)" } ?? "none")")
        let pictured: Set<String> = ["revenue", "latency", "teaser", "whiteboard", "groceries"]
        check("the rest show their glyph", rows.filter { !pictured.contains($0.id) }.allSatisfy { $0.overlays.isEmpty })
        // The photo's still is the daemon's preview, late: its ThumbHash first.
        func slot(_ id: String) -> FeedCoverView? {
            guard let artifact = artifacts.artifacts[id] else { return nil }
            let key = artifact.coverPath.map(ArtifactListItems.coverKey) ?? ArtifactListItems.thumbnailKey(artifact)
            return catalog.rowView(id)?.overlay(key) as? FeedCoverView
        }
        check("a photo's ThumbHash stands in for its still", await until { slot("whiteboard")?.placeholder == true }, "\(String(describing: slot("whiteboard")))")
        await shoot("artifacts-placeholder")
        check("then the daemon's still arrives", await until { slot("whiteboard")?.loaded == true })
        check("the covers arrive in the list", await until { coverCount(in: artifacts.view) >= 4 }, "\(coverCount(in: artifacts.view))")
        try? await Task.sleep(for: .milliseconds(600))
        check("a moving cover stands still in the list", slot("teaser")?.loaded == true && slot("teaser")?.animation == nil)
        await shoot("artifacts")

        let report: [String: Any] = ["style": style, "seconds": Date().timeIntervalSince(started), "checks": checks,
                                     "passed": checks.allSatisfy { $0["passed"] as? Bool == true }]
        if let data = try? JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted, .sortedKeys]) {
            try? data.write(to: folder.appendingPathComponent("report-\(style).json"))
        }
        print("FEED_SCRIPT DONE")
    }
}
#endif
