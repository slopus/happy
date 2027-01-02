#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyLayout
import HappyWire
import ImageIO
import UIKit
import UniformTypeIdentifiers

private struct ClusterOffline: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse { throw URLError(.notConnectedToInternet) }
}

/// Happy's push relay, answering every registration with one token.
private struct ClusterRelay: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        HTTPResponse(status: 200, body: Data(#"{"token":"HappyPushToken[3MTQ1KZhQAh5CdD4rY7xRX]"}"#.utf8))
    }
}

/// The notification permission as `-push granted|denied` has it; asked
/// while undetermined (the default), it is granted.
private actor ClusterPermission {
    var system: PushPermission.SystemStatus
    init(_ system: PushPermission.SystemStatus) { self.system = system }
    func current() -> PushPermission { PushPermission(system: system) }
    func request() -> PushPermission {
        if system == .notDetermined { system = .authorized }
        return current()
    }
}

private struct ClusterNoSocket: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection { throw URLError(.notConnectedToInternet) }
}

/// A Happy Cloud server as happy-cluster answers its plugin routes
/// (API.md, "Plugins"), for screenshots before the routes are deployed:
/// GitHub (an App sign-in and a token), Linear (no sign-in) and Sentry
/// (a key) offered; GitHub installed twice, once signed in. Writes change
/// what it lists, as the server's do. `manager: false` refuses the
/// installations, as the server does a member without `mcp.manage`.
actor ClusterServer: AgentTransport {
    private let servesMessaging = ProcessInfo.processInfo.arguments.contains("-messaging")
    /// `-calls` with `-messaging`: Happy Calls offered (`voice_calls`), #humans with call messages
    /// for a call that ran and its recording, a missed one, one whose call is gone, and a call
    /// going on to join, each read by its ID. The recording's tracks are
    /// the files in `HAPPY_CALLS_FIXTURES` (`ios.mp4`, AAC, and `p1.mp4`, Opus), as the recorder
    /// wrote them in the interop check.
    private let servesCalls = ProcessInfo.processInfo.arguments.contains("-calls")
    /// `-homecards`: the server's home cards (`GET /v0/home-cards`), three of
    /// them, the second's icon an uploaded picture (transparent, with its
    /// ThumbHash; `-slowcardimage` holds it back three seconds to see the
    /// hash stand in); starting one opens Chief of Staff's conversation.
    private let servesHomeCards = ProcessInfo.processInfo.arguments.contains("-homecards")
    /// A round, transparent picture and its ThumbHash, as the server keeps an upload.
    nonisolated static let cardImage: (png: Data, thumbhash: String) = {
        let size = CGSize(width: 128, height: 128)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = false
        let image = UIGraphicsImageRenderer(size: size, format: format).image { context in
            let gradient = CGGradient(colorsSpace: nil, colors: [UIColor.systemOrange.cgColor, UIColor.systemPink.cgColor] as CFArray, locations: [0, 1])!
            context.cgContext.addEllipse(in: CGRect(origin: .zero, size: size).insetBy(dx: 8, dy: 8))
            context.cgContext.clip()
            context.cgContext.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: size.width, y: size.height), options: [])
        }
        let small = UIGraphicsImageRenderer(size: CGSize(width: 32, height: 32), format: format).image { _ in image.draw(in: CGRect(x: 0, y: 0, width: 32, height: 32)) }
        var rgba = [UInt8](repeating: 0, count: 32 * 32 * 4)
        let context = CGContext(data: &rgba, width: 32, height: 32, bitsPerComponent: 8, bytesPerRow: 128, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        context.draw(small.cgImage!, in: CGRect(x: 0, y: 0, width: 32, height: 32))
        // Unpremultiplied, as ThumbHash takes it.
        for i in stride(from: 0, to: rgba.count, by: 4) where rgba[i + 3] > 0 {
            for c in 0..<3 { rgba[i + c] = UInt8(min(255, Int(rgba[i + c]) * 255 / Int(rgba[i + 3]))) }
        }
        return (image.pngData() ?? Data(), ThumbHash.encodeBase64(width: 32, height: 32, rgba: rgba) ?? "")
    }()
    static var homeCards: String {
        #"""
        {"cards":[
          {"id":"grinder","title":"Compare espresso grinders","text":"A side-by-side table of three grinders under $500: burr size, retention, noise and what reviewers say.","emoji":null,"image":{"url":"/v0/home-cards/images/d1","digest":"d1","mime":"image/png","width":128,"height":128,"thumbhash":"\#(cardImage.thumbhash)"},"action":{"label":"Build grinder comparison"}},
          {"id":"audit","title":"Audit a dependency for risk before you upgrade it","text":"Pick one package and get a short report on its maintainers, open advisories, licence and what changed since your version.","emoji":"🔍","image":null,"action":{"label":"Audit the dependency"}},
          {"id":"standup","title":"Draft today's standup","text":"What changed in your repositories since yesterday, in three lines.","emoji":"📝","image":null,"action":{"label":"Write my standup"}}]}
        """#
    }
    /// `-automata`: Release Captain and Market Scout (`ClusterAutomata`).
    private var stickersOff = false
    private let servesAutomata = ProcessInfo.processInfo.arguments.contains("-automata")
    /// What answers in the server's place first, when anything does: the
    /// waitlist harness's `403 server_waitlisted` while it is on.
    nonisolated(unsafe) static var gate: (@Sendable (String) async -> HTTP1Response?)?

    /// Read fixtures for `-cluster -messaging`: a counted mention, a plain
    /// count, a dot on a private channel, and a DM; #general holds a photo,
    /// a video and a document. #humans, all read, is what a channel's
    /// transcript draws: runs by several people, each a name's colour of
    /// their own, the reader's own short messages and a tall screenshot
    /// sent alone, a picture another person sent alone, an edited message.
    /// "trio" is a DM of three, which names its authors; "olga" one of two,
    /// which doesn't. No remote account or API calls.
    private func messagingPreview(_ path: String) -> String? {
        let root = "/v0/messaging"
        let general = MessagingWire.Channel(id: "general", kind: .channel, name: "general", topic: "Team updates and launch notes",
            visibility: .public, createdBy: "steve", lastSeq: 4, memberCount: 3, version: "preview")
        let design = MessagingWire.Channel(id: "design", kind: .channel, name: "design", visibility: .private, createdBy: "steve", memberCount: 2, version: "preview")
        let launch = MessagingWire.Channel(id: "launch", kind: .channel, name: "launch", topic: "Friday’s release", visibility: .public, createdBy: "olga", lastSeq: 5, memberCount: 3, version: "preview")
        let direct = MessagingWire.Channel(id: "olga", kind: .dm, name: nil, visibility: .private, dmUserIds: ["olga", "steve"], createdBy: "steve", memberCount: 2, version: "preview")
        let humansLast = Self.humansCalls ? 20 : 16
        let humans = MessagingWire.Channel(id: "humans", kind: .channel, name: "humans", visibility: .public, createdBy: "steve", lastSeq: humansLast, memberCount: 4, version: "preview")
        let spec = MessagingWire.Channel(id: "spec", kind: .dm, name: nil, visibility: .private, dmUserIds: ["olga", "steve"], createdBy: "steve", lastSeq: 18, memberCount: 2, version: "preview")
        let seven = MessagingWire.Channel(id: "seven", kind: .channel, name: "colours", visibility: .public, createdBy: "steve", lastSeq: 7, memberCount: 8, version: "preview")
        let specn = MessagingWire.Channel(id: "specn", kind: .channel, name: "names", visibility: .public, createdBy: "steve", lastSeq: 2, memberCount: 3, version: "preview")
        let mine = MessagingWire.Channel(id: "mine", kind: .channel, name: "notes", visibility: .private, createdBy: "steve", lastSeq: 8, memberCount: 1, version: "preview")
        let trio = MessagingWire.Channel(id: "trio", kind: .dm, name: nil, visibility: .private, dmUserIds: ["steve", "olga", "kirill"], createdBy: "steve", lastSeq: 4, memberCount: 3, version: "preview")
        let twin = MessagingWire.Channel(id: "twin", kind: .dm, name: nil, visibility: .private, dmUserIds: ["steve", "olga", "kirill"], createdBy: "steve", lastSeq: 5, memberCount: 3, version: "preview")
        let jump = MessagingWire.Channel(id: "jump", kind: .channel, name: "media", visibility: .public, createdBy: "steve", lastSeq: 24, memberCount: 4, version: "preview")
        let deck = MessagingWire.Channel(id: "deck", kind: .channel, name: "launch-deck", visibility: .public, createdBy: "olga", lastSeq: 3, memberCount: 3, version: "preview")
        // `-agents`: members' @happy agents at work, Olga's still thinking.
        let ask = MessagingWire.Channel(id: "ask", kind: .channel, name: "ask-happy", topic: "Ask your Happy", visibility: .public, createdBy: "steve", lastSeq: 5, memberCount: 3,
                                        version: "preview", agentsWorking: [.init(agentId: "a-olga", ownerUserId: "olga", since: 1_796_413_800_000, replyToId: "askfive")])
        // `-replies`: quotes of every kind and forwarded messages.
        let release = MessagingWire.Channel(id: "release", kind: .channel, name: "release", visibility: .public, createdBy: "steve", lastSeq: 49, memberCount: 3, version: "preview")
        let bakery = MessagingWire.Channel(id: "bakery", kind: .channel, name: "bakery", topic: "What should we bake next?", visibility: .public, createdBy: "sam", memberCount: 1, version: "preview")
        var items: [MessagingWire.JoinedChannel] = [
            .init(channel: general, membership: .init(role: .admin, notify: .mentions), read: .init(readSeq: 1, lastSeq: 4, unread: 3, mentions: 1)),
            .init(channel: design, membership: .init(role: .admin, notify: .mentions), read: .init(readSeq: 0, lastSeq: 0, markedUnread: true)),
            .init(channel: launch, membership: .init(notify: .all), read: .init(readSeq: 1, lastSeq: 5, unread: 4)),
            .init(channel: direct, membership: .init(notify: .all), read: .init(readSeq: 0, lastSeq: 0)),
            .init(channel: humans, membership: .init(notify: .all), read: .init(readSeq: humansLast, lastSeq: humansLast)),
            .init(channel: trio, membership: .init(notify: .all), read: .init(readSeq: 4, lastSeq: 4)),
            .init(channel: spec, membership: .init(notify: .all), read: .init(readSeq: 18, lastSeq: 18)),
            .init(channel: seven, membership: .init(notify: .all), read: .init(readSeq: 7, lastSeq: 7)),
            .init(channel: specn, membership: .init(notify: .all), read: .init(readSeq: 2, lastSeq: 2)),
            .init(channel: mine, membership: .init(notify: .all), read: .init(readSeq: 8, lastSeq: 8)),
            .init(channel: jump, membership: .init(notify: .all), read: .init(readSeq: 24, lastSeq: 24)),
            .init(channel: twin, membership: .init(notify: .all), read: .init(readSeq: 5, lastSeq: 5)),
        ] + (ProcessInfo.processInfo.arguments.contains("-artifacts") ? [.init(channel: deck, membership: .init(notify: .all), read: .init(readSeq: 3, lastSeq: 3))] : [])
            + (ProcessInfo.processInfo.arguments.contains("-agents") ? [.init(channel: ask, membership: .init(notify: .all), read: .init(readSeq: 5, lastSeq: 5))] : [])
            + (servesReplies ? [.init(channel: release, membership: .init(notify: .all), read: .init(readSeq: 49, lastSeq: 49))] : [])
            + ClusterStickers.channels
            + ClusterReactions.channels
        items = ClusterEntityIcons.dress(items)
        if servesReplies { items = items.map(Self.previewed) + openedDMs.map { Self.previewed(Self.dm(with: $0)) } }
        let people = #"{"id":"steve","name":"Steve"},{"id":"olga","name":"Olga"},{"id":"sam","name":"Sam"},{"id":"kirill","name":"Kirill Dubovitskiy"},{"id":"ada","name":"Ada Lovelace"},{"id":"noor","name":"Noor Haddad"},{"id":"member1","name":"Ines Ortega"},{"id":"member6","name":"Tomas Berg"},{"id":"member2","name":"Mira Chen"},{"id":"member7","name":"Leo Park"},{"id":"member3","name":"Ana Souza"},{"id":"member0","name":"Raj Patel"},{"id":"member5","name":"Eva Novak"}"#
        func json<T: Encodable>(_ value: T) -> String { String(decoding: (try? JSONEncoder().encode(value)) ?? Data(), as: UTF8.self) }
        switch path {
        case "/v0/members":
            return #"{"members":[{"accountId":"steve","userId":"steve","name":"Steve"},{"accountId":"olga","userId":"olga","name":"Olga"},{"accountId":"sam","userId":"sam","name":"Sam"},{"accountId":"kirill","userId":"kirill","name":"Kirill Dubovitskiy"},{"accountId":"ada","userId":"ada","name":"Ada Lovelace"},{"accountId":"noor","userId":"noor","name":"Noor Haddad"},{"accountId":"member1","userId":"member1","name":"Ines Ortega"},{"accountId":"member6","userId":"member6","name":"Tomas Berg"},{"accountId":"member2","userId":"member2","name":"Mira Chen"},{"accountId":"member7","userId":"member7","name":"Leo Park"},{"accountId":"member3","userId":"member3","name":"Ana Souza"},{"accountId":"member0","userId":"member0","name":"Raj Patel"},{"accountId":"member5","userId":"member5","name":"Eva Novak"}]}"#
        case let path where path.hasPrefix("/v0/users?ids="):
            return #"{"users":[\#(people)]}"#
        case root + "/channels":
            return #"{"channels":\#(json(items)),"cursor":"cursor-1"}"#
        case root + "/channels/browse":
            return #"{"channels":\#(json([bakery]))}"#
        default:
            guard path.hasPrefix(root + "/channels/") else { return nil }
            let parts = path.split(separator: "/")
            guard parts.count >= 4, let item = items.first(where: { $0.id == parts[3] }) else { return nil }
            if parts.count == 4 { return json(item) }
            // The reader's own agent here (`-agents`).
            if parts[4] == "agent" { return item.id == "ask" ? #"{"agentId":"a-steve"}"# : #"{"agentId":null}"# }
            if parts[4] == "members" {
                let members = (["general": ["steve", "olga", "sam"], "humans": ["steve", "kirill", "ada", "noor", "member1"], "trio": ["steve", "olga", "kirill"], "twin": ["steve", "olga", "kirill"]][item.id] ?? ["steve", "olga"])
                    .map { MessagingWire.Member(userId: $0, role: $0 == "steve" ? .admin : .member) }
                return #"{"members":\#(json(members))}"#
            }
            if item.id == "release", parts[4].hasPrefix("messages?") { return releasePage(path) }
            if parts[4].hasPrefix("messages?") {
                let messages: [MessagingWire.Message] = switch item.id {
                case "general": [
                    .init(id: "msgone", channelId: item.id, seq: 1, authorUserId: "steve", text: "I’ve started a checklist for Friday’s launch.", createdAt: 1_796_413_500_000, version: "preview"),
                    .init(id: "msgtwo", channelId: item.id, seq: 2, authorUserId: "olga", text: "Thanks! @Steve, can you review the final screenshots?", mentions: ["steve"], createdAt: 1_796_414_100_000, version: "preview"),
                    .init(id: "msgthree", channelId: item.id, seq: 3, authorUserId: "olga", text: "Here are the hero shot and the walkthrough.",
                          attachments: [Self.previewFile("photo"), Self.previewFile("video")], createdAt: 1_796_414_120_000, version: "preview"),
                    .init(id: "msgfour", channelId: item.id, seq: 4, authorUserId: "sam", text: "And the release checklist.",
                          attachments: [Self.previewFile("document")], createdAt: 1_796_414_180_000, version: "preview"),
                ]
                case "olga": [
                    .init(id: "dmone", channelId: item.id, seq: 1, authorUserId: "olga", text: "Do you have a minute to look at the onboarding copy?", createdAt: 1_796_413_800_000, version: "preview"),
                    .init(id: "dmtwo", channelId: item.id, seq: 2, authorUserId: "steve", text: "Sure, send it over.", createdAt: 1_796_413_860_000, version: "preview"),
                    .init(id: "dmthree", channelId: item.id, seq: 3, authorUserId: "olga", text: "Here it is.", createdAt: 1_796_413_900_000, version: "preview"),
                    .init(id: "dmfour", channelId: item.id, seq: 4, authorUserId: "olga", text: "The second screen is the one I’m not sure about.", createdAt: 1_796_413_930_000, version: "preview"),
                ]
                case "trio": [
                    .init(id: "trioone", channelId: item.id, seq: 1, authorUserId: "olga", text: "Lunch at one?", createdAt: 1_796_413_800_000, version: "preview"),
                    .init(id: "triotwo", channelId: item.id, seq: 2, authorUserId: "kirill", text: "Works for me.", createdAt: 1_796_413_860_000, version: "preview"),
                    .init(id: "triothree", channelId: item.id, seq: 3, authorUserId: "kirill", text: "The place on the corner?", createdAt: 1_796_413_880_000, version: "preview"),
                    .init(id: "triofour", channelId: item.id, seq: 4, authorUserId: "steve", text: "See you there.", createdAt: 1_796_413_990_000, version: "preview"),
                ]
                case "humans": Self.humans(item.id)
                case "deck": Self.deck(item.id)
                case "ask": Self.ask(item.id)
                case "mine": Self.mine(item.id)
                case "stickers", "stickersdm": ClusterStickers.messages(item.id)
                case "reactions": ClusterReactions.messages(item.id, photo: Self.previewFile("photo"))
                case "spec": Self.specimens(item.id)
                case "jump": Self.jumps(item.id) + jumpPosted
                case "twin": ClusterChat.twinTexts.enumerated().map { index, words in
                    .init(id: "twin\(index)", channelId: item.id, seq: index + 1, authorUserId: ClusterChat.twinAuthor(index), text: words,
                          attachments: words.isEmpty ? [Self.previewFile("photo")] : [], createdAt: ClusterChat.twinStart + Double(index) * 30_000, version: "preview")
                }
                case "seven": ["member1", "member6", "member2", "member7", "member3", "member0", "member5"].enumerated().map { index, id in
                    .init(id: "seven\(index)", channelId: item.id, seq: index + 1, authorUserId: id, text: "My name's colour is hue \(MessagingRules.nameHue(id)) of seven.",
                          createdAt: 1_796_413_500_000 + Double(index) * 60_000, version: "preview")
                }
                case "specn": [
                    .init(id: "n1", channelId: item.id, seq: 1, authorUserId: "olga", text: "HELLO", createdAt: 1_796_413_500_000, version: "preview"),
                    .init(id: "n2", channelId: item.id, seq: 2, authorUserId: "kirill", text: "gypsy jumped over the hill and kept walking", createdAt: 1_796_413_800_000, version: "preview"),
                ]
                default: []
                }
                return #"{"messages":\#(json(messages)),"nextBeforeSeq":null,"nextAfterSeq":null,"cursor":"cursor-1"}"#
            }
            return nil
        }
    }

    /// #launch-deck (`-artifacts`): what a person's message names, as the
    /// report showed it: an artifact's tag alone (which the phone once
    /// drew as its raw words), one after words, and a server web link to
    /// another; each closes its bubble with the artifact's card.
    private static func deck(_ channelId: String) -> [MessagingWire.Message] {
        let start: Double = 1_796_413_500_000
        return [
            .init(id: "deckone", channelId: channelId, seq: 1, authorUserId: "olga", text: "Here’s the desk scene for the launch page:\n<happy-artifact id=\"\(ClusterServer.modelArtifact)\"/>",
                  createdAt: start, version: "preview"),
            .init(id: "decktwo", channelId: channelId, seq: 2, authorUserId: "sam", text: "And the notes: https://acme.happybases.com/artifacts/\(ClusterServer.notesArtifact)",
                  createdAt: start + 60_000, version: "preview"),
            .init(id: "deckthree", channelId: channelId, seq: 3, authorUserId: "steve", text: "<happy-artifact id=\"\(ClusterServer.modelArtifact)\"/>",
                  createdAt: start + 120_000, version: "preview"),
        ]
    }

    /// #ask-happy (`-agents`): Olga summons her Happy, which answers her in
    /// Markdown with a quote of her question; the reader summons theirs, which
    /// answers with a picture, a Gen UI card, the launch notes and a Space;
    /// Olga asks again and her Happy is still thinking.
    private static func ask(_ channelId: String) -> [MessagingWire.Message] {
        let start: Double = 1_796_413_500_000
        let card = #"{"genuiRender":1,"compiler":"harness","fallback":"Sign-ups this week.","root":"card","elements":{"card":{"type":"box","props":{"role":"card","gap":"blocks"},"children":["title","pic","note","more"]},"title":{"type":"text","props":{"role":"title","spans":[{"text":"Sign-ups this week"}]}},"pic":{"type":"image","props":{"file":"media/0","width":800,"height":500,"thumbhash":"1QcSHQRnh493V4dIh4eXh1h4kJUI","alt":"Sign-ups by day"}},"note":{"type":"text","props":{"spans":[{"text":"412 new teams, up 18% on last week."}]}},"more":{"type":"button","props":{"label":"Break it down by plan","variant":"secondary","action":{"type":"message","text":"Break it down by plan"}}}}}"#
        let document = (try? JSONDecoder().decode(JSONValue.self, from: Data(card.utf8))) ?? .null
        return [
            .init(id: "askone", channelId: channelId, seq: 1, authorUserId: "olga", text: "@happy what did we ship last week?", createdAt: start, version: "preview", summonsHappy: true),
            .init(id: "asktwo", channelId: channelId, seq: 2, authorUserId: "olga", kind: .agent,
                  text: "**Last week** the team shipped:\n\n- Calls in channels, with recordings\n- Read receipts in DMs\n- The new composer, with `@` mentions",
                  createdAt: start + 40_000, version: "preview", agent: .init(agentId: "a-olga", ownerUserId: "olga"), replyToId: "askone"),
            .init(id: "askthree", channelId: channelId, seq: 3, authorUserId: "steve", text: "@Happy chart this week’s sign-ups and share the launch notes", createdAt: start + 120_000,
                  version: "preview", summonsHappy: true),
            .init(id: "askfour", channelId: channelId, seq: 4, authorUserId: "steve", kind: .agent, text: "Here’s this week, and the notes for Friday:",
                  attachments: [previewFile("photo")], createdAt: start + 180_000, version: "preview", agent: .init(agentId: "a-steve", ownerUserId: "steve"), replyToId: "askthree",
                  embeds: [.genui(document: document, media: [.init(index: 0, digest: "sha256:chart", width: 800, height: 500)]),
                           .artifact(id: ClusterServer.notesArtifact, version: nil, title: "Launch notes", artifactKind: "markdown"),
                           .space(id: "space-board", title: "Launch board")]),
            .init(id: "askfive", channelId: channelId, seq: 5, authorUserId: "olga", text: "Thanks! @happy and what’s planned for next week?", createdAt: start + 240_000,
                  version: "preview", summonsHappy: true),
        ]
    }

    /// The DMs made from the chat picker (`-replies`), by whom they are with.
    private var openedDMs: [String] = []
    /// What the app said was visited (`-sidebar`), in order.
    private(set) var visits: [String] = []

    private static func dm(with userId: String) -> MessagingWire.JoinedChannel {
        .init(channel: .init(id: "dm-\(userId)", kind: .dm, name: nil, visibility: .private, dmUserIds: ["steve", userId].sorted(), createdBy: "steve", memberCount: 2, version: "preview"),
              membership: .init(notify: .all), read: .init(readSeq: 0, lastSeq: 0))
    }

    /// `joined` with its last message, as the list carries it (`-replies`):
    /// one of every kind, from a moment to weeks ago, and #colours' unknown.
    private static func previewed(_ joined: MessagingWire.JoinedChannel) -> MessagingWire.JoinedChannel {
        var joined = joined
        let now = Date().timeIntervalSince1970 * 1000, minute = 60_000.0, day = 1440 * minute
        func last(_ author: String, _ text: String, _ ago: Double, kind: MessagingWire.Message.Kind = .user, files: [MessagingWire.File] = [], status: MessagingWire.Message.Status = .active) {
            joined.lastMessage = .init(id: "last-\(joined.id)", channelId: joined.id, seq: joined.channel.lastSeq, authorUserId: author, kind: kind, text: text, attachments: files, status: status,
                                       createdAt: now - ago, version: "preview", agent: kind == .agent ? .init(agentId: "a-olga", ownerUserId: "olga") : nil)
            joined.channel.lastMessageAt = now - ago
        }
        switch joined.id {
        case "general": last("sam", "Lunch is here, come and get it while it is still warm", 2 * minute)
        case "launch": last("olga", "**Done.** The notes are in the vault.", 14 * minute, kind: .agent)
        case "olga": last("olga", "See you at three", 40 * minute)
        case "spec": last("steve", "", 1.2 * day, files: [previewFile("photo")])
        case "humans": last("ada", "", 1.4 * day, status: .deleted)
        case "trio": last("kirill", "I can take that one.", 3 * day)
        case "names": last("noor", "Both work for me", 5 * day)
        case "mine": last("steve", "Buy a new kettle", 20 * day)
        case "jump": last("sam", "", 30 * day, files: [previewFile("video")])
        case "twin": last("olga", "Looks good to me, ship it.", 40 * day)
        case "release": last("steve", "See you at the demo.", 3 * minute)
        default: break
        }
        return joined
    }

    /// The sidebar the server lays out (`-sidebar`): a channel, a DM and a
    /// bot pinned (`-pinsicons`: four channels more, as an icons widget), then channels, DMs and a task; the rest stays hidden.
    /// With `-quests`, the quest an agent just made for Steve, as
    /// happy-cluster raises it: first in the recents under the channels on
    /// top. `visited`: what was visited since (`POST /v0/sidebar/entries/open`
    /// without a space), each on top of the recents where it stood nowhere.
    private static func sidebar(visited: [String] = []) -> String {
        func entry(_ item: String, _ widget: String?, _ key: String) -> String { #"{"spaceId":"home","item":"\#(item)","widgetId":\#(widget.map { "\"\($0)\"" } ?? "null"),"orderKey":"\#(key)"}"# }
        // `-pinsicons`: the pins as an icons widget, with #launch, #humans and #colours.
        let icons = ProcessInfo.processInfo.arguments.contains("-pinsicons")
        // With `-iconavatars`, #media (in its custom icon) stands in for #seven.
        let fourth = ProcessInfo.processInfo.arguments.contains("-iconavatars") ? "channel:jump" : "channel:seven"
        let pinned = icons ? ["channel:general", "channel:launch", "channel:humans", fourth, "bot:helper", "channel:olga"] : ["channel:general", "bot:helper", "channel:olga"]
        let made = (ClusterWidgets.served ? ClusterWidgets.items : []) + (ClusterServerDocuments.served ? ClusterServerDocuments.items : []) + (placesItems ? placedItems : [])
        // With quests, the server places `nav:quests` too, the Quests page.
        // `-folders`: the folders under #release, what they hold standing nowhere else.
        let folders = ClusterSidebarFolders.served ? ClusterSidebarFolders.items : []
        let folded = ClusterSidebarFolders.served ? ClusterSidebarFolders.held : []
        let listed = ["channel:release"] + folders + (ClusterQuests.served ? ["nav:quests"] : []) + made + ["task:t1", "channel:launch", "bot:cos", "channel:spec", "channel:humans", "channel:trio", "channel:seven", "channel:design"].filter { !folded.contains($0) }
        let recent = ClusterWidgetLife.moved((visited.reversed().filter { !listed.contains($0) && !pinned.contains($0) } + listed).filter { !pinned.contains($0) })
        // `-pinsavatars`: the bots as large avatars, above the pins.
        let avatars = ProcessInfo.processInfo.arguments.contains("-pinsavatars")
        let large = avatars ? ["bot:helper", "bot:cos"] : []
        let pins = pinned.filter { !large.contains($0) }
        let entries = zip(large, "ab").map { entry($0, "bots", String($1)) } + zip(pins, "abcdef").map { entry($0, "pins", String($1)) }
            + recent.filter { !large.contains($0) }.enumerated().map { entry($1, nil, String(format: "r%03d", $0)) }
        let hidden = ["channel:specn", "channel:mine", "channel:jump", "channel:twin", "bot:notes"].filter { !pinned.contains($0) && !visited.contains($0) }.map { #"{"spaceId":"home","item":"\#($0)"}"# }
        let widgets = (avatars ? [#"{"id":"bots","kind":"avatars","orderKey":"0"}"#] : []) + [#"{"id":"pins","kind":"\#(icons ? "icons" : "list")","orderKey":"a"}"#]
        return #"{"revision":\#(1 + visited.count + ClusterSidebarFolders.changes + ClusterWidgetLife.moves.count),"spaces":[{"id":"home","name":"Home","orderKey":"a","widgets":[\#(widgets.joined(separator: ","))]}],"entries":[\#(entries.joined(separator: ","))],"hidden":[\#(hidden.joined(separator: ","))],"splits":[],"folders":\#(ClusterSidebarFolders.served ? ClusterSidebarFolders.json : "[]")}"#
    }
    /// Agent conversations take forwards too (`-agentforwards`, `ClusterAgentForwards`).
    private nonisolated var servesAgentForwards: Bool { ProcessInfo.processInfo.arguments.contains("-agentforwards") }
    private nonisolated var servesSidebar: Bool { ProcessInfo.processInfo.arguments.contains("-sidebar") }
    /// `-placeditems`: the sidebar holds what visits put there beyond the
    /// usual kinds: an artifact, a helper's conversation, the Files vault,
    /// the Inbox and the Spaces catalog; and one artifact that can't be read.
    private static var placesItems: Bool { ProcessInfo.processInfo.arguments.contains("-placeditems") }
    private static let placedItems = ["artifact:\(notesArtifact)", "agent:helper-venue", "vault:files", "nav:inbox", "nav:spaces", "artifact:gone"]

    /// The server takes replies and forwards (`-replies`).
    private nonisolated var servesReplies: Bool { ProcessInfo.processInfo.arguments.contains("-replies") }
    /// What was posted in #release, and the chats that refused a forward
    /// once (`-refuseforward launch`), so sending again reaches them.
    private var releasePosted: [MessagingWire.Message] = []
    private var agentForwards = ClusterAgentForwards()
    private var postedSeq = 99
    private func nextSeq() -> Int { postedSeq += 1; return postedSeq }
    private var refusedForwards: Set<String> = []

    /// #release (`-replies`), its newest page: a reply to a message here, to
    /// one far up (beside the page, not in it), to a deleted one, to a
    /// picture, and a picture sent in reply; a person's message forwarded
    /// from #general, and Happy's, from a task the reader can open and from
    /// one they can't.
    private static func releaseNewest(_ channelId: String) -> [MessagingWire.Message] {
        let start: Double = 1_796_413_500_000
        func at(_ seq: Int) -> Double { start + Double(seq) * 60_000 }
        func happy(_ task: String) -> MessagingWire.Message.ForwardedFrom {
            .init(authorUserId: "olga", agent: .init(agentId: "a-olga", ownerUserId: "olga"), createdAt: at(1), origin: .task(agentId: task, messageId: "m1"))
        }
        let notes = MessagingWire.Message.Embed.artifact(id: ClusterServer.notesArtifact, version: nil, title: "Launch notes", artifactKind: "markdown")
        return [
            .init(id: "rel40", channelId: channelId, seq: 40, authorUserId: "olga", text: "Is the build out yet?", createdAt: at(40), version: "preview"),
            .init(id: "rel41", channelId: channelId, seq: 41, authorUserId: "steve", text: "Yes, since noon.", createdAt: at(41), version: "preview", replyToId: "rel40"),
            .init(id: "rel42", channelId: channelId, seq: 42, authorUserId: "kirill", text: "I can take that one.", createdAt: at(42), version: "preview", replyToId: "rel3"),
            .init(id: "rel43", channelId: channelId, seq: 43, authorUserId: "olga", text: "Never mind, found it.", createdAt: at(43), version: "preview", replyToId: "rel4"),
            .init(id: "rel44", channelId: channelId, seq: 44, authorUserId: "steve", text: "The orange one, please.", createdAt: at(44), version: "preview", replyToId: "rel5"),
            .init(id: "rel45", channelId: channelId, seq: 45, authorUserId: "olga", text: "", attachments: [previewFile("photo")], createdAt: at(45), version: "preview", replyToId: "rel44"),
            .init(id: "rel46", channelId: channelId, seq: 46, authorUserId: "kirill", text: "And the release checklist.", createdAt: at(46), version: "preview",
                  forwardedFrom: .init(authorUserId: "sam", createdAt: at(1), channelId: "general", messageId: "msgfour",
                                       origin: .channel(channelId: "general", messageId: "msgfour"))),
            .init(id: "rel47", channelId: channelId, seq: 47, authorUserId: "olga", text: "**Shipped** last week:\n\n- Calls in channels\n- Read receipts", createdAt: at(47), version: "preview",
                  embeds: [notes], forwardedFrom: happy("t1-agent")),
            .init(id: "rel48", channelId: channelId, seq: 48, authorUserId: "steve", text: "Next week: **replies** and *forwards*.", createdAt: at(48), version: "preview", forwardedFrom: happy("private-task")),
            .init(id: "rel49", channelId: channelId, seq: 49, authorUserId: "steve", text: "See you at the demo.", createdAt: at(49), version: "preview",
                  forwardedFrom: .init(authorUserId: "ada", createdAt: at(2))),
        ]
    }

    private static func releaseOlder(_ channelId: String) -> [MessagingWire.Message] {
        let start: Double = 1_796_413_500_000
        return (1...39).map { seq in
            let text = switch seq {
            case 3: "Who can write the release notes for Friday?"
            case 4, 5: ""
            default: "Message \(seq), long ago."
            }
            return .init(id: "rel\(seq)", channelId: channelId, seq: seq, authorUserId: ["olga", "kirill", "steve"][seq % 3], text: text, attachments: seq == 5 ? [previewFile("photo")] : [],
                         status: seq == 4 ? .deleted : .active, createdAt: start + Double(seq) * 60_000, version: "preview")
        }
    }

    /// The page a request asks for: the newest ten, those before, or the
    /// ones around a message; what they answer that isn't in it beside.
    private func releasePage(_ path: String) -> String {
        let asked = Dictionary((path.split(separator: "?").last ?? "").split(separator: "&").compactMap { pair -> (String, String)? in
            let parts = pair.split(separator: "=").map(String.init)
            return parts.count == 2 ? (parts[0], parts[1]) : nil
        }, uniquingKeysWith: { first, _ in first })
        let all = Self.releaseOlder("release") + Self.releaseNewest("release") + releasePosted
        var page = all.filter { $0.seq >= 40 }
        if let before = asked["beforeSeq"].flatMap(Int.init) { page = Array(all.filter { $0.seq < before }.suffix(20)) }
        if let after = asked["afterSeq"].flatMap(Int.init) { page = Array(all.filter { $0.seq > after }.prefix(20)) }
        if let around = asked["aroundId"].flatMap({ id in all.firstIndex { $0.id == id } }) { page = Array(all[max(0, around - 10)..<min(all.count, around + 11)]) }
        let held = Set(page.map(\.id))
        let beside = all.filter { message in !held.contains(message.id) && page.contains { $0.replyToId == message.id } }
        func json<T: Encodable>(_ value: T) -> String { String(decoding: (try? JSONEncoder().encode(value)) ?? Data(), as: UTF8.self) }
        let before = page.first.flatMap { $0.seq > 1 ? "\($0.seq)" : nil } ?? "null"
        let after = page.last.flatMap { last in last.id == all.last?.id ? nil : "\(last.seq)" } ?? "null"
        return #"{"messages":\#(json(page)),"referencedMessages":\#(json(beside)),"nextBeforeSeq":\#(before),"nextAfterSeq":\#(after),"cursor":"cursor-1"}"#
    }

    /// A reply or a forward posted anywhere (`-replies`), as the contract answers one.
    private func repliesPost(_ channelId: String, _ sent: JSONValue?) -> (status: Int, body: String) {
        let all = Self.releaseOlder("release") + Self.releaseNewest("release") + releasePosted + ClusterStickers.messages("stickers") + ClusterStickers.messages("stickersdm")
        func refuse(_ status: Int, _ code: String) -> (Int, String) { (status, #"{"code":"\#(code)","error":"\#(code)"}"#) }
        var message = MessagingWire.Message(id: sent?["id"]?.stringValue ?? ClientID.make(), channelId: channelId, seq: channelId == "release" ? 50 + releasePosted.count : nextSeq(), authorUserId: "steve",
                                            text: sent?["text"]?.stringValue ?? "", createdAt: Date().timeIntervalSince1970 * 1000, version: "preview")
        var beside: [MessagingWire.Message] = []
        if let target = sent?["replyToId"]?.stringValue {
            // `-replygone`: what it answers was deleted a moment ago.
            if ProcessInfo.processInfo.arguments.contains("-replygone") { return refuse(409, "reply_deleted") }
            guard let original = all.first(where: { $0.id == target }) else { return refuse(400, "bad_request") }
            guard original.status == .active else { return refuse(409, "reply_deleted") }
            message.replyToId = target
            beside = [original]
        }
        if let source = sent?["forward"] {
            let arguments = ProcessInfo.processInfo.arguments
            if let index = arguments.firstIndex(of: "-refuseforward"), arguments.indices.contains(index + 1), arguments[index + 1] == channelId, refusedForwards.insert(channelId).inserted {
                return refuse(403, "forbidden")
            }
            guard let original = ClusterAgentForwards.source(source) ?? all.first(where: { $0.id == source["messageId"]?.stringValue }) else { return refuse(404, "not_found") }
            guard original.status == .active else { return refuse(409, "deleted") }
            message.text = original.text
            message.attachments = original.attachments
            message.embeds = original.embeds
            message.forwardedFrom = original.forwardedFrom ?? .init(authorUserId: original.authorUserId, agent: original.agent, createdAt: original.createdAt, channelId: original.channelId, messageId: original.id)
        }
        if channelId == "release" { releasePosted.append(message) }
        func json<T: Encodable>(_ value: T) -> String { String(decoding: (try? JSONEncoder().encode(value)) ?? Data(), as: UTF8.self) }
        return (201, #"{"message":\#(json(message)),"referencedMessages":\#(json(beside))}"#)
    }

    /// The artifacts #launch-deck names: a 3D model (`model-fixture.glb`,
    /// `scripts/generate-model-fixture.py`) and a Markdown note.
    static let modelArtifact = "j4ukyc8hqtgxcmek239z8zjk"
    static let notesArtifact = "notesbrief01"

    private func artifactPreview(_ path: String, headers: [String: String]) -> HTTP1Response? {
        /// The whole of `bytes`, or the part a `Range` header asks for.
        func ranged(_ bytes: Data, type: String) -> HTTP1Response {
            guard let range = headers.first(where: { $0.key.lowercased() == "range" })?.value, range.hasPrefix("bytes=") else {
                return HTTP1Response(status: 200, headers: ["content-type": type, "content-length": "\(bytes.count)"], body: bytes)
            }
            let bounds = range.dropFirst(6).split(separator: "-", omittingEmptySubsequences: false)
            let start = min(Int(bounds.first ?? "") ?? 0, max(0, bytes.count - 1))
            let end = min(bounds.count > 1 ? Int(bounds[1]) ?? bytes.count - 1 : bytes.count - 1, bytes.count - 1)
            return HTTP1Response(status: 206, headers: ["content-type": type, "content-range": "bytes \(start)-\(end)/\(bytes.count)"], body: bytes.subdata(in: start..<(end + 1)))
        }
        func json(_ text: String) -> HTTP1Response { HTTP1Response(status: 200, headers: ["content-type": "application/json"], body: Data(text.utf8)) }
        let model = Bundle.main.url(forResource: "model-fixture", withExtension: "glb").flatMap { try? Data(contentsOf: $0) } ?? Data()
        let notes = "# Launch notes\n\nThe desk scene is the hero of the launch page. Turn it, light it, and save it from the share menu."
        let modelFile = #"{"path":"desk-scene.glb","mimeType":"model/gltf-binary","size":\#(model.count)}"#
        let notesFile = #"{"path":"notes.md","mimeType":"text/markdown","size":\#(notes.utf8.count)}"#
        switch path {
        case "/v0/artifacts/\(Self.modelArtifact)":
            return json(#"{"artifact":{"id":"\#(Self.modelArtifact)","type":"file","title":"Desk scene","status":"active","latestVersion":1,"entry":\#(modelFile)}}"#)
        case "/v0/artifacts/\(Self.modelArtifact)/versions/latest", "/v0/artifacts/\(Self.modelArtifact)/versions/1":
            return json(#"{"version":{"artifactId":"\#(Self.modelArtifact)","number":1,"title":"Desk scene","entry":\#(modelFile),"files":[\#(modelFile),\#(notesFile)]}}"#)
        case "/v0/artifacts/\(Self.modelArtifact)/versions/1/files/desk-scene.glb":
            return ranged(model, type: "model/gltf-binary")
        case "/v0/artifacts/\(Self.modelArtifact)/versions/1/files/notes.md", "/v0/artifacts/\(Self.notesArtifact)/versions/1/files/notes.md":
            return ranged(Data(notes.utf8), type: "text/markdown")
        case "/v0/artifacts/\(Self.notesArtifact)":
            return json(#"{"artifact":{"id":"\#(Self.notesArtifact)","type":"markdown","title":"Launch notes","status":"active","latestVersion":1,"entry":\#(notesFile)}}"#)
        case "/v0/artifacts/\(Self.notesArtifact)/versions/latest", "/v0/artifacts/\(Self.notesArtifact)/versions/1":
            return json(#"{"version":{"artifactId":"\#(Self.notesArtifact)","number":1,"title":"Launch notes","entry":\#(notesFile),"files":[\#(notesFile)]}}"#)
        default:
            return nil
        }
    }

    /// #humans, as the person's phone showed it: a run of three by one
    /// person the day before, the reader's own two short messages and a
    /// screenshot sent alone, another person's picture sent alone and the
    /// edited line after it, and a long message by one more voice. Service
    /// lines: the owner joining first; then someone joining (their live
    /// name over the server's words) and writing, someone the phone
    /// doesn't know leaving (the server's words), and a generic one.
    private static let humansCalls = ProcessInfo.processInfo.arguments.contains("-calls")

    private static func humans(_ channelId: String) -> [MessagingWire.Message] {
        let start: Double = 1_796_413_500_000
        func at(_ minutes: Double) -> Double { start + minutes * 60_000 }
        func service(_ seq: Int, _ type: String, _ userId: String?, _ text: String, at time: Double) -> MessagingWire.Message {
            .init(id: "hservice\(seq)", channelId: channelId, seq: seq, authorUserId: userId ?? "system", kind: .service, service: .init(type: type, userId: userId),
                  text: text, createdAt: time, version: "preview")
        }
        func call(_ seq: Int, _ callId: String, by author: String, at time: Double) -> MessagingWire.Message {
            .init(id: "hcall\(seq)", channelId: channelId, seq: seq, authorUserId: author, kind: .call, text: "Voice call", createdAt: time, version: "preview",
                  call: .init(callId: callId))
        }
        return [
            service(0, "member.joined", "steve", "Steve joined the server.", at: at(-1441)),
            .init(id: "hone", channelId: channelId, seq: 1, authorUserId: "kirill", text: "Morning! Did the TestFlight build go out?", createdAt: at(-1440), version: "preview"),
            .init(id: "htwo", channelId: channelId, seq: 2, authorUserId: "kirill", text: "I can take the release notes if nobody has.", createdAt: at(-1439), version: "preview"),
            .init(id: "hthree", channelId: channelId, seq: 3, authorUserId: "kirill", text: "Screenshots are in the shared folder.", createdAt: at(-1438), version: "preview"),
            .init(id: "hfour", channelId: channelId, seq: 4, authorUserId: "steve", text: "yo!", createdAt: at(10), version: "preview"),
            .init(id: "hfive", channelId: channelId, seq: 5, authorUserId: "steve", text: "yo from a phone", createdAt: at(10.5), version: "preview"),
            .init(id: "hsix", channelId: channelId, seq: 6, authorUserId: "steve", text: "", attachments: [previewFile("tall")], createdAt: at(11), version: "preview"),
            .init(id: "hseven", channelId: channelId, seq: 7, authorUserId: "ada", text: "", attachments: [previewFile("photo")], createdAt: at(20), version: "preview"),
            .init(id: "height", channelId: channelId, seq: 8, authorUserId: "ada", text: "That’s the header on an iPad.", createdAt: at(20.5), editedAt: at(21), version: "preview"),
            .init(id: "hnine", channelId: channelId, seq: 9, authorUserId: "noor", text: "Looks right to me. The bubbles line up on both sides now, the photos are rounded like the rest, and the day stays at the top while you scroll. @Steve, ship it?", mentions: ["steve"], createdAt: at(30), version: "preview"),
            .init(id: "hten", channelId: channelId, seq: 10, authorUserId: "steve", text: "Shipping after lunch. @Noor Haddad will check the notes.", mentions: ["noor"], createdAt: at(31), version: "preview"),
            .init(id: "heleven", channelId: channelId, seq: 11, authorUserId: "kirill", text: "", attachments: [previewFile("strip")], createdAt: at(40), version: "preview"),
            .init(id: "htwelve", channelId: channelId, seq: 12, authorUserId: "kirill", text: "👍", createdAt: at(40.5), version: "preview"),
            service(13, "member.joined", "member1", "Ines joined the server.", at: at(45)),
            .init(id: "hfourteen", channelId: channelId, seq: 14, authorUserId: "member1", text: "Hi all, glad to be here!", createdAt: at(45.5), version: "preview"),
            service(15, "member.left", "jordan", "Jordan Lee left the server.", at: at(50)),
            service(16, "server.renamed", nil, "The server is now called Happy Team.", at: at(51)),
        ] + (humansCalls ? [
            // `-calls`: each call where its message is; `call-gone` the server no longer has.
            call(17, "call-ran", by: "steve", at: at(52)), call(18, "call-missed", by: "olga", at: at(53)),
            call(19, "call-gone", by: "kirill", at: at(54)), call(20, "call-live", by: "olga", at: at(55)),
        ] : [])
    }

    /// A DM whose every message is a bubble alone, theirs then the
    /// reader's: the padding specimens.
    private static let specimenTexts = ["Ok", "hello", "gypsy jumped", "HELLO", "Two lines: this message wraps onto a second line here",
        "Five lines: the quick brown fox jumps over the lazy dog, then it does that again and again until the message is long enough to wrap five times over",
        "🎉", "edited", "The time does not fit after the last line here ok"]
    private static func specimens(_ channelId: String) -> [MessagingWire.Message] {
        let start: Double = 1_796_413_500_000
        return specimenTexts.reversed().enumerated().flatMap { index, text in
            ["olga", "steve"].enumerated().map { side, author -> MessagingWire.Message in
                let seq = index * 2 + side + 1
                return .init(id: "spec\(index)\(author == "steve" ? "own" : "in")", channelId: channelId, seq: seq, authorUserId: author, text: text,
                             createdAt: start + Double(seq) * 60_000, editedAt: text == "edited" ? start + Double(seq + 1) * 60_000 : nil, version: "preview")
            }
        }
    }

    /// #notes: the reader's own run, short to long, a photo and a file
    /// among them, which all end on one line.
    private static func mine(_ channelId: String) -> [MessagingWire.Message] {
        let start: Double = 1_796_413_500_000
        func at(_ minutes: Double) -> Double { start + minutes * 60_000 }
        let texts = ["ok", "Sounds good, thanks!", "I moved the launch review to Thursday so everyone can make it.", "", "",
                     "Notes for Friday:\n- ship the iOS build\n- update the changelog\n- tell support", "🎉",
                     "The release notes are ready, please read them before lunch today"]
        return texts.enumerated().map { index, text in
            let files = index == 3 ? [previewFile("photo")] : index == 4 ? [previewFile("document")] : []
            return .init(id: "mine\(index)", channelId: channelId, seq: index + 1, authorUserId: "steve", text: text, attachments: files,
                         createdAt: at(Double(index) / 2), editedAt: index == 2 ? at(2) : nil, version: "preview")
        }
    }

    /// #media (`channel:jump`): every shape of tile, between enough words
    /// to scroll: a portrait photo, a landscape one, a phone's recording
    /// held upright, three photos together, and a photo and a recording
    /// sent before the server measured them (no size, no thumbhash).
    private static func jumps(_ channelId: String) -> [MessagingWire.Message] {
        let start: Double = 1_796_413_500_000
        let people = ["olga", "kirill", "ada", "noor"]
        let files: [Int: [MessagingWire.File]] = [
            2: [jumpFile("jportrait")], 6: [jumpFile("jland")], 10: [jumpFile("jvideo")],
            14: [jumpFile("jportrait"), jumpFile("jland"), jumpFile("jsquare")], 18: [jumpFile("jlegacy")], 20: [jumpFile("jlegacyvideo")], 22: [jumpFile("jland")],
        ]
        return (1...24).map { seq in
            let attached = files[seq] ?? []
            return .init(id: "jump\(seq)", channelId: channelId, seq: seq, authorUserId: people[(seq / 2) % people.count],
                         text: attached.isEmpty ? "Message \(seq): words between the pictures, so the transcript scrolls." : "",
                         attachments: attached, createdAt: start + Double(seq) * 60_000, version: "preview")
        }
    }

    /// The pictures #media's files are, by digest: their size, and the
    /// bytes the slow loader serves.
    nonisolated static let jumpPictures: [String: (size: CGSize, colors: [UIColor])] = [
        "jportrait": (CGSize(width: 540, height: 720), [.systemRed, .systemOrange]),
        "jland": (CGSize(width: 800, height: 450), [.systemBlue, .systemCyan]),
        "jsquare": (CGSize(width: 600, height: 600), [.systemGreen, .systemYellow]),
        "jvideo": (CGSize(width: 540, height: 960), [.systemIndigo, .systemPurple]),
        // Not 4:3, so a box that took its shape on load would show it.
        "jlegacy": (CGSize(width: 500, height: 900), [.systemBrown, .systemGray]),
        "jlegacyvideo": (CGSize(width: 500, height: 900), [.systemGray, .systemBrown]),
    ]

    /// Each one's thumbhash, as the server would make it.
    nonisolated static let jumpHashes: [String: String] = jumpPictures.compactMapValues { picture in
        guard let bytes = ClusterServer.picture(size: picture.size, colors: picture.colors) else { return nil }
        let url = TestScratch.directory.appendingPathComponent("hash-\(ClientID.make()).png")
        try? bytes.write(to: url)
        defer { try? FileManager.default.removeItem(at: url) }
        return MessagingDraftMedia.thumbhash(url)
    }

    private static func jumpFile(_ kind: String) -> MessagingWire.File {
        let size = jumpPictures[kind]?.size ?? .zero
        let variant = MessagingWire.Variant(digest: "sha256:\(kind)-preview", mime: "image/png", width: Int(size.width), height: Int(size.height), size: 40_000, thumbhash: jumpHashes[kind])
        switch kind {
        case "jvideo":
            // A phone's recording: stored landscape, turned upright by its
            // transform; the server states the upright size.
            return .init(digest: "sha256:jvideo", name: "IMG_0042.MOV", mime: "video/quicktime", size: 8_200_000, kind: .video,
                         video: .init(width: 1080, height: 1920, durationMs: 15_000, codec: "h264", hasAudio: true, poster: variant))
        case "jlegacyvideo":
            return .init(digest: "sha256:jlegacyvideo", name: "old.mov", mime: "video/quicktime", size: 3_000_000, kind: .video)
        case "jlegacy":
            return .init(digest: "sha256:jlegacy", name: "old.png", mime: "image/png", size: 90_000, kind: .photo)
        default:
            return .init(digest: "sha256:\(kind)", name: "\(kind).png", mime: "image/png", size: 300_000, kind: .photo,
                         photo: .init(width: Int(size.width) * 2, height: Int(size.height) * 2, thumbhash: jumpHashes[kind], preview: variant))
        }
    }

    /// The reader's own send in #media, once the upload completes and it is posted.
    private var jumpUploaded: MessagingWire.File?
    private var jumpPosted: [MessagingWire.Message] = []
    /// The photo the harness sends: 1200×900 pixels whose EXIF turns it
    /// upright to 900×1200, as a phone's camera writes one.
    nonisolated static let jumpSent = TestScratch.directory.appendingPathComponent("jump-sent.jpg")

    nonisolated static func writeJumpSent() -> Int {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let size = CGSize(width: 1200, height: 900)
        let image = UIGraphicsImageRenderer(size: size, format: format).image { context in
            let gradient = CGGradient(colorsSpace: nil, colors: [UIColor.systemPink.cgColor, UIColor.systemTeal.cgColor] as CFArray, locations: [0, 1])!
            context.cgContext.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: size.width, y: 0), options: [])
        }
        guard let cg = image.cgImage,
              let destination = CGImageDestinationCreateWithURL(jumpSent as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else { return 0 }
        CGImageDestinationAddImage(destination, cg, [kCGImagePropertyOrientation: 6] as CFDictionary)
        CGImageDestinationFinalize(destination)
        return (try? jumpSent.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
    }

    /// #media's upload: six seconds on its way, then whole, described as
    /// the server describes a photo: its upright size and its thumbhash.
    private func jumpUpload(_ path: String) async -> String {
        try? await Task.sleep(for: .seconds(6))
        let digest = path.split(separator: "/").last.map { String($0.split(separator: "?")[0]).removingPercentEncoding ?? "" } ?? ""
        let size = MessagingDraftMedia.pixels(Self.jumpSent) ?? (0, 0)
        let hash = MessagingDraftMedia.thumbhash(Self.jumpSent)
        let bytes = (try? Self.jumpSent.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        let file = MessagingWire.File(digest: digest, name: "IMG_0001.jpg", mime: "image/jpeg", size: bytes, kind: .photo,
                                      photo: .init(width: size.width, height: size.height, thumbhash: hash,
                                                   preview: .init(digest: digest + "-preview", mime: "image/png", width: size.width / 2, height: size.height / 2, size: 30_000, thumbhash: hash)))
        jumpUploaded = file
        return String(decoding: (try? JSONEncoder().encode(["file": file])) ?? Data(), as: UTF8.self)
    }

    private func jumpPost(_ sent: JSONValue?) -> String {
        let message = MessagingWire.Message(id: sent?["id"]?.stringValue ?? ClientID.make(), channelId: "jump", seq: 25 + jumpPosted.count, authorUserId: "steve",
                                            text: sent?["text"]?.stringValue ?? "", attachments: jumpUploaded.map { [$0] } ?? [],
                                            createdAt: Date().timeIntervalSince1970 * 1000, version: "preview")
        jumpPosted.append(message)
        return String(decoding: (try? JSONEncoder().encode(["message": message])) ?? Data(), as: UTF8.self)
    }

    /// #general's attachments as the server describes them.
    static func previewFile(_ kind: String) -> MessagingWire.File {
        switch kind {
        case "photo":
            return .init(digest: "sha256:photo", name: "Hero.png", mime: "image/png", size: 480_000, kind: .photo,
                         photo: .init(width: 1600, height: 1000, thumbhash: nil,
                                      preview: .init(digest: "sha256:photo-preview", mime: "image/png", width: 800, height: 500, size: 60_000, thumbhash: nil)))
        case "tall":
            // A phone's screenshot, sent alone.
            return .init(digest: "sha256:tall", name: "Screenshot.png", mime: "image/png", size: 310_000, kind: .photo,
                         photo: .init(width: 1320, height: 2868, thumbhash: nil,
                                      preview: .init(digest: "sha256:tall-preview", mime: "image/png", width: 660, height: 1434, size: 80_000, thumbhash: nil)))
        case "strip":
            // Taller than a tile gets narrow: it is drawn in the narrowest tile there is.
            return .init(digest: "sha256:strip", name: "Long page.png", mime: "image/png", size: 520_000, kind: .photo,
                         photo: .init(width: 600, height: 2400, thumbhash: nil,
                                      preview: .init(digest: "sha256:strip-preview", mime: "image/png", width: 300, height: 1200, size: 90_000, thumbhash: nil)))
        case "video":
            return .init(digest: "sha256:video", name: "Walkthrough.mp4", mime: "video/mp4", size: 12_400_000, kind: .video,
                         video: .init(width: 1080, height: 1920, durationMs: 42_000, codec: "h264", hasAudio: true,
                                      poster: .init(digest: "sha256:video-poster", mime: "image/png", width: 540, height: 960, size: 40_000, thumbhash: nil)))
        default:
            return .init(digest: "sha256:document", name: "Launch checklist.pdf", mime: "application/pdf", size: 248_000, kind: .document,
                         document: .init(pages: 6))
        }
    }

    /// Happy Calls' routes for `-calls`.
    private func callsPreview(_ method: String, _ path: String) -> HTTP1Response? {
        func json(_ text: String) -> HTTP1Response { HTTP1Response(status: 200, headers: ["content-type": "application/json"], body: Data(text.utf8)) }
        let now = Date().timeIntervalSince1970 * 1000
        let start = (now - 3_600_000).rounded()
        func participant(_ id: String, _ user: String, joined: Double, left: Double?) -> String {
            #"{"participantId":"\#(id)","userId":"\#(user)","broadcast":"calls/x/\#(id)","joinedAt":\#(joined),"leftAt":\#(left.map { "\($0)" } ?? "null"),"connected":\#(left == nil)}"#
        }
        let ran = #"{"id":"call-ran","channelId":"humans","status":"ended","endReason":"hangup","startedBy":"steve","startedAt":\#(start),"answeredAt":\#(start),"endedAt":\#(start + 754_000),"declinedBy":[],"recording":true,"participants":[\#(participant("ios", "steve", joined: start, left: start + 754_000)),\#(participant("p1", "olga", joined: start + 2_000, left: start + 750_000))]}"#
        let missed = #"{"id":"call-missed","channelId":"humans","status":"ended","endReason":"missed","startedBy":"olga","startedAt":\#(start + 1_200_000),"answeredAt":null,"endedAt":\#(start + 1_245_000),"declinedBy":[],"recording":true,"participants":[\#(participant("p9", "olga", joined: start + 1_200_000, left: start + 1_245_000))]}"#
        let live = #"{"id":"call-live","channelId":"humans","status":"active","endReason":null,"startedBy":"olga","startedAt":\#((now - 125_000).rounded()),"answeredAt":\#((now - 125_000).rounded()),"endedAt":null,"declinedBy":[],"recording":true,"participants":[\#(participant("l1", "olga", joined: now - 125_000, left: nil)),\#(participant("l2", "kirill", joined: now - 60_000, left: nil))]}"#
        let fixtures = ProcessInfo.processInfo.environment["HAPPY_CALLS_FIXTURES"].map { URL(fileURLWithPath: $0) }
        func size(_ name: String) -> Int { fixtures.flatMap { try? Data(contentsOf: $0.appendingPathComponent(name)).count } ?? 0 }
        switch (method, path) {
        case ("GET", "/v0/config"):
            return json(#"{"config":{},"featureFlags":["voice_calls"]}"#)
        case ("GET", let path) where path.hasPrefix("/v0/messaging/channels/humans/calls"):
            return json(#"{"calls":[\#(live)],"next":null}"#)
        case ("GET", let path) where path.hasPrefix("/v0/messaging/channels/") && path.contains("/calls"):
            return json(#"{"calls":[],"next":null}"#)
        case ("GET", "/v0/calls/call-live"): return json(#"{"call":\#(live)}"#)
        case ("GET", "/v0/calls/call-missed"): return json(#"{"call":\#(missed)}"#)
        case ("GET", "/v0/calls/call-gone"):
            return HTTP1Response(status: 404, headers: ["content-type": "application/json"], body: Data(#"{"error":"not_found"}"#.utf8))
        case ("GET", "/v0/calls/call-ran"): return json(#"{"call":\#(ran)}"#)
        case ("GET", "/v0/calls/call-ran/recording"):
            return json(#"{"recording":{"callId":"call-ran","status":"ready","durationMs":null,"tracks":[{"participantId":"ios","userId":"steve","track":"audio","codec":"mp4a.40.2","mime":"audio/mp4","startOffsetMs":0,"durationMs":24875,"size":\#(size("ios.mp4")),"finished":true},{"participantId":"p1","userId":"olga","track":"audio","codec":"opus","mime":"audio/mp4","startOffsetMs":3000,"durationMs":2133,"size":\#(size("p1.mp4")),"finished":true}]}}"#)
        case ("GET", "/v0/calls/call-missed/recording"):
            return json(#"{"recording":{"callId":"call-missed","status":"failed","durationMs":0,"tracks":[]}}"#)
        case ("GET", let path) where path.hasPrefix("/v0/calls/call-ran/recording/tracks/"):
            let participant = path.split(separator: "/").dropLast().last.map(String.init) ?? ""
            guard let data = fixtures.flatMap({ try? Data(contentsOf: $0.appendingPathComponent("\(participant).mp4")) }) else { return nil }
            return HTTP1Response(status: 200, headers: ["content-type": "audio/mp4"], body: data)
        default:
            return nil
        }
    }

    /// A file's bytes for `-messaging`: a picture for any photo, preview or poster.
    private func messagingFile(_ path: String) -> Data? {
        guard path.hasPrefix("/v0/messaging/channels/"), path.contains("/files/") else { return nil }
        if let kind = Self.jumpPictures.keys.filter({ path.contains($0) }).max(by: { $0.count < $1.count }), let picture = Self.jumpPictures[kind] {
            return Self.picture(size: picture.size, colors: picture.colors)
        }
        if let uploaded = jumpUploaded, path.contains(uploaded.digest.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? uploaded.digest) || path.contains(uploaded.digest) {
            return Self.picture(size: CGSize(width: 450, height: 600), colors: [.systemPink, .systemTeal])
        }
        if path.contains("tall") { return Self.picture(size: CGSize(width: 660, height: 1434), colors: [.systemTeal, .systemBlue]) }
        if path.contains("strip") { return Self.picture(size: CGSize(width: 300, height: 1200), colors: [.systemGreen, .systemMint]) }
        return Self.picture(poster: path.contains("video"))
    }

    /// A gradient, landscape for a photo and portrait for a video's poster.
    nonisolated static func picture(poster: Bool) -> Data? {
        picture(size: poster ? CGSize(width: 540, height: 960) : CGSize(width: 800, height: 500),
                colors: poster ? [UIColor.systemIndigo, UIColor.systemPink] : [UIColor.systemOrange, UIColor.systemYellow])
    }

    /// A gradient of `colors`, corner to corner, with a line a few points
    /// inside its edge, so a tile that crops or letterboxes it shows.
    nonisolated static func picture(size: CGSize, colors: [UIColor]) -> Data? {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let image = UIGraphicsImageRenderer(size: size, format: format).image { context in
            let gradient = CGGradient(colorsSpace: nil, colors: colors.map(\.cgColor) as CFArray, locations: [0, 1])!
            context.cgContext.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: size.width, y: size.height), options: [])
            context.cgContext.setStrokeColor(UIColor.white.withAlphaComponent(0.7).cgColor)
            context.cgContext.setLineWidth(4)
            context.cgContext.stroke(CGRect(origin: .zero, size: size).insetBy(dx: 12, dy: 12))
        }
        return image.pngData()
    }

    /// An upload for `-messaging`: the probe hears 40% landed, and the rest never arrives, so the chip stays uploading.
    private func messagingUpload(_ path: String, headers: [String: String]) async -> String? {
        guard path.hasPrefix("/v0/messaging/channels/"), path.contains("/uploads/") else { return nil }
        let range = headers["Content-Range"] ?? ""
        guard range.hasPrefix("bytes */"), let total = Int(range.dropFirst("bytes */".count)) else {
            try? await Task.sleep(for: .seconds(3600))
            return nil
        }
        let digest = path.split(separator: "/").last.map { String($0.split(separator: "?")[0]).removingPercentEncoding ?? "" } ?? ""
        return #"{"upload":{"digest":"\#(digest)","total":\#(total),"received":[[0,\#(total * 2 / 5)]]}}"#
    }

    static let bootstrap = #"""
    {"cursor":"cursor-1","profile":{"userId":"steve","name":"Steve","photo":null},"userSettings":[],
     "projects":[],"workspaces":[],
     "bots":[{"id":"cos","name":"Chief of Staff","systemKey":"chief_of_staff","status":"active","agent":{"id":"cos-agent","workspaceId":"cos-w","status":"idle"}}],
     "tasks":[{"id":"t1","name":"Plan the launch","ownerUserId":"steve","status":"active","agent":{"id":"t1-agent","workspaceId":"w1","status":"idle"}}],
     "taskMemberships":[{"taskId":"t1"}],"surfaces":[]}
    """#

    /// The bootstrap for `-calls`: its health says the server offers calls.
    static let callsBootstrap = String(bootstrap.dropLast()) + #","health":{"ready":true,"version":{"protocol":40,"daemon":"0.4.87"},"capabilities":{"vaults":true,"vaultsApi":true,"vaultLinks":true,"calls":true}}}"#

    /// Bots as a server with bot kinds sends them (`-botkinds`): the Chief
    /// of Staff, every member's own and nobody's to edit, and two more, one
    /// an owner may edit; to a member (`-member`) neither is editable.
    /// It keeps a Feed too, so home's first group is drawn whole.
    var botsBootstrap: String {
        let chief = #"{"id":"cos","name":"Chief of Staff","systemKey":"chief_of_staff","isAdmin":true,"kind":"personal","editable":false,"status":"active","agent":{"id":"cos-\#(manager ? "steve" : "olga")","workspaceId":"cos-w","status":"idle"}}"#
        let helper = #"{"id":"helper","name":"\#(helperName)","isAdmin":false,"kind":"personal","editable":\#(manager),"revision":\#(helperVersion),"status":"active","avatar":\#(ClusterEntityIcons.botAvatar),"agent":{"id":"helper-\#(manager ? "steve" : "olga")","workspaceId":"helper-w","status":"idle"}}"#
        let notes = #"{"id":"notes","name":"Meeting notes","isAdmin":false,"kind":"personal","editable":false,"revision":1,"status":"active","agent":{"id":"notes-\#(manager ? "steve" : "olga")","workspaceId":"notes-w","status":"idle"}}"#
        let bots = [chief, helper, notes].joined(separator: ",")
        return #"""
        {"cursor":"cursor-1","profile":{"userId":"steve","name":"Steve","photo":null},"userSettings":[],
         "projects":[],"workspaces":[],"bots":[\#(bots)],
         "tasks":[{"id":"t1","name":"Plan the launch","ownerUserId":"steve","status":"active","agent":{"id":"t1-agent","workspaceId":"w1","status":"idle"}}],
         "taskMemberships":[{"taskId":"t1"}],"surfaces":[],"feedUnread":2,
         "health":{"ready":true,"version":{"protocol":40,"daemon":"0.4.87"},"capabilities":{"vaults":true,"vaultsApi":true,"vaultLinks":true,"feed":true,"plugins":\#(servesPlugins),"pipelines":\#(servesPipelines),"calls":\#(servesCalls),"forms":\#(servesAutomata),"spaces":\#(ProcessInfo.processInfo.arguments.contains("-spaces"))}}}
        """#
    }

    private var helperName = "Release helper"
    private var helperInstructions = "Prepare each Friday's release: collect what merged this week, draft the notes, and ask before tagging.\n\nKeep the notes short and in plain words."
    private var helperVersion = 1

    private var helperJSON: String {
        let bot: JSONValue = .object([
            "id": .string("helper"), "name": .string(helperName), "isAdmin": .bool(false), "kind": .string("personal"),
            "editable": .bool(manager), "instructions": manager ? .string(helperInstructions) : .null, "revision": .number(Double(helperVersion)),
            "version": .string("hv\(helperVersion)"), "status": .string("active"),
            "avatar": (try? JSONValue.decode(Data(ClusterEntityIcons.botAvatar.utf8))) ?? .null,
        ])
        return String(decoding: try! JSONEncoder().encode(JSONValue.object(["bot": bot])), as: UTF8.self)
    }

    /// Which button each plugin shows, as the server reads its installations.
    private func install(_ plugin: String) -> String {
        let mine = installations.filter { $0.plugin == plugin }
        if let ready = mine.first(where: { $0.status == "active" }) { return #"{"state":"ready","installationId":"\#(ready.id)"}"# }
        if let first = mine.first { return #"{"state":"needsSetup","installationId":"\#(first.id)"}"# }
        return #"{"state":"notInstalled","installationId":null}"#
    }

    /// Prometheus is set up with an endpoint and a base path (`-endpointset`).
    private static let endpointSet = ProcessInfo.processInfo.arguments.contains("-endpointset")

    /// Each installation's tool groups that are off (`default-tools`).
    private var groupsOff: [String: Set<String>] = [:]

    struct Installation {
        var id: String
        var plugin: String
        var ordinal: Int
        var label: String?
        var status: String
        var authMethod: String?

        var json: String {
            let name = PluginStoreFixture.names[plugin] ?? plugin
            let prefix = ordinal > 1 ? "plugin_\(plugin)_\(ordinal)_" : "plugin_\(plugin)_"
            func quoted(_ text: String?) -> String { text.map { "\"\($0)\"" } ?? "null" }
            return #"{"id":"\#(id)","plugin":"\#(plugin)","pluginName":"\#(name)","ordinal":\#(ordinal),"label":\#(quoted(label)),"status":"\#(status)","reason":null,"authMethod":\#(quoted(authMethod)),"toolPrefix":"\#(prefix)","image":{"digest":"\#(plugin)","mime":"image/png","thumbhash":null},"available":true}"#
        }
    }

    let manager: Bool
    private(set) var installations: [Installation] = [
        .init(id: "i1", plugin: "github", ordinal: 1, label: nil, status: "active", authMethod: "token"),
        .init(id: "i2", plugin: "github", ordinal: 2, label: "Acme", status: "not_configured", authMethod: nil),
    ]
    private var next = 3
    /// The team's own provider, once one is put.
    private var custom: String?

    /// Onboarding as the deployed server sends it, without gates, for a
    /// member yet to give their name (`-nameless`).
    let nameless: Bool
    /// Health says it serves plugins; off (`-noplugins`), as deployed before them.
    let servesPlugins: Bool
    /// Health says it runs pipelines; off (`-nopipelines`), as deployed before them.
    let servesPipelines: Bool
    /// The events stream opens, the running migration logs a line a
    /// second, and ten seconds on the pipelines move on (`-livepipelines`);
    /// otherwise the stream can't be reached.
    let livePipelines: Bool
    private var pipelines = ClusterPipelines()
    private var streams: [AsyncThrowingStream<Data, Error>.Continuation] = []
    private var cursor = 1
    /// The person's inbox entries not read yet (`-entries`).
    private var inboxUnread = 1
    /// An existing tenant while the move to the settings rolls out
    /// (`-policyvault`): its Policy vault still flagged, beside the config
    /// routes and `policy.edit`.
    let policyVault: Bool
    /// As deployed before the move (`-production`): the flagged Policy
    /// vault only, no config routes, no `policy.edit` in the catalog.
    let production: Bool
    /// How invites go (`-invites`): by email; `noemail`, links only; `none`, no route.
    let invites: String?
    /// The bots carry `kind` and `editable` (`-botkinds`).
    let botKinds: Bool
    private var instructions = "# Acme\n\nWe build developer tools. Write tests with every change, and keep pull requests small.\n\n## Style\n\n- Swift: UIKit, no storyboards.\n- Prefer plain words in docs.\n"
    private var security = "Never send secrets to a model. Ask before running anything that touches production.\n"

    static func document(_ key: String, _ text: String) -> String {
        String(data: try! JSONEncoder().encode([key: text]), encoding: .utf8)!
    }

    /// What the `card-bonus` promotion says the credit buys.
    static let perks = [
        ("🤖", "AI for your agents", "Happy Inference: GPT, Gemini, Grok, DeepSeek and Kimi, no API key needed"),
        ("🎨", "Image generation", "Nano Banana Pro, Seedream and more"),
        ("🎬", "Video models", "Veo, Kling and Seedance, from a prompt or a picture"),
        ("🌐", "External browsers", "Agents browse, sign in and fill in forms for you"),
        ("📦", "Sandboxes", "Run code safely in a computer of its own"),
        ("🎙️", "Voice and audio", "Speech, music and transcripts with speakers"),
    ].map { #"{"emoji":"\#($0.0)","title":"\#($0.1)","detail":"\#($0.2)"}"# }.joined(separator: ",")

    /// Onboarding's gates (`-gates`), in order; nil: the route answers
    /// completed with none.
    private var gates: [Gate]?
    private var profileName: String?
    private var botName = "Chief of Staff"
    private var botVersion = 1
    /// The Chief of Staff's first prompt has gone: with `-gates`, finishing
    /// with `chiefIntro` holds it back until `chief/start`.
    /// `-chiefstarted`: sent already; `-chieffail`: the first Start fails;
    /// `-chiefhang`: Start never answers.
    private var chiefStarted = true
    private var chiefFails = ProcessInfo.processInfo.arguments.contains("-chieffail")
    /// A top-up was opened (`/v0/payments/top-ups`): the sync on return finds it paid.
    private var toppedUp = false

    /// One gate: `id[:required|optional][:open|done|unavailable|theirs]`,
    /// `theirs` being one the person's role can't complete.
    struct Gate {
        var id: String
        var required: Bool
        var done: Bool?
        var skipped = false
        var canComplete: Bool

        init(_ spec: Substring) {
            let parts = spec.split(separator: ":").map(String.init)
            id = parts[0]
            required = parts.contains("required")
            done = parts.contains("done") ? true : parts.contains("unavailable") ? nil : false
            canComplete = !parts.contains("theirs")
        }

        var status: String { done == true ? "done" : skipped && !required ? "skipped" : done == nil ? "unavailable" : "open" }
        var blocking: Bool { required && (status == "open" || status == "unavailable") }
        var pending: Bool { blocking || (!required && status == "open" && canComplete) }
        var scope: String { ["profile", "avatar", "mobileApp", "notifications"].contains(id) ? "member" : "server" }
    }

    init(manager: Bool = true, installed: Bool = true, nameless: Bool = false, gates: String? = nil, servesPlugins: Bool = true, servesPipelines: Bool = true, livePipelines: Bool = false,
         refusesAbort: Bool = false, policyVault: Bool = false, production: Bool = false, invites: String? = nil, botKinds: Bool = false, store: Bool = false) {
        self.manager = manager
        self.botKinds = botKinds
        self.servesPipelines = servesPipelines
        self.livePipelines = livePipelines
        pipelines.refusesAbort = refusesAbort
        self.invites = invites
        self.servesPlugins = servesPlugins
        self.policyVault = policyVault
        self.production = production
        self.nameless = nameless
        if !installed { installations = [] }
        if PluginStoreFixture.endpoints != nil { installations.append(.init(id: "p1", plugin: "prometheus", ordinal: 1, label: nil, status: Self.endpointSet ? "active" : "not_configured", authMethod: Self.endpointSet ? "endpoint" : nil)) }
        // The store's mockup: GitHub waiting for a sign-in, three ready.
        if store {
            installations = [
                .init(id: "i2", plugin: "github", ordinal: 1, label: nil, status: "not_configured", authMethod: nil),
                .init(id: "i5", plugin: "audio", ordinal: 1, label: nil, status: "active", authMethod: nil),
                .init(id: "i6", plugin: "appstore", ordinal: 1, label: nil, status: "active", authMethod: nil),
                .init(id: "i7", plugin: "deploy", ordinal: 1, label: nil, status: "active", authMethod: nil),
            ]
        }
        self.gates = gates?.split(separator: ",").map(Gate.init)
        chiefStarted = gates == nil || ProcessInfo.processInfo.arguments.contains("-chiefstarted")
        if !nameless, self.gates?.contains(where: { $0.id == "profile" && $0.done == true }) != false { profileName = "Steve" }
    }

    private func mark(_ id: String) {
        guard let index = gates?.firstIndex(where: { $0.id == id }) else { return }
        gates?[index].done = true
    }

    /// The plugins gate's one needed plugin, as the server reads it.
    private var githubActive: Bool { installations.contains { $0.plugin == "github" && $0.status == "active" } }

    private var onboarding: String {
        if githubActive { mark("plugins") }
        let gates = gates ?? []
        func data(_ gate: Gate) -> String {
            switch gate.id {
            case "adminBot":
                return #"{"botId":"cos","agentId":"cos-agent","name":"\#(botName)","version":"v\#(botVersion)","avatar":null,"title":"Name your admin bot","description":"This is your server’s admin bot. It can change the server’s settings, connect tools and create other bots, so it can adapt Happy and build a system around how your team works.","points":["Changes the server’s settings","Connects tools and plugins","Creates bots for your team"],"note":"Only owners can talk to it."}"#
            case "inference": return #"{"connected":[],"freeModel":true}"#
            case "plugins": return #"{"required":["github"],"plugins":[{"id":"github","name":"GitHub","required":true,"active":\#(githubActive)}]}"#
            case "teammates": return #"{"invited":false,"members":1}"#
            case "payment":
                return #"{"amounts":[500,1000,2000],"currency":"usd","requiredForInference":\#(gate.required),"hasCredit":\#(gate.done == true),"hasPaymentMethod":\#(self.gates?.first { $0.id == "paymentMethod" }?.done == true)}"#
            case "notifications": return #"{"phone":true,"registered":\#(gate.done == true)}"#
            case "mobileApp": return #"{"phone":true,"appStoreUrl":"https://apps.apple.com/us/app/happy-claude-code-client/id6748571505","playStoreUrl":"https://play.google.com/store/apps/details?id=com.ex3ndr.happy"}"#
            default: return "{}"
            }
        }
        let views = gates.map { gate in
            #"{"id":"\#(gate.id)","scope":"\#(gate.scope)","requirement":"\#(gate.required ? "required" : "optional")","status":"\#(gate.status)","blocking":\#(gate.blocking),"canComplete":\#(gate.canComplete),"data":\#(data(gate))}"#
        }
        let blocking = gates.filter(\.blocking).map { "\"\($0.id)\"" }
        let chief = #"{"name":"\#(botName)","botId":"cos","agentId":"\#(ClusterChat.agentId)","canTalk":true,"started":\#(chiefStarted)}"#
        return #"{"finished":\#(!gates.contains(where: \.pending)),"completed":true,"owners":[{"userId":"olga","name":"Olga"}],"blocking":[\#(blocking.joined(separator: ","))],"gates":[\#(views.joined(separator: ","))],"steps":{"chiefOfStaff":\#(chief)}}"#
    }

    private var profile: String {
        #"{"profile":{"email":null,"name":\#(profileName.map { "\"\($0)\"" } ?? "null"),"photo":null,"userId":"steve","updatedAt":0,"version":"v1"}}"#
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        if let gate = Self.gate, let refused = await gate(path) { return refused }
        func ok(_ text: String, status: Int = 200) -> HTTP1Response { HTTP1Response(status: status, headers: ["content-type": "application/json"], body: Data(text.utf8)) }
        func refuse(_ status: Int, _ code: String, _ error: String) -> HTTP1Response { ok(#"{"code":"\#(code)","error":"\#(error)"}"#, status: status) }
        let sent = body.flatMap { try? JSONValue.decode($0) }
        if let answer = await ClusterPeopleShares.answer(method, path, sent: sent) {
            publish(answer.events)
            return answer.response
        }
        if let answer = await ClusterServerDocuments.shared.answer(method, path, sent: sent) {
            publish(answer.events)
            if let losing = await ClusterServerDocuments.shared.losing(path) {
                Task {
                    try? await Task.sleep(for: .seconds(losing.seconds))
                    self.publish(await losing.events())
                }
            }
            // `-named <seconds>`: the server names it that long after it was made.
            if method == "POST", path == "/v0/tasks", let wait = ClusterServerDocuments.value("-named").flatMap(Double.init) {
                Task {
                    try? await Task.sleep(for: .seconds(wait))
                    if let id = await ClusterServerDocuments.shared.made() { self.publish(await ClusterServerDocuments.shared.name(id)) }
                }
            }
            return answer.response
        }
        if let answer = await ClusterSearch.answer(method, path, sent: sent) { return answer }
        if ClusterShares.served, let answer = ClusterShares.answer(method, path) { return answer }
        if servesCalls, let answer = callsPreview(method, path) { return answer }
        if let answer = ClusterPresence.answer(method, path, sent: sent) { return answer }
        if let answer = ClusterPins.answer(method, path) { return answer }
        if let answer = ClusterReactions.answer(method, path) { return answer }
        if let answer = ClusterStickers.answer(method, path, sent: sent, off: stickersOff) { return answer }
        if let answer = ClusterEntityIcons.answer(method, path, sent: sent) { return answer }
        if servesMessaging, method == "GET", let preview = messagingPreview(path) {
            // `-slowmessages`: a channel's messages take three seconds, to see it open before they are read.
            if path.contains("/messages?"), ProcessInfo.processInfo.arguments.contains("-slowmessages") { try? await Task.sleep(for: .seconds(3)) }
            return ok(preview)
        }
        if servesMessaging, method == "GET", let bytes = messagingFile(path) {
            // `-slowmedia`: every file three to six seconds late, each its own, to see that no tile moves when it lands.
            if ProcessInfo.processInfo.arguments.contains("-slowmedia") {
                try? await Task.sleep(for: .milliseconds(3000 + path.utf8.reduce(0) { $0 + Int($1) } % 3000))
            }
            return HTTP1Response(status: 200, headers: ["content-type": "image/png"], body: bytes)
        }
        if servesMessaging, method == "GET", let artifact = artifactPreview(path.split(separator: "?").first.map(String.init) ?? path, headers: headers) { return artifact }
        if servesReplies, method == "POST", path == "/v0/messaging/dms", let user = sent?["userIds"]?.arrayValue?.first?.stringValue {
            if !openedDMs.contains(user) { openedDMs.append(user) }
            return ok(String(decoding: (try? JSONEncoder().encode(Self.dm(with: user))) ?? Data(), as: UTF8.self))
        }
        if servesSidebar, method == "GET", path == "/v0/sidebar" { return ok(Self.sidebar(visited: visits)) }
        if let answer = ClusterSidebarFolders.answer(method, path, sent: sent, sidebar: { Self.sidebar(visited: visits) }) { return answer }
        // `-placeditems`: the helper's conversation the sidebar holds, and an artifact gone.
        if Self.placesItems, method == "GET", path == "/v0/agents/helper-venue" {
            return ok(#"{"agent":{"id":"helper-venue","title":"Find the venue","status":"idle","rootAgentId":"t1-agent","parentAgentId":"t1-agent"}}"#)
        }
        if Self.placesItems, method == "GET", path == "/v0/vaults/files" {
            return ok(#"{"vault":{"id":"files","name":"Files","access":"write","defaultVault":true}}"#)
        }
        if Self.placesItems, method == "GET", path == "/v0/artifacts/gone" { return ok(#"{"code":"not_found","error":"Not found"}"#, status: 404) }
        // `-widgetlife`: a row moved in the recents.
        if servesSidebar, ClusterWidgetLife.served, method == "POST", path == "/v0/sidebar/entries/move", let item = sent?["item"]?.stringValue {
            ClusterWidgetLife.moves.append((item, sent?["afterItem"]?.stringValue))
            return ok(Self.sidebar(visited: visits))
        }
        // A visit: every space, so no `spaceId`; answered with the sidebar after it.
        if servesSidebar, method == "POST", path == "/v0/sidebar/entries/open", sent?["spaceId"] == nil, let item = sent?["item"]?.stringValue {
            visits.append(item)
            return ok(Self.sidebar(visited: visits))
        }
        if servesMessaging, method == "PUT", path.contains("/channels/jump/uploads/") { return ok(await jumpUpload(path)) }
        if servesMessaging, method == "POST", path == "/v0/messaging/channels/jump/messages" { return ok(jumpPost(sent)) }
        // Any other channel's message, as the server answers a post: the New Tab page's send.
        if servesMessaging, method == "POST", path.hasPrefix("/v0/messaging/channels/"), path.hasSuffix("/messages") {
            let id = path.split(separator: "/")[3]
            if servesReplies {
                let answer = repliesPost(String(id), sent)
                return ok(answer.body, status: answer.status)
            }
            let message = MessagingWire.Message(id: sent?["id"]?.stringValue ?? ClientID.make(), channelId: String(id), seq: 100, authorUserId: "steve",
                                                text: sent?["text"]?.stringValue ?? "", createdAt: Date().timeIntervalSince1970 * 1000, version: "preview")
            return ok(String(decoding: (try? JSONEncoder().encode(["message": message])) ?? Data(), as: UTF8.self))
        }
        if servesMessaging, method == "PUT", let answer = await messagingUpload(path, headers: headers) { return ok(answer, status: 202) }
        let installation = path.hasPrefix("/v0/plugins/installations/") ? path.dropFirst("/v0/plugins/installations/".count).split(separator: "/").map(String.init) : []
        if servesPipelines, let answer = pipelines.answer(method, path) {
            publish(answer.events)
            return ok(answer.body, status: answer.status)
        }
        if servesAgentForwards {
            let posted = releasePosted
            if let answer = agentForwards.answer(method, path, sent, find: { id in (Self.releaseOlder("release") + Self.releaseNewest("release") + posted + ClusterStickers.messages("stickers")).first { $0.id == id } }) {
                publish(answer.events)
                return ok(answer.body, status: answer.status)
            }
            if method == "GET", path.hasPrefix("/v0/agents/"), path.contains("/attachments/"), let bytes = Self.picture(poster: path.contains("video")) {
                return HTTP1Response(status: 200, headers: ["content-type": "image/png"], body: bytes)
            }
            if method == "GET", path == "/v0/config" { return ok(ClusterAgentForwards.config) }
        }
        if let answer = ClusterChat.answer(method, path) { return ok(answer) }
        if ClusterTeamPlaces.served, method == "GET", let answer = ClusterTeamPlaces.answer(path) { return ok(answer) }
        if servesHomeCards, method == "GET", path == "/v0/home-cards" { return ok(Self.homeCards) }
        if servesHomeCards, method == "GET", path == "/v0/home-cards/images/d1" {
            if ProcessInfo.processInfo.arguments.contains("-slowcardimage") { try? await Task.sleep(for: .seconds(3)) }
            return HTTP1Response(status: 200, headers: ["content-type": "image/png"], body: Self.cardImage.png)
        }
        // A model to start on, so a card's action has a mode.
        if servesHomeCards || ClusterStickers.served, method == "GET", path == "/v0/config" {
            return ok(#"{"config":{"defaults":{"providerId":"claude-code","modelId":"anthropic/opus-5","effort":"high","permissionMode":"auto"},"models":{"anthropic/opus-5":{"name":"Opus 5","efforts":["low","medium","high"],"defaultEffort":"high","serviceTiers":[]}},"providers":{"claude-code":{"name":"Claude","type":"claude","enabled":true,"models":[{"id":"anthropic/opus-5","enabled":true}]}}}}"#)
        }
        // New work's first message makes its task, whose request the tests read.
        if method == "POST", path == "/v0/tasks", let sent {
            await TaskRequestProbe.show(sent)
            return ok(String(decoding: (try? JSONEncoder().encode(JSONValue.object([
                "task": .object(["id": sent["id"] ?? .null, "name": .string("New Task"), "ownerUserId": .string("steve"), "status": .string("active"), "private": sent["private"] ?? .bool(false),
                                 "agent": .object(["id": sent["agentId"] ?? .null, "workspaceId": sent["workspaceId"] ?? .null, "status": .string("idle")])]),
                "membership": .object(["taskId": sent["id"] ?? .null]),
            ]))) ?? Data(), as: UTF8.self))
        }
        if servesHomeCards, method == "POST", path.hasPrefix("/v0/home-cards/"), path.hasSuffix("/start") {
            try? await Task.sleep(for: .seconds(0.6))
            return ok(#"{"task":{"id":"\#(sent?["id"]?.stringValue ?? "t")","agent":{"id":"\#(ClusterChat.agentId)"}},"membership":{},"agentId":"\#(ClusterChat.agentId)"}"#, status: 201)
        }
        if servesAutomata, ClusterAutomataLooks.served, method == "POST", path.hasPrefix("/v0/agents/"), path.hasSuffix("/send") {
            let agentId = String(path.split(separator: "/")[2])
            let forwarded = sent?["forward"]?["messageId"]?.stringValue.flatMap { id in (Self.releaseNewest("release") + ClusterStickers.messages("stickers")).first { $0.id == id } }
            publish(await ClusterAutomataLooks.shared.take(sent, to: agentId, forward: forwarded))
            Task {
                try? await Task.sleep(for: .seconds(4))
                self.publish(await ClusterAutomataLooks.shared.answer(sent, from: agentId))
            }
            return ok("{}")
        }
        if servesAutomata, ClusterAutomataLooks.served, method == "POST", path.contains("/tool-calls/"), path.hasSuffix("/form") {
            let agentId = String(path.split(separator: "/")[2])
            guard let taken = await ClusterAutomataLooks.shared.submit(sent, to: agentId) else { return refuse(404, "not_found", "No form") }
            Task {
                try? await Task.sleep(for: .milliseconds(600))
                self.publish(taken.events)
                try? await Task.sleep(for: .seconds(4))
                self.publish(await ClusterAutomataLooks.shared.answer(taken.answered, from: agentId))
            }
            return ok(String(decoding: (try? JSONEncoder().encode(JSONValue.object(["form": taken.form]))) ?? Data(), as: UTF8.self))
        }
        if servesAutomata, let answer = await ClusterAutomata.answer(method, path, body: body) {
            // The count after a read, for every device of the person's.
            if method == "POST", path == "/v0/inbox/read" {
                inboxUnread = 0
                publish([("inbox.updated", #"{"unread":0}"#)])
            }
            return answer
        }
        if let widgets = await ClusterWidgets.answer(method, path) { return ok(widgets.json, status: widgets.status) }
        switch (method, path) {
        case ("GET", "/v0/bootstrap/desktop"):
            var bootstrap = botKinds ? botsBootstrap : servesCalls ? Self.callsBootstrap : Self.bootstrap
            // `-spaces`: a server with Spaces and Plugins, for the New Tab page's Go to.
            if ProcessInfo.processInfo.arguments.contains("-spaces"), !bootstrap.contains(#""capabilities":{"#) {
                bootstrap = String(bootstrap.trimmingCharacters(in: .whitespacesAndNewlines).dropLast()) + #","health":{"ready":true,"version":{"protocol":40,"daemon":"0.4.87"},"capabilities":{"vaults":true,"vaultsApi":true,"vaultLinks":true,"spaces":true,"plugins":true,"privateTasks":true}}}"#
            }
            // One whose health is in its bootstrap already (`-botkinds`) says it makes private tasks there.
            else if ProcessInfo.processInfo.arguments.contains("-spaces") {
                bootstrap = bootstrap.replacingOccurrences(of: #""capabilities":{"#, with: #""capabilities":{"privateTasks":true,"#)
            }
            // `-drafttask`: a draft task nobody named yet, as a New Tab not yet sent leaves one.
            if ProcessInfo.processInfo.arguments.contains("-drafttask") {
                bootstrap = bootstrap.replacingOccurrences(of: #""tasks":["#, with: #""tasks":[{"id":"d1","draft":true,"ownerUserId":"steve","status":"active","agent":{"id":"d1-agent","workspaceId":"wd","status":"idle"}},"#)
                    .replacingOccurrences(of: #""taskMemberships":["#, with: #""taskMemberships":[{"taskId":"d1"},"#)
            }
            if ClusterServerDocuments.served {
                if !bootstrap.contains(#""capabilities":{"#) {
                    bootstrap = String(bootstrap.trimmingCharacters(in: .whitespacesAndNewlines).dropLast()) + #","health":{"ready":true,"version":{"protocol":40,"daemon":"0.4.87"},"capabilities":{"vaults":true,"vaultsApi":true,"vaultLinks":true,"privateTasks":true}}}"#
                }
                bootstrap = await ClusterServerDocuments.shared.added(to: bootstrap)
            }
            // `-widgets`: the server keeps widgets, for the New Tab page's Go to.
            if ProcessInfo.processInfo.arguments.contains("-widgets") {
                bootstrap = bootstrap.replacingOccurrences(of: #""capabilities":{"#, with: #""capabilities":{"widgets":true,"#)
            }
            // `-places`: the server keeps a handbook, for the Handbook page.
            if ClusterTeamPlaces.served {
                if !bootstrap.contains(#""capabilities":{"#) {
                    bootstrap = String(bootstrap.trimmingCharacters(in: .whitespacesAndNewlines).dropLast()) + #","health":{"ready":true,"version":{"protocol":40,"daemon":"0.4.87"},"capabilities":{"vaults":true,"vaultsApi":true,"vaultLinks":true}}}"#
                }
                bootstrap = bootstrap.replacingOccurrences(of: #""capabilities":{"#, with: #""capabilities":{"handbook":true,"#)
            }
            // `-replies`: the server takes replies and forwards.
            if servesReplies {
                if !bootstrap.contains(#""capabilities":{"#) {
                    bootstrap = String(bootstrap.trimmingCharacters(in: .whitespacesAndNewlines).dropLast()) + #","health":{"ready":true,"version":{"protocol":40,"daemon":"0.4.87"},"capabilities":{"vaults":true,"vaultsApi":true,"vaultLinks":true}}}"#
                }
                bootstrap = bootstrap.replacingOccurrences(of: #""capabilities":{"#, with: #""capabilities":{"channelReplies":true,"channelForwards":true,"# + (servesSidebar ? #""sidebarLayout":true,"# : "") + (servesAgentForwards ? #""agentForwards":true,"agentMessageForwards":true,"agentReplies":true,"# : ""))
                if servesAgentForwards {
                    // When each last worked, for the picker's times.
                    let now = Date().timeIntervalSince1970 * 1000
                    for (id, ago) in [("t1-agent", 9.0), ("helper-steve", 26), ("cos-steve", 190)] {
                        bootstrap = bootstrap.replacingOccurrences(of: #""id":"\#(id)","#, with: #""id":"\#(id)","lastActivityAt":\#(Int64(now - ago * 60_000)),"#)
                    }
                }
            }
            // `-entries`: the server searches, shares and keeps an inbox.
            if ClusterAutomata.servesEntries {
                if !bootstrap.contains(#""capabilities":{"#) {
                    bootstrap = String(bootstrap.trimmingCharacters(in: .whitespacesAndNewlines).dropLast()) + #","health":{"ready":true,"version":{"protocol":40,"daemon":"0.4.87"},"capabilities":{"vaults":true,"vaultsApi":true,"vaultLinks":true}}}"#
                }
                bootstrap = bootstrap.replacingOccurrences(of: #""capabilities":{"#, with: #""capabilities":{\#(ClusterAutomata.entryCapabilities),"#)
                bootstrap = bootstrap.replacingOccurrences(of: #""surfaces":["#, with: #""inboxUnread":\#(inboxUnread),"surfaces":["#)
            }
            // `-looks`: its forms are taken, an ordinary agent's too.
            if ClusterAutomataLooks.served {
                if !bootstrap.contains(#""capabilities":{"#) {
                    bootstrap = String(bootstrap.trimmingCharacters(in: .whitespacesAndNewlines).dropLast()) + #","health":{"ready":true,"version":{"protocol":40,"daemon":"0.4.87"},"capabilities":{"vaults":true,"vaultsApi":true,"vaultLinks":true}}}"#
                }
                bootstrap = bootstrap.replacingOccurrences(of: #""capabilities":{"#, with: #""capabilities":{"forms":true,"#)
            }
            bootstrap = ClusterStickers.capable(bootstrap)
            bootstrap = ClusterWidgets.capable(bootstrap)
            bootstrap = ClusterPresence.capable(bootstrap)
            bootstrap = ClusterPins.capable(bootstrap)
            bootstrap = ClusterSearch.capable(bootstrap)
            bootstrap = ClusterReactions.capable(bootstrap)
            bootstrap = ClusterEntityIcons.capable(bootstrap)
            bootstrap = ClusterSidebarFolders.capable(bootstrap)
            guard servesHomeCards else { return ok(bootstrap) }
            // Health says the server offers home cards, as one with them does.
            if bootstrap.contains(#""capabilities":{"#) { return ok(bootstrap.replacingOccurrences(of: #""capabilities":{"#, with: #""capabilities":{"homeCards":true,"#)) }
            return ok(String(bootstrap.trimmingCharacters(in: .whitespacesAndNewlines).dropLast()) + #","health":{"ready":true,"version":{"protocol":40,"daemon":"0.4.87"},"capabilities":{"vaults":true,"vaultsApi":true,"vaultLinks":true,"homeCards":true}}}"#)
        case ("GET", "/v0/bots/helper") where botKinds: return ok(helperJSON)
        case ("GET", let path) where botKinds && path.hasPrefix("/v0/feed?"): return ok(#"{"items":[],"unread":2,"hasMore":false}"#)
        case ("GET", "/v0/feed/clusters") where botKinds: return ok(#"{"clusters":[]}"#)
        case ("PATCH", "/v0/bots/helper") where botKinds:
            guard manager else { return refuse(403, "forbidden", "This needs the bots.manage permission.") }
            guard headers["If-Match"] == "hv\(helperVersion)" else { return refuse(409, "version_conflict", "The bot has changed.") }
            helperName = sent?["name"]?.stringValue ?? helperName
            helperInstructions = sent?["instructions"]?.stringValue ?? helperInstructions
            helperVersion += 1
            return ok(helperJSON)
        case ("GET", "/v0/health"):
            let served = ["\"vaults\":true,\"vaultsApi\":true"] + (servesCalls ? ["\"calls\":true"] : []) + (botKinds ? ["\"feed\":true"] : []) + (servesPlugins ? ["\"plugins\":true"] : []) + (servesPipelines ? ["\"pipelines\":true"] : []) + (servesHomeCards ? ["\"homeCards\":true"] : []) + (servesAutomata ? ["\"forms\":true"] : [])
                + (ClusterAutomata.servesEntries ? [ClusterAutomata.entryCapabilities] : [])
                + (ProcessInfo.processInfo.arguments.contains("-spaces") ? ["\"spaces\":true", "\"privateTasks\":true"] : [])
                + (ClusterTeamPlaces.served ? ["\"handbook\":true"] : [])
                + (ClusterServerDocuments.served ? ["\"search\":true"] : [])
                + (ClusterSearch.served ? ClusterSearch.capabilities : [])
                + (servesReplies ? ["\"channelReplies\":true", "\"channelForwards\":true"] : [])
                + (servesSidebar ? ["\"sidebarLayout\":true"] : []) + (ClusterSidebarFolders.served ? ClusterSidebarFolders.capabilities : []) + (servesAgentForwards ? ["\"agentForwards\":true", "\"agentMessageForwards\":true", "\"agentReplies\":true"] : [])
                + (ClusterStickers.offered ? ["\"stickers\":true"] : [])
                + (ClusterWidgets.served ? ["\"widgets\":true"] : [])
                + (ClusterPresence.served ? [ClusterPresence.capabilities] : [])
                + (ClusterPins.served ? ["\"messagePins\":true"] : [])
                + (ClusterReactions.served ? ["\"reactions\":true"] : [])
                + (ClusterEntityIcons.served ? ["\"entityAvatars\":true", "\"entityIcons\":true", "\"entityArt\":true", "\"entityEmoji\":true"] : [])
            return ok(#"{"ready":true,"version":{"protocol":40,"daemon":"0.4.87"},"capabilities":{\#(served.joined(separator: ","))}}"#)
        case ("GET", "/v0/onboarding") where nameless:
            return ok(#"{"completed":false,"steps":{"profile":{"done":true},"chiefOfStaff":{"done":false}},"member":{"completed":false,"steps":{"profile":{"done":\#(profileName != nil)}}}}"#)
        case ("GET", "/v0/onboarding"): return ok(onboarding)
        case ("POST", "/v0/onboarding/complete"):
            if let blocking = gates?.filter(\.blocking).map(\.id), !blocking.isEmpty {
                return ok(#"{"code":"onboarding_incomplete","error":"Finish onboarding first.","blocking":["\#(blocking.joined(separator: "\",\""))"]}"#, status: 409)
            }
            for index in gates?.indices ?? 0..<0 where gates?[index].pending == true { gates?[index].skipped = true }
            if sent?["chiefIntro"]?.boolValue != true { chiefStarted = true }
            return ok(#"{"completed":true,"landOn":"chief","landingAgentId":"\#(ClusterChat.agentId)","chiefStarted":\#(chiefStarted)}"#)
        case ("POST", "/v0/onboarding/chief/start"):
            if let blocking = gates?.filter(\.blocking).map(\.id), !blocking.isEmpty {
                return ok(#"{"code":"onboarding_incomplete","error":"Finish onboarding first.","blocking":["\#(blocking.joined(separator: "\",\""))"]}"#, status: 409)
            }
            try? await Task.sleep(for: .seconds(1))
            if chiefFails { chiefFails = false; return refuse(503, "unavailable", "Try again.") }
            if ProcessInfo.processInfo.arguments.contains("-chiefhang") { try? await Task.sleep(for: .seconds(600)) }
            let sends = !chiefStarted
            chiefStarted = true
            return ok(#"{"agentId":"\#(ClusterChat.agentId)","messageId":\#(sends ? "\"m-first\"" : "null"),"started":true}"#)
        case ("POST", let path) where path.hasPrefix("/v0/onboarding/gates/") && path.hasSuffix("/skip"):
            let id = path.dropFirst("/v0/onboarding/gates/".count).dropLast("/skip".count)
            guard let index = gates?.firstIndex(where: { $0.id == id }) else { return refuse(404, "not_found", "No such gate.") }
            guard gates?[index].required == false else { return refuse(409, "gate_required", "This step is required.") }
            gates?[index].skipped = true
            if id == "inference", let card = gates?.firstIndex(where: { $0.id == "paymentMethod" }) {
                gates?[card].required = true
                if ProcessInfo.processInfo.arguments.contains("-lostInferenceSkipReply") { throw URLError(.networkConnectionLost) }
            }
            return ok(onboarding)
        // Add a card: the `card-bonus` promotion (`-nopromotion`: none;
        // `-claimedpromotion`: had already), Stripe's page, and the sync on
        // return, which finds the card on file (`-paymentsdown`: 503).
        case ("GET", "/v0/promotions/card-bonus"):
            let arguments = ProcessInfo.processInfo.arguments
            if arguments.contains("-nopromotion") { return refuse(404, "promotion_not_found", "No such promotion.") }
            let status = arguments.contains("-claimedpromotion") ? "claimed" : "available"
            return ok(#"{"id":"card-bonus","title":"Card bonus","description":"Credit for adding a card.","howTo":"Add a card.","headline":"$10 to try everything","perks":[\#(Self.perks)],"reward":{"credit":{"minor":1000,"currency":"usd"},"expiresInDays":30},"status":"\#(status)","claimedAt":null,"reason":null,"endsAt":null}"#)
        case ("POST", "/v0/payments/setup"):
            if ProcessInfo.processInfo.arguments.contains("-paymentsdown") { return refuse(503, "payments_unavailable", "Payments are unavailable.") }
            return ok(#"{"url":"https://checkout.stripe.com/c/pay/cs_test_harness"}"#)
        // Add credit: Stripe's page paying the amount asked for
        // (`-paymentsdown`: 503); the sync on return finds it paid, and the
        // card it was paid with on file.
        case ("POST", "/v0/payments/top-ups"):
            if ProcessInfo.processInfo.arguments.contains("-paymentsdown") { return refuse(503, "payments_unavailable", "Payments are unavailable.") }
            toppedUp = true
            let minor = sent?["amount"]?["minor"]?.numberValue.map { Int($0) } ?? 0
            return ok(#"{"topUp":{"id":"t1","amount":{"minor":\#(minor),"currency":"usd"},"state":"open","mode":"test","createdAt":0},"url":"https://checkout.stripe.com/c/pay/cs_test_topup"}"#, status: 201)
        case ("POST", "/v0/payments/sync"):
            mark("paymentMethod")
            if toppedUp { mark("payment") }
            return ok(#"{"synced":true}"#)
        case ("GET", "/v0/bots/cos"):
            return ok(#"{"bot":{"id":"cos","name":"\#(botName)","version":"v\#(botVersion)","systemKey":"chief_of_staff"}}"#)
        case ("PATCH", "/v0/bots/cos"):
            guard headers["If-Match"] == "v\(botVersion)" else { return refuse(409, "version_conflict", "The bot changed.") }
            botName = sent?["name"]?.stringValue ?? botName
            botVersion += 1
            mark("adminBot")
            return ok(#"{"bot":{"id":"cos","name":"\#(botName)","version":"v\#(botVersion)"}}"#)
        case ("GET", "/v0/profile"): return ok(profile)
        case ("PATCH", "/v0/profile"):
            profileName = sent?["name"]?.stringValue
            mark("profile")
            return ok(profile)
        case ("PUT", "/v0/profile/photo"):
            mark("avatar")
            return ok(profile)
        case ("GET", "/v0/permissions"):
            let catalog = (["content.write", "bots.manage", "mcp.manage", "config.manage", "providers.manage", "providers.own"] + (production ? [] : ["policy.edit"]))
                .map { #"{"id":"\#($0)","description":""}"# }.joined(separator: ",")
            var granted = manager ? #""content.write","bots.manage","mcp.manage","config.manage","providers.manage","providers.own"\#(production ? "" : #","policy.edit""#)"# : #""content.write","providers.own""#
            if servesMessaging { granted += #","messaging.channels.create""# }
            return ok(#"{"role":"\#(manager ? "owner" : "member")","granted":[\#(granted)],"permissions":[\#(catalog)]}"#)
        case ("GET", "/v0/vaults"):
            // A Files vault; beside it the flagged Policy vault while it is
            // kept (`-policyvault`) and as deployed before (`-production`).
            let policy = policyVault || production ? #",{"id":"policy","name":"Policy","access":"read","policyVault":true}"# : ""
            if ClusterTeamPlaces.served { return ok(#"{"vaults":[{"id":"files","name":"Files","access":"write","defaultVault":true}\#(ClusterTeamPlaces.vaults)]}"#) }
            return ok(#"{"vaults":[{"id":"files","name":"Files","access":"write","defaultVault":true}\#(policy)]}"#)
        case ("GET", "/v0/config/instructions") where !production: return ok(Self.document("instructions", instructions))
        case ("GET", "/v0/config/security") where !production: return ok(Self.document("policy", security))
        case ("PUT", "/v0/config/instructions") where !production, ("PUT", "/v0/config/security") where !production:
            guard manager else { return refuse(403, "forbidden", "This needs the policy.edit permission.") }
            let key = path.hasSuffix("instructions") ? "instructions" : "policy"
            let text = sent?[key]?.stringValue ?? ""
            if key == "instructions" { instructions = text } else { security = text }
            return ok(Self.document(key, text))
        case ("GET", "/v0/cloud/providers"):
            let own = custom.map { #",{"id":"\#($0)","name":"\#($0)","scope":"team","source":"tenant","vendors":["openai_compatible"],"models":[],"credentialCount":1}"# } ?? ""
            return ok(#"{"providers":[{"id":"operator:openai","name":"Happy (free)","scope":"team","source":"operator","vendors":["openai"],"models":[],"credentialCount":0}\#(own)],"capabilities":{"apiKeys":true,"claudeSetupToken":true,"codexSignIn":true,"claudeSignIn":false}}"#)
        case ("PUT", let path) where path.hasPrefix("/v0/providers/"):
            guard sent?["baseUrl"]?.stringValue?.hasPrefix("https://") == true else { return refuse(400, "invalid", "`baseUrl` must be an https URL.") }
            custom = String(path.dropFirst("/v0/providers/".count))
            mark("inference")
            return ok(#"{"providerId":"\#(custom ?? "")","credentials":"available"}"#)
        case ("POST", let path) where path.hasPrefix("/v0/cloud/providers/") && path.hasSuffix("/credentials"):
            mark("inference")
            return ok(#"{"credential":{"id":"k1"}}"#, status: 201)
        case ("POST", "/v0/invites"):
            // `-invites noemail`: email isn't set up; `none`: no route, as before invites.
            if invites == "none" { break }
            let email = sent?["email"]?.stringValue
            if email != nil, invites == "noemail" { return refuse(503, "email_not_configured", "This server can’t send email.") }
            next += 1
            mark("teammates")
            let delivery = email.map { #","deliveryStatus":"\#($0.hasPrefix("fail") ? "failed" : "sent")""# } ?? ""
            return ok(#"{"invite":{"id":"inv\#(next)","link":"https://acme.happy.engineering/join#inv\#(next)","expiresAt":"2026-11-20T00:00:00Z","role":"member"\#(delivery)}}"#, status: 201)
        case ("PUT", let path) where path.hasPrefix("/v0/cloud/push/registrations/"):
            guard sent?["token"]?.stringValue?.hasPrefix("HappyPushToken[") == true, sent?["platform"]?.stringValue == "ios" else { return refuse(400, "invalid", "Invalid push registration.") }
            mark("notifications")
            return ok(#"{"registration":{"id":"\#(path.dropFirst("/v0/cloud/push/registrations/".count))","version":"7c1d8a5e-2f43-4c1b-9d0e-1f2a3b4c5d6e","expiresAt":1900000000000}}"#)
        case ("GET", "/v0/plugins/endpoint-options?owner=team") where PluginStoreFixture.endpoints != nil:
            switch PluginStoreFixture.endpoints {
            case "fail": return refuse(500, "internal", "Something went wrong.")
            case "slow":
                try await Task.sleep(for: .seconds(600))
                throw URLError(.timedOut)
            case "none": return refuse(404, "not_found", "Not here.")
            default: return ok(PluginStoreFixture.endpointOptions)
            }
        case ("GET", "/v0/plugins"): return ok(PluginStoreFixture.catalog { self.install($0) })
        case ("GET", "/v0/plugins/installations"):
            // Every member reads them; as deployed before, only managers.
            guard manager || !production else { return refuse(403, "forbidden", "This needs the mcp.manage permission.") }
            return ok(#"{"installations":[\#(installations.map(\.json).joined(separator: ","))],"canManage":\#(manager)}"#)
        case ("POST", "/v0/plugins/installations"):
            guard manager else { return refuse(403, "forbidden", "This needs the mcp.manage permission.") }
            let plugin = sent?["plugin"]?.stringValue ?? ""
            let ordinal = (installations.filter { $0.plugin == plugin }.map(\.ordinal).max() ?? 0) + 1
            let made = Installation(id: "i\(next)", plugin: plugin, ordinal: ordinal, label: nil, status: plugin == "linear" ? "active" : "not_configured", authMethod: nil)
            next += 1
            installations.append(made)
            return ok(#"{"installation":\#(made.json)}"#, status: 201)
        default:
            break
        }
        if let id = installation.first, let index = installations.firstIndex(where: { $0.id == id }) {
            switch (method, installation.dropFirst().first) {
            case ("DELETE", nil):
                installations.remove(at: index)
                return ok(#"{"deleted":true,"secretsDeleted":1,"cleanedUpOutside":true}"#)
            case ("GET", nil) where installations[index].plugin == "prometheus":
                let set = Self.endpointSet ? #""endpoints":{"secret_id":"s-office"},"values":{"base_path":"/prometheus"}"# : #""endpoints":{},"values":{}"#
                return ok(#"{"installation":\#(installations[index].json),"connections":[],\#(set)}"#)
            case ("POST", "configure"):
                let values = sent?["values"]?.objectValue ?? [:]
                if values["secret_id"]?.stringValue == "s-lab" {
                    return refuse(502, "provider_unavailable", "The tunnel Lab is offline. Start happy-tunnel on its machine, then connect again.")
                }
                if values["secret_id"]?.stringValue == "s-cloud" {
                    return ok(#"{"code":"invalid_fields","error":"Some fields were refused.","fields":{"secret_id":"A policy doesn’t let plugins use this endpoint."}}"#, status: 422)
                }
                if values["token"]?.stringValue?.hasPrefix("bad") == true {
                    return ok(#"{"code":"invalid_fields","error":"Some fields were refused.","fields":{"token":"GitHub didn’t accept this token. Check that it hasn’t expired."}}"#, status: 422)
                }
                installations[index].status = "active"
                installations[index].authMethod = sent?["method"]?.stringValue
                return ok(#"{"installation":\#(installations[index].json)}"#)
            case ("POST", "connect"):
                return ok(#"{"authorizeUrl":"https://github.com/apps/happy-engineering/installations/new?state=harness"}"#)
            case ("GET", "default-tools"):
                let groups = PluginStoreFixture.entries.first { $0.id == installations[index].plugin }?.groups.map(\.id) ?? []
                let off = groupsOff[id] ?? []
                let states = groups.map { #"{"id":"\#($0)","state":"\#(off.contains($0) ? "off" : "on")"}"# }
                return ok(#"{"defaults":{"installationId":"\#(id)","enabled":true,"allTools":\#(off.isEmpty),"tools":[],"givesTools":true,"groups":[\#(states.joined(separator: ","))]}}"#)
            case ("PUT", "default-tools"):
                guard manager else { return refuse(403, "forbidden", "This needs the mcp.manage permission.") }
                let groups = PluginStoreFixture.entries.first { $0.id == installations[index].plugin }?.groups.map(\.id) ?? []
                let on = Set(sent?["groups"]?.arrayValue?.compactMap(\.stringValue) ?? groups)
                groupsOff[id] = Set(groups).subtracting(on)
                return ok(#"{"defaults":{"installationId":"\#(id)"}}"#)
            case ("POST", "disconnect"):
                installations[index].status = "not_configured"
                installations[index].authMethod = nil
                return ok(#"{"installation":\#(installations[index].json),"removed":["s1"]}"#)
            default:
                break
            }
        }
        if path.hasPrefix("/v0/plugins/images/"), let picture = PluginStoreFixture.picture(String(path.dropFirst("/v0/plugins/images/".count))) {
            return HTTP1Response(status: 200, headers: ["content-type": "image/png"], body: picture)
        }
        return refuse(404, "not_found", "Not here.")
    }

    /// What happens to documents while they are open: `-accessto read|none <seconds>`, `-becomes <kind> <seconds>` and `-named <seconds>`.
    private func changeDocuments() {
        func after(_ seconds: String?, _ events: @escaping @Sendable () async -> [(type: String, payload: String)]) {
            guard let seconds = seconds.flatMap(Double.init) else { return }
            Task {
                try? await Task.sleep(for: .seconds(seconds))
                self.publish(await events())
            }
        }
        typealias Documents = ClusterServerDocuments
        if let to = Documents.value("-accessto"), let ref = Documents.value("-open").flatMap(ServerDocument.Ref.init) {
            after(Documents.value("-accessto", 2)) { await Documents.shared.change(ref.id, to: to) }
        }
        if let id = Documents.value("-newversion") { after(Documents.value("-newversion", 2)) { await Documents.shared.makeVersion(id) } }
        if let kind = Documents.value("-becomes") { after(Documents.value("-becomes", 2)) { await Documents.shared.become(kind) } }
    }

    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream {
        // `-calls` opens the stream too: whether calls are offered is read at its hello.
        // So does `-agentforwards`: without one a chat's header soon says the network blocks Happy.
        guard livePipelines || servesCalls || servesAgentForwards || ClusterAutomataLooks.served || ClusterStickers.switches != nil || ClusterShares.served || ClusterServerDocuments.served else { throw URLError(.notConnectedToInternet) }
        let (body, continuation) = AsyncThrowingStream<Data, Error>.makeStream()
        streams.append(continuation)
        let named = ClusterServerDocuments.served ? #","streamId":"s1""# : ""
        continuation.yield(Data("event: hello\ndata: {\"cursor\":\"cursor-1\",\"resumed\":true\(named)}\n\n".utf8))
        if ClusterServerDocuments.served, streams.count == 1 { changeDocuments() }
        if let seconds = ClusterStickers.switches, streams.count == 1 {
            Task {
                while !Task.isCancelled {
                    try? await Task.sleep(for: .seconds(seconds))
                    self.stickersOff.toggle()
                    self.publish([("stickers.updated", "{}")])
                }
            }
        }
        if livePipelines, streams.count == 1 {
            Task {
                for _ in 0..<8 {
                    try? await Task.sleep(for: .seconds(1))
                    self.publish(self.pipelines.tick())
                }
                try? await Task.sleep(for: .seconds(2))
                self.advancePipelines()
            }
        }
        return HTTP1Stream(status: 200, body: body)
    }

    /// The pipelines move on, and the stream says which runs changed.
    private func advancePipelines() {
        pipelines.advance()
        publish(["r12", "r1", "r2", "r3"].map { run in
            let pipeline = ["r12": "triage", "r1": "deploy", "r2": "build", "r3": "sweep"][run] ?? ""
            return ("pipeline.run.updated", #"{"pipelineId":"\#(pipeline)","runId":"\#(run)"}"#)
        } + [("pipeline.node.log", #"{"runId":"r1","nodeId":"migrate"}"#), ("pipeline.updated", #"{"pipelineId":"deploy"}"#)])
    }

    /// Journals `events` on every open stream.
    private func publish(_ events: [(type: String, payload: String)]) {
        for (type, payload) in events {
            cursor += 1
            let event = #"{"cursor":"cursor-\#(cursor)","type":"\#(type)","occurredAt":\#(Int64(Date().timeIntervalSince1970 * 1000)),"payload":\#(payload)}"#
            for stream in streams { stream.yield(Data("event: \(type)\ndata: \(event)\n\n".utf8)) }
        }
    }
    func browserConnection() async throws -> any BrowserStream {
        guard ClusterTaskArtifacts.served else { throw PairingError.unavailable }
        return ClusterBrowserSocket(self)
    }
    func reset() async {}
    func close() async {}

}

/// What the last `POST /v0/tasks` asked for, for the UI tests: the value of
/// a 1-point element, "harness-task-request", as "private=true
/// selfDestructAfterMs=86400000", "none" where the request had no such field.
@MainActor
private enum TaskRequestProbe {
    private static let element = UIView(frame: CGRect(x: 0, y: 0, width: 1, height: 1))

    static func show(_ request: JSONValue) {
        let made = request["private"]?.boolValue.map { "\($0)" } ?? "none"
        let timer = request["selfDestructAfterMs"]?.numberValue.map { "\(Int($0))" } ?? "none"
        element.isAccessibilityElement = true
        element.isUserInteractionEnabled = false
        element.accessibilityIdentifier = "harness-task-request"
        element.accessibilityValue = "private=\(made) selfDestructAfterMs=\(timer)"
        UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first?.addSubview(element)
    }
}

/// A Happy Cloud server's home over `ClusterServer`
/// (`-screen cluster`), opened on its plugins (`-open plugins`) or one
/// plugin (`-open plugin:github`), as a member who can't manage them
/// (`-member`) or with nothing installed (`-fresh`), in dark (`-dark`);
/// a member yet to give their name on a server without gates (`-nameless`);
/// onboarding's gates as `-gates profile:required,avatar,…` (`ClusterServer.Gate`),
/// ending on Meet your Chief of Staff (`-chiefstarted`: its prompt sent
/// already; `-chieffail`: its first Start fails; `-chiefhang`: it never answers);
/// a server that doesn't serve plugins (`-noplugins`); Prometheus, set up
/// with an endpoint (`-endpoints <mode>`, `PluginStoreFixture`; `-open
/// plugin:prometheus -setup p1:endpoint -endpoint open|<id>`, `-endpointset`
/// with one set already); its pipelines
/// (`-open pipelines`, `ClusterPipelines`; `-bottom` scrolls to its last run, `-select <row>` taps a row), moving on over the events
/// stream (`-livepipelines`), or a server without them (`-nopipelines`);
/// a run (`-open run:r1`, from its row in the list with `-viarow`; `-scroll <row>` to a row, `-abort` asks to
/// abort it, `-aborted` aborts it as the confirmation does, refused with
/// `-abortrefused`) or one node of it (`-open node:r1:migrate`; `-toggle
/// <seq>` opens or folds a command, `-bottom` to the log's tail); on
/// either `-select <row>` taps a row; a pipeline (`-open pipeline:deploy`,
/// a version of it `pipeline:deploy:v7`, a node of its head
/// `pipeline:deploy:migrate`; `-scroll <row>`, `-bottom`, `-select <row>`);
/// Chief of Staff's chat with what it was told by no person (`-open chat`,
/// `ClusterChat`; `-earlier` its first turns alone, `-toggle <message>` opens one, `-tap <run>` a result's run);
/// an existing tenant
/// whose Policy vault is still flagged (`-policyvault`), or as deployed
/// before the documents moved to settings (`-production`);
/// `-open instructions|security|settings`; bots with kinds (`-botkinds`):
/// a bot's profile `-open bot:<id>`, its settings with `-edit`, typed into
/// with `-append <text>` and saved with `-save`; the New Tab page `-open newtab`
/// (`-bottom`), its pickers `-open channelpicker|dmpicker` (`-query <words>`; `-messaging`
/// for channels), and new work `-open newwork`; notifications `-push granted|denied`
/// (asked while unset), from a build the relay refuses (`-otherbuild`).
/// `-accounts`: a second server, Globex, beside Acme, in the app's own
/// window (`AppCoordinator`), so the switcher's menu switches between them;
/// `-offline` with it says "Waiting for network…" in the switcher;
/// `-waitlisted` with it adds @hello on Happy Cloud's waitlist (the
/// switcher's Waitlist row), and `-waitlistOnly` that one alone, which
/// opens on the first screen.
@MainActor
final class ClusterHarness {
    private static func find(_ identifier: String, in view: UIView) -> UIView? {
        if view.accessibilityIdentifier == identifier { return view }
        return view.subviews.lazy.compactMap { find(identifier, in: $0) }.first
    }

    /// From the push of new work to the first frame in which every card's
    /// art (and new work's own) shows a picture, and the longest main-thread
    /// frame gap meanwhile; written to the log as `ARTTIMING`.
    private func artTiming(session: Session, navigation: UINavigationController) async {
        try? await Task.sleep(for: .seconds(3))
        for round in 0..<5 {
            let chat = await NewWork.chat(session, task: NewTask(client: session.client))
            chat.focusesOnOpen = false
            let start = CACurrentMediaTime()
            var last = start, longest = 0.0
            navigation.pushViewController(chat, animated: true)
            var drawn: Double?
            while CACurrentMediaTime() - start < 5 {
                // The main thread checked every few milliseconds: a long gap is a stall.
                try? await Task.sleep(for: .milliseconds(2))
                let now = CACurrentMediaTime()
                longest = max(longest, now - last)
                last = now
                let arts = Self.all(in: chat.view).filter { $0.window != nil && ($0 is AnimatedSceneView || $0 is StateSceneView) }
                let shown = arts.filter { ($0 as? StateSceneView)?.isLoaded ?? ($0.layer.contents != nil) }
                if !arts.isEmpty, shown.count == arts.count, navigation.transitionCoordinator == nil || drawn == nil {
                    if drawn == nil { drawn = now - start }
                    if navigation.transitionCoordinator == nil { break }
                }
            }
            NSLog("ARTTIMING round=%d firstArtMs=%.1f longestGapMs=%.1f", round, (drawn ?? -1) * 1000, longest * 1000)
            navigation.popViewController(animated: false)
            try? await Task.sleep(for: .seconds(1.5))
        }
    }

    private static func all(in view: UIView) -> [UIView] {
        view.subviews + view.subviews.flatMap { all(in: $0) }
    }

    private static func find<T: UIView>(_ type: T.Type, in view: UIView) -> T? {
        if let value = view as? T { return value }
        return view.subviews.lazy.compactMap { find(type, in: $0) }.first
    }

    private var account: AccountController?
    private var coordinator: AppCoordinator?
    private var tourSwitcher: AccountSwitcher?

    init(window: HarnessWindow, arguments: [String]) {
        Task { await open(window: window, arguments: arguments) }
    }

    private func open(window: HarnessWindow, arguments: [String]) async {
        let server = ClusterServer(manager: !arguments.contains("-member"), installed: !arguments.contains("-fresh"), nameless: arguments.contains("-nameless"),
                                   gates: arguments.firstIndex(of: "-gates").flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil },
                                   servesPlugins: !arguments.contains("-noplugins"), servesPipelines: !arguments.contains("-nopipelines"),
                                   livePipelines: arguments.contains("-livepipelines"), refusesAbort: arguments.contains("-abortrefused"), policyVault: arguments.contains("-policyvault"),
                                   production: arguments.contains("-production"), invites: value("-invites", in: arguments), botKinds: arguments.contains("-botkinds"),
                                   store: arguments.contains("-store"))
        let signedIn = InMemoryAgentConnectionCredentialStore()
        if arguments.contains("-keepserver") {
            // `-keepserver`: the same signed-in server at every launch, as a phone's keychain keeps it, so what is kept of it is found again.
            let origin = HappyCloud.server(named: "acme")
            if let address = try? AgentOrigin(origin) {
                try? signedIn.save(.server(address, signIn: ServerSignInRecord(method: HappyCloud.method(server: origin), grant: OAuthGrant(clientId: "harness"), userId: "steve")), id: "server-kept")
            }
        }
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/cluster",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: signedIn, agentTransport: { _ in server },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) }, transport: ClusterOffline(), connector: ClusterNoSocket()
        )
        self.account = account
        let permission = ClusterPermission(["granted": .authorized, "denied": .denied][value("-push", in: arguments) ?? ""] ?? .notDetermined)
        SettingsHooks.cloudPush = CloudPush(source: .init(
            device: CloudPushDevice(appId: arguments.contains("-otherbuild") ? "com.slopus.happy.chat-harness" : "com.slopus.happy.dev", development: true),
            ids: CloudPushIDs(store: InMemoryKeyValueStore()), transport: ClusterRelay(),
            permission: { await permission.current() }, requestPermission: { await permission.request() },
            apnsToken: { Data([0xab, 0xcd, 0xef]) }
        ))
        #if DEBUG
        // `-online` stays so: the check of this Mac's network ten seconds in finds nothing to blame.
        // `-accounts` too: whether this machine's network reaches Happy Cloud is no part of it.
        if arguments.contains("-online") || arguments.contains("-accounts") { HappyCore.Connectivity.shared.stub(.failed(nil)) }
        #endif
        do {
            // `-waitlisted`: a Happy Cloud server on the waitlist besides
            // (the switcher's Waitlist row); `-waitlistOnly`: that one alone,
            // which opens on the first screen.
            func addWaitlisted() async throws {
                let hello = HappyCloud.server(named: "hello")
                _ = try await account.agentConnections.addServer(AgentOrigin(hello),
                    signIn: ServerSignInRecord(method: HappyCloud.method(server: hello), grant: OAuthGrant(clientId: "harness"), userId: "steve"),
                    access: OAuthAccess(token: "harness", expiresAt: nil), name: "hello", waitlisted: true)
            }
            if arguments.contains("-waitlistOnly") {
                try await addWaitlisted()
                let coordinator = AppCoordinator(window: window, context: AppContext(account: account, variant: .development, version: "cluster"))
                self.coordinator = coordinator
                coordinator.start()
                if arguments.contains("-tour") { await waitlistTour(window: window, context: AppContext(account: account, variant: .development, version: "cluster"), alone: true) }
                return
            }
            let origin = HappyCloud.server(named: "acme")
            let connection = try await account.agentConnections.addServer(AgentOrigin(origin),
                signIn: ServerSignInRecord(method: HappyCloud.method(server: origin), grant: OAuthGrant(clientId: "harness"), userId: "steve"),
                access: OAuthAccess(token: "harness", expiresAt: nil), name: "Acme")
            let context = AppContext(account: account, variant: .development, version: "cluster")
            if arguments.contains("-accounts") || arguments.contains("-shell") {
                if arguments.contains("-accounts") {
                    let globex = HappyCloud.server(named: "globex")
                    _ = try await account.agentConnections.addServer(AgentOrigin(globex),
                        signIn: ServerSignInRecord(method: HappyCloud.method(server: globex), grant: OAuthGrant(clientId: "harness"), userId: "steve"),
                        access: OAuthAccess(token: "harness", expiresAt: nil), name: "Globex")
                    if arguments.contains("-waitlisted") { try await addWaitlisted() }
                }
                try await account.switchAccount(to: connection.id)
                // Kept as the account's own: the coordinator applies that over the window's style.
                if arguments.contains("-dark") { account.localSettings.themePreference = .dark }
                let coordinator = AppCoordinator(window: window, context: context)
                self.coordinator = coordinator
                coordinator.start()
                if arguments.contains("-dark") { window.overrideUserInterfaceStyle = .dark }
                // `-offline`: the header's longest status, "Waiting for network…".
                if arguments.contains("-offline") { NetworkPath.shared.force(false) }
                // `-shell -link <happy link's path>`: opened from outside the app, by its web link on this server.
                if let path = value("-link", in: arguments), let link = HappyLink("happy://" + path),
                   let web = CloudWebLink.format(link, server: "acme"), let url = URL(string: web) {
                    try? await Task.sleep(for: .seconds(2))
                    Session.session(for: connection.id, context: context)?.link.want(.online)
                    _ = coordinator.open(url)
                }
                if arguments.contains("-tour") {
                    if arguments.contains("-waitlisted") { await waitlistTour(window: window, context: context, alone: false) }
                    else { await tour(window: window, context: context) }
                }
                // `-shell -open channel:<id>`: messaging's screens in the app's own shell, the iPad's main panel beside home.
                if arguments.contains("-shell"), let open = value("-open", in: arguments) {
                    try? await Task.sleep(for: .seconds(2))
                    guard let shell = window.rootViewController as? ShellViewController, let home = shell.agentHome,
                          let session = Session.session(for: connection.id, context: context) else { return }
                    // `-online`: the link as a live one, so headers say what they say then, not "connecting…".
                    if arguments.contains("-online") { session.link.want(.online) }
                    // `-shell -open chat`: Chief of Staff's conversation there too, for its header beside a channel's.
                    if open.hasPrefix("share:") {
                        // `-shares -open share:<screen>`: Share anything's screens, every chat's draft kept.
                        await ClusterShares.seed(session)
                        shell.setStack([home] + ClusterShares.open(String(open.dropFirst("share:".count)), session: session), animated: false)
                    } else if ClusterServerDocuments.served, await ClusterServerDocuments.open(open, session: session, home: home, window: window, show: { shell.setStack([home, $0], animated: false) }) {
                    } else if open == "forwardtask" {
                        shell.setStack([home, ChatViewController(session: session, agentId: "t1-agent", title: "Plan the launch", spaceId: nil, intro: nil)], animated: false)
                    } else if open == "chat" {
                        shell.setStack([home, ChatViewController(session: session, agentId: ClusterChat.agentId, title: "Chief of Staff", spaceId: nil, intro: nil)], animated: false)
                    } else {
                        await openMessaging(open, session: session, arguments: arguments) { shell.setStack([home] + $0, animated: false) }
                    }
                    // `-bubbles`: every bubble's frame, to `bubbles.txt`, for an agent's conversation against a DM.
                    if arguments.contains("-bubbles") {
                        try? await Task.sleep(for: .seconds(4))
                        Self.writeBubbles(in: window)
                    }
                }
                return
            }
            guard let session = Session.session(for: connection.id, context: context) else { return }
            // `-plain`: Always use bubbles off.
            if arguments.contains("-plain") { session.localSettings.alwaysBubbles = false }
            let home = AgentHomeViewController(context: context, id: connection.id)
            let navigation = UINavigationController(rootViewController: home)
            AppCoordinator.applyAppearance(to: navigation.navigationBar)
            window.rootViewController = navigation
            if arguments.contains("-dark") { window.overrideUserInterfaceStyle = .dark }
            window.layoutIfNeeded()
            let open = arguments.firstIndex(of: "-open").flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil }
            try? await Task.sleep(for: .seconds(1))
            if let steps = value("-steps", in: arguments) { await walk(steps, home: home, window: window, arguments: arguments) }
            // `-online`: the link as a live one, so titles say what they say then, not "Connecting…".
            if arguments.contains("-online") { session.link.want(.online) }
            // `-find <query>` (`-quests` or `-search`): typed into home's search, as a person types it; `-scope`: what it looks for.
            if let query = value("-find", in: arguments) {
                try? await Task.sleep(for: .seconds(2))
                home.search.begin()
                try? await Task.sleep(for: .seconds(1))
                if query != "-" { home.search.field.insertText(query) }
                if let scope = value("-scope", in: arguments) {
                    try? await Task.sleep(for: .seconds(1))
                    ClusterSearch.pick(scope, in: window)
                }
            }
            ClusterWidgets.measureIfAsked()
            if ClusterWidgetLife.served { return await ClusterWidgetLife.run(home: home, session: session, navigation: navigation, window: window) }
            switch open {
            // `-places -open handbook|handbook:<page>|memory|memory:<entity>|files|files:<vault>`: the team's places,
            // `-table` Memory's table, `-select <entity>` one picked on its graph (`-zoom <factor>` in on it).
            case let open? where ["handbook", "memory", "files"].contains(open.split(separator: ":").first.map(String.init) ?? ""):
                let parts = open.split(separator: ":", maxSplits: 1).map(String.init)
                switch parts[0] {
                case "handbook":
                    let handbook = HandbookViewController(session: session)
                    navigation.pushViewController(handbook, animated: false)
                    guard parts.count == 2 else { break }
                    try? await Task.sleep(for: .seconds(1.5))
                    handbook.open("page:\(parts[1])")
                case "memory":
                    if parts.count == 2 {
                        navigation.pushViewController(MemoryEntityViewController(session: session, entityId: parts[1]), animated: false)
                        break
                    }
                    let memory = MemoryViewController(session: session)
                    navigation.pushViewController(memory, animated: false)
                    if arguments.contains("-table") { memory.show(.table) }
                    // `-class <id>`: the table of that class.
                    if let kind = value("-class", in: arguments) {
                        try? await Task.sleep(for: .seconds(1.5))
                        memory.pick(kind)
                    }
                    if let id = value("-select", in: arguments) {
                        try? await Task.sleep(for: .seconds(1.5))
                        memory.graphView.select(id)
                        if let zoom = value("-zoom", in: arguments).flatMap(Double.init) { memory.graphView.zoomOnSelection(CGFloat(zoom)) }
                    }
                default:
                    let files = FilesViewController(session: session)
                    navigation.pushViewController(files, animated: false)
                    guard parts.count == 2 else { break }
                    try? await Task.sleep(for: .seconds(1.5))
                    files.open("vault:\(parts[1])")
                }
            case "quests":
                // `-quests -open quests`: the Quests page.
                navigation.pushViewController(QuestsViewController(session: session), animated: false)
            case let open? where ClusterServerDocuments.served:
                try? await Task.sleep(for: .seconds(1))
                _ = await ClusterServerDocuments.open(open, session: session, home: home, window: window) { navigation.pushViewController($0, animated: false) }
            case "widgets":
                // `-widgetscripts`: the Widgets page, one of each shape.
                navigation.pushViewController(WidgetsViewController(session: session), animated: false)
            case "drawer":
                // The phone's drawer open over home, its places listed.
                PhoneDrawer.of(navigation)?.open(animated: false)
            case "plugins":
                let store = PluginsViewController(session: session)
                navigation.pushViewController(store, animated: false)
                try? await Task.sleep(for: .seconds(1))
                // `-segment installed|team`, `-search <text>`, `-scrolled` halfway down.
                if let segment = value("-segment", in: arguments).flatMap(PluginStoreSegment.init(rawValue:)) { store.show(segment) }
                if let text = value("-search", in: arguments) { store.search(text) }
                if arguments.contains("-scrolled"), let scroll = store.view.subviews.compactMap({ $0 as? UIScrollView }).first {
                    scroll.setContentOffset(CGPoint(x: 0, y: max(0, scroll.contentSize.height - scroll.bounds.height) * 0.5), animated: false)
                }
            case "hold":
                // `-holdrow <title>`: the hold on that row, its menu up; `-holdbot`: on the helper bot.
                try? await Task.sleep(for: .seconds(2))
                if arguments.contains("-holdbot") {
                    var bot = Row(id: "bot:helper", nodeId: "bot:helper", kind: .space, label: "Release helper", mark: .placeholder(seed: "helper"), targetKind: "bot")
                    bot.targetId = "helper"
                    bot.editable = true
                    if let worn = ClusterEntityIcons.botIcon {
                        bot.mark = .icon(path: EntityIconTarget.bot("helper").path, face: EntityFace(color: worn.color, darkColor: ClusterEntityIcons.dark(worn.color)))
                    }
                    home.home.holdMenu(label: bot.label, row: bot)
                } else if let label = value("-holdrow", in: arguments) {
                    home.home.holdMenu(label: label)
                }
                if let item = value("-holdpick", in: arguments) {
                    try? await Task.sleep(for: .seconds(1))
                    ClusterSidebarFolders.pick(item, in: window)
                }
            case "folderedit":
                try? await Task.sleep(for: .seconds(2))
                await ClusterSidebarFolders.edit(value("-holdrow", in: arguments) ?? "", session: session, host: navigation, arguments: arguments)
            case "botpicker":
                // Edit name and picture… for the helper bot.
                try? await Task.sleep(for: .seconds(1))
                let actions = EntityIconActions(session: session, controller: navigation)
                ClusterEntityIcons.keep(actions)
                let worn = ClusterEntityIcons.botIcon
                let mark: Row.Mark = worn.map { .icon(path: EntityIconTarget.bot("helper").path, face: EntityFace(color: $0.color, darkColor: ClusterEntityIcons.dark($0.color))) }
                    ?? .placeholder(seed: "helper")
                actions.choose(.init(target: .bot("helper"), name: "Release helper", renamable: true, mark: mark, pick: worn.map(EntityPick.icon), removable: worn != nil,
                                     icons: true, art: true, emoji: true))
            case "spacepicker":
                // Edit for a Space, its name editable.
                try? await Task.sleep(for: .seconds(1))
                let actions = EntityIconActions(session: session, controller: navigation)
                ClusterEntityIcons.keep(actions)
                actions.choose(.init(target: .space("s1"), name: "Launch board", renamable: true, mark: .glyph("layers"), pick: nil, removable: false,
                                     icons: true, version: "v1", art: true, emoji: true))
            case "iconpicker":
                session.link.want(.online)
                await ClusterEntityIcons.open(session: session, host: navigation)
            case "pipelines":
                let pipelines = PipelinesViewController(session: session)
                navigation.pushViewController(pipelines, animated: false)
                // `-bottom`: to the last run, which reads the next page, then to its end.
                if arguments.contains("-bottom") {
                    for id in ["run:r8", "run:r11"] {
                        try? await Task.sleep(for: .seconds(2))
                        pipelines.list.scroll(to: id, animated: false)
                    }
                }
                // `-select <row>`: as a tap on that row.
                if let row = value("-select", in: arguments) {
                    try? await Task.sleep(for: .seconds(2))
                    pipelines.list.onSelect?(row)
                }
            case "automaton":
                // Release Captain's chat (`-automata`), as its row on the Automations page opens it:
                // `-canvas` switched to its canvas, `-toggleAfter S` switched after S seconds,
                // `-focus <widget>` glided to a widget, `-zoom S` zoomed by S about the middle.
                // `-list` stays on the page. `-cold`: opened at once by its agent alone, as a
                // notification does; `-slowAutomata S` then answers the list S seconds late.
                session.link.want(.online)
                if arguments.contains("-cold") {
                    navigation.pushViewController(ChatViewController(session: session, agentId: AutomataFixtures.captain.agentId ?? "", title: "", spaceId: nil, intro: nil), animated: false)
                } else {
                    let automations = AutomationsViewController(session: session)
                    navigation.pushViewController(automations, animated: false)
                    for _ in 0..<40 where session.home.automataListed == nil { try? await Task.sleep(for: .milliseconds(250)) }
                    if arguments.contains("-list") { break }
                    try? await Task.sleep(for: .seconds(1))
                    automations.list.onSelect?("automaton:\(AutomataFixtures.captain.id)")
                    try? await Task.sleep(for: .seconds(1))
                }
                guard let chat = navigation.topViewController as? ChatViewController else { break }
                try? await Task.sleep(for: .seconds(1.5))
                await ClusterStickers.drive(arguments, host: chat, session: session, composer: chat.stickers, card: chat.card)
                if arguments.contains("-canvas") { chat.automatonScreen?.show(.canvas, animated: false) }
                if let seconds = value("-toggleAfter", in: arguments).flatMap(Double.init) {
                    try? await Task.sleep(for: .seconds(seconds))
                    chat.automatonScreen?.toggle()
                }
                try? await Task.sleep(for: .seconds(1))
                if arguments.contains("-fit") { chat.automatonScreen?.canvasView?.fit(animated: true) }
                if let widget = value("-focus", in: arguments) { chat.automatonScreen?.canvasView?.focus(widget, animated: true) }
                if let zoom = value("-zoom", in: arguments).flatMap(Double.init) {
                    try? await Task.sleep(for: .seconds(1))
                    chat.automatonScreen?.canvasView?.zoom(by: zoom)
                }
                // `-answer <widget>`: the form there answered, as a tap on its last option and its button would.
                if let widget = value("-answer", in: arguments), let id = chat.automatonScreen?.automaton.id {
                    try? await Task.sleep(for: .seconds(1))
                    let form = GenUIForm.of(identity: "automaton/\(id)/\(widget)")
                    form.pick("track", "production")
                    form.set("notes", .text("Crash-free at 99.7%."))
                    // Down to its button, as a person scrolls the widget to reach it.
                    func contents(_ view: UIView) -> [AutomatonGenUIContent] {
                        (view as? AutomatonGenUIContent).map { [$0] } ?? view.subviews.flatMap(contents)
                    }
                    if let canvas = chat.automatonScreen?.canvasView,
                       let scroll = contents(canvas).first(where: { $0.block.form === form })?.subviews.compactMap({ $0 as? UIScrollView }).first {
                        scroll.setContentOffset(CGPoint(x: 0, y: max(0, scroll.contentSize.height - scroll.bounds.height)), animated: true)
                    }
                    try? await Task.sleep(for: .seconds(0.6))
                    form.submit(element: "go")
                }
            case "ordinary":
                // `-looks`: an agent's own conversation, with its work in sight.
                session.link.want(.online)
                navigation.pushViewController(ChatViewController(session: session, agentId: ClusterAutomataLooks.ordinaryId, title: "Ship 2026.12.6", spaceId: nil, intro: nil), animated: false)
            case "botsettings":
                // The helper bot's settings, its picture tapped with `-tapphoto`.
                let page = BotSettingsViewController(session: session, botId: "helper", mark: .placeholder(seed: "helper"))
                navigation.pushViewController(page, animated: false)
                try? await Task.sleep(for: .seconds(1.5))
                if arguments.contains("-tapphoto") { page.photoButton.sendActions(for: .touchUpInside) }
            case "chat":
                // Chief of Staff's conversation; `-toggle <message>` opens one, `-tap <run>` opens a result's run.
                let chat = ChatViewController(session: session, agentId: ClusterChat.agentId, title: "Chief of Staff", spaceId: nil, intro: nil)
                navigation.pushViewController(chat, animated: false)
                try? await Task.sleep(for: .seconds(1.5))
                if let id = value("-toggle", in: arguments) { chat.act(.toggleTool(id)) }
                if let run = value("-tap", in: arguments) { chat.act(.openPipelineRun(runId: run, pipelineName: nil)) }
                await ClusterStickers.drive(arguments, host: chat, session: session, composer: chat.stickers, card: chat.card)
            case let open? where open.hasPrefix("pipeline:"):
                // `pipeline:deploy`, `pipeline:deploy:v7` (a version), `pipeline:deploy:migrate` (a node of the head).
                let parts = open.split(separator: ":").map(String.init)
                navigation.pushViewController(PipelinesViewController(session: session), animated: false)
                var page = PipelineViewController(session: session, pipelineId: parts[1])
                navigation.pushViewController(page, animated: false)
                try? await Task.sleep(for: .seconds(1.5))
                if parts.count == 3 {
                    page.open(parts[2].hasPrefix("v") ? .version(Int(parts[2].dropFirst()) ?? 1) : .definitionNode(version: nil, nodeId: parts[2]))
                    page = navigation.topViewController as? PipelineViewController ?? page
                    try? await Task.sleep(for: .seconds(1.5))
                }
                // A scroll made here says nothing to the page, as a reader's does: it's told, so it reads the next page of runs.
                if let row = value("-scroll", in: arguments) {
                    page.list.scroll(to: row, animated: false)
                    page.list.onScroll?()
                }
                if arguments.contains("-bottom") {
                    for _ in 0..<2 {
                        page.list.list.scrollToBottom(animated: false)
                        page.list.onScroll?()
                        try? await Task.sleep(for: .seconds(1.5))
                    }
                    page.list.list.scrollToBottom(animated: false)
                }
                if let row = value("-select", in: arguments) { page.list.onSelect?(row) }
            case let open? where open.hasPrefix("run:") || open.hasPrefix("node:"):
                let parts = open.split(separator: ":").map(String.init)
                let list = PipelinesViewController(session: session)
                navigation.pushViewController(list, animated: false)
                let run: PipelineRunViewController
                if arguments.contains("-viarow") {
                    // As a tap on its row in the list, which knows its pipeline's name.
                    try? await Task.sleep(for: .seconds(1.5))
                    list.list.onSelect?(PipelineListItems.runId(parts[1]))
                    try? await Task.sleep(for: .seconds(0.5))
                    guard let shown = navigation.topViewController as? PipelineRunViewController else { break }
                    run = shown
                } else {
                    run = PipelineRunViewController(session: session, runId: parts[1])
                    navigation.pushViewController(run, animated: false)
                }
                if parts.count == 3 {
                    let node = PipelineNodeViewController(session: session, run: run.feed, nodeId: parts[2])
                    navigation.pushViewController(node, animated: false)
                    try? await Task.sleep(for: .seconds(1.5))
                    if let seq = value("-toggle", in: arguments).flatMap(Int.init) { node.open(.command(seq: seq)) }
                    if arguments.contains("-bottom") {
                        try? await Task.sleep(for: .seconds(0.5))
                        node.list.list.scrollToBottom(animated: false)
                    }
                    if let row = value("-select", in: arguments) { node.list.onSelect?(row) }
                } else {
                    try? await Task.sleep(for: .seconds(1.5))
                    if let row = value("-scroll", in: arguments) { run.list.scroll(to: row, animated: false) }
                    if arguments.contains("-abort") { run.open(.abort) }
                    if arguments.contains("-aborted") { await run.feed.abort() }
                    if let row = value("-select", in: arguments) { run.list.onSelect?(row) }
                }
            case let open? where open.hasPrefix("bot:"):
                // A bot's profile (`bot:helper`), and its settings with `-edit`.
                let id = String(open.dropFirst("bot:".count))
                guard let row = session.home.allRows.first(where: { $0.targetKind == "bot" && $0.targetId == id }), let agentId = row.agentId else { break }
                navigation.pushViewController(ChatViewController(session: session, agentId: agentId, title: row.label, spaceId: nil, intro: nil), animated: false)
                navigation.pushViewController(SessionDetailViewController(session: session, agentId: agentId, title: row.label, spaceId: nil), animated: false)
                if arguments.contains("-edit") {
                    try? await Task.sleep(for: .seconds(1))
                    let page = BotSettingsViewController(session: session, botId: id, mark: row.mark)
                    navigation.pushViewController(page, animated: false)
                    if let text = value("-append", in: arguments) {
                        try? await Task.sleep(for: .seconds(1))
                        page.instructionsView.becomeFirstResponder()
                        page.instructionsView.text += text
                        page.textViewDidChange(page.instructionsView)
                        if arguments.contains("-save") { await page.save() }
                    }
                }
            case let open? where open.hasPrefix("channel:") || open == "createchannel":
                await openMessaging(open, session: session, arguments: arguments) { navigation.setViewControllers([home] + $0, animated: false) }
            case "newtab":
                // The New Tab page; `-bottom` scrolls to its last row.
                let page = NewTabViewController(session: session)
                navigation.pushViewController(page, animated: false)
                guard arguments.contains("-bottom") else { break }
                try? await Task.sleep(for: .seconds(1))
                guard let list = Self.find(UIScrollView.self, in: page.view) else { break }
                list.setContentOffset(CGPoint(x: 0, y: max(-list.adjustedContentInset.top, list.contentSize.height + list.adjustedContentInset.bottom - list.bounds.height)), animated: false)
            case "channelpicker", "dmpicker":
                // Its Channel's or DM's picker, over it; `-query <words>` searches.
                let picker = MessagingPickerViewController(session: session, kind: open == "channelpicker" ? .channel : .dm)
                navigation.setViewControllers([home, NewTabViewController(session: session), picker], animated: false)
                if let words = value("-query", in: arguments) {
                    try? await Task.sleep(for: .seconds(1))
                    picker.navigationItem.searchController?.searchBar.text = words
                }
            case "newwork" where arguments.contains("-arttiming"):
                // `-arttiming`: new work pushed from home, five times, each
                // timed from the push to the frame every card's art is drawn.
                await artTiming(session: session, navigation: navigation)
            case "newwork":
                // `-private`: Private picked, as in its bar.
                // New work on a server whose bots its admin bot makes: a task, no Task | Bot.
                let task = NewTask(client: session.client)
                // `-draft <words>`: words kept from before wait in its composer.
                if let words = value("-draft", in: arguments) {
                    await session.drafts.keep(task.agentId, Draft(text: words, updatedAt: Date().timeIntervalSince1970 * 1000, synced: true))
                }
                if arguments.contains("-private") { task.choice = .init(isPrivate: true) }
                let chat = await NewWork.chat(session, task: task, keyboard: true)
                // `-nokeyboard`: as it stands once the keyboard went down.
                if arguments.contains("-nokeyboard") { chat.focusesOnOpen = false }
                // `-push`: pushed from home as the app does, once home has settled.
                let pushes = arguments.contains("-push")
                if pushes { try? await Task.sleep(for: .seconds(4)) }
                navigation.pushViewController(chat, animated: pushes)
                // `-expand`: home cards' stack tapped open; `-start`, the first card's action tapped.
                if arguments.contains("-expand") || arguments.contains("-start") {
                    try? await Task.sleep(for: .seconds(1.5))
                    guard let cards = Self.find(HomeCardsView.self, in: chat.view) else { break }
                    cards.setExpanded(true, animated: true)
                    if arguments.contains("-start"), let first = cards.cards.first {
                        try? await Task.sleep(for: .seconds(1))
                        cards.onStart?(first)
                    }
                }
            case "instructions", "security":
                let page = PolicyDocumentViewController(document: open == "security" ? .security : .instructions, session: session)
                navigation.pushViewController(page, animated: false)
                if let text = value("-append", in: arguments) {
                    try? await Task.sleep(for: .seconds(1))
                    page.textView.becomeFirstResponder()
                    page.textView.text += text
                    page.textViewDidChange(page.textView)
                    if arguments.contains("-save") { await page.save() }
                }
            case "settings":
                navigation.pushViewController(SettingsViewController(context: context, computer: connection.id), animated: false)
                try? await Task.sleep(for: .seconds(1.5))
                if let scroll = navigation.topViewController?.view.subviews.compactMap({ $0 as? UIScrollView }).first {
                    scroll.setContentOffset(CGPoint(x: 0, y: max(0, scroll.contentSize.height - scroll.bounds.height + scroll.adjustedContentInset.bottom) * 0.55), animated: false)
                }
            case "providers":
                let providers = ProvidersViewController(session: session)
                navigation.pushViewController(providers, animated: false)
                try? await Task.sleep(for: .seconds(1))
                if arguments.contains("-choose") { providers.choose() }
                if arguments.contains("-custom") {
                    providers.addCustom()
                    try? await Task.sleep(for: .seconds(1))
                    if let form = navigation.topViewController as? FieldsFormViewController { fill(form, arguments: arguments) }
                }
            case let open? where open.hasPrefix("plugin:"):
                navigation.pushViewController(PluginsViewController(session: session), animated: false)
                PluginScreens.open(pluginId: String(open.dropFirst("plugin:".count)), session: session, from: navigation)
                await act(on: navigation, session: session, arguments: arguments)
            default:
                break
            }
            // `-keep <name>`: what the opened screen shows once it settles, as `Documents/<name>.png` (a device).
            if let name = value("-keep", in: arguments) {
                try? await Task.sleep(for: .seconds(4))
                Self.keep(window, as: name)
            }
        } catch {
            print("CLUSTER_HARNESS error: \(error)")
        }
    }

    /// `-waitlisted -tour` / `-waitlistOnly -tour`, saying each step on
    /// stdout (`TOUR <step>`) for screenshots between them. Beside a
    /// connection: the switcher's menu with @hello's Waitlist row, the row
    /// tapped (its waitlist full screen, Close, no Set up), Close. Alone:
    /// the slides, Connect, its Sign in (never the waitlist), Back to
    /// Connect.
    private func waitlistTour(window: UIWindow, context: AppContext, alone: Bool) async {
        func pause(_ seconds: Double = 3) async { try? await Task.sleep(for: .seconds(seconds)) }
        func say(_ step: String) { print("TOUR \(step)"); fflush(stdout) }
        func find(_ identifier: String, in view: UIView?) -> UIView? {
            guard let view else { return nil }
            if view.accessibilityIdentifier == identifier { return view }
            return view.subviews.lazy.compactMap { find(identifier, in: $0) }.first
        }
        func top() -> UIViewController? {
            var top = window.rootViewController
            while let next = top?.presentedViewController { top = next }
            return top
        }
        await pause(4)
        if alone {
            say("start")
            await pause()
            let shell = window.rootViewController as? ShellViewController
            (shell?.phone.topViewController as? StartViewController)?.goOn()
            await pause(1)
            say("connect")
            (shell?.phone.topViewController as? ConnectViewController)?.secondary.onTap?()
            await pause(4)
            say("sign in")
            await pause()
            let phone = (window.rootViewController as? ShellViewController)?.phone
            phone?.popViewController(animated: true)
            await pause(2)
            say("back")
            await pause()
            say("done")
            return
        }
        say("menu")
        let phone = (window.rootViewController as? ShellViewController)?.phone
        func face(in view: UIView?) -> AccountSwitcherButton? {
            guard let view else { return nil }
            if let face = view as? AccountSwitcherButton { return face }
            return view.subviews.lazy.compactMap { face(in: $0) }.first
        }
        let face = face(in: phone?.view)
        if #available(iOS 17.4, *) { face?.performPrimaryAction() }
        await pause(4)
        face?.contextMenuInteraction?.dismissMenu()
        await pause(1)
        guard let controller = phone else { return }
        let switcher = AccountSwitcher(context: context, controller: controller)
        tourSwitcher = switcher
        let rows = switcher.menuElements().compactMap { ($0 as? UIMenu)?.children }.flatMap { $0 }.compactMap { $0 as? UIAction }
        say("rows \(rows.map { "\($0.title)|\($0.subtitle ?? "")|\($0.state == .on)" })")
        rows.first { $0.title == "@hello" }?.performWithSender(nil, target: nil)
        await pause(4)
        say("waitlist \(String(describing: top()))")
        await pause()
        let close = ((top() as? UINavigationController)?.topViewController)?.navigationItem.leftBarButtonItem
        close?.primaryAction?.performWithSender(nil, target: nil)
        await pause(2)
        say("closed")
        await pause()
        say("done")
    }

    /// Happy Messaging's screens (`-messaging`): a channel or DM
    /// (`-open channel:general`; `channel:humans` is every kind of row, `channel:trio` a DM of three,
    /// `channel:design` an empty one), its messages three seconds late with `-slowmessages`,
    /// at its foot with `-bottom`, this far up from it with `-up 400`, an
    /// attachment opened with `-media attachment/sha256:photo`, its settings with `-settings`, its
    /// composer with "@" typed and two files uploading in the transcript with `-compose`;
    /// `channel:release` with `-replies` holds quotes and forwarded messages (`-act rel40 Reply`
    /// runs what a hold on a message offers; `-refuseforward launch`, `-replygone`);
    /// a new channel (`-open createchannel`). `-tapname hservice13` taps a
    /// service line's person's name; `-tapname hnine -tapindex 1` a message's. `show` sets them over home.
    private func openMessaging(_ open: String, session: Session, arguments: [String], show: ([UIViewController]) -> Void) async {
        guard open.hasPrefix("channel:") else {
            if open == "createchannel" { show([CreateChannelViewController(session: session)]) }
            // `-presence`: a person's profile, the reader's own and their status (`ClusterPresence`).
            if let screens = await ClusterPresence.screens(open, session: session) { show(screens) }
            return
        }
        let id = String(open.dropFirst("channel:".count))
        // A channel asks for its pins as it loads, so health's word comes first.
        for _ in 0..<50 where ClusterPins.served && !session.home.serves("messagePins") { try? await Task.sleep(for: .milliseconds(200)) }
        let channel = ChannelViewController(session: session, channelId: id)
        show(arguments.contains("-settings") ? [channel, ChannelSettingsViewController(session: session, channelId: id)] : [channel])
        if arguments.contains("-jump") {
            // The reader's own photo, prepared as the composer prepares one,
            // on its way while the transcript is measured.
            let library = session.engine.messaging
            let size = arguments.contains("-nosend") ? 0 : ClusterServer.writeJumpSent()
            let attachment = OutgoingAttachment(fileURL: ClusterServer.jumpSent, name: "IMG_0001.jpg", mimeType: "image/jpeg", size: size)
            if size > 0, let file = try? await ChannelUploadPreparation.copy(attachment, into: library.attachmentDirectory) {
                await library.feed(for: id).send(text: "", mentions: [], files: [file])
            }
            Task { await JumpRecorder(channel: channel).record(after: 2.5, for: 16) }
        }
        if arguments.contains("-bottom") {
            try? await Task.sleep(for: .seconds(1.5))
            channel.transcript.scrollToNewest(animated: false)
        }
        // `-openartifact`: the 3D model #launch-deck names, opened as its card's tap opens it.
        if arguments.contains("-openartifact") {
            try? await Task.sleep(for: .seconds(2))
            channel.openArtifact(Artifact(id: ClusterServer.modelArtifact, version: 1, type: "file", title: "Desk scene", followsLatest: true), session: session)
        }
        if let up = value("-up", in: arguments).flatMap(Double.init) {
            try? await Task.sleep(for: .seconds(1.5))
            channel.transcript.scroll(toDistanceFromNewest: up)
        }
        if let index = arguments.firstIndex(of: "-act"), arguments.indices.contains(index + 2) {
            // What a hold on the message offers, run as its item's tap runs it.
            try? await Task.sleep(for: .seconds(3))
            channel.heldActions(arguments[index + 1]).first { $0.title == arguments[index + 2] }?.run()
        }
        if let id = value("-tapname", in: arguments) {
            // A person in row `id` tapped where they are drawn (a service
            // line's name, or a message's mention, face or name, the
            // `-tapindex`th of them), as a finger's tap is told
            // (`ChatPlanView.action(at:)`); each one's answer is logged.
            try? await Task.sleep(for: .seconds(3))
            func canvas(in view: UIView) -> ChatPlanView? { view as? ChatPlanView ?? view.subviews.lazy.compactMap { canvas(in: $0) }.first }
            guard let row = channel.transcript.list.loadedItemViews.compactMap({ $0 as? AgentChatRowView }).first(where: { $0.row.plan.id == id }),
                  let plan = canvas(in: row), let hits = plan.plan?.hits else { return print("TAPNAME none") }
            let people = hits.filter { if case .openPerson = $0.action { true } else { false } }.map { CGPoint(x: $0.frame.midX, y: $0.frame.midY) }
            for point in people { print("TAPNAME at=\(point) \(String(describing: plan.action(at: point)))") }
            let index = value("-tapindex", in: arguments).flatMap(Int.init) ?? 0
            if people.indices.contains(index), let action = plan.action(at: people[index]) { channel.transcriptTapped(action) }
        }
        if let id = value("-opencall", in: arguments) {
            // Call message `id`'s card tapped where its band is drawn, as a finger's
            // tap is told: a live call joins, an ended one opens its recording.
            try? await Task.sleep(for: .seconds(3))
            func canvas(in view: UIView) -> ChatPlanView? { view as? ChatPlanView ?? view.subviews.lazy.compactMap { canvas(in: $0) }.first }
            guard let row = channel.transcript.list.loadedItemViews.compactMap({ $0 as? AgentChatRowView }).first(where: { $0.row.plan.id == id }),
                  let plan = canvas(in: row), let hit = plan.plan?.hits.first(where: { if case .openCall = $0.action { true } else { false } }),
                  let action = plan.action(at: CGPoint(x: hit.frame.midX, y: hit.frame.midY)) else { return print("OPENCALL none") }
            channel.transcriptTapped(action)
        }
        if arguments.contains("-measure") {
            // Each own bubble's, picture's and card's trailing edge, from the
            // views on screen, to a file the screenshot script reads.
            try? await Task.sleep(for: .seconds(3))
            var lines: [String] = []
            for row in channel.transcript.list.loadedItemViews.compactMap({ $0 as? AgentChatRowView }) where row.row.plan.mine {
                let fill = row.row.plan.items.compactMap { item -> ColorToken? in if case .box(let box) = item, box.radii != nil { box.fill } else { nil } }.first
                for item in row.row.plan.items {
                    let (kind, local): (String, CGRect?) = switch item {
                    case .box(let box) where box.radii != nil: (box.fill == Palette.ownBubble ? "bubble" : "other", box.frame)
                    case .box(let box) where box.frame.height == ResultCardLayout.height && fill == nil: ("card", box.frame)
                    case .media(_, let frame): ("media", frame)
                    case .text(let text, let frame) where frame.height > 18: ("text used=\(text.size.width)", frame)
                    default: ("", nil)
                    }
                    guard let local else { continue }
                    let frame = channel.view.convert(local, from: row)
                    lines.append("\(row.row.plan.id) \(kind) x=\(frame.minX) y=\(frame.minY) w=\(frame.width) h=\(frame.height) maxX=\(frame.maxX) fromRight=\(channel.view.bounds.width - frame.maxX)")
                }
            }
            try? lines.joined(separator: "\n").write(to: TestScratch.driver.appendingPathComponent("measure.txt"), atomically: true, encoding: .utf8)
        }
        if let key = value("-media", in: arguments) {
            try? await Task.sleep(for: .seconds(1.5))
            channel.transcriptTapped(.openMedia(key))
        }
        await ClusterStickers.drive(arguments, host: channel, session: session, composer: channel.stickers, card: channel.card)
        guard arguments.contains("-compose") else { return }
        try? await Task.sleep(for: .seconds(1.5))
        let library = session.engine.messaging
        var files: [MessagingDraftFile] = []
        for (name, mime) in [("Launch banner.png", "image/png"), ("Press kit.pdf", "application/pdf")] {
            let fileId = ClientID.make()
            let folder = library.attachmentDirectory.appendingPathComponent(fileId, isDirectory: true)
            let url = folder.appendingPathComponent("content").appendingPathExtension((name as NSString).pathExtension)
            let bytes = mime.hasPrefix("image/") ? ClusterServer.picture(poster: false) ?? Data() : Data(repeating: 0x25, count: 180_000)
            try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try? bytes.write(to: url)
            if let file = try? MessagingDraftFile(id: fileId, url: url, name: name, mime: mime, size: bytes.count, poster: nil) { files.append(file) }
        }
        await library.feed(for: id).send(text: "Launch banner and press kit", mentions: [], files: files)
        channel.card.focus()
        channel.card.textView.insertText("Looks great @")
    }

    /// `-accounts -tour`, for a device no UI test can drive (screenshots
    /// of its screen are the pictures): ☰, the drawer's switcher and its
    /// menu, switching to Globex through the menu's own action, a place,
    /// the drawer over it and back to Acme, each a few seconds apart. It
    /// says each step on stdout (`TOUR <step>`).
    private func tour(window: UIWindow, context: AppContext) async {
        func pause(_ seconds: Double = 2.5) async { try? await Task.sleep(for: .seconds(seconds)) }
        func say(_ step: String) { print("TOUR \(step)") }
        func phone() -> UINavigationController? { (window.rootViewController as? ShellViewController)?.phone }
        func drawer() -> PhoneDrawer? { phone().flatMap(PhoneDrawer.of) }
        func menu() { phone()?.viewControllers.first?.navigationItem.leftBarButtonItems?.first?.primaryAction?.performWithSender(nil, target: nil) }
        func face(in view: UIView?) -> AccountSwitcherButton? {
            guard let view else { return nil }
            if let face = view as? AccountSwitcherButton { return face }
            return view.subviews.lazy.compactMap { face(in: $0) }.first
        }
        func pick(_ name: String) {
            guard let controller = phone() else { return }
            // Kept: the switch it starts holds it weakly.
            let switcher = AccountSwitcher(context: context, controller: controller)
            tourSwitcher = switcher
            let rows = switcher.menuElements().compactMap { ($0 as? UIMenu)?.children }.flatMap { $0 }.compactMap { $0 as? UIAction }
            rows.first { $0.title == name }?.performWithSender(nil, target: nil)
        }
        await pause(4)
        say("home acme")
        await pause()
        say("menu")
        menu()
        await pause()
        say("drawer switcher menu")
        let drawerFace = face(in: phone()?.view.subviews.first { $0.accessibilityIdentifier == "drawer" })
        if #available(iOS 17.4, *) { drawerFace?.performPrimaryAction() }
        await pause(3)
        drawerFace?.contextMenuInteraction?.dismissMenu()
        await pause(1)
        say("switch globex")
        pick("Globex")
        await pause(3)
        say("home globex, face menu")
        let homeFace = phone()?.viewControllers.first?.navigationItem.leftBarButtonItems?.last?.customView as? AccountSwitcherButton
        if #available(iOS 17.4, *) { homeFace?.performPrimaryAction() }
        await pause(3)
        homeFace?.contextMenuInteraction?.dismissMenu()
        await pause(1)
        say("menu, artifacts")
        menu()
        await pause()
        if let drawer = drawer(), let row = drawer.list.rows.first(where: { $0.id == "direct:artifacts" }) { drawer.select(row) }
        await pause()
        say("menu over artifacts")
        menu()
        await pause()
        say("switch acme")
        pick("Acme")
        await pause(3)
        say("done")
    }

    /// Walks the onboarding flow over `home`, a step every two seconds:
    /// `name:<name>` saves the profile, `provider:<id>` opens a provider's sheet from the AI step
    /// (`custom` the custom endpoint's), `fill` fills a form (`-fill`), `type:<field>=<text>` types
    /// into the open sheet's field, `sheet:<id>` taps its button, `sheetclose` closes it,
    /// `shot:<name>` keeps the window as `Documents/<name>.png` (a device),
    /// `photo` picks a profile picture, `plugin:<id>` opens a plugin from the
    /// plugins step, `install` and `setup:<method>` act on its page and
    /// `submit` sends a form, `email:<address>` invites (typed only with a
    /// trailing `+`), `focus` gives the invite field the keyboard and
    /// `keys:<text>` types into it a key at a time, `back` goes back, `skip` and `primary` tap the
    /// screen's actions.
    private func walk(_ steps: String, home: UIViewController, window: UIWindow, arguments: [String]) async {
        for step in steps.split(separator: ",") {
            try? await Task.sleep(for: .seconds(2))
            var top = (home.presentedViewController as? UINavigationController)?.topViewController
            // A plugin's setup sheet over its page: its top is what steps act on.
            if let sheet = top?.presentedViewController as? UINavigationController, step != "install", !step.hasPrefix("setup:") { top = sheet.topViewController }
            if step.hasPrefix("name:"), let profile = top as? CloudProfileViewController {
                profile.nameField.text.text = String(step.dropFirst("name:".count))
                profile.edited()
                await profile.submit()
            } else if step == "custom" || step.hasPrefix("provider:"), let inference = top as? OnboardingInferenceViewController {
                inference.open(ProviderRow.Provider(rawValue: step == "custom" ? "custom" : String(step.dropFirst("provider:".count))) ?? .chatGPT)
            } else if step.hasPrefix("type:"), let sheet = top?.presentedViewController as? OnboardingProviderSheetViewController {
                let typed = step.dropFirst("type:".count).split(separator: "=", maxSplits: 1).map(String.init)
                if typed.count == 2, let field = sheet.view.findView(identifier: "provider-sheet-\(typed[0])") as? UITextField { field.text = typed[1] }
            } else if step.hasPrefix("sheet:"), let sheet = top?.presentedViewController as? OnboardingProviderSheetViewController {
                (sheet.view.findView(identifier: "provider-sheet-\(step.dropFirst("sheet:".count))") as? UIControl)?.sendActions(for: .touchUpInside)
            } else if step == "sheetclose", let sheet = top?.presentedViewController as? OnboardingProviderSheetViewController {
                sheet.dismiss(animated: true)
            } else if step.hasPrefix("plugin:"), let plugins = top as? OnboardingPluginsViewController {
                plugins.view.findButton(identifier: "onboarding-plugin-\(step.dropFirst("plugin:".count))")?.tapped()
            } else if step == "install", let page = top as? PluginViewController, let plugin = page.session.plugins.state.catalog?.plugin(page.pluginId) {
                page.install(plugin)
            } else if step.hasPrefix("setup:"), let page = top as? PluginViewController, let catalog = page.session.plugins.state.catalog,
                      let installation = catalog.installations(of: page.pluginId).last,
                      let method = catalog.plugin(page.pluginId)?.authMethods.first(where: { $0.id == step.dropFirst("setup:".count) }) {
                page.setUp(installation, method: method)
            } else if step == "fill", let form = top as? FieldsFormViewController {
                fill(form, arguments: arguments)
            } else if step == "submit", let form = top as? FieldsFormViewController {
                form.connect()
            } else if step.hasPrefix("email:"), let teammates = top as? OnboardingTeammatesViewController {
                let address = step.dropFirst("email:".count)
                teammates.emailField.text.text = String(address.hasSuffix("+") ? address.dropLast() : address)
                teammates.edited()
                if !address.hasSuffix("+") { teammates.primary.tapped() }
            } else if step == "focus", let teammates = top as? OnboardingTeammatesViewController {
                teammates.emailField.text.becomeFirstResponder()
            } else if step.hasPrefix("keys:"), let field = (top as? OnboardingTeammatesViewController)?.emailField.text {
                // As typed: a key at a time through the field's input.
                for key in step.dropFirst("keys:".count) {
                    field.insertText(String(key))
                    try? await Task.sleep(for: .milliseconds(250))
                }
            } else if step.hasPrefix("shot:") {
                Self.keep(window, as: String(step.dropFirst("shot:".count)))
            } else if step == "back" {
                (home.presentedViewController as? UINavigationController)?.popViewController(animated: true)
            } else if step == "photo", let profile = top as? CloudProfileViewController {
                profile.choose(CloudProfileViewController.previewPhoto())
            } else if let notice = top as? CloudStageViewController {
                if step == "skip" { notice.secondary?.tapped() } else if step == "primary" { notice.primary.tapped() }
            }
        }
    }

    private static func keep(_ window: UIWindow, as name: String) {
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
        let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        try? image.pngData()?.write(to: documents.appendingPathComponent("\(name).png"))
    }

    /// On a plugin's page: `-expand <group>` opens a tool group and
    /// `-scrolled` scrolls halfway; `-configure` opens its setup sheet,
    /// `-method <id>` picks a method there and `-guide` opens that
    /// method's guide; `-setup <installation>:<method>` opens that setup,
    /// `-type <text>` types into its first field and `-submit` sends it;
    /// `-remove <installation>` asks to remove it; `-install` installs the
    /// plugin again.
    private func act(on navigation: UINavigationController, session: Session, arguments: [String]) async {
        func value(_ flag: String) -> String? { arguments.firstIndex(of: flag).flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil } }
        try? await Task.sleep(for: .seconds(1))
        guard let page = navigation.topViewController as? PluginViewController, let catalog = session.plugins.state.catalog else { return }
        if let group = value("-expand") { page.toggleGroup(group) }
        if arguments.contains("-scrolled"), let scroll = page.view.subviews.compactMap({ $0 as? UIScrollView }).first {
            try? await Task.sleep(for: .milliseconds(300))
            scroll.setContentOffset(CGPoint(x: 0, y: max(0, scroll.contentSize.height - scroll.bounds.height) * 0.55), animated: false)
        }
        if arguments.contains("-install"), let plugin = catalog.plugin(page.pluginId) { page.install(plugin) }
        if let target = value("-remove"), let installation = catalog.installations?.first(where: { $0.id == target }) { page.confirmRemove(installation) }
        if arguments.contains("-configure"), let sheet = page.presentConfigure() {
            try? await Task.sleep(for: .seconds(1))
            if let method = value("-method") { sheet.choose(method) }
            if arguments.contains("-guide") {
                try? await Task.sleep(for: .milliseconds(500))
                sheet.openChosenGuide()
            }
            return
        }
        guard let setup = value("-setup")?.split(separator: ":").map(String.init), setup.count == 2,
              let installation = catalog.installations?.first(where: { $0.id == setup[0] }),
              let method = catalog.plugin(installation.pluginId)?.authMethods.first(where: { $0.id == setup[1] }) else { return }
        page.setUp(installation, method: method)
        try? await Task.sleep(for: .seconds(1))
        let sheet = page.presentedViewController as? UINavigationController
        guard let form = (sheet ?? navigation).topViewController as? FieldsFormViewController else { return }
        // `-endpoint open` opens an endpoint field's list; any other value picks that one in it.
        if let endpoint = value("-endpoint") {
            try? await Task.sleep(for: .seconds(1))
            form.tapRow("field-secret_id")
            guard endpoint != "open" else { return }
            try? await Task.sleep(for: .seconds(1))
            (form.navigationController?.topViewController as? EndpointPickerViewController)?.tapRow("endpoint-\(endpoint)")
            try? await Task.sleep(for: .seconds(1))
        }
        if let text = value("-type"), let field = form.view.firstField() {
            field.text = text
            field.sendActions(for: .editingChanged)
        }
        if arguments.contains("-submit") { form.connect() }
    }
}

/// `-fill key=value,key=value` types into a form's fields; `-submit` sends it.
private func value(_ flag: String, in arguments: [String]) -> String? {
    arguments.firstIndex(of: flag).flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil }
}

@MainActor
private func fill(_ form: FieldsFormViewController, arguments: [String]) {
    let pairs = arguments.firstIndex(of: "-fill").flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil }?.split(separator: ",") ?? []
    for pair in pairs {
        let parts = pair.split(separator: "=", maxSplits: 1).map(String.init)
        guard parts.count == 2, let field = form.view.field(identifier: "form-field-\(parts[0])") else { continue }
        field.text = parts[1]
        field.sendActions(for: .editingChanged)
    }
    if arguments.contains("-submit") { form.connect() }
}

private extension UIView {
    func field(identifier: String) -> UITextField? {
        if let field = self as? UITextField, field.accessibilityIdentifier == identifier { return field }
        for child in subviews { if let found = child.field(identifier: identifier) { return found } }
        return nil
    }

    func findView(identifier: String) -> UIView? {
        if accessibilityIdentifier == identifier { return self }
        for child in subviews { if let found = child.findView(identifier: identifier) { return found } }
        return nil
    }

    func findButton(identifier: String) -> RoundButton? {
        if let button = self as? RoundButton, button.accessibilityIdentifier == identifier { return button }
        for child in subviews { if let found = child.findButton(identifier: identifier) { return found } }
        return nil
    }

    func firstField() -> UITextField? {
        if let field = self as? UITextField { return field }
        for child in subviews { if let found = child.firstField() { return found } }
        return nil
    }
}
/// `-jump`: every frame for a while, where each picture's tile is on
/// screen and where the transcript is scrolled to, while the slow loader
/// (`-slowmedia`) brings the pictures in and the reader's own send is
/// replaced by the server's copy. A tile is known by its row and its place
/// in it, so the same tile before and after the replacement is one.
/// Writes `jump.txt` in the run folder: per tile, its first frame, the most
/// it moved from it, and when its picture was drawn.
@MainActor
private final class JumpRecorder: NSObject {
    private let channel: ChannelViewController
    private var link: CADisplayLink?
    private var start = CACurrentMediaTime()
    private var duration: Double = 0
    private var continuation: CheckedContinuation<Void, Never>?
    private struct Track {
        var first: CGRect
        var keys: [String]
        var frames = 0
        var maxDelta: CGFloat = 0
        var loadedAt: Double?
        var seenAt: Double
        var loads: [String] = []
        var maxContentDelta: CGFloat = 0
        var firstContentY: CGFloat = 0
    }
    private var tracks: [String: Track] = [:]
    private var order: [String] = []
    private var firstOffset: Double?
    private var maxOffsetDelta: Double = 0
    private var frames = 0
    /// When the offset or the content's height changed, and to what.
    private var changes: [String] = []
    private var last: (offset: Double, height: Double)?

    init(channel: ChannelViewController) { self.channel = channel }

    func record(after delay: Double, for duration: Double) async {
        try? await Task.sleep(for: .seconds(delay))
        self.duration = duration
        start = CACurrentMediaTime()
        await withCheckedContinuation { continuation in
            self.continuation = continuation
            let link = CADisplayLink(target: self, selector: #selector(tick))
            link.add(to: .main, forMode: .common)
            self.link = link
        }
        write()
    }

    @objc private func tick() {
        let now = CACurrentMediaTime() - start
        frames += 1
        let list = channel.transcript.list
        let offset = list.currentScrollOffset
        if let firstOffset { maxOffsetDelta = max(maxOffsetDelta, abs(offset - firstOffset)) } else { firstOffset = offset }
        if last?.offset != offset || last?.height != list.contentHeight, changes.count < 40 {
            changes.append("t=\(String(format: "%.2f", now)) offset=\(offset) height=\(list.contentHeight) insetBottom=\(list.contentInsets.bottom)")
        }
        last = (offset, list.contentHeight)
        for row in list.loadedItemViews.compactMap({ $0 as? AgentChatRowView }) {
            let tiles = Self.tiles(in: row).sorted { ($0.frame.minY, $0.frame.minX) < ($1.frame.minY, $1.frame.minX) }
            for (index, tile) in tiles.enumerated() {
                let id = "\(row.row.plan.id)#\(index)"
                let frame = channel.view.convert(tile.bounds, from: tile)
                let key = tile.item?.key ?? "?"
                let contentY = frame.minY + CGFloat(offset)
                var track = tracks[id] ?? { order.append(id); return Track(first: frame, keys: [key], seenAt: now, firstContentY: contentY) }()
                track.frames += 1
                track.maxContentDelta = max(track.maxContentDelta, abs(contentY - track.firstContentY), abs(frame.minX - track.first.minX),
                                            abs(frame.width - track.first.width), abs(frame.height - track.first.height))
                track.maxDelta = max(track.maxDelta, abs(frame.minX - track.first.minX), abs(frame.minY - track.first.minY),
                                     abs(frame.width - track.first.width), abs(frame.height - track.first.height))
                if track.keys.last != key { track.keys.append(key); track.loadedAt = nil }
                if tile.pictureImage != nil, track.loadedAt == nil { track.loadedAt = now; track.loads.append("\(key.prefix(12))@\(String(format: "%.2f", now))") }
                tracks[id] = track
            }
        }
        guard now >= duration else { return }
        link?.invalidate()
        link = nil
        continuation?.resume()
        continuation = nil
    }

    private static func tiles(in view: UIView) -> [ChatMediaView] {
        view.subviews.flatMap { ($0 as? ChatMediaView).map { [$0] } ?? tiles(in: $0) }
    }

    private func write() {
        var lines = ["frames=\(frames) offsetMaxDelta=\(maxOffsetDelta)"] + changes
        for id in order {
            guard let track = tracks[id] else { continue }
            let f = track.first
            lines.append("tile \(id) keys=\(track.keys.joined(separator: ">")) frame=\(f.minX),\(f.minY),\(f.width)x\(f.height) frames=\(track.frames) "
                + "seenAt=\(String(format: "%.2f", track.seenAt)) loads=\(track.loads.joined(separator: ",")) screenMaxDelta=\(track.maxDelta) contentMaxDelta=\(track.maxContentDelta)")
        }
        try? lines.joined(separator: "\n").write(to: TestScratch.driver.appendingPathComponent("jump.txt"), atomically: true, encoding: .utf8)
    }
}
extension ClusterHarness {
    /// Each bubble, picture and face of the transcript on screen, in the
    /// window, from the first bubble's top: what an agent's conversation
    /// and a DM holding the same messages must agree on.
    static func writeBubbles(in window: UIWindow) {
        func rows(_ view: UIView) -> [AgentChatRowView] { (view as? AgentChatRowView).map { [$0] } ?? view.subviews.flatMap(rows) }
        var found: [(String, CGRect)] = []
        for row in rows(window) where row.window != nil && !row.isHidden {
            for item in row.row.plan.items {
                let shape: (String, CGRect)? = switch item {
                case .box(let box) where box.radii != nil: (box.fill == Palette.ownBubble ? "own" : "other", box.frame)
                case .media(_, let frame): ("photo", frame)
                case .face(_, let frame): ("face", frame)
                default: nil
                }
                if let shape { found.append((shape.0, window.convert(shape.1, from: row))) }
            }
        }
        let top = found.filter { $0.0 == "own" || $0.0 == "other" }.map(\.1.minY).min() ?? 0
        let lines = found.sorted { ($0.1.minY, $0.1.minX) < ($1.1.minY, $1.1.minX) }.map { kind, f in
            String(format: "%@ x=%.2f y=%.2f w=%.2f h=%.2f fromRight=%.2f", kind, f.minX, f.minY - top, f.width, f.height, window.bounds.width - f.maxX)
        }
        try? lines.joined(separator: "\n").write(to: TestScratch.driver.appendingPathComponent("bubbles.txt"), atomically: true, encoding: .utf8)
    }
}
#endif
