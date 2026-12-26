#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
@testable import HappyCore

/// Reactions on `ClusterServer` (`-reactions`): #reactions
/// (`-messaging -open channel:reactions`, others' and the reader's own
/// bubbles and a member's @happy agent's; `-many` the wrapping ones, or
/// `-photosalone` pictures sent alone, instead; with `-stickers`, `-lift react5`
/// holds one) and Chief of Staff's conversation
/// (`-open chat`, `-plain` without bubbles). It takes the reader's own,
/// kept while it runs.
enum ClusterReactions {
    static let served = ProcessInfo.processInfo.arguments.contains("-reactions")
    private static let many = ProcessInfo.processInfo.arguments.contains("-many")

    private static let one = MessageReactions(reactions: [.init(emoji: "👍", count: 1)], revision: 1)
    private static let mine = MessageReactions(reactions: [.init(emoji: "❤️", count: 2)], mine: ["❤️"], revision: 1)
    private static let mixed = MessageReactions(reactions: [.init(emoji: "👍", count: 3), .init(emoji: "🎉", count: 12), .init(emoji: "👀", count: 1)], mine: ["🎉"], revision: 1)
    private static let wrapping = MessageReactions(reactions: zip(["👍", "❤️", "😂", "🎉", "🔥", "👀", "🙏", "🚀", "✅"], [4, 12, 1, 7, 128, 2, 1, 33, 5]).map { .init(emoji: $0, count: $1) }, mine: ["❤️", "🚀"], revision: 1)

    static var channels: [MessagingWire.JoinedChannel] {
        guard served else { return [] }
        let channel = MessagingWire.Channel(id: "reactions", kind: .channel, name: "reactions", visibility: .public, createdBy: "steve", lastSeq: 9, memberCount: 3, version: "preview")
        return [.init(channel: channel, membership: .init(notify: .all), read: .init(readSeq: 9, lastSeq: 9))]
    }

    static func messages(_ channelId: String, photo: MessagingWire.File) -> [MessagingWire.Message] {
        let long = "The release notes are ready, please read them before lunch today so we can ship this afternoon."
        var seq = 0
        func message(_ author: String, _ text: String, _ held: MessageReactions?, files: [MessagingWire.File] = [], agent: Bool = false) -> MessagingWire.Message {
            seq += 1
            var message = MessagingWire.Message(id: "react\(seq)", channelId: channelId, seq: seq, authorUserId: author, kind: agent ? .agent : .user, text: text, attachments: files,
                                                createdAt: 1_796_413_500_000 + Double(seq) * 60_000, version: "preview", agent: agent ? .init(agentId: "a-olga", ownerUserId: author) : nil)
            message.setReactions(held)
            return message
        }
        if many {
            return [message("olga", "Ok", wrapping), message("steve", "Ok", wrapping), message("olga", long, wrapping), message("steve", long, wrapping)]
        }
        if ProcessInfo.processInfo.arguments.contains("-photosalone") { return [message("olga", "", mixed, files: [photo]), message("steve", "", mine, files: [photo])] }
        return [message("olga", "Ok", one), message("olga", long, mixed), message("steve", "Ok", one), message("steve", "Shipped", mine), message("steve", long, mixed),
                message("olga", "**Done.** The notes are in the vault.", mixed, agent: true)]
    }

    // MARK: Reacting

    static func capable(_ bootstrap: String) -> String {
        guard served else { return bootstrap }
        guard bootstrap.contains(#""capabilities":{"#) else {
            return String(bootstrap.trimmingCharacters(in: .whitespacesAndNewlines).dropLast()) + #","health":{"ready":true,"capabilities":{"vaults":true,"vaultsApi":true,"vaultLinks":true,"reactions":true}}}"#
        }
        return bootstrap.replacingOccurrences(of: #""capabilities":{"#, with: #""capabilities":{"reactions":true,"#)
    }

    private static let lock = NSLock()
    nonisolated(unsafe) private static var taken: [String: MessageReactions] = [:]

    /// `PUT`, `DELETE` and `GET` of `…/messages/<id>/reactions[/<emoji>]`, a channel's or an agent's.
    static func answer(_ method: String, _ path: String) -> HTTP1Response? {
        let parts = path.split(separator: "/").map { $0.removingPercentEncoding ?? String($0) }
        guard served, let at = parts.lastIndex(of: "reactions"), at >= 2, parts[at - 2] == "messages" else { return nil }
        let id = parts[at - 1]
        let held: MessageReactions = lock.withLock {
            var held = taken[id] ?? given[id] ?? MessageReactions()
            if parts.count > at + 1, held.mine.contains(parts[at + 1]) != (method == "PUT") {
                held.toggle(parts[at + 1], me: "steve")
                held.revision += 1
                taken[id] = held
            }
            return held
        }
        guard let body = try? JSONSerialization.data(withJSONObject: fields(held)) else { return nil }
        return HTTP1Response(status: 200, headers: ["content-type": "application/json"], body: body)
    }

    /// What each message it can be asked about starts with.
    private static let given: [String: MessageReactions] = [
        "react1": one, "react2": mixed, "react3": one, "react4": mine, "react5": mixed, "react6": mixed,
        "r1-given": one, "r1-reply": mine, "r2-given": mixed, "r2-reply": wrapping, "r3-given": mine, "r3-reply": mixed,
    ]

    private static func fields(_ held: MessageReactions) -> [String: Any] {
        ["reactions": held.reactions.map { ["emoji": $0.emoji, "count": $0.count, "reactors": [] as [Any]] as [String: Any] }, "myReactions": held.mine, "reactionsRevision": held.revision]
    }

    /// Chief of Staff's: words each way, one with a table at its end.
    static var runs: [[String: Any]] {
        let start: Double = 1_796_413_500_000
        func turn(_ index: Int, _ given: String, _ asked: MessageReactions, _ reply: String, _ answered: MessageReactions) -> [String: Any] {
            let at = start + Double(index) * 240_000
            let text: (String) -> [[String: Any]] = { [["type": "text", "text": $0]] }
            let user: [String: Any] = ["id": "r\(index)-given", "role": "user", "createdAt": at, "status": "accepted", "delivery": "queue", "mode": NSNull(), "runId": "r\(index)",
                                       "metadata": [:] as [String: Any], "content": text(given)]
            let agent: [String: Any] = ["id": "r\(index)-reply", "role": "agent", "createdAt": at + 8000, "metadata": [:] as [String: Any], "content": text(reply)]
            // Read again, a message has what the reader changed.
            let now = lock.withLock { (taken["r\(index)-given"] ?? asked, taken["r\(index)-reply"] ?? answered) }
            return ["id": "r\(index)", "status": "completed", "startedAt": at, "endedAt": at + 9000, "reason": "completed",
                    "messages": [user.merging(fields(now.0)) { $1 }, agent.merging(fields(now.1)) { $1 }]]
        }
        return [turn(1, "Is it out?", one, "Yes.", mine),
                turn(2, "Thanks! Watch the crash reports tonight, please.", mixed, "It went out clean, with no new crashes in the first hour. I’ll keep an eye on the reports tonight.", wrapping),
                turn(3, "Numbers?", mine, "Here they are:\n\n| Day | Teams |\n| --- | --- |\n| Mon | 120 |\n| Tue | 292 |", mixed)]
    }
}
#endif
