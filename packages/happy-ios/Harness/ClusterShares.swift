#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyWire
import UIKit

/// `-shares`: Share anything's screenshots, the same server on every
/// platform. Acme (`https://acme.happybases.com`), whose server reads its
/// own links (`capabilities.happyLinkPreviews`): the task Fix login crash
/// at work with its subtask Write migration, Release Bot, the automaton
/// Daily digest, #general (14 members) and a DM with Ann Lee (Admin), the
/// artifact Q4 report (a PDF to the server's card, Markdown to its viewer), the Space Launch dashboard, the Files vault
/// with docs/plan.md and the document Roadmap. In #general Ann Lee asks
/// "Shall we launch on Monday?" with a photo; a video and a file follow.
/// Every chat's draft says "Can you check this" (`seed`).
///
/// `-card <name>`: #general ends with the reader's message linking that
/// one thing (`cards`), its preview carried with the page as the server
/// carries it. `-shell -open share:<screen>` opens a screen (`open`).
enum ClusterShares {
    static let served = ProcessInfo.processInfo.arguments.contains("-shares")
    static let web = "https://acme.happybases.com"
    /// `-chips`: a draft with a link of most kinds Share writes, and a web
    /// link that is no chip.
    static let draft = ProcessInfo.processInfo.arguments.contains("-chips")
        ? "Can you check [Fix login crash](\(web)/agents/\(task)) with [Release Bot](happy://agents/\(bot)) and [Ann Lee](\(web)/users/ann)? The plan is [plan.md](\(web)/surfaces/files/files/docs/plan.md), the numbers [Q4 report](\(web)/artifacts/\(artifact)), the status [Launch dashboard](\(web)/spaces/\(space)). Post it in [#general](\(web)/surfaces/general), after [our blog](https://example.com/launch)"
        : "Can you check this"

    static let task = "a-crash", subtask = "a-mig", bot = "a-release", automaton = "a-digest"
    static let space = "launchdashboardspace0001"
    static let artifact = "q4reportartifact00000001"
    static let roadmap = "roadmapdocument000000001"
    static let dm = "dm-ann"

    private static let start: Double = 1_798_000_000_000
    private static var now: Double { (Date().timeIntervalSince1970 * 1000).rounded() }

    // MARK: People

    private static let people: [(id: String, name: String)] = [
        ("steve", "Steve"), ("ann", "Ann Lee"), ("ben", "Ben Ortiz"), ("chloe", "Chloe Park"), ("dev", "Dev Patel"), ("eli", "Eli Novak"),
        ("fatima", "Fatima Khan"), ("gus", "Gus Berg"), ("hana", "Hana Ito"), ("ivan", "Ivan Petrov"), ("jade", "Jade Wu"),
        ("kai", "Kai Moreno"), ("lena", "Lena Fischer"), ("milo", "Milo Grant"),
    ]

    // MARK: Links and what the server reads of them

    /// Each card's link, as written in the message, and what the server
    /// says it names (`kind: "happy"`).
    static var cards: [String: (url: String, happy: [String: Any])] { [
        "task": ("\(web)/agents/\(task)", happy("agent", "Fix login crash", "Task · Working", role: "task", status: "working")),
        "bot": ("\(web)/agents/\(bot)", happy("agent", "Release Bot", "Bot · Idle", role: "bot", status: "idle", image: "/v0/bots/release/avatar")),
        "channel": ("\(web)/surfaces/general", happy("channel", "#general", "Channel · 14 members")),
        "dm": ("\(web)/surfaces/\(dm)", happy("channel", "Ann Lee", "Direct message", image: "/v0/users/ann/photo")),
        "person": ("\(web)/users/ann", happy("user", "Ann Lee", "Admin", image: "/v0/users/ann/photo")),
        "artifact": ("\(web)/artifacts/\(artifact)", happy("artifact", "Q4 report", "Artifact · PDF", image: "/v0/artifacts/\(artifact)/cover")),
        "space": ("\(web)/spaces/\(space)", happy("space", "Launch dashboard", "App", image: "/v0/spaces/\(space)/avatar")),
        "vault-file": ("\(web)/surfaces/files/files/docs/plan.md", happy("vaultFile", "plan.md", "File in Files")),
        "message": ("\(web)/channels/general/messages/m-notes", happy("message", "Ann Lee", "Message in #general", snippet: "The release notes are ready for review.")),
        "photo-message": ("\(web)/channels/general/messages/m-launch",
                          happy("message", "Ann Lee", "Message in #general", snippet: "Shall we launch on Monday?", image: "/v0/messaging/channels/general/files/photo-preview")),
        "settings": ("\(web)/settings/members", happy("settings", "Members", "Settings")),
        "no-access": ("\(web)/agents/a-hidden", ["type": "agent", "access": false, "title": NSNull(), "subtitle": NSNull(), "agentRole": NSNull(),
                                                   "status": NSNull(), "image": NSNull(), "snippet": NSNull()]),
    ] }

