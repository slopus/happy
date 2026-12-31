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
                XCTAssertNotNil(AgentHomeViewController.shareSubject(row))
            }
        }
        XCTAssertFalse(ShareActions.isPrivateDocument(nil))
    }
}
#endif
