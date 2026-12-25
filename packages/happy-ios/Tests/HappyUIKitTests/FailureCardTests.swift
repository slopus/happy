#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit
import XCTest
@testable import HappyUI

/// desktop's failure card in a V2 conversation: the reason, the
/// daemon's steps, and Retry, or a switch to the model the composer holds.
@MainActor
final class FailureCardTests: XCTestCase {
    private let failure = Failure(
        messageId: "s1", reason: "Codex usage limit reached until Wednesday at 3:00 PM.",
        steps: ["Wait for the limit to reset, or switch to another account."], providerId: "codex", modelId: "gpt-6.1-sol"
    )

    private func plan(_ failure: Failure, target: ChatPlanner.SwitchTarget? = nil, credit: TeamCredit = .unknown) -> ChatRowPlan {
        var key = ChatPlanner.Key(width: 393, maxContentWidth: 10_000, environment: nil)
        key.switchTarget = target
        key.credit = credit
        key.modelNames = ["sonnet-5.5": "Sonnet 5.5"]
        let item = ChatItem(id: failure.messageId, role: .failure(failure), pieces: [.text(failure.reason)], delivery: .sent)
        return ChatPlanner.plan(item, key: key, copied: nil, syntax: CodeSyntaxService())
    }

    private func mode(_ provider: String, _ model: String) -> AgentWire.Mode {
        AgentWire.Mode(providerId: provider, modelId: model, effort: "high", serviceTier: nil, permissionMode: "auto")
    }

    /// With `HAPPY_PREVIEW_DIR` set, what the card draws, as a PNG to look at.
    private func preview(_ plan: ChatRowPlan, _ name: String) {
        guard let directory = ProcessInfo.processInfo.environment["HAPPY_PREVIEW_DIR"] else { return }
        let view = ChatPlanView(frame: CGRect(origin: .zero, size: plan.size))
        view.backgroundColor = UIColor(Palette.surface)
        view.apply(plan)
        view.layoutIfNeeded()
        let format = UIGraphicsImageRendererFormat()
        format.scale = 3
        let image = UIGraphicsImageRenderer(bounds: view.bounds, format: format).image { context in
            view.layer.setNeedsDisplay()
            view.layer.displayIfNeeded()
            view.layer.render(in: context.cgContext)
        }
        try? image.pngData()?.write(to: URL(fileURLWithPath: directory).appendingPathComponent("\(name).png"))
    }

    func testTheCardSaysWhatFailedAndOffersRetry() {
        let card = plan(failure, target: .init(mode: mode("codex", "gpt-6.1-sol"), label: "GPT-6.1 Sol"))
        preview(card, "failure-retry")
        preview(plan(failure, target: .init(mode: mode("claude", "sonnet-5.5"), label: "Sonnet 5.5")), "failure-switch")
        XCTAssertGreaterThan(card.size.height, 0)
        XCTAssertEqual(card.accessibilityLabel, "Failure\n\nCodex usage limit reached until Wednesday at 3:00 PM.\n\nWait for the limit to reset, or switch to another account.\n\nRetry")
        XCTAssertEqual(card.hits.first?.action, .retry(localId: "s1"))
        XCTAssertEqual(ChatPlanner.action(failure, target: .init(mode: mode("codex", "gpt-6.1-sol"), label: "GPT-6.1 Sol")), .retry)
    }

    func testAnotherModelInTheComposerIsOfferedToContinueOn() {
        let target = ChatPlanner.SwitchTarget(mode: mode("claude", "sonnet-5.5"), label: "Sonnet 5.5")
        let card = plan(failure, target: target)
        XCTAssertTrue((card.accessibilityLabel ?? "").hasSuffix("Switch to Sonnet 5.5 and continue"))
        XCTAssertEqual(ChatPlanner.action(failure, target: target), .switchTo(target))
        XCTAssertEqual(card.hits.first?.action, .retry(localId: "s1"))
    }

    func testOnceActedOnItSaysWhatWasDoneAndOffersNothing() {
        var switched = failure
        switched.resolution = .switched(providerId: "claude", modelId: "sonnet-5.5")
        let card = plan(switched)
        XCTAssertTrue((card.accessibilityLabel ?? "").hasSuffix("Switched to Sonnet 5.5"))
        XCTAssertFalse(card.hits.contains { $0.action == .retry(localId: "s1") })
        var tooLong = failure
        tooLong.retryable = false
        XCTAssertNil(ChatPlanner.action(tooLong, target: nil))
    }

