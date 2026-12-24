import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// A server's clear (`happy.cloud.push.clear.v1`, the stream's
/// `push.notification.cleared`, a send here) takes its chat's delivered
/// notifications away, and is never itself something to show or open.
final class CloudPushClearTests: XCTestCase {
    private static let instance = "a1b2c3d4e5f6g7h8i9j0k1l2"

    private func data(kind: String, agent: String = "agent-1", notification: String = "n-1", user: String = "user-1") -> [String: Any] {
        ["kind": kind, "instanceId": Self.instance, "userId": user, "agentId": agent, "notificationId": notification]
    }

    private func push(agent: String = "agent-1", notification: String = "n-1", user: String = "user-1", instance: String = instance) -> CloudPushNotification {
        CloudPushNotification(instanceId: instance, userId: user, agentId: agent, notificationId: notification)
    }

    func testTheClearPushIsReadByThePushRules() {
        let clear = CloudPushClear(data(kind: CloudPushClear.kind, notification: "fresh-uuid"))
        XCTAssertEqual(clear, CloudPushClear(instanceId: Self.instance, userId: "user-1", agentId: "agent-1"))
        // Its own notification id is never one to remove.
        XCTAssertEqual(clear?.notificationIds, [])
        // The push's own kind isn't a clear, and a clear isn't a push.
        XCTAssertNil(CloudPushClear(data(kind: CloudPushNotification.kind)))
        XCTAssertNil(CloudPushNotification(data(kind: CloudPushClear.kind)))
        // Strict: an extra field, a missing one, or an id of the wrong shape names nothing.
        var extra = data(kind: CloudPushClear.kind); extra["title"] = "x"
        XCTAssertNil(CloudPushClear(extra))
        var missing = data(kind: CloudPushClear.kind); missing["notificationId"] = nil
        XCTAssertNil(CloudPushClear(missing))
        XCTAssertNil(CloudPushClear(data(kind: CloudPushClear.kind, agent: "../x")))
        XCTAssertNil(CloudPushClear(data(kind: "happy.cloud.push.clear.v2")))
    }

    func testARemotePayloadIsReadFromItsBody() {
        let userInfo: [AnyHashable: Any] = ["aps": ["content-available": 1], "body": data(kind: CloudPushClear.kind)]
        let payload = NotificationRouting.data(userInfo: userInfo, isRemote: true)
        XCTAssertTrue(NotificationRouting.isClear(payload))
        XCTAssertNotNil(NotificationRouting.clear(fromData: payload))
        // A newer clear this app can't read is still a clear: never shown, never opened.
        let newer = NotificationRouting.data(userInfo: ["body": data(kind: "happy.cloud.push.clear.v2")], isRemote: true)
        XCTAssertTrue(NotificationRouting.isClear(newer))
        XCTAssertNil(NotificationRouting.clear(fromData: newer))
        XCTAssertEqual(NotificationRouting.tap(fromData: payload), .nothing)
        XCTAssertEqual(NotificationRouting.tap(fromData: newer), .nothing)
        // A chat's push is no clear.
        let chat = NotificationRouting.data(userInfo: ["body": data(kind: CloudPushNotification.kind)], isRemote: true)
        XCTAssertFalse(NotificationRouting.isClear(chat))
        XCTAssertEqual(NotificationRouting.cloudPush(fromData: chat), push())
        XCTAssertFalse(NotificationRouting.isClear(["sessionId": "s"]))
    }

    func testOnlyThatInstallationMemberAndAgentsNotificationsGo() {
        let clear = CloudPushClear(instanceId: Self.instance, userId: "user-1", agentId: "agent-1")
        XCTAssertTrue(clear.removes(push()))
        XCTAssertTrue(clear.removes(push(notification: "n-2")))
        XCTAssertFalse(clear.removes(push(agent: "agent-2")))
        XCTAssertFalse(clear.removes(push(user: "user-2")))
        XCTAssertFalse(clear.removes(push(instance: "z1b2c3d4e5f6g7h8i9j0k1l2")))
    }

    func testListedNotificationsGoToo() {
        let clear = CloudPushClear(instanceId: Self.instance, userId: "user-1", agentId: "agent-1", notificationIds: ["n-9"])
        XCTAssertTrue(clear.removes(push(agent: "agent-2", notification: "n-9")))
        XCTAssertFalse(clear.removes(push(agent: "agent-2", notification: "n-8")))
        // Never another member's, whatever its id.
        XCTAssertFalse(clear.removes(push(agent: "agent-2", notification: "n-9", user: "user-2")))
    }

    func testTheStreamsEventIsPassedOn() {
        let clears = CloudPushClears()
        let heard = Heard()
        clears.listen { agent, ids in heard.add(agent, ids) }
        clears.heard(.object(["agentId": .string("agent-1"), "notificationIds": .array([.string("n-1"), .string("n-2")])]))
        clears.heard(.object(["agentId": .string("agent-2")]))
        clears.heard(.object(["notificationIds": .array([.string("n-3")])]))
        clears.heard(nil)
        XCTAssertEqual(heard.all, [Heard.Clear(agent: "agent-1", ids: ["n-1", "n-2"]), Heard.Clear(agent: "agent-2", ids: [])])
    }

    final class Heard: @unchecked Sendable {
        struct Clear: Equatable { var agent: String; var ids: Set<String> }
        private let lock = NSLock()
        private var clears: [Clear] = []
        func add(_ agent: String, _ ids: Set<String>) { lock.withLock { clears.append(Clear(agent: agent, ids: ids)) } }
        var all: [Clear] { lock.withLock { clears } }
    }
}
