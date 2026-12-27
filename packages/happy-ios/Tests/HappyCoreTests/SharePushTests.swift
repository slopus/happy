import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// A share's push (`happy.cloud.share.v1`): read strictly for what a tap
/// uses, whatever else it carries, and opened on its own member's
/// connection only.
final class SharePushTests: XCTestCase {
    private static let instance = "k3x9q2m7p0a4b8c1d5e6f7g2", space = "spaceboard0000000000000a"

    private func data(_ item: Any?, agentId: Any? = nil) -> [String: Any] {
        var made: [String: Any] = ["kind": "happy.cloud.share.v1", "instanceId": Self.instance, "userId": "me"]
        made["item"] = item
        made["agentId"] = agentId
        return made
    }

    private func tap(_ data: [String: Any], alert: Any = ["title": "Ann shared Plan with you", "body": "Look"]) -> NotificationTap {
        NotificationRouting.tap(userInfo: ["aps": ["alert": alert], "body": data], isRemote: true)
    }

    private func share(_ target: CloudShareNotification.Target) -> NotificationTap {
        .share(.init(instanceId: Self.instance, userId: "me", target: target))
    }

    func testATapOpensTheItemUnderBodyOrBesideAps() {
        let space = data("space:\(Self.space)")
        XCTAssertEqual(tap(space), share(.space(Self.space)))
        XCTAssertEqual(tap(data("automaton:a1", agentId: "agent-1")), share(.automaton("a1", agentId: "agent-1")))
        XCTAssertEqual(tap(data("folder:f1")), share(.folder("f1")))
        // Shared without a message.
        XCTAssertEqual(tap(space, alert: ["title": "Ann shared Plan with you", "body": ""]), share(.space(Self.space)))
        XCTAssertEqual(tap(space, alert: ["title": "Ann shared Plan with you"]), share(.space(Self.space)))
        var beside: [AnyHashable: Any] = space
        beside["aps"] = ["alert": ["title": "Ann shared Plan with you"]]
        XCTAssertEqual(NotificationRouting.tap(userInfo: beside, isRemote: true), share(.space(Self.space)))
        // One envelope is read whole: a bad one beside `aps` takes nothing from `body`.
        beside["item"] = nil
        beside["body"] = space
        XCTAssertEqual(NotificationRouting.tap(userInfo: beside, isRemote: true), .nothing)
    }

    func testOtherFieldsAreIgnored() {
        var later = data("folder:f1", agentId: 7)
        later["notificationId"] = "n1"
        later["sessionId"] = "session-1"
        later["channelId"] = "channel-1"
        later["messageId"] = ["id": "x"]
        later["url"] = "happy:///session/s-1"
        XCTAssertEqual(tap(later), share(.folder("f1")))
    }

    func testAnItemOfAnotherKindIsItsConnectionsHome() {
        XCTAssertEqual(tap(data("board:b1", agentId: "agent-1")), share(.home))
    }

    func testAnUnreadableShareOpensNothing() {
        for bad: Any? in [nil, 7, "", "space", "space:", ":x", "space:../x", "space:Board", "folder:a/b", "folder:a\nb", "automaton:../x"] {
            var broken = data(bad, agentId: "agent-1")
            broken["sessionId"] = "session-1"
            XCTAssertEqual(tap(broken), .nothing, String(describing: bad))
        }
        for bad: Any? in [nil, 7, "", "../x"] {
            XCTAssertEqual(tap(data("automaton:a1", agentId: bad)), .nothing, "agentId = \(String(describing: bad))")
        }
        for field in ["instanceId", "userId"] {
            for bad: Any? in [nil, 7, ""] {
                var broken = data("folder:f1", agentId: "agent-1")
                broken[field] = bad
                XCTAssertEqual(tap(broken), .nothing, "\(field) = \(String(describing: bad))")
            }
        }
        var newer = data("folder:f1")
        newer["kind"] = "happy.cloud.share.v2"
        newer["sessionId"] = "session-1"
        XCTAssertEqual(tap(newer), .nothing)
    }

    func testItOpensOnItsMembersConnectionAlone() {
        func connection(_ id: String, instance: String = SharePushTests.instance) -> AgentConnection {
            var made = AgentConnection(id: id, name: id)
            made.instanceId = instance
            made.server = HappyCloud.server(named: id)
            return made
        }
        let push = CloudShareNotification(instanceId: Self.instance, userId: "me", target: .home)
        let mine = connection("mine"), theirs = connection("theirs"), other = connection("other", instance: "z3x9q2m7p0a4b8c1d5e6f7g2")
        let members = ["mine": "me", "theirs": "you", "other": "me"]
        XCTAssertEqual(push.connection(in: [other, theirs, mine], member: { members[$0] }, open: "other"), "mine")
        XCTAssertNil(push.connection(in: [other, theirs], member: { members[$0] }, open: "theirs"))
        var revoked = mine
        revoked.revoked = true
        XCTAssertNil(push.connection(in: [revoked], member: { members[$0] }, open: "mine"))
    }
}