    private static func happy(_ type: String, _ title: String, _ subtitle: String, role: String? = nil, status: String? = nil,
                              snippet: String? = nil, image: String? = nil) -> [String: Any] {
        ["type": type, "access": true, "title": title, "subtitle": subtitle, "agentRole": role ?? NSNull(), "status": status ?? NSNull(),
         "snippet": snippet ?? NSNull(),
         "image": image.map { ["url": $0, "digest": NSNull(), "width": 256, "height": 256, "thumbhash": NSNull()] as [String: Any] } ?? NSNull()]
    }

    private static func entry(_ url: String, _ happy: [String: Any]) -> [String: Any] { ["url": url, "kind": "happy", "happy": happy] }

    /// The card `-card` asks for.
    private static var card: (url: String, happy: [String: Any])? {
        let arguments = ProcessInfo.processInfo.arguments
        guard let index = arguments.firstIndex(of: "-card"), arguments.indices.contains(index + 1) else { return nil }
        return cards[arguments[index + 1]]
    }

    // MARK: Answers

    static func answer(_ method: String, _ path: String) -> HTTP1Response? {
        func ok(_ value: Any) -> HTTP1Response {
            HTTP1Response(status: 200, headers: ["content-type": "application/json"],
                          body: (try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys])) ?? Data("{}".utf8))
        }
        func raw(_ text: String) -> HTTP1Response { HTTP1Response(status: 200, headers: ["content-type": "application/json"], body: Data(text.utf8)) }
        func png(_ colors: [UIColor], _ size: CGSize = CGSize(width: 256, height: 256)) -> HTTP1Response {
            HTTP1Response(status: 200, headers: ["content-type": "image/png"], body: ClusterServer.picture(size: size, colors: colors) ?? Data())
        }
        guard method == "GET" else { return nil }
        let route = path.split(separator: "?").first.map(String.init) ?? path
        switch route {
        case "/v0/bootstrap/desktop": return ok(bootstrap)
        case "/v0/health": return ok(["ready": true, "capabilities": capabilities])
        case "/v0/config":
            return raw(#"{"config":{"defaults":{"providerId":"claude-code","modelId":"anthropic/opus-5","effort":"high","permissionMode":"auto"},"models":{"anthropic/opus-5":{"name":"Opus 5","efforts":["low","medium","high"],"defaultEffort":"high","serviceTiers":[]}},"providers":{"claude-code":{"name":"Claude","type":"claude","enabled":true,"models":[{"id":"anthropic/opus-5","enabled":true}]}}}}"#)
        case "/v0/members":
            return ok(["members": people.map { ["accountId": $0.id, "userId": $0.id, "name": $0.name, "owner": $0.id == "steve", "teams": [] as [String]] }])
        case "/v0/users": return ok(["users": users])
        case "/v0/users/ann/profile", "/v0/users/steve/profile":
            let ann = route.contains("ann")
            let user: [String: Any] = ["id": ann ? "ann" : "steve", "name": ann ? "Ann Lee" : "Steve", "role": ann ? "Admin" : NSNull()]
            let stats: [String: Any] = ["tasks": ["total": 12, "active": 2], "activeDays": 18, "lastActivityAt": now - 600_000]
            return ok(["user": user, "stats": stats, "recentTasks": [] as [Any]] as [String: Any])
        case "/v0/users/ann/photo": return png([.systemPink, .systemOrange])
        case "/v0/bots/release/avatar": return png([.systemPurple, .systemTeal])
        case "/v0/artifacts/\(artifact)/cover": return png([.systemBlue, .systemIndigo], CGSize(width: 512, height: 360))
        case "/v0/spaces/\(space)/avatar": return png([.systemGreen, .systemMint])
        case "/v0/automata": return ok(["automata": [digest]])
        case "/v0/automata/digest/avatar": return png([.systemYellow, .systemOrange])
        case "/v0/vaults":
            return ok(["vaults": [["id": "files", "name": "Files", "access": "write", "defaultVault": true]]])
        case "/v0/vaults/files/items":
            let parent = path.components(separatedBy: "parentId=").dropFirst().first?.components(separatedBy: "&").first
            return ok(["items": parent == "docs" ? [vaultItem("plan", "plan.md", parent: "docs", size: 2_480, type: "text/markdown")]
                                                 : [vaultItem("docs", "docs", parent: nil), vaultItem("budget", "Budget.csv", parent: nil, size: 3_120, type: "text/csv")],
                       "nextPageCursor": NSNull()])
        case "/v0/spaces":
            return ok(["spaces": [spaceJSON], "nextPageCursor": NSNull()])
        case "/v0/spaces/\(space)": return ok(["space": spaceJSON])
        case "/v0/artifacts/\(artifact)":
            return raw(#"{"artifact":{"id":"\#(artifact)","type":"markdown","title":"Q4 report","status":"active","latestVersion":1,"entry":\#(reportFile)}}"#)
        case "/v0/artifacts/\(artifact)/versions/latest", "/v0/artifacts/\(artifact)/versions/1":
            return raw(#"{"version":{"artifactId":"\#(artifact)","number":1,"title":"Q4 report","entry":\#(reportFile),"files":[\#(reportFile)]}}"#)
        case "/v0/artifacts/\(artifact)/versions/1/files/q4-report.md":
            return HTTP1Response(status: 200, headers: ["content-type": "text/markdown"], body: Data(report.utf8))
        case "/v0/link-previews":
            let asked = path.components(separatedBy: "url=").dropFirst().first?.removingPercentEncoding ?? ""
            guard let found = cards.values.first(where: { $0.url == asked }) else { return ok(["url": asked, "kind": "none"]) }
            return ok(entry(found.url, found.happy))
        case "/v0/messaging/channels": return raw(#"{"channels":\#(encode(channels)),"cursor":"cursor-1"}"#)
        default: break
        }
        if route.hasPrefix("/v0/messaging/channels/") {
            let parts = route.split(separator: "/").map(String.init)
            guard parts.count >= 4, let joined = channels.first(where: { $0.id == parts[3] }) else { return nil }
            if parts.count == 4 { return raw(encode(joined)) }
            switch parts[4] {
            case "members":
                let ids = joined.id == "general" ? people.map(\.id) : ["steve", "ann"]
                return raw(#"{"members":\#(encode(ids.map { MessagingWire.Member(userId: $0, role: $0 == "steve" ? .admin : .member) }))}"#)
            case "agent": return raw(#"{"agentId":null}"#)
            case "messages":
                let page = messages(joined.id)
                let previews = card.map { [entry($0.url, $0.happy)] } ?? []
                let carried = String(decoding: (try? JSONSerialization.data(withJSONObject: previews)) ?? Data("[]".utf8), as: UTF8.self)
                return raw(#"{"messages":\#(encode(page)),"nextBeforeSeq":null,"nextAfterSeq":null,"cursor":"cursor-1","linkPreviews":\#(carried)}"#)
            case "files":
                return path.contains("video") ? png([.systemIndigo, .systemPink], CGSize(width: 540, height: 960))
                                              : png([.systemOrange, .systemYellow], CGSize(width: 800, height: 500))
            default: return nil
            }
        }
        if route.hasPrefix("/v0/agents/") {
            let parts = route.split(separator: "/").map(String.init)
            guard parts.count >= 4, let agent = agents.first(where: { $0.id == parts[2] }) else { return nil }
            switch parts[3] {
            case "bootstrap":
                return ok(["agent": ["id": agent.id, "workspaceId": "w-\(agent.id)", "status": agent.status, "title": agent.title], "pending": [] as [Any], "slashCommands": [] as [Any]])
            case "messages":
                return ok(["hasMore": false, "runs": runs(agent.id), "linkPreviews": agent.id == task ? [entry(cards["artifact"]!.url, cards["artifact"]!.happy)] : [] as [Any]])
            default: return nil
            }
        }
        return nil
    }

    private static var capabilities: [String: Any] {
        ["vaults": true, "vaultsApi": true, "vaultLinks": true, "spaces": true, "happyLinkPreviews": true, "channelReplies": true, "channelForwards": true, "agentForwards": true, "forms": true]
    }

    private static var users: [[String: Any]] { people.map { ["id": $0.id, "name": $0.name] } }

    // MARK: Home

    private static let agents: [(id: String, title: String, status: String)] = [
        (task, "Fix login crash", "working"), (subtask, "Write migration", "idle"), (bot, "Release Bot", "idle"),
        (automaton, "Daily digest", "idle"), ("cos-agent", "Chief of Staff", "idle"),
    ]

    private static var bootstrap: [String: Any] {
        func agent(_ id: String, _ title: String, _ status: String, ago: Double, subtasks: [[String: Any]] = [], parent: String? = nil) -> [String: Any] {
            var value: [String: Any] = ["id": id, "workspaceId": "w-\(id)", "title": title, "status": status, "subtasks": subtasks, "lastActivityAt": now - ago * 60_000]
            if let parent { value["parentAgentId"] = parent; value["subtask"] = true }
            return value
        }
        let migration = agent(subtask, "Write migration", "idle", ago: 6, parent: task)
        return [
            "cursor": "cursor-1", "profile": ["userId": "steve", "name": "Steve", "photo": NSNull()], "userSettings": [] as [Any],
            "projects": [] as [Any], "workspaces": [] as [Any],
            "bots": [
                ["id": "cos", "name": "Chief of Staff", "systemKey": "chief_of_staff", "status": "active", "agent": agent("cos-agent", "Chief of Staff", "idle", ago: 90)],
                ["id": "release", "name": "Release Bot", "status": "active", "agent": agent(bot, "Release Bot", "idle", ago: 3)],
            ],
            "tasks": [["id": "t-crash", "name": "Fix login crash", "ownerUserId": "steve", "status": "active",
                       "agent": agent(task, "Fix login crash", "working", ago: 1, subtasks: [migration])]],
            "taskMemberships": [["taskId": "t-crash"]],
            "health": ["ready": true, "capabilities": capabilities],
        ]
    }

    private static var digest: [String: Any] {
        ["id": "digest", "name": "Daily digest", "username": "daily-digest", "agentId": automaton, "canShare": true, "archivedAt": NSNull(),
         "status": ["state": "idle", "outcome": NSNull(), "title": "Sent this morning’s digest", "summary": "Five updates from #general", "updatedAt": now - 3_600_000, "status": NSNull()],
         "audience": ["kind": "everyone"], "avatar": ["url": "/v0/automata/digest/avatar", "digest": "digest-1"], "replyPending": NSNull(), "version": "v1"]
    }

    private static var spaceJSON: [String: Any] {
        ["id": space, "type": "html", "title": "Launch dashboard", "ownerUserId": "steve", "version": "3F2504E0-4F89-11D3-9A0C-0305E82C3301",
         "publishedVersion": 1, "draftVersion": NSNull(), "joined": true, "sharing": ["kind": "server"], "canShare": true]
    }

    private static func vaultItem(_ id: String, _ name: String, parent: String?, size: Int? = nil, type: String? = nil) -> [String: Any] {
        let folder = size == nil
        return ["id": id, "vaultId": "files", "parentId": parent ?? NSNull(), "name": name, "kind": folder ? "folder" : "file",
                "latestVersion": folder ? NSNull() : 1, "size": size ?? NSNull(), "sha256": NSNull(), "mediaType": type ?? NSNull(), "artifact": NSNull(),
                "createdAt": start - 86_400_000, "createdBy": ["userId": "ann", "agentId": NSNull()], "updatedAt": start - 3_600_000,
                "updatedBy": ["userId": "ann", "agentId": NSNull()], "deletedAt": NSNull(), "version": "v-\(id)"]
    }

    // MARK: Q4 report

    /// Its words. The server calls it a PDF in its card; the harness serves
    /// it as Markdown, since a PDF or page artifact opens through the
    /// phone's browser proxy, which needs a live connection.
    private static let report = "# Q4 report\n\nRevenue grew 18% over Q3. Churn held at 2.1%.\n\n## Next quarter\n\nLaunch on Monday, then the iPad release."
    private static var reportFile: String { #"{"path":"q4-report.md","mimeType":"text/markdown","size":\#(report.utf8.count)}"# }

    // MARK: Messaging

    private static var channels: [MessagingWire.JoinedChannel] {
        let general = MessagingWire.Channel(id: "general", kind: .channel, name: "general", topic: "Team updates and launch notes", visibility: .public,
                                            createdBy: "steve", lastSeq: 5, lastMessageAt: start + 5 * 60_000, memberCount: 14, version: "preview")
        let direct = MessagingWire.Channel(id: dm, kind: .dm, name: nil, visibility: .private, dmUserIds: ["steve", "ann"], createdBy: "steve",
                                           lastSeq: 1, lastMessageAt: start - 3_600_000, memberCount: 2, version: "preview")
        var all: [MessagingWire.JoinedChannel] = [
            .init(channel: general, membership: .init(role: .admin, notify: .mentions), read: .init(readSeq: 5, lastSeq: 5)),
            .init(channel: direct, membership: .init(notify: .all), read: .init(readSeq: 1, lastSeq: 1)),
        ]
        all[0].lastMessage = messages("general").last
        all[1].lastMessage = messages(dm).last
        return all
    }

    private static func photo() -> MessagingWire.File {
        .init(digest: "sha256:photo", name: "Launch.png", mime: "image/png", size: 480_000, kind: .photo,
              photo: .init(width: 1600, height: 1000, thumbhash: nil,
                           preview: .init(digest: "sha256:photo-preview", mime: "image/png", width: 800, height: 500, size: 60_000, thumbhash: nil)))
    }

    private static func messages(_ channel: String) -> [MessagingWire.Message] {
        func at(_ minute: Double) -> Double { start + minute * 60_000 }
        guard channel == "general" else {
            return [.init(id: "dm1", channelId: channel, seq: 1, authorUserId: "ann", text: "Do you have a minute for the launch plan?", createdAt: at(-60), version: "preview")]
        }
        var all: [MessagingWire.Message] = [
            .init(id: "m-notes", channelId: channel, seq: 1, authorUserId: "ann", text: "The release notes are ready for review.", createdAt: at(1), version: "preview"),
            .init(id: "m-launch", channelId: channel, seq: 2, authorUserId: "ann", text: "Shall we launch on Monday?", attachments: [photo()], createdAt: at(2), version: "preview"),
            .init(id: "m-video", channelId: channel, seq: 3, authorUserId: "ben", text: "The walkthrough for the launch page.",
                  attachments: [.init(digest: "sha256:video", name: "Walkthrough.mp4", mime: "video/mp4", size: 12_400_000, kind: .video,
                                      video: .init(width: 1080, height: 1920, durationMs: 42_000, codec: "h264", hasAudio: true,
                                                   poster: .init(digest: "sha256:video-poster", mime: "image/png", width: 540, height: 960, size: 40_000, thumbhash: nil)))],
                  createdAt: at(3), version: "preview"),
            .init(id: "m-file", channelId: channel, seq: 4, authorUserId: "ann", text: "And the checklist.",
                  attachments: [.init(digest: "sha256:document", name: "Launch checklist.pdf", mime: "application/pdf", size: 248_000, kind: .document, document: .init(pages: 6))],
                  createdAt: at(4), version: "preview"),
        ]
        if let card {
            // Alone after Ann's question, so the card is on screen.
            all = Array(all.prefix(2))
            all.append(.init(id: "m-card", channelId: channel, seq: 5, authorUserId: "steve", text: "Have a look: \(card.url)", createdAt: at(5), version: "preview"))
        }
        return all
    }

    private static func encode<T: Encodable>(_ value: T) -> String { String(decoding: (try? JSONEncoder().encode(value)) ?? Data(), as: UTF8.self) }

    // MARK: Agent conversations

    private static func runs(_ agentId: String) -> [[String: Any]] {
        let words: (ask: String, reply: String) = switch agentId {
        case task: ("Why does sign-in crash on iOS 26?", "The keychain query changed. The numbers it affects are in [Q4 report](\(cards["artifact"]!.url)).")
        case subtask: ("Write the migration for the new keychain key.", "The migration is written and tested.")
        case bot: ("Is 2026.12.5 ready for TestFlight?", "Yes: the build passed and the notes are drafted.")
        case automaton: ("What happened today?", "Five updates from #general; the launch is planned for Monday.")
        default: ("Hello", "Hi!")
        }
        let started = now - 20 * 60_000
        let user: [String: Any] = ["id": "\(agentId)-u1", "role": "user", "createdAt": started, "status": "accepted", "delivery": "queue", "mode": NSNull(),
                                   "runId": "\(agentId)-r1", "metadata": [:] as [String: Any], "content": [["type": "text", "text": words.ask]]]
        let reply: [String: Any] = ["id": "\(agentId)-a1", "role": "agent", "createdAt": started + 8_000, "metadata": [:] as [String: Any],
                                    "content": [["type": "text", "text": words.reply]]]
        return [["id": "\(agentId)-r1", "status": "completed", "startedAt": started, "endedAt": started + 9_000, "reason": "completed", "messages": [user, reply]]]
    }

    // MARK: Screens

    /// Every chat's draft as "Can you check this", for Send to…'s.
    static func seed(_ session: Session) async {
        let at = now - 60_000
        for id in [task, bot, automaton, subtask] {
            await session.drafts.keep(id, Draft(text: draft, updatedAt: at, synced: true))
        }
        for id in ["general", dm] {
            await session.drafts.keepChannel(id, text: draft, mentions: [:], at: at)
        }
    }

    /// `-open share:<screen>`: `chat:<agentId>`, `channel:<id>`, `user`, `artifact`, `document`, `spaces`, `vault`, `members`.
    @MainActor
    static func open(_ screen: String, session: Session) -> [UIViewController] {
        let parts = screen.split(separator: ":", maxSplits: 1).map(String.init)
        switch parts.first {
        case "chat":
            let id = parts.count > 1 ? parts[1] : task
            let title = agents.first { $0.id == id }?.title ?? ""
            return [ChatViewController(session: session, agentId: id, title: title, spaceId: nil, intro: nil)]
        case "channel": return [ChannelViewController(session: session, channelId: parts.count > 1 ? parts[1] : "general", title: "general")]
        case "user": return [UserProfileViewController(session: session, user: TeamUser(id: "ann", name: "Ann Lee", role: "Admin"))]
        case "artifact":
            return [ArtifactViewController(session: session, artifact: Artifact(id: artifact, version: 1, type: "file", title: "Q4 report", followsLatest: true))]
        case "spaces": return [SpacesViewController(session: session)]
        case "vault": return [VaultViewController(session: session, surfaceId: "files", vaultName: "Files")]
        case "document":
            return [ArtifactScreens.make(session: session, artifact: Artifact(id: roadmap, version: 1, type: "rich_document", title: "Roadmap", followsLatest: true))]
        case "members": return [MembersViewController(session: session)]
        default: return []
        }
    }
}
#endif
