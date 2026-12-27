import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// A mention's push (`happy.cloud.mention.v1`): read strictly for what a
/// tap uses, whatever else it carries, opened on its own member's
/// connection only, and cleared with its chat's other notifications.
final class MentionPushTests: XCTestCase {
    private static let instance = "k3x9q2m7p0a4b8c1d5e6f7g2"
    /// As happy-cluster's `send_mention` makes it, with what the relay adds.
    private let data: [String: Any] = [
        "kind": "happy.cloud.mention.v1", "instanceId": instance, "userId": "me", "agentId": "agent-1",
        "messageId": "message1", "taskId": "task-1", "notificationId": "\(instance):mention:agent-1:message1:me",
    ]
    private let mention = CloudMentionNotification(instanceId: instance, userId: "me", agentId: "agent-1", messageId: "message1",
                                                   notificationId: "\(instance):mention:agent-1:message1:me")

    private func tap(_ data: [String: Any]) -> NotificationTap {
        NotificationRouting.tap(userInfo: ["aps": ["alert": "Ann mentioned you"], "body": data], isRemote: true)
    }

    func testATapOpensTheMentionUnderBodyOrBesideAps() {
        XCTAssertEqual(tap(data), .mention(mention))
        var beside: [AnyHashable: Any] = data
        beside["aps"] = ["alert": "Ann mentioned you"]
        XCTAssertEqual(NotificationRouting.tap(userInfo: beside, isRemote: true), .mention(mention))
        // One envelope is read whole: a bad one beside `aps` takes nothing from `body`.
        beside["messageId"] = nil
        beside["body"] = data
        XCTAssertEqual(NotificationRouting.tap(userInfo: beside, isRemote: true), .nothing)
    }

    func testOnlyTheFieldsATapUsesAreAsked() {
        var least = data
        least["taskId"] = nil
        least["notificationId"] = nil
        XCTAssertEqual(tap(least), .mention(.init(instanceId: Self.instance, userId: "me", agentId: "agent-1", messageId: "message1")))
        // What a later server adds, whatever its shape or another push's name for it.
        var later = data
        later["botId"] = 7
        later["thread"] = ["id": "x"]
        later["channelId"] = "channel-1"
        later["sessionId"] = "session-1"
        later["url"] = "happy:///session/s-1"
        XCTAssertEqual(tap(later), .mention(mention))
        // A notification id only names it to a clear: a bad one is none.
        var unnamed = data
        unnamed["notificationId"] = "\n"
        XCTAssertEqual(tap(unnamed), .mention(.init(instanceId: Self.instance, userId: "me", agentId: "agent-1", messageId: "message1")))
    }

    func testAnUnreadableMentionOpensNothing() {
        for field in ["instanceId", "userId", "agentId", "messageId"] {
            for bad: Any? in [nil, "", "../x", 7] {
                // A member's id is only compared, so any visible text is one.
                if field == "userId", bad as? String == "../x" { continue }
                var broken = data
                broken[field] = bad
                broken["sessionId"] = "session-1"
                XCTAssertEqual(tap(broken), .nothing, "\(field) = \(String(describing: bad))")
            }
        }
        for field in ["agentId", "messageId"] {
            var long = data
            long[field] = String(repeating: "a", count: 129)
            XCTAssertEqual(tap(long), .nothing)
        }
        var newer = data
        newer["kind"] = "happy.cloud.mention.v2"
        newer["sessionId"] = "session-1"
        XCTAssertEqual(tap(newer), .nothing)
    }

    func testTheOtherKindsStayStrict() {
        var push = data
        push["kind"] = CloudPushNotification.kind
        XCTAssertEqual(tap(push), .nothing, "happy.cloud.push.v1 still takes exactly its five fields")
        push["taskId"] = nil
        push["messageId"] = nil
        XCTAssertEqual(tap(push), .agent(.init(instanceId: Self.instance, userId: "me", agentId: "agent-1", notificationId: mention.notificationId!)))
        XCTAssertNil(CloudMentionNotification(push))
        XCTAssertFalse(NotificationRouting.isClear(data))
    }

    func testItOpensOnItsMembersConnectionAlone() {
        func connection(_ id: String, cloud: Bool = false) -> AgentConnection {
            var made = AgentConnection(id: id, name: id)
            made.instanceId = Self.instance
            if cloud { made.server = HappyCloud.server(named: id) }
            return made
        }
        var mine = connection("mine", cloud: true)
        let other = connection("other", cloud: true), claims = connection("claims")
        let members = ["mine": "me", "other": "someone-else", "claims": "me"]
        func opens(_ connections: [AgentConnection], open: String? = nil) -> String? {
            mention.connection(in: connections, member: { members[$0] }, open: open)
        }
        XCTAssertEqual(opens([other, mine], open: "other"), "mine")
        XCTAssertNil(opens([other], open: "other"), "another login on that server")
        XCTAssertNil(opens([]), "signed out")
        XCTAssertEqual(opens([claims, mine], open: "claims"), "mine", "a Happy Cloud server's before one that claims to be it")
        mine.revoked = true
        XCTAssertNil(opens([other, mine]))
        mine.revoked = false
        mine.instanceId = "z3x9q2m7p0a4b8c1d5e6f7g2"
        XCTAssertNil(opens([other, mine]))
    }

    func testItGoesWithItsChatsNotifications() {
        func removes(_ clear: CloudPushClear) -> [Bool] {
            var beside: [AnyHashable: Any] = data
            beside["aps"] = ["alert": "x"]
            return [["aps": ["alert": "x"], "body": data] as [AnyHashable: Any], beside].map { NotificationRouting.removes(clear, userInfo: $0, isRemote: true) }
        }
        XCTAssertEqual(removes(.init(instanceId: Self.instance, userId: "me", agentId: "agent-1")), [true, true])
        XCTAssertEqual(removes(.init(instanceId: Self.instance, userId: "me", agentId: "agent-2")), [false, false])
        XCTAssertEqual(removes(.init(instanceId: Self.instance, userId: "me", agentId: "agent-2", notificationIds: [mention.notificationId!])), [true, true])
        XCTAssertEqual(removes(.init(instanceId: Self.instance, userId: "someone-else", agentId: "agent-1", notificationIds: [mention.notificationId!])), [false, false])
        XCTAssertEqual(removes(.init(instanceId: "z3x9q2m7p0a4b8c1d5e6f7g2", userId: "me", agentId: "agent-1")), [false, false])
        // An agent's own push still goes as it did.
        let push: [AnyHashable: Any] = ["body": ["kind": CloudPushNotification.kind, "instanceId": Self.instance, "userId": "me", "agentId": "agent-1", "notificationId": "n-1"]]
        XCTAssertTrue(NotificationRouting.removes(.init(instanceId: Self.instance, userId: "me", agentId: "agent-1"), userInfo: push, isRemote: true))
        XCTAssertFalse(NotificationRouting.removes(.init(instanceId: Self.instance, userId: "me", agentId: "agent-2"), userInfo: push, isRemote: true))
    }
}
