import Foundation
import XCTest
@testable import HappyCore

/// Happy Calls' VoIP pushes as the cluster sends them through the relay
/// (`happy.cloud.calls.v1`, its data under `body`, every value a string),
/// and the ordinary "is calling" notice that stands in for them.
final class HappyCallPushTests: XCTestCase {
    let instance = "k3x9q2m7p0a4b8c1d5e6f7g2"

    func ring() -> [String: String] {
        ["kind": "happy.cloud.calls.v1", "event": "ring", "callId": "call-1", "channelId": "dm-1", "instanceId": instance, "userId": "me",
         "callerId": "you", "callerName": " Ada ", "isVideo": "false", "expiresAt": "1797482428852", "notificationId": "\(instance):call:call-1:me"]
    }

    func testReadsARing() throws {
        let push = try XCTUnwrap(HappyCallPush(["body": ring()]))
        guard case .ring(let ring) = push else { return XCTFail("\(push)") }
        XCTAssertEqual(ring.callId, "call-1")
        XCTAssertEqual(ring.target, NotificationRouting.MessagingTarget(instanceId: instance, userId: "me", channelId: "dm-1"))
        XCTAssertEqual(ring.callerName, "Ada")
        XCTAssertEqual(ring.expiresAt, 1_797_482_428_852)
        XCTAssertEqual(ring.notificationId, "\(instance):call:call-1:me")
    }

    func testReadsAnEndedAndItsReason() throws {
        var data = ring()
        data["event"] = "ended"
        data["reason"] = "answered"
        XCTAssertEqual(HappyCallPush(["body": data])?.callId, "call-1")
        guard case .ended(let ended) = HappyCallPush(["body": data]) else { return XCTFail() }
        XCTAssertEqual(ended.reason, .answered)
        data["reason"] = "something-new"
        guard case .ended(let unknown) = HappyCallPush(["body": data]) else { return XCTFail() }
        XCTAssertNil(unknown.reason)
    }

    func testReadsTheBodyAsJSONOrAtTheTop() throws {
        let json = String(decoding: try JSONSerialization.data(withJSONObject: ring()), as: UTF8.self)
        XCTAssertEqual(HappyCallPush(["body": json])?.callId, "call-1")
        XCTAssertEqual(HappyCallPush(ring())?.callId, "call-1")
    }

    func testAPushWithoutEventIsARing() throws {
        var data = ring()
        data["event"] = nil
        guard case .ring = HappyCallPush(["body": data]) else { return XCTFail() }
    }

    func testRefusesWhatTheServerNeverSends() {
        for (key, value) in [("kind", "happy.cloud.calls.v2"), ("callId", "a/b"), ("instanceId", "nope"), ("userId", "standalone"), ("event", "video")] {
            var data = ring()
            data[key] = value
            XCTAssertNil(HappyCallPush(["body": data]), key)
        }
        XCTAssertNil(HappyCallPush([:]))
        // Still a call CallKit is told of, then ended.
        var odd = ring()
        odd["kind"] = "happy.cloud.calls.v2"
        XCTAssertEqual(HappyCallPush.callId(in: ["body": odd]), "call-1")
    }

    func testTheIsCallingNoticeOpensTheChannel() throws {
        let tap = NotificationRouting.tap(userInfo: ["aps": ["alert": "Ada is calling"], "body": ring()], isRemote: true)
        XCTAssertEqual(tap, .channel(NotificationRouting.MessagingTarget(instanceId: instance, userId: "me", channelId: "dm-1")))
    }
}
