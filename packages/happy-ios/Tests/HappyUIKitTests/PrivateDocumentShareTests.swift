#if canImport(UIKit)
import HappyCore
@testable import HappyUI
import XCTest

/// Only a private document is shared with people alone: everything else a
/// task may hold keeps Send to… and its link, private or not.
@MainActor
final class PrivateDocumentShareTests: XCTestCase {
    func testOnlyAPrivateDocumentIs() async {
        for kind in ServerDocument.Kind.allCases {
            for isPrivate in [true, false] {
                var row = Row(id: "task:t1", nodeId: "task:t1", kind: .space, label: "Plan", mark: .none, agentId: "a1", targetKind: "task")
                row.targetId = "t1"
                row.about = ServerDocument.Ref(kind, "a1")
                row.isPrivate = isPrivate
                XCTAssertEqual(ShareActions.isPrivateDocument(row), kind == .document && isPrivate, "\(kind) \(isPrivate)")
                XCTAssertNotNil(HomeViewController.shareSubject(row))
            }
        }
        XCTAssertFalse(ShareActions.isPrivateDocument(nil))
    }

    /// Its conversation has a Share button only where the server shares
    /// documents, and, for whoever it is shared with, says who has it.
    func testItsConversationSharesWhereTheServerSharesDocuments() {
        func offers(_ capabilities: Set<String>, owner: String?, isPrivate: Bool = true) -> Bool {
            var row = Row(id: "task:t1", nodeId: "task:t1", kind: .space, label: "Plan", mark: .none, agentId: "a1", targetKind: "task")
            row.targetId = "t1"
            row.about = ServerDocument.Ref(.document, "a1")
            row.isPrivate = isPrivate
            row.forwardOwnerUserId = owner
            var home = HomeSnapshot()
            home.userId = "me"
            home.capabilities = capabilities
            return ShareActions.offersConversation(row, on: home)
        }
        let older: Set = [Shares.capability], documents = older.union([Shares.documentsCapability]), all = documents.union([Shares.peopleCapability])
        for owner in [nil, "me", "ada"] {
            XCTAssertFalse(offers(older, owner: owner), "an older server, \(owner ?? "nobody")'s")
            XCTAssertTrue(offers(older, owner: owner, isPrivate: false), "its link")
            XCTAssertTrue(offers(all, owner: owner))
        }
        XCTAssertTrue(offers(documents, owner: "me"))
        XCTAssertFalse(offers(documents, owner: "ada"), "nothing to do and nothing to see")
    }
}
#endif
