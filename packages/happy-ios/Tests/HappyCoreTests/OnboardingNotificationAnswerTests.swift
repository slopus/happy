import Foundation
import XCTest
@testable import HappyCore

final class OnboardingNotificationAnswerTests: XCTestCase {
    func testTransientSendRetainsExactItemAndDecision() async throws {
        for (decision, expected) in [(PushPermission.Status.granted, "installed"), (.denied, "skipped")] {
            let api = NotificationServer(.retry)
            await AgentClient(transport: api, token: "test").deliverNotificationAnswer(decision, active: { true }, delay: { _ in .zero })
            let attempts = await api.sent
            XCTAssertEqual(attempts.count, 2)
            for body in attempts {
                let json = try XCTUnwrap(JSONSerialization.jsonObject(with: body) as? NSDictionary)
                XCTAssertEqual(json, ["reply_to": "original", "step": ["id": "notifications", "outcome": expected]])
            }
        }
    }

    func testStopsWhenConsentChangesCardAdvancesOrRequestIsRefused() async {
        for mode in [NotificationServer.Mode.revoke, .advance, .refuse] {
            let api = NotificationServer(mode)
            await AgentClient(transport: api, token: "test").deliverNotificationAnswer(.granted, active: { true }, delay: { _ in .zero })
            let attempts = await api.sent
            XCTAssertEqual(attempts.count, 1)
        }
    }

    func testUnsupportedUndecidedOrInactiveNeverSend() async {
        let api = NotificationServer(.retry)
        let client = AgentClient(transport: api, token: "test")
        for decision in [PushPermission.Status.unsupported, .undetermined] {
            await client.deliverNotificationAnswer(decision, active: { true })
        }
        await client.deliverNotificationAnswer(.denied, active: { false })
        let attempts = await api.sent
        XCTAssertTrue(attempts.isEmpty)
    }
}

private actor NotificationServer: AgentTransport {
    enum Mode { case retry, revoke, advance, refuse }
    let mode: Mode
    var sent: [Data] = []
    init(_ mode: Mode) { self.mode = mode }
    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        switch (method, path) {
        case ("GET", "/v0/notifications/consent"):
            let consent = !sent.isEmpty && mode == .revoke ? "declined" : "granted"
            return .init(status: 200, body: Data(#"{"consent":"\#(consent)"}"#.utf8))
        case ("GET", "/v0/onboarding/chat"):
            let item = !sent.isEmpty && mode == .advance ? "next" : "original"
            return .init(status: 200, body: Data(#"{"status":"waiting","awaiting":"\#(item)","input":{"kind":"step","step":"notifications"}}"#.utf8))
        case ("POST", "/v0/onboarding/chat/messages"):
            sent.append(body ?? Data())
            return .init(status: sent.count > 1 ? 200 : mode == .refuse ? 403 : 503, body: Data("{}".utf8))
        default: return .init(status: 404, body: Data("{}".utf8))
        }
    }
    func browserConnection() async throws -> any BrowserStream { throw URLError(.unsupportedURL) }
    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.unsupportedURL) }
    func close() {}
}
