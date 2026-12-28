#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import CryptoKit
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyLayout
import HappyWire
import ImageIO
import UIKit

/// Stickers on `ClusterServer` (`-stickers`, with `-messaging`): the
/// capability, the picker, a pack, the pictures, and a channel, a DM and
/// Chief of Staff's conversation holding them, as happy-cluster's
/// docs/stickers.md has their shapes. `-stickers empty`: a member with no
/// packs at all, or all turned off, so no smiley; `-switch 5` turns all off
/// and on again every five seconds; `-stickers catalog`: one with none of their own;
/// `-stickers refused`: every send finds its sticker gone; `-stickers off`:
/// the capability is off, and the messages still hold their stickers.
///
/// With `-replies`, #release also holds a sticker that answers a message,
/// one that answers a sticker, and two forwarded; with `-agentforwards`
/// one goes to an agent. With `-automata -looks` an automation's chat
/// (`-open automaton`) holds one each way too.
///
/// `-open channel:stickers|channel:stickersdm|chat|automaton` shows a conversation;
/// then `-panel stickers|emoji` puts the panel up, `-section 2` scrolls it
/// to a section, `-hold love` holds one, `-type 👍` offers what an emoji
/// stands for, `-send working` sends one, `-find otter` opens the search,
/// `-pack happy|gone` a pack's page, `-lift stone` a message's menu.
enum ClusterStickers {
    private static let mode: String? = {
        let arguments = ProcessInfo.processInfo.arguments
        guard let index = arguments.firstIndex(of: "-stickers") else { return nil }
        return arguments.indices.contains(index + 1) && !arguments[index + 1].hasPrefix("-") ? arguments[index + 1] : "all"
    }()
    static let served = mode != nil
    /// The capability is on.
    static let offered = served && mode != "off"

    struct Art {
        var name: String
        var emoji: [String]
        var description: String
        var data: Data
        var width: Int
        var height: Int
        var digest: String
        var thumbhash: String?
        var animated: Bool

        func sticker(_ id: String, pack: String?) -> Sticker {
            Sticker(id: id, packId: pack, emoji: emoji, description: description,
                    image: .init(digest: digest, url: "/v0/stickers/images/\(digest)", width: Double(width), height: Double(height), thumbhash: thumbhash, size: Double(data.count), animated: animated))
        }

        func mark(stickerId: String?, pack: String?) -> StickerMark {
            StickerMark(description: description, emoji: emoji, stickerId: stickerId, packId: pack)
        }

        /// It on a channel's message.
        func file(stickerId: String?, pack: String?) -> MessagingWire.File {
            var file = MessagingWire.File(digest: "sha256:" + digest, name: "sticker.webp", mime: "image/webp", size: data.count, kind: .photo,
                                          photo: .init(width: width, height: height, thumbhash: thumbhash, preview: nil))
            file.animated = animated ? true : nil
            file.sticker = mark(stickerId: stickerId, pack: pack)
            return file
        }

        /// It in an agent's conversation: a block, or an item of a tool's media.
        func media(stickerId: String?, pack: String?) -> [String: Any] {
            var sticker: [String: Any] = ["description": description, "emoji": emoji]
            if let stickerId { sticker["stickerId"] = stickerId }
            if let pack { sticker["packId"] = pack }
            var value: [String: Any] = ["kind": "image", "name": "sticker.webp", "mimeType": "image/webp", "size": data.count, "width": width, "height": height, "sticker": sticker]
            if let thumbhash { value["thumbhash"] = thumbhash }
            if animated { value["animated"] = true }
            return value
        }
    }

