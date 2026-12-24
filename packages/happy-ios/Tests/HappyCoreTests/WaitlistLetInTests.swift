import Foundation
import XCTest
@testable import HappyCore

/// A server's link (`CloudLink.server`) and the push that opens one
/// (`happy.cloud.link.v1`).
final class CloudServerLinkTests: XCTestCase {
    func testAServerLinkInEitherForm() {
        XCTAssertEqual(CloudLink("https://\(HappyCloud.web)/servers/acme"), .server("acme"))
        XCTAssertEqual(CloudLink("happy://cloud/servers/acme"), .server("acme"))
        XCTAssertEqual(CloudLink("HTTPS://\(HappyCloud.web.uppercased())/servers/acme?utm_source=x#y"), .server("acme"))
        XCTAssertEqual(CloudLink("happy://cloud/servers"), .servers, "without a name, as before")
    }

    func testAnythingElseIsNoServerLink() {
        for text in ["https://\(HappyCloud.web)/servers/Acme", "https://\(HappyCloud.web)/servers/acme/", "https://\(HappyCloud.web)/servers/acme/settings",
                     "https://\(HappyCloud.web)/servers/", "https://\(HappyCloud.web)/servers/%61cme", "https://\(HappyCloud.web)/servers/api",
                     "https://evil.example/servers/acme", "https://acme.\(HappyCloud.web)/servers/acme", "http://\(HappyCloud.web)/servers/acme",
                     "happy://other/servers/acme", "happy://cloud/servers/-acme"] {
            if case .server? = CloudLink(text) { XCTFail(text) }
        }
    }
}

final class CloudLinkNotificationTests: XCTestCase {
    private let valid: [AnyHashable: Any] = ["kind": "happy.cloud.link.v1", "notificationId": "n1", "url": "https://\(HappyCloud.web)/servers/acme"]

    func testExactlyItsThreeFieldsOpenTheLink() {
        let push = CloudLinkNotification(valid)
        XCTAssertEqual(push?.link, .server("acme"))
        XCTAssertEqual(NotificationRouting.tap(fromData: valid), .link(URL(string: "https://\(HappyCloud.web)/servers/acme")!))
        // In Expo's body, or beside `aps`.
        XCTAssertEqual(NotificationRouting.link(userInfo: valid.merging(["aps": ["alert": "x"]]) { $1 }), .link(URL(string: "https://\(HappyCloud.web)/servers/acme")!))
        XCTAssertNil(NotificationRouting.link(userInfo: ["body": valid]), "not top level: read from the body")
    }

    func testAnythingElseOpensNothing() {
        var extra = valid; extra["sessionId"] = "s1"
        var noId = valid; noId["notificationId"] = nil
        var other = valid; other["url"] = "https://evil.example/servers/acme"
        var invite = valid; invite["url"] = "https://\(HappyCloud.web)/join#abc"
        var newer = valid; newer["kind"] = "happy.cloud.link.v2"
        var number = valid; number["notificationId"] = 1
        for data in [extra, noId, other, invite, newer, number] {
            XCTAssertNil(CloudLinkNotification(data))
            XCTAssertEqual(NotificationRouting.tap(fromData: data), .nothing, "\(data)")
        }
        // `happy.cloud.push.v1` is untouched.
        let push: [String: Any] = ["kind": "happy.cloud.push.v1", "instanceId": "i", "userId": "u1", "agentId": "a1", "notificationId": "n1"]
        XCTAssertFalse(CloudLinkNotification.owns(push))
        XCTAssertNil(NotificationRouting.link(userInfo: push))
    }
}

/// The "is ready for you" notices: one per server let in, until opened or dismissed.
final class LetInNoticesTests: XCTestCase {
    func testDismissedNeverComesBackOpenedGoes() {
        let notices = LetInNotices(store: InMemoryKeyValueStore())
        notices.letIn(["a", "b"])
        notices.letIn(["a"])
        XCTAssertEqual(notices.pending, ["a", "b"])
        XCTAssertEqual(notices.current(among: ["b"]), "b", "only one still on the phone")
        notices.dismiss("a")
        notices.letIn(["a"])
        XCTAssertEqual(notices.pending, ["b"], "a dismissal is for good")
        notices.opened("b")
        XCTAssertNil(notices.current(among: ["a", "b"]))
    }
}
