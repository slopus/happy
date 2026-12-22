#if canImport(UIKit)
import HappyCore
import HappyIcons
import HappyLayout
@testable import HappyUI
import UIKit
import XCTest

/// No copy buttons in a chat: not on a message, its code blocks or its
/// quotes, nor where a turn ended. A long press copies and selects.
final class BlockCopyTests: XCTestCase {
    private static let source = """
    Here is a draft:

    > Hi Logan,
    >> Earlier: hello

    ```swift
    let x = 1
    ```
    """

    func testAnAgentsMessageHasNoCopyButtons() async {
        for bubbles in [false, true] {
            let plan = await Self.plan(ChatItem(id: "m1", role: .agent, pieces: [.text(Self.source)], delivery: .sent), bubbles: bubbles)
            assertNoCopyButton(plan)
            XCTAssertNotNil(plan.selection, "a long press still selects its words")
        }
    }

    func testHowATurnEndedHasNoCopyButton() async {
        for bubbles in [false, true] {
            let ended = ChatItem.TurnEnd(reason: "completed", durationMs: 12_000, tools: 1, copyText: "Done.")
            assertNoCopyButton(await Self.plan(ChatItem(id: "r:status", role: .turnEnd(ended), pieces: [], delivery: .sent), bubbles: bubbles))
        }
    }

    func testTheRelayChatHasNoCopyButtons() async {
        let plan = await Task.detached {
            let message = AgentTextMessage(id: "relay", createdAt: 0, text: Self.source)
            return ChatRowRenderer.plan(ChatRowInput(item: .message(.agentText(message)), style: ChatRowStyle(render: .isolated())), width: 320)
        }.value
        assertNoCopyButton(plan)
    }

    private func assertNoCopyButton(_ plan: ChatRowPlan, line: UInt = #line) {
        XCTAssertFalse(plan.hits.contains { if case .copyMessage = $0.action { !$0.hold } else { false } }, line: line)
        XCTAssertFalse(plan.items.contains { if case .icon(let icon, _, _, _) = $0 { icon == .ionicons("copy-outline") } else { false } }, line: line)
    }

    private static func plan(_ item: ChatItem, bubbles: Bool) async -> ChatRowPlan {
        await Task.detached {
            var key = ChatPlanner.Key(width: 390, maxContentWidth: 10_000, environment: nil, language: "en")
            key.bubbles = bubbles
            return ChatPlanner.plan(item, key: key, copied: nil, syntax: CodeSyntaxService())
        }.value
    }
}
#endif
