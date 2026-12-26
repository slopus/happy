#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyWire
import UIKit

/// Presence, statuses and messages an agent wrote as a person on
/// `ClusterServer` (`-presence`, with `-messaging`), in the server's shapes.
/// `-presence online|minutes|today|yesterday|day|never` is Olga's, and with
/// `-olgastatus` she has a status; `-mystatus` gives Steve one.
///
/// `-open channel:olga` shows the DM, `-open presenceprofile` Olga's
/// profile, `-open ownprofile` Steve's page and `-open statuseditor` where
/// he writes his status.
enum ClusterPresence {
    private static let arguments = ProcessInfo.processInfo.arguments
    private static let olga: String? = arguments.firstIndex(of: "-presence").map { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : "online" }
    static let served = olga != nil
    static let capabilities = #""presence":true,"userStatus":true,"channelReplies":true,"channelForwards":true,"viewersPresence":true"#

    nonisolated(unsafe) private static var mine = arguments.contains("-mystatus") ? #"{"emoji":"🎧","text":"Deep work until 3","updatedAt":1796413500000}"# : "null"
    private static let olgas = arguments.contains("-olgastatus") ? #"{"emoji":"🌴","text":"Back on Monday","updatedAt":1796413500000}"# : "null"

    private static var presence: String {
        let now = Date()
        let calendar = Calendar.current
        func seen(_ date: Date) -> String { #"{"online":false,"lastSeenAt":\#(Int64(date.timeIntervalSince1970 * 1000))}"# }
        switch olga {
        case "minutes": return seen(now.addingTimeInterval(-5 * 60 - 20))
        // Never yesterday, however early it is.
        case "today": return seen(max(calendar.startOfDay(for: now), now.addingTimeInterval(-3 * 3600)))
        case "yesterday": return seen(calendar.date(byAdding: .day, value: -1, to: calendar.date(bySettingHour: 15, minute: 42, second: 0, of: now)!)!)
        case "day": return seen(now.addingTimeInterval(-11 * 86_400))
        case "never": return #"{"online":false,"lastSeenAt":null}"#
        default: return #"{"online":true,"lastSeenAt":\#(Int64(now.timeIntervalSince1970 * 1000))}"#
        }
    }

    static func capable(_ bootstrap: String) -> String {
        guard served else { return bootstrap }
        guard bootstrap.contains(#""capabilities":{"#) else {
            return String(bootstrap.trimmingCharacters(in: .whitespacesAndNewlines).dropLast()) + #","health":{"ready":true,"capabilities":{"vaults":true,"vaultsApi":true,"vaultLinks":true,\#(capabilities)}}}"#
        }
        return bootstrap.replacingOccurrences(of: #""capabilities":{"#, with: #""capabilities":{\#(capabilities),"#)
    }

    static func answer(_ method: String, _ path: String, sent: JSONValue?) -> HTTP1Response? {
        guard served else { return nil }
        func ok(_ text: String) -> HTTP1Response { HTTP1Response(status: 200, headers: ["content-type": "application/json"], body: Data(text.utf8)) }
        let olga = #""id":"olga","name":"Olga","photo":null,"role":"Designer","presence":\#(presence),"status":\#(olgas)"#
        switch (method, path) {
        case ("GET", let path) where path.hasPrefix("/v0/users?ids="):
            return ok(#"{"users":[{\#(olga)},{"id":"steve","name":"Steve","photo":null,"presence":{"online":true,"lastSeenAt":1796413500000},"status":\#(mine)},{"id":"kirill","name":"Kirill Dubovitskiy","photo":null,"presence":null,"status":null}]}"#)
        case ("GET", let path) where path.hasPrefix("/v0/users/olga/profile"):
            return ok(#"{"user":{\#(olga),"teamRole":"member"},"stats":{"tasks":{"total":42,"active":3},"lastActivityAt":\#(Int64(Date().timeIntervalSince1970 * 1000) - 720_000),"activeDays":18,"usage":{}},"recentTasks":[]}"#)
        case ("GET", "/v0/profile"):
            return ok(#"{"profile":{"email":null,"name":"Steve","photo":null,"userId":"steve","status":\#(mine),"updatedAt":0,"version":"v1"}}"#)
        case ("PUT", "/v0/profile/status"):
            let emoji = sent?["emoji"]?.stringValue.map { "\"\($0)\"" } ?? "null"
            let text = String(decoding: (try? JSONEncoder().encode(sent?["text"] ?? .string(""))) ?? Data(), as: UTF8.self)
            mine = #"{"emoji":\#(emoji),"text":\#(text),"updatedAt":\#(Int64(Date().timeIntervalSince1970 * 1000))}"#
            return ok(#"{"status":\#(mine)}"#)
        case ("DELETE", "/v0/profile/status"):
            mine = "null"
            return ok(#"{"status":null}"#)
        case ("GET", let path) where path.hasPrefix("/v0/messaging/channels/olga/messages?"):
            let messages = String(decoding: (try? JSONEncoder().encode(Self.messages)) ?? Data(), as: UTF8.self)
            return ok(#"{"messages":\#(messages),"nextBeforeSeq":null,"nextAfterSeq":null,"cursor":"cursor-1"}"#)
        default: return nil
        }
    }

    /// The DM with every kind of bubble the mark stands in: a run of two,
    /// both ways, one changed, a file alone, a forward of one and quotes of
    /// one, the other's and the reader's own.
    private static var messages: [MessagingWire.Message] {
        let ai = MessagingWire.Message.ViaAgent(agentId: "a-steve")
        let start = 1_796_413_800_000.0
        return [
            .init(id: "aione", channelId: "olga", seq: 1, authorUserId: "olga", text: "Can you send the notes from today’s review?", createdAt: start, version: "preview"),
            .init(id: "aitwo", channelId: "olga", seq: 2, authorUserId: "steve", text: "Here are the three decisions from the review.", createdAt: start + 60_000, version: "preview", viaAgent: ai),
            .init(id: "aithree", channelId: "olga", seq: 3, authorUserId: "steve", text: "I’ll send the full notes tonight.", createdAt: start + 70_000, version: "preview", viaAgent: ai),
            .init(id: "aifour", channelId: "olga", seq: 4, authorUserId: "steve", text: "Typed this one myself.", createdAt: start + 80_000, version: "preview"),
            .init(id: "aifive", channelId: "olga", seq: 5, authorUserId: "olga", text: "Thanks! Sharing the summary with the team.", createdAt: start + 200_000, editedAt: start + 210_000, version: "preview", viaAgent: .init(agentId: "a-olga")),
            .init(id: "aisix", channelId: "olga", seq: 6, authorUserId: "olga", text: "", attachments: [ClusterServer.previewFile("document")], createdAt: start + 220_000, version: "preview", viaAgent: .init(agentId: "a-olga")),
            .init(id: "aiseven", channelId: "olga", seq: 7, authorUserId: "steve", text: "The launch moves to Friday.", createdAt: start + 400_000, version: "preview",
                  forwardedFrom: .init(authorUserId: "kirill", createdAt: start, viaAgent: .init(agentId: "a-kirill"))),
            .init(id: "aieight", channelId: "olga", seq: 8, authorUserId: "steve", text: "Please add the open questions too.", createdAt: start + 500_000, version: "preview", replyToId: "aifive"),
            .init(id: "ainine", channelId: "olga", seq: 9, authorUserId: "olga", text: "All three look right to me.", createdAt: start + 600_000, version: "preview", replyToId: "aitwo"),
        ]
    }

    /// What `-open` shows of these; nil for anything else.
    @MainActor static func screens(_ open: String, session: Session) async -> [UIViewController]? {
        guard served else { return nil }
        if open == "statuseditor" {
            session.profile.refresh()
            for _ in 0..<100 where session.profile.state.profile == nil { try? await Task.sleep(for: .milliseconds(20)) }
        }
        let own = ProfileViewController(source: session.profile)
        switch open {
        case "presenceprofile": return [UserProfileViewController(session: session, user: TeamUser(id: "olga", name: "Olga"))]
        case "ownprofile": return [own]
        case "statuseditor": return [own, StatusEditorViewController(source: session.profile) { session.profile.setStatus($0) }]
        default: return nil
        }
    }
}
#endif
