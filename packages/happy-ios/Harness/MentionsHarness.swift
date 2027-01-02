#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyWire
import UIKit

private struct MentionsOffline: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse { throw URLError(.notConnectedToInternet) }
}

private struct MentionsNoSocket: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection { throw URLError(.notConnectedToInternet) }
}

/// A team's computer, a Happy Agent daemon in team mode or a Happy Cloud
/// server, as the `@` and `#` palettes read it: the desktop bootstrap's
/// `teammates` (Steve signed in), two tasks, "Plan the launch" and "Ship
/// the iOS build", and on Happy Cloud the channels Steve is in and the
/// server's computers and repositories.
private struct MentionsServer: AgentTransport {
    static let team: [(id: String, name: String, role: String?, hash: String?)] = [
        ("steve", "Steve", "founder", nil),
        ("kirill", "Kirill Brandt", "iOS", "1QcSHQRnh493V4dIh4eXh1h4kJUI"),
        ("anna", "Anna Petrova", "designer", "HBkSHYSIeHiPiHh8eJd4eTN0EEQG"),
        ("max", "Max Müller", nil, nil),
        ("ada", "Ada Lovelace", "research", nil),
        ("bo", "Bo Kim", nil, nil),
    ]

    private static func person(_ user: (id: String, name: String, role: String?, hash: String?)) -> String {
        let photo = user.hash.map { #"{"thumbhash":"\#($0)"}"# } ?? "null"
        let role = user.role.map { #""\#($0)""# } ?? "null"
        return #"{"id":"\#(user.id)","name":"\#(user.name)","photo":\#(photo),"role":\#(role)}"#
    }

    static var bootstrap: String {
        #"""
        {"cursor":"cursor-1","profile":{"userId":"steve","name":"Steve"},"userSettings":[],"health":{"ok":true,"capabilities":{"spaces":true,"computeLinks":\#(Self.computeLinks)}},
         "projects":[],"workspaces":[],
         "bots":[{"id":"scout","name":"Scout","agent":{"id":"scout-agent","workspaceId":"w3","status":"idle"}}],
         "tasks":[{"id":"launch","name":"Plan the launch","ownerUserId":"steve","status":"active","agent":{"id":"launch-agent","workspaceId":"w1","status":"idle"}},
                  {"id":"ios","name":"Ship the iOS build","ownerUserId":"steve","status":"active","agent":{"id":"ios-agent","workspaceId":"w2","status":"idle"}}],
         "taskMemberships":[{"taskId":"launch"},{"taskId":"ios"}],"surfaces":[],
         "teammates":[\#(team.map(person).joined(separator: ","))]}
        """#
    }

    private static func message(_ id: String, role: String, _ text: String) -> JSONValue {
        let message: JSONValue = .object(["id": .string(id), "role": .string(role), "createdAt": .number(1_000), "metadata": .object([:]),
                                          "content": .array([.object(["type": .string("text"), "text": .string(text)])])])
        return role == "user" ? MessageSchema.withUserFields(message) : message
    }

    /// The task's one turn: a mention in the agent's answer reads as "@" and the name.
    private static let history: JSONValue = .object(["hasMore": .bool(false), "runs": .array([.object([
        "id": .string("r1"), "status": .string("completed"), "startedAt": .number(1_000), "endedAt": .number(2_000), "reason": .string("completed"),
        "messages": .array([
            message("u1", role: "user", "Draft the launch plan for Monday."),
            message("m1", role: "agent", "Here is a first plan. [Anna Petrova](happy://users/anna) could take the visuals; I posted it in [launch](happy://channels/c-launch). See [Launch plan](happy://artifacts/art-plan) and [Launch dashboard](happy://spaces/kd3x9q2m7p0a4b8c1d5e6f7g), ask [Scout](happy://agents/scout-agent), and track it in [Ship the iOS build](happy://agents/ios-agent). Gone: [old](happy://artifacts/art-gone). Built [the app](happy://repositories/repo-app) on [the builder](happy://computers/c-linux), not on [old box](happy://computers/c-gone)."),
        ]),
    ])])])

    /// The channels Steve is in: two public, one private, and a DM a `#` never offers.
    static var channels: Data {
        func joined(_ id: String, _ name: String?, topic: String = "", kind: MessagingWire.Channel.Kind = .channel, visibility: MessagingWire.Channel.Visibility = .public) -> MessagingWire.JoinedChannel {
            MessagingWire.JoinedChannel(
                channel: .init(id: id, kind: kind, name: name, topic: topic, visibility: visibility, dmUserIds: kind == .dm ? ["anna", "steve"] : nil, createdBy: "steve", memberCount: 3),
                membership: .init(notify: .all), read: .init(readSeq: 0, lastSeq: 0))
        }
        let list = [
            joined("c-general", "general", topic: "Everything else"), joined("c-launch", "launch", topic: "Monday's launch"),
            joined("c-design", "design-reviews", visibility: .private), joined("c-dm", nil, kind: .dm, visibility: .private),
        ]
        let channels = (try? JSONEncoder().encode(list)).map { String(decoding: $0, as: UTF8.self) } ?? "[]"
        return Data(#"{"channels":\#(channels)}"#.utf8)
    }

    /// `-noComputeLinks`: an `@` offers neither; a link to one still reads and opens.
    static let computeLinks = !ProcessInfo.processInfo.arguments.contains("-noComputeLinks")

    static let computers = [("c-linux", "acme-builder", "linux", "online"), ("c-mac", "acme-mac-mini", "macos", "offline")].map { id, name, os, status in
        #"{"id":"\#(id)","name":"\#(name)","os":"\#(os)","status":"\#(status)","access":"shared","concurrency":0,"agents":[],"boundary":{"available":true,"reason":null}}"#
    }

    /// Who is in #general: not Max or Bo, whom an `@` offers after the members.
    static let generalMembers = ["steve", "kirill", "anna", "ada"]

    /// #general's one message: Anna names #launch, and a channel Steve can't see.
    static var generalMessages: Data {
        let message = MessagingWire.Message(id: "g1", channelId: "c-general", seq: 1, authorUserId: "anna",
                                            text: "Plans are in [launch](happy://channels/c-launch) and [Launch plan](happy://artifacts/art-plan); the dashboard is [Launch dashboard](happy://spaces/kd3x9q2m7p0a4b8c1d5e6f7g). Ask [Scout](happy://agents/scout-agent) or follow [Plan the launch](happy://agents/launch-agent). The old notes are in [archive](happy://channels/c-hidden).", createdAt: 1_000)
        let encoded = (try? JSONEncoder().encode([message])).map { String(decoding: $0, as: UTF8.self) } ?? "[]"
        return Data(#"{"messages":\#(encoded)}"#.utf8)
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        func ok(_ text: String) -> HTTP1Response { HTTP1Response(status: 200, body: Data(text.utf8)) }
        if path.hasPrefix("/v0/messaging/channels/c-general/messages"), method == "POST" || method == "PATCH" {
            // As hc-messaging: whom a message mentions must be in the channel.
            let sent = try JSONValue.decode(body ?? Data())
            let mentions = (sent["mentions"]?.arrayValue ?? []).compactMap(\.stringValue)
            let text = sent["text"]?.stringValue ?? ""
            print("MENTIONS \(method) mentions=\(mentions) text=\(text)")
            guard mentions.allSatisfy(Self.generalMembers.contains) else {
                print("MENTIONS refused: a mention outside the channel")
                return HTTP1Response(status: 400, body: Data(#"{"error":"Whom it mentions must be in the channel.","code":"invalid_mention"}"#.utf8))
            }
            let message = MessagingWire.Message(id: sent["id"]?.stringValue ?? "g2", channelId: "c-general", seq: 2, authorUserId: "steve", text: text,
                                                mentions: mentions, createdAt: 2_000, version: "v2")
            return HTTP1Response(status: 200, body: Data(#"{"message":\#(String(decoding: try JSONEncoder().encode(message), as: UTF8.self))}"#.utf8))
        }
        if path.hasPrefix("/v0/messaging/channels/c-general/messages") { return HTTP1Response(status: 200, body: Self.generalMessages) }
        if path.hasPrefix("/v0/messaging/channels/c-general/members") {
            return ok(#"{"members":[\#(Self.generalMembers.map { #"{"userId":"\#($0)","role":"member","joinedAt":0}"# }.joined(separator: ","))]}"#)
        }
        if path.hasPrefix("/v0/messaging/channels/browse") {
            // Every public channel on the server Steve isn't in.
            let random = MessagingWire.Channel(id: "c-random", kind: .channel, name: "random", topic: "Off topic", visibility: .public, createdBy: "anna", memberCount: 4)
            let old = MessagingWire.Channel(id: "c-old", kind: .channel, name: "launch-2025", visibility: .public, createdBy: "anna", archivedAt: 1, memberCount: 2)
            return HTTP1Response(status: 200, body: Data(#"{"channels":\#(String(decoding: try JSONEncoder().encode([random, old]), as: UTF8.self))}"#.utf8))
        }
        if path.hasPrefix("/v0/messaging/channels"), !path.hasPrefix("/v0/messaging/channels/") { return HTTP1Response(status: 200, body: Self.channels) }
        if path == "/v0/bootstrap/desktop" { return ok(Self.bootstrap) }
        if path == "/v0/permissions" { return ok(#"{"granted":["content.write","compute.use"]}"#) }
        if path == "/v0/computers" { return ok(#"{"computers":[\#(Self.computers.joined(separator: ","))]}"#) }
        if path == "/v0/computers/c-linux" { return ok(#"{"computer":\#(Self.computers[0])}"#) }
        if path == "/v0/repositories" {
            return ok(#"{"repositories":[{"id":"repo-app","name":"acme-app","host":"github.com","path":"acme/acme-app"},{"id":"repo-web","name":"acme-web","host":"gitlab.com","path":"acme/web"}]}"#)
        }
        if path == "/v0/health" { return ok(#"{"ok":true,"capabilities":{"spaces":true,"computeLinks":\#(Self.computeLinks)}}"#) }
        if path.hasPrefix("/v0/artifacts?") {
            return ok(#"""
            {"artifacts":[{"id":"art-plan","type":"markdown","title":"Launch plan","latestVersion":2,"createdAt":1000,"updatedAt":3000},
                          {"id":"art-pricing","type":"html","title":"Pricing page","latestVersion":1,"createdAt":1000,"updatedAt":2000}]}
            """#)
        }
        if path.hasPrefix("/v0/artifacts/art-plan") {
            return ok(#"{"artifact":{"id":"art-plan","type":"markdown","title":"Launch plan","latestVersion":2,"createdAt":1000,"updatedAt":3000}}"#)
        }
        if path.hasPrefix("/v0/artifacts/art-pricing") {
            return ok(#"{"artifact":{"id":"art-pricing","type":"html","title":"Pricing page","latestVersion":1,"createdAt":1000,"updatedAt":2000}}"#)
        }
        if path.hasPrefix("/v0/spaces?") {
            return ok(#"""
            {"spaces":[{"id":"kd3x9q2m7p0a4b8c1d5e6f7g","type":"html","title":"Launch dashboard","ownerUserId":"steve",
                        "version":"7b0c8b8e-3f0a-4f4c-9a65-1d2c3b4a5e6f","publishedVersion":1,"joined":true}]}
            """#)
        }
        if path.hasPrefix("/v0/users?ids=") { return ok(#"{"users":[\#(Self.team.map(Self.person).joined(separator: ","))]}"#) }
        if path.contains("/agents/launch-agent/messages") {
            return HTTP1Response(status: 200, body: try JSONEncoder().encode(Self.history))
        }
        if path.prefix(while: { $0 != "?" }).hasSuffix("/agents/launch-agent/bootstrap") {
            return ok(#"{"agent":{"id":"launch-agent","workspaceId":"w1","status":"idle"},"pending":[],"slashCommands":[]}"#)
        }
        return HTTP1Response(status: 404, body: Data(#"{"error":"Not here.","code":"not_found"}"#.utf8))
    }

    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream {
        throw URLError(.cannotConnectToHost)
    }

    func reset() async {}
    func close() async {}
}

/// The agent composer's `@` mentions (`-screen mentions`): a team's
/// computer (`-server agent` for a Happy Agent daemon, else Happy Cloud),
/// the task's chat or new work (`-open chat|new`), the composer focused
/// with `-draft` typed into it, with `-pick` the first person picked by
/// Return, and with `-send` a few more words typed and sent. `-snapshot
/// <name>` draws every window into Documents/mentions/<name>.png, for a
/// device, where nothing outside the app can take the screen. Prints `MENTIONS ready` once it is on screen.
@MainActor
final class MentionsHarness {
    private var account: AccountController?

    init(window: HarnessWindow, arguments: [String]) {
        Task { await open(window: window, arguments: arguments) }
    }

    private func open(window: HarnessWindow, arguments: [String]) async {
        func value(_ flag: String) -> String? { arguments.firstIndex(of: flag).flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil } }
        let server = MentionsServer()
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/mentions",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in server },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) }, transport: MentionsOffline(), connector: MentionsNoSocket()
        )
        self.account = account
        if arguments.contains("-dark") { window.overrideUserInterfaceStyle = .dark }
        do {
            let connection: AgentConnection
            if value("-server") == "agent" {
                connection = try await account.agentConnections.add(.init(address: "team-daemon", port: 1, deviceID: UUID().uuidString, deviceToken: "fixture"), name: "Team daemon")
            } else {
                let origin = HappyCloud.server(named: "acme")
                connection = try await account.agentConnections.addServer(AgentOrigin(origin),
                    signIn: ServerSignInRecord(method: HappyCloud.method(server: origin), grant: OAuthGrant(clientId: "harness"), userId: "steve"),
                    access: OAuthAccess(token: "harness", expiresAt: nil), name: "Acme")
            }
            let context = AppContext(account: account, variant: .development, version: "mentions")
            guard let session = Session.session(for: connection.id, context: context) else { return }
            let home = AgentHomeViewController(context: context, id: connection.id)
            let navigation = UINavigationController(rootViewController: home)
            AppCoordinator.applyAppearance(to: navigation.navigationBar)
            window.rootViewController = navigation
            window.layoutIfNeeded()
            try? await Task.sleep(for: .seconds(1))
            if value("-open") == "channel" {
                let channel = ChannelViewController(session: session, channelId: "c-general", title: "general")
                navigation.pushViewController(channel, animated: false)
                try? await Task.sleep(for: .seconds(2))
                channel.card.focus()
                if let draft = value("-draft") { channel.card.setText(draft, selection: NSRange(location: (draft as NSString).length, length: 0)) }
                try? await Task.sleep(for: .seconds(1))
                if arguments.contains("-pick") {
                    _ = channel.agentInputCardShouldInsertNewline(channel.card)
                    try? await Task.sleep(for: .milliseconds(500))
                }
                if arguments.contains("-send") {
                    channel.card.textView.insertText("and Kirill can you check?")
                    channel.agentInputCardDidPressSend(channel.card)
                    try? await Task.sleep(for: .seconds(2))
                    channel.card.blur()
                    try? await Task.sleep(for: .milliseconds(800))
                }
                if let name = value("-snapshot") { snapshot(window, name: name) }
                print("MENTIONS ready draft=\(channel.card.text)")
                return
            }
            let chat = value("-open") == "new"
                ? await NewWork.chat(session, task: NewTask(client: session.client))
                : ChatViewController(session: session, agentId: "launch-agent", title: "Plan the launch", spaceId: "launch", intro: nil)
            navigation.pushViewController(chat, animated: false)
            try? await Task.sleep(for: .seconds(1))
            chat.card.focus()
            if let draft = value("-draft") {
                chat.card.setText(draft, selection: NSRange(location: (draft as NSString).length, length: 0))
            }
            try? await Task.sleep(for: .seconds(1))
            if arguments.contains("-pick") {
                _ = chat.agentInputCardShouldInsertNewline(chat.card)
                try? await Task.sleep(for: .milliseconds(500))
            }
            if arguments.contains("-send") {
                chat.card.textView.insertText("can you take the visuals?")
                chat.agentInputCardDidPressSend(chat.card)
                try? await Task.sleep(for: .seconds(1))
                chat.card.blur()
                try? await Task.sleep(for: .milliseconds(800))
            }
            if let name = value("-snapshot") { snapshot(window, name: name) }
            print("MENTIONS ready draft=\(chat.card.text)")
        } catch {
            print("MENTIONS error: \(error)")
        }
    }

    private func snapshot(_ window: UIWindow, name: String) {
        guard let scene = window.windowScene else { return }
        let format = UIGraphicsImageRendererFormat()
        format.scale = window.screen.scale
        let image = UIGraphicsImageRenderer(bounds: window.bounds, format: format).image { _ in
            for each in scene.windows where !each.isHidden {
                each.drawHierarchy(in: each.frame, afterScreenUpdates: true)
            }
        }
        let directory = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("mentions")
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try? image.pngData()?.write(to: directory.appendingPathComponent(name + ".png"))
    }
}
#endif
