#if canImport(UIKit)
import HappyCore
import HappyLayout
@testable import HappyUI
import UIKit
import XCTest

/// The question docked over the composer: a tap on an option answers it,
/// and what the agent wrote above it sits between its label and its words.
@MainActor
final class QuestionDockViewTests: XCTestCase {
    private func ask(context: String? = nil) -> ChatItem.Ask {
        ChatItem.Ask(question: AgentWire.Question(id: "q", context: context, questions: [
            .init(id: "p", header: "Staging", question: "Run the migration?", multiSelect: false, options: [.init(label: "Deny"), .init(label: "Allow")]),
        ]), phase: .pending)
    }

    private func options(in view: UIView) -> [UIControl] {
        view.subviews.flatMap { ($0 as? UIControl).map { [$0] } ?? options(in: $0) }
    }

    /// The options are controls of our own, which UIKit sends no primary
    /// action on a tap: they answer the finger's touch up.
    func testATapOnAnOptionPicksIt() {
        let dock = QuestionDockView()
        var picked: [Int] = []
        dock.onPick = { picked.append($0) }
        dock.show(ask(), kind: .row(2))
        let buttons = options(in: dock)
        XCTAssertEqual(buttons.count, 2)
        buttons[1].sendActions(for: .touchUpInside)
        XCTAssertEqual(picked, [1])
    }

    func testTheAgentsWordsSitOverTheQuestion() {
        let dock = QuestionDockView()
        dock.show(ask(context: "The fence is **wood**."), kind: .row(2))
        let bare = dock.layout(width: 370)
        XCTAssertNil(bare.context)
        let plan = QuestionDockView.contextPlan("The fence is **wood**.", width: 370, environment: nil, syntax: CodeSyntaxService())
        XCTAssertGreaterThan(plan.size.height, 0)
        XCTAssertLessThanOrEqual(plan.size.width, QuestionDockLayout.questionWidth(370))
        dock.showContext(plan)
        let placed = dock.layout(width: 370)
        XCTAssertEqual(placed.context?.height, ceil(plan.size.height))
        XCTAssertEqual(placed.size.height, bare.size.height + ceil(plan.size.height) + QuestionDockLayout.Metrics.contextGap)
        dock.showContext(nil)
        XCTAssertEqual(dock.layout(width: 370), bare)
    }
}
#endif
