#if canImport(UIKit)
import HappyCore
import HappyWire
import UIKit
import XCTest
@testable import HappyUI

@MainActor
final class ServerPreviewButtonTests: XCTestCase {
    func testTapInsidePreviewButtonOpensTheRightCall() throws {
        let result: JSONValue = .object([
            "type": .string("preview"), "previewId": .string(UUID().uuidString), "agentId": .string("s"),
            "port": .number(5173), "url": .string("https://test.happy.glass/"),
        ])
        let tool = ChatItem.Tool(name: "open_preview", status: "completed", callId: "call", result: result)
        let item = ChatItem(id: "row", role: .tool(tool), pieces: [], delivery: .sent)
        for width: CGFloat in [320, 393, 1024] {
            let key = ChatPlanner.Key(width: width, maxContentWidth: 640, environment: nil)
            let plan = ChatPlanner.plan(item, key: key, copied: nil, syntax: CodeSyntaxService())
            let view = ChatPlanView(frame: CGRect(origin: .zero, size: plan.size))
            view.apply(plan)
            let hit = try XCTUnwrap(plan.hits.first)
            XCTAssertEqual(plan.accessibilityLabel, "\(Strings.ServerPreview.open) · 5173")
            XCTAssertGreaterThanOrEqual(hit.frame.height, 44)
            let center = CGPoint(x: hit.frame.midX, y: hit.frame.midY)
            XCTAssertEqual(view.action(at: center), .openMessage("row"))
            XCTAssertNil(view.action(at: .zero))
            XCTAssertNil(view.hold(at: center))
        }
    }
}
#endif
