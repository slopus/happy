#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit
import XCTest
@testable import HappyUI

/// A channel's service line: centred faded words with no bubble, whose
/// person's name, and only that, opens them.
@MainActor
final class ServiceLineTests: XCTestCase {
    private func plan(_ type: String, userId: String?, text: String, names: [String: String], deleted: Bool = false) -> ChatRowPlan {
        var message = MessagingWire.Message(id: "s", channelId: "c", seq: 1, authorUserId: userId ?? "system", kind: .service,
                                            service: .init(type: type, userId: userId), text: text, createdAt: 0)
        if deleted { message.status = .deleted }
        var key = ChatPlanner.Key(width: 393, maxContentWidth: 10_000, environment: nil)
        key.people = ChatPeople(me: "steve", names: names, messaging: true)
        return ChatPlanner.plan(ChatItem(id: "s", role: .service(message), pieces: [], delivery: .sent), key: key, copied: nil, syntax: CodeSyntaxService())
    }

    func testAJoinedPersonsNameOpensThem() throws {
        let plan = plan("member.joined", userId: "ann", text: "Ann Lee joined the server.", names: ["ann": "Ann Smith"])
        XCTAssertEqual(plan.accessibilityLabel, "Ann Smith joined the server.")
        XCTAssertFalse(plan.hits.isEmpty)
        XCTAssertTrue(plan.hits.allSatisfy { $0.action == .openPerson("ann") && !$0.hold })
        // The name, not the whole line: it ends well before the line's words do.
        let name = plan.hits.map(\.frame).reduce(CGRect.null) { $0.union($1) }
        guard case .text(_, let label) = try XCTUnwrap(plan.items.first) else { return XCTFail("not words") }
        XCTAssertLessThan(name.maxX, label.midX)
        XCTAssertGreaterThanOrEqual(name.minX, label.minX - 4)
    }

    func testALeftPersonsNameOpensThemToo() {
        let plan = plan("member.left", userId: "ann", text: "Ann Lee left the server.", names: ["ann": "Ann Smith"])
        XCTAssertEqual(plan.hits.map(\.action), plan.hits.map { _ in .openPerson("ann") })
        XCTAssertFalse(plan.hits.isEmpty)
    }

    func testTheServersWordsOpenNobody() {
        XCTAssertTrue(plan("member.joined", userId: "bob", text: "Bob joined the server.", names: [:]).hits.isEmpty, "an unknown person")
        XCTAssertTrue(plan("server.renamed", userId: nil, text: "The server is now Acme.", names: ["ann": "Ann"]).hits.isEmpty, "a generic line")
        XCTAssertTrue(plan("member.joined", userId: "ann", text: "Ann joined.", names: ["ann": "Ann"], deleted: true).hits.isEmpty, "a deleted line")
    }
}
#endif