    // MARK: The team's Happy credits ran out

    /// What a tap on the card does, its words' own selection aside.
    private func acts(_ card: ChatRowPlan) -> [ChatRowAction] {
        card.hits.map(\.action).filter { if case .markdownSelectable = $0 { false } else { true } }
    }

    private var spent: Failure {
        var failure = Failure(messageId: "s1", reason: "The team’s Happy credits have run out.", providerId: "happy", modelId: "gpt-6.1-sol")
        failure.creditsSpent = true
        return failure
    }

    /// An owner, with a card on file or without: the same card, Add credit
    /// first and Retry under it, each its own place to tap.
    func testSpentCreditsOfferAddCreditFirstAndKeepRetry() {
        let card = plan(spent, credit: .spent)
        preview(card, "credits-spent")
        XCTAssertEqual(card.accessibilityLabel, "Failure\n\nThe team’s Happy credits have run out.\n\nAdd credit to keep going.\n\nAdd credit\n\nRetry")
        XCTAssertEqual(card.hits.prefix(2).map(\.action), [.addCredit(messageId: "s1"), .retry(localId: "s1")])
        XCTAssertLessThan(card.hits[0].frame.midY, card.hits[1].frame.midY, "Add credit stands over Retry")
        let between = CGPoint(x: card.hits[1].frame.minX + 2, y: card.hits[1].frame.midY)
        XCTAssertEqual(card.hits.first { $0.frame.contains(between) }?.action, .retry(localId: "s1"), "a tap on Retry retries")
    }

    func testAnotherModelIsStillOfferedUnderAddCredit() {
        let target = ChatPlanner.SwitchTarget(mode: mode("claude", "sonnet-5.5"), label: "Sonnet 5.5")
        let card = plan(spent, target: target, credit: .spent)
        preview(card, "credits-spent-switch")
        XCTAssertTrue((card.accessibilityLabel ?? "").hasSuffix("Add credit\n\nSwitch to Sonnet 5.5 and continue"))
        XCTAssertEqual(ChatPlanner.action(spent, target: target), .switchTo(target))
        XCTAssertEqual(card.hits.prefix(2).map(\.action), [.addCredit(messageId: "s1"), .retry(localId: "s1")])
    }

    func testWithoutThePermissionItSaysToAskAnOwnerAndOffersNoPayment() {
        let card = plan(spent, credit: .askOwner)
        preview(card, "credits-spent-member")
        XCTAssertEqual(card.accessibilityLabel, "Failure\n\nThe team’s Happy credits have run out.\n\nAsk a server owner to add credit.\n\nRetry")
        XCTAssertEqual(acts(card), [.retry(localId: "s1")])
    }

    func testCreditBackLeavesRetryAlone() {
        let card = plan(spent, credit: .available)
        XCTAssertEqual(card.accessibilityLabel, "Failure\n\nThe team’s Happy credits have run out.\n\nThe team has credit again, so you can keep going.\n\nRetry")
        XCTAssertEqual(acts(card), [.retry(localId: "s1")])
    }

    /// The cap stops the team, not the credit: paying more wouldn't help.
    func testTheSpendingCapOffersNoCredit() {
        let card = plan(spent, credit: .capped)
        XCTAssertEqual(card.accessibilityLabel, "Failure\n\nThe team has reached its monthly spending cap. An owner can raise it in Happy Desktop.\n\nRetry")
        XCTAssertEqual(acts(card), [.retry(localId: "s1")])
    }

    func testAnOrdinaryUsageLimitIsTheSameWhateverTheTeamsCredit() {
        for credit in [TeamCredit.unknown, .askOwner, .spent, .capped, .available] {
            let card = plan(failure, credit: credit)
            XCTAssertEqual(card.accessibilityLabel, plan(failure).accessibilityLabel)
            XCTAssertEqual(acts(card), [.retry(localId: "s1")])
        }
    }

    func testOnceRetriedItOffersNoCredit() {
        var retried = spent
        retried.resolution = .retried
        let card = plan(retried, credit: .spent)
        XCTAssertFalse(card.hits.contains { $0.action == .addCredit(messageId: "s1") })
        XCTAssertFalse((card.accessibilityLabel ?? "").contains("Add credit"))
    }
}
#endif