    static let all: [Art] = [
        ("thumbs-up", ["👍", "👌", "😉"], "Happy the otter winking and giving a thumbs up: approved, sounds good"),
        ("love", ["❤️", "🥰"], "Happy the otter hugging a big red heart: love it, thank you"),
        ("thinking", ["🤔"], "Happy the otter with a paw on his chin, thinking it over"),
        ("sad", ["😢", "🥺"], "Happy the otter sitting sadly, hugging his own tail with a tear on his cheek"),
        ("facepalm", ["🤦"], "Happy the otter covering his face with a paw: oh no, not again"),
        ("sleep", ["😴", "💤"], "Happy the otter fast asleep, floating on his back"),
        ("working", ["💻"], "Happy the otter typing on a laptop, busy at work"),
        ("shocked", ["😱", "😮"], "Happy the otter shocked, paws on his cheeks"),
    ].compactMap { name, emoji, description in
        guard let url = Bundle.main.url(forResource: "sticker-" + name, withExtension: "webp"), let data = try? Data(contentsOf: url),
              let source = CGImageSourceCreateWithData(data as CFData, nil), let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
            print("STICKERS missing \(name)")
            return nil
        }
        return Art(name: name, emoji: emoji, description: description, data: data, width: image.width, height: image.height,
                   digest: SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined(), thumbhash: ThumbHashEncoder.base64(image),
                   animated: CGImageSourceGetCount(source) > 1)
    }

    static func art(_ name: String) -> Art { all.first { $0.name == name } ?? all[0] }

    private static let catalog = StickerPack(id: "happy", kind: .catalog, title: "Happy", authorName: "Happy", stickers: all.map { $0.sticker("happy-" + $0.name, pack: "happy") })
    private static let own = StickerPack(id: "mine", kind: .personal, title: "My stickers", stickers: ["working", "facepalm"].map { art($0).sticker("mine-" + $0, pack: "mine") })

    /// `-switch 5`: every five seconds an owner turns all stickers off, or on again.
    static let switches: Double? = {
        let arguments = ProcessInfo.processInfo.arguments
        guard served, let index = arguments.firstIndex(of: "-switch"), arguments.indices.contains(index + 1) else { return nil }
        return Double(arguments[index + 1])
    }()

    static let shelf: StickerShelf = {
        if mode == "empty" { return StickerShelf() }
        let recent = ["love", "thumbs-up", "shocked"].map { art($0).sticker("happy-" + $0, pack: "happy") }
        let server = ["sleep", "thinking"].map { art($0).sticker("happy-" + $0, pack: "happy") }
        return StickerShelf(available: true, packs: mode == "catalog" ? [catalog] : [own, catalog], recent: recent, serverRecent: server)
    }()

    private static func json<T: Encodable>(_ value: T) -> String { String(decoding: (try? JSONEncoder().encode(value)) ?? Data(), as: UTF8.self) }

    /// Its routes, a channel's pictures of stickers, and a sticker sent.
    static func answer(_ method: String, _ path: String, sent: JSONValue?, off: Bool = false) -> HTTP1Response? {
        guard served else { return nil }
        func ok(_ text: String, status: Int = 200) -> HTTP1Response { HTTP1Response(status: status, headers: ["content-type": "application/json"], body: Data(text.utf8)) }
        func picture(_ data: Data) -> HTTP1Response { HTTP1Response(status: 200, headers: ["content-type": "image/webp"], body: data) }
        func missing(_ words: String) -> HTTP1Response { ok(#"{"code":"not_found","error":"\#(words)"}"#, status: 404) }
        let refusal = ok(#"{"code":"sticker_not_found","error":"No such sticker."}"#, status: 400)
        if method == "GET" {
            if !offered, path.hasPrefix("/v0/stickers") { return missing("Not found.") }
            if path == "/v0/stickers" { return ok(json(off ? StickerShelf() : shelf)) }
            if path.hasPrefix("/v0/stickers/packs/") {
                let id = path.split(separator: "/").last.map(String.init)
                return [catalog, own].first { $0.id == id }.map { ok(#"{"pack":\#(json($0))}"#) } ?? missing("No such sticker pack.")
            }
            if path.hasPrefix("/v0/stickers/images/") { return all.first { path.contains($0.digest) }.map { picture($0.data) } ?? missing("No such sticker picture.") }
            if path.hasPrefix("/v0/messaging/channels/"), path.contains("/files/"), let one = all.first(where: { path.contains($0.digest) }) { return picture(one.data) }
            if path.hasPrefix("/v0/agents/"), path.contains("/attachments/"), let one = all.first(where: { path.contains($0.digest) }) { return picture(one.data) }
            let parts = path.split(separator: "/")
            if parts.count > 4, parts[1] == "agents", ["attachments", "tool-calls"].contains(parts[3]), parts[4].hasPrefix("st-") {
                let name = (parts[4].split(separator: "?").first ?? "").dropFirst("st-".count)
                return all.first { $0.name == name }.map { picture($0.data) }
            }
            return nil
        }
        guard method == "POST" else { return nil }
        if path == "/v0/agents/\(ClusterChat.agentId)/send" { return mode == "refused" ? refusal : ok("{}") }
        if path.hasPrefix("/v0/messaging/channels/"), path.hasSuffix("/messages"), let id = sent?["stickerId"]?.stringValue {
            guard mode != "refused", let one = all.first(where: { id.hasSuffix("-" + $0.name) }) else { return refusal }
            let pack = id.hasPrefix("happy-") ? "happy" : nil
            var message = MessagingWire.Message(id: sent?["id"]?.stringValue ?? ClientID.make(), channelId: String(path.split(separator: "/")[3]), seq: 100, authorUserId: "steve", text: "",
                                                attachments: [one.file(stickerId: id, pack: pack)], createdAt: Date().timeIntervalSince1970 * 1000, version: "preview")
            message.replyToId = sent?["replyToId"]?.stringValue
            let beside = messages(message.channelId).filter { $0.id == message.replyToId }
            return ok(#"{"message":\#(json(message)),"referencedMessages":\#(json(beside))}"#)
        }
        return nil
    }

    /// `bootstrap` from a server with stickers.
    static func capable(_ bootstrap: String) -> String {
        guard offered else { return bootstrap }
        if bootstrap.contains(#""capabilities":{"#) { return bootstrap.replacingOccurrences(of: #""capabilities":{"#, with: #""capabilities":{"stickers":true,"#) }
        return String(bootstrap.trimmingCharacters(in: .whitespacesAndNewlines).dropLast()) + #","health":{"ready":true,"capabilities":{"vaults":true,"vaultsApi":true,"vaultLinks":true,"stickers":true}}}"#
    }

    // MARK: In conversations

    static var channels: [MessagingWire.JoinedChannel] {
        guard served else { return [] }
        let channel = MessagingWire.Channel(id: "stickers", kind: .channel, name: "release", visibility: .public, createdBy: "steve", lastSeq: messages("stickers").count, memberCount: 4, version: "preview")
        let direct = MessagingWire.Channel(id: "stickersdm", kind: .dm, name: nil, visibility: .private, dmUserIds: ["olga", "steve"], createdBy: "steve", lastSeq: 4, memberCount: 2, version: "preview")
        return [.init(channel: channel, membership: .init(notify: .all), read: .init(readSeq: messages("stickers").count, lastSeq: messages("stickers").count)),
                .init(channel: direct, membership: .init(notify: .all), read: .init(readSeq: 4, lastSeq: 4))]
    }

    /// #release: others' stickers, one that moves, the reader's own, one
    /// answered with words, and one the reader's @happy agent made for the
    /// message alone. The DM: a sticker each way.
    static func messages(_ channelId: String) -> [MessagingWire.Message] {
        let start: Double = 1_796_413_500_000
        func message(_ id: String, _ seq: Int, _ author: String, _ text: String, _ file: MessagingWire.File? = nil, replyTo: String? = nil, agent: Bool = false, from: MessagingWire.Message.ForwardedFrom? = nil) -> MessagingWire.Message {
            var message = MessagingWire.Message(id: id, channelId: channelId, seq: seq, authorUserId: author, kind: agent ? .agent : .user, text: text, attachments: file.map { [$0] } ?? [],
                  createdAt: start + Double(seq) * 70_000, version: "preview", agent: agent ? .init(agentId: "a-steve", ownerUserId: author) : nil, replyToId: replyTo, forwardedFrom: from)
            // `-reactions`: every sticker has two chips under it.
            if ClusterReactions.served, file != nil { message.setReactions(MessageReactions(reactions: [.init(emoji: "❤️", count: 2), .init(emoji: "😂", count: 1)], mine: ["😂"], revision: 1)) }
            return message
        }
        if channelId == "stickersdm" {
            return [message("sdone", 1, "olga", "Is the build out?"), message("sdtwo", 2, "steve", "", art("working").file(stickerId: "mine-working", pack: nil)),
                    message("sdthree", 3, "steve", "Ten minutes."), message("sdfour", 4, "olga", "", art("love").file(stickerId: "happy-love", pack: "happy"))]
        }
        return [
            message("stone", 1, "olga", "", art("love").file(stickerId: "happy-love", pack: "happy")),
            message("sttwo", 2, "kirill", "The notarization failed again."),
            message("stthree", 3, "kirill", "", art("facepalm").file(stickerId: "happy-facepalm", pack: "happy")),
            message("stfour", 4, "olga", "Same as last week, it needs the new agreement signed.", replyTo: "stthree"),
            message("stfive", 5, "steve", "Signed. It’s building now."),
            message("stsix", 6, "steve", "", art("thumbs-up").file(stickerId: "happy-thumbs-up", pack: "happy")),
            message("stseven", 7, "steve", "", art("working").file(stickerId: nil, pack: nil), agent: true),
        ] + (ProcessInfo.processInfo.arguments.contains("-replies") ? [
            message("steight", 8, "olga", "", art("shocked").file(stickerId: "happy-shocked", pack: "happy"), replyTo: "stfive"),
            message("stnine", 9, "steve", "", art("thumbs-up").file(stickerId: "happy-thumbs-up", pack: "happy"), replyTo: "steight"),
            message("stten", 10, "kirill", "", art("sleep").file(stickerId: "happy-sleep", pack: "happy"), from: .init(authorUserId: "olga", createdAt: start, channelId: "general", messageId: "one")),
            message("steleven", 11, "steve", "", art("love").file(stickerId: "happy-love", pack: "happy"), from: .init(authorUserId: "olga", createdAt: start)),
        ] : [])
    }

    /// Chief of Staff's: the reader's sticker, and the agent's, which its
    /// tool sent, between words.
    static var runs: [[String: Any]] {
        let now = (Date().timeIntervalSince1970 * 1000).rounded()
        func text(_ words: String) -> [String: Any] { ["type": "text", "text": words] }
        func block(_ name: String, pack: String?) -> [String: Any] {
            var value = art(name).media(stickerId: (pack ?? "mine") + "-" + name, pack: pack)
            value["type"] = "file"
            value["attachment"] = "st-" + name
            return value
        }
        func tool(_ name: String) -> [String: Any] {
            ["type": "tool_call", "id": "st-" + name, "name": "send_sticker", "status": "completed", "arguments": [:] as [String: Any],
             "presentation": ["type": "media", "items": [art(name).media(stickerId: "happy-" + name, pack: "happy")]] as [String: Any]]
        }
        func turn(_ index: Int, _ given: [String: Any], _ reply: [[String: Any]]) -> [String: Any] {
            let started = now - Double(4 - index) * 240_000
            return ["id": "s\(index)", "status": "completed", "startedAt": started, "endedAt": started + 9000, "reason": "completed", "messages": [
                ["id": "s\(index)-given", "role": "user", "createdAt": started, "status": "accepted", "delivery": "queue", "mode": NSNull(), "runId": "s\(index)", "metadata": [:] as [String: Any], "content": [given]] as [String: Any],
                ["id": "s\(index)-reply", "role": "agent", "createdAt": started + 8000, "metadata": [:] as [String: Any], "content": reply],
            ]]
        }
        return [turn(1, text("The release is out. Thanks for the changelog."), [text("It went out clean, with no new crashes in the first hour."), tool("love")]),
                turn(2, block("thumbs-up", pack: "happy"), [text("I’ll keep an eye on the reports tonight.")]),
                turn(3, block("sleep", pack: nil), [tool("working")])]
    }

    // MARK: Driving a screen

    /// The arguments above, on a conversation that shows.
    @MainActor
    static func drive(_ arguments: [String], host: UIViewController, session: Session, composer: StickerComposer, card: AgentInputCardView) async {
        guard served else { return }
        func value(_ name: String) -> String? {
            arguments.firstIndex(of: name).flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil }
        }
        try? await Task.sleep(for: .seconds(2))
        if let tab = value("-panel") {
            session.localSettings.composerPanelStickers = tab == "stickers"
            composer.open()
            try? await Task.sleep(for: .seconds(1.5))
            if let section = value("-section").flatMap(Int.init), let panel = composer.panel { (tab == "stickers" ? panel.stickers : panel.emoji).scroll(to: section, animated: false) }
            if let name = value("-hold") { composer.panel?.onHold?(art(name).sticker("happy-" + name, pack: "happy")) }
        }
        if let emoji = value("-type") {
            card.focus()
            card.textView.insertText(emoji)
        }
        if let name = value("-send") { composer.onSend?(art(name).sticker("happy-" + name, pack: "happy")) }
        if let query = value("-find") {
            composer.panel?.onSearch?()
            try? await Task.sleep(for: .seconds(1.5))
            let page = (host.presentedViewController as? UINavigationController)?.viewControllers.first
            page?.navigationItem.searchController?.searchBar.text = query
        }
        if let pack = value("-pack") { host.openStickerPack(pack, session: session) }
        if let id = value("-lift"), let held = canvas(id, in: host.view), let hold = held.plan?.hits.first(where: \.hold) {
            (host as? AgentChatTranscriptHost)?.transcriptHeld(hold.action, in: held, frame: hold.frame, at: CGPoint(x: hold.frame.midX, y: hold.frame.midY))
        }
    }

    @MainActor
    private static func canvas(_ id: String, in view: UIView) -> ChatPlanView? {
        if let canvas = view as? ChatPlanView, canvas.plan?.id == id { return canvas }
        return view.subviews.lazy.compactMap { canvas(id, in: $0) }.first
    }
}
#endif
