#if canImport(UIKit)
import HappyCore
import HappyIcons
import HappyLayout
@testable import HappyUI
import UIKit
import XCTest

/// An agent's code blocks and quotes each have a copy button, which copies
/// the block and shows the turn's check for a moment. Planned off the
/// main thread, as the chat plans.
final class BlockCopyTests: XCTestCase {
    private static let source = """
    Here is a draft:

    > Hi Logan,
    >
    > Thanks for the call.
    >> Earlier: hello

    ```swift
    let x = 1
    ```
    """

    func testEachCodeBlockAndOutermostQuoteCopiesItsBlock() async {
        let plan = await Self.plan(copied: nil)
        let copies = plan.hits.compactMap { hit -> (String, String)? in
            guard case .copyMessage(let id, let text) = hit.action else { return nil }
            return (id, text)
        }
        XCTAssertEqual(copies.map(\.0), ["m1#0.0", "m1#0.1"], "the nested quote has no button of its own")
        XCTAssertEqual(copies.map(\.1), ["Hi Logan,\n\nThanks for the call.\n> Earlier: hello", "let x = 1"])
        XCTAssertEqual(glyphs(plan).map(\.icon), [.ionicons("copy-outline"), .ionicons("copy-outline")])
        XCTAssertEqual(glyphs(plan).map(\.tint), [Palette.textSecondary, Palette.textSecondary])
    }

    func testTheButtonCopiedAMomentAgoShowsTheTurnsCheck() async {
        let plan = await Self.plan(copied: "m1#0.0")
        XCTAssertEqual(glyphs(plan).map(\.icon), [.ionicons("checkmark-outline"), .ionicons("copy-outline")])
        XCTAssertEqual(glyphs(plan).map(\.tint), [Palette.success, Palette.textSecondary])
    }

    func testATapOnTheButtonFindsItAndNotTheTextUnderIt() async throws {
        let plan = await Self.plan(copied: nil)
        let quote = try XCTUnwrap(glyphs(plan).first?.frame)
        let tap = plan.hits.first { !$0.hold && $0.frame.contains(CGPoint(x: quote.midX, y: quote.midY)) }
        XCTAssertEqual(tap?.action, .copyMessage(id: "m1#0.0", text: "Hi Logan,\n\nThanks for the call.\n> Earlier: hello"))
    }

    func testTheRelayChatShowsAQuoteWithoutButtons() async {
        let plan = await Task.detached {
            let message = AgentTextMessage(id: "relay", createdAt: 0, text: "> quoted")
            return ChatRowRenderer.plan(ChatRowInput(item: .message(.agentText(message)), style: ChatRowStyle(render: .isolated())), width: 320)
        }.value
        let copies = plan.hits.compactMap { hit -> String? in
            guard case .copyMessage(let id, _) = hit.action else { return nil }
            return id
        }
        XCTAssertEqual(copies, ["relay"], "only the message's own button")
    }

    private func glyphs(_ plan: ChatRowPlan) -> [(icon: Icon, frame: CGRect, tint: ColorToken)] {
        plan.items.compactMap { item in
            guard case .icon(let icon, let size, let frame, let tint) = item, size == MarkdownLayout.Metrics.copyGlyph else { return nil }
            return (icon, frame, tint)
        }
    }

    private static func plan(copied: String?) async -> ChatRowPlan {
        await Task.detached {
            let item = ChatItem(id: "m1", role: .agent, pieces: [.text(source)], delivery: .sent)
            let key = ChatPlanner.Key(width: 390, maxContentWidth: 10_000, environment: nil, language: "en")
            return ChatPlanner.plan(item, key: key, copied: copied, syntax: CodeSyntaxService())
        }.value
    }
}
#endif
