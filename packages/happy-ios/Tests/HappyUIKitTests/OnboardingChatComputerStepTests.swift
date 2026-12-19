#if canImport(UIKit)
import HappyCore
import HappyLayout
@testable import HappyUI
import UIKit
import XCTest

/// The computer's step in the onboarding chat: Continue on your computer's
/// three numbered steps, word for word, in the agent's own message, and its
/// actions alone under it.
@MainActor
final class OnboardingChatComputerStepTests: XCTestCase {
    private let lead = "Happy works best paired with your computer."

    private func rendered() -> NSAttributedString {
        OnboardingChatMarkdown.render(lead, steps: Strings.ComputerSignIn.steps, controls: Strings.ComputerSignIn.stepControls, color: .black)
    }

    func testTheMessageHoldsTheAgentsWordsThenTheStepsWordForWord() {
        let text = rendered().string
        XCTAssertEqual(text, """
        Happy works best paired with your computer.
        1.\tDownload Happy from happy.engineering on your computer and open it.
        2.\tSwitch to Happy Cloud at the top, then click the rainbow Continue mobile onboarding button.
        3.\tTap the rainbow Scan QR code button below and scan the code your computer shows.
        """)
        // The strings are the old screen's own.
        for (index, step) in Strings.ComputerSignIn.steps.enumerated() { XCTAssertTrue(text.contains("\(index + 1).\t\(step)")) }
    }

    func testOnlyTheControlsDesktopNamesAreSemibold() {
        let text = rendered()
        let size = TextStyles.startSlideBody.size
        let semibold = LegacyFonts.font(.semiBold, size: size)
        var bold: [String] = []
        text.enumerateAttribute(.font, in: NSRange(location: 0, length: text.length)) { value, range, _ in
            if (value as? UIFont)?.fontName == semibold.fontName { bold.append((text.string as NSString).substring(with: range)) }
        }
        XCTAssertEqual(bold, Strings.ComputerSignIn.stepControls)
        XCTAssertEqual(bold, ["Happy Cloud", "Continue mobile onboarding", "Scan QR code"])
    }

    func testEachStepsWordsHangAfterItsNumber() throws {
        let text = rendered()
        let first = (text.string as NSString).range(of: "1.\t")
        let paragraph = try XCTUnwrap(text.attribute(.paragraphStyle, at: first.location, effectiveRange: nil) as? NSParagraphStyle)
        let column = paragraph.headIndent
        XCTAssertGreaterThan(column, 0)
        XCTAssertEqual(paragraph.firstLineHeadIndent, 0)
        XCTAssertEqual(paragraph.tabStops.first?.location, column)
        // Every step hangs at the same column, and the steps keep the old screen's room between them.
        for number in ["2.\t", "3.\t"] {
            let at = (text.string as NSString).range(of: number).location
            XCTAssertEqual((text.attribute(.paragraphStyle, at: at, effectiveRange: nil) as? NSParagraphStyle)?.headIndent, column)
        }
        XCTAssertEqual(paragraph.paragraphSpacing, NumberedStepsLayout.Metrics.stepGap)
    }

    func testAMessageWithNoStepsIsItsWordsAlone() {
        let plain = OnboardingChatMarkdown.render(lead, steps: [], controls: Strings.ComputerSignIn.stepControls, color: .black)
        XCTAssertEqual(plain.string, lead)
        XCTAssertEqual(plain, OnboardingChatMarkdown.render(lead, color: .black))
    }

    /// Under the message there is no card: one 44 pt box as wide as the message, in every phase.
    func testItsActionsAreOneBoxInEveryPhase() {
        let phases: [SetupStepCard.Phase] = [.pending, .working, .waiting, .done("Paired Sam's MacBook Pro"), .skipped, .continued]
        for phase in phases {
            let view = SetupStepCardView()
            view.apply(SetupStepCard(item: "0", step: "computer", phase: phase))
            XCTAssertEqual(view.size(width: 300), CGSize(width: 300, height: SetupStepCardLayout.Metrics.foot), "\(phase)")
        }
        // Another step keeps its card.
        let card = SetupStepCardView()
        card.apply(SetupStepCard(item: "0", step: "inference"))
        XCTAssertGreaterThan(card.size(width: 300).height, 100)
    }

    func testItsWordsAreTheOldScreensButtonAndAQuietLater() {
        var card = SetupStepCard(item: "0", step: "computer")
        var words = Strings.SetupSteps.words(card)
        XCTAssertEqual(words.primary, "Scan QR code")
        XCTAssertEqual(words.primary, Strings.ComputerSignIn.scan)
        XCTAssertEqual(words.secondary, "Later")
        XCTAssertEqual(words.secondaryAction, .skip)
        XCTAssertEqual(words.body, "", "its instructions are the message's")
        card.phase = .waiting
        XCTAssertEqual(Strings.SetupSteps.words(card).result, "Waiting for your computer…")
        card.phase = .done("Paired Sam's MacBook Pro")
        XCTAssertEqual(Strings.SetupSteps.words(card).result, "Paired Sam's MacBook Pro")
        card.phase = .skipped
        XCTAssertEqual(Strings.SetupSteps.words(card).result, "Skipped")
        card.phase = .continued
        words = Strings.SetupSteps.words(card)
        XCTAssertEqual(words.result, "Continued below")
    }
}
#endif
